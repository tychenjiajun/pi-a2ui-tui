import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { Session, SurfaceRecord } from "./session.js";
import type { A2uiToolDetails, A2uiToolPresentations } from "./tools.js";
import { isRecord, terminalText } from "./protocol.js";

const SURFACE_CARD_ENTRY = "a2ui-surface-card";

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

/** All terminal-only formatting, mounting, focus and shortcuts live in this adapter. */
export function installTuiPresentation(pi: ExtensionAPI, session: Session): A2uiToolPresentations {
  // Nested calls have no transcript tool-result renderer. This durable UI-only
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
    description: "Focus the newest A2UI card with controls, or the newest card if none have controls",
    handler: async (ctx) => {
      if (!session.focusNewest()) ctx.ui.notify("No live A2UI surface to focus.", "info");
    },
  });
  // The single command that governs the interaction hints around a surface.
  pi.registerCommand("a2ui-guidance", {
    description: "Show or hide the A2UI surface interaction hints",
    getArgumentCompletions: (prefix) => {
      const items = [
        { value: "on", label: "on — show the interaction hints" },
        { value: "off", label: "off — hide the interaction hints" },
      ].filter((item) => item.value.startsWith(prefix.trim().toLowerCase()));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      const request = args.trim().toLowerCase();
      if (request && request !== "on" && request !== "off") {
        ctx.ui.notify("Usage: /a2ui-guidance [on|off]", "warning");
        return;
      }
      const visible = request ? request === "on" : !session.guidance;
      session.setGuidance(visible);
      ctx.ui.notify(`A2UI interaction hints ${visible ? "shown" : "hidden"}.`, "info");
    },
  });

  return {
    present_a2ui: {
      renderCall(args, theme) {
        const title = isRecord(args) ? args.title : undefined;
        return new Text(
          theme.fg("toolTitle", theme.bold("present_a2ui ")) +
            theme.fg("muted", terminalText(typeof title === "string" ? title : "")),
          0,
          0,
        );
      },
      renderResult(result) {
        const details = result.details as A2uiToolDetails | undefined;
        const record = cardReference(details);
        if (!record || details?.status !== "displayed")
          return new Text(details?.message ?? "A2UI surface unavailable.", 0, 0);
        return session.card(record);
      },
    },
    update_a2ui: {
      renderCall(args, theme) {
        const surfaceId = isRecord(args) ? args.surfaceId : undefined;
        return new Text(
          theme.fg("toolTitle", theme.bold("update_a2ui ")) +
            theme.fg("muted", terminalText(typeof surfaceId === "string" ? surfaceId : "")),
          0,
          0,
        );
      },
      renderResult(result) {
        const details = result.details as A2uiToolDetails | undefined;
        return new Text(details?.status === "error" ? (details.message ?? "A2UI update failed.") : "", 0, 0);
      },
    },
    list_a2ui_catalogs: {
      renderCall(_args, theme) {
        return new Text(theme.fg("toolTitle", theme.bold("list_a2ui_catalogs")), 0, 0);
      },
      renderResult(result, _options, theme) {
        const details = result.details as A2uiToolDetails | undefined;
        if (details?.status === "error") return new Text(details.message ?? "A2UI catalogs unavailable.", 0, 0);
        return new Text(
          theme.fg("muted", "A2UI catalogs " + terminalText((details?.catalogIds ?? []).join(", "))),
          0,
          0,
        );
      },
    },
    call_a2ui_renderer: {
      renderCall(_args, theme) {
        return new Text(theme.fg("toolTitle", theme.bold("call_a2ui_renderer")), 0, 0);
      },
      renderResult(result, _options, theme) {
        const details = result.details as A2uiToolDetails | undefined;
        if (details?.status === "error") return new Text(details.message ?? "A2UI renderer function failed.", 0, 0);
        return new Text(theme.fg("muted", "A2UI renderer function"), 0, 0);
      },
    },
  };
}

/** A2UI messages carry JSON strings; render other producers' content blocks as text. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      const text = isRecord(part) ? part.text : undefined;
      return typeof text === "string" ? text : "[non-text content]";
    })
    .join("\n");
}
