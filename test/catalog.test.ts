import assert from "node:assert/strict";
import test from "node:test";
import { CATALOG_INSTRUCTIONS, COMPONENT_NAMES, TUI_CATALOG_ID, catalogDefinition } from "../src/catalog.js";
import { presentMessages, updateMessages } from "../src/snapshot.js";
import { A2uiInputError } from "../src/protocol.js";

test("catalog exposes only pi-tui backed components", () => {
  assert.equal(TUI_CATALOG_ID, "urn:pi:a2ui:tui:v1");
  assert.deepEqual(COMPONENT_NAMES, [
    "Text",
    "Markdown",
    "Box",
    "VStack",
    "HStack",
    "Spacer",
    "Input",
    "SelectList",
    "SettingsList",
    "Loader",
    "Image",
  ]);
  for (const excluded of [
    "Button",
    "Card",
    "Tabs",
    "Modal",
    "CheckBox",
    "Slider",
    "DateTimeInput",
    "Video",
    "AudioPlayer",
    "Icon",
    "Divider",
  ])
    assert.ok(!COMPONENT_NAMES.includes(excluded), `${excluded} must not be in the terminal catalog`);
});

test("catalog document carries schemas and instructions", () => {
  const full = catalogDefinition(true) as { catalogId?: string; components?: Record<string, unknown>; $defs?: unknown };
  assert.equal(full.catalogId, TUI_CATALOG_ID);
  assert.deepEqual(Object.keys(full.components ?? {}), [...COMPONENT_NAMES]);
  assert.ok(full.$defs, "full definition includes $defs");
  const lean = catalogDefinition(false) as { $defs?: unknown };
  assert.equal(lean.$defs, undefined);
  assert.match(CATALOG_INSTRUCTIONS, /no browser/);
});

test("createSurface gets the terminal catalog when it names none", () => {
  const messages = presentMessages([
    { version: "1.0", createSurface: { surfaceId: "s1", components: [{ id: "root", component: "Text", text: "hi" }] } },
  ]);
  const create = (messages[0] as Record<string, any>).createSurface;
  assert.equal(create.catalogId, TUI_CATALOG_ID);
});

test("a Basic Catalog surface is rejected with an actionable message", () => {
  assert.throws(
    () =>
      presentMessages([
        {
          version: "1.0",
          createSurface: {
            surfaceId: "s1",
            catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
            components: [{ id: "root", component: "Card", child: "x" }],
          },
        },
      ]),
    (error: unknown) =>
      error instanceof A2uiInputError &&
      error.code === "UNSUPPORTED_CATALOG" &&
      /urn:pi:a2ui:tui:v1/.test(error.message),
  );
});

test("present messages must start with createSurface and stay in v1.0", () => {
  assert.throws(() => presentMessages([]), A2uiInputError);
  assert.throws(
    () => presentMessages([{ version: "1.0", updateComponents: { surfaceId: "s1", components: [] } }]),
    A2uiInputError,
  );
  assert.throws(() => presentMessages([{ version: "0.9", createSurface: { surfaceId: "s1" } }]), A2uiInputError);
  assert.throws(
    () =>
      presentMessages([
        { version: "1.0", createSurface: { surfaceId: "s1" } },
        { version: "1.0", updateComponents: { surfaceId: "other", components: [] } },
      ]),
    /another surface/,
  );
});

test("updates require a body and keep deleteSurface last", () => {
  assert.throws(() => updateMessages("s1", []), A2uiInputError);
  assert.throws(() => updateMessages("s1", [{ version: "1.0" }]), A2uiInputError);
  assert.throws(
    () =>
      updateMessages("s1", [
        { version: "1.0", deleteSurface: { surfaceId: "s1" } },
        { version: "1.0", updateComponents: { surfaceId: "s1", components: [] } },
      ]),
    /deleteSurface must be the final message/,
  );
  const ok = updateMessages("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.equal(ok.length, 1);
});
