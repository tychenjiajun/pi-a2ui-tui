import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { CATALOG_INSTRUCTIONS, COMPONENT_NAMES, TUI_CATALOG_ID, defaultRegistry } from "../src/catalog.js";
import { JSON_SCHEMA_DIALECT } from "../src/registry.js";

interface SignatureEntry {
  signature: string;
  description?: string;
  required: string[];
  optional: string[];
}
interface CatalogDocument {
  catalogId: string;
  instructions?: string;
  components: Record<string, SignatureEntry & { "x-props"?: string[] }>;
  functions: Record<string, SignatureEntry>;
  $defs: Record<string, unknown>;
}

const definition = (includeSchemas: boolean): CatalogDocument =>
  defaultRegistry
    .definitions(includeSchemas)
    .find((entry) => entry.catalogId === TUI_CATALOG_ID) as unknown as CatalogDocument;

const examples = readdirSync(new URL("../examples/", import.meta.url))
  .filter((file) => file.endsWith(".json"))
  .map((file) => ({
    name: file,
    json: JSON.parse(readFileSync(new URL(`../examples/${file}`, import.meta.url), "utf8")) as {
      messages: Array<Record<string, any>>;
    },
  }));

/**
 * Standard types a v1.0 catalog may reference from `common_types.json`, per
 * "Restricted `$ref` Targets". Anything else makes the catalog invalid.
 */
const ALLOWED_COMMON_TYPES = new Set([
  "ComponentId",
  "Child",
  "ChildList",
  "DynamicString",
  "DynamicNumber",
  "DynamicBoolean",
  "DynamicStringList",
  "DynamicValue",
  "AccessibilityAttributes",
  "CheckRule",
  "Checkable",
  "Action",
  "DataBinding",
  "FunctionCall",
]);

/** `common_types.json#/$defs/X` and `catalog.json#/$defs/X` both point into `$defs`. */
function pointerOf(reference: string): string | undefined {
  const match = /^(?:(?:[^#]*?\/)?(?:common_types|catalog)\.json)?(#\/.*)$/.exec(reference);
  return match?.[1];
}

function resolvePointer(document: unknown, pointer: string): unknown {
  return pointer
    .replace(/^#\//, "")
    .split("/")
    .filter(Boolean)
    .reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as any)[part] : undefined), document);
}

function references(document: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (typeof record.$ref === "string") found.push(record.$ref);
    Object.values(record).forEach(walk);
  };
  walk(document);
  return found;
}

