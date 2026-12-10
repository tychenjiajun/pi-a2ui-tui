import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { Check } from "typebox/value";
import { createA2uiExtension, type A2uiExtensionOptions } from "../index.js";
import { defineTuiCatalog, DynamicStringSchema, spec, TUI_WIDGETS, z } from "../src/api.js";

interface Tool {
  parameters: TSchema;
  execute(
    id: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{
    content: { type: string; text: string }[];
    details?: Record<string, unknown>;
  }>;
}

function fixture(t: { after(callback: () => void): void }, options: A2uiExtensionOptions = {}) {
  const tools = new Map<string, Tool>();
  const handlers = new Map<string, (...args: any[]) => any>();
  const entries: { type: "custom"; customType: string; data: any }[] = [];
  const pi = {
    registerTool: (tool: Tool & { name: string }) => tools.set(tool.name, tool),
    on: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler),
    registerShortcut() {},
    registerCommand() {},
    registerMessageRenderer() {},
    registerEntryRenderer() {},
    appendEntry(customType: string, data: unknown) {
      entries.push({ type: "custom", customType, data });
    },
    sendMessage() {},
    getAllTools: () => [],
  } as unknown as ExtensionAPI;
  createA2uiExtension({ loadConfig: false, ...options })(pi);
  t.after(() => handlers.get("session_shutdown")?.());
  return {
    tools,
    handlers,
    entries,
    async run(name: string, params: Record<string, unknown>, signal?: AbortSignal) {
      const result = await tools.get(name)!.execute("test-call", params, signal);
      return JSON.parse(result.content[0]!.text) as Record<string, any>;
    },
  };
}

function noticeCatalog(id: string) {
  return defineTuiCatalog({
    id,
    instructions: "Render one Notice with its text value.",
    components: [
      {
        name: "Notice",
        schema: spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] }),
        widget: TUI_WIDGETS.Text!,
      },
    ],
    functions: [],
  });
}

test("Express updates inherit the live custom catalog and cannot switch its identity", async (t) => {
  const first = noticeCatalog("urn:test:express:first");
  const second = noticeCatalog("urn:test:express:second");
  const f = fixture(t, { catalogs: [first, second] });
  const created = await f.run("present_a2ui", {
    title: "Notice",
    surfaceId: "notice",
    catalogId: first.id,
    express: 'root = Notice("Original")',
  });
  assert.equal(created.status, "displayed", JSON.stringify(created));
  const changed = await f.run("update_a2ui", { surfaceId: "notice", express: 'root = Notice("Updated")' });
  assert.equal(changed.status, "applied", JSON.stringify(changed));
  assert.match(changed.text, /Updated/);
  const switched = await f.run("update_a2ui", {
    surfaceId: "notice",
    catalogId: second.id,
    express: 'root = Notice("Wrong catalog")',
  });
  assert.equal(switched.status, "error");
  assert.equal(switched.code, "UNSUPPORTED_CATALOG");
});

test("Express compilation errors report source locations and do not apply partial changes", async (t) => {
  const f = fixture(t);
  const syntax = await f.run("present_a2ui", {
    title: "Broken",
    surfaceId: "errors",
    express: '$/name = "Ada"\nroot = Text(',
  });
  assert.equal(syntax.status, "error");
  assert.equal(syntax.code, "INVALID_EXPRESS");
  assert.equal(syntax.path, "#/express");
  assert.equal(syntax.line, 2);
  assert.equal(typeof syntax.column, "number");
  assert.match(syntax.help, /syntax/i);
  assert.equal(
    (
      await f.run("present_a2ui", {
        title: "Fixed",
        surfaceId: "errors",
        express: '$/name = "Ada"\nroot = Text($/name)',
      })
    ).status,
    "displayed",
  );
  const update = await f.run("update_a2ui", {
    surfaceId: "errors",
    express: '$/name = "Wrong"\nroot = Text(',
  });
  assert.equal(update.line, 2, "the injected update context must not shift source locations");
  const invalidProp = await f.run("update_a2ui", {
    surfaceId: "errors",
    express: 'root = Text(text="Hello", unexpected=true)',
  });
  assert.match(invalidProp.help, /accepts properties/);
  const unchanged = await f.run("update_a2ui", { surfaceId: "errors", express: "root = Text($/name)" });
  assert.match(unchanged.text, /Ada/);
  assert.doesNotMatch(unchanged.text, /Wrong/);
});

