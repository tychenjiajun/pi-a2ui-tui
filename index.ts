import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Session, type SurfaceRecord } from "./src/session.js";
import { CATALOG_INSTRUCTIONS, TUI_CATALOG_ID, catalogDefinition } from "./src/catalog.js";
import { callRendererFunction, rendererCapabilities } from "./src/snapshot.js";
import { A2uiInputError, errorMessage, isRecord, terminalText, type JsonValue } from "./src/protocol.js";

const TOOL_NAMES = ["present_a2ui", "update_a2ui", "list_a2ui_catalogs", "call_a2ui_renderer"];
const SURFACE_CARD_ENTRY = "a2ui-surface-card";

// Keep envelope semantics in the SDK, but expose their required object shape
// to tool callers so arrays of JSON strings are rejected at the tool boundary.
const a2uiMessageParameter = Type.Object(
  {},
  {
    additionalProperties: true,
    description: "An A2UI v1.0 message object, not a string containing JSON.",
  },
);

const presentParameters = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 120, description: "Card title." }),
  messages: Type.Array(a2uiMessageParameter, {
    description: `A2UI v1.0 createSurface (catalogId ${TUI_CATALOG_ID}), updateComponents and updateDataModel messages for one surface. Pass message objects, not JSON strings.`,
  }),
});
const updateParameters = Type.Object({
  surfaceId: Type.String({ minLength: 1, description: "ID of an existing live surface." }),
  messages: Type.Array(a2uiMessageParameter, {
    description: "Ordered A2UI v1.0 update, function or deleteSurface message objects, not JSON strings.",
  }),
});
const catalogParameters = Type.Object({
  includeSchemas: Type.Optional(Type.Boolean({ description: "Include the full JSON Schema for the catalog." })),
});
const rendererParameters = Type.Object({
  message: Type.Any({ description: "A2UI v1.0 callRendererFunction envelope without a surfaceId." }),
});

interface ToolDetails {
  status: "displayed" | "applied" | "error";
  surfaceId?: string;
  cardId?: string;
  title?: string;
  warnings?: string[];
  errors?: Array<{ code: string; message: string; path?: string; surfaceId: string }>;
  message?: string;
  code?: string;
  path?: string;
  functionCallId?: string;
  response?: JsonValue;
}

function cardReference(value: unknown): Omit<SurfaceRecord, "state"> | undefined {
  if (!isRecord(value)) return;
  const { surfaceId, cardId, title } = value;
  if (
    typeof surfaceId !== "string" ||
    !surfaceId ||
    typeof cardId !== "string" ||
    !cardId ||
    typeof title !== "string" ||
    !title
  )
    return;
  return { surfaceId, cardId, title };
}

function failure(error: unknown): { content: Array<{ type: "text"; text: string }>; details: ToolDetails } {
  const protocol = error instanceof A2uiInputError ? error : undefined;
  const code = protocol?.code;
  const message = errorMessage(error);
  const payload: ToolDetails = {
    status: "error",
    message,
    ...(code ? { code } : {}),
    ...(protocol?.path ? { path: protocol.path } : {}),
    ...(protocol?.surfaceId ? { surfaceId: protocol.surfaceId } : {}),
    ...(protocol?.functionCallId ? { functionCallId: protocol.functionCallId } : {}),
  };
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    details: payload,
  };
}

