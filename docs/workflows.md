# n8n workflows

The JSON files in `factory/workflows/` are the source of truth. Each one is an
export of the workflow as it exists in n8n.

All three workflows:
- run on a **Schedule trigger, every 2 minutes**;
- call the GitHub API with the n8n credential **"GitHub factory (n8n)"** (type: GitHub API access
  token). No tokens are in the JSON, only a reference to this credential;
- start with a `Config` Code node that holds the repo (`Niinyah/Soft-Ware-Factory`), the branch, the
  comment marker and the list of state labels;
- change state by sending one `PATCH /issues/N` with the full label list. That
  removes every other state label and keeps non-state labels such as `Flagged`.
  An issue never ends up with two state labels.

State labels: `Ideas`, `Refining`, `Ready for approval`, `Approved`, `Building`,
`Waiting for you`, `Stuck`, `Your QA`, `Done`.

## refine.json – "factory: refine"

**Triggers on**
- open issues labelled `Ideas`;
- open issues labelled `Ready for approval` whose newest comment does **not**
  contain `<!-- factory -->`, meaning a human has replied to the spec.

**Changes**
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
is labelled `Building`.

**Changes**: sets `Building` on the oldest `Approved` issue (by creation date).
Only one issue per run, and none while another is building.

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

## How to import

For each file in `factory/workflows/`:

1. In n8n, go to **Workflows → Create workflow → ⋯ menu → Import from File…** and pick the file.
2. Open any GitHub HTTP node. If n8n shows the credential as missing (credential IDs differ
   between n8n instances), select **"GitHub factory (n8n)"** in every GitHub HTTP node.
3. For `refine.json`: check the LLM sub-node and its credential (see above).
4. Run it once with **Execute workflow** and check the result before you activate it.

After you change a workflow in n8n, export it again and replace the file in
`factory/workflows/`, so the repo keeps matching what runs. These files were exported with
`docker exec n8n n8n export:workflow --id=<ID> --pretty --output=<file>`; the `shared` block
(owner project name and email) is removed before committing.

Workflow IDs in n8n: refine `4mwRFazzmTe1Spt2`, start `po6TekhtnHCskipO`, track-prs `dmndfcQ5bykIZgtI`.

## Tests

The JavaScript in the Code nodes is unit-tested straight from the exported JSON:

```
node factory/tests/workflow-logic.test.mjs
```

The tests cover candidate selection, label replacement, prompt filling, the comment marker,
start's one-at-a-time rule and track-prs precedence. HTTP and LLM nodes are not exercised.
