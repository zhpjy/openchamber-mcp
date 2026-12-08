/**
 * Minimal end-to-end test: starts the MCP server in-process on an ephemeral
 * port, connects with the official SDK client over Streamable HTTP, lists
 * tools and calls a few read-only ones against the live OpenChamber instance.
 *
 * Run: npm test
 */
import http from "node:http";
import { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/index.js";
import { loadConfig } from "../src/config.js";

const TEST_TOKEN = "test-token-" + Date.now();

async function main(): Promise<void> {
  process.env.OPENCHAMBER_MCP_TOKEN = TEST_TOKEN;
  const config = loadConfig();
  const app = createApp(config);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/mcp`;
  console.log(`test server on ${baseUrl}, control API ${config.controlBaseUrl}`);

  let failures = 0;
  const check = (name: string, ok: boolean, detail = ""): void => {
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
  };

  // 1. Unauthenticated request must be rejected.
  {
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    check("auth: no token -> 401", res.status === 401, `status=${res.status}`);
  }

  // 2. Wrong token must be rejected.
  {
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    check("auth: wrong token -> 401", res.status === 401, `status=${res.status}`);
  }

  // 3. Real client connection with the correct token.
  const client = new Client({ name: "openchamber-mcp-test", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(baseUrl), {
    requestInit: { headers: { authorization: `Bearer ${TEST_TOKEN}` } },
  });
  await client.connect(transport);
  check("connect: MCP handshake over Streamable HTTP", true);

  // 4. Tools are listed.
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  const expected = [
    "session.create",
    "session.send",
    "session.list",
    "session.status",
    "session.messages",
    "session.fork",
    "session_done",
    "schedule.list",
    "schedule.create",
    "schedule.update",
    "schedule.run",
    "schedule.delete",
    "schedule.toggle",
    "projects.list",
    "models.list",
    "models.search",
  ];
  const missing = expected.filter((n) => !names.includes(n));
  check("tools: all 16 tools registered", missing.length === 0, missing.join(",") || `${names.length} tools`);

  // 5. Call session.list against the live OpenChamber instance.
  const listRes = await client.callTool({ name: "session.list", arguments: { limit: 3 } });
  const listText = (listRes.content as Array<{ type: string; text: string }>)[0].text;
  let parsed: { sessions?: unknown[] } = {};
  try {
    parsed = JSON.parse(listText);
  } catch {}
  check(
    "call: session.list returns sessions",
    !listRes.isError && Array.isArray(parsed.sessions),
    `${parsed.sessions?.length ?? 0} sessions`,
  );

  // 6. Call projects.list.
  const projRes = await client.callTool({ name: "projects.list", arguments: {} });
  const projText = (projRes.content as Array<{ type: string; text: string }>)[0].text;
  let projParsed: { projects?: unknown[] } = {};
  try {
    projParsed = JSON.parse(projText);
  } catch {}
  check(
    "call: projects.list returns projects",
    !projRes.isError && Array.isArray(projParsed.projects),
    `${projParsed.projects?.length ?? 0} projects`,
  );

  // 7. Error surfacing: unknown session id should come back as a tool error, not a crash.
  const badRes = await client.callTool({
    name: "session.status",
    arguments: { sessionId: "ses_doesnotexist" },
  });
  check(
    "errors: unknown session -> isError result",
    Boolean(badRes.isError),
    ((badRes.content as Array<{ type: string; text: string }>)[0].text || "").slice(0, 80),
  );

  await client.close();
  server.close();

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(1);
});