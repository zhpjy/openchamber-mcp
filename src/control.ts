import { readControlPort, readOpenChamberUiPassword } from "./config.js";

export interface ControlResult {
  ok: boolean;
  /** Parsed JSON body of the control API response. */
  data: unknown;
  /** HTTP status code. */
  status: number;
}

let cachedClientToken: { port: number; password: string; token: string } | undefined;

export class ControlError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "ControlError";
  }
}

/**
 * Call the OpenChamber desktop control API:
 * POST {controlBaseUrl}/api/openchamber/control  body: {action, input}
 *
 * The desktop port can change between OpenChamber restarts, so it is resolved
 * from settings.json on every call unless an explicit baseUrl is configured.
 */
export async function controlCall(
  action: string,
  input: Record<string, unknown> = {},
  opts: { baseUrl?: string; timeoutMs?: number } = {},
): Promise<ControlResult> {
  const port = requirePort();
  const baseUrl = opts.baseUrl ?? `http://127.0.0.1:${port}`;
  const url = `${baseUrl}/api/openchamber/control`;
  const password = readOpenChamberUiPassword(port);

  let token = password ? await getClientToken(port, password, baseUrl) : undefined;
  let res = await sendControlRequest(url, action, input, opts.timeoutMs, token);
  if (res.status === 401 && password) {
    cachedClientToken = undefined;
    token = await getClientToken(port, password, baseUrl);
    res = await sendControlRequest(url, action, input, opts.timeoutMs, token);
  }

  const text = await res.text();
  const data = parseResponse(text);
  if (!res.ok) {
    const msg = data && typeof data === "object" && "error" in data
      ? String(data.error)
      : `HTTP ${res.status}`;
    throw new ControlError(`Control API error for ${action}: ${msg}`, res.status, data);
  }
  return { ok: true, data, status: res.status };
}

async function getClientToken(port: number, password: string, baseUrl: string): Promise<string> {
  if (cachedClientToken?.port === port && cachedClientToken.password === password) {
    return cachedClientToken.token;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/auth/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password, issueClientToken: true, clientLabel: "openchamber-mcp" }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new ControlError(`Failed to authenticate with OpenChamber: ${errorMessage(err)}`, 0);
  }

  const data = parseResponse(await response.text());
  const token = data && typeof data === "object" && "clientToken" in data
    ? data.clientToken
    : undefined;
  if (!response.ok || typeof token !== "string" || token.length === 0) {
    throw new ControlError("OpenChamber login failed; check the serve UI password and client-token support.", response.status, data);
  }
  cachedClientToken = { port, password, token };
  return token;
}

async function sendControlRequest(
  url: string,
  action: string,
  input: Record<string, unknown>,
  timeoutMs: number | undefined,
  token: string | undefined,
): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ action, input }),
      signal: AbortSignal.timeout(timeoutMs ?? 120_000),
    });
  } catch (err) {
    throw new ControlError(
      `Failed to reach OpenChamber control API at ${url}: ${errorMessage(err)}`,
      0,
    );
  }
}

function parseResponse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function requirePort(): number {
  const port = readControlPort();
  if (!port) {
    throw new ControlError(
      "Could not resolve OpenChamber desktop port from settings.json (desktopLocalPort).",
      0,
    );
  }
  return port;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}