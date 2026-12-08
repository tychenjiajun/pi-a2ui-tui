import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";
import { plainBlock } from "../src/protocol.js";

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
