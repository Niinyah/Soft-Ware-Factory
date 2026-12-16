# n8n workflows

The JSON files in `factory/workflows/` are the source of truth. Each one is an
export of the workflow as it exists in n8n.

All four workflows:
- run on a **Schedule trigger**: every 2 minutes, `collect` every minute;
- call the GitHub API with the n8n credential **"GitHub factory (n8n)"** (type: GitHub API access
  token). No tokens are in the JSON, only a reference to this credential;
- `start` and `collect` also call the runner (`factory/runner/`, see its README) at
  `http://host.docker.internal:8787` with the Header Auth credential that sends `X-Runner-Secret`
  (id `uF7L2L31BJiiZt4e`, meant to be named **"Runner secret"**). The URL is written in each runner
  HTTP node;
- start every comment they post with `<!-- factory -->`;
- start with a `Config` Code node that holds the repo (`Niinyah/Soft-Ware-Factory`), the branch, the
  comment marker and the list of state labels;
- change state by sending one `PATCH /issues/N` with the full label list. That
  removes every other state label and keeps non-state labels such as `Flagged`.
  An issue never ends up with two state labels.

State labels: `Ideas`, `Refining`, `Ready for approval`, `Approved`, `Building`,
`Waiting for you`, `Stuck`, `Your QA`, `Done`.

## The whole loop

```
Ideas ─refine─▶ Ready for approval ─human─▶ Approved ─start─▶ Building ──runner──▶ result
                                               ▲                                     │ collect
                                               │                 ┌───────────────────┼──────────────┐
                                               │                 ▼                   ▼              ▼
                                               └─refine── Waiting for you         Your QA (PR)    Stuck
                                              (human answered)                      │ track-prs
                                                                                    ▼
                                                                                   Done
```

## refine.json – "factory: refine"

**Triggers on**
- open issues labelled `Ideas`;
- open issues labelled `Ready for approval` whose newest comment does **not**
  contain `<!-- factory -->`, meaning a human has replied to the spec;
- open issues labelled `Waiting for you` whose newest comment does **not** contain
  `<!-- factory -->`, meaning a human has answered the agent's question.

**`Waiting for you` with a human answer** (nodes "Decide answered" → "Set label Approved"): sets
`Approved`, nothing else. No LLM call. `start` then sends the issue to the runner again, with the
answer in the discussion, and the agent continues on branch `issue-N`.

**Changes** for `Ideas` and `Ready for approval`:
1. Sets `Refining` on every selected issue first, before any other work.
2. Fills the placeholders of `factory/prompts/refine-prompt.md`: issue, title,
   body, discussion (oldest first, each comment prefixed `FACTORY:` or `HUMAN:`),
   other open and Done issues, the repo file list from the git tree API, the spec
   template, the example, and `{{project_context}}` (the contents of `CLAUDE.md`).
   The prompt files and `CLAUDE.md` are read from `main` through the GitHub API,
   so editing them takes effect without changing the workflow. A placeholder that
   is not in the prompt is simply not used.
3. Calls the LLM, one issue at a time.
4. Keeps only the spec: removes every `<think>…</think>` block (reasoning models such as
   qwen3 emit one), then keeps the text from the first `<!-- spec:start` onwards and
   trims it. If there is no `<!-- spec:start` outside the `<think>` blocks, this counts
   as an LLM failure.
5. Posts the spec as a comment. n8n puts `<!-- factory -->` in front of it.
6. Sets `Ready for approval`.

If the LLM fails, or its output has no `<!-- spec:start` marker, nothing is posted and the
issue's previous labels are restored, so it is retried on the next run instead of being
stuck in `Refining`.

**LLM:** the node **"Ollama Model"** (`qwen3:8b`, credential "Ollama account") is attached to
"LLM: refine spec". To use another model, swap that sub-node; nothing else depends on it.

## start.json – "factory: start"

**Triggers on**: at least one open issue labelled `Approved` while no open issue
is labelled `Building`, **and** the runner's `GET /health` answers `busy: false`.

**Changes**, for the oldest `Approved` issue (by creation date), one per run:
1. Reads its comments and builds the runner task:
   - `spec`: the text between `<!-- spec:start … -->` and `<!-- spec:end -->` in the **last**
     comment that contains `<!-- spec:start` (to the end of that comment if the end marker is
     missing), trimmed;
   - `discussion`: every comment posted after that spec comment, oldest first, each prefixed
     `FACTORY:` (contains `<!-- factory -->`) or `HUMAN:`, separated by `---`.
   If there is no spec (or it is empty), nothing happens: the issue stays `Approved`. Note that it
   then also blocks younger `Approved` issues until a spec is posted or the label is changed.
