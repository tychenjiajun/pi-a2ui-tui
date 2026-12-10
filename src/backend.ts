import type { JsonValue } from "./protocol.js";

export type BackendResult<T> = T | Promise<T>;

/** Transport context, independent of any presentation framework or Pi UI context. */
export interface A2uiCallContext {
  toolCallId: string;
  signal?: AbortSignal;
}

/** Optional inference adapter; backends still receive only standard wire messages. */
export interface A2uiExpressAdapter {
  compile(request: A2uiExpressRequest, context: A2uiCallContext): BackendResult<JsonValue[]>;
  instructions(context: A2uiCallContext): BackendResult<string>;
}

export interface A2uiExpressRequest {
  mode: "present" | "update";
  surfaceId: string;
  express: string;
  catalogId?: string;
}

export interface A2uiInteraction {
  /** Host-defined backend identifier, e.g. tui, text, browser, or native. */
  renderer: string;
  interactive: boolean;
}

export interface A2uiProblem {
  code: string;
  message: string;
  surfaceId?: string;
  path?: string;
  functionCallId?: string;
}

export interface A2uiDiagnostics {
  warnings?: readonly string[];
  errors?: readonly A2uiProblem[];
}

export interface A2uiPresentRequest {
  title: string;
  /** Tool schemas require message objects; the backend validates protocol/catalog semantics. */
  messages: unknown;
}

export interface A2uiUpdateRequest {
  surfaceId: string;
  messages: unknown;
}

export interface A2uiPresentResult extends A2uiInteraction, A2uiDiagnostics {
  surfaceId: string;
  title: string;
  text?: string;
  /** JSON-only presentation metadata, placed in tool details rather than agent-visible content. */
  hostDetails?: Record<string, JsonValue>;
}

export interface A2uiUpdateResult extends A2uiInteraction, A2uiDiagnostics {
  deleted: boolean;
  text?: string;
  hostDetails?: Record<string, JsonValue>;
}

export interface A2uiCatalogListing extends A2uiInteraction {
  catalogs: readonly (Record<string, unknown> & { catalogId: string })[];
  defaultCatalogId: string;
  instructions?: string;
  /** Binding limits that A2UI itself does not define; advertised so an agent can plan. */
  limits?: Readonly<Record<string, unknown>>;
}

/**
 * The four tools delegate wire operations to this contract; an optional inference
 * adapter compiles Express before these calls. A backend owns protocol/catalog
 * validation, surface lifecycle, persistence, and the authenticated return path
 * for user actions. No widget, registry implementation, or rendering environment
 * is prescribed here. Operations may be synchronous or asynchronous.
 */
export interface A2uiBackend {
  present(request: A2uiPresentRequest, context: A2uiCallContext): BackendResult<A2uiPresentResult>;
  update(request: A2uiUpdateRequest, context: A2uiCallContext): BackendResult<A2uiUpdateResult>;
  listCatalogs(request: { includeSchemas: boolean }, context: A2uiCallContext): BackendResult<A2uiCatalogListing>;
  callRenderer(request: { message: unknown }, context: A2uiCallContext): BackendResult<JsonValue>;
}
