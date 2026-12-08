import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { InlineSurfaceCard } from "../src/card.js";
import { plainBlock, type JsonValue } from "../src/protocol.js";
import { createSurface, plainTheme } from "./helpers.js";

function makeCard(
  components: Array<Record<string, unknown>>,
  model: Record<string, JsonValue> = {},
  mouse = false,
  guidance = true,
) {
  const fixture = createSurface(components, model);
  const events: string[] = [];
  const card = new InlineSurfaceCard(
    "hints-card",
    {
      theme: () => plainTheme,
      focus: (target) => {
        target.focused = true;
        events.push("focus");
      },
      blur: (target) => {
        target.focused = false;
        events.push("blur");
      },
      requestRender: () => {},
      mouse,
      guidance: () => guidance,
    },
    () => fixture.surface,
    () => "Controls",
    () => ({ kind: "ready" }),
  );
  return { fixture, card, events, text: (width = 96) => plainBlock(card.render(width).join("\n")) };
}

const controls = [
  { id: "root", component: "VStack", children: ["first", "second", "choices", "settings", "action"] },
  { id: "first", component: "Input", label: "First", value: { "@path": "/first" } },
  {
    id: "second",
    component: "Input",
    label: "Second",
    value: { "@path": "/second" },
    submit: { event: { name: "submit" } },
  },
  {
    id: "choices",
    component: "SelectList",
    options: [
      { label: "A", value: "a" },
      { label: "B", value: "b" },
    ],
    value: { "@path": "/choice" },
  },
  {
    id: "settings",
    component: "SettingsList",
    items: [{ id: "mode", label: "Mode", path: "/mode", values: ["a", "b"] }],
  },
  { id: "action", component: "Text", text: "Confirm", action: { event: { name: "confirm" } } },
];

const focusKey = process.platform === "darwin" ? "Ctrl+Option+A" : "Ctrl+Alt+A";

test("unfocused surfaces explain focus and switching controls without stealing focus", (t) => {
  const f = makeCard(controls);
  t.after(() => f.fixture.dispose());
  const text = f.text();
  assert.ok(text.includes(`${focusKey} focus newest`));
  assert.match(text, /Tab next/);
  assert.match(text, /Shift\+Tab previous/);
  assert.match(text, /Esc chat/);
  assert.match(text, /Ctrl\+Q fold/);
  assert.equal(f.card.focused, false);
  assert.deepEqual(f.events, []);
});

test("focused help follows the selected control and only promises Input submission when bound", (t) => {
  const f = makeCard(controls);
  t.after(() => f.fixture.dispose());
  f.card.focused = true;
  assert.match(f.text(), /Enter unbound/);
  assert.doesNotMatch(f.text(), /Enter submit/);
  f.card.handleInput("\t");
  assert.match(f.text(), /Enter submit/);
  f.card.handleInput("\t");
  assert.match(f.text(), /↑\/↓ choose/);
  assert.match(f.text(), /Enter select/);
  f.card.handleInput("\t");
  assert.match(f.text(), /↑\/↓ setting/);
  assert.match(f.text(), /Enter\/Space change/);
  f.card.handleInput("\t");
  assert.match(f.text(), /Enter activate/);
  f.card.handleInput("\u001b");
  assert.ok(f.text().includes(`${focusKey} focus newest`));
});

test("Tab and Shift+Tab switch editable fields without mixing their values", (t) => {
  const f = makeCard(controls, { first: "Ada", second: "Grace" });
  t.after(() => f.fixture.dispose());
  f.card.focused = true;
  f.text();
  f.card.handleInput("1");
  f.text();
  f.card.handleInput("\t");
  f.text();
  f.card.handleInput("2");
  f.text();
  f.card.handleInput("\u001b[Z");
  f.text();
  f.card.handleInput("3");
  f.text();
  assert.equal(f.fixture.surface.renderer.focusIndex, 0);
  assert.match(String(f.fixture.surface.dataModel.get("/first")), /1/);
  assert.match(String(f.fixture.surface.dataModel.get("/first")), /3/);
  assert.doesNotMatch(String(f.fixture.surface.dataModel.get("/first")), /2/);
  assert.match(String(f.fixture.surface.dataModel.get("/second")), /2/);
  assert.doesNotMatch(String(f.fixture.surface.dataModel.get("/second")), /[13]/);
});

test("help wraps in narrow cards and folded cards show a usable reopen shortcut", (t) => {
  const f = makeCard([{ id: "root", component: "Text", text: "Body" }]);
  t.after(() => f.fixture.dispose());
  for (const width of [1, 8, 20, 40, 96]) {
    assert.ok(
      f.card.render(width).every((line) => visibleWidth(line) <= width),
      `open card fits ${width} columns`,
    );
  }
  f.card.handleInput("\u0011");
  const folded = f.text();
  assert.ok(folded.includes(`${focusKey} open newest`));
  assert.doesNotMatch(folded, /Enter to open/);
  for (const width of [1, 8, 20, 40]) {
    assert.ok(
      f.card.render(width).every((line) => visibleWidth(line) <= width),
      `folded card fits ${width} columns`,
    );
  }
});

test("fullscreen help advertises mouse focus", (t) => {
  const f = makeCard([{ id: "root", component: "Input", value: { "@path": "/name" } }], {}, true);
  t.after(() => f.fixture.dispose());
  assert.match(f.text(), /click body to focus/);
});

test("hidden guidance keeps the surface but drops the shortcut lines", (t) => {
  const f = makeCard(controls, {}, false, false);
  t.after(() => f.fixture.dispose());
  const open = f.text();
  assert.match(open, /First/, "the body still renders");
  assert.doesNotMatch(open, /Ctrl\+Q fold/);
  assert.doesNotMatch(open, /Esc chat/);
  assert.doesNotMatch(open, /focus newest/);
  f.card.handleInput("\u0011");
  const folded = f.text();
  assert.match(folded, /Controls/, "the fold control stays available");
  assert.doesNotMatch(folded, /click to open/);
  assert.doesNotMatch(folded, /open newest/);
});

test("hidden guidance keeps the page position without the key hint", (t) => {
  const rows = Array.from({ length: 45 }, (_, index) => `row${index}`);
  const f = makeCard(
    [{ id: "root", component: "VStack", children: rows }, ...rows.map((id) => ({ id, component: "Text", text: id }))],
    {},
    false,
    false,
  );
  t.after(() => f.fixture.dispose());
  const lines = f.text();
  assert.match(lines, /rows 1–40 of 45/);
  assert.doesNotMatch(lines, /PgUp\/PgDn/);
  assert.doesNotMatch(lines, /Ctrl\+Q fold/);
});

test("clicking help cannot focus or activate the last action in the surface", async (t) => {
  const f = makeCard(
    [{ id: "root", component: "Text", text: "Confirm", action: { event: { name: "confirm" } } }],
    {},
    true,
  );
  t.after(() => f.fixture.dispose());
  const lines = f.card.render(96);
  const footerRow = 1 + f.fixture.surface.renderer.lines.length;
  assert.ok(lines.length > footerRow, "the card has a help footer after its body");
  const click = (y: number) =>
    f.card.handleMouse({
      type: "click",
      clickCount: 2,
      button: "left",
      x: 4,
      y,
      screenX: 4,
      screenY: y,
      width: 96,
      height: lines.length,
      shift: false,
      alt: false,
      ctrl: false,
    });
  click(footerRow);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(f.events, []);
  assert.equal(f.fixture.outbound.length, 0);
  click(1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(f.events, ["focus"]);
  assert.equal(f.fixture.outbound.length, 1, "body action rows still work");
});
