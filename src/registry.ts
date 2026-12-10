import type { Catalog, ComponentApi, FunctionImplementation } from "@a2ui/web_core/catalog";
import { commonTypeDefs } from "./common-types.js";
import { A2uiInputError, isRecord } from "./protocol.js";

export type RuntimeCatalog = Catalog<ComponentApi, FunctionImplementation>;

/** The dialect a v1.0 catalog declares (`catalog.json` is a JSON Schema document). */
export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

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
   * Catalog documents. Without schemas, one signature per component and
   * function — the shape an A2UI skill generator advertises to a model, where
   * required props come first and optional props carry `?`. That index is a
   * discovery aid, not a `catalog.json`: only `includeSchemas: true` returns a
   * catalog-shaped document, and it keeps the protocol's canonical
   * ``common_types.json#/$defs/...`` references while bundling those
   * definitions under `$defs`, so nothing in it dangles.
   */
  definitions(includeSchemas = false): Record<string, unknown>[] {
    return this.catalogs.map((catalog) => {
      const document = withDeclaredRules(catalog.toJson() as unknown as CatalogDocument, catalog);
      const defs = { ...commonTypeDefs(document), ...document.$defs };
      return includeSchemas ? fullDefinition(document, defs) : leanDefinition(document, defs);
    });
  }
}

interface CatalogDocument {
  protocolVersion?: unknown;
  catalogId: string;
  instructions?: unknown;
  components?: Record<string, unknown>;
  functions?: Record<string, unknown>;
  $defs?: Record<string, unknown>;
}

/**
 * Every schema node a property list can come from: the schema itself, its
 * `allOf` parts, and the local `$defs` entries those reference (a mixin such as
 * `Checkable` contributes `@checks` only through its `$ref`).
 */
function schemaNodes(schema: unknown, defs: Record<string, unknown>): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    nodes.push(node);
    if (typeof node.$ref === "string") {
      // Accept the canonical `common_types.json#/$defs/X` form and local pointers.
      const name = /^(?:(?:[^#]*?\/)?(?:common_types|catalog)\.json)?#\/\$defs\/([^/]+)$/.exec(node.$ref)?.[1];
      if (name && !seen.has(name) && isRecord(defs[name])) {
        seen.add(name);
        visit(defs[name]);
      }
    }
    for (const part of Array.isArray(node.allOf) ? node.allOf : []) visit(part);
  };
  visit(schema);
  return nodes;
}

/** Prop names of a component or function-argument schema, including `allOf` mixins and `$ref`s. */
function schemaProps(schema: unknown, defs: Record<string, unknown>): string[] {
  const names = new Set<string>();
  for (const node of schemaNodes(schema, defs)) {
    for (const name of Object.keys(isRecord(node.properties) ? node.properties : {}))
      if (name !== "component" && name !== "id" && name !== "@catalogId") names.add(name);
  }
  return [...names];
}

/** Prop names the schema marks required, including `allOf` mixins and `$ref`s. */
function requiredProps(schema: unknown, defs: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const node of schemaNodes(schema, defs)) {
    for (const name of Array.isArray(node.required) ? node.required : [])
      if (typeof name === "string" && name !== "component" && name !== "id" && !names.includes(name)) names.push(name);
  }
  return names;
}

function functionArgs(schema: unknown): unknown {
  return isRecord(schema) && isRecord(schema.properties) ? schema.properties.args : undefined;
}

function descriptionOf(schema: unknown): string | undefined {
  return isRecord(schema) && typeof schema.description === "string" ? schema.description : undefined;
}

/**
 * `Input(value, label?, submit?)` — the compact constructor form an A2UI skill
 * ships instead of a JSON Schema, worth roughly half the input tokens.
 */
function signature(name: string, required: string[], optional: string[], suffix = ""): string {
  const args = [...required, ...optional.map((prop) => `${prop}?`)];
  return `${name}(${args.join(", ")})${suffix}`;
}

function requiredAndOptional(
  schema: unknown,
  defs: Record<string, unknown>,
): { required: string[]; optional: string[] } {
  const required = requiredProps(schema, defs);
  const optional = schemaProps(schema, defs).filter((prop) => !required.includes(prop));
  return { required, optional };
}

/** Component and function entries as one-line signatures plus their description. */
function leanEntry(
  name: string,
  schema: unknown,
  description: string | undefined,
  defs: Record<string, unknown>,
  suffix = "",
): Record<string, unknown> {
  const { required, optional } = requiredAndOptional(schema, defs);
  return {
    signature: signature(name, required, optional, suffix),
    ...(description ? { description } : {}),
    required,
    optional,
    ...placement(schema),
  };
}

/** Where a component may appear, when the catalog declares it (v1.0 composition rules). */
function placement(schema: unknown): Record<string, unknown> {
  const rules: Record<string, unknown> = {};
  for (const key of ["allowedParents", "allowedChildren"] as const)
    if (isRecord(schema) && Array.isArray(schema[key])) rules[key] = schema[key];
  return rules;
}

/**
 * The SDK writes `allowedParents`/`allowedChildren` into the document only when
 * the arrays are non-empty, but "no child types allowed" is a rule too (an
 * input has no slot). Publish what the component API declares, so the document
 * states the rule the renderer enforces.
 */
function withDeclaredRules(document: CatalogDocument, catalog: RuntimeCatalog): CatalogDocument {
  const components = document.components;
  if (!components) return document;
  let changed = false;
  const rules: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(components)) {
    if (!isRecord(schema)) continue;
    const api = catalog.components.get(name);
    if (!api) continue;
    const next: Record<string, unknown> = { ...schema };
    for (const key of ["allowedParents", "allowedChildren"] as const) {
      const declared = api[key];
      if (Array.isArray(declared) && !Array.isArray(schema[key])) {
        next[key] = [...declared];
        changed = true;
      }
    }
    rules[name] = next;
  }
  return changed ? { ...document, components: { ...components, ...rules } } : document;
}

/** An index of a catalog's components and functions, with no schema bodies. */
function leanDefinition(
  document: CatalogDocument,
  defs: Record<string, unknown>,
): Record<string, unknown> & { catalogId: string } {
  const components = Object.fromEntries(
    Object.entries(document.components ?? {}).map(([name, schema]) => [
      name,
      leanEntry(name, schema, descriptionOf(schema), defs),
    ]),
  );
  const functions = Object.fromEntries(
    Object.entries(document.functions ?? {}).map(([name, schema]) => [
      name,
      leanEntry(
        name,
        functionArgs(schema),
        descriptionOf(schema),
        defs,
        isRecord(schema) && typeof schema.returnType === "string" ? ` -> ${schema.returnType}` : "",
      ),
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

/**
 * The catalog document, unchanged except for two additions the specification
 * allows: `$schema` names the JSON Schema dialect, and each component carries an
 * `x-props` name index (the `x-` prefix marks an annotation, like the
 * specification's own `x-deprecated-reason`, rather than a schema keyword).
 * `$defs` is filled in so ``common_types.json#/$defs/...`` resolves locally.
 */
function fullDefinition(document: CatalogDocument, defs: Record<string, unknown>): Record<string, unknown> {
  const components = Object.fromEntries(
    Object.entries(document.components ?? {}).map(([name, schema]) => [
      name,
      { ...(isRecord(schema) ? schema : {}), "x-props": schemaProps(schema, defs) },
    ]),
  );
  return { $schema: JSON_SCHEMA_DIALECT, ...document, components, $defs: defs };
}
