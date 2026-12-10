import assert from "node:assert/strict";
import test from "node:test";
import { Catalog, spec } from "@a2ui/web_core/catalog";
import { ChildSchema, DynamicStringSchema, ActionSchema } from "@a2ui/web_core/v1_0";
import { getValue } from "@a2ui/web_core/reactivity";
import { isComponentNode } from "@a2ui/web_core/resolution";
import { z } from "../src/api.js";
import { CatalogRegistry } from "pi-a2ui-tui/core";
import { defineTuiCatalog, TUI_WIDGETS, type Props, type NodeWidget, childNodes } from "pi-a2ui-tui/api";
import { Surface } from "../src/surface.js";
import { tuiCatalog, TUI_CATALOG_ID } from "../src/catalog.js";
import { callRendererFunction } from "../src/processing.js";
import { plainTheme } from "./helpers.js";

test("custom child slots participate in accessibility, warnings, focus and disposal", () => {
  let disposals = 0;
  const catalog = defineTuiCatalog({
    id: "urn:test:slots:v1",
    instructions: "Use Panel and Trigger",
    components: [
      {
        name: "Panel",
        schema: spec(z.object({ content: ChildSchema }).strict(), { mixins: [] }),
        widget: {
          create: (context, node) => {
            let children: NodeWidget[] = [];
            return {
              node,
              interactive: false,
              top: 0,
              update: (props: Props) => {
                children = childNodes(props).map((child) => context.build(child));
              },
              render: (width: number) => children.flatMap((child) => child.render(width)),
              invalidate() {},
            };
          },
        },
      },
      {
        name: "Trigger",
        schema: spec(z.object({ text: DynamicStringSchema, action: ActionSchema }).strict(), { mixins: [] }),
        widget: {
          ...TUI_WIDGETS.Text,
          inputHints: () => ["Enter trigger"],
          create: (context, node) => {
            const widget = TUI_WIDGETS.Text.create(context, node);
            return {
              ...widget,
              node,
              interactive: true,
              top: 0,
              update: (props) => widget.update?.(props),
              render: (width) => widget.render(width),
              invalidate: () => widget.invalidate(),
              activate: () => widget.activate?.(),
              dispose: () => {
                widget.dispose?.();
                disposals++;
              },
            };
          },
        },
      },
    ],
  });
  const surface = new Surface({
    surfaceId: "s",
    cardId: "c",
    title: "Slots",
    registry: new CatalogRegistry([tuiCatalog, catalog], catalog.id),
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s",
          components: [
            { id: "root", component: "Panel", content: "trigger" },
            {
              id: "trigger",
              component: "Trigger",
              text: "Run",
              action: { event: { name: "run" } },
              "@accessibility": { label: "Run the task" },
            },
          ],
        },
      },
    ],
    host: () => ({ theme: plainTheme, onInvalidate() {}, onAction() {} }),
    onOutbound() {},
    notify() {},
    onInvalidate() {},
  });
  try {
    surface.render(40);
    assert.equal(surface.renderer.stopsCount, 1);
    assert.deepEqual(surface.renderer.inputHints(), ["Enter trigger"]);
    assert.equal(surface.accessibility.find((entry) => entry.componentId === "trigger")?.label, "Run the task");
    const content = getValue(surface.rootNode!.props).content;
    assert.ok(isComponentNode(content));
    assert.equal(content.type, "Trigger");
    surface.apply([
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "s",
          components: [{ id: "trigger", component: "Uninstalled", label: "Missing" }],
        },
      },
    ]);
    assert.equal(disposals, 1);
    assert.deepEqual(surface.unsupportedComponents, ["Uninstalled"]);
  } finally {
    surface.dispose();
  }
  assert.equal(disposals, 1);
});

test("surface-less renderer functions execute against the selected custom catalog", async () => {
  const catalog = new Catalog(
    "urn:test:function:v1",
    "1.0",
    [],
    [
      {
        name: "prefix",
        returnType: "string",
        allowedCallers: "rendererOrAgent",
        schema: z.object({ value: z.string() }),
        execute: (args) => `custom:${String(args.value)}`,
      },
    ],
  );
  const registry = new CatalogRegistry([tuiCatalog, catalog], TUI_CATALOG_ID);
  const response = await callRendererFunction(
    {
      version: "1.0",
      callRendererFunction: {
        functionCallId: "custom",
        callFunction: { "@call": "prefix", catalogId: catalog.id, args: { value: "hello" } },
      },
    },
    registry,
  );
  assert.match(JSON.stringify(response), /custom:hello/);
});
