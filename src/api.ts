/** Public trusted-plugin API. Install one extension factory, not multiple A2UI tool owners. */
export { createA2uiExtension, type A2uiExtensionOptions } from "../index.js";
export { registerA2uiTools, type A2uiToolPresentations, type A2uiToolDetails } from "./tools.js";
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
export { defineTuiCatalog, type TuiCatalogOptions } from "./provider.js";
export { tuiCatalog, TUI_CATALOG_ID, TUI_COMPONENT_APIS } from "./catalog.js";
export {
  TUI_WIDGETS,
  asString,
  bindingValue,
  childNodes,
  clean,
  imageSource,
  MAX_IMAGE_BYTES,
  writable,
  type TuiComponentApi,
  type WidgetDefinition,
  type WidgetContext,
  type NodeWidget,
  type Props,
  type RenderHost,
} from "./renderer.js";
export { Catalog, spec, type ComponentApi, type FunctionImplementation } from "@a2ui/web_core/catalog";
export { z } from "zod";
export { createExpressAdapter, decompileExpress, type ExpressAdapterOptions } from "./inference.js";
export {
  DynamicStringSchema,
  DynamicNumberSchema,
  ChildSchema,
  ChildListSchema,
  ActionSchema,
} from "@a2ui/web_core/v1_0";
