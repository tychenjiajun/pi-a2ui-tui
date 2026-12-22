import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";
import type { Component } from "@earendil-works/pi-tui";
import { plainBlock } from "../src/protocol.js";
import { plainTheme } from "./helpers.js";

interface Entry {
  type: string;
  customType?: string;
  data?: unknown;
}

function fakePi(entries: Entry[], sent: unknown[] = []): ExtensionAPI {
  return {
    appendEntry: (customType: string, data: unknown) => {
      entries.push({ type: "custom", customType, data });
      return String(entries.length);
    },
    sendMessage: (message: unknown) => sent.push(message),
  } as unknown as ExtensionAPI;
}

function fakeContext(entries: Entry[], notices: string[] = []): ExtensionContext {
  return {
    mode: "print",
    ui: {
      notify: (message: string) => notices.push(message),
      setWidget: () => {},
    },
    sessionManager: { getBranch: () => entries },
  } as unknown as ExtensionContext;
}

const components = [
  { id: "root", component: "VStack", children: ["title", "field"] },
  { id: "title", component: "Text", text: "Order" },
  { id: "field", component: "Input", label: "Name", value: { "@path": "/name" } },
];

function presentMessages(dataModel: Record<string, unknown> = { name: "Ada" }) {
  return [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "s1",
        catalogId: "urn:pi:a2ui:tui:v1",
        components,
        dataModel,
      },
    },
  ];
}

test("present draws the surface as text outside the TUI and persists it", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  const result = session.present({ title: "Order", messages: presentMessages() });
  assert.equal(result.surfaceId, "s1");
  assert.match(result.text ?? "", /Order/);
  assert.match(result.text ?? "", /Ada/);
  assert.equal(entries.filter((entry) => entry.customType === "a2ui-surface").length, 1);
  session.dispose();
});

test("restore rebuilds a surface from the persisted snapshot", () => {
  const entries: Entry[] = [];
  const ctx = fakeContext(entries);
  const first = new Session(fakePi(entries));
  first.present({ title: "Order", messages: presentMessages() });
  first.dispose();

  const second = new Session(fakePi(entries));
  second.restore(ctx);
  assert.deepEqual(second.surfaceIds(), ["s1"]);
  const state = second.snapshotForTurn();
  assert.equal(state.snapshots.length, 1);
  second.dispose();
});

test("a deleted surface stays deleted after restore", () => {
  const entries: Entry[] = [];
  const pi = fakePi(entries);
  const session = new Session(pi);
  session.present({ title: "Order", messages: presentMessages() });
  session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.deepEqual(session.surfaceIds(), []);
  assert.ok(entries.some((entry) => entry.customType === "a2ui-surface-deleted"));
  session.dispose();

  const restored = new Session(fakePi(entries));
  restored.restore(fakeContext(entries));
  assert.deepEqual(restored.surfaceIds(), []);
  restored.dispose();
});

test("updates change the rendered surface and data model", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  session.present({ title: "Order", messages: presentMessages() });
  const result = session.update("s1", [
    { version: "1.0", updateDataModel: { surfaceId: "s1", value: { name: "Grace" } } },
  ]);
  assert.match(result.text ?? "", /Grace/);
  session.dispose();
});

test("creating more than four surfaces keeps every surface live until the agent deletes it", () => {
  const entries: Entry[] = [];
  const notices: string[] = [];
  const session = new Session(fakePi(entries));
  const ctx = fakeContext(entries, notices);
  session.bind(ctx);
  for (let index = 0; index < 5; index++) {
    session.present({
      title: `Surface ${index}`,
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: `s${index}`,
            components: [{ id: "root", component: "Text", text: String(index) }],
          },
        },
      ],
    });
  }
  assert.deepEqual(session.surfaceIds(), ["s0", "s1", "s2", "s3", "s4"]);
  assert.deepEqual(notices, []);
  assert.equal(session.snapshotForTurn().snapshots.length, 5);
  const updated = session.update("s0", [
    {
      version: "1.0",
      updateComponents: { surfaceId: "s0", components: [{ id: "root", component: "Text", text: "Still live" }] },
    },
  ]);
  assert.match(updated.text ?? "", /Still live/);

  const surface = session["surfaces"].get("s0")!;
  session.update("s0", [{ version: "1.0", deleteSurface: { surfaceId: "s0" } }]);
  assert.equal(surface.dead, true);
  assert.deepEqual(session.surfaceIds(), ["s1", "s2", "s3", "s4"]);
  session.dispose();
});

