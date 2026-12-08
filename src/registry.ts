import type { Catalog, ComponentApi, FunctionImplementation } from "@a2ui/web_core/catalog";
import { A2uiInputError, isRecord } from "./protocol.js";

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

  /**
   * Catalog documents. With schemas, the full JSON Schema. Without, a compact
   * index of component and function names with their props: removing only
   * `$defs` saved ~5% while leaving the document without its union types.
   */
  definitions(includeSchemas = false): Record<string, unknown>[] {
    return this.catalogs.map((catalog) => {
      const document = catalog.toJson() as unknown as CatalogDocument;
      return includeSchemas ? ({ ...document } as Record<string, unknown>) : leanDefinition(document);
    });
  }
}

interface CatalogDocument {
  protocolVersion?: unknown;
  catalogId: string;
  instructions?: unknown;
  components?: Record<string, unknown>;
  functions?: Record<string, unknown>;
}

/** Prop names of a component or function-argument schema, including `allOf` mixins. */
function schemaProps(schema: unknown): string[] {
  const names = new Set<string>();
  const collect = (properties: unknown): void => {
    for (const name of Object.keys(isRecord(properties) ? properties : {})) if (name !== "component") names.add(name);
  };
  if (isRecord(schema)) {
    collect(schema.properties);
    for (const part of Array.isArray(schema.allOf) ? schema.allOf : [])
      collect(isRecord(part) ? part.properties : undefined);
  }
  return [...names];
}

function functionArgs(schema: unknown): unknown {
  return isRecord(schema) && isRecord(schema.properties) ? schema.properties.args : undefined;
}

/** An index of a catalog's components and functions, with no schema bodies. */
function leanDefinition(document: CatalogDocument): Record<string, unknown> & { catalogId: string } {
  const components = Object.fromEntries(
    Object.entries(document.components ?? {}).map(([name, schema]) => [name, { props: schemaProps(schema) }]),
  );
  const functions = Object.fromEntries(
    Object.entries(document.functions ?? {}).map(([name, schema]) => [
      name,
      {
        ...(isRecord(schema) && typeof schema.description === "string" ? { description: schema.description } : {}),
        ...(isRecord(schema) && typeof schema.returnType === "string" ? { returnType: schema.returnType } : {}),
        props: schemaProps(functionArgs(schema)),
      },
    ]),
  );
  return {
    ...(document.protocolVersion !== undefined ? { protocolVersion: document.protocolVersion } : {}),
    catalogId: document.catalogId,
    ...(document.instructions !== undefined ? { instructions: document.instructions } : {}),
    components,
    functions,
  };
}
