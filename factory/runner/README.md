# Runner

The runner does what n8n cannot: for an issue N it checks out the repo on branch
`issue-N`, runs the coding agent (Claude Code) headless, checks the agent's work
itself, pushes the branch and keeps the result until n8n has acted on it.
It runs one task at a time.

Python 3 standard library only, no pip packages. One file: `runner.py`.

## Setup

1. Create a **fine-grained personal access token** on GitHub:
   - Repository access: only this repository.
   - Permissions: **Contents: Read and write**. Nothing else.
2. Copy the example config and fill it in:
   ```
   cp factory/runner/.env.example factory/runner/.env
   ```

   | variable | meaning | default |
   |---|---|---|
   | `RUNNER_GITHUB_TOKEN` | the token from step 1 | required |
   | `RUNNER_REPO` | `owner/name`, e.g. `Niinyah/Soft-Ware-Factory` | required |
   | `RUNNER_SECRET` | shared secret n8n sends as header `X-Runner-Secret` | required |
   | `RUNNER_HOST` | IP address to listen on | `127.0.0.1` |
   | `RUNNER_PORT` | HTTP port | `8787` |
   | `RUNNER_TIMEOUT_MIN` | minutes before the agent is killed (a float is fine) | `30` |
   | `RUNNER_AGENT_CMD` | command that starts the agent | `claude` |

   Variables already set in the environment take precedence over `.env`.
   For tests only, `RUNNER_REMOTE_URL` replaces the GitHub URL (e.g. with a local
   bare repo) and `RUNNER_HOME` moves `work/`, `logs/` and `state.json`.
3. Make sure `claude` is installed and logged in on this machine, and that
   `git` (2.31 or newer) and `node` are on the `PATH`.

`.env`, `state.json`, `work/` and `logs/` are in `factory/runner/.gitignore`.

## Start

From the repo root:

```
python3 factory/runner/runner.py
```

It listens on `RUNNER_HOST:RUNNER_PORT`, by default `127.0.0.1:8787`, so only
this machine can reach it. Set `RUNNER_HOST` to another IP address (e.g.
`0.0.0.0`) only if n8n runs somewhere that cannot reach 127.0.0.1; an invalid
address stops the runner at start with an error. The secret is what protects it. Stop it with
Ctrl+C; a running agent is killed. A task that was running when the runner
stopped is reported as `stuck` with reason `runner restarted` on the next start.

## HTTP API

Every request must carry the header `X-Runner-Secret: <RUNNER_SECRET>`,
otherwise the answer is `401`.

| request | answer |
|---|---|
| `POST /tasks` body `{"issue": N, "title": "...", "spec": "...", "discussion": "..."}` | `202 {"status":"started"}` at once; the job runs in the background. `409` if a task is already running. `400` if `issue` is not a positive integer or `spec` is empty. |
| `GET /results` | `200`, a JSON list of finished results not yet acknowledged, oldest first |
| `DELETE /results/<issue>` | acknowledge: `200 {"acknowledged": N}`, or `404` if there is no such result. n8n calls this after acting on the result. |
| `GET /health` | `200 {"busy": true|false, "issue": N|null}` |

A result:

```json
{"issue": 12, "status": "done", "summary": "...", "question": null,
 "reason": null, "branch": "issue-12",
 "tests": {"passed": 23, "failed": 0, "tail": "...last 40 lines..."},
 "flagged": false, "flagged_files": [], "duration_s": 412,
 "finished_at": "2026-12-16T10:24:00Z", "log": "logs/issue-12-20261216T101708Z.log"}
```

- `status`: `done`, `question` or `stuck`.
- `question`: only set for `question`, otherwise `null`.
- `reason`: only set for `stuck`: `timeout`, `no status line`, `no change`,
  `tests failed`, `push failed`, `agent stuck` (the agent said so itself),
  `runner restarted`, or `runner error: ...` (e.g. git clone failed).
- `tests`: `null` when the runner did not run the tests (only done for `done`).
- `log`: path relative to `factory/runner/`.

Results are stored in `factory/runner/state.json`, so they survive a restart.
A new result for the same issue replaces the old one.

