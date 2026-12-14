import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import a2uiTui from "../index.js";
import { InlineSurfaceCard } from "../src/card.js";
import { plainBlock } from "../src/protocol.js";
import { plainTheme } from "./helpers.js";

const CARD_ENTRY = "a2ui-surface-card";
const renderOptions = { expanded: false, keyText: () => "", keyHint: () => "" };

function presentParams(surfaceId = "codemode-form") {
  return {
    title: "Codemode form",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId,
          components: [{ id: "root", component: "Input", label: "Name", value: { "@path": "/name" } }],
          dataModel: { name: "Ada" },
        },
      },
    ],
  };
}

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pi-a2ui-codemode-"));
  const teardown: { session?: AgentSession } = {};
  t.after(async () => {
    try {
      const { session } = teardown;
      if (session) {
        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
        session.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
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
    extensionFactories: [
      { name: "pi-a2ui-tui", factory: a2uiTui },
      createCodemodeExtension({ mode: "on", models: false }),
    ],
  });
  await loader.reload();
  const manager = SessionManager.inMemory(dir);
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    resourceLoader: loader,
    sessionManager: manager,
    tools: ["codemode", "read", "present_a2ui", "update_a2ui", "list_a2ui_catalogs"],
  });
  teardown.session = session;
  let focused: Component | null = null;
  const tui = {
    mode: "inline",
    requestRender: () => {},
    setFocus: (component: Component | null) => {
      focused = component;
    },
    getFocusedComponent: () => focused,
  } as unknown as TUI;
  await session.bindExtensions({
    mode: "tui",
    uiContext: {
      notify: () => {},
      setWidget: (_key: string, content: unknown) => {
        if (typeof content === "function") content(tui, plainTheme);
      },
    } as unknown as ExtensionUIContext,
  });
  const codemode = session.agent.state.tools.find((tool) => tool.name === "codemode");
  assert.ok(codemode, "the real Pi codemode tool is loaded");
  let call = 0;
  return {
    session,
    manager,
    focused: () => focused,
    cards: () => manager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === CARD_ENTRY),
    run: (code: string) => {
      const id = `script-${++call}`;
      // Seed only the assistant tool call; no provider or LLM request is made.
      session.agent.state.messages.push({
        role: "assistant",
        api: "anthropic-messages",
        provider: "anthropic",
        model: "test",
        content: [{ type: "toolCall", id, name: "codemode", arguments: { code } }],
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "toolUse",
        timestamp: Date.now(),
      });
      return codemode.execute(id, { code });
    },
  };
}

test("real codemode calls mount an editable inline card without invoking the tool-result renderer", async (t) => {
  const f = await fixture(t);
  const appended: string[] = [];
  f.session.subscribe((event) => {
    if (event.type === "entry_appended" && event.entry.type === "custom") appended.push(event.entry.customType);
  });
  const result = await f.run(`text(await tools.present_a2ui(${JSON.stringify(presentParams())}));`);
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.equal(f.cards().length, 1);
  assert.ok(appended.includes(CARD_ENTRY), "the TUI receives an entry_appended event");
  assert.ok(
    f.session.messages.every(({ role }) => role === "assistant" || role === "system"),
    "mounting must not inject an LLM message",
  );
  assert.equal(f.session.agent.hasQueuedMessages(), false);

  const entry = f.cards()[0]!;
  assert.equal(entry.type, "custom");
  if (entry.type !== "custom") return;
  const renderer = f.session.extensionRunner.getEntryRenderer(CARD_ENTRY);
  assert.ok(renderer);
  const card = renderer(entry, renderOptions, plainTheme);
  assert.ok(card instanceof InlineSurfaceCard);
  assert.match(plainBlock(card.render(48).join("\n")), /Ada/);
  assert.equal(renderer(entry, renderOptions, plainTheme), card, "re-rendering reuses the same card");

  const shortcut = f.session.extensionRunner.getShortcuts({}).get("ctrl+alt+a");
  assert.ok(shortcut);
  await shortcut.handler(f.session.extensionRunner.createContext());
  assert.equal(f.focused(), card);
  f.focused()!.handleInput?.("Z");
  assert.match(String(card.surface()!.dataModel.get("/name")), /Z/);
  assert.match(plainBlock(card.render(48).join("\n")), /Z/);

  const updated = await f.run(`text(await tools.update_a2ui({ surfaceId: "codemode-form", messages: [
    { version: "1.0", updateDataModel: { surfaceId: "codemode-form", value: { name: "Updated via codemode" } } }
  ] }));`);
  assert.match(JSON.stringify(updated.content), /applied/);
  assert.equal(f.cards().length, 1, "updates must not append duplicate cards");
  assert.match(plainBlock(card.render(48).join("\n")), /Updated via codemode/);

  await f.session.extensionRunner.emit({ type: "session_tree", newLeafId: f.manager.getLeafId(), oldLeafId: null });
  const restored = renderer(entry, renderOptions, plainTheme);
  assert.ok(restored instanceof InlineSurfaceCard);
  assert.notEqual(restored, card);
  assert.match(plainBlock(restored.render(48).join("\n")), /Updated via codemode/);
  assert.equal(f.cards().length, 1);

  await f.run(`text(await tools.update_a2ui({ surfaceId: "codemode-form", messages: [
    { version: "1.0", deleteSurface: { surfaceId: "codemode-form" } }
  ] }));`);
  assert.match(restored.render(48).join("\n"), /Surface deleted by the agent/);
  assert.equal(f.cards().length, 1);
});

