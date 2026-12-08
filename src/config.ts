import { readFileSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  /** Bearer token required on incoming MCP requests. Undefined means no auth (insecure opt-in only). */
  token: string | undefined;
  /** Base URL of the local OpenChamber control API. */
  controlBaseUrl: string;
  port: number;
  host: string;
}

const OPENCHAMBER_DIR = join(homedir(), ".config", "openchamber");
const SETTINGS_PATH = join(OPENCHAMBER_DIR, "settings.json");

interface OpenChamberInstance {
  port?: unknown;
  uiPassword?: unknown;
  startedAt?: unknown;
}

function isPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
}

function readInstanceFiles(): OpenChamberInstance[] {
  try {
    return readdirSync(join(OPENCHAMBER_DIR, "run"))
      .filter((name) => /^openchamber-\d+\.json$/.test(name))
      .map((name) => {
        try {
          const value: unknown = JSON.parse(readFileSync(join(OPENCHAMBER_DIR, "run", name), "utf8"));
          if (!value || typeof value !== "object") return {};
          return {
            port: "port" in value ? value.port : undefined,
            uiPassword: "uiPassword" in value ? value.uiPassword : undefined,
            startedAt: "startedAt" in value ? value.startedAt : undefined,
          };
        } catch {
          return {};
        }
      })
      .filter((instance) => isPort(instance.port))
      .sort((a, b) => Number(b.startedAt ?? 0) - Number(a.startedAt ?? 0));
  } catch {
    return [];
  }
}

/** Resolve the active control port from desktop settings or a running serve instance. */
export function readControlPort(): number | undefined {
  try {
    if (existsSync(SETTINGS_PATH)) {
      const settings: unknown = JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
      if (settings && typeof settings === "object" && "desktopLocalPort" in settings && isPort(settings.desktopLocalPort)) {
        return settings.desktopLocalPort;
      }
    }
  } catch {
    // A malformed settings file can still be recovered from the serve instance file.
  }
  const instance = readInstanceFiles()[0];
  return isPort(instance?.port) ? instance.port : undefined;
}

/** Serve mode stores its UI password in a mode-0600 run file. */
export function readOpenChamberUiPassword(port: number): string | undefined {
  const password = readInstanceFiles().find((instance) => instance.port === port)?.uiPassword;
  return typeof password === "string" && password.length > 0 ? password : undefined;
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
      `Could not find an OpenChamber control port in ${SETTINGS_PATH} or ${join(OPENCHAMBER_DIR, "run")}. ` +
        "Is OpenChamber running?",
    );
  }

  return {
    token,
    controlBaseUrl: `http://127.0.0.1:${port}`,
    port,
    host: env.OPENCHAMBER_MCP_HOST?.trim() || "127.0.0.1",
  };
}