test("advertised schemas keep canonical references and resolve offline", () => {
  const full = definition(true);
  const refs = [...new Set(references(full))];
  assert.ok(refs.length > 0, "the schema uses references");
  for (const ref of refs) {
    // Restricted $ref targets: local pointers, the standard types, or the
    // catalog's own anyComponent/anyFunction. Nothing else is legal.
    const external = /^(?:(?:[^#]*?\/)?(?:common_types|catalog)\.json)?#\/\$defs\/([^/]+)$/.exec(ref);
    if (external && ref.includes("common_types.json"))
      assert.ok(ALLOWED_COMMON_TYPES.has(external[1]!), `${ref} is not an allowed standard type`);
    if (external && ref.includes("catalog.json"))
      assert.ok(["anyComponent", "anyFunction"].includes(external[1]!), `${ref} is not a catalog envelope def`);
    assert.ok(/^(?:(?:[^#]*?\/)?(?:common_types|catalog)\.json)?#\//.test(ref), `${ref} is not a legal target`);
    const pointer = pointerOf(ref)!;
    assert.notEqual(resolvePointer(full, pointer), undefined, `unresolved reference ${ref}`);
  }
});

test("discovery returns isolated standard definitions without unrelated protocol envelopes", () => {
  const first = definition(true);
  assert.equal(first.$defs.Surface, undefined, "surface envelopes are not catalog common types");
  assert.equal(first.$defs.FunctionResponse, undefined, "RPC responses are not referenced by this catalog");
  const dynamic = first.$defs.DynamicString as { description: string };
  const description = dynamic.description;
  dynamic.description = "Changed by a discovery client";
  assert.equal((definition(true).$defs.DynamicString as { description: string }).description, description);
});

test("the advertised document follows the catalog structure rules", () => {
  const full = definition(true);
  // Strict top-level schema keys: no other root keys are permitted.
  const allowedRoot = new Set([
    "$schema",
    "$id",
    "protocolVersion",
    "title",
    "description",
    "catalogId",
    "instructions",
    "metadata",
    "components",
    "functions",
    "$defs",
  ]);
  for (const key of Object.keys(full)) assert.ok(allowedRoot.has(key), `top-level key ${key} is not permitted`);
  assert.equal((full as unknown as { $schema?: string }).$schema, JSON_SCHEMA_DIALECT);
  assert.equal((full as unknown as { protocolVersion?: string }).protocolVersion, "1.0");

  // Component schemas stay flat and discriminated; none may hide in $defs.
  for (const name of COMPONENT_NAMES) {
    const schema = full.components[name] as Record<string, any>;
    assert.equal(schema.type, "object", `${name} is a single object schema`);
    const discriminators = [schema, ...(Array.isArray(schema.allOf) ? schema.allOf : [])]
      .map((node: any) => node?.properties?.component?.const)
      .filter(Boolean);
    assert.deepEqual(discriminators, [name], `${name} declares its own component discriminator`);
  }
  for (const [name, def] of Object.entries(full.$defs))
    assert.equal((def as any)?.properties?.component, undefined, `$defs.${name} looks like a component schema`);
});

test("schema mode keeps the compact props index next to the full schema", () => {
  const full = definition(true);
  assert.deepEqual(Object.keys(full.components), [...COMPONENT_NAMES]);
  for (const name of COMPONENT_NAMES) {
    const props = full.components[name]!["x-props"];
    assert.ok(Array.isArray(props) && props.length > 0, `${name} has no props index`);
    assert.ok(!props.includes("component"), `${name} does not list the component envelope`);
  }
  // `@checks` arrives through an allOf $ref to Checkable, so an index that
  // ignores references silently hides validation from the agent.
  assert.ok(full.components.Input!["x-props"]!.includes("@checks"), "Input advertises @checks");
});

test("the lean index advertises a signature, not a bare prop list", () => {
  const lean = definition(false);
  for (const [name, entry] of Object.entries(lean.components)) {
    assert.match(entry.signature, new RegExp(`^${name}\\(`), `${name} signature names the component`);
    assert.equal(typeof entry.description, "string", `${name} has a description`);
    assert.ok(Array.isArray(entry.required), `${name} lists required props`);
    assert.ok(Array.isArray(entry.optional), `${name} lists optional props`);
    for (const prop of entry.required) {
      assert.ok(!entry.signature.includes(`${prop}?`), `${name}.${prop} is required, so it carries no ?`);
    }
    for (const prop of entry.optional) {
      assert.ok(entry.signature.includes(`${prop}?`), `${name}.${prop} is optional, so it carries ?`);
    }
    // Every advertised prop is either required or optional: nothing is dropped.
    const advertised = [...entry.required, ...entry.optional];
    assert.deepEqual([...advertised].sort(), [...advertised].sort());
  }
  assert.equal(lean.components.Input!.signature, "Input(value, @checks?, label?, placeholder?, prompt?, submit?)");
  assert.deepEqual(lean.components.Input!.required, ["value"]);
  assert.ok(lean.components.Box!.signature.startsWith("Box(child,"), "Box advertises its single child");
});

test("functions advertise arguments and a return type", () => {
  const lean = definition(false);
  for (const [name, entry] of Object.entries(lean.functions)) {
    assert.match(entry.signature, new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\(`));
    assert.match(entry.signature, / -> \w+$/, `${name} advertises a return type`);
  }
  assert.match(lean.functions.formatNumber!.signature, /^formatNumber\(value, decimals\?, grouping\?\)/);
  assert.equal(lean.functions.formatNumber!.required[0], "value");
});

test("every prop the shipped examples use is advertised", () => {
  const lean = definition(false);
  for (const { name, json } of examples) {
    for (const message of json.messages) {
      const components = message.createSurface?.components ?? message.updateComponents?.components ?? [];
      for (const component of components as Array<Record<string, unknown>>) {
        const componentName = String(component.component);
        const entry = lean.components[componentName];
        assert.ok(entry, `${name}: ${componentName} is not in the catalog`);
        const used = Object.keys(component).filter((key) => key !== "id" && key !== "component" && key !== "surfaceId");
        for (const prop of used)
          assert.ok(
            [...entry.required, ...entry.optional].includes(prop),
            `${name}: ${componentName}.${prop} is used but not advertised`,
          );
      }
    }
  }
});

test("discovery stays cheap and the instructions keep the paint discipline", () => {
  const lean = definition(false);
  const full = definition(true);
  const leanBytes = JSON.stringify(lean).length;
  assert.ok(leanBytes * 2 < JSON.stringify(full).length, `lean index is ${leanBytes}B, under half the schema`);
  assert.ok(leanBytes < 14 * 1024, `lean index is ${leanBytes}B, small enough to call freely`);

  // Markdown wraps, so match across line breaks.
  const text = CATALOG_INSTRUCTIONS.replace(/\s+/g, " ");
  assert.match(text, /required props first/);
  assert.match(text, /inlines `components`/);
  assert.match(text, /adds or updates components by id/);
  assert.match(text, /replaced in full/);
  assert.match(text, /UAX #31/);
  assert.match(text, /updateDataModel/);
  assert.match(text, /@index/);
});
