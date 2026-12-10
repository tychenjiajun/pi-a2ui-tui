import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Check } from "typebox/value";
import {
  registerA2uiTools,
  guardA2uiToolConflicts,
  A2UI_TOOL_NAMES,
  type A2uiBackend,
  type A2uiToolDetails,
  type A2uiCallContext,
  type A2uiExpressAdapter,
  type A2uiToolPresentations,
} from "pi-a2ui-tui/tools";
import { A2uiInputError, createExpressAdapter } from "pi-a2ui-tui/core";
import { LabelBackend } from "../examples/headless-backend.js";

function fixture(backend: A2uiBackend, presentation?: A2uiToolPresentations, express?: A2uiExpressAdapter) {
  const tools = new Map<string, ToolDefinition>();
  // Deliberately no UI, shortcuts, session manager, event hooks or terminal host.
  const pi = { registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool) } as unknown as ExtensionAPI;
  registerA2uiTools(pi, backend, presentation, express);
  return {
    tools,
    async run(name: string, params: unknown, signal?: AbortSignal, id = "call-1") {
      const tool = tools.get(name)!;
      assert.ok(tool);
      const result = await tool.execute(id, params, signal, undefined, {} as never);
      const content = result.content[0];
      assert.equal(content?.type, "text");
      assert.ok(content?.type === "text");
      return { body: JSON.parse(content.text), details: result.details as A2uiToolDetails };
    },
  };
}

const create = (surfaceId: string, text = "Hello") => ({
  title: "A surface",
  messages: [
    {
      version: "1.0",
      createSurface: {
        surfaceId,
        components: [{ id: "root", component: "Label", text: { "@path": "/text" } }],
        dataModel: { text },
      },
    },
  ],
});

test("all four tools execute through a non-terminal runtime backend with no terminal widget definitions", async (t) => {
  const backend = new LabelBackend();
  t.after(() => backend.dispose());
  const f = fixture(backend);
  assert.deepEqual([...f.tools.keys()], [...A2UI_TOOL_NAMES]);
  for (const tool of f.tools.values()) {
    assert.equal(tool.renderCall, undefined);
    assert.equal(tool.renderResult, undefined);
    assert.doesNotMatch(
      [tool.description, ...(tool.promptGuidelines ?? [])].join("\n"),
      /\bterminal\b|\bTUI\b|\bcard\b|Ctrl\+|Alt\+|Option\+/i,
    );
  }
  const listed = await f.run("list_a2ui_catalogs", { includeSchemas: true });
  assert.equal(listed.body.defaultCatalogId, "urn:example:a2ui:labels:v1");
  assert.equal(listed.body.catalogs.length, 1);
  assert.ok(listed.body.catalogs[0].components.Label);
  assert.equal(listed.body.renderer, "headless-label");
  const presented = await f.run("present_a2ui", create("s", "Before"));
  assert.equal(presented.body.status, "displayed");
  assert.equal(presented.body.text, "Before");
  assert.equal(presented.body.renderer, "headless-label");
  assert.equal(presented.body.interactive, false);
  assert.equal("cardId" in presented.details, false);
  const updated = await f.run("update_a2ui", {
    surfaceId: "s",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "s", path: "/text", value: "After" } }],
  });
  assert.equal(updated.body.text, "After");
  const called = await f.run("call_a2ui_renderer", {
    message: {
      version: "1.0",
      callRendererFunction: {
        functionCallId: "echo-1",
        callFunction: { "@call": "echo", catalogId: listed.body.defaultCatalogId, args: { value: "Echoed" } },
      },
    },
  });
  assert.equal(called.body.rendererFunctionResponse.value, "Echoed");
  const deleted = await f.run("update_a2ui", {
    surfaceId: "s",
    messages: [{ version: "1.0", deleteSurface: { surfaceId: "s" } }],
  });
  assert.equal(deleted.body.deleted, true);
  const missing = await f.run("update_a2ui", {
    surfaceId: "s",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "s", value: {} } }],
  });
  assert.equal(missing.body.status, "error");
  assert.equal(missing.body.code, "INTEGRITY_ERROR");
});

test("headless hosts opt into Express while JSON-only hosts retain their original schemas", async (t) => {
  const backend = new LabelBackend();
  t.after(() => backend.dispose());
  const json = fixture(backend);
  assert.deepEqual((await json.run("list_a2ui_catalogs", {})).body.inputFormats, ["json"]);
  assert.equal(
    Check(json.tools.get("present_a2ui")!.parameters, {
      title: "Unsupported",
      surfaceId: "unsupported",
      express: 'root=Label("Hello")',
    }),
    false,
  );
  assert.equal(
    (await json.run("present_a2ui", { title: "Unsupported", surfaceId: "unsupported", express: 'root=Label("Hello")' }))
      .body.code,
    "UNSUPPORTED_A2UI",
  );
  const enabled = fixture(backend, undefined, createExpressAdapter({ registry: backend.registry }));
  const discovery = await enabled.run("list_a2ui_catalogs", { includeExpress: true });
  assert.match(discovery.body.expressInstructions, /• Label\(text\)/);
  const presented = await enabled.run("present_a2ui", {
    title: "Headless",
    surfaceId: "headless",
    express: '$/text="Compiled"\nroot=Label($/text)',
  });
  assert.equal(presented.body.renderer, "headless-label");
  assert.equal(presented.body.text, "Compiled");
  const updated = await enabled.run("update_a2ui", { surfaceId: "headless", express: '$/text="Changed"' });
  assert.equal(updated.body.text, "Changed");
});

