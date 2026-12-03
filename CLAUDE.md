# Rules for coding-agent runs in this repo

This repo is a software factory. GitHub issues are tasks, labels are states,
n8n orchestrates, and a coding agent (you) builds. These rules apply to every
run, whatever the issue says.

## The app
- The chess game in app/ is a single-page HTML/CSS/JavaScript app. No framework,
  no build step, no npm dependencies.
- app/engine/: pure game logic (ES modules, no DOM). Everything here has tests.
- app/ui/: rendering and input in the browser. Checked manually.
- app/index.html: entry point. It loads ES modules, so it does not work when
  opened directly as a file (file://). Serve it with a local server instead:
  run `python3 -m http.server 8000 --directory app` from the repo root, then
  open http://localhost:8000 in a browser. Stop the server with Ctrl+C.
- Tests: app/tests/*.test.js, run with `node --test 'app/tests/*.test.js'`
  (keep the quotes; `node --test app/tests/` fails on Node 24).

## Branch
- For issue N, work only on branch `issue-N`. Create it from `main` if it does
  not exist.
- Never commit to `main`, never push to `main`, never merge anything.

## When the specification is unclear
- If the specification is ambiguous, contradicts itself, or leaves out
  something that changes what gets built: ask, do not guess.
- Ask by ending the run with status `question` (see below). Put one concrete
  question in the `question` field.

## Tests
- Write tests for everything that can be tested automatically, and run them.
- Run the full test suite, not only your new tests.
- Report the results (command, passed/failed counts, failures) in your final
  summary. Do not claim tests pass without having run them.

## Files you must not touch
- Never modify existing tests, and never modify anything under `.github/`,
  unless the task explicitly says so.
- Do not edit `factory/` (workflows, prompts, runner) unless the task is about
  the factory itself.

## Final line
End EVERY run with exactly one final line of JSON, and nothing after it:

```
{"status":"done|question|stuck","summary":"...","question":"...or null"}
```

- `done`: the task is built, tests run, and the work is committed and pushed to `issue-N`.
- `question`: you need an answer from the human before you can continue.
- `stuck`: you cannot finish (failing environment, impossible requirement, out of time).
- `question` is a string when status is `question`, otherwise `null`.