test("session cleanup and restore preserve all business-live surfaces without a count limit", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  for (let index = 0; index < 7; index++) {
    session.present({
      title: `Surface ${index}`,
      messages: [
        { version: "1.0", createSurface: { surfaceId: `s${index}`, components, dataModel: { name: `Name ${index}` } } },
      ],
    });
  }
  session.update("s2", [{ version: "1.0", deleteSurface: { surfaceId: "s2" } }]);
  session["surfaces"].get("s0")!.dataModel.set("/name", "Edited locally");
  const turn = session.snapshotForTurn();
  session.persistTurn(turn.snapshots);
  const live = [...session["surfaces"].values()];
  const beforeCleanup = entries.length;
  session.dispose();
  assert.ok(live.every((surface) => surface.dead));
  assert.deepEqual(session.surfaceIds(), []);
  assert.equal(entries.length, beforeCleanup, "resource cleanup is not a business deletion");

  const restored = new Session(fakePi(entries));
  try {
    restored.restore(fakeContext(entries));
    assert.deepEqual(restored.surfaceIds(), ["s0", "s1", "s3", "s4", "s5", "s6"]);
    assert.deepEqual(restored.snapshotForTurn().snapshots, turn.snapshots);
  } finally {
    restored.dispose();
  }
});

test("folding and leaving a card do not end its surface lifecycle", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  try {
    const result = session.present({ title: "Order", messages: presentMessages() });
    const card = session.card(result);
    const surface = session["surfaces"].get("s1")!;
    card.render(40);
    card.handleInput("\u0011");
    card.handleInput("\u001b");
    assert.equal(card.open, false);
    assert.equal(surface.dead, false);
    assert.deepEqual(session.surfaceIds(), ["s1"]);
    assert.equal(entries.filter((entry) => entry.customType === "a2ui-surface-deleted").length, 0);

    session.update("s1", [{ version: "1.0", updateDataModel: { surfaceId: "s1", value: { name: "Grace" } } }]);
    assert.equal(card.open, false, "agent updates must not force a folded card open");
    card.handleInput("\r");
    assert.match(plainBlock(card.render(40).join("\n")), /Grace/);

    session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
    assert.equal(surface.dead, true);
    assert.match(card.render(40).join("\n"), /Surface deleted by the agent/);
  } finally {
    session.dispose();
  }
});

test("present rejects a duplicate surface id", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  session.present({ title: "Order", messages: presentMessages() });
  assert.throws(() => session.present({ title: "Order", messages: presentMessages() }), /already exists/);
  session.dispose();
});

test("a surface id reused after deleteSurface carries no deletion tombstone", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  try {
    session.present({ title: "Order", messages: presentMessages() });
    session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
    const again = session.present({ title: "Second order", messages: presentMessages({ name: "Grace" }) });
    const frame = plainBlock(session.card(again).render(40).join("\n"));
    assert.doesNotMatch(frame, /Surface deleted/);
    assert.match(frame, /Grace/);
    assert.deepEqual(session.surfaceIds(), ["s1"]);
  } finally {
    session.dispose();
  }
});

test("interactive edits persist through snapshots", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  session.present({ title: "Order", messages: presentMessages({ name: "" }) });
  const surface = session["surfaces"].get("s1")!;
  surface.dataModel.set("/name", "typed");
  const snapshot = surface.snapshot();
  const create = (snapshot[0] as Record<string, any>).createSurface;
  assert.equal(create.dataModel.name, "typed");
  session.dispose();
});

test("sendDataModel surfaces expose their model at a turn boundary", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  session.present({
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          sendDataModel: true,
          components,
          dataModel: { name: "Ada" },
        },
      },
    ],
  });
  const turn = session.snapshotForTurn();
  assert.deepEqual({ ...turn.model }, { s1: { name: "Ada" } });
  assert.equal(turn.snapshots.length, 1);
  session.dispose();
});

test("actions reach the agent as a follow-up message", async () => {
  const entries: Entry[] = [];
  const sent: unknown[] = [];
  const session = new Session(fakePi(entries, sent));
  session.present({
    title: "Order",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          components: [{ id: "root", component: "Text", text: "Buy", action: { event: { name: "buy" } } }],
        },
      },
    ],
  });
  const surface = session["surfaces"].get("s1")!;
  surface.render(40);
  surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 1);
  const message = sent[0] as { customType: string; content: string; display: boolean };
  assert.equal(message.customType, "a2ui-response");
  assert.match(message.content, /buy/);
  session.dispose();
});

/** A Pi-like TUI: the prompt editor is a mounted child and owns input by default. */
function fakeTui() {
  const editor = {
    render: () => [],
    handleInput() {},
    getText: () => "",
  } as unknown as Component;
  let focused: Component | null = editor;
  const tui = {
    mode: "regular",
    children: [editor] as Component[],
    requestRender: () => {},
    setFocus: (component: Component | null) => {
      focused = component;
    },
    getFocusedComponent: () => focused,
  };
  return { tui, editor, focused: () => focused };
}

function tuiContext(tui: unknown, entries: Entry[]): ExtensionContext {
  return {
    mode: "tui",
    ui: {
      notify: () => {},
      setWidget: (_key: string, content: unknown) => {
        if (typeof content === "function") (content as (tui: unknown, theme: unknown) => unknown)(tui, plainTheme);
      },
    },
    sessionManager: { getBranch: () => entries },
  } as unknown as ExtensionContext;
}

