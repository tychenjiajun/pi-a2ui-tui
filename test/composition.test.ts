import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { spec } from "@a2ui/web_core/catalog";
import { ChildListSchema, DynamicStringSchema } from "@a2ui/web_core/v1_0";
import { z } from "../src/api.js";
import { ALLOWED_PARENTS, COMPONENT_NAMES, TUI_CATALOG_ID, defaultRegistry } from "../src/catalog.js";
import { A2uiInputError } from "../src/protocol.js";
import { defineTuiCatalog } from "../src/provider.js";
import { CatalogRegistry } from "../src/registry.js";
import { TUI_WIDGETS } from "../src/renderer.js";
import { Session } from "../src/session.js";

const pi = { appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI;
const definition = (includeSchemas: boolean) =>
  defaultRegistry.definitions(includeSchemas).find((entry) => entry.catalogId === TUI_CATALOG_ID) as {
    components: Record<string, { allowedParents?: string[]; allowedChildren?: string[] }>;
  };

test("the catalog declares its composition rules in both discovery modes", () => {
  const containers = new Set(["Box", "VStack", "HStack"]);
  for (const includeSchemas of [false, true]) {
    const components = definition(includeSchemas).components;
    for (const name of COMPONENT_NAMES) {
      const rules = components[name]!;
      assert.deepEqual(rules.allowedParents, [...ALLOWED_PARENTS], `${name} declares its parents`);
      // Containers omit the list: "any child", so an unknown component can
      // still render as a warning instead of rejecting the surface.
      if (containers.has(name)) assert.equal(rules.allowedChildren, undefined, `${name} holds any component`);
      else assert.deepEqual(rules.allowedChildren, [], `${name} has no child slot`);
    }
  }
});

test("the declared rules are consistent: every restricted child lists its parent", () => {
  const components = definition(true).components;
  for (const [parent, rules] of Object.entries(components)) {
    for (const child of rules.allowedChildren ?? []) {
      assert.ok(COMPONENT_NAMES.includes(child), `${parent} allows the known component ${child}`);
      const parents = components[child]!.allowedParents ?? [];
      assert.ok(parents.includes(parent), `${child} lists ${parent} among its allowed parents`);
    }
  }
  for (const name of COMPONENT_NAMES)
    assert.deepEqual(components[name]!.allowedChildren ?? [], [], `${name} declares no foreign child types`);
});

/** A catalog whose rules make both violations reachable through the schema. */
function strictCatalog(): CatalogRegistry {
  const text = spec(z.object({ text: DynamicStringSchema.optional() }).strict(), { mixins: [] });
  const container = spec(z.object({ children: ChildListSchema }).strict(), { mixins: [] });
  const catalog = defineTuiCatalog({
    id: "urn:test:strict:v1",
    instructions: "Strict composition rules.",
    components: [
      {
        name: "Panel",
        schema: container,
        widget: TUI_WIDGETS.VStack,
        allowedParents: ["Surface"],
        allowedChildren: ["Item"],
      },
      {
        name: "Tray",
        schema: container,
        widget: TUI_WIDGETS.VStack,
        allowedParents: ["Surface"],
        allowedChildren: ["Item"],
      },
      { name: "Item", schema: text, widget: TUI_WIDGETS.Text, allowedParents: ["Panel", "Surface"] },
      { name: "Other", schema: text, widget: TUI_WIDGETS.Text, allowedParents: ["Panel", "Surface"] },
      { name: "Slave", schema: text, widget: TUI_WIDGETS.Text, allowedParents: ["Panel"] },
    ],
  });
  return new CatalogRegistry([catalog], catalog.id);
}

function present(registry: CatalogRegistry, components: unknown[]): Session {
  const session = new Session(pi, registry);
  session.present({ title: "Strict", messages: [{ version: "1.0", createSurface: { surfaceId: "s", components } }] });
  return session;
}

function failure(fn: () => unknown): A2uiInputError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof A2uiInputError, `expected A2uiInputError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected the call to fail");
}

test("a container rejects a child its allowedChildren omits", () => {
  const error = failure(() =>
    present(strictCatalog(), [
      { id: "root", component: "Panel", children: ["other"] },
      { id: "other", component: "Other", text: "nope" },
    ]),
  );
  assert.equal(error.code, "UNALLOWED_CHILD");
  assert.match(error.message, /Container 'root' \(Panel\) cannot contain child 'other' \(Other\)/);
  assert.match(error.message, /Allowed children: \["Item"\]/);
  assert.match(error.path ?? "", /^\/components\/0\//);
});

test("a component rejects a parent its allowedParents omits", () => {
  const error = failure(() =>
    present(strictCatalog(), [
      { id: "root", component: "Tray", children: ["item"] },
      { id: "item", component: "Item", text: "nope" },
    ]),
  );
  assert.equal(error.code, "UNALLOWED_PARENT");
  assert.match(error.message, /Component 'item' \(Item\) cannot be placed under parent 'root' \(Tray\)/);
});

test("the root component must accept the Surface container", () => {
  const error = failure(() => present(strictCatalog(), [{ id: "root", component: "Slave", text: "not a root" }]));
  assert.equal(error.code, "UNALLOWED_PARENT");
  assert.match(error.message, /cannot be placed under parent 'Surface' \(Surface\)/);
});

test("the rules hold for an update as well as for the first paint", () => {
  const session = present(strictCatalog(), [
    { id: "root", component: "Panel", children: ["item"] },
    { id: "item", component: "Item", text: "ok" },
  ]);
  try {
    const error = failure(() =>
      session.update("s", [
        {
          version: "1.0",
          updateComponents: {
            surfaceId: "s",
            components: [
              { id: "root", component: "Panel", children: ["item", "other"] },
              { id: "other", component: "Other", text: "nope" },
            ],
          },
        },
      ]),
    );
    assert.equal(error.code, "UNALLOWED_CHILD");
  } finally {
    session.dispose();
  }
});

test("a legal placement still renders", () => {
  const session = present(strictCatalog(), [
    { id: "root", component: "Panel", children: ["item"] },
    { id: "item", component: "Item", text: "legal" },
  ]);
  try {
    assert.match(session["surfaces"].get("s")!.render(80).join("\n"), /legal/);
  } finally {
    session.dispose();
  }
});
