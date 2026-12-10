import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import test from "node:test";
import { loadConfiguration } from "../src/config.js";
import { createA2uiExtension } from "../index.js";
import { TUI_CATALOG_ID } from "../src/catalog.js";
import { Session } from "../src/session.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function fixture(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "a2ui-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  const global = join(agentDir, "a2ui");
  const project = join(cwd, ".pi/a2ui");
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  return {
    root,
    agentDir,
    cwd,
    global,
    project,
    write,
    load: (projectTrusted = true) => loadConfiguration({ agentDir, cwd, projectTrusted }),
  };
}

function document(id: string, instructions = "Use Notice") {
  return {
    protocolVersion: "1.0",
    catalogId: id,
    instructions,
    components: {
      Notice: {
        type: "object",
        properties: {
          component: { const: "Notice" },
          text: { $ref: "common_types.json#/$defs/DynamicString" },
        },
        required: ["component", "text"],
      },
    },
  };
}

const entry = (file: string, extra: Record<string, unknown> = {}) => ({ file, widgets: { Notice: "Text" }, ...extra });

test("missing config preserves the built-in registry", (t) => {
  const f = fixture(t);
  assert.deepEqual(
    f.load().catalogs.map((catalog) => catalog.id),
    [TUI_CATALOG_ID],
  );
});

test("global JSON catalogs supply schemas, bindings, default selection and primitive implementations", (t) => {
  const f = fixture(t);
  const id = "urn:test:json:v1";
  f.write(join(f.global, "catalogs/notice.json"), document(id));
  f.write(join(f.global, "config.json"), { catalogs: [entry("catalogs/notice.json")], defaultCatalogId: id });
  const registry = f.load();
  assert.equal(registry.defaultCatalogId, id);
  assert.equal(registry.require(id).instructions, "Use Notice");
  const session = new Session({ appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI, registry);
  try {
    const result = session.present({
      title: "Notice",
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "s",
            components: [{ id: "root", component: "Notice", text: { "@path": "/message" } }],
            dataModel: { message: "Hello from JSON" },
          },
        },
      ],
    });
    assert.deepEqual(result.warnings, []);
    assert.match(result.text ?? "", /Hello from JSON/);
    assert.throws(
      () =>
        session.present({
          title: "Bad",
          messages: [
            {
              version: "1.0",
              createSurface: {
                surfaceId: "bad",
                components: [{ id: "root", component: "Notice", text: 123 }],
              },
            },
          ],
        }),
      /text/,
    );
  } finally {
    session.dispose();
  }
  assert.ok((registry.definitions(true)[1] as any).components.Notice);
});

test("widget mappings reject non-string values and non-record inputs", (t) => {
  const f = fixture(t);
  f.write(join(f.global, "notice.json"), document("urn:test:widget-mapping"));
  for (const widgets of [{ Notice: 123 }, { Notice: null }, ["Text"], "Text"]) {
    f.write(join(f.global, "config.json"), { catalogs: [entry("notice.json", { widgets })] });
    assert.throws(() => f.load(), /Invalid A2UI configuration/);
  }
});

test("project configuration is ignored unless project trust is active", (t) => {
  const f = fixture(t);
  f.write(join(f.project, "config.json"), { invalid: "Do not read me" });
  assert.equal(f.load(false).defaultCatalogId, TUI_CATALOG_ID);
  assert.throws(() => f.load(true), /Invalid A2UI configuration/);
});

test("project overrides require explicit replacement; project default wins", (t) => {
  const f = fixture(t);
  const id = "urn:test:override:v1";
  f.write(join(f.global, "notice.json"), document(id, "Global"));
  f.write(join(f.project, "notice.json"), document(id, "Project"));
  f.write(join(f.global, "config.json"), { catalogs: [entry("notice.json")] });
  f.write(join(f.project, "config.json"), { catalogs: [entry("notice.json")], defaultCatalogId: id });
  assert.throws(() => f.load(), /set replace explicitly/);
  f.write(join(f.project, "config.json"), {
    catalogs: [entry("notice.json", { replace: true })],
    defaultCatalogId: id,
  });
  assert.equal(f.load().require(id).instructions, "Project");
  assert.equal(f.load().defaultCatalogId, id);
  assert.equal(f.load(false).require(id).instructions, "Global");
});

test("built-in replacement, unknown defaults, duplicate entries and missing widgets fail closed", (t) => {
  const f = fixture(t);
  f.write(join(f.global, "notice.json"), document(TUI_CATALOG_ID));
  f.write(join(f.global, "config.json"), { catalogs: [entry("notice.json", { replace: true })] });
  assert.throws(() => f.load(), /built-in terminal catalog cannot be replaced/);
  f.write(join(f.global, "config.json"), { defaultCatalogId: "missing" });
  assert.throws(() => f.load(), /not registered/);
  f.write(join(f.global, "notice.json"), document("urn:test:duplicate"));
  f.write(join(f.global, "config.json"), { catalogs: [entry("notice.json"), entry("notice.json", { replace: true })] });
  assert.throws(() => f.load(), /Duplicate catalog/);
  f.write(join(f.global, "config.json"), { catalogs: [{ file: "notice.json" }] });
  assert.throws(() => f.load(), /No widget mapping/);
});

