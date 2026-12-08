import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { gaugeCatalog } from "../examples/custom-catalog.js";
import { Session } from "../src/session.js";
import { CatalogRegistry } from "../src/registry.js";
import { tuiCatalog } from "../src/catalog.js";
import { loadConfiguration } from "../src/config.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

test("a trusted custom provider loads through real Pi/jiti and owns the standard tools", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "a2ui-provider-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const settingsManager = SettingsManager.inMemory();
  const loader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    additionalExtensionPaths: [fileURLToPath(new URL("../examples/custom-catalog.ts", import.meta.url))],
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(dir),
    tools: ["present_a2ui", "list_a2ui_catalogs"],
  });
  t.after(async () => {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
  });
  const notices: string[] = [];
  await session.bindExtensions({
    mode: "rpc",
    uiContext: { notify: (message: string) => notices.push(message) } as unknown as ExtensionUIContext,
  });
  assert.deepEqual(notices, []);
  const tools = session.agent.state.tools;
  const list = tools.find((tool) => tool.name === "list_a2ui_catalogs");
  const present = tools.find((tool) => tool.name === "present_a2ui");
  assert.ok(list);
  assert.ok(present);
  const catalogResult = await list.execute("list", { includeSchemas: true });
  assert.match(JSON.stringify(catalogResult.content), /Gauge/);
  const result = await present.execute("present", {
    title: "Gauge",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "gauge",
          catalogId: gaugeCatalog.id,
          components: [{ id: "root", component: "Gauge", label: "Progress", value: { "@path": "/progress" } }],
          dataModel: { progress: 70 },
        },
      },
    ],
  });
  assert.match(JSON.stringify(result.content), /70%/);
  assert.match(JSON.stringify(result.content), /"interactive"|interactive/);
});

test("shipped custom catalog examples render through the public contracts", (t) => {
  const pi = { appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI;
  const registry = new CatalogRegistry([tuiCatalog, gaugeCatalog], gaugeCatalog.id);
  const gauge = new Session(pi, registry);
  try {
    const result = gauge.present({
      title: "Gauge",
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "g",
            components: [{ id: "root", component: "Gauge", label: "Progress", value: 40 }],
          },
        },
      ],
    });
    assert.match(result.text ?? "", /Progress.*40%/);
  } finally {
    gauge.dispose();
  }
  const dir = mkdtempSync(join(tmpdir(), "a2ui-example-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(fileURLToPath(new URL("../examples/custom-catalog-config/", import.meta.url)), join(dir, "a2ui"), {
    recursive: true,
  });
  const configured = loadConfiguration({ agentDir: dir, projectTrusted: false, cwd: dir });
  const notices = new Session(pi, configured);
  try {
    const result = notices.present({
      title: "Notice",
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "n",
            components: [{ id: "root", component: "Notice", text: "Configured example" }],
          },
        },
      ],
    });
    assert.match(result.text ?? "", /Configured example/);
  } finally {
    notices.dispose();
  }
});
