import { z } from "zod";
import { Catalog, spec } from "@a2ui/web_core/catalog";
import { TUI_WIDGETS, type TuiComponentApi } from "./renderer.js";
import { CatalogRegistry } from "./registry.js";
import {
  ActionSchema,
  BASIC_FUNCTIONS,
  ChildListSchema,
  ChildSchema,
  CheckRuleSchema,
  DynamicStringSchema,
} from "@a2ui/web_core/v1_0";

/**
 * A Pi-TUI catalog: every component is backed by a `@earendil-works/pi-tui`
 * built-in, and every prop is either an A2UI Dynamic value or a pi-tui
 * constructor option. There is no Web Component, no HTML and no CSS here.
 */
export const TUI_CATALOG_ID = "urn:pi:a2ui:tui:v1";

/** Foreground theme tokens a surface may name. Raw ANSI and CSS are rejected. */
export const COLOR_TOKENS = [
  "text",
  "muted",
  "dim",
  "accent",
  "border",
  "borderAccent",
  "success",
  "warning",
  "error",
  "mdHeading",
  "mdLink",
  "mdCode",
  "toolTitle",
  "toolOutput",
] as const;

/** Background theme tokens a surface may name. */
export const BACKGROUND_TOKENS = [
  "selectedBg",
  "userMessageBg",
  "customMessageBg",
  "toolPendingBg",
  "toolSuccessBg",
  "toolErrorBg",
] as const;

const ColorSchema = z.enum(COLOR_TOKENS).optional();
const BackgroundSchema = z.enum(BACKGROUND_TOKENS).optional();
const AlignSchema = z.enum(["stretch", "start", "center", "end"]).optional();
const ChecksSchema = z.array(CheckRuleSchema).optional();
const SizeSchema = z.number().int().min(0).max(400).optional();

const ItemSchema = spec(
  z.object({
    label: DynamicStringSchema,
    value: z.string(),
    description: DynamicStringSchema.optional(),
  }),
  { closure: "additionalProperties" },
);

const SettingSchema = spec(
  z.object({
    id: z.string(),
    label: DynamicStringSchema,
    description: DynamicStringSchema.optional(),
    /** Data-model path the current value is read from and written back to. */
    path: z.string(),
    /** When present, Enter/Space cycles through these values. */
    values: z.array(z.string()).optional(),
  }),
  { closure: "additionalProperties" },
);

export const textApi = {
  name: "Text",
  schema: spec(
    z
      .object({
        text: DynamicStringSchema,
        variant: z.enum(["body", "caption", "heading"]).optional(),
        color: ColorSchema,
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
        underline: z.boolean().optional(),
        maxLines: SizeSchema,
        paddingX: SizeSchema,
        paddingY: SizeSchema,
        action: ActionSchema.optional(),
      })
      .strict()
      .describe("Plain or wrapped text with theme colors, padding and a line cap."),
    { mixins: [] },
  ),
};

export const markdownApi = {
  name: "Markdown",
  schema: spec(
    z
      .object({
        markdown: DynamicStringSchema,
        maxLines: SizeSchema,
        action: ActionSchema.optional(),
      })
      .strict()
      .describe("Themed Markdown with an optional line cap."),
    { mixins: [] },
  ),
};

export const boxApi = {
  name: "Box",
  schema: spec(
    z
      .object({
        child: ChildSchema,
        paddingX: SizeSchema,
        paddingY: SizeSchema,
        background: BackgroundSchema,
        border: z.boolean().optional(),
        action: ActionSchema.optional(),
      })
      .strict()
      .describe("Padded background panel with an optional border around a single child."),
    { mixins: [] },
  ),
};

export const vstackApi = {
  name: "VStack",
  schema: spec(
    z
      .object({
        children: ChildListSchema,
        gap: SizeSchema,
        align: AlignSchema,
      })
      .strict()
      .describe("Vertical stack; children are component ids or one repeat template."),
    { mixins: [] },
  ),
};

