import assert from "node:assert/strict";
import test from "node:test";
import { createSurface } from "./helpers.js";

test("relative paths resolve inside a template scope and absolute paths still reach the root", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: { componentId: "row", path: "/employees" } },
      { id: "row", component: "HStack", gap: 1, children: ["name", "company"] },
      { id: "name", component: "Text", text: { "@path": "name" } },
      { id: "company", component: "Text", text: { "@path": "/company" } },
    ],
    {
      company: "Acme",
      employees: [
        { name: "Alice", role: "Engineer" },
        { name: "Bob", role: "Designer" },
      ],
    },
  );
  const lines = fixture.render(40).map((line) => line.trimEnd());
  assert.deepEqual(lines, ["Alice Acme", "Bob Acme"]);
  fixture.dispose();
});

test("interpolated non-string values use the protocol conversions", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["number", "bool", "nil", "object"] },
      { id: "number", component: "Text", text: { "@path": "/number" } },
      { id: "bool", component: "Text", text: { "@path": "/bool" } },
      { id: "nil", component: "Text", text: { "@path": "/missing" } },
      { id: "object", component: "Text", text: { "@call": "formatString", args: { value: "${/object}" } } },
    ],
    { number: 42, bool: true, object: { a: 1 } },
  );
  const rendered = fixture
    .render(60)
    .map((line) => line.trimEnd())
    .join("\n");
  assert.match(rendered, /^42$/m);
  assert.match(rendered, /^true$/m);
  assert.match(rendered, /^\{"a":1\}$/m);
  assert.doesNotMatch(rendered, /undefined|null|NaN/);
  fixture.dispose();
});

test("formatString interpolates data bindings and nested calls", () => {
  const fixture = createSurface(
    [
      {
        id: "root",
        component: "Text",
        text: { "@call": "formatString", args: { value: "Hello ${/name}, you have ${/count} items" } },
      },
    ],
    { name: "Ada", count: 3 },
  );
  assert.equal(fixture.render(60).join("").trimEnd(), "Hello Ada, you have 3 items");
  fixture.dispose();
});

test("@index reports the template item index", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: { componentId: "row", path: "/items" } },
      {
        id: "row",
        component: "Text",
        text: { "@call": "formatString", args: { value: "${@index()}: ${name}" } },
      },
    ],
    { items: [{ name: "a" }, { name: "b" }] },
  );
  assert.deepEqual(
    fixture.render(40).map((line) => line.trimEnd()),
    ["0: a", "1: b"],
  );
  fixture.dispose();
});

test("two-way binding creates a path the agent never initialised", () => {
  const fixture = createSurface([
    { id: "root", component: "VStack", children: ["field", "echo"] },
    { id: "field", component: "Input", value: { "@path": "/form/name" } },
    { id: "echo", component: "Text", text: { "@path": "/form/name" } },
  ]);
  fixture.render(40);
  fixture.surface.handleInput("x");
  assert.equal(fixture.surface.dataModel.get("/form/name"), "x");
  assert.match(fixture.render(40).join("\n"), /x/);
  fixture.dispose();
});

test("@checks compose ValidationResults and booleans with the protocol coercions", () => {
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
            condition: {
              "@call": "and",
              args: {
                values: [true, { "@call": "required", args: { value: { "@path": "/name" } } }],
              },
            },
          },
          { condition: { "@call": "not", args: { value: true } }, message: "must be false" },
        ],
      },
    ],
    { name: "Ada" },
  );
  assert.match(fixture.render(40).join("\n"), /must be false/);
  fixture.dispose();
});

test("a failing boolean combinator falls back to the CheckRule message", () => {
  const fixture = createSurface(
    [
      { id: "root", component: "VStack", children: ["field"] },
      {
        id: "field",
        component: "Input",
        value: { "@path": "/name" },
        "@checks": [
          {
            condition: { "@call": "and", args: { values: [true, false] } },
            message: "combinator failed",
          },
        ],
      },
    ],
    { name: "Ada" },
  );
  assert.match(fixture.render(40).join("\n"), /combinator failed/);
  fixture.dispose();
});
