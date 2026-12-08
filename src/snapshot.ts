/** Backwards-compatible terminal defaults. Renderer-neutral code uses processing.ts. */
import { defaultRegistry } from "./catalog.js";
import * as processing from "./processing.js";
import type { CatalogRegistry } from "./registry.js";
import type { JsonValue } from "./protocol.js";

export { updateMessages } from "./processing.js";
export const presentMessages = (value: unknown, registry = defaultRegistry): JsonValue[] =>
  processing.presentMessages(value, registry);
export const createProcessor = (onOutbound?: (message: unknown) => void, registry = defaultRegistry) =>
  processing.createProcessor(registry, onOutbound);
export const rendererCapabilities = (registry = defaultRegistry): Record<string, unknown> =>
  processing.rendererCapabilities(registry);
export const compactSurfaceState = (
  messages: JsonValue[],
  overrides: { metadata?: unknown } = {},
  registry: CatalogRegistry = defaultRegistry,
): JsonValue[] => processing.compactSurfaceState(messages, registry, overrides);
export const callRendererFunction = (input: unknown, registry = defaultRegistry): Promise<JsonValue> =>
  processing.callRendererFunction(input, registry);
