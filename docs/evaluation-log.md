# Evaluation log

| date | issue | what happened | where I stepped in |
|------|-------|---------------|--------------------|
| 2026-12-03 | – | Skeleton and three workflows built by Claude Code via n8n MCP; not activated before review. Workflows validated in n8n (0 errors); Code-node logic unit-tested locally (23 checks); not executed in n8n (no instance-level MCP token). | Set `WEBHOOK_SECURITY_MODE=moderate` in the n8n-mcp config (Claude was blocked from editing it) and fixed a missing comma; supplied the GitHub credential ID because the API key cannot list credentials. |
| 2026-12-16 | – | Runner (`factory/runner/`) built directly with Claude Code, outside the factory, because of the deadline. Python stdlib only; 24 unittest tests with a fake agent and a local bare repo. Not yet run against GitHub with the real agent. | Gave the full specification (API, agent permissions, checks) in one prompt; the runner was not built through an issue. |
