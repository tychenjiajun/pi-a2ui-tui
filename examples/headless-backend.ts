import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Catalog, spec } from "@a2ui/web_core/catalog";
import { DynamicStringSchema } from "@a2ui/web_core/v1_0";
import { ResolvedBinding } from "@a2ui/web_core/resolution";
// Installed hosts use pi-a2ui-tui/tools and pi-a2ui-tui/core instead.
import {
  registerA2uiTools,
  guardA2uiToolConflicts,
  type A2uiBackend,
  type A2uiCallContext,
  type A2uiPresentRequest,
  type A2uiPresentResult,
  type A2uiUpdateRequest,
  type A2uiUpdateResult,
  type A2uiCatalogListing,
} from "../src/tools.js";
import {
  CatalogRegistry,
  SurfaceRuntime,
  A2uiInputError,
  presentMessages,
  updateMessages,
  callRendererFunction,
  getValue,
  createExpressAdapter,
  z,
  type JsonValue,
} from "../src/core.js";

const labelCatalog = new Catalog(
  "urn:example:a2ui:labels:v1",
  "1.0",
  [
    {
      name: "Label",
      schema: spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] }),
    },
  ],
  [
    {
      name: "echo",
      returnType: "string",
      allowedCallers: "rendererOrAgent",
      schema: z.object({ value: z.string() }),
      execute: (args) => args.value,
    },
  ],
  undefined,
  "Use one root Label with a text string or binding. This host produces static text only; ask for answers in plain text.",
);

/** Minimal non-terminal backend: no terminal widgets, cards, themes or terminal session. */
export class LabelBackend implements A2uiBackend {
  readonly registry = new CatalogRegistry([labelCatalog], labelCatalog.id);
  private readonly surfaces = new Map<string, SurfaceRuntime>();
  private readonly interaction = { renderer: "headless-label", interactive: false };

  private text(surface: SurfaceRuntime): string {
    const root = surface.rootNode;
    if (!root) return "";
    const prop = getValue(root.props).text;
    const value = prop instanceof ResolvedBinding ? prop.value : prop;
    return typeof value === "string" ? value : "";
  }

  present(request: A2uiPresentRequest, context: A2uiCallContext): A2uiPresentResult {
    context.signal?.throwIfAborted();
    const messages = presentMessages(request.messages, this.registry);
    const surfaceId = (messages[0] as { createSurface: { surfaceId: string } }).createSurface.surfaceId;
    if (this.surfaces.has(surfaceId))
      throw new A2uiInputError("INTEGRITY_ERROR", `Surface ${surfaceId} already exists.`);
    const surface = new SurfaceRuntime({
      surfaceId,
      messages,
      registry: this.registry,
      // This example is non-interactive and does not persist surfaces. A real
      // interactive host owns action delivery, user-event validation and restore.
      onOutbound() {},
      notify() {},
      onInvalidate() {},
    });
    this.surfaces.set(surfaceId, surface);
    return { surfaceId, title: request.title, text: this.text(surface), ...this.interaction };
  }

  update(request: A2uiUpdateRequest, context: A2uiCallContext): A2uiUpdateResult {
    context.signal?.throwIfAborted();
    const surface = this.surfaces.get(request.surfaceId);
    if (!surface) throw new A2uiInputError("INTEGRITY_ERROR", `Unknown surface ${request.surfaceId}.`);
    const messages = updateMessages(request.surfaceId, request.messages);
    surface.apply(messages);
    const deleted = messages.some(
      (message) => typeof message === "object" && message !== null && "deleteSurface" in message,
    );
    if (deleted) {
      surface.dispose();
      this.surfaces.delete(request.surfaceId);
      return { deleted, ...this.interaction };
    }
    return { deleted, text: this.text(surface), ...this.interaction };
  }

  listCatalogs(request: { includeSchemas: boolean }, _context: A2uiCallContext): A2uiCatalogListing {
    return {
      catalogs: [{ ...this.registry.definitions(request.includeSchemas)[0], catalogId: labelCatalog.id }],
      defaultCatalogId: labelCatalog.id,
      instructions: labelCatalog.instructions,
      ...this.interaction,
    };
  }

  callRenderer(request: { message: unknown }, _context: A2uiCallContext): Promise<JsonValue> {
    return callRendererFunction(request.message, this.registry);
  }

  dispose(): void {
    for (const surface of this.surfaces.values()) surface.dispose();
    this.surfaces.clear();
  }
}

// Load INSTEAD OF the default extension. This example intentionally provides no
// persistence or interactive transport; it demonstrates tool/backend separation.
export default function headlessHost(pi: ExtensionAPI): void {
  const backend = new LabelBackend();
  registerA2uiTools(pi, backend, {}, createExpressAdapter({ registry: backend.registry }));
  pi.on("session_start", (_event, ctx) => {
    backend.dispose();
    guardA2uiToolConflicts(pi, ctx);
  });
  pi.on("session_before_switch", () => backend.dispose());
  pi.on("session_before_fork", () => backend.dispose());
  pi.on("session_before_tree", () => backend.dispose());
  pi.on("session_tree", () => backend.dispose());
  pi.on("session_shutdown", () => backend.dispose());
}
