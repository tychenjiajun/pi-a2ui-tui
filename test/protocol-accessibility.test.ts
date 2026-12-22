import assert from "node:assert/strict";
import test from "node:test";
import { createSurface } from "./helpers.js";

test("@accessibility.hidden removes a component and its subtree from the rendered surface", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["visible", "secret"] },
    { id: "visible", component: "Text", text: "shown" },
    { id: "secret", component: "VStack", children: ["inner"], "@accessibility": { hidden: true, label: "Secret" } },
    { id: "inner", component: "Text", text: "never shown" },
  ]);
  const rendered = fixture.render(40).join("\n");
  assert.match(rendered, /shown/);
  assert.doesNotMatch(rendered, /never shown/);
  fixture.dispose();
});

test("@accessibility.hidden is a reactive DynamicBoolean", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["msg"] },
      { id: "msg", component: "Text", text: "peekaboo", "@accessibility": { hidden: { "@path": "/hidden" } } },
    ],
    { hidden: true },
  );
  assert.doesNotMatch(fixture.render(40).join("\n"), /peekaboo/);
  fixture.surface.dataModel.set("/hidden", false);
  assert.match(fixture.render(40).join("\n"), /peekaboo/);
  fixture.dispose();
});

test("hidden interactive components are not focusable", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["hidden", "shown"] },
    {
      id: "hidden",
      component: "Text",
      text: "ghost",
      action: { event: { name: "ghost" } },
      "@accessibility": { hidden: true },
    },
    { id: "shown", component: "Text", text: "real", action: { event: { name: "real" } } },
  ]);
  fixture.render(40);
  assert.equal(fixture.surface.renderer.stopsCount, 1);
  assert.equal(fixture.surface.describeFocused()?.componentId, "shown");
  fixture.dispose();
});

test("explicit accessibility label and description are exposed to the host", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["btn"] },
    {
      id: "btn",
      component: "Text",
      text: "Submit",
      action: { event: { name: "submit" } },
      "@accessibility": { label: "Send form", description: "Submits the order", live: "polite" },
    },
  ]);
  fixture.render(40);
  const entry = fixture.surface.accessibility.find((item) => item.componentId === "btn");
  assert.ok(entry);
  assert.equal(entry.label, "Send form");
  assert.equal(entry.description, "Submits the order");
  assert.equal(entry.live, "polite");
  assert.equal(fixture.surface.describeFocused()?.label, "Send form");
  fixture.dispose();
});

test("accessibility labels are inferred from visible content when none are declared", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["field", "btn"] },
    { id: "field", component: "Input", label: "Name", value: { "@path": "/name" } },
    { id: "btn", component: "Text", text: "Confirm", action: { event: { name: "confirm" } } },
  ]);
  fixture.render(40);
  const entries = fixture.surface.accessibility;
  assert.equal(entries.find((item) => item.componentId === "field")?.label, "Name");
  assert.equal(entries.find((item) => item.componentId === "btn")?.label, "Confirm");
  fixture.dispose();
});

test("a live region announces changed bound text through the host", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["status"] },
      { id: "status", component: "Text", text: { "@path": "/status" }, "@accessibility": { live: "assertive" } },
    ],
    { status: "starting" },
  );
  fixture.render(40);
  assert.equal(fixture.notices.length, 0, "the initial value is not an announcement");
  fixture.surface.dataModel.set("/status", "running");
  fixture.render(40);
  assert.equal(fixture.notices.length, 1);
  assert.match(fixture.notices[0]!, /running/);
  fixture.surface.dataModel.set("/status", "running");
  fixture.render(40);
  assert.equal(fixture.notices.length, 1, "an unchanged value is not announced again");
  fixture.dispose();
});

test("a hidden live region does not announce", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["status"] },
      {
        id: "status",
        component: "Text",
        text: { "@path": "/status" },
        "@accessibility": { live: "polite", hidden: true },
      },
    ],
    { status: "starting" },
  );
  fixture.render(40);
  fixture.surface.dataModel.set("/status", "running");
  fixture.render(40);
  assert.equal(fixture.notices.length, 0);
  fixture.dispose();
});

test("hiding the focused control keeps focus at its position instead of restarting", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["first", "second", "third"] },
      { id: "first", component: "Text", text: "one", action: { event: { name: "one" } } },
      {
        id: "second",
        component: "Text",
        text: "two",
        action: { event: { name: "two" } },
        "@accessibility": { hidden: { "@path": "/hideSecond" } },
      },
      { id: "third", component: "Text", text: "three", action: { event: { name: "three" } } },
    ],
    { hideSecond: false },
  );
  fixture.render(40);
  assert.equal(fixture.surface.renderer.stopsCount, 3);
  fixture.surface.renderer.cycle(1);
  fixture.render(40);
  assert.equal(fixture.surface.renderer.focusIndex, 1);

  fixture.surface.dataModel.set("/hideSecond", true);
  fixture.render(40);
  assert.equal(fixture.surface.renderer.stopsCount, 2);
  assert.equal(fixture.surface.renderer.focusIndex, 1, "focus stays at the same ordinal stop");
  fixture.dispose();
});
