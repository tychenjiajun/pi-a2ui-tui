import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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

// Unlike the terminal provider tests, this loads a host whose catalog has no
// terminal widgets and whose extension never installs presentation callbacks.
test("a non-terminal host loads through real Pi/jiti and executes the unchanged four tools", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "a2ui-backend-"));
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
    additionalExtensionPaths: [fileURLToPath(new URL("../examples/headless-backend.ts", import.meta.url))],
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(dir),
    tools: ["present_a2ui", "update_a2ui", "list_a2ui_catalogs", "call_a2ui_renderer"],
  });
  t.after(async () => {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
  });
  const notices: string[] = [];
  await session.bindExtensions({
    mode: "rpc",
    uiContext: {
      notify: (message: string) => notices.push(message),
      setWidget: () => assert.fail("The generic host must not mount a terminal widget"),
    } as unknown as ExtensionUIContext,
  });
  assert.deepEqual(notices, []);
  const tools = session.agent.state.tools;
  async function run(name: string, params: unknown) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool, `${name} must be active`);
    const result = await tool.execute(name, params);
    const content = result.content[0];
    assert.ok(content?.type === "text");
    return JSON.parse(content.text);
  }
  const catalogs = await run("list_a2ui_catalogs", { includeSchemas: true });
  assert.equal(catalogs.renderer, "headless-label");
  assert.equal(catalogs.catalogs[0].catalogId, "urn:example:a2ui:labels:v1");
  const presented = await run("present_a2ui", {
    title: "Label",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "label",
          components: [{ id: "root", component: "Label", text: "No terminal renderer" }],
        },
      },
    ],
  });
  assert.equal(presented.text, "No terminal renderer");
  assert.equal(presented.interactive, false);
  const updated = await run("update_a2ui", {
    surfaceId: "label",
    messages: [
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "label",
          components: [{ id: "root", component: "Label", text: "Updated" }],
        },
      },
    ],
  });
  assert.equal(updated.text, "Updated");
  assert.deepEqual(catalogs.inputFormats, ["json", "express"]);
  const expression = await run("present_a2ui", {
    title: "Express label",
    surfaceId: "express-label",
    express: 'root=Label("Compiled without terminal widgets")',
  });
  assert.equal(expression.text, "Compiled without terminal widgets");
  assert.equal(expression.renderer, "headless-label");
  const called = await run("call_a2ui_renderer", {
    message: {
      version: "1.0",
      callRendererFunction: {
        functionCallId: "echo",
        callFunction: { "@call": "echo", catalogId: catalogs.defaultCatalogId, args: { value: "Independent" } },
      },
    },
  });
  assert.equal(called.rendererFunctionResponse.value, "Independent");
});
