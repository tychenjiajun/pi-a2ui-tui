import assert from "node:assert/strict";
import test from "node:test";
import { compactSurfaceState, callRendererFunction } from "../src/snapshot.js";
import { TUI_CATALOG_ID } from "../src/catalog.js";

test("a surface compacts to createSurface plus its latest data model", () => {
  const state = compactSurfaceState([
    {
      version: "1.0",
      createSurface: {
        surfaceId: "s1",
        catalogId: TUI_CATALOG_ID,
        components: [
          { id: "root", component: "VStack", children: ["title"] },
          { id: "title", component: "Text", text: "hi" },
        ],
        dataModel: { name: "Ada" },
      },
    },
    { version: "1.0", updateDataModel: { surfaceId: "s1", value: { name: "Grace" } } },
  ] as never);
  assert.equal(state.length, 1);
  const create = (state[0] as Record<string, any>).createSurface;
  assert.equal(create.catalogId, TUI_CATALOG_ID);
  assert.equal(create.dataModel.name, "Grace");
  assert.equal(create.components.length, 2);
});

test("an empty data model is omitted from the snapshot", () => {
  const state = compactSurfaceState([
    {
      version: "1.0",
      createSurface: {
        surfaceId: "s1",
        catalogId: TUI_CATALOG_ID,
        components: [{ id: "root", component: "Text", text: "hi" }],
        dataModel: {},
      },
    },
  ] as never);
  assert.equal(state.length, 1);
  assert.equal((state[0] as Record<string, any>).createSurface.dataModel, undefined);
});

test("compaction rejects a batch without createSurface", () => {
  assert.throws(() => compactSurfaceState([{ version: "1.0", updateDataModel: { surfaceId: "s1" } }] as never));
});

test("surface-less renderer functions run headlessly", async () => {
  const response = await callRendererFunction({
    version: "1.0",
    callRendererFunction: {
      functionCallId: "f1",
      callFunction: {
        "@call": "formatString",
        catalogId: TUI_CATALOG_ID,
        args: { value: "Hello ${/name}" },
      },
    },
  });
  assert.equal((response as Record<string, any>).version, "1.0");
  assert.ok((response as Record<string, any>).rendererFunctionResponse);
});
