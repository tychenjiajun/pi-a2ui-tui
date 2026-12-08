import type { Catalog, ComponentApi, FunctionImplementation } from "@a2ui/web_core/catalog";
import { A2uiInputError } from "./protocol.js";

export type RuntimeCatalog = Catalog<ComponentApi, FunctionImplementation>;

/** One immutable catalog selection per session. Catalog identities must be versioned. */
export class CatalogRegistry {
  readonly catalogs: readonly RuntimeCatalog[];
  readonly defaultCatalogId: string;
  private readonly byId: ReadonlyMap<string, RuntimeCatalog>;

  constructor(catalogs: readonly RuntimeCatalog[], defaultCatalogId: string) {
    const byId = new Map<string, RuntimeCatalog>();
    for (const catalog of catalogs) {
      if (!catalog.id.trim() || catalog.protocolVersion !== "1.0")
        throw new A2uiInputError("UNSUPPORTED_CATALOG", "Catalogs need a non-empty ID and protocol version 1.0.");
      if (byId.has(catalog.id)) throw new A2uiInputError("INTEGRITY_ERROR", `Duplicate catalog ${catalog.id}.`);
      byId.set(catalog.id, catalog);
    }
    if (!byId.has(defaultCatalogId))
      throw new A2uiInputError("UNSUPPORTED_CATALOG", `Default catalog ${defaultCatalogId} is not registered.`);
    this.catalogs = Object.freeze([...catalogs]);
    this.byId = byId;
    this.defaultCatalogId = defaultCatalogId;
  }

  get(id: string): RuntimeCatalog | undefined {
    return this.byId.get(id);
  }

  require(id: string): RuntimeCatalog {
    const catalog = this.get(id);
    if (!catalog)
      throw new A2uiInputError(
        "UNSUPPORTED_CATALOG",
        `Catalog ${id} is not registered. Supported catalogs: ${this.catalogs.map((entry) => entry.id).join(", ")}. Call list_a2ui_catalogs for their definitions.`,
      );
    return catalog;
  }

  definitions(includeSchemas = false): Record<string, unknown>[] {
    return this.catalogs.map((catalog) => {
      const document = { ...catalog.toJson() } as Record<string, unknown>;
      if (!includeSchemas) delete document.$defs;
      return document;
    });
  }
}
