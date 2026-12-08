import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  /** Bearer token required on incoming MCP requests. Undefined means no auth (insecure opt-in only). */
  token: string | undefined;
  /** Base URL of the OpenChamber desktop control API. */
  controlBaseUrl: string;
  port: number;
  host: string;
}

const SETTINGS_PATH = join(homedir(), ".config", "openchamber", "settings.json");

/** Read desktopLocalPort from OpenChamber settings. The port can change between runs, so this is re-read per request by the caller via readControlPort(). */
export function readControlPort(): number | undefined {
  try {
    if (!existsSync(SETTINGS_PATH)) return undefined;
    const settings = JSON.parse(readFileSync(SETTINGS_PATH, "utf8")) as {
      desktopLocalPort?: unknown;
    };
    return typeof settings.desktopLocalPort === "number"
      ? settings.desktopLocalPort
      : undefined;
  } catch {
    return undefined;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const token = env.OPENCHAMBER_MCP_TOKEN?.trim() || undefined;
  const insecure = env.OPENCHAMBER_MCP_INSECURE === "1";

  if (!token && !insecure) {
    throw new Error(
      "OPENCHAMBER_MCP_TOKEN is not set. Refusing to start without authentication.\n" +
        "Set OPENCHAMBER_MCP_TOKEN to a secret value, or set OPENCHAMBER_MCP_INSECURE=1 " +
        "to run without auth (loopback only, not recommended).",
    );
  }

  const port = readControlPort();
  if (!port) {
    throw new Error(
      `Could not read desktopLocalPort from ${SETTINGS_PATH}. ` +
        "Is OpenChamber desktop installed and running?",
    );
  }

  return {
    token,
    controlBaseUrl: `http://127.0.0.1:${port}`,
    port,
    host: env.OPENCHAMBER_MCP_HOST?.trim() || "127.0.0.1",
  };
}