import assert from "node:assert/strict";
import test from "node:test";
import { Catalog, spec } from "@a2ui/web_core/catalog";
import { DynamicStringSchema } from "@a2ui/web_core/v1_0";
import { z } from "zod";
import { CatalogRegistry, SurfaceRuntime, getValue } from "pi-a2ui-tui/core";
import { asString } from "pi-a2ui-tui/api";

const label = { name: "Label", schema: spec(z.object({ text: DynamicStringSchema }).strict(), { mixins: [] }) };

test("core invalidation observes local data writes and stops after disposal", async () => {
  const catalog = new Catalog("urn:test:reactive:v1", "1.0", [label]);
  let invalidations = 0;
  const runtime = new SurfaceRuntime({
    surfaceId: "s",
    registry: new CatalogRegistry([catalog], catalog.id),
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s",
          components: [{ id: "root", component: "Label", text: { "@path": "/name" } }],
          dataModel: { name: "Before" },
        },
      },
    ],
    onOutbound() {},
    notify() {},
    onInvalidate: () => {
      invalidations++;
    },
  });
  try {
    runtime.dataModel.set("/name", "After");
    assert.equal(asString(getValue(runtime.rootNode!.props).text), "After");
    assert.ok(invalidations > 0, "presentation adapters must be notified of local edits");
    runtime.apply([{ version: "1.0", updateDataModel: { surfaceId: "s", path: "/name", value: "Updated" } }]);
  } finally {
    runtime.dispose();
  }
  const stopped = invalidations;
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(invalidations, stopped);
});

test("core invalidation observes renderer functions that settle asynchronously", async () => {
  let complete!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    complete = resolve;
  });
  const catalog = new Catalog(
    "urn:test:async:v1",
    "1.0",
    [label],
    [
      {
        name: "later",
        returnType: "string",
        schema: z.object({}),
        execute: () => pending,
      },
    ],
  );
  let invalidations = 0;
  const runtime = new SurfaceRuntime({
    surfaceId: "s",
    registry: new CatalogRegistry([catalog], catalog.id),
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s",
          components: [{ id: "root", component: "Label", text: { "@call": "later", args: {} } }],
        },
      },
    ],
    onOutbound() {},
    notify() {},
    onInvalidate: () => {
      invalidations++;
    },
  });
  try {
    complete("Settled");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(asString(getValue(runtime.rootNode!.props).text), "Settled");
    assert.ok(invalidations > 0, "an async binding must redraw without another incoming message");
  } finally {
    runtime.dispose();
  }
});
