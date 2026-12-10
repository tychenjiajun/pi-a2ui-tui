/** Renderer-neutral Node runtime: no Pi/TUI imports, widget construction or file discovery. */
export type {
  A2uiBackend,
  A2uiCallContext,
  A2uiExpressAdapter,
  A2uiExpressRequest,
  A2uiInteraction,
  A2uiPresentRequest,
  A2uiPresentResult,
  A2uiUpdateRequest,
  A2uiUpdateResult,
  A2uiCatalogListing,
} from "./backend.js";
export { CatalogRegistry, type RuntimeCatalog } from "./registry.js";
export { SurfaceRuntime, type SurfaceRuntimeOptions, type SurfaceError, type RuntimeAction } from "./runtime.js";
export {
  presentMessages,
  updateMessages,
  createProcessor,
  compactSurfaceState,
  rendererCapabilities,
  callRendererFunction,
} from "./processing.js";
export { A2uiInputError, type JsonValue } from "./protocol.js";
export { childNodes } from "./tree.js";
export { getValue, effect } from "@a2ui/web_core/reactivity";
export { z } from "zod";
export { createExpressAdapter, decompileExpress, type ExpressAdapterOptions } from "./inference.js";
