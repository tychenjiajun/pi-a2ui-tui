import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { CatalogRegistry, compactSurfaceState, createExpressAdapter, decompileExpress } from "pi-a2ui-tui/core";
import { tuiCatalog } from "pi-a2ui-tui/api";

const registry = new CatalogRegistry([tuiCatalog], tuiCatalog.id);
const call = { toolCallId: "inference-test" };

for (const file of readdirSync(new URL("../examples/", import.meta.url)).filter((name) => name.endsWith(".json"))) {
  test(`the shipped ${file} example round-trips through official Express`, async () => {
    const example = JSON.parse(readFileSync(new URL(`../examples/${file}`, import.meta.url), "utf8"));
    const adapter = createExpressAdapter({ registry });
    const source = decompileExpress(example.messages, registry);
    const compiled = await adapter.compile(
      { mode: "present", surfaceId: example.messages[0].createSurface.surfaceId, express: source },
      call,
    );
    assert.deepEqual(compactSurfaceState(compiled, registry), compactSurfaceState(example.messages, registry));
  });
}

test("Express check shorthand uses the terminal catalog's bound input value", async () => {
  const adapter = createExpressAdapter({ registry });
  const compiled = await adapter.compile(
    {
      mode: "present",
      surfaceId: "checks",
      express: '$/name=""\nroot=Input(value=$/name, label="Name", checks=[?required])',
    },
    call,
  );
  const create = (compiled[0] as any).createSurface;
  assert.deepEqual(create.components[0]["@checks"], [
    {
      condition: { "@call": "required", args: { value: { "@path": "/name" } } },
      message: "Required check failed",
    },
  ]);
});

test("an aborted inference request never compiles a surface", async () => {
  const controller = new AbortController();
  controller.abort();
  const adapter = createExpressAdapter({ registry });
  await assert.rejects(
    async () =>
      adapter.compile(
        { mode: "present", surfaceId: "cancelled", express: 'root=Text("Hello")' },
        { ...call, signal: controller.signal },
      ),
    { name: "AbortError" },
  );
});

test("the public renderer-neutral adapter round-trips bindings, actions and repeated children", async () => {
  const adapter = createExpressAdapter({ registry });
  const original = await adapter.compile(
    {
      mode: "present",
      surfaceId: "roundtrip",
      express: `
$/items = [{name: "Ada"}, {name: "Grace"}]
root = VStack(_template($/items, row))
row = Text(text=$name, action=Event("choose", {name: $name}))
`,
    },
    call,
  );
  const source = decompileExpress(original, registry);
  assert.match(source, /_template/);
  assert.match(source, /Event\("choose"/);
  const compiled = await adapter.compile({ mode: "present", surfaceId: "roundtrip", express: source }, call);
  assert.deepEqual(compactSurfaceState(compiled, registry), compactSurfaceState(original, registry));
});
