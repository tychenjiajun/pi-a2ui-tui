import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { RendererToAgentMessageSchema } from "@a2ui/web_core/v1_0";
import { Session } from "../src/session.js";
import { TUI_CATALOG_ID } from "../src/catalog.js";
import { callRendererFunction } from "../src/snapshot.js";
import { createSurface } from "./helpers.js";
import { A2uiInputError } from "../src/protocol.js";

function fakePi(): { pi: ExtensionAPI; sent: Array<{ content: string; customType: string }> } {
  const sent: Array<{ content: string; customType: string }> = [];
  const pi = {
    appendEntry: () => "1",
    sendMessage: (message: { customType: string; content: string }) => sent.push(message),
  } as unknown as ExtensionAPI;
  return { pi, sent };
}

function assertRendererToAgent(payload: unknown): void {
  const parsed = RendererToAgentMessageSchema.safeParse(payload);
  assert.equal(parsed.success, true, parsed.success ? "" : parsed.error.message);
}

test("rendererFunctionResponse conforms to renderer_to_agent and copies the call id", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "RPC",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [{ id: "root", component: "Text", text: { "@path": "/name" } }],
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  session.update("s1", [
    {
      version: "1.0",
      callRendererFunction: {
        surfaceId: "s1",
        functionCallId: "call-9",
        callFunction: { "@call": "formatString", catalogId: TUI_CATALOG_ID, args: { value: "Hi ${/name}" } },
      },
    },
  ]);
  assert.equal(sent.length, 1);
  const delivered = JSON.parse(sent[0]!.content) as { message: unknown; metadata?: unknown };
  const response = delivered.message as Record<string, any>;
  assertRendererToAgent(response);
  assert.equal(response.rendererFunctionResponse.functionCallId, "call-9");
  assert.ok(response.rendererFunctionResponse.error ?? response.rendererFunctionResponse.value);
  session.dispose();
});

test("a surface-less renderer function answers even when a live surface exists", async () => {
  const response = (await callRendererFunction({
    version: "1.0",
    callRendererFunction: {
      functionCallId: "solo",
      callFunction: { "@call": "formatString", catalogId: TUI_CATALOG_ID, args: { value: "Hello" } },
    },
  })) as Record<string, any>;
  assertRendererToAgent(response);
  assert.equal(response.rendererFunctionResponse.functionCallId, "solo");
});

test("an unknown function catalog answers INVALID_FUNCTION_CALL", async () => {
  const response = (await callRendererFunction({
    version: "1.0",
    callRendererFunction: {
      functionCallId: "bad-catalog",
      callFunction: { "@call": "formatString", catalogId: "urn:nope", args: { value: "x" } },
    },
  })) as Record<string, any>;
  assertRendererToAgent(response);
  assert.equal(response.rendererFunctionResponse.error.code, "INVALID_FUNCTION_CALL");
});

test("a malformed callRendererFunction is rejected with a protocol code", async () => {
  await assert.rejects(
    () =>
      callRendererFunction({
        version: "1.0",
        callRendererFunction: { functionCallId: "no-catalog", callFunction: { "@call": "formatString" } },
      }),
    (error: unknown) =>
      error instanceof A2uiInputError &&
      error.code === "INVALID_FUNCTION_CALL" &&
      error.functionCallId === "no-catalog",
  );
  await assert.rejects(
    () =>
      callRendererFunction({
        version: "1.0",
        callRendererFunction: {
          surfaceId: "s1",
          functionCallId: "with-surface",
          callFunction: { "@call": "formatString", catalogId: TUI_CATALOG_ID, args: { value: "x" } },
        },
      }),
    (error: unknown) => error instanceof A2uiInputError,
  );
});

test("agent actions carry the schema fields the agent needs", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "Action",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [
            { id: "root", component: "VStack", children: ["field", "button"] },
            { id: "field", component: "Input", label: "Name", value: { "@path": "/name" } },
            {
              id: "button",
              component: "Text",
              text: "Submit",
              action: {
                event: {
                  name: "submit",
                  userMessage: { "@call": "formatString", args: { value: "Sent by ${/name}" } },
                  context: { name: { "@path": "/name" }, count: 2, ok: true },
                },
              },
            },
          ],
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  const surface = session["surfaces"].get("s1")!;
  surface.render(60);
  surface.renderer.cycle(1);
  surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 1);
  const message = JSON.parse(sent[0]!.content).message as Record<string, any>;
  assertRendererToAgent(message);
  assert.equal(message.action.name, "submit");
  assert.equal(message.action.surfaceId, "s1");
  assert.equal(message.action.sourceComponentId, "button");
  assert.match(message.action.timestamp, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(message.action.userMessage, "Sent by Ada");
  assert.deepEqual(message.action.context, { name: "Ada", count: 2, ok: true });
  session.dispose();
});

test("a local function action executes on the renderer and reports openUrl", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "Local",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [
            {
              id: "root",
              component: "Text",
              text: "Docs",
              action: { functionCall: { "@call": "openUrl", args: { url: "https://a2ui.org" } } },
            },
          ],
        },
      },
    ],
  });
  const surface = session["surfaces"].get("s1")!;
  surface.render(40);
  surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 0, "local actions are not agent messages");
  session.dispose();
});

test("sendDataModel surfaces attach the renderer data model to every outbound message", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "Sync",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          sendDataModel: true,
          components: [{ id: "root", component: "Text", text: "Go", action: { event: { name: "go" } } }],
          dataModel: { typed: "local" },
        },
      },
    ],
  });
  const surface = session["surfaces"].get("s1")!;
  surface.render(40);
  surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const delivered = JSON.parse(sent[0]!.content) as { metadata?: Record<string, any> };
  assert.deepEqual(delivered.metadata, {
    a2uiRendererDataModel: { version: "1.0", surfaces: { s1: { typed: "local" } } },
  });
  session.dispose();
});

test("a surface without sendDataModel sends no data model metadata", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "No sync",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [{ id: "root", component: "Text", text: "Go", action: { event: { name: "go" } } }],
          dataModel: { typed: "local" },
        },
      },
    ],
  });
  const surface = session["surfaces"].get("s1")!;
  surface.render(40);
  surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const delivered = JSON.parse(sent[0]!.content) as { metadata?: unknown };
  assert.equal(delivered.metadata, undefined);
  session.dispose();
});

test("outbound action messages never carry non-conforming payloads", async () => {
  const fixture = createSurface(
    [
      {
        id: "root",
        component: "Text",
        text: "Go",
        action: { event: { name: "go", context: { at: { "@path": "/at" } } } },
      },
    ],
    { at: "now" },
  );
  fixture.render(40);
  fixture.surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fixture.outbound.length, 1);
  assertRendererToAgent(fixture.outbound[0]!.message);
  fixture.dispose();
});

test("a function the catalog does not implement is routed to the agent with callAgentFunction", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "Agent function",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [{ id: "root", component: "Text", text: { "@call": "lookup", args: { id: "x" } } }],
        },
      },
    ],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 1);
  const message = JSON.parse(sent[0]!.content).message as Record<string, any>;
  assertRendererToAgent(message);
  const call = message.callAgentFunction;
  assert.equal(call.surfaceId, "s1");
  assert.equal(call.callFunction["@call"], "lookup");
  assert.equal(call.callFunction.catalogId, TUI_CATALOG_ID);
  assert.deepEqual(call.callFunction.args, { id: "x" });

  session.update("s1", [
    { version: "1.0", agentFunctionResponse: { functionCallId: call.functionCallId, value: "found" } },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(session["surfaces"].get("s1")!.render(60).join("\n"), /found/);
  session.dispose();
});

test("an agent function error settles the binding and reports EXPRESSION_ERROR", async () => {
  const { pi, sent } = fakePi();
  const session = new Session(pi);
  session.present({
    title: "Agent function error",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: TUI_CATALOG_ID,
          components: [{ id: "root", component: "Text", text: { "@call": "lookup", args: {} } }],
        },
      },
    ],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const call = (JSON.parse(sent[0]!.content).message as Record<string, any>).callAgentFunction;
  session.update("s1", [
    {
      version: "1.0",
      agentFunctionResponse: {
        functionCallId: call.functionCallId,
        error: { code: "UNKNOWN_FUNCTION", message: "nope" },
      },
    },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const surface = session["surfaces"].get("s1")!;
  assert.equal(surface.render(60).join("").trim(), "");
  const reported = surface.errors.find((error) => error.code === "EXPRESSION_ERROR");
  assert.ok(reported);
  assert.equal(reported.functionCallId, call.functionCallId);
  // The failure also reaches the agent as a renderer_to_agent `error` envelope.
  assert.equal(sent.length, 2);
  const envelope = JSON.parse(sent[1]!.content).message as Record<string, any>;
  assertRendererToAgent(envelope);
  assert.equal(envelope.error.code, "EXPRESSION_ERROR");
  assert.equal(envelope.error.functionCallId, call.functionCallId);
  session.dispose();
});