2. Sets `Building`.
3. `POST /tasks` with `{issue, title, spec, discussion}`.
4. If the runner answers anything but `202` (busy `409`, `400`, `401`, or no connection at all),
   sets the label back to `Approved`, so the next run tries again.

If the runner cannot be reached at the health check, the execution fails at "Runner health" and
nothing changes.

## collect.json – "factory: collect"

Runs **every minute**. **Triggers on**: results the runner has not yet had acknowledged
(`GET /results`). Results are handled one at a time (Loop Over Items), oldest first.

**Changes**, per result for issue N:
- `done` → opens a pull request: head `issue-N`, base `main`, title = the issue title, body:
  `<!-- factory -->`, the agent's summary, the runner's test result (passed/failed counts and the
  output tail in a code block; "not run" if the runner ran no tests), and `Closes #N`. If
  `flagged` is true, the body gets a warning line listing `flagged_files` and the issue gets the
  label `Flagged`. Sets `Your QA`.
- `question` → comment: the question, then "Answer in a comment; the agent continues on branch
  issue-N." Sets `Waiting for you`.
- `stuck` → comment: the reason (`timeout`, `tests failed`, …) and the summary. Sets `Stuck`.

Then `DELETE /results/N` acknowledges the result. If any step fails (GitHub or runner error, or an
unknown status), that result is **not** acknowledged; the loop goes on with the next result, and
the next run tries the failed one again. Retries do not duplicate anything:
- if an open PR from `issue-N` already exists, its title and body are updated instead of opening a
  second one (this also covers a later `done` for the same issue);
- a comment identical to the issue's newest comment is not posted again; only the label is set.

Labels are set the same way as everywhere else: one `PATCH` with the full list, so the state label
is replaced and `Flagged` and other labels are kept.

## track-prs.json – "factory: track-prs"

**Triggers on**
- open PRs whose head branch is `issue-N` in this repo (PRs from forks are ignored);
- PRs merged with head branch `issue-N` (among the 100 most recently updated closed PRs);
- closed issues (among the 100 most recently updated).

**Changes**, in this order of precedence:
1. Issue N is closed → `Done`.
2. Issue N is open and has an open `issue-N` PR → `Your QA`.
3. Issue N is open and an `issue-N` PR was merged → `Done`.

An issue is only updated when its state label would change. A PR that is closed
without merging changes nothing.

**PRs opened by `collect`** have head `issue-N` in this repo, so track-prs recognises them:
`collect` has already set `Your QA` (no change), `Flagged` is kept, and merging the PR (which
also closes the issue through `Closes #N`) gives `Done`. One thing to know: while an `issue-N` PR
is open, track-prs keeps the issue at `Your QA`, so an issue sent back to `Approved`/`Building`
with its PR still open is moved to `Your QA` again within 2 minutes. Close the PR first if you want
the agent to redo the work.

## How to import

For each file in `factory/workflows/`:

1. In n8n, go to **Workflows → Create workflow → ⋯ menu → Import from File…** and pick the file.
2. Open any GitHub HTTP node. If n8n shows the credential as missing (credential IDs differ
   between n8n instances), select **"GitHub factory (n8n)"** in every GitHub HTTP node.
3. For `start.json` and `collect.json`: the runner HTTP nodes ("Runner health", "Send to runner",
   "Get results", "Acknowledge") use a **Header Auth** credential with name `X-Runner-Secret` and
   the value of `RUNNER_SECRET` from `factory/runner/.env`. Select it in each of them if it shows
   as missing.
4. For `refine.json`: check the LLM sub-node and its credential (see above).
5. Run it once with **Execute workflow** and check the result before you activate it.

After you change a workflow in n8n, export it again and replace the file in
`factory/workflows/`, so the repo keeps matching what runs. These files were exported with
`docker exec n8n n8n export:workflow --id=<ID> --pretty --output=<file>`; the `shared` block
(owner project name and email) is removed before committing.

Workflow IDs in n8n: refine `4mwRFazzmTe1Spt2`, start `po6TekhtnHCskipO`, track-prs `dmndfcQ5bykIZgtI`,
collect `UNgQSMG0jkn6UOaT`.

## Tests

The JavaScript in the Code nodes is unit-tested straight from the exported JSON:

```
node factory/tests/workflow-logic.test.mjs
node factory/tests/runner-workflows.test.mjs
```

`workflow-logic` covers candidate selection, label replacement, prompt filling, the comment marker,
start's one-at-a-time rule and track-prs precedence. `runner-workflows` covers the runner
connection: the health gate, spec and discussion extraction, the reaction to the runner's answer,
collect's PR body, comments, labels and retry behaviour, the wiring (a failed step is never
acknowledged), refine's `Waiting for you` rule, track-prs with a PR opened by collect, and that
every runner request uses the runner credential. HTTP and LLM nodes are not exercised.
