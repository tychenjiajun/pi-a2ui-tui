import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { Check } from "typebox/value";
import a2uiTui from "../index.js";

interface RegisteredTool {
  name: string;
  label: string;
  description: string;
  promptGuidelines?: string[];
  parameters: TSchema;
  execute(
    toolCallId: string,
    params: Record<string, unknown>,
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    details?: Record<string, unknown>;
  }>;
  renderCall?(args: Record<string, unknown>, theme: never): unknown;
  renderResult?(result: { details?: Record<string, unknown> }, options: unknown, theme: never): unknown;
}

type Handler = (event: unknown, ctx: unknown) => unknown;

interface RegisteredCommand {
  description?: string;
  handler(args: string, ctx: { ui: { notify(message: string, level?: string): void } }): Promise<void>;
}

function load(options: { conflicts?: boolean } = {}): {
  tools: Map<string, RegisteredTool>;
  shortcuts: string[];
  commands: Map<string, RegisteredCommand>;
  entries: unknown[];
  handlers: Map<string, Handler>;
  activeTools: string[][];
  notices: string[];
} {
  const tools = new Map<string, RegisteredTool>();
  const shortcuts: string[] = [];
  const commands = new Map<string, RegisteredCommand>();
  const entries: unknown[] = [];
  const handlers = new Map<string, Handler>();
  const activeTools: string[][] = [];
  const notices: string[] = [];
  const pi = {
    registerTool: (definition: RegisteredTool) => tools.set(definition.name, definition),
    registerShortcut: (shortcut: string) => shortcuts.push(shortcut),
    registerCommand: (name: string, definition: RegisteredCommand) => commands.set(name, definition),
    registerEntryRenderer: () => {},
    registerMessageRenderer: () => {},
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    appendEntry: (customType: string, data: unknown) => entries.push({ customType, data }),
    sendMessage: () => {},
    getAllTools: () =>
      options.conflicts
        ? ["present_a2ui", "read"].map((name) => ({
            name,
            sourceInfo: { path: name === "read" ? "builtin:read" : "/somewhere/pi-web-components/index.ts" },
          }))
        : [],
    getActiveTools: () => ["read", "present_a2ui", "update_a2ui"],
    setActiveTools: (names: string[]) => activeTools.push(names),
  } as unknown as ExtensionAPI;
  a2uiTui(pi);
  return {
    tools,
    shortcuts,
    commands,
    entries,
    handlers,
    activeTools,
    get notices() {
      return notices;
    },
    // expose notify capture through the fake context helper
    ...(options.conflicts ? {} : {}),
  };
}

function sessionStartContext(notices: string[]): unknown {
  return {
    mode: "print",
    ui: { notify: (message: string) => notices.push(message), setWidget: () => {} },
    sessionManager: { getBranch: () => [] },
  };
}

const theme = { fg: (_token: string, text: string) => text, bold: (text: string) => text };

test("the extension registers the four A2UI tools and the focus shortcut", () => {
  const { tools, shortcuts } = load();
  assert.deepEqual([...tools.keys()].sort(), [
    "call_a2ui_renderer",
    "list_a2ui_catalogs",
    "present_a2ui",
    "update_a2ui",
  ]);
  assert.deepEqual(shortcuts, ["ctrl+alt+a"]);
  for (const tool of tools.values()) {
    assert.ok(tool.description.length > 10);
    assert.ok(tool.parameters);
  }
});

test("essential composition rules are in tool guidance without loading the optional skill", () => {
  const { tools } = load();
  const guidance = tools.get("present_a2ui")!.promptGuidelines?.join("\n") ?? "";
  assert.match(guidance, /list_a2ui_catalogs/);
  assert.match(guidance, /explicit submit action/);
  assert.match(guidance, /update_a2ui/);
  assert.match(guidance, /deleteSurface/);
  assert.match(guidance, /User folding does not delete/);
  assert.match(guidance, /ask_user-style/);
  assert.match(guidance, /wait for a real submitted action/);
  assert.match(guidance, /defaults are not consent/);
  assert.match(guidance, /Prefer codemode/);
  assert.match(guidance, /array of objects/);
});

