#!/usr/bin/env node
import express from "express";
import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig, type Config } from "./config.js";
import { registerTools } from "./tools.js";

const SESSION_ID_HEADER = "mcp-session-id";

function createServer(): McpServer {
  const server = new McpServer({ name: "openchamber-mcp", version: "0.1.0" });
  registerTools(server);
  return server;
}

function authMiddleware(token: string | undefined) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!token) {
      // Insecure opt-in mode: no token configured, no check.
      next();
      return;
    }
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Missing or malformed Authorization header" },
        id: null,
      });
      return;
    }
    const presented = header.slice("Bearer ".length).trim();
    // Constant-time-ish comparison; token is a shared secret of modest length.
    if (presented.length !== token.length || !timingSafeEqual(presented, token)) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Invalid token" },
        id: null,
      });
      return;
    }
    next();
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function createApp(config: Config): express.Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware(config.token));

  // Stateful mode: one transport (and McpServer) per MCP session.
  const transports = new Map<string, StreamableHTTPServerTransport>();

  app.post("/mcp", async (req: Request, res: Response) => {
    try {
      const sessionId = req.headers[SESSION_ID_HEADER] as string | undefined;

      if (sessionId) {
        const transport = transports.get(sessionId);
        if (!transport) {
          res.status(404).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Session not found" },
            id: null,
          });
          return;
        }
        await transport.handleRequest(req, res, req.body);
        return;
      }

      if (!isInitializeRequest(req.body)) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: no valid initialize request" },
          id: null,
        });
        return;
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport);
        },
      });
      transport.onclose = () => {
        const id = transport.sessionId;
        if (id) transports.delete(id);
      };

      const server = createServer();
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("[openchamber-mcp] POST /mcp error:", err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal error" },
          id: null,
        });
      }
    }
  });

  const handleSessionRequest = async (req: Request, res: Response) => {
    const sessionId = req.headers[SESSION_ID_HEADER] as string | undefined;
    if (!sessionId || !transports.has(sessionId)) {
      res.status(404).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Session not found" },
        id: null,
      });
      return;
    }
    await transports.get(sessionId)!.handleRequest(req, res);
  };

  app.get("/mcp", handleSessionRequest);
  app.delete("/mcp", handleSessionRequest);

  app.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      controlBaseUrl: config.controlBaseUrl,
      auth: config.token ? "bearer" : "none",
    });
  });

  return app;
}

function main(): void {
  const config = loadConfig();
  const app = createApp(config);

  const listenPort = Number(process.env.OPENCHAMBER_MCP_PORT ?? 8765);
  const httpServer = app.listen(listenPort, config.host, () => {
    const addr = httpServer.address();
    const port = typeof addr === "object" && addr ? addr.port : "?";
    console.log(`[openchamber-mcp] listening on http://${config.host}:${port}/mcp`);
    console.log(
      `[openchamber-mcp] control API: ${config.controlBaseUrl} (auth: ${config.token ? "bearer token" : "NONE (insecure)"})`,
    );
  });
}

// Only run main when executed directly (not when imported by tests).
const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("/index.ts") ||
    process.argv[1].endsWith("/index.js") ||
    import.meta.url === `file://${process.argv[1]}`);
if (isMain) {
  main();
}