export const hstackApi = {
  name: "HStack",
  schema: spec(
    z
      .object({
        children: ChildListSchema,
        gap: SizeSchema,
        align: AlignSchema,
      })
      .strict()
      .describe("Horizontal row; children are component ids or one repeat template."),
    { mixins: [] },
  ),
};

export const spacerApi = {
  name: "Spacer",
  schema: spec(
    z
      .object({
        lines: SizeSchema,
      })
      .strict()
      .describe("Blank lines between siblings."),
    { mixins: [] },
  ),
};

export const inputApi = {
  name: "Input",
  schema: spec(
    z
      .object({
        "@checks": ChecksSchema,
        label: DynamicStringSchema.optional(),
        value: DynamicStringSchema,
        placeholder: DynamicStringSchema.optional(),
        prompt: DynamicStringSchema.optional(),
        /** Dispatched when the user presses Enter in this field. */
        submit: ActionSchema.optional(),
      })
      .strict()
      .describe("Single-line text field with a two-way value binding, optional checks and submit action."),
    { mixins: ["Checkable"] },
  ),
};

export const selectListApi = {
  name: "SelectList",
  schema: spec(
    z
      .object({
        options: z.array(ItemSchema),
        /** Bound selection: the `value` of the selected option. */
        value: DynamicStringSchema.optional(),
        maxVisible: z.number().int().min(1).max(40).optional(),
        /** Dispatched whenever the selection changes. */
        select: ActionSchema.optional(),
      })
      .strict()
      .describe("Vertical options with a two-way selected value; Enter may dispatch select."),
    { mixins: [] },
  ),
};

export const settingsListApi = {
  name: "SettingsList",
  schema: spec(
    z
      .object({
        items: z.array(SettingSchema),
        maxVisible: z.number().int().min(1).max(40).optional(),
        /** Dispatched whenever a setting changes. */
        change: ActionSchema.optional(),
      })
      .strict()
      .describe("Rows that read and write data-model paths; values cycle in place."),
    { mixins: [] },
  ),
};

export const loaderApi = {
  name: "Loader",
  schema: spec(
    z
      .object({
        message: DynamicStringSchema,
        frames: z.array(z.string()).max(32).optional(),
        intervalMs: z.number().int().min(50).max(5000).optional(),
      })
      .strict()
      .describe("Animated spinner with a message."),
    { mixins: [] },
  ),
};

export const imageApi = {
  name: "Image",
  schema: spec(
    z
      .object({
        /** `data:` URI or an absolute local file path. Remote URLs are not fetched. */
        src: DynamicStringSchema,
        alt: DynamicStringSchema,
        maxWidthCells: SizeSchema,
        maxHeightCells: SizeSchema,
        action: ActionSchema.optional(),
      })
      .strict()
      .describe("Inline image from a data: URI or absolute local path; Kitty/iTerm2 only."),
    { mixins: [] },
  ),
};

/**
 * Composition rules of the terminal catalog (`allowedParents` /
 * `allowedChildren`, A2UI v1.0 "Composition validation rules").
 *
 * Every component may be the surface root or a slot value of a container. A
 * container declares no `allowedChildren`, which the protocol reads as "any
 * component is allowed" — deliberately, because this host renders an unknown
 * component as a visible warning instead of rejecting the surface, and a closed
 * child list would fail that degradation. Leaves declare an empty
 * `allowedChildren`: they have no child property, so no placement can nest
 * anything under them. A placement these rules forbid is rejected with
 * `UNALLOWED_PARENT` / `UNALLOWED_CHILD`.
 */
const CONTAINER_TYPES = ["Box", "VStack", "HStack"] as const;

/** Parents any component accepts: the surface root container plus every slot. */
export const ALLOWED_PARENTS: readonly string[] = ["Surface", ...CONTAINER_TYPES];
/** A leaf has no child slot; the component schema (not this list) is the gate. */
const LEAF_CHILDREN: readonly string[] = [];

type ComponentApiWithoutWidget = Omit<TuiComponentApi, "widget">;

