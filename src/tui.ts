import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Session } from "./session.js";
import { TUI_CATALOG_ID, tuiCatalog } from "./catalog.js";
import { CatalogRegistry, type RuntimeCatalog } from "./registry.js";
import { loadConfiguration } from "./config.js";
import { validateTuiCatalog } from "./provider.js";
import { rendererCapabilities } from "./processing.js";
import { createExpressAdapter } from "./inference.js";
import { errorMessage } from "./protocol.js";
import { registerA2uiTools, guardA2uiToolConflicts } from "./tools.js";
import { TuiBackend } from "./tui-backend.js";
import { installTuiPresentation } from "./tui-presentation.js";

/** Options for the packaged terminal host, not requirements of the shared tools. */
export interface A2uiExtensionOptions {
  catalogs?: readonly RuntimeCatalog[];
  defaultCatalogId?: string;
  /** Read global and trusted project JSON configuration on session_start. Default: true. */
  loadConfig?: boolean;
  /** Optional config root for SDK embeddings; defaults to Pi's getAgentDir(). */
  agentDir?: string;
}

/** Load one terminal host instead of also installing the default extension. */
export function createA2uiExtension(options: A2uiExtensionOptions = {}) {
  return (pi: ExtensionAPI): void => a2uiTui(pi, options);
}

export function a2uiTui(pi: ExtensionAPI, options: A2uiExtensionOptions = {}): void {
  for (const catalog of options.catalogs ?? []) validateTuiCatalog(catalog);
  const initialRegistry = new CatalogRegistry(
    [tuiCatalog, ...(options.catalogs ?? [])],
    options.defaultCatalogId ?? TUI_CATALOG_ID,
  );
  const session = new Session(pi, initialRegistry);
  const backend = new TuiBackend(session);
  registerA2uiTools(
    pi,
    backend,
    installTuiPresentation(pi, session),
    createExpressAdapter({
      registry: () => session.registry,
      catalogForSurface: (surfaceId) => session.catalogForSurface(surfaceId),
    }),
  );

  pi.on("before_agent_start", (event) => {
    if (backend.unavailable) return;
    const { model, snapshots } = session.snapshotForTurn();
    session.persistTurn(snapshots);
    if (!event) return;
    const metadata = {
      // Pi-internal lifecycle context, not a standard A2UI protocol envelope.
      liveSurfaces: snapshots.map(({ surfaceId, title }) => ({ surfaceId, title })),
      a2uiRendererCapabilities: rendererCapabilities(session.registry),
      a2uiHost: session.interaction,
      ...(Object.keys(model).length ? { a2uiRendererDataModel: { version: "1.0", surfaces: model } } : {}),
    };
    return { message: { customType: "a2ui-context", content: JSON.stringify(metadata), display: false } };
  });

  pi.on("session_start", (_event, ctx) => {
    session.dispose();
    backend.reset();
    try {
      const projectTrusted = ctx.isProjectTrusted?.() === true;
      if (
        options.loadConfig !== false &&
        !projectTrusted &&
        existsSync(resolve(ctx.cwd ?? process.cwd(), ".pi/a2ui/config.json"))
      )
        ctx.ui.notify(
          "Project A2UI configuration was ignored because the project is not trusted. Review it, use /trust, then restart Pi.",
          "warning",
        );
      const registry =
        options.loadConfig === false
          ? initialRegistry
          : loadConfiguration({
              agentDir: options.agentDir ?? getAgentDir(),
              cwd: ctx.cwd ?? process.cwd(),
              projectTrusted,
              catalogs: options.catalogs,
              defaultCatalogId: options.defaultCatalogId,
            });
      session.configure(registry);
      if (ctx.mode === "tui") session.bind(ctx);
      session.restore(ctx);
    } catch (error) {
      backend.fail(error);
      ctx.ui.notify(`A2UI configuration failed: ${errorMessage(error)}`, "error");
    }
    guardA2uiToolConflicts(pi, ctx);
  });
  pi.on("session_tree", (_event, ctx) => {
    if (!backend.unavailable) session.restore(ctx);
  });
  pi.on("session_before_switch", () => session.dispose());
  pi.on("session_before_fork", () => session.dispose());
  pi.on("session_before_tree", () => session.dispose());
  pi.on("session_shutdown", () => session.dispose());
}