test("real Pi codemode accepts Express, preserves local edits across root updates and restores wire snapshots", async (t) => {
  const f = await fixture(t);
  const result = await f.run(
    `text(await tools.present_a2ui(${JSON.stringify({
      title: "Express form",
      surfaceId: "express-codemode",
      express: '$/name="Ada"\nroot=Input(value=$/name, label="Name", checks=[?required])',
    })}));`,
  );
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.match(JSON.stringify(result.content), /displayed/);
  assert.equal(f.cards().length, 1);
  const entry = f.cards()[0]!;
  assert.ok(entry.type === "custom");
  const render = f.session.extensionRunner.getEntryRenderer(CARD_ENTRY)!;
  const card = render(entry, renderOptions, plainTheme);
  assert.ok(card instanceof InlineSurfaceCard);
  assert.match(plainBlock(card.render(48).join("\n")), /Ada/);
  const shortcut = f.session.extensionRunner.getShortcuts({}).get("ctrl+alt+a")!;
  await shortcut.handler(f.session.extensionRunner.createContext());
  f.focused()!.handleInput?.("Z");
  const edited = card.surface()!.dataModel.get("/name");
  assert.match(String(edited), /Z/);
  const updated = await f.run(
    `text(await tools.update_a2ui(${JSON.stringify({
      surfaceId: "express-codemode",
      express: 'root=Input(value=$/name, label="Updated")',
    })}));`,
  );
  assert.match(JSON.stringify(updated.content), /applied/);
  assert.equal(card.surface()!.dataModel.get("/name"), edited);
  await f.session.extensionRunner.emit({ type: "session_tree", newLeafId: f.manager.getLeafId(), oldLeafId: null });
  const restored = render(entry, renderOptions, plainTheme);
  assert.ok(restored instanceof InlineSurfaceCard);
  assert.equal(restored.surface()!.dataModel.get("/name"), edited);
  assert.match(plainBlock(restored.render(48).join("\n")), /Updated/);
  const deleted = await f.run(
    `text(await tools.update_a2ui({surfaceId:"express-codemode", express:'deleteSurface("express-codemode")'}));`,
  );
  assert.match(JSON.stringify(deleted.content), /deleted/);
});

test("the documented Express example compiles and mounts through real codemode", async (t) => {
  const f = await fixture(t);
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.split("## A2UI Express and JSON input")[1]!;
  const block = section.match(/```js\n([\s\S]*?)\n```/);
  assert.ok(block, "the Express instructions include an executable codemode example");
  const result = await f.run(block[1]!);
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.match(JSON.stringify(result.content), /displayed/);
  assert.equal(f.cards().length, 1);
});

