import { readControlPort } from "./config.js";

export interface ControlResult {
  ok: boolean;
  /** Parsed JSON body of the control API response. */
  data: unknown;
  /** HTTP status code. */
  status: number;
}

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
  const baseUrl = opts.baseUrl ?? `http://127.0.0.1:${requirePort()}`;
  const url = `${baseUrl}/api/openchamber/control`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, input }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
  } catch (err) {
    throw new ControlError(
      `Failed to reach OpenChamber control API at ${url}: ${errorMessage(err)}`,
      0,
    );
  }

  let data: unknown;
  const text = await res.text();
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new ControlError(`Control API error for ${action}: ${msg}`, res.status, data);
  }

  return { ok: true, data, status: res.status };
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