export default function a2uiTui(pi: ExtensionAPI) {
  const session = new Session(pi);

  pi.registerTool({
    name: "present_a2ui",
    label: "Present A2UI",
    description:
      "Collect user input, choices or approval with an interactive A2UI v1.0 surface in the terminal. Returns before the user answers; the surface stays live across turns and actions arrive as follow-ups.",
    promptSnippet: "Collect user input, choices or approval with an interactive A2UI surface",
    promptGuidelines: [
      "Use for user decisions, clarification or approval before continuing, even if the user did not explicitly request a UI. This is an asynchronous ask_user-style interaction: wait for a real submitted action before gated work; rendering and prefilled defaults are not consent.",
      "Call list_a2ui_catalogs before composing a surface: this renderer implements a Pi terminal catalog, not the A2UI Basic Catalog.",
      "A surface is createSurface (catalogId urn:pi:a2ui:tui:v1) plus updateComponents/updateDataModel; the root component id is usually 'root'.",
      "Direct calls and codemode calls both render interactive cards. Input Enter needs an explicit submit action; users focus a surface with Ctrl+Alt+A, or Ctrl+Option+A on macOS.",
      "Prefer codemode, when available, for complex payloads: JSON.parse a catalog-matched example or build bindings, actions, components and messages in small consts. Pass messages as an array of objects, not stringified JSON. Small direct calls remain supported.",
      "Own the surface lifecycle: reuse live surfaces with update_a2ui and send deleteSurface when completed, cancelled or superseded. User folding does not delete a surface; liveSurfaces in a2ui-context lists the current surfaces.",
    ],
    parameters: presentParameters,
    async execute(_toolCallId, params) {
      try {
        const result = session.present({ title: params.title, messages: params.messages });
        const details: ToolDetails = {
          status: "displayed",
          surfaceId: result.surfaceId,
          cardId: result.cardId,
          title: result.title,
          ...(result.warnings.length ? { warnings: result.warnings } : {}),
          ...(result.errors.length ? { errors: result.errors } : {}),
        };
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "displayed",
                surfaceId: result.surfaceId,
                ...(result.warnings.length ? { warnings: result.warnings } : {}),
                ...(result.errors.length ? { errors: result.errors } : {}),
                ...(result.text ? { text: result.text } : {}),
              }),
            },
          ],
          details,
        };
      } catch (error) {
        return failure(error);
      }
    },
    renderCall(args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("present_a2ui ")) + theme.fg("muted", args.title ?? ""), 0, 0);
    },
    renderResult(result, _options, _theme) {
      const details = result.details as ToolDetails | undefined;
      const record = cardReference(details);
      if (!record || details?.status !== "displayed")
        return new Text(details?.message ?? "A2UI surface unavailable.", 0, 0);
      return session.card(record);
    },
  });

  pi.registerTool({
    name: "update_a2ui",
    label: "Update A2UI",
    description: "Send ordered A2UI v1.0 updates to a live surface, including deleteSurface.",
    parameters: updateParameters,
    async execute(_toolCallId, params) {
      try {
        const result = session.update(params.surfaceId, params.messages);
        const details: ToolDetails = {
          status: "applied",
          surfaceId: params.surfaceId,
          ...(result.warnings.length ? { warnings: result.warnings } : {}),
          ...(result.errors.length ? { errors: result.errors } : {}),
        };
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "applied",
                surfaceId: params.surfaceId,
                ...(result.deleted ? { deleted: true } : {}),
                ...(result.warnings.length ? { warnings: result.warnings } : {}),
                ...(result.errors.length ? { errors: result.errors } : {}),
                ...(result.text ? { text: result.text } : {}),
              }),
            },
          ],
          details,
        };
      } catch (error) {
        return failure(error);
      }
    },
    renderCall(args, theme) {
      return new Text(
        theme.fg("toolTitle", theme.bold("update_a2ui ")) + theme.fg("muted", String(args.surfaceId ?? "")),
        0,
        0,
      );
    },
    renderResult(result, _options, _theme) {
      const details = result.details as ToolDetails | undefined;
      if (details?.status === "error") return new Text(details.message ?? "A2UI update failed.", 0, 0);
      return new Text("", 0, 0);
    },
  });

  pi.registerTool({
    name: "list_a2ui_catalogs",
    label: "List A2UI Catalogs",
    description:
      "List the A2UI catalogs this renderer implements, with their components, props and composition instructions.",
    parameters: catalogParameters,
    async execute(_toolCallId, params) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              catalogs: [catalogDefinition(params.includeSchemas === true)],
              instructions: CATALOG_INSTRUCTIONS,
            }),
          },
        ],
        details: { catalogIds: [TUI_CATALOG_ID] },
      };
    },
    renderCall(_args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("list_a2ui_catalogs")), 0, 0);
    },
    renderResult(result, _options, theme) {
      return new Text(theme.fg("muted", "A2UI catalog " + TUI_CATALOG_ID), 0, 0);
    },
  });

  pi.registerTool({
    name: "call_a2ui_renderer",
    label: "Call A2UI Renderer",
    description: "Run a surface-less A2UI v1.0 callRendererFunction request against the terminal catalog functions.",
    parameters: rendererParameters,
    async execute(_toolCallId, params) {
      try {
        const response: JsonValue = await callRendererFunction(params.message);
        return {
          content: [{ type: "text", text: JSON.stringify(response) }],
          details: { status: "applied" as const, response },
        };
      } catch (error) {
        return failure(error);
      }
    },
    renderCall(_args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("call_a2ui_renderer")), 0, 0);
    },
    renderResult(_result, _options, theme) {
      return new Text(theme.fg("muted", "A2UI renderer function"), 0, 0);
    },
  });

  // Nested calls have no transcript tool-result renderer. A durable UI-only
  // entry mounts the same card without injecting a message or starting a turn.
  pi.registerEntryRenderer(SURFACE_CARD_ENTRY, (entry) => {
    const record = cardReference(entry.data);
    return record ? session.card(record) : new Text("A2UI surface unavailable.", 0, 0);
  });
  pi.on("tool_result", (event) => {
    if (event.toolName !== "present_a2ui" || !event.parentToolCallId || event.isError) return;
    const details = event.details;
    if (!isRecord(details) || details.status !== "displayed") return;
    const record = cardReference(details);
    if (record && session.surfaceIds().includes(record.surfaceId)) pi.appendEntry(SURFACE_CARD_ENTRY, record);
  });

  pi.registerMessageRenderer("a2ui-response", (message, _options, theme) => {
    const text = contentText(message.content);
    return new Text(theme.fg("muted", "A2UI action · " + terminalText(text).slice(0, 2000)), 0, 0);
  });

  pi.registerShortcut("ctrl+alt+a", {
    description: "Focus the newest A2UI surface",
    handler: async (ctx) => {
      if (!session.focusNewest()) ctx.ui.notify("No live A2UI surface to focus.", "info");
    },
  });

  pi.on("before_agent_start", (event) => {
    const { model, snapshots } = session.snapshotForTurn();
    session.persistTurn(snapshots);
    if (!event) return;
    const metadata = {
      // Pi-internal lifecycle context, not a standard A2UI protocol envelope.
      liveSurfaces: snapshots.map(({ surfaceId, title }) => ({ surfaceId, title })),
      a2uiRendererCapabilities: rendererCapabilities(),
      ...(Object.keys(model).length ? { a2uiRendererDataModel: { version: "1.0", surfaces: model } } : {}),
    };
    return {
      message: {
        customType: "a2ui-context",
        content: JSON.stringify(metadata),
        display: false,
      },
    };
  });

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode === "tui") session.bind(ctx);
    session.restore(ctx);
    guardToolConflicts(pi, ctx);
  });
  pi.on("session_tree", (_event, ctx) => {
    session.restore(ctx);
  });
  pi.on("session_before_switch", () => session.dispose());
  pi.on("session_before_fork", () => session.dispose());
  pi.on("session_before_tree", () => session.dispose());
  pi.on("session_shutdown", () => session.dispose());
}

/** A2UI messages carry a JSON string; render blocks from other producers as text. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    const text = part && typeof part === "object" ? (part as { text?: unknown }).text : undefined;
    parts.push(typeof text === "string" ? text : "[non-text content]");
  }
  return parts.join("\n");
}

/**
 * This extension keeps the protocol tool names. If another A2UI extension owns
 * them, the A2UI tools are deactivated instead of silently overriding them.
 */
function guardToolConflicts(pi: ExtensionAPI, ctx: ExtensionContext): void {
  let conflicts: string[] = [];
  try {
    const all = pi.getAllTools?.() ?? [];
    conflicts = all
      .filter((tool) => TOOL_NAMES.includes(tool.name))
      .filter((tool) => !String(tool.sourceInfo?.path ?? "").includes("pi-a2ui-tui"))
      .map((tool) => tool.name);
  } catch {
    return;
  }
  if (!conflicts.length) return;
  const active = pi.getActiveTools().filter((name) => !TOOL_NAMES.includes(name));
  pi.setActiveTools(active);
  ctx.ui.notify(
    `pi-a2ui-tui: ${conflicts.join(", ")} already registered by another extension. Uninstall one A2UI extension; the terminal tools are disabled for this session.`,
    "warning",
  );
}