test("Express bounds source bytes and syntactic nesting without counting quoted text or comments", async (t) => {
  const f = fixture(t);
  const deep = await f.run("present_a2ui", {
    title: "Deep",
    surfaceId: "deep",
    express: `root = ${"Box(".repeat(33)}Text("leaf")${")".repeat(33)}`,
  });
  assert.equal(deep.status, "error");
  assert.equal(deep.code, "INVALID_ARGUMENTS");
  assert.equal(deep.path, "#/express");
  const oversized = await f.run("present_a2ui", {
    title: "Large",
    surfaceId: "large",
    express: `root = Text("${"😀".repeat(16384)}")`,
  });
  assert.equal(oversized.code, "INVALID_ARGUMENTS");
  assert.match(oversized.message, /64 KiB/);
  const quoted = await f.run("present_a2ui", {
    title: "Quoted",
    surfaceId: "quoted",
    express: `# ${"(".repeat(80)}\n/* ${"[".repeat(80)} */\nroot = Text(r"""${"(".repeat(80)}""")`,
  });
  assert.equal(quoted.status, "displayed", JSON.stringify(quoted));
});

test("tool schemas and direct calls require exactly one input format", async (t) => {
  const f = fixture(t);
  for (const name of ["present_a2ui", "update_a2ui"]) {
    const schema = f.tools.get(name)!.parameters;
    const base = name === "present_a2ui" ? { title: "Formats" } : { surfaceId: "formats" };
    const wire = { ...base, messages: [] };
    const express = { ...base, surfaceId: "formats", express: 'root=Text("Hello")' };
    assert.equal(Check(schema, wire), true);
    assert.equal(Check(schema, express), true);
    assert.equal(Check(schema, base), false);
    assert.equal(Check(schema, { ...express, messages: [] }), false);
    assert.equal(Check(schema, { ...wire, express: 'root=Text("Hello")' }), false);
    assert.equal(Check(schema, { ...base, messages: ["stringified JSON"] }), false);
    for (const invalid of [base, { ...express, messages: [] }]) {
      const result = await f.run(name, invalid);
      assert.equal(result.code, "INVALID_ARGUMENTS");
      assert.match(result.message, /exactly one/);
    }
  }
  assert.equal(
    Check(f.tools.get("present_a2ui")!.parameters, { title: "No ID", express: 'root=Text("Hello")' }),
    false,
  );
});

