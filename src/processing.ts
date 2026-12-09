import { MessageProcessor } from "@a2ui/web_core/processing";
import { normalizeJson, A2uiInputError, MAX_MESSAGES, isRecord, protocolError, type JsonValue } from "./protocol.js";
import type { CatalogRegistry } from "./registry.js";

const UPDATE_KINDS = [
  "updateComponents",
  "updateDataModel",
  "deleteSurface",
  "callRendererFunction",
  "agentFunctionResponse",
];

const CREATE_KINDS = ["createSurface", "updateComponents", "updateDataModel"];

/** Reject remote `Image.src` values: this binding only reads data: URIs and local files. */
function assertImageSources(json: JsonValue[]): void {
  for (const message of json) {
    if (!isRecord(message)) continue;
    for (const kind of ["createSurface", "updateComponents"]) {
      const payload = message[kind];
      if (!isRecord(payload) || !Array.isArray(payload.components)) continue;
      for (const component of payload.components) {
        if (!isRecord(component) || component.component !== "Image") continue;
        const src = component.src;
        if (typeof src === "string" && /^(https?:)?\/\//i.test(src.trim()))
          throw new A2uiInputError(
            "UNSUPPORTED_A2UI",
            "Image.src must be a data: URI or an absolute local path; remote URLs are never fetched.",
            typeof component.id === "string" ? { path: `#/components/${component.id}/src` } : {},
          );
      }
    }
  }
}

/**
 * Validate initial messages against a session's registered catalogs.
 */
export function presentMessages(value: unknown, registry: CatalogRegistry): JsonValue[] {
  const json = normalizeJson(value, "messages");
  if (!Array.isArray(json) || !json.length || json.length > MAX_MESSAGES)
    throw new A2uiInputError("INVALID_ARGUMENTS", `messages must be an array of 1–${MAX_MESSAGES} A2UI messages.`);
  let surfaceId: string | undefined;
  let indexed = 0;
  for (const [index, message] of json.entries()) {
    if (!isRecord(message))
      throw new A2uiInputError("INVALID_A2UI", `messages[${index}] must be an A2UI message object.`);
    const keys = Object.keys(message).filter((key) => key !== "version");
    if (message.version !== "1.0" || keys.length !== 1 || !CREATE_KINDS.includes(keys[0]!))
      throw new A2uiInputError(
        "UNSUPPORTED_A2UI",
        `messages[${index}] must be a v1.0 createSurface, updateComponents or updateDataModel message.`,
      );
    const kind = keys[0]!;
    const payload = message[kind];
    if (!isRecord(payload))
      throw new A2uiInputError("INVALID_A2UI", `messages[${index}] has an invalid ${kind} payload.`);
    if (kind === "createSurface") {
      if (indexed > 0) throw new A2uiInputError("INVALID_A2UI", "createSurface must be the first message.");
      if (typeof payload.surfaceId !== "string" || !payload.surfaceId.trim())
        throw new A2uiInputError("INVALID_A2UI", "createSurface needs a surfaceId.");
      surfaceId = payload.surfaceId;
      const catalogId = payload.catalogId;
      if (catalogId === undefined) payload.catalogId = registry.defaultCatalogId;
      else if (typeof catalogId !== "string")
        throw new A2uiInputError("UNSUPPORTED_CATALOG", "catalogId must be a registered catalog ID.");
      registry.require(payload.catalogId as string);
      indexed++;
      continue;
    }
    if (!surfaceId) throw new A2uiInputError("INVALID_A2UI", "createSurface must be the first message.");
    if (typeof payload.surfaceId === "string" && payload.surfaceId !== surfaceId)
      throw new A2uiInputError("INVALID_A2UI", `messages[${index}] targets another surface.`);
  }
  assertImageSources(json);
  return json;
}

/** Validate an ordered update batch for an existing surface. */
export function updateMessages(surfaceId: string, value: unknown): JsonValue[] {
  const json = normalizeJson(value, "messages");
  if (!Array.isArray(json) || !json.length || json.length > MAX_MESSAGES)
    throw new A2uiInputError("INVALID_ARGUMENTS", `messages must be an array of 1–${MAX_MESSAGES} A2UI messages.`);
  for (const [index, message] of json.entries()) {
    if (!isRecord(message))
      throw new A2uiInputError("INVALID_A2UI", `messages[${index}] must be an A2UI message object.`);
    const keys = Object.keys(message).filter((key) => key !== "version");
    if (message.version !== "1.0" || keys.length !== 1 || !UPDATE_KINDS.includes(keys[0]!))
      throw new A2uiInputError("UNSUPPORTED_A2UI", `messages[${index}] is not a supported v1.0 update.`);
    const payload = message[keys[0]!];
    if (!isRecord(payload)) throw new A2uiInputError("INVALID_A2UI", `messages[${index}] has an invalid payload.`);
    if (typeof payload.surfaceId === "string" && payload.surfaceId !== surfaceId)
      throw new A2uiInputError("INVALID_A2UI", `messages[${index}] targets another surface.`);
    if (keys[0] === "deleteSurface" && index !== json.length - 1)
      throw new A2uiInputError("INVALID_A2UI", "deleteSurface must be the final message.");
  }
  assertImageSources(json);
  return json;
}

/** A fresh processor over exactly the session's catalog selection. */
export function createProcessor(registry: CatalogRegistry, onOutbound?: (message: unknown) => void): MessageProcessor {
  return new MessageProcessor([...registry.catalogs], undefined, {
    version: "1.0",
    unifiedOutbound: onOutbound ? true : undefined,
    ...(onOutbound ? { outboundListener: (message: unknown) => onOutbound(message) } : {}),
  });
}

const capabilities = new WeakMap<CatalogRegistry, Record<string, unknown>>();

/**
 * Renderer capabilities generated by the Core SDK from the live catalog, so the
 * advertised catalog IDs cannot drift from the session's processor selection.
 */
export function rendererCapabilities(registry: CatalogRegistry): Record<string, unknown> {
  const cached = capabilities.get(registry);
  if (cached) return structuredClone(cached);
  const processor = createProcessor(registry);
  try {
    // Catalog definitions travel through `list_a2ui_catalogs`; inlining the
    // whole schema into every turn's transport metadata would cost ~5k tokens.
    const value = processor.getRendererCapabilities({
      versions: ["1.0"],
      includeInlineCatalogs: false,
    }) as unknown as Record<string, unknown>;
    capabilities.set(registry, value);
    return structuredClone(value);
  } finally {
    processor.dispose();
  }
}

/**
 * Compact a surface into the smallest message set that recreates it: one
 * `createSurface` carrying every resolved component and the data model, plus a
 * root `updateDataModel` when the model is not an object.
 */
export function compactSurfaceState(
  messages: JsonValue[],
  registry: CatalogRegistry,
  overrides: { metadata?: unknown } = {},
): JsonValue[] {
  const first = messages[0];
  if (!isRecord(first) || !isRecord(first.createSurface))
    throw new A2uiInputError("INVALID_A2UI", "A createSurface message is required.");
  const original = first.createSurface;
  if (typeof original.surfaceId !== "string") throw new A2uiInputError("INVALID_A2UI", "A surfaceId is required.");
  const catalogId = original.catalogId ?? registry.defaultCatalogId;
  if (typeof catalogId === "string") registry.require(catalogId);
  const batch = [{ ...first, createSurface: { ...original, catalogId } }, ...messages.slice(1)];
  const processor = createProcessor(registry);
  try {
    processor.processMessages(batch as Parameters<MessageProcessor["processMessages"]>[0]);
    const surface = processor.getSurface(original.surfaceId);
    if (!surface) throw new A2uiInputError("INVALID_A2UI", "Surface was not created.");
    const components = [...surface.componentsModel.values].map((component) => {
      const value = { ...component.componentTree };
      if (component.catalog.id !== surface.defaultCatalog?.id) value["@catalogId"] = component.catalog.id;
      return value;
    });
    const create: Record<string, unknown> = {
      surfaceId: original.surfaceId,
      catalogId: surface.defaultCatalog?.id ?? registry.defaultCatalogId,
    };
    if (original.sendDataModel !== undefined) create.sendDataModel = original.sendDataModel;
    const metadata = "metadata" in overrides ? overrides.metadata : surface.metadata;
    if (metadata !== undefined) create.metadata = metadata;
    if (components.length) create.components = components;
    const model = surface.dataModel.get("/");
    if (isRecord(model) && Object.keys(model).length) create.dataModel = model;
    const result: unknown[] = [{ version: "1.0", createSurface: create }];
    if (model !== undefined && !isRecord(model))
      result.push({ version: "1.0", updateDataModel: { surfaceId: original.surfaceId, value: model } });
    return normalizeJson(result, "A2UI surface state") as JsonValue[];
  } finally {
    processor.dispose();
  }
}

/**
 * Handle a renderer function request that names no surface. Functions still
 * execute headlessly: validation and formatting need no DOM, and `openUrl`
 * is a no-op outside a browser.
 */
export async function callRendererFunction(input: unknown, registry: CatalogRegistry): Promise<JsonValue> {
  const message = normalizeJson(input, "A2UI message");
  if (
    !isRecord(message) ||
    message.version !== "1.0" ||
    Object.keys(message).filter((key) => key !== "version").length !== 1 ||
    !isRecord(message.callRendererFunction) ||
    message.callRendererFunction.surfaceId !== undefined
  )
    throw new A2uiInputError("INVALID_A2UI", "Provide one v1.0 callRendererFunction without surfaceId.");
  const processor = createProcessor(registry);
  try {
    const responses = await processor.processMessagesAsync([message as never]);
    if (responses.length !== 1) throw new A2uiInputError("INVALID_A2UI", "Renderer function produced no response.");
    return normalizeJson(responses[0], "A2UI renderer response");
  } catch (error) {
    throw protocolError(error);
  } finally {
    processor.dispose();
  }
}