function tuiSession() {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  const host = fakeTui();
  session.bind(tuiContext(host.tui, entries));
  session.present({ title: "Order", messages: presentMessages() });
  assert.ok(session.focusNewest(), "the surface can take the keyboard");
  assert.notEqual(host.focused(), host.editor, "focusing a card moves input away from the prompt");
  return { session, host };
}

test("deleting a focused surface returns the keyboard to the prompt", () => {
  const { session, host } = tuiSession();
  session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.deepEqual(session.surfaceIds(), []);
  assert.equal(host.focused(), host.editor, "a deleted surface must not keep input");
  session.dispose();
});

test("folding or escaping a focused card returns the keyboard to the prompt", () => {
  for (const key of ["\u001b", "\u0011"]) {
    const { session, host } = tuiSession();
    const card = session.card({ surfaceId: "s1", cardId: session["surfaces"].get("s1")!.cardId, title: "Order" });
    card.handleInput(key);
    assert.equal(host.focused(), host.editor, `${key === "\u001b" ? "Esc" : "Ctrl+Q"} returns input`);
    assert.equal(session.surfaceIds().length, 1, "leaving the card does not delete the surface");
    session.dispose();
  }
});

test("the focus shortcut prefers an earlier form over a newer shipping status", (t) => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  t.after(() => session.dispose());
  const host = fakeTui();
  session.bind(tuiContext(host.tui, entries));
  const form = session.card(session.present({ title: "Order", messages: presentMessages() }));
  form.open = false;
  const shippingStatus = JSON.parse(readFileSync(new URL("../examples/shipping-status.json", import.meta.url), "utf8"));
  const status = session.card(session.present(shippingStatus));
  assert.match(plainBlock(status.render(80).join("\n")), /Out for delivery/);
  assert.equal(host.focused(), host.editor, "presenting a status does not take the keyboard");

  assert.ok(session.focusNewest());
  assert.equal(host.focused(), form);
  assert.equal(form.open, true, "the shortcut can find a folded form that has never rendered");
  assert.equal(status.open, true, "skipping a display-only card does not hide it");
  session.update("shipping-status", [
    { version: "1.0", updateDataModel: { surfaceId: "shipping-status", path: "/status", value: "Delivered" } },
  ]);
  assert.match(plainBlock(status.render(80).join("\n")), /Delivered/);
  assert.equal(host.focused(), form, "a status update does not interrupt the form");

  session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.ok(session.focusNewest());
  assert.equal(host.focused(), status, "the newest display-only card is still keyboard reachable as a fallback");
});

test("the focus shortcut tracks controls hidden by a data binding", (t) => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  t.after(() => session.dispose());
  const host = fakeTui();
  session.bind(tuiContext(host.tui, entries));
  const first = session.card(session.present({ title: "First order", messages: presentMessages() }));
  const { createSurface } = presentMessages({ name: "Grace", hidden: true })[0]!;
  const second = session.card(
    session.present({
      title: "Second order",
      messages: [
        {
          version: "1.0",
          createSurface: {
            ...createSurface,
            surfaceId: "s2",
            components: createSurface.components.map((component) =>
              component.id === "root"
                ? { ...component, "@accessibility": { hidden: { "@path": "/hidden" } } }
                : component,
            ),
          },
        },
      ],
    }),
  );
  assert.ok(session.focusNewest());
  assert.equal(host.focused(), first, "a hidden subtree cannot make a card eligible");

  session.update("s2", [{ version: "1.0", updateDataModel: { surfaceId: "s2", path: "/hidden", value: false } }]);
  assert.equal(host.focused(), first, "revealing controls does not automatically take the keyboard");
  assert.ok(session.focusNewest());
  assert.equal(host.focused(), second, "the shortcut sees the newly visible controls before the card renders");
});

test("focus survives the remembered component being unmounted", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  const host = fakeTui();
  session.bind(tuiContext(host.tui, entries));
  session.present({ title: "Order", messages: presentMessages() });
  assert.ok(session.focusNewest());
  // Pi remounts its editor (custom editor, dialog) while the card held focus.
  const replacement = { render: () => [], handleInput() {}, getText: () => "" } as unknown as Component;
  host.tui.children = [replacement];
  session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.equal(host.focused(), replacement, "input goes to the mounted prompt editor");
  session.dispose();
});

test("deleting the focused surface does not hand input to another live card", () => {
  const entries: Entry[] = [];
  const session = new Session(fakePi(entries));
  const host = fakeTui();
  session.bind(tuiContext(host.tui, entries));
  session.present({ title: "First", messages: presentMessages() });
  session.present({
    title: "Second",
    messages: presentMessages({ name: "Grace" }).map((message) => ({
      ...message,
      createSurface: { ...message.createSurface, surfaceId: "s2" },
    })),
  });
  assert.ok(session.focusNewest(), "the newest surface takes the keyboard");
  session.update("s2", [{ version: "1.0", deleteSurface: { surfaceId: "s2" } }]);
  assert.deepEqual(session.surfaceIds(), ["s1"]);
  assert.equal(host.focused(), host.editor, "input goes back to the prompt, not to the sibling card");
  session.dispose();
});
