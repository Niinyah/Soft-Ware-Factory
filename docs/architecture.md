# Architecture

The factory has four parts: GitHub holds everything the factory knows, n8n
orchestrates, the runner does what n8n cannot, and the coding agent writes the
code. Everything except GitHub and the model APIs runs on one machine.

```mermaid
flowchart TB
    you(["<b>You</b><br/>write issues · approve · answer · review PRs"])
    gh[("<b>GitHub</b><br/>issue = task · label = state<br/>comments = spec, questions, answers<br/>pull request = result · branch issue-N")]

    subgraph mac["Developer machine"]
        direction LR
        subgraph docker["Docker"]
            n8n["<b>n8n</b><br/>refine · start<br/>collect · track-prs"]
        end
        ollama["<b>Ollama</b><br/>local 8B model<br/>AI step: refinement"]
        runner["<b>Runner</b> · Python :8787<br/>clone · start agent · 30 min timeout<br/>own checks: commits, tests, Flagged<br/>resets .git before push"]
        subgraph clone["work/issue-N (separate clone)"]
            agent["<b>Coding agent</b><br/>Claude Code, claude -p<br/>tool allowlist<br/>no push · no token"]
        end
    end

    model[("Anthropic API")]

    you -->|"issues · labels · comments · merge"| gh
    n8n <-->|"polls 1–2 min · labels · comments · opens PRs<br/><i>token A: Issues + PRs rw, Contents r</i>"| gh
    ollama <-->|"rough task + template<br/>→ spec"| n8n
    n8n <-->|"HTTP + X-Runner-Secret<br/>POST /tasks · GET /results"| runner
    runner -->|"spec + discussion"| agent
    agent --> model
    runner -->|"push issue-N only<br/><i>token B: Contents rw</i>"| gh
```

## Task states

Each label is a state. Orange: you act. Purple: the AI works. Pink: n8n moves
the task on.

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Ideas: you create the issue
    Ideas --> Refining: n8n (refine)
    Refining --> ReadyForApproval: AI posts the spec
    ReadyForApproval --> Refining: you comment
    ReadyForApproval --> Approved: only you
    Approved --> Building: n8n (start), one at a time
    Building --> WaitingForYou: agent asks
    WaitingForYou --> Approved: you answer (n8n)
    Building --> Stuck: failed, no change,<br/>tests failed or > 30 min
    Stuck --> Approved: you retry
    Stuck --> Done: you close (drop)
    Building --> YourQA: n8n (collect) opens the PR
    YourQA --> Approved: you close the PR + comment
    YourQA --> Done: merge or close (n8n, track-prs)
    Done --> [*]

    ReadyForApproval: Ready for approval
    WaitingForYou: Waiting for you
    YourQA: Your QA

    classDef human fill:#f9d0a0,stroke:#c98a3c,color:#3b2a14
    classDef ai fill:#d8c8f0,stroke:#8a72b8,color:#2a2140
    classDef auto fill:#f4c6d0,stroke:#c07a8a,color:#3b1c24
    class Ideas,ReadyForApproval,WaitingForYou,Stuck,YourQA human
    class Refining,Building ai
    class Approved,Done auto
```

## Trust boundaries

| Part | Holds | Can | Cannot |
|---|---|---|---|
| n8n | Token A (Issues, PRs read/write; Contents read) | Read the repo, change labels, comment, open PRs | Push code |
| Runner | Token B (Contents read/write), runner secret | Clone, push `issue-N` | Push to main (never tries); push `.github/workflows/` (token lacks the right) |
| Coding agent | Nothing | Edit files in its clone, run `node --test`, local git | Push, use the web, use MCP, read the tokens (removed from its environment) |
| You | Everything | Approve, merge, publish workflows in n8n | — |
