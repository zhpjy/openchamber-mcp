# openchamber-mcp

让外部系统通过 MCP（Model Context Protocol）操作 OpenChamber 的桥接服务器。

## 背景

OpenChamber 本身不对外提供 MCP server（它的 MCP 支持是消费方向：Settings → MCP 挂外部工具）。
它对外的控制入口是：

- 控制 API：`POST http://127.0.0.1:<port>/api/openchamber/control`，body 为 `{action, input}`
  - session：`session.create / send / list / status / messages / fork / moveToWorktree`
  - schedule：`schedule.list / create / update / run / delete / toggle`
  - 其他：`projects.list`、`models.list`、`models.search`
- `openchamber` CLI：`~/.bun/bin/openchamber`（session / schedule / projects / models，支持 `--json`）

运行时端口在 `~/.config/openchamber/settings.json` 的 `desktopLocalPort`。

## 目标

把上述控制面包装成标准 MCP server，供任意外部 MCP 客户端使用：

- 传输：MCP Streamable HTTP
- 认证：Bearer token（`Authorization: Bearer <token>`，token 由环境变量或配置提供）
- 技术栈：Node.js + TypeScript，官方 `@modelcontextprotocol/sdk`

## 状态

开发中（由 OpenChamber lead 会话负责实现）。