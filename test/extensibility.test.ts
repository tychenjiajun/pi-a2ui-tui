import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text, type TUI } from "@earendil-works/pi-tui";
import { Catalog, spec } from "@a2ui/web_core/catalog";
import { z } from "../src/api.js";
import { DynamicStringSchema } from "@a2ui/web_core/v1_0";
import { createA2uiExtension } from "../index.js";
import { CatalogRegistry } from "../src/registry.js";
import { defaultRegistry, tuiCatalog, TUI_CATALOG_ID } from "../src/catalog.js";
import { defineTuiCatalog } from "../src/provider.js";
import { Surface } from "../src/surface.js";
import { SurfaceRuntime } from "../src/runtime.js";
import { Session } from "../src/session.js";
import { rendererCapabilities, presentMessages, compactSurfaceState } from "../src/processing.js";
import { asString, type TuiComponentApi, type Props } from "../src/renderer.js";
import { createSurface, plainTheme } from "./helpers.js";
import type { JsonValue } from "../src/protocol.js";

function customCatalog(id: string, prefix: string, dispose: () => void = () => {}) {
  return defineTuiCatalog({
    id,
    instructions: `Render ${prefix} labels.`,
    components: [
      {
        name: "Text",
        schema: spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] }),
        widget: {
          create: (_context, node) => {
            let props: Props = {};
            return {
              node,
              interactive: false,
              top: 0,
              update: (next) => {
                props = next;
              },
              render: (width) => new Text(prefix + asString(props.text), 0, 0).render(width),
              invalidate() {},
              dispose,
            };
          },
        },
      },
    ],
  });
}

function terminal(registry: CatalogRegistry, components: JsonValue[], dataModel: JsonValue = {}): Surface {
  return new Surface({
    surfaceId: "s",
    cardId: "c",
    title: "Test",
    registry,
    messages: presentMessages(
      [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "s",
            catalogId: registry.defaultCatalogId,
            components,
            dataModel,
          },
        },
      ],
      registry,
    ),
    host: () => ({ theme: plainTheme, onInvalidate() {}, onAction() {} }),
    onOutbound() {},
    notify() {},
    onInvalidate() {},
  });
}

test("component implementations are resolved by catalog, even for identical names", () => {
  const a = customCatalog("urn:test:a:v1", "A: ");
  const b = customCatalog("urn:test:b:v1", "B: ");
  const registry = new CatalogRegistry([tuiCatalog, a, b], TUI_CATALOG_ID);
  const surface = terminal(registry, [
    { id: "root", component: "VStack", children: ["a", "b", "builtin"] },
    { id: "a", component: "Text", "@catalogId": a.id, text: "one" },
    { id: "b", component: "Text", "@catalogId": b.id, text: "two" },
    { id: "builtin", component: "Text", text: "three" },
  ]);
  try {
    assert.deepEqual(
      surface.render(40).map((line) => line.trimEnd()),
      ["A: one", "B: two", "three"],
    );
    assert.deepEqual(surface.unsupportedComponents, []);
    const state = compactSurfaceState(surface.snapshot(), registry);
    const restored = new Surface({
      surfaceId: "s",
      cardId: "c",
      title: "Restored",
      registry,
      messages: state,
      host: () => ({ theme: plainTheme, onInvalidate() {}, onAction() {} }),
      onOutbound() {},
      notify() {},
      onInvalidate() {},
    });
    try {
      assert.deepEqual(restored.render(40), surface.render(40));
    } finally {
      restored.dispose();
    }
  } finally {
    surface.dispose();
  }
});

test("custom defaults and identities survive snapshots, restoration and capability discovery", () => {
  const custom = customCatalog("urn:test:default:v1", "Custom: ");
  const registry = new CatalogRegistry([tuiCatalog, custom], custom.id);
  const entries: Array<{ type: string; customType: string; data: unknown }> = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
    sendMessage() {},
  } as unknown as ExtensionAPI;
  const session = new Session(pi, registry);
  session.present({
    title: "Custom",
    messages: [
      {
        version: "1.0",
        createSurface: { surfaceId: "s", components: [{ id: "root", component: "Text", text: "hello" }] },
      },
    ],
  });
  const record = session.snapshotForTurn().snapshots[0]!;
  assert.equal((record.state[0] as any).createSurface.catalogId, custom.id);
  session.dispose();
  const restored = new Session(pi, registry);
  try {
    restored.restore({ sessionManager: { getBranch: () => entries } } as unknown as ExtensionContext);
    assert.deepEqual(restored.surfaceIds(), ["s"]);
    assert.match(restored.card(record).render(80).join("\n"), /Custom: hello/);
  } finally {
    restored.dispose();
  }
  const compact = compactSurfaceState(
    [
      {
        version: "1.0",
        createSurface: { surfaceId: "raw", components: [{ id: "root", component: "Text", text: "default" }] },
      },
    ],
    registry,
  );
  assert.equal((compact[0] as any).createSurface.catalogId, custom.id);
  const caps = rendererCapabilities(registry) as any;
  assert.deepEqual(caps["1.0"].supportedCatalogIds, [TUI_CATALOG_ID, custom.id]);
  caps["1.0"].supportedCatalogIds.length = 0;
  assert.equal((rendererCapabilities(registry) as any)["1.0"].supportedCatalogIds.length, 2);
  assert.deepEqual((rendererCapabilities(defaultRegistry) as any)["1.0"].supportedCatalogIds, [TUI_CATALOG_ID]);
  assert.throws(() => presentMessages(record.state, defaultRegistry), /not registered/);
});

test("registries reject duplicate IDs and providers reject incomplete or duplicate component implementations", () => {
  assert.throws(() => new CatalogRegistry([tuiCatalog, tuiCatalog], TUI_CATALOG_ID), /Duplicate catalog/);
  assert.throws(() => new CatalogRegistry([tuiCatalog], "missing"), /not registered/);
  const noWidget = { name: "Empty", schema: z.object({}) };
  assert.throws(
    () =>
      defineTuiCatalog({ id: "urn:bad", components: [noWidget as unknown as TuiComponentApi], instructions: "bad" }),
    /no terminal widget/,
  );
  const component = [...customCatalog("urn:test", "").components.values()][0] as TuiComponentApi;
  assert.throws(
    () => defineTuiCatalog({ id: "urn:bad", components: [component, component], instructions: "bad" }),
    /Duplicate component/,
  );
});

test("removed template widgets are disposed once without losing widgets that remain live", () => {
  let disposals = 0;
  const custom = customCatalog("urn:test:dispose:v1", "", () => {
    disposals++;
  });
  const registry = new CatalogRegistry([tuiCatalog, custom], TUI_CATALOG_ID);
  const surface = terminal(
    registry,
    [
      { id: "root", component: "VStack", children: { componentId: "row", path: "/items" } },
      { id: "row", component: "Text", "@catalogId": custom.id, text: { "@path": "name" } },
    ],
    { items: [{ name: "A" }, { name: "B" }, { name: "C" }] },
  );
  try {
    surface.render(40);
    surface.render(40);
    assert.equal(disposals, 0);
    surface.apply([{ version: "1.0", updateDataModel: { surfaceId: "s", path: "/items", value: [] } }]);
    assert.equal(disposals, 3, "dispose removed widgets even before the next render, e.g. a folded card");
    surface.render(40);
    assert.equal(disposals, 3);
    surface.render(40);
    assert.equal(disposals, 3);
  } finally {
    surface.dispose();
  }
  assert.equal(disposals, 3);
});

test("Box.action is focusable, advertises a hint and delivers the actual action", async () => {
  const fixture = createSurface([
    { id: "root", component: "Box", child: "text", action: { event: { name: "box-pressed" } } },
    { id: "text", component: "Text", text: "Press Enter" },
  ]);
  try {
    fixture.render(40);
    assert.equal(fixture.surface.renderer.stopsCount, 1);
    assert.deepEqual(fixture.surface.renderer.inputHints(), ["Enter activate"]);
    assert.equal(fixture.surface.renderer.activateFocused(), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(fixture.outbound[0]);
    assert.equal((fixture.outbound[0].message as any).action.name, "box-pressed");
  } finally {
    fixture.dispose();
  }
});

test("Loader applies interval/frames updates and stops animation when removed", (t) => {
  const intervals: number[] = [];
  const realInterval = globalThis.setInterval;
  t.mock.method(globalThis, "setInterval", (callback: () => void, delay: number) => {
    intervals.push(delay);
    return realInterval(callback, delay);
  });
  const clear = t.mock.method(globalThis, "clearInterval");
  const surface = new Surface({
    surfaceId: "s",
    cardId: "c",
    title: "Loader",
    registry: defaultRegistry,
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s",
          catalogId: TUI_CATALOG_ID,
          components: [
            { id: "root", component: "VStack", children: ["loading"] },
            { id: "loading", component: "Loader", message: "Working", frames: ["a", "b"], intervalMs: 125 },
          ],
        },
      },
    ],
    host: () => ({ theme: plainTheme, tui: { requestRender() {} } as TUI, onInvalidate() {}, onAction() {} }),
    onOutbound() {},
    notify() {},
    onInvalidate() {},
  });
  try {
    surface.render(40);
    assert.equal(intervals.at(-1), 125);
    surface.apply([
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "s",
          components: [{ id: "loading", component: "Loader", message: "Updated", frames: ["x", "y"], intervalMs: 250 }],
        },
      },
    ]);
    assert.match(surface.render(40).join("\n"), /x Updated/);
    assert.equal(intervals.at(-1), 250);
    const beforeRemoval = clear.mock.callCount();
    surface.apply([
      {
        version: "1.0",
        updateComponents: { surfaceId: "s", components: [{ id: "root", component: "VStack", children: [] }] },
      },
    ]);
    surface.render(40);
    assert.equal(clear.mock.callCount(), beforeRemoval + 1);
  } finally {
    surface.dispose();
  }
});

test("a renderer-neutral runtime works without a terminal component or Pi host", () => {
  const catalog = new Catalog("urn:test:headless:v1", "1.0", [
    { name: "Label", schema: spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] }) },
  ]);
  const registry = new CatalogRegistry([catalog], catalog.id);
  const runtime = new SurfaceRuntime({
    surfaceId: "s",
    registry,
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s",
          catalogId: catalog.id,
          components: [{ id: "root", component: "Label", text: { "@path": "/name" } }],
          dataModel: { name: "Ada" },
        },
      },
    ],
    onOutbound() {},
    notify() {},
    onInvalidate() {},
  });
  try {
    assert.equal(runtime.rootNode?.type, "Label");
    assert.equal("renderer" in runtime, false);
    assert.equal((runtime.snapshot()[0] as any).createSurface.catalogId, catalog.id);
  } finally {
    runtime.dispose();
  }
  for (const file of ["runtime.ts", "registry.ts", "processing.ts", "core.ts"])
    assert.doesNotMatch(
      readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"),
      /from ["'][^"']*(?:pi-tui|pi-coding-agent|\.\/renderer|\.\/catalog\.js)/,
    );
});

test("factory discovers provider catalogs and reports the actual interaction environment", async () => {
  const tools = new Map<string, any>();
  const handlers = new Map<string, any>();
  const activations: unknown[] = [];
  const custom = customCatalog("urn:test:factory:v1", "Plugin: ");
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    registerShortcut() {},
    registerCommand() {},
    registerEntryRenderer() {},
    registerMessageRenderer() {},
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    appendEntry() {},
    sendMessage() {},
    getAllTools: () =>
      [...tools.values()].map((tool) => ({
        ...tool,
        sourceInfo: { path: "/project/.pi/extensions/company/index.ts" },
      })),
    getActiveTools: () => [...tools.keys()],
    setActiveTools: (names: string[]) => activations.push(names),
  } as unknown as ExtensionAPI;
  createA2uiExtension({ catalogs: [custom], defaultCatalogId: custom.id, loadConfig: false })(pi);
  handlers.get("session_start")({}, { mode: "rpc", ui: { notify() {} }, sessionManager: { getBranch: () => [] } });
  assert.deepEqual(activations, [], "a wrapper's provenance must not look like a competing extension");
  const list = JSON.parse(
    (await tools.get("list_a2ui_catalogs").execute("list", { includeSchemas: true })).content[0].text,
  );
  assert.equal(list.defaultCatalogId, custom.id);
  assert.equal(list.interactive, false);
  assert.deepEqual(
    list.catalogs.map((catalog: any) => catalog.catalogId),
    [TUI_CATALOG_ID, custom.id],
  );
  const result = JSON.parse(
    (
      await tools.get("present_a2ui").execute("present", {
        title: "Provider",
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId: "s", components: [{ id: "root", component: "Text", text: "hello" }] },
          },
        ],
      })
    ).content[0].text,
  );
  assert.equal(result.interactive, false);
  assert.equal(result.renderer, "text");
  assert.match(result.text, /Plugin: hello/);
  const turn = JSON.parse(handlers.get("before_agent_start")({}).message.content);
  assert.deepEqual(turn.a2uiHost, { renderer: "text", interactive: false });
  handlers.get("session_shutdown")();
});