test("A2UI tool schemas require real message objects rather than stringified JSON", () => {
  const { tools } = load();
  for (const name of ["present_a2ui", "update_a2ui"]) {
    const schema = tools.get(name)!.parameters;
    const base = name === "present_a2ui" ? { title: "Question" } : { surfaceId: "s1" };
    const message =
      name === "present_a2ui"
        ? { version: "1.0", createSurface: { surfaceId: "s1" } }
        : { version: "1.0", updateDataModel: { surfaceId: "s1", value: { answer: "yes" } } };
    assert.equal(Check(schema, { ...base, messages: [message] }), true);
    for (const item of [JSON.stringify(message), null, 42, [message]]) {
      assert.equal(Check(schema, { ...base, messages: [item] }), false, `${name} rejects a non-object message`);
    }
    assert.equal(Check(schema, { ...base, messages: JSON.stringify([message]) }), false);
  }
});

test("present_a2ui accepts a surface and update_a2ui mutates it", async () => {
  const { tools } = load();
  const present = tools.get("present_a2ui")!;
  const result = await present.execute("call-1", {
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "order",
          components: [{ id: "root", component: "Text", text: "Hello" }],
        },
      },
    ],
  });
  const body = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
  assert.equal(body.status, "displayed");
  assert.equal(body.surfaceId, "order");
  assert.match(String(body.text), /Hello/);
  assert.equal(result.details?.cardId, body.surfaceId ? result.details?.cardId : undefined);

  const update = tools.get("update_a2ui")!;
  const updated = await update.execute("call-2", {
    surfaceId: "order",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "order", value: { name: "Ada" } } }],
  });
  assert.equal(JSON.parse(updated.content[0]!.text).status, "applied");

  const deleted = await update.execute("call-3", {
    surfaceId: "order",
    messages: [{ version: "1.0", deleteSurface: { surfaceId: "order" } }],
  });
  assert.equal(JSON.parse(deleted.content[0]!.text).deleted, true);
});

test("each turn exposes all live surfaces to the agent, including surfaces without data sync", async () => {
  const { tools, handlers } = load();
  const context = () => {
    const output = handlers.get("before_agent_start")!({}, {}) as { message: { content: string; display: boolean } };
    assert.equal(output.message.display, false);
    return JSON.parse(output.message.content) as {
      liveSurfaces: Array<{ surfaceId: string; title: string }>;
      a2uiRendererDataModel?: unknown;
    };
  };
  try {
    assert.deepEqual(context().liveSurfaces, []);
    for (let index = 0; index < 6; index++) {
      await tools.get("present_a2ui")!.execute(`call-${index}`, {
        title: `Surface ${index}`,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId: `s${index}`, components: [{ id: "root", component: "Text", text: "Hello" }] },
          },
        ],
      });
    }
    assert.deepEqual(
      context().liveSurfaces,
      Array.from({ length: 6 }, (_, index) => ({ surfaceId: `s${index}`, title: `Surface ${index}` })),
    );
    assert.equal(context().a2uiRendererDataModel, undefined);

    await tools.get("update_a2ui")!.execute("delete", {
      surfaceId: "s0",
      messages: [{ version: "1.0", deleteSurface: { surfaceId: "s0" } }],
    });
    assert.deepEqual(
      context().liveSurfaces.map(({ surfaceId }) => surfaceId),
      ["s1", "s2", "s3", "s4", "s5"],
    );
  } finally {
    handlers.get("session_shutdown")!({}, {});
  }
  assert.deepEqual(context().liveSurfaces, []);
});

test("present_a2ui reports invalid messages as a tool error", async () => {
  const { tools } = load();
  const present = tools.get("present_a2ui")!;
  const result = await present.execute("call-1", {
    title: "Bad",
    messages: [{ version: "1.0", createSurface: { surfaceId: "bad", catalogId: "https://example.com/catalog.json" } }],
  });
  const body = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
  assert.equal(body.status, "error");
  assert.equal(body.code, "UNSUPPORTED_CATALOG");
});

test("tool renderers return components for the terminal", async () => {
  const { tools } = load();
  const present = tools.get("present_a2ui")!;
  const result = await present.execute("call-1", {
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: { surfaceId: "order", components: [{ id: "root", component: "Text", text: "Hello" }] },
      },
    ],
  });
  const component = present.renderResult!(result as never, {}, theme as never) as {
    render(width: number): string[];
  };
  const lines = component.render(40);
  assert.match(lines[0]!, /Order/);
  assert.ok(present.renderCall!({ title: "Order" }, theme as never));
});

test("a conflicting A2UI extension disables these tools instead of overriding", async () => {
  const loaded = load({ conflicts: true });
  const notices: string[] = [];
  await loaded.handlers.get("session_start")!({}, sessionStartContext(notices));
  assert.equal(
    notices.some((notice) => /already registered by another extension/.test(notice)),
    true,
  );
  assert.deepEqual(loaded.activeTools.at(-1), ["read"]);
});