const container = <Api extends ComponentApiWithoutWidget>(
  api: Api,
  widget: TuiComponentApi["widget"],
): TuiComponentApi => ({
  ...api,
  widget,
  allowedParents: [...ALLOWED_PARENTS],
});
const leaf = <Api extends ComponentApiWithoutWidget>(api: Api, widget: TuiComponentApi["widget"]): TuiComponentApi => ({
  ...api,
  widget,
  allowedParents: [...ALLOWED_PARENTS],
  allowedChildren: [...LEAF_CHILDREN],
});

export const TUI_COMPONENT_APIS = [
  leaf(textApi, TUI_WIDGETS.Text),
  leaf(markdownApi, TUI_WIDGETS.Markdown),
  container(boxApi, TUI_WIDGETS.Box),
  container(vstackApi, TUI_WIDGETS.VStack),
  container(hstackApi, TUI_WIDGETS.HStack),
  leaf(spacerApi, TUI_WIDGETS.Spacer),
  leaf(inputApi, TUI_WIDGETS.Input),
  leaf(selectListApi, TUI_WIDGETS.SelectList),
  leaf(settingsListApi, TUI_WIDGETS.SettingsList),
  leaf(loaderApi, TUI_WIDGETS.Loader),
  leaf(imageApi, TUI_WIDGETS.Image),
] satisfies TuiComponentApi[];

export const COMPONENT_NAMES: readonly string[] = TUI_COMPONENT_APIS.map((api) => api.name);

