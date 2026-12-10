import assert from "node:assert/strict";
import test from "node:test";
import { z as dependencyZ } from "zod";
import { Catalog, DynamicStringSchema, spec, z } from "../src/api.js";
import { CatalogRegistry, z as coreZ } from "../src/core.js";

test("public schema builders and the A2UI SDK share the Zod 3 dependency", () => {
  assert.equal(z, dependencyZ);
  assert.equal(z, coreZ);
  assert.ok(DynamicStringSchema instanceof z.ZodType);
  assert.equal(z.record(z.string(), z.string()).safeParse({ Label: "Text" }).success, true);
});

test("public plugin schemas compose with SDK bindings and serialize to catalog definitions", () => {
  const schema = spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] });
  assert.equal(schema.safeParse({ text: "Hello" }).success, true);
  assert.equal(schema.safeParse({ text: { "@path": "/message" } }).success, true);
  assert.equal(schema.safeParse({ text: 123 }).success, false);
  assert.equal(schema.safeParse({ text: "Hello", unexpected: true }).success, false);

  const catalog = new Catalog("urn:test:schema-compatibility", "1.0", [{ name: "Label", schema }], []);
  const registry = new CatalogRegistry([catalog], catalog.id);
  const [definition] = registry.definitions(true) as { components: Record<string, any> }[];
  assert.equal(definition.components.Label.properties.text.$ref, "common_types.json#/$defs/DynamicString");
  assert.deepEqual(definition.components.Label.required, ["component", "text"]);
});
