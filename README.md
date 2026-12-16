# Software Factory

A small software factory built for the AI course exam. I write a rough task as a
GitHub issue, an AI step in n8n rewrites it into a specification, I approve it,
and a coding agent (Claude Code) builds it on its own branch. The work comes back
as a pull request that I review before anything reaches `main`.

The factory reached **basic B** (fully automated from approval to pull request)
plus the runner's own checks from advanced. It builds a small chess game in `app/`.

![Architecture](docs/architecture.png)

More: [architecture and task states](docs/architecture.md) ·
[workflows](docs/workflows.md) · [runner](factory/runner/README.md) ·
[evaluation log](docs/evaluation-log.md)

## Tasks run through the factory

| Issue | Task | Mode |
|---|---|---|
| [#6](../../issues/6) | Make the chessboard | Basic A |
| [#8](../../issues/8) | Fix test command and local server in CLAUDE.md | Basic A |
| [#12](../../issues/12) | Show whose turn it is in the browser tab | Basic B |
| [#14](../../issues/14) | Save and load a game | Basic B |
| [#16](../../issues/16) | Keyboard shortcut for a new game (question path) | Basic B |
| [#18](../../issues/18) | Runner: only listen on localhost (stuck and retry) | Basic B |

Each issue links to its pull request and shows the label history.

## Repository

| Path | What |
|---|---|
| `factory/workflows/` | The four n8n workflows as JSON: refine, start, collect, track-prs |
| `factory/prompts/` | Specification template, example, and the AI step's prompt |
| `factory/runner/` | The runner: starts the coding agent, checks its work, pushes the branch |
| `app/` | The chess game the factory builds (HTML/CSS/JavaScript, no framework) |
| `docs/` | Architecture, workflow notes, evaluation log |
| `CLAUDE.md` | Rules every coding-agent run follows |

## Running it

1. **n8n** in Docker. Import the four workflows from `factory/workflows/` and
   create the credentials they use:
   - `GitHub factory (n8n)`: fine-grained token for this repo with Issues and
     Pull requests read/write, Contents read.
   - `Runner secret`: Header Auth, name `X-Runner-Secret`, value = `RUNNER_SECRET`.
   - An Ollama credential with base URL `http://host.docker.internal:11434`.

   Publish all four workflows.
2. **Ollama** running locally with the refinement model pulled
   (`ollama pull <model>`).
3. **Claude Code** installed and logged in on the same machine.
4. **The runner**: copy `factory/runner/.env.example` to `factory/runner/.env`,
   fill in a second fine-grained token (Contents read/write only) and a random
   secret, then from the repo root:

   ```bash
   python3 factory/runner/runner.py
   ```

5. Create an issue with the label **Ideas**. Then follow it on the issue: approve
   the spec by setting **Approved**, answer questions in comments, and review the
   pull request when it reaches **Your QA**.

To try the chess game: `python3 -m http.server 8000 --directory app` and open
http://localhost:8000.

## Tests

```bash
node --test 'app/tests/*.test.js'             # the chess game
python3 -m unittest discover factory/runner/tests   # the runner
```
