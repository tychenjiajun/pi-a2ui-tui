import { Text } from "@earendil-works/pi-tui";
// In an installed provider use: import { ... } from "pi-a2ui-tui/api".
import {
  createA2uiExtension,
  defineTuiCatalog,
  TUI_COMPONENT_APIS,
  tuiCatalog,
  z,
  spec,
  DynamicNumberSchema,
  DynamicStringSchema,
  asString,
  bindingValue,
  type Props,
  type TuiComponentApi,
} from "../src/api.js";

const gauge: TuiComponentApi = {
  name: "Gauge",
  schema: spec(z.object({ label: DynamicStringSchema, value: DynamicNumberSchema }).strict(), { mixins: [] }),
  widget: {
    create: (_context, node) => {
      let props: Props = {};
      return {
        node,
        interactive: false,
        top: 0,
        update(next) {
          props = next;
        },
        render(width) {
          const raw = bindingValue(props.value);
          const value = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0;
          const filled = Math.round(value / 10);
          return new Text(
            `${asString(props.label)} [${"█".repeat(filled)}${"░".repeat(10 - filled)}] ${value}%`,
            0,
            0,
          ).render(width);
        },
        invalidate() {},
        // Release timers/subscriptions here if your widget creates them.
        dispose() {},
      };
    },
  },
};

export const gaugeCatalog = defineTuiCatalog({
  id: "urn:example:a2ui:gauges:v1",
  components: [...TUI_COMPONENT_APIS, gauge],
  instructions: `${tuiCatalog.instructions}\n\nGauge displays a label and a DynamicNumber value clamped to 0–100. It is read-only.`,
});

// Load this file INSTEAD OF index.ts / the default installed extension.
export default createA2uiExtension({ catalogs: [gaugeCatalog] });
