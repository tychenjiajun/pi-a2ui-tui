import assert from "node:assert/strict";
import test from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlineSurfaceCard } from "../src/card.js";
import { createSurface, plainTheme } from "./helpers.js";

function makeCard(rows: number) {
  const components: Array<Record<string, unknown>> = [
    { id: "root", component: "VStack", children: Array.from({ length: rows }, (_, index) => `row${index}`) },
    ...Array.from({ length: rows }, (_, index) => ({ id: `row${index}`, component: "Text", text: `line ${index}` })),
  ];
  const fixture = createSurface(components);
  const events: string[] = [];
  const card = new InlineSurfaceCard(
    "c1",
    {
      theme: () => plainTheme as Theme,
      focus: () => events.push("focus"),
      blur: () => events.push("blur"),
      requestRender: () => {},
      mouse: false,
    },
    () => fixture.surface,
    () => "Card",
    () => ({ kind: "ready" }),
  );
  return { fixture, card, events };
}

test("card renders a header, the surface body and a fold control", () => {
  const { fixture, card } = makeCard(3);
  const lines = card.render(40);
  assert.match(lines[0]!, /▾ Card/);
  assert.match(lines[0]!, /\[Ctrl\+Q\]/);
  assert.deepEqual(
    lines.slice(1, 4).map((line) => line.trimEnd()),
    ["line 0", "line 1", "line 2"],
  );
  fixture.dispose();
});

test("Ctrl+Q folds the card and Enter reopens it", () => {
  const { fixture, card, events } = makeCard(2);
  card.render(40);
  card.handleInput("\u0011");
  assert.equal(card.open, false);
  assert.deepEqual(events, ["blur"]);
  assert.equal(fixture.surface.dead, false);
  const folded = card.render(40);
  assert.match(folded[0]!, /▸ Card/);
  card.handleInput("\r");
  assert.equal(card.open, true);
  assert.deepEqual(events, ["blur", "focus"]);
  fixture.dispose();
});

test("Escape returns the keyboard to the editor", () => {
  const { fixture, card, events } = makeCard(1);
  card.render(40);
  card.handleInput("\u001b");
  assert.deepEqual(events, ["blur"]);
  assert.equal(card.open, true);
  assert.equal(fixture.surface.dead, false);
  fixture.dispose();
});

test("tall surfaces page instead of flooding the transcript", () => {
  const { fixture, card } = makeCard(45);
  const first = card.render(40);
  assert.equal(card.pages.rows, 45, "help text is not part of the paged surface body");
  assert.equal(first.filter((line) => /^line \d+/.test(line)).length, 40);
  assert.match(first.join("\n"), /rows 1–40 of 45/);
  card.handleInput("\u001b[6~");
  const second = card.render(40);
  assert.match(second.join("\n"), /rows 41–45 of 45/);
  fixture.dispose();
});

test("mouse click on the header folds the card", () => {
  const { fixture, card } = makeCard(2);
  card.render(40);
  const result = card.handleMouse({
    type: "press",
    x: 39,
    y: 0,
    screenX: 39,
    screenY: 0,
    button: "left",
    width: 40,
    height: 3,
    shift: false,
    alt: false,
    ctrl: false,
  });
  assert.equal(result?.handled, true);
  assert.equal(card.open, false);
  assert.equal(fixture.surface.dead, false);
  fixture.dispose();
});

test("Tab cycles the surface's focus stops", () => {
  const fixture = createSurface([
    { id: "root", component: "HStack", children: ["a", "b"] },
    { id: "a", component: "Text", text: "one", action: { event: { name: "a" } } },
    { id: "b", component: "Text", text: "two", action: { event: { name: "b" } } },
  ]);
  const card = new InlineSurfaceCard(
    "c2",
    { theme: () => plainTheme as Theme, focus() {}, blur() {}, requestRender() {}, mouse: false },
    () => fixture.surface,
    () => "Tabs",
    () => ({ kind: "ready" }),
  );
  card.render(40);
  const before = fixture.surface.renderer.focusIndex;
  card.handleInput("\t");
  assert.notEqual(fixture.surface.renderer.focusIndex, before);
  fixture.dispose();
});

test("a waiting card shows no body", () => {
  const card = new InlineSurfaceCard(
    "c3",
    { theme: () => plainTheme as Theme, focus() {}, blur() {}, requestRender() {}, mouse: false },
    () => undefined,
    () => "Pending",
    () => ({ kind: "waiting" }),
  );
  const lines = card.render(20);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /Pending/);
});
