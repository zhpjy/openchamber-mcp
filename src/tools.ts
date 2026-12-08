import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { controlCall, ControlError } from "./control.js";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function jsonResult(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function errorResult(err: unknown): ToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Strip undefined values so the control API only sees explicitly provided inputs. */
function clean<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as Partial<T>;
}

async function call(action: string, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const res = await controlCall(action, input);
    return jsonResult(res.data);
  } catch (err) {
    if (err instanceof ControlError) return errorResult(err);
    throw err;
  }
}

export function registerTools(server: McpServer): void {
  // ---------- session ----------

  server.registerTool(
    "session.create",
    {
      title: "Create a session",
      description:
        "Create an OpenChamber session in a directory or project. " +
        "Provide either directory (absolute path) or projectId (from projects.list). " +
        "Use the returned directory for later session actions.",
      inputSchema: {
        directory: z.string().optional().describe("Absolute directory path"),
        projectId: z.string().optional().describe("Project id from projects.list"),
        title: z.string().optional(),
        prompt: z.string().optional().describe("Optional first prompt to send"),
        wait: z.boolean().optional().describe("Wait until the session becomes idle"),
        timeout: z.number().optional().describe("Wait timeout in seconds (max 86400)"),
        model: z
          .string()
          .optional()
          .describe("Model as provider/model, e.g. openai/gpt-6-luna"),
        agent: z.string().optional(),
        ownWork: z
          .boolean()
          .optional()
          .describe("Run as own work nested under the caller session (agent tooling)"),
      },
    },
    async (args) =>
      call(
        "session.create",
        clean({
          directory: args.directory,
          projectId: args.projectId,
          title: args.title,
          prompt: args.prompt,
          wait: args.wait,
          timeout: args.timeout,
          model: args.model,
          agent: args.agent,
          ownWork: args.ownWork,
        }),
      ),
  );

  server.registerTool(
    "session.send",
    {
      title: "Send a prompt",
      description: "Send a new prompt to an existing session.",
      inputSchema: {
        sessionId: z.string().describe("Target session id"),
        prompt: z.string().describe("Prompt text"),
        wait: z.boolean().optional().describe("Wait until the session becomes idle"),
        lastAssistant: z
          .boolean()
          .optional()
          .describe("Include the last assistant text after waiting"),
        timeout: z.number().optional().describe("Wait timeout in seconds"),
        model: z.string().optional(),
        agent: z.string().optional(),
      },
    },
    async (args) =>
      call(
        "session.send",
        clean({
          sessionId: args.sessionId,
          prompt: args.prompt,
          wait: args.wait,
          lastAssistant: args.lastAssistant,
          timeout: args.timeout,
          model: args.model,
          agent: args.agent,
        }),
      ),
  );

  server.registerTool(
    "session.list",
    {
      title: "List sessions",
      description:
        "List OpenChamber sessions, newest first. Filters like inWork/busy/leads/mine " +
        "span every project unless scoped with directory/projectId.",
      inputSchema: {
        directory: z.string().optional().describe("Filter by directory"),
        projectId: z.string().optional(),
        limit: z.number().optional().describe("Max sessions (default 10)"),
        all: z.boolean().optional().describe("Include archived sessions"),
        withStatus: z.boolean().optional().describe("Include idle/busy/waiting status"),
        inWork: z.boolean().optional(),
        busy: z.boolean().optional(),
        query: z.string().optional().describe("Title words filter"),
      },
    },
    async (args) =>
      call(
        "session.list",
        clean({
          directory: args.directory,
          projectId: args.projectId,
          limit: args.limit,
          all: args.all,
          withStatus: args.withStatus,
          inWork: args.inWork,
          busy: args.busy,
          query: args.query,
        }),
      ),
  );

  server.registerTool(
    "session.status",
    {
      title: "Check session status",
      description: "Status of a session: busy, idle, or waiting for user input.",
      inputSchema: { sessionId: z.string() },
    },
    async (args) => call("session.status", { sessionId: args.sessionId }),
  );

  server.registerTool(
    "session.messages",
    {
      title: "Read session messages",
      description: "Text messages and sessionStatus of a session.",
      inputSchema: { sessionId: z.string() },
    },
    async (args) => call("session.messages", { sessionId: args.sessionId }),
  );

  server.registerTool(
    "session.fork",
    {
      title: "Fork a session",
      description: "Fork a session at a message (default: latest); optional new prompt.",
      inputSchema: {
        sessionId: z.string(),
        messageId: z.string().optional().describe("Fork from this message"),
        prompt: z.string().optional(),
        wait: z.boolean().optional(),
        timeout: z.number().optional(),
      },
    },
    async (args) =>
      call(
        "session.fork",
        clean({
          sessionId: args.sessionId,
          messageId: args.messageId,
          prompt: args.prompt,
          wait: args.wait,
          timeout: args.timeout,
        }),
      ),
  );

  server.registerTool(
    "session_done",
    {
      title: "Mark sessions done",
      description:
        "Mark one or more sessions done: clears the in-work (inWork) state, exactly like the " +
        "Done button in the OpenChamber UI. Nothing is archived or deleted, and a later message " +
        "puts the session back in work. Returns one entry per session; a session that cannot be " +
        "marked (unknown id, In work turned off in Settings, ...) is listed under failed.",
      inputSchema: {
        sessionId: z.string().optional().describe("Session id to mark done"),
        sessionIds: z
          .array(z.string())
          .optional()
          .describe("Several session ids to mark done in one call"),
        note: z
          .string()
          .optional()
          .describe(
            "Free-text reason. OpenChamber's done state stores no note, so it is echoed back " +
              "and not persisted.",
          ),
      },
    },
    async (args) => {
      const ids = [...new Set([...(args.sessionId ? [args.sessionId] : []), ...(args.sessionIds ?? [])])]
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length === 0) {
        return errorResult(new Error("sessionId or sessionIds is required"));
      }

      const marked: unknown[] = [];
      const failed: Array<{ sessionId: string; error: string }> = [];
      for (const sessionId of ids) {
        try {
          marked.push((await controlCall("session.markDone", { sessionId })).data);
        } catch (err) {
          failed.push({ sessionId, error: err instanceof Error ? err.message : String(err) });
        }
      }

      const payload: Record<string, unknown> = { marked, failed };
      if (args.note !== undefined) {
        payload.note = {
          stored: false,
          reason: "OpenChamber keeps no note on the done state; the note is not persisted.",
          text: args.note,
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        ...(failed.length > 0 ? { isError: true } : {}),
      };
    },
  );

  // ---------- schedule ----------

  server.registerTool(
    "schedule.list",
    {
      title: "List scheduled tasks",
      description: "Scheduled tasks and scheduler status for a project or directory.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
      },
    },
    async (args) =>
      call("schedule.list", clean({ projectId: args.projectId, directory: args.directory })),
  );

  server.registerTool(
    "schedule.create",
    {
      title: "Create a scheduled task",
      description:
        "Create a scheduled task. Requires name, prompt, exactly one schedule selector " +
        "(daily HH:mm | weekly weekdays+time | once date+time | cron), and model unless " +
        "targetSessionId is set.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
        name: z.string(),
        prompt: z.string(),
        daily: z.string().optional().describe("Daily time HH:mm"),
        weekly: z.string().optional().describe("Comma-separated weekdays 0-6, e.g. '1,3,5'"),
        once: z.string().optional().describe("One-off date YYYY-MM-DD"),
        cron: z.string().optional().describe("Cron expression"),
        time: z.string().optional().describe("HH:mm, required with weekly or once"),
        timezone: z.string().optional().describe("IANA timezone"),
        model: z.string().optional().describe("provider/model"),
        agent: z.string().optional(),
        targetSessionId: z.string().optional(),
        disabled: z.boolean().optional(),
      },
    },
    async (args) =>
      call(
        "schedule.create",
        clean({
          projectId: args.projectId,
          directory: args.directory,
          name: args.name,
          prompt: args.prompt,
          daily: args.daily,
          weekly: args.weekly,
          once: args.once,
          cron: args.cron,
          time: args.time,
          timezone: args.timezone,
          model: args.model,
          agent: args.agent,
          targetSessionId: args.targetSessionId,
          disabled: args.disabled,
        }),
      ),
  );

  server.registerTool(
    "schedule.update",
    {
      title: "Update a scheduled task",
      description: "Change a scheduled task in place; pass only the fields that change.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
        taskId: z.string(),
        name: z.string().optional(),
        prompt: z.string().optional(),
        daily: z.string().optional(),
        weekly: z.string().optional(),
        once: z.string().optional(),
        cron: z.string().optional(),
        time: z.string().optional(),
        timezone: z.string().optional(),
        model: z.string().optional(),
        agent: z.string().optional(),
        targetSessionId: z.string().optional(),
        disabled: z.boolean().optional(),
      },
    },
    async (args) =>
      call(
        "schedule.update",
        clean({
          projectId: args.projectId,
          directory: args.directory,
          taskId: args.taskId,
          name: args.name,
          prompt: args.prompt,
          daily: args.daily,
          weekly: args.weekly,
          once: args.once,
          cron: args.cron,
          time: args.time,
          timezone: args.timezone,
          model: args.model,
          agent: args.agent,
          targetSessionId: args.targetSessionId,
          disabled: args.disabled,
        }),
      ),
  );

  server.registerTool(
    "schedule.run",
    {
      title: "Run a scheduled task",
      description: "Run a scheduled task now.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
        taskId: z.string(),
      },
    },
    async (args) =>
      call(
        "schedule.run",
        clean({ projectId: args.projectId, directory: args.directory, taskId: args.taskId }),
      ),
  );

  server.registerTool(
    "schedule.delete",
    {
      title: "Delete a scheduled task",
      description: "Delete a scheduled task.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
        taskId: z.string(),
      },
    },
    async (args) =>
      call(
        "schedule.delete",
        clean({ projectId: args.projectId, directory: args.directory, taskId: args.taskId }),
      ),
  );

  server.registerTool(
    "schedule.toggle",
    {
      title: "Enable or disable a scheduled task",
      description: "Enable (disabled=false) or disable (disabled=true) a scheduled task.",
      inputSchema: {
        projectId: z.string().optional(),
        directory: z.string().optional(),
        taskId: z.string(),
        disabled: z.boolean(),
      },
    },
    async (args) =>
      call(
        "schedule.toggle",
        clean({
          projectId: args.projectId,
          directory: args.directory,
          taskId: args.taskId,
          disabled: args.disabled,
        }),
      ),
  );

  // ---------- projects & models ----------

  server.registerTool(
    "projects.list",
    {
      title: "List projects",
      description:
        "List configured projects (id, path, label). Use an id as projectId for " +
        "session.create and schedule actions.",
      inputSchema: {},
    },
    async () => call("projects.list", {}),
  );

  server.registerTool(
    "models.list",
    {
      title: "List model preferences",
      description: "Default, favorite and recent models.",
      inputSchema: {},
    },
    async () => call("models.list", {}),
  );

  server.registerTool(
    "models.search",
    {
      title: "Search models",
      description: "Search the model catalog; favorites and recents come first.",
      inputSchema: {
        query: z.string().optional(),
        provider: z.string().optional(),
        all: z.boolean().optional().describe("Include hidden/non-preferred models"),
        limit: z.number().optional(),
        offset: z.number().optional(),
      },
    },
    async (args) =>
      call(
        "models.search",
        clean({
          query: args.query,
          provider: args.provider,
          all: args.all,
          limit: args.limit,
          offset: args.offset,
        }),
      ),
  );
}