test("list_a2ui_catalogs returns the terminal catalog", async () => {
  const { tools } = load();
  const list = tools.get("list_a2ui_catalogs")!;
  const result = await list.execute("call-1", {});
  const body = JSON.parse(result.content[0]!.text) as {
    catalogs: Array<{ catalogId: string; components: Record<string, unknown> }>;
    instructions: string;
  };
  assert.equal(body.catalogs[0]!.catalogId, "urn:pi:a2ui:tui:v1");
  assert.ok(body.catalogs[0]!.components.Text);
  assert.match(body.instructions, /VStack/);
  assert.match(body.instructions, /deleteSurface/);
  assert.match(body.instructions, /liveSurfaces/);
  assert.match(body.instructions, /Folding.*does not delete/);
});

test("call_a2ui_renderer evaluates catalog functions headlessly", async () => {
  const { tools } = load();
  const call = tools.get("call_a2ui_renderer")!;
  const result = await call.execute("call-1", {
    message: {
      version: "1.0",
      callRendererFunction: {
        functionCallId: "f1",
        callFunction: {
          "@call": "formatString",
          catalogId: "urn:pi:a2ui:tui:v1",
          args: { value: "Hello" },
        },
      },
    },
  });
  const body = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
  assert.equal(body.version, "1.0");
  assert.ok(body.rendererFunctionResponse);
});

test("a single slash command toggles the interaction hints around a surface", async () => {
  const { tools, commands } = load();
  const command = commands.get("a2ui-guidance");
  assert.deepEqual([...commands.keys()], ["a2ui-guidance"], "this is the extension's only slash command");
  assert.ok(command?.description);

  const presented = await tools.get("present_a2ui")!.execute("call-1", {
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: { surfaceId: "order", components: [{ id: "root", component: "Text", text: "Hello" }] },
      },
    ],
  });
  const card = tools.get("present_a2ui")!.renderResult!(presented, {}, theme as never) as {
    render(width: number): string[];
  };
  assert.match(card.render(60).join("\n"), /Ctrl\+Q fold/, "hints are shown by default");

  const notices: string[] = [];
  const ctx = { ui: { notify: (message: string) => notices.push(message) } };
  await command!.handler("", ctx);
  assert.match(notices.at(-1)!, /hidden/);
  const hidden = card.render(60).join("\n");
  assert.doesNotMatch(hidden, /Ctrl\+Q fold/);
  assert.doesNotMatch(hidden, /Esc chat/);
  assert.match(hidden, /Hello/, "the surface body is unaffected");

  await command!.handler("on", ctx);
  assert.match(card.render(60).join("\n"), /Ctrl\+Q fold/);
  await command!.handler("bogus", ctx);
  assert.match(notices.at(-1)!, /Usage: \/a2ui-guidance \[on\|off\]/);
});

test("tool errors carry the protocol code and JSON pointer", async () => {
  const { tools } = load();
  const present = tools.get("present_a2ui")!;
  await present.execute("call-1", {
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: { surfaceId: "order", components: [{ id: "root", component: "Text", text: "Hello" }] },
      },
    ],
  });
  const update = tools.get("update_a2ui")!;
  const result = await update.execute("call-2", {
    surfaceId: "order",
    messages: [
      {
        version: "1.0",
        updateComponents: { surfaceId: "order", components: [{ id: "root", component: "Text", text: 42 }] },
      },
    ],
  });
  const body = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
  assert.equal(body.status, "error");
  assert.equal(body.code, "VALIDATION_FAILED");
  assert.equal(body.path, "/components/0/text");
  assert.equal(result.details?.code, "VALIDATION_FAILED");
});

test("a successful tool result reports renderer evaluation failures", async () => {
  const { tools } = load();
  const present = tools.get("present_a2ui")!;
  const result = await present.execute("call-1", {
    title: "Errors",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "errors",
          components: [{ id: "root", component: "Text", text: { "@call": "@index" } }],
        },
      },
    ],
  });
  const body = JSON.parse(result.content[0]!.text) as { errors?: Array<{ code: string; surfaceId: string }> };
  assert.equal(body.errors?.[0]?.code, "EXPRESSION_ERROR");
  assert.equal(body.errors?.[0]?.surfaceId, "errors");
  assert.ok(Array.isArray(result.details?.errors));
});