export const CATALOG_INSTRUCTIONS = `# Pi terminal catalog

This catalog renders A2UI surfaces inside a terminal with pi-tui components only.
There is no browser, no HTML and no CSS: a surface is text, boxes, stacks and
interactive rows. Layout props are literal; content props accept A2UI Dynamic
values (\`{"@path": "/pointer"}\`, \`{"@call": "formatCurrency", "args": {...}}\`).

## Composition

- This listing gives one signature per component and function, in the form
  \`Input(value, @checks?, label?, placeholder?, submit?)\`: required props
  first, optional props after a \`?\`, followed by \`-> returnType\` for
  functions and a one-line description. Call \`list_a2ui_catalogs\` with
  \`includeSchemas: true\` only when you need the exact prop types, bindings,
  actions and validation rules for props you are about to use.
- Put exactly one root component on a surface. It is usually a \`VStack\` inside
  a \`Box\` so the panel has a background and padding.
- \`VStack\` and \`HStack\` take \`children\`: an array of component ids, or a
  template \`{"componentId": "row", "path": "/items"}\` to repeat a component once
  per array entry, with \`{"@path": "field"}\` inside the template resolving
  against that entry. Inside a template, \`{"@call": "@index"}\` is that
  entry's 0-based position (\`args: {"offset": n}\` shifts it). \`@index\` is a
  system function resolved by the renderer; it is not listed under \`functions\`
  and fails outside a template iteration.
- Widths are terminal columns; the card is at most 96 columns wide. Prefer short
  labels and let \`Text\` wrap.
- Use \`gap\` (0-2), \`paddingX\`/\`paddingY\` (0-2), \`Spacer\` and \`Box\` for spacing.

## Composition rules

- Each component's signature is followed by its \`allowedParents\`, and leaves
  also declare \`allowedChildren: []\`. Every component may be the surface root
  (parent \`"Surface"\`) or a slot value of \`Box\`, \`VStack\` or \`HStack\`;
  those containers declare no child restriction, so they hold any component
  (including an unknown one, which renders as a warning). A leaf has no child
  property, so a leaf can never be a container.
- A placement the declared rules forbid is rejected with \`UNALLOWED_PARENT\` or
  \`UNALLOWED_CHILD\`, naming the offending component ids, and the whole message
  batch is refused. The rules apply to \`updateComponents\` as well, walking the
  surface the batch would leave behind.

## One paint, then patches

- Paint a surface with a single \`createSurface\` message that inlines
  \`components\` and the initial \`dataModel\`; the renderer applies the data
  model first, so bindings resolve on the first paint. \`createSurface\` plus
  \`updateComponents\` plus \`updateDataModel\` for the same screen is three
  messages for one paint.
- \`updateComponents\` adds or updates components by id. To change one label or
  one row, send only that component; never re-send the whole tree. New ids are
  added and ids you omit stay as they are — but an id you do send is replaced in
  full, so repeat every prop it still needs (omitted props and \`@metadata\` are
  dropped, not merged). There is no per-component delete: remove the id from its
  parent's \`children\` instead.
- State belongs in the data model, read through bindings. A value that can change
  without a layout change is a \`{"@path": ...}\` binding, not a rewritten
  literal: send \`updateDataModel\` (or let the user edit the bound row) and the
  whole surface updates in place.
- Every component needs an id that is unique within its surface; ids are the
  patch unit and the handle used by actions (\`sourceComponentId\`). Ids follow
  UAX #31: \`user_card\` and \`userCard\` are valid, \`user-card\`, \`1st_item\`
  and \`user.card\` are not.

## Interaction

- \`Input\`, \`SelectList\` and \`SettingsList\` are interactive form rows. Their
  values are two-way data bindings: edits update the local data model and are
  sent to the agent with the next \`action\`, never on their own.
- Any component with an \`action\` becomes a focusable row; Enter dispatches it.
  A row of \`Text\` components with actions is the terminal equivalent of a
  button: put the verbs last, e.g. \`HStack\` of "Cancel" and "Create".
- \`Input.submit\`, \`SelectList.select\` and \`SettingsList.change\` are optional
  discrete actions: each fires its own message as a separate agent turn. Leave
  them out unless the agent must react to that specific gesture; a commit
  action carrying the data model is usually enough.
- Use \`@checks\` on \`Input\` (\`required\`, \`regex\`, \`length\`, \`numeric\`,
  \`email\`) to validate; the first failing message renders under the field.
- \`Image\` reads a \`data:\` URI or an absolute local path of at most 5 MB. Remote
  URLs are never fetched; state a local path or inline data instead.
- Cards do not automatically take keyboard focus. Ctrl+Alt+A (Ctrl+Option+A on
  macOS) opens and focuses the newest card with visible controls, or the newest
  card if none have controls. Tab/Shift+Tab move between interactive rows, Esc
  returns to the prompt, Ctrl+Q folds the card, and PgUp/PgDn page a tall card.
- Direct calls and codemode calls both mount an inline card; a
  nested call uses a durable UI-only entry, not a second agent message.

## Surface lifecycle

- You own each surface's business lifecycle. Reuse it with \`update_a2ui\`; send
  \`deleteSurface\` when its task is completed, cancelled or superseded.
- Surfaces have no count limit or automatic eviction. Folding a panel does not delete
  its surface; users control interaction, focus and folding, not business deletion.
- The Pi-internal \`a2ui-context\` message includes \`liveSurfaces\` (surfaceId
  and title) each turn, independently of \`sendDataModel\`. Use it to find surfaces
  to reuse or delete. Session cleanup releases resources without business deletion.

## Limits

These are transport-binding limits of the Pi terminal host, not A2UI protocol
rules: 1-128 messages per call, 64 KiB of JSON per call, nesting depth 32, and a
surface body paged at 40 rows. Never invent a limit not stated here.

## Not available
There is no \`Button\`, \`Card\`, \`Tabs\`, \`Modal\`, \`CheckBox\`, \`Slider\`,
\`DateTimeInput\`, \`ChoicePicker\`, \`Icon\`, \`Video\`, \`AudioPlayer\` or
\`Divider\` component in this catalog. Use \`SelectList\` for choices, a
\`VStack\` of \`Text\` rows for navigation, a \`Box\` with \`border\` instead of a
card, and separators made of \`Text\` with repeated characters. Unknown
components render a visible warning instead of breaking the surface.`;

export const tuiCatalog = new Catalog(
  TUI_CATALOG_ID,
  "1.0",
  TUI_COMPONENT_APIS,
  BASIC_FUNCTIONS,
  undefined,
  CATALOG_INSTRUCTIONS,
);

export const defaultRegistry = new CatalogRegistry([tuiCatalog], TUI_CATALOG_ID);
