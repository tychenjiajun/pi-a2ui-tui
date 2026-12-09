import assert from "node:assert/strict";
import test from "node:test";
import { getCapabilities, setCapabilities } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { createSurface, findLine } from "./helpers.js";

test("renders text, stacks, boxes and markdown", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "Box", child: "stack", paddingX: 1, paddingY: 0, border: true },
      {
        id: "stack",
        component: "VStack",
        gap: 0,
        children: ["title", "body", "md"],
      },
      { id: "title", component: "Text", text: "Order #42", variant: "heading" },
      { id: "body", component: "Text", text: "Two flat whites", variant: "caption" },
      { id: "md", component: "Markdown", markdown: "**bold** and `code`" },
    ],
    {},
    { title: "Coffee" },
  );
  const lines = fixture.render(40);
  assert.match(lines.join("\n"), /Order #42/);
  assert.match(lines.join("\n"), /Two flat whites/);
  assert.match(lines.join("\n"), /bold/);
  assert.ok(lines[0]!.includes("┌"), "box border is drawn");
  assert.ok(lines.at(-1)!.includes("└"), "box border closes");
  fixture.dispose();
});

test("Row layout puts children side by side", () => {
  const fixture = createSurface([
    { id: "root", component: "HStack", gap: 2, children: ["a", "b"] },
    { id: "a", component: "Text", text: "Cancel" },
    { id: "b", component: "Text", text: "Confirm" },
  ]);
  const [line] = fixture.render(40);
  assert.equal(line!.trimEnd(), "Cancel  Confirm");
  fixture.dispose();
});

test("template child lists repeat once per data item", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: { componentId: "row", path: "/items" } },
      { id: "row", component: "Text", text: { "@path": "name" } },
    ],
    { items: [{ name: "first" }, { name: "second" }] },
  );
  const lines = fixture.render(30).map((line) => line.trimEnd());
  assert.deepEqual(lines, ["first", "second"]);
  fixture.dispose();
});

test("unknown components render a warning instead of breaking the surface", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["ok", "missing"] },
      { id: "ok", component: "Text", text: "fine" },
      { id: "missing", component: "Button", label: "Buy" },
    ],
    {},
  );
  const lines = fixture.render(40);
  assert.match(lines.join("\n"), /fine/);
  assert.match(lines.join("\n"), /unsupported component: Button/);
  assert.deepEqual(fixture.surface.unsupportedComponents, ["Button"]);
  fixture.dispose();
});

test("images fall back to alt text without terminal graphics", () => {
  // A bound source can only be judged at render time; a literal remote URL is
  // rejected earlier, at the tool boundary (`UNSUPPORTED_A2UI`).
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["img"] },
      { id: "img", component: "Image", src: { "@path": "/src" }, alt: "a cat" },
    ],
    { src: "https://example.com/cat.png" },
  );
  assert.match(fixture.render(40).join("\n"), /\[image: a cat\]/);
  fixture.dispose();
});

test("markdown lines are re-rendered when only markdown theme tokens change", () => {
  let heading = "\u001b[31m";
  const theme = {
    fg: (token: string, text: string) => (token === "mdHeading" ? `${heading}${text}\u001b[0m` : text),
    bg: (_token: string, text: string) => text,
    bold: (text: string) => text,
    italic: (text: string) => text,
    underline: (text: string) => text,
    strikethrough: (text: string) => text,
  } as unknown as Theme;
  const fixture = createSurface([{ id: "root", component: "Markdown", markdown: "# Heading" }], {}, { theme });
  // oxlint-disable-next-line eslint/no-control-regex -- the rendered color code is the assertion
  assert.match(fixture.render(40).join("\n"), /\u001b\[31mHeading/);
  heading = "\u001b[35m";
  const rendered = fixture.render(40).join("\n");
  // oxlint-disable-next-line eslint/no-control-regex -- the rendered color code is the assertion
  assert.match(rendered, /\u001b\[35mHeading/, "the cache key covers the tokens markdown renders with");
  assert.equal(rendered.includes("\u001b[31m"), false, "the stale color is gone");
  fixture.dispose();
});

test("images render once the terminal reports an image protocol", (t) => {
  const original = getCapabilities();
  t.after(() => setCapabilities(original));
  const src = `data:image/png;base64,${Buffer.alloc(8, 1).toString("base64")}`;
  setCapabilities({ ...original, images: null });
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["img"] },
    { id: "img", component: "Image", src, alt: "dot" },
  ]);
  assert.match(fixture.render(40).join("\n"), /\[image: dot\]/);
  setCapabilities({ ...original, images: "kitty" });
  const rendered = fixture.render(40).join("\n");
  assert.doesNotMatch(rendered, /\[image: dot\]/, "the placeholder is not cached across capability changes");
  assert.ok(rendered.includes("\u001b_"), "the image is encoded for the reported protocol");
  fixture.dispose();
});

test("surface text cannot inject terminal control sequences", () => {
  const fixture = createSurface([{ id: "root", component: "Text", text: "safe\u001b[31mred\u001b[0m\u202e reversed" }]);
  const rendered = fixture.render(40).join("\n");
  assert.equal(rendered.includes("\u001b"), false);
  assert.equal(rendered.includes("\u202e"), false);
  assert.match(rendered, /safe/);
  fixture.dispose();
});

