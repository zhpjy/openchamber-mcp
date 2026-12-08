# openchamber-mcp

MCP server that exposes the local **OpenChamber** control plane to any external MCP client over the Model Context Protocol.

OpenChamber itself only consumes MCP (Settings → MCP); this project is the bridge in the other direction: an MCP **server** wrapping OpenChamber's desktop control API, so external agents (Claude Desktop, other IDE agents, custom scripts) can create sessions, send prompts, manage schedules, and browse projects/models on this machine.

## Architecture

```
external MCP client ──Streamable HTTP + Bearer──▶ openchamber-mcp ──HTTP──▶ OpenChamber desktop control API
                                                   (this project)            http://127.0.0.1:<desktopLocalPort>/api/openchamber/control
```

- Transport: MCP **Streamable HTTP** (stateful, one MCP session per client)
- Auth: `Authorization: Bearer <token>`, token from `OPENCHAMBER_MCP_TOKEN`
- Backend: OpenChamber local control API. Desktop mode reads `desktopLocalPort` from `~/.config/openchamber/settings.json`; serve mode discovers its port and UI password from `~/.config/openchamber/run/openchamber-<port>.json`. Serve mode logs in and refreshes its client token when needed. Port and credentials are re-read for each control call, so restarts and password changes are picked up automatically.

## Tools

| Tool | Description |
|---|---|
| `session.create` | Create a session in a directory or project (optional first prompt) |
| `session.send` | Send a prompt to a session (optionally wait for idle) |
| `session.list` | List sessions with filters (`inWork`, `busy`, `query`, …) |
| `session.status` | busy / idle / waiting |
| `session.messages` | Read text messages of a session |
| `session.fork` | Fork a session at a message, optional new prompt |
| `session_done` | Mark one or more sessions done (clears `inWork`, like the UI's Done button) |
| `schedule.list` | Scheduled tasks + scheduler status for a project |
| `schedule.create` | Create a task (daily / weekly / once / cron) |
| `schedule.update` | Change a task in place |
| `schedule.run` | Run a task now |
| `schedule.delete` | Delete a task |
| `schedule.toggle` | Enable / disable a task |
| `projects.list` | Configured projects (use `id` as `projectId`) |
| `models.list` | Default / favorite / recent models |
| `models.search` | Search the model catalog |

## Setup

Requirements: Node.js ≥ 18, OpenChamber desktop or `serve` instance running on the same machine. In `serve` mode, the instance run file must be readable by the MCP process (the OpenChamber CLI creates it with user-only permissions).

```bash
npm install
npm run build
```

### Run

```bash
OPENCHAMBER_MCP_TOKEN=<your-secret> node dist/src/index.js
```

Environment variables:

| Variable | Default | Description |
|---|---|---|
| `OPENCHAMBER_MCP_TOKEN` | — | **Required.** Bearer token clients must present. Server refuses to start without it. |
| `OPENCHAMBER_MCP_INSECURE` | — | Set to `1` to run without a token (loopback only; not recommended). |
| `OPENCHAMBER_MCP_PORT` | `8765` | Port this server listens on. |
| `OPENCHAMBER_MCP_HOST` | `127.0.0.1` | Bind address. Keep loopback unless you know why not. |

Generate a token, e.g.: `openssl rand -hex 32`

Health check: `curl http://127.0.0.1:8765/health`

## Connect an external client

Endpoint: `http://127.0.0.1:8765/mcp` (Streamable HTTP), header `Authorization: Bearer <token>`.

### Claude Desktop

`claude_desktop_config.json` (Settings → Developer → Edit Config), using an mcp-remote proxy since Claude Desktop speaks stdio:

```json
{
  "mcpServers": {
    "openchamber": {
      "command": "npx",
      "args": [
        "mcp-remote",
        "http://127.0.0.1:8765/mcp",
        "--header",
        "Authorization: Bearer <your-secret>"
      ]
    }
  }
}
```

### Generic Streamable HTTP clients

Any client that supports MCP Streamable HTTP with custom headers works directly:

```
URL:    http://127.0.0.1:8765/mcp
Header: Authorization: Bearer <your-secret>
```

### SDK client (TypeScript)

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "my-agent", version: "1.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL("http://127.0.0.1:8765/mcp"), {
    requestInit: { headers: { authorization: "Bearer <your-secret>" } },
  }),
);
const res = await client.callTool({ name: "session.list", arguments: { limit: 5 } });
```

## Typical flow

1. `projects.list` → pick a `projectId` (or pass an absolute `directory`)
2. `session.create` with a `prompt` → get `sessionId` + `directory`
3. `session.send` / `session.status` / `session.messages` to drive and watch it
4. `schedule.create` to automate recurring prompts

## Development

```bash
npm run dev     # run from source with tsx
npm run build   # compile to dist/
npm test        # end-to-end test: starts server in-process, connects an SDK client,
                # checks auth, handshake, tool list, session.list, projects.list
```

`npm test` requires OpenChamber desktop to be running locally (read-only calls only).

## Security notes

- The control API on loopback currently requires no auth of its own; this server's Bearer token is the only gate for external clients. Never expose the MCP port beyond loopback without a strong token.
- No tokens or credentials are stored in the repo; everything comes from the environment.