test("cancellation after an asynchronous adapter completes does not mutate the backend", async (t) => {
  const backend = new LabelBackend();
  t.after(() => backend.dispose());
  const real = createExpressAdapter({ registry: backend.registry });
  let started!: () => void;
  let resume!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const adapter: A2uiExpressAdapter = {
    instructions: (context) => real.instructions(context),
    async compile(request, context) {
      const compiled = await real.compile(request, context);
      started();
      await wait;
      return compiled;
    },
  };
  const controller = new AbortController();
  const request = { title: "Cancellation", surfaceId: "cancelled", express: 'root=Label("Hello")' };
  const pending = fixture(backend, undefined, adapter).run("present_a2ui", request, controller.signal);
  await ready;
  controller.abort();
  resume();
  assert.equal((await pending).body.status, "error");
  const retried = await fixture(backend, undefined, real).run("present_a2ui", request);
  assert.equal(retried.body.status, "displayed", "cancelled compilation must not reserve a surface");
});

test("conflict detection distinguishes an Express owner from a JSON-only registration", (t) => {
  const backend = new LabelBackend();
  t.after(() => backend.dispose());
  const registered = new Map<string, ToolDefinition>();
  const notices: string[] = [];
  let active = ["read", ...A2UI_TOOL_NAMES];
  const api = () =>
    ({
      registerTool: (tool: ToolDefinition) => registered.set(tool.name, tool),
      getAllTools: () => [...registered.values()],
      getActiveTools: () => active,
      setActiveTools: (names: string[]) => {
        active = names;
      },
    }) as unknown as ExtensionAPI;
  const first = api();
  registerA2uiTools(first, backend, {}, createExpressAdapter({ registry: backend.registry }));
  registerA2uiTools(api(), backend);
  guardA2uiToolConflicts(first, { ui: { notify: (message: string) => notices.push(message) } } as never);
  assert.equal(notices.length, 1);
  assert.deepEqual(active, ["read"]);
});

test("async backends receive tool IDs and cancellation signals, with host metadata kept out of content", async () => {
  const calls: Array<{ operation: string; request: unknown; context: A2uiCallContext }> = [];
  const backend: A2uiBackend = {
    async present(request, context) {
      await Promise.resolve();
      calls.push({ operation: "present", request, context });
      return {
        surfaceId: "remote-s",
        title: request.title,
        renderer: "custom-native",
        interactive: true,
        warnings: ["A diagnostic"],
        errors: [{ code: "EXPRESSION_ERROR", message: "A binding failed", surfaceId: "remote-s" }],
        hostDetails: { viewId: "remote-view", status: "wrong", surfaceId: "wrong", title: "wrong" },
      };
    },
    async update(request, context) {
      await Promise.resolve();
      calls.push({ operation: "update", request, context });
      return { deleted: false, renderer: "custom-native", interactive: true, text: "" };
    },
    async listCatalogs(request, context) {
      await Promise.resolve();
      calls.push({ operation: "list", request, context });
      return {
        catalogs: [{ catalogId: "urn:remote:v1", components: { NativePicker: {} } }],
        defaultCatalogId: "urn:remote:v1",
        renderer: "custom-native",
        interactive: true,
      };
    },
    async callRenderer(request, context) {
      await Promise.resolve();
      calls.push({ operation: "call", request, context });
      return { version: "1.0", rendererFunctionResponse: { functionCallId: "f", value: "native" } };
    },
  };
  const f = fixture(backend);
  const signal = new AbortController().signal;
  const present = await f.run("present_a2ui", create("ignored"), signal, "present-id");
  assert.equal(present.body.interactive, true);
  assert.equal(present.body.renderer, "custom-native");
  assert.deepEqual(present.body.warnings, ["A diagnostic"]);
  assert.equal(present.body.errors[0].code, "EXPRESSION_ERROR");
  assert.equal("viewId" in present.body, false);
  assert.equal(present.details.viewId, "remote-view");
  assert.equal(present.details.surfaceId, "remote-s");
  assert.equal(present.details.status, "displayed");
  assert.equal(present.details.title, "A surface");
  const update = await f.run("update_a2ui", { surfaceId: "remote-s", messages: [] }, signal, "update-id");
  assert.equal(update.body.text, "", "empty backend output must not disappear");
  await f.run("list_a2ui_catalogs", {}, signal, "list-id");
  await f.run("call_a2ui_renderer", { message: { arbitrary: "delegated" } }, signal, "renderer-id");
  assert.deepEqual(
    calls.map((call) => call.context.toolCallId),
    ["present-id", "update-id", "list-id", "renderer-id"],
  );
  assert.ok(calls.every((call) => call.context.signal === signal));
  assert.deepEqual(calls[2]?.request, { includeSchemas: false });
  assert.deepEqual(calls[3]?.request, { message: { arbitrary: "delegated" } });
});

test("all backend rejections use the same protocol-aware error boundary", async () => {
  const error = new A2uiInputError("VALIDATION_FAILED", "Bad request", {
    surfaceId: "s",
    path: "/text",
    functionCallId: "f",
  });
  const reject = async (): Promise<never> => {
    throw error;
  };
  const f = fixture({ present: reject, update: reject, listCatalogs: reject, callRenderer: reject });
  for (const name of A2UI_TOOL_NAMES) {
    const result = await f.run(name, { surfaceId: "s", messages: [], message: {} });
    assert.deepEqual(result.body, {
      status: "error",
      message: "Bad request",
      code: "VALIDATION_FAILED",
      path: "/text",
      surfaceId: "s",
      functionCallId: "f",
    });
    assert.deepEqual(result.details, result.body);
  }
});

test("already-aborted calls never reach a backend and in-flight abort reaches async backends", async () => {
  let calls = 0;
  const unexpected = async (): Promise<never> => {
    calls++;
    throw new Error("Should not run");
  };
  const f = fixture({ present: unexpected, update: unexpected, listCatalogs: unexpected, callRenderer: unexpected });
  const aborted = new AbortController();
  aborted.abort();
  for (const name of A2UI_TOOL_NAMES) {
    assert.equal((await f.run(name, {}, aborted.signal)).body.status, "error");
  }
  assert.equal(calls, 0);
  const active = new AbortController();
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  const backend: A2uiBackend = {
    present: (_request, context) =>
      new Promise((_resolve, reject) => {
        context.signal!.addEventListener("abort", () => reject(new Error("Transport cancelled")), { once: true });
        notifyStarted();
      }),
    update: unexpected,
    listCatalogs: unexpected,
    callRenderer: unexpected,
  };
  const pending = fixture(backend).run("present_a2ui", create("s"), active.signal);
  await started;
  active.abort();
  assert.equal((await pending).body.message, "Transport cancelled");
});

test("tool schemas preserve message-object validation independently of the backend", () => {
  const f = fixture(new LabelBackend());
  for (const name of ["present_a2ui", "update_a2ui"]) {
    const schema = f.tools.get(name)!.parameters;
    const base = name === "present_a2ui" ? { title: "Question" } : { surfaceId: "s" };
    const message = { version: "1.0", updateDataModel: { surfaceId: "s", value: {} } };
    assert.equal(Check(schema, { ...base, messages: [message] }), true);
    assert.equal(Check(schema, { ...base, messages: [JSON.stringify(message)] }), false);
  }
});

test("transcript presentation is optional and cannot replace backend execution", async () => {
  const backend = new LabelBackend();
  try {
    const widerDefinition = {
      renderResult: () => ({ render: () => ["Host presentation"], invalidate() {} }),
      name: "not-present-a2ui",
      parameters: { type: "string" },
      execute: () => {
        throw new Error("Presentation must not replace execution");
      },
    };
    const presentation: A2uiToolPresentations = { present_a2ui: widerDefinition };
    const f = fixture(backend, presentation);
    assert.equal(f.tools.get("present_a2ui")?.renderResult, presentation.present_a2ui?.renderResult);
    assert.equal(Check(f.tools.get("present_a2ui")!.parameters, create("s")), true);
    assert.equal((await f.run("present_a2ui", create("s"))).body.text, "Hello");
  } finally {
    backend.dispose();
  }
});

test("the shared tool entry can load and register with Pi/TUI runtime imports forbidden", () => {
  const script = `
    import { register } from 'node:module';
    register('data:text/javascript,' + encodeURIComponent(\`export function resolve(s,c,n) {
      if (/^@(earendil-works|mariozechner)\\\\/pi-(tui|coding-agent)(\\\\/|$)/.test(s)) throw new Error('Forbidden UI runtime: '+s);
      return n(s,c);
    }\`), import.meta.url);
    await import('@earendil-works/pi-tui').then(
      () => { throw new Error('Import guard was not active'); },
      error => { if (!error.message.includes('Forbidden UI runtime')) throw error; },
    );
    const { registerA2uiTools } = await import('pi-a2ui-tui/tools');
    const names=[];
    registerA2uiTools({registerTool(t){names.push(t.name)}}, {});
    console.log(JSON.stringify(names));
  `;
  const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), [...A2UI_TOOL_NAMES]);
  for (const file of ["backend.ts", "tools.ts"])
    assert.doesNotMatch(
      readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"),
      /from ["']\.\/(?:session|catalog|renderer|tui[^"']*)\.js["']/,
    );
});
