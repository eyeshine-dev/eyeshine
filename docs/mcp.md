# MCP server

`eyeshine mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio. It lets an AI
assistant (Claude Code, VS Code, Cursor, any MCP client) inspect your visual-test runs: what failed, why, the images,
and which regions would describe legitimate dynamic content.

It is **read-only**. There is no tool to approve, reject or update baselines: those decisions are reserved for people
(DECISIONS.md D-020). The assistant can point you to `eyeshine ui` or `eyeshine approve` instead.

## Setup

Run it from the project root (where `eyeshine.config.*` lives); it reads the same configuration as the other commands.

```json
{
  "mcpServers": {
    "eyeshine": { "command": "npx", "args": ["eyeshine", "mcp"] }
  }
}
```

## Tools

| Tool               | Input                                                       | Returns                                                                         |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `list_runs`        | `limit` (1–100, default 10)                                 | Finalised runs, newest first, with status counts                                |
| `get_run`          | `runId`                                                     | Run summary, every check that did not pass (message, review state) and warnings |
| `get_check`        | `runId`, `checkId`                                          | Status, message, warnings, region results, AI verdicts and review state         |
| `get_check_images` | `runId`, `checkId`, `kinds?` (`baseline`, `actual`, `diff`) | PNG images                                                                      |
| `suggest_regions`  | `runId`, `checkId`                                          | A regions sidecar file with one AI region per changed area, in CSS pixels       |

Every tool answers with text for the model and `structuredContent` for clients that use it. Unknown runs or checks and
invalid arguments are reported as tool errors (`isError: true`), so the model can correct itself.

`suggest_regions` proposes rectangles only. The prompts are placeholders: review them, describe what may change and
what must stay the same, then save the file under `regionsDir` (`eyeshine/regions/<checkId>.json` by default).

## Protocol

- Transport: stdio, one JSON-RPC 2.0 message per line; stdout carries protocol messages only (diagnostics go to
  stderr).
- Lifecycle: `initialize` / `notifications/initialized`, protocol versions 2025-11-25, 2025-06-18 and 2025-03-26 (the
  client's version when supported, else the newest). Requests sent without the handshake are served too.
- Methods: `tools/list`, `tools/call`, `ping`. Unknown tools are a JSON-RPC error (-32602).
- Files are read through the same path sandbox as the review UI: only artifacts inside the run directory.
