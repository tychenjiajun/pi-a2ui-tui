import type {
  A2uiBackend,
  A2uiCallContext,
  A2uiPresentRequest,
  A2uiPresentResult,
  A2uiUpdateRequest,
  A2uiUpdateResult,
  A2uiCatalogListing,
} from "./backend.js";
import { callRendererFunction } from "./processing.js";
import { LIMITS, type JsonValue } from "./protocol.js";
import type { Session } from "./session.js";

/** Terminal session adapter. The generic tool layer never constructs a Session. */
export class TuiBackend implements A2uiBackend {
  private startupError: unknown;
  private failed = false;

  constructor(private readonly session: Session) {}

  get unavailable(): boolean {
    return this.failed;
  }

  reset(): void {
    this.failed = false;
    this.startupError = undefined;
  }

  fail(error: unknown): void {
    this.failed = true;
    this.startupError = error;
  }

  private ready(): void {
    if (this.failed) throw this.startupError;
  }

  present(request: A2uiPresentRequest, _context: A2uiCallContext): A2uiPresentResult {
    this.ready();
    const { cardId, ...result } = this.session.present(request);
    return { ...result, hostDetails: { cardId } };
  }

  update(request: A2uiUpdateRequest, _context: A2uiCallContext): A2uiUpdateResult {
    this.ready();
    return this.session.update(request.surfaceId, request.messages);
  }

  listCatalogs(request: { includeSchemas: boolean }, _context: A2uiCallContext): A2uiCatalogListing {
    this.ready();
    const registry = this.session.registry;
    const definitions = registry.definitions(request.includeSchemas);
    return {
      catalogs: registry.catalogs.map((catalog, index) => ({ ...definitions[index], catalogId: catalog.id })),
      defaultCatalogId: registry.defaultCatalogId,
      instructions: registry.require(registry.defaultCatalogId).instructions,
      limits: LIMITS,
      ...this.session.interaction,
    };
  }

  callRenderer(request: { message: unknown }, _context: A2uiCallContext): Promise<JsonValue> {
    this.ready();
    return callRendererFunction(request.message, this.session.registry);
  }
}
