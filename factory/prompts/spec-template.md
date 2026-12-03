<!-- spec:start v1 -->
## Task: <short imperative title>

**Size:** S | M | L
<!-- S: < 10 min agent work. M: 10–25 min. L: too big for one 30-min run → split it. -->

### Goal
<One or two sentences: what exists when this is done that does not exist now.>

### Why
<The reason for the task. Gives the agent a basis for small decisions the spec does not cover.>

### Depends on
<#N, #M — or "none". A task must not be approved before its dependencies are Done.>

### Context
<Where in the repo this lives, and what already exists that the agent should build on.>
- Relevant paths: `<path>`, `<path>`
- Existing behaviour to keep: <...>

### In scope
- <concrete thing to build>
- <...>

### Out of scope
- <thing the agent must NOT do, even if it seems helpful>
- <...>

### Constraints
- <language, libraries allowed/forbidden, style, performance, files not to touch>

### Acceptance criteria
<Each one checkable by a test or by one concrete manual step. No "works well", no "is clean".>
1. Given <state>, when <action>, then <observable result>.
2. ...

### Tests
- Write tests for: <criteria numbers that can be automated>
- Run with: `<exact command>`
- Manual check for: <criteria that cannot be automated, and how>

### Assumptions
<What the refinement step assumed because the rough task did not say. The human vetoes these before approving.>
- <...>

### Open questions
<Questions the human must answer before approval. If this list is not empty, the task is not ready.>
- <...> — or "none"

### Definition of done (fixed — same for every task)
- Work only on branch `issue-<N>`; never commit to main.
- All acceptance criteria met; all tests (new and existing) pass.
- Existing tests and `.github/` unchanged unless this spec says otherwise.
- If anything above is unclear during the build: ask, do not guess.
- End the run with exactly one JSON line:
  `{"status":"done|question|stuck","summary":"...","question":"...or null"}`
<!-- spec:end -->