test("surface text cannot carry C0 or C1 control characters", () => {
  const fixture = createSurface([
    { id: "root", component: "Text", text: "safe\rEVIL\tBELL\u0007HIDE\u009bX\u0000END" },
  ]);
  const rendered = fixture.render(40).join("\n");
  // oxlint-disable-next-line eslint/no-control-regex -- control characters are the target
  assert.doesNotMatch(rendered, /[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
  assert.match(rendered, /BELLHIDEXEND/);
  fixture.dispose();
});

test("row layout does not render a full-width child twice", () => {
  const fixture = createSurface([
    { id: "root", component: "HStack", children: ["only"] },
    { id: "only", component: "Text", text: "Solo" },
  ]);
  fixture.render(40);
  const widgets = [...((fixture.surface.renderer as unknown as { cache: Map<string, any> }).cache ?? new Map())];
  const target = widgets.find(([, widget]) => widget.node.componentId === "only")?.[1];
  assert.ok(target, "the child widget is cached after a render");
  let calls = 0;
  const render = target.render.bind(target);
  target.render = (width: number) => {
    calls++;
    return render(width);
  };
  assert.match(fixture.render(40).join("\n"), /Solo/);
  assert.equal(calls, 1, "the measured lines are reused when the column keeps the full width");
  fixture.dispose();
});

test("maxLines clips long text", () => {
  const fixture = createSurface([{ id: "root", component: "Text", text: "one\ntwo\nthree\nfour", maxLines: 2 }]);
  const lines = fixture.render(20);
  assert.equal(lines.length, 2);
  assert.match(lines[1]!, /two…/);
  fixture.dispose();
});

test("input writes back to the data model and shows validation", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["field"] },
      {
        id: "field",
        component: "Input",
        label: "Name",
        value: { "@path": "/name" },
        "@checks": [
          {
            condition: { "@call": "required", args: { value: { "@path": "/name" } } },
            message: "Name is required",
          },
        ],
      },
    ],
    { name: "" },
  );
  assert.match(fixture.render(40).join("\n"), /Name is required/);
  fixture.surface.renderer.cycle(1);
  for (const char of "Ada") fixture.surface.handleInput(char);
  assert.equal(fixture.render(40).join("\n").includes("Name is required"), false);
  fixture.dispose();
});

test("select list options render and a selection writes back", () => {
  const fixture = createSurface(
    [
      {
        id: "root",
        component: "SelectList",
        options: [
          { label: "Small", value: "s" },
          { label: "Large", value: "l" },
        ],
        value: { "@path": "/size" },
      },
    ],
    { size: "s" },
  );
  const lines = fixture.render(30);
  assert.match(lines.join("\n"), /Small/);
  assert.match(lines.join("\n"), /Large/);
  fixture.surface.renderer.cycle(1);
  fixture.surface.handleInput("\u001b[B");
  fixture.surface.handleInput("\r");
  assert.match(fixture.render(30).join("\n"), /Large/);
  fixture.dispose();
});

test("settings list reads values from the data model and cycles them", () => {
  const fixture = createSurface(
    [
      {
        id: "root",
        component: "SettingsList",
        items: [{ id: "milk", label: "Milk", path: "/milk", values: ["whole", "oat"] }],
      },
    ],
    { milk: "whole" },
  );
  assert.match(fixture.render(30).join("\n"), /whole/);
  fixture.surface.renderer.cycle(1);
  fixture.surface.handleInput("\r");
  assert.match(fixture.render(30).join("\n"), /oat/);
  fixture.dispose();
});

test("actions dispatch through the outbound channel", async () => {
  const fixture = createSurface([
    { id: "root", component: "HStack", children: ["cancel", "ok"] },
    { id: "cancel", component: "Text", text: "Cancel", action: { event: { name: "cancel" } } },
    { id: "ok", component: "Text", text: "Confirm", action: { event: { name: "confirm" } } },
  ]);
  fixture.render(40);
  fixture.surface.renderer.cycle(1);
  assert.equal(fixture.surface.renderer.activateFocused(), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const messages = fixture.outbound.map((entry) => entry.message);
  assert.equal(messages.length, 1);
  assert.deepEqual((messages[0] as Record<string, any>).action.name, "confirm");
  fixture.dispose();
});

test("openUrl is surfaced as a notice instead of opening a browser", async () => {
  const fixture = createSurface([
    {
      id: "root",
      component: "Text",
      text: "Docs",
      action: {
        functionCall: { "@call": "openUrl", catalogId: "urn:pi:a2ui:tui:v1", args: { url: "https://a2ui.org" } },
      },
    },
  ]);
  fixture.render(30);
  fixture.surface.renderer.activateFocused();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(fixture.notices.some((notice) => /openUrl: https:\/\/a2ui\.org/.test(notice)));
  fixture.dispose();
});

test("data model updates re-render bound text", async () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["count"] },
      { id: "count", component: "Text", text: { "@path": "/count" } },
    ],
    { count: "1" },
  );
  assert.match(fixture.render(20).join("\n"), /1/);
  fixture.surface.dataModel.set("/count", "2");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(fixture.render(20).join("\n"), /2/);
  fixture.dispose();
});

test("mouse click focuses a row", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["a", "b"] },
    { id: "a", component: "Text", text: "alpha", action: { event: { name: "a" } } },
    { id: "b", component: "Text", text: "beta", action: { event: { name: "b" } } },
  ]);
  const lines = fixture.render(30);
  const row = findLine(lines, "beta");
  assert.ok(row >= 0);
  fixture.mouse(0, row, "press");
  assert.equal(fixture.surface.renderer.focusIndex, 1);
  fixture.dispose();
});
