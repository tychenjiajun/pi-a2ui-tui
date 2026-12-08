import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { RendererCapabilitiesSchema } from "@a2ui/web_core/v1_0";
import { Session } from "../src/session.js";
import { TUI_CATALOG_ID } from "../src/catalog.js";
import { rendererCapabilities } from "../src/snapshot.js";
import a2uiTui from "../index.js";

function fakePi(): ExtensionAPI {
  return { appendEntry: () => "1", sendMessage: () => {} } as unknown as ExtensionAPI;
}

test("renderer capabilities come from the SDK and validate against renderer_capabilities.json", () => {
  const capabilities = rendererCapabilities();
  const parsed = RendererCapabilitiesSchema.safeParse(capabilities);
  assert.equal(parsed.success, true, parsed.success ? "" : parsed.error.message);
  assert.deepEqual(Object.keys(capabilities), ["1.0"]);
  const v10 = (capabilities as Record<string, any>)["1.0"];
  assert.deepEqual(v10.supportedCatalogIds, [TUI_CATALOG_ID]);
  assert.equal(v10.inlineCatalogs, undefined);
});

test("the renderer data model envelope matches renderer_data_model.json", () => {
  const session = new Session(fakePi());
  session.present({
    title: "Sync",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          sendDataModel: true,
          components: [{ id: "root", component: "Text", text: { "@path": "/name" } }],
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  const turn = session.snapshotForTurn();
  session.dispose();
  assert.deepEqual({ ...turn.model }, { s1: { name: "Ada" } });
});

test("before_agent_start sends the SDK capabilities and the synced data model as transport metadata", async () => {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>) => Promise<unknown> }>();
  const pi = {
    appendEntry: () => "1",
    sendMessage: () => {},
    registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never),
    registerShortcut: () => {},
    registerCommand: () => {},
    registerEntryRenderer: () => {},
    registerMessageRenderer: () => {},
    on: (event: string, callback: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, callback),
    getAllTools: () => [],
    getActiveTools: () => [],
    setActiveTools: () => {},
  } as unknown as ExtensionAPI;
  a2uiTui(pi);
  const handler = handlers.get("before_agent_start");
  assert.ok(handler);

  await tools.get("present_a2ui")!.execute("call-1", {
    title: "Sync",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          sendDataModel: true,
          components: [{ id: "root", component: "Text", text: "hi" }],
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  const output = handler!({}, {}) as { message?: { content?: string } };
  assert.ok(output.message);
  const metadata = JSON.parse(output.message!.content ?? "{}") as Record<string, any>;
  const parsed = RendererCapabilitiesSchema.safeParse({ "1.0": metadata.a2uiRendererCapabilities?.["1.0"] });
  assert.equal(parsed.success, true);
  assert.deepEqual(metadata.a2uiRendererDataModel, { version: "1.0", surfaces: { s1: { name: "Ada" } } });
});