test("configuration never imports code or permits path and symlink escapes", (t) => {
  const f = fixture(t);
  const outside = join(f.root, "outside.json");
  f.write(outside, document("urn:test:outside"));
  f.write(join(f.global, "config.json"), { modules: ["./evil.ts"] });
  assert.throws(() => f.load(), /Invalid A2UI configuration/);
  for (const file of ["../../outside.json", outside]) {
    f.write(join(f.global, "config.json"), { catalogs: [entry(file)] });
    assert.throws(() => f.load(), /escapes|must be relative/);
  }
  symlinkSync(outside, join(f.global, "linked.json"));
  f.write(join(f.global, "config.json"), { catalogs: [entry("linked.json")] });
  assert.throws(() => f.load(), /escapes/);
  f.write(join(f.global, "evil.ts"), { execute: true });
  f.write(join(f.global, "config.json"), { catalogs: [entry("evil.ts")] });
  assert.throws(() => f.load(), /Only .json/);
});

test("malformed, oversized, missing and unsupported catalog documents fail explicitly", (t) => {
  const f = fixture(t);
  f.write(join(f.global, "config.json"), { catalogs: [entry("missing.json")] });
  assert.throws(() => f.load(), /Invalid A2UI configuration/);
  writeFileSync(join(f.global, "config.json"), "{broken");
  assert.throws(() => f.load(), /Cannot load/);
  writeFileSync(join(f.global, "config.json"), " ".repeat(65537));
  assert.throws(() => f.load(), /no larger than/);
  f.write(join(f.global, "notice.json"), { ...document("urn:test:version"), protocolVersion: "0.9" });
  f.write(join(f.global, "config.json"), { catalogs: [entry("notice.json")] });
  assert.throws(() => f.load(), /protocolVersion 1.0/);
  f.write(join(f.global, "notice.json"), {
    ...document("urn:test:remote"),
    components: { Notice: { $ref: "https://evil.invalid/catalog.json#Notice" } },
  });
  assert.throws(() => f.load(), /reference|referenc|ref/i);
});

test("the Pi lifecycle loads trusted project config before restore and fails closed on reload errors", async (t) => {
  const f = fixture(t);
  const id = "urn:test:lifecycle:v1";
  f.write(join(f.project, "notice.json"), document(id));
  const config = { catalogs: [entry("notice.json")], defaultCatalogId: id };
  f.write(join(f.project, "config.json"), config);
  const tools = new Map<string, any>();
  const handlers = new Map<string, any>();
  const notices: string[] = [];
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    registerShortcut() {},
    registerCommand() {},
    registerMessageRenderer() {},
    registerEntryRenderer() {},
    appendEntry() {},
    sendMessage() {},
    getAllTools: () => [],
  } as unknown as ExtensionAPI;
  createA2uiExtension({ agentDir: f.agentDir })(pi);
  let trusted = false;
  const ctx = {
    mode: "print",
    cwd: f.cwd,
    isProjectTrusted: () => trusted,
    ui: { notify: (message: string) => notices.push(message) },
    sessionManager: { getBranch: () => [] },
  };
  const start = () => handlers.get("session_start")({}, ctx);
  const list = async () => JSON.parse((await tools.get("list_a2ui_catalogs").execute("list", {})).content[0].text);
  start();
  assert.equal((await list()).defaultCatalogId, TUI_CATALOG_ID);
  trusted = true;
  start();
  assert.equal((await list()).defaultCatalogId, id);
  f.write(join(f.project, "config.json"), { unexpected: true });
  start();
  assert.equal((await list()).status, "error");
  const result = await tools
    .get("present_a2ui")
    .execute("bad", { title: "Must not render", messages: [{ version: "1.0", createSurface: { surfaceId: "bad" } }] });
  assert.equal(JSON.parse(result.content[0].text).status, "error");
  assert.equal(handlers.get("before_agent_start")({}), undefined);
  assert.match(notices.at(-1) ?? "", /configuration failed/);
  f.write(join(f.project, "config.json"), config);
  start();
  assert.equal((await list()).defaultCatalogId, id);
  const express = await tools.get("present_a2ui").execute("reloaded-express", {
    title: "Reloaded",
    surfaceId: "reloaded",
    express: 'root=Notice("Fresh catalog")',
  });
  const body = JSON.parse(express.content[0].text);
  assert.equal(body.status, "displayed", JSON.stringify(body));
  assert.match(body.text, /Fresh catalog/);
  handlers.get("session_shutdown")();
});