test("discovery opts into official Express signatures without changing the lean JSON index", async (t) => {
  const f = fixture(t);
  const lean = await f.run("list_a2ui_catalogs", {});
  assert.deepEqual(lean.inputFormats, ["json", "express"]);
  assert.equal(lean.expressInstructions, undefined);
  const full = await f.run("list_a2ui_catalogs", { includeExpress: true });
  assert.match(full.expressInstructions, /• Input\(label\?, value,/);
  assert.match(full.expressInstructions, /checks\? \(static\)/);
  assert.match(full.expressInstructions, /without|do not include <a2ui>/);
  assert.match(full.expressInstructions, /optional actions remain optional/);
  assert.doesNotMatch(full.expressInstructions, /dummy click event/);
  assert.equal(
    full.catalogs[0].components.Input.signature,
    "Input(value, @checks?, label?, placeholder?, prompt?, submit?)",
  );
});

test("Express cannot cross surface boundaries or execute surface-less RPC through present/update", async (t) => {
  const f = fixture(t);
  await f.run("present_a2ui", { title: "Scoped", surfaceId: "scoped", express: '$/name="Safe"\nroot=Text($/name)' });
  for (const express of [
    'surface("other", update=true)\n$/name="Wrong"',
    'deleteSurface("other")',
    'openUrl("https://example.com")',
    'surface("scoped")\nroot=Text("Recreate")',
  ]) {
    const result = await f.run("update_a2ui", { surfaceId: "scoped", express });
    assert.equal(result.status, "error", express);
  }
  const current = await f.run("update_a2ui", { surfaceId: "scoped", express: "root=Text($/name)" });
  assert.match(current.text, /Safe/);
  const deleted = await f.run("update_a2ui", { surfaceId: "scoped", express: 'deleteSurface("scoped")' });
  assert.equal(deleted.deleted, true);
  assert.equal((await f.run("update_a2ui", { surfaceId: "scoped", express: '$/name="Gone"' })).status, "error");
});

test("compiled Express obeys the existing output byte and message-count limits", async (t) => {
  const f = fixture(t);
  const expanded = await f.run("present_a2ui", {
    title: "Expanded",
    surfaceId: "expanded",
    express: `root=VStack([${Array.from({ length: 1000 }, () => 'Text("word")').join(",")}])`,
  });
  assert.equal(expanded.code, "INVALID_ARGUMENTS");
  assert.match(expanded.message, /64 KiB/);
  await f.run("present_a2ui", { title: "Batch", surfaceId: "batch", express: '$/name="Safe"\nroot=Text($/name)' });
  const oversized = await f.run("update_a2ui", {
    surfaceId: "batch",
    express: Array.from({ length: 129 }, (_, index) => `$/field${index}=${index}`).join("\n"),
  });
  assert.equal(oversized.code, "INVALID_ARGUMENTS");
  const current = await f.run("update_a2ui", { surfaceId: "batch", express: "root=Text($/name)" });
  assert.match(current.text, /Safe/);
});

test("Express surfaces persist as wire messages and restore with the original custom catalog", async (t) => {
  const custom = noticeCatalog("urn:test:express:restore");
  const f = fixture(t, { catalogs: [custom] });
  assert.equal(
    (
      await f.run("present_a2ui", {
        title: "Restore",
        surfaceId: "restore",
        catalogId: custom.id,
        express: '$/name="Before"\nroot=Notice($/name)',
      })
    ).status,
    "displayed",
  );
  const saved = f.entries.find((entry) => entry.customType === "a2ui-surface")!;
  assert.ok(Array.isArray(saved.data.state[0].createSurface.components));
  assert.equal(saved.data.express, undefined);
  await f.handlers.get("session_tree")!({}, { sessionManager: { getBranch: () => f.entries } });
  const restored = await f.run("update_a2ui", {
    surfaceId: "restore",
    express: '$/name="Restored"\nroot=Notice($/name)',
  });
  assert.equal(restored.status, "applied", JSON.stringify(restored));
  assert.match(restored.text, /Restored/);
});

test("Express and JSON produce the same rendered bindings and targeted data updates", async (t) => {
  const f = fixture(t);
  const wire = await f.run("present_a2ui", {
    title: "JSON",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "wire",
          components: [{ id: "root", component: "Text", text: { "@path": "/name" } }],
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  const express = await f.run("present_a2ui", {
    title: "Express",
    surfaceId: "express",
    express: '$/name = "Ada"\nroot = Text($/name)',
  });
  assert.equal(express.status, "displayed", JSON.stringify(express));
  assert.equal(express.text, wire.text);
  assert.match(express.text, /Ada/);
  const updated = await f.run("update_a2ui", { surfaceId: "express", express: '$/name = "Grace"' });
  assert.equal(updated.status, "applied", JSON.stringify(updated));
  assert.match(updated.text, /Grace/);
  assert.doesNotMatch(updated.text, /Ada/);
  const wireUpdate = await f.run("update_a2ui", {
    surfaceId: "express",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "express", path: "/name", value: "Katherine" } }],
  });
  assert.match(wireUpdate.text, /Katherine/);
  const mixed = await f.run("update_a2ui", { surfaceId: "express", express: "root=Text($/name)" });
  assert.match(mixed.text, /Katherine/, "switching formats must use the same live state");
});