test("the documented construction recipe builds and mounts a question through real codemode", async (t) => {
  const f = await fixture(t);
  const reference = readFileSync(new URL("../skills/a2ui/references/ask-user-patterns.md", import.meta.url), "utf8");
  const block = reference.match(/```js\n([\s\S]*?)\n```/);
  assert.ok(block, "the construction recipe includes executable JavaScript");
  const examplePath = fileURLToPath(new URL("../examples/ask-user.json", import.meta.url));
  const code = block[1]!.replace('"examples/ask-user.json"', JSON.stringify(examplePath));
  const result = await f.run(code);
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.equal(f.cards().length, 1);
  const entry = f.cards()[0]!;
  assert.ok(entry.type === "custom");
  const card = f.session.extensionRunner.getEntryRenderer(CARD_ENTRY)!(entry, renderOptions, plainTheme);
  assert.ok(card instanceof InlineSurfaceCard);
  assert.equal(card.surface()!.id, "implementation-scope-built");
  assert.equal(card.surface()!.dataModel.get("/requestId"), "scope-v2");
  assert.deepEqual(card.surface()!.errors, []);
  assert.match(plainBlock(card.render(96).join("\n")), /Confirm scope/);
});

test("codemode rejects stringified messages at the tool boundary without creating a surface", async (t) => {
  const f = await fixture(t);
  const params = presentParams("bad-shape");
  const invalid = { ...params, messages: params.messages.map((message) => JSON.stringify(message)) };
  const result = await f.run(`text(await tools.present_a2ui(${JSON.stringify(invalid)}));`);
  assert.equal(result.isError, true);
  assert.equal(f.cards().length, 0);
  assert.ok(!f.manager.getBranch().some((entry) => entry.type === "custom" && entry.customType === "a2ui-surface"));
});

test("codemode can read, parse and present the shipped coffee-order example", async (t) => {
  const f = await fixture(t);
  const path = fileURLToPath(new URL("../examples/coffee-order.json", import.meta.url));
  const result = await f.run(`const args = JSON.parse(await tools.read({ path: ${JSON.stringify(path)} }));
    text(await tools.present_a2ui(args));`);
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.equal(f.cards().length, 1);
  const entry = f.cards()[0]!;
  assert.equal(entry.type, "custom");
  if (entry.type !== "custom") return;
  const renderer = f.session.extensionRunner.getEntryRenderer(CARD_ENTRY)!;
  const card = renderer(entry, renderOptions, plainTheme);
  assert.ok(card instanceof InlineSurfaceCard);
  const frame = plainBlock(card.render(80).join("\n"));
  assert.match(frame, /Name for the cup/);
  assert.match(frame, /Place order/);
  assert.equal(card.surface()!.id, "coffee-order");
});

test("parallel codemode calls mount one card per successful surface and none for failures", async (t) => {
  const f = await fixture(t);
  await f.run(`const results = await Promise.allSettled([
    tools.present_a2ui(${JSON.stringify(presentParams("parallel-1"))}),
    tools.present_a2ui(${JSON.stringify(presentParams("parallel-2"))}),
    tools.present_a2ui({ title: "Invalid", messages: [] })
  ]); results.forEach(text);`);
  const entries = f.cards();
  assert.equal(entries.length, 2);
  const renderer = f.session.extensionRunner.getEntryRenderer(CARD_ENTRY)!;
  const ids = entries.map((entry) => {
    assert.ok(entry.type === "custom");
    const card = renderer(entry, renderOptions, plainTheme);
    assert.ok(card instanceof InlineSurfaceCard);
    assert.match(plainBlock(card.render(48).join("\n")), /Ada/);
    return card.surface()!.id;
  });
  assert.deepEqual(
    ids.sort((a, b) => a.localeCompare(b)),
    ["parallel-1", "parallel-2"],
  );
  assert.ok(f.session.messages.every(({ role }) => role === "assistant" || role === "system"));
  assert.equal(f.session.agent.hasQueuedMessages(), false);
});

test("direct tool results keep their existing card without creating a second entry", async (t) => {
  const f = await fixture(t);
  const tool = f.session.agent.state.tools.find((candidate) => candidate.name === "present_a2ui");
  assert.ok(tool);
  const params = presentParams("direct-form");
  const result = await tool.execute("direct-call", params);
  await f.session.extensionRunner.emitToolResult({
    type: "tool_result",
    toolName: "present_a2ui",
    toolCallId: "direct-call",
    input: params,
    content: result.content,
    details: result.details,
    isError: false,
  });
  assert.equal(f.cards().length, 0);
  const definition = f.session.extensionRunner.getToolDefinition("present_a2ui");
  assert.ok(definition?.renderResult);
  const card = definition.renderResult(result, { ...renderOptions, isPartial: false }, plainTheme, {} as never);
  assert.ok(card instanceof InlineSurfaceCard);
  assert.match(plainBlock(card.render(48).join("\n")), /Ada/);
});