## What a job does

1. Works in `factory/runner/work/issue-N`: clones the repo there if needed,
   otherwise fetches. Your own checkout is never touched.
2. If `origin/issue-N` exists (a retry, or an answered question) it continues on
   that branch; otherwise it creates `issue-N` from `origin/main`. Local leftovers
   from an earlier run are reset.
3. Builds the prompt: the spec, then the discussion, then the instruction to
   follow `CLAUDE.md`, commit but not push, and end with one JSON status line.
4. Starts the agent in its own process group, in the job folder:
   ```
   claude -p "<prompt>" --output-format json --permission-mode acceptEdits
     --allowedTools "Read" "Edit" "Write" "Glob" "Grep"
       "Bash(node --test *)" "Bash(git status*)" "Bash(git diff*)"
       "Bash(git log*)" "Bash(git add *)" "Bash(git commit *)" "Bash(ls *)"
     --disallowedTools "Bash(git push *)" "WebFetch" "WebSearch" "mcp__*"
   ```
   stdout and stderr go to `factory/runner/logs/issue-N-<timestamp>.log`,
   together with the prompt, the test output and the runner's own notes.
5. After `RUNNER_TIMEOUT_MIN` minutes the whole process group is killed.
6. Parses the agent's status line (see below), runs its own checks, and pushes
   `issue-N` for `done` and `question`. Never `main`.

## The agent's permissions, and why

The agent runs unattended, so it gets only what building and testing the app
needs:

- **Read, Edit, Write, Glob, Grep**: read and change files. `acceptEdits` lets
  it edit inside the job folder without asking; anything else that would need
  a prompt is refused, because nobody is there to answer.
- **`node --test`**: run the app's tests itself, as `CLAUDE.md` requires.
- **`git status/diff/log/add/commit`**: commit its work on the branch. It
  cannot check out other branches, reset, or rewrite history.
- **`ls`**: look around.
- **No `git push`**, no web access, no MCP servers. Only the runner pushes, after
  its own checks, so nothing unchecked reaches GitHub, and the agent never needs
  the token.

The agent never sees the runner's secrets: every `RUNNER_*` variable is removed
from its environment, and the token is never written into the clone. The
runner gives it to git only through environment variables for its own git
commands (`GIT_CONFIG_*`, not on the command line). Because the agent can write
into `.git/`, the runner restores `.git/config` from a copy made at clone time
and removes non-sample hooks before it runs git again, and it runs all of its git
commands with `core.hooksPath=/dev/null`. Its test run gets the cleaned
environment too.

## What the runner checks itself

It does not trust the agent's word:

- **Status line**: the `result` field of the JSON output; the last line in it
  that parses as JSON with a `status` key (surrounding backticks allowed). If
  there is none, or the status is not `done`, `question` or `stuck`:
  `stuck`, reason `no status line`.
- **`done` without commits** ahead of `origin/main`: `stuck`, reason `no change`.
- **Tests**: for `done`, if `app/tests` exists it runs
  `node --test 'app/tests/*.test.js'` itself and records the pass and fail
  counts and the last 40 lines of output. If they fail: `stuck`, reason
  `tests failed` (not pushed).
- **Forbidden files**: if the diff against `origin/main` changes or deletes
  existing files under `app/tests/`, or touches anything under `.github/`, the
  result has `flagged: true` and `flagged_files`. Flagging does not change the
  status; n8n adds the `Flagged` label and a human looks. (Pushing
  `.github/workflows/` also needs the Workflows permission, which the token
  does not have, so such a push fails: `push failed`.)

## Tests

```
python3 -m unittest discover factory/runner/tests
```

They use a local bare git repo instead of GitHub and `tests/fake_agent.py`
instead of Claude (via `RUNNER_AGENT_CMD`). Covered: done (with test run and
push), question, stuck, invalid output, missing status line, timeout (whole
process group killed), no change, failing tests, flagged files, retry on an
existing branch, agent hooks not run, results surviving a restart, 401 without
or with a wrong secret, 409 when busy, the result/acknowledge cycle and bad
requests. Tests that run `node` are skipped if it is not installed.
