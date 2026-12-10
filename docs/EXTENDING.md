# Custom catalogs, components, and rendering environments

## Two extension levels

1. **JSON catalog configuration** defines schemas and maps components to already-installed terminal widgets. It never loads or executes code.
2. **Trusted Pi providers** supply genuinely new widget and function implementations. They run with Pi's full process permissions, just like any other extension.

An A2UI surface remains data only. Agent-supplied JSON cannot install a widget, import a module, or execute source code.

## Project and global JSON configuration

Configuration is read at `session_start`, before restoring surfaces:

- Global: `<getAgentDir()>/a2ui/config.json`, normally `~/.pi/agent/a2ui/config.json`.
- Project: `<ctx.cwd>/.pi/a2ui/config.json`, **only when `ctx.isProjectTrusted()` is true**.

`getAgentDir()` honors Pi's configured agent directory. SDK embeddings can pass `agentDir` to the extension factory. No configuration means the original built-in catalog remains the default.

A directory containing only `.pi/a2ui` may not trigger Pi's built-in trust prompt. Untrusted project configuration is skipped with a warning: review it, use `/trust` to save your decision, then restart Pi. Automated runs can use Pi's explicit per-run trust decision for a reviewed project; this extension never grants project trust itself.

Copy the contents of [`examples/custom-catalog-config/`](../examples/custom-catalog-config/) into either `a2ui` directory:

```text
.pi/a2ui/
  config.json
  catalogs/notices.json
```

```json
{
  "catalogs": [
    {
      "file": "catalogs/notices.json",
      "extends": "urn:pi:a2ui:tui:v1",
      "widgets": { "Notice": "Text" }
    }
  ],
  "defaultCatalogId": "urn:example:a2ui:notices:v1"
}
```

The catalog document is standard A2UI v1.0 component schema JSON:

```json
{
  "protocolVersion": "1.0",
  "catalogId": "urn:example:a2ui:notices:v1",
  "instructions": "Use Notice for short messages; it has no form controls.",
  "components": {
    "Notice": {
      "type": "object",
      "properties": {
        "component": { "const": "Notice" },
        "text": { "$ref": "common_types.json#/$defs/DynamicString" }
      },
      "required": ["component", "text"]
    }
  }
}
```

`Notice` uses the base catalog's `Text` widget and must supply props that widget understands. A schema alone does not implement rendering or translate prop names. Same-name mappings can be omitted: a component named `Text` automatically reuses `Text` from `extends`.

Rules:

- Global entries load before project entries, in declared order. `extends` may refer to a previously registered trusted-provider or JSON catalog.
- A project's `defaultCatalogId` takes precedence over the global default. Defaults must name a registered catalog.
- Replacing an existing non-built-in catalog requires `"replace": true`. Duplicate IDs within one file are errors even with this flag. The built-in catalog cannot be replaced.
- Every component must have an installed widget mapping. Incomplete catalogs fail before advertisement or restoration.
- JSON catalogs inherit executable functions from `extends`; omit the document's `functions`. For new executable functions use a trusted provider. Published schemas include the actual inherited functions.
- Files must be JSON, no larger than 64 KiB each, and referenced relative to the configuration's `a2ui` directory. Absolute paths, escapes, symlink escapes, remote schema references, and executable module entries are rejected. Nothing is fetched from a catalog URL.
- Invalid configuration fails closed: tools report a configuration error rather than silently substituting another catalog. Fix the file and start/reload the session.

`list_a2ui_catalogs` returns every installed catalog, the configured default, and current interaction availability. Without `includeSchemas` each catalog is an index of one-line signatures (required props, then optional props marked `?`, plus a description); `includeSchemas: true` returns the catalog-shaped document: full JSON Schemas, an `x-props` name index, `$schema`, and the referenced standard types bundled into `$defs`. References keep the protocol's canonical `common_types.json#/$defs/...` form; resolve one by dropping the document name and looking the type up in `$defs`. `createSurface.catalogId` may name any advertised catalog; omitting it selects the configured default. Components can select another registered catalog with `@catalogId`.

## Trusted custom widgets

Use Pi's existing loader rather than placing arbitrary executable files under `a2ui`:

```text
.pi/extensions/company-a2ui/index.ts          # trusted project
~/.pi/agent/extensions/company-a2ui/index.ts  # global
```

For distributed providers, install their Pi package normally. Declare `pi-a2ui-tui` and other non-host runtime dependencies in the provider package's `dependencies`.

**Load the provider instead of the default A2UI extension**, not alongside it. Exactly one factory owns `present_a2ui`, `update_a2ui`, `list_a2ui_catalogs`, and `call_a2ui_renderer`. Combine multiple providers' catalogs in that factory's `catalogs` array.

```ts
import { createA2uiExtension, defineTuiCatalog, TUI_COMPONENT_APIS, tuiCatalog } from "pi-a2ui-tui/api";
import { companyWidget } from "./company-widget.js";

const company = defineTuiCatalog({
  id: "urn:company:a2ui:terminal:v1",
  components: [...TUI_COMPONENT_APIS, companyWidget],
  instructions: `${tuiCatalog.instructions}\nCompanyWidget: explain its props and interaction here.`,
});

export default createA2uiExtension({
  catalogs: [company],
  defaultCatalogId: company.id,
});
```

A component API may also declare the A2UI v1.0 composition rules, which the renderer then enforces on every `createSurface`/`updateComponents` batch:

```ts
const companyWidget = {
  name: "CompanyWidget",
  schema: companyWidgetSchema,
  widget: companyWidgetDefinition,
  allowedParents: ["Surface", "Box", "VStack", "HStack"],
  allowedChildren: [],
};
```

An illegal placement is rejected with `UNALLOWED_PARENT` or `UNALLOWED_CHILD`, the message naming both component ids, and the batch is refused. Omitting a field means "no restriction". Declare `allowedChildren` only when you want that rejection: the built-in containers omit it so an unknown component degrades to a visible warning, and `allowedChildren: []` on a leaf is descriptive — the schema is the gate, since a leaf has no child property. Validation walks the surface the batch would leave behind, so it catches a bad placement on the first paint and on later updates alike.

A complete runnable provider is [`examples/custom-catalog.ts`](../examples/custom-catalog.ts), adding a data-bound `Gauge` component:

```sh
# From this checkout, with the default extension not also loaded:
pi -e ./examples/custom-catalog.ts
```

Ask the agent to discover catalogs and present a Gauge with `label: "Progress"` and `value: 70` using catalog `urn:example:a2ui:gauges:v1`.

### Schema compatibility

The project uses **Zod 3.25.76** throughout to match the A2UI 0.17 SDK. Import `z` from `pi-a2ui-tui/api` when defining terminal components and functions, or from `pi-a2ui-tui/core` for renderer-neutral catalogs. These exports share the SDK's Zod dependency; do not mix Zod 4 schemas with A2UI schemas.

The SDK's Zod 3 dependency still triggers [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); no patched Zod 3 release is available. Removing it requires an upstream A2UI SDK migration, not a forced Zod 4 override.

### Component contract

The public `TuiComponentApi` keeps `name`, A2UI/Zod `schema`, and `widget` together. The SDK resolves the component's catalog identity before its widget is selected; identical component names in different catalogs do not collide.

A `WidgetDefinition` provides:

- `create(context, node)`: construct a `NodeWidget` for one resolved instance.
- Optional `interactive(props)`: accessibility semantics. Default: whether `props.action` is callable. Match the widget's actual `interactive` property.
- Optional `inputHints(props)`: help shown for the focused control.
- Optional `children(props)`: custom child traversal for diagnostics/accessibility/reconciliation. By default all resolved component-valued slots are discovered recursively, not just `child` and `children`.

A `NodeWidget` provides `node`, `top`, `interactive`, `render(width)`, and `invalidate()`. It can also provide `update(props)`, `handleInput(data)`, `activate()`, `setFocused(bool)`, and `dispose()`.

Lifecycle and safety:

- A widget instance is retained by the SDK's `instanceId`, not merely the source component ID. `update` receives current resolved props before rendering.
- A2UI bindings are not always plain literals. Use exported `asString`, `bindingValue`, and `writable` helpers. `asString` sanitizes terminal text; do not render untrusted values as raw ANSI.
- Decode untrusted images with exported `imageSource(source)`: it accepts a `data:` URI or an absolute local image file within the `MAX_IMAGE_BYTES` (5 MB) budget and returns `undefined` for anything else, including unreadable paths, so a custom image widget cannot throw on the render path.
- Dispatch user actions through `context.host.onAction(node, action)` so the outbound protocol remains in effect. Every dispatched action is delivered exactly once, in order; never drop, merge or reorder them in an adapter. Write edits through the binding setter, then invalidate the host.
- Layout widgets construct children with `context.build(child)` and maintain child `top` positions for focus/mouse handling. Use the public `childNodes` helper for resolved slots.
- Return lines that fit the supplied terminal width. Preserve Pi's cursor-marker/focus contract when wrapping editable controls.
- Implement `dispose` for timers, subscriptions and external resources. Removed instances are reconciled on surface updates even while their card is folded. Hidden but still-present nodes retain their instances. The session disposes all remaining widgets when it ends.
- Function implementations default to the built-in catalog functions. Pass `functions` explicitly to add/replace them; preserve SDK caller/user-activation restrictions. Functions used in bindings should be pure and safe to evaluate again during restoration.

Factory options are `catalogs`, `defaultCatalogId`, `loadConfig` (default true), and optional `agentDir` for SDK embeddings. Use `loadConfig: false` for a fully programmatic registry.

## Persistence and compatibility

A single session registry drives validation, resolution, catalog discovery, functions, snapshots and capabilities. Capability caches are scoped to registry identity. Catalog selection is fixed for a live session; configuration is re-read on session startup/reload, not on every redraw.

Snapshots preserve the original default catalog and per-component catalog identities. A missing catalog produces a restoration diagnostic; there is no fallback to a similarly named built-in component.

Catalog IDs are compatibility contracts. Give incompatible schema/behavior changes a new versioned ID and keep old implementations installed when restoring old sessions matters. Do not mutate a registered SDK `Catalog` in place. Automatic catalog migrations and JavaScript widget-state restoration are not provided.

## Renderer-neutral tools and custom hosts

All four tool definitions and executions are shared through `pi-a2ui-tui/tools`. This entry imports no terminal backend, widgets, default catalog or Pi UI runtime. Its Pi dependency is type-only; registration needs only `registerTool`.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerA2uiTools } from "pi-a2ui-tui/tools";
import { createMyBackend } from "./backend.js";

export default function (pi: ExtensionAPI) {
  const backend = createMyBackend(pi); // your A2uiBackend implementation
  registerA2uiTools(pi, backend);
  // Install your host's lifecycle, persistence and action transport here.
}
```

`A2uiBackend` is independent of SDK catalogs and widget frameworks. Implement these operations:

| Method         | Request                   | Result                                                                                                                         |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `present`      | `{ title, messages }`     | Surface ID/title, renderer ID, interaction availability, optional diagnostics/text                                             |
| `update`       | `{ surfaceId, messages }` | Deletion status, renderer ID, interaction availability, optional diagnostics/text                                              |
| `listCatalogs` | `{ includeSchemas }`      | Catalog documents or compact name/prop indexes, default ID, composition instructions, renderer ID and interaction availability |
| `callRenderer` | `{ message }`             | A2UI renderer-function response envelope                                                                                       |

Every method receives a second `{ toolCallId, signal? }` argument and may return synchronously or asynchronously. An already-aborted call is rejected before reaching the backend. In-flight cancellation is forwarded through the signal; the backend must actually cancel its transport/work and clean up any accepted remote resources. The shared layer cannot undo remote side effects.

The tool names, parameter shapes and success/error envelopes are the same for every backend. Component payloads remain **catalog-specific**: portable tools do not imply a universal component set. The backend validates protocol/catalog semantics; the shared schemas enforce message objects rather than stringified JSON. Throw `A2uiInputError` for structured protocol error fields, or an ordinary Error for a generic tool failure.

`renderer` is an arbitrary backend identifier, not an enum limited to `tui`/`text`. `interactive` must reflect whether a real user-event channel is available. Optional JSON-only `hostDetails` on present/update results are passed to tool details, not agent-visible content, for host-specific view references. No card ID is required by the tool contract.

Registration installs **only the tools**. It does not install shortcuts, transcript renderers, persistence, session restoration, hidden context, or user-action transport. Those are host responsibilities. Optional transcript callbacks can be passed as the third argument; only `renderShell`, `renderCall` and `renderResult` are copied, never schemas or execution. The exported `guardA2uiToolConflicts` can be called from the host's `session_start` handler to detect competing tool owners.

The packaged `createA2uiExtension` remains the **terminal-host factory**: it composes `registerA2uiTools` with `TuiBackend`, terminal presentation and Pi lifecycle hooks. Non-terminal hosts should import `/tools` directly, not the default entry or the terminal convenience `/api` entry.

A complete non-terminal example is [`examples/headless-backend.ts`](../examples/headless-backend.ts). Its `LabelBackend` uses ordinary SDK schemas and the neutral core, with no terminal widgets. It implements all four tools and intentionally reports non-interactive static text. It is ephemeral, with no persistence or user-event transport:

```sh
# Load instead of the default extension:
pi -e ./examples/headless-backend.ts
```

This is an architectural example, not a browser client. A browser/native backend can implement the same contract without changing any agent tool calls.

## Express adapter

The packaged terminal host enables Express automatically. Other hosts remain JSON-only unless they pass an `A2uiExpressAdapter` as the fourth argument to `registerA2uiTools`. The backend contract is unchanged: `present` and `update` still receive only wire `messages`, never DSL source.

For a single-catalog backend using a shared `CatalogRegistry`:

```ts
import { registerA2uiTools } from "pi-a2ui-tui/tools";
import { createExpressAdapter, decompileExpress } from "pi-a2ui-tui/core";

const express = createExpressAdapter({ registry }); // The backend uses this same registry.
registerA2uiTools(pi, backend, {}, express);

// Optional export/debugging: converts one surface's wire messages to raw source.
const source = decompileExpress(messages, registry);
```

For reloadable or multi-catalog hosts, use `registry: () => currentRegistry` and provide `catalogForSurface(surfaceId)`, which returns the existing surface's default catalog ID or throws for an unknown surface. This resolver is host-owned, not a new required `A2uiBackend` method. It keeps updates and restored surfaces on their original catalog; conflicting `catalogId` overrides are rejected. Without a resolver, a single-catalog adapter falls back to its registry default (or the request's explicit selection).

Discovery adds `inputFormats` and optionally `expressInstructions` when `includeExpress: true` is requested. Instructions combine a tool-specific raw-source contract with `ExpressPromptGenerator.generateCatalogInstructions()` from `@a2ui/agent`. Do not treat the legacy required-first lean signatures as positional Express signatures. Do not copy the SDK's conversational sentinel-tag or dummy-action instructions into tool arguments: optional actions remain optional, and user-decision gating is unchanged.

Express requests supply exactly one of `express` or `messages`; creation additionally requires `surfaceId`, with optional `catalogId`. The adapter compiles only against the selected catalog, bounds source bytes and syntax nesting before compilation, checks every resulting message's target, then sends it through the same wire validation and runtime as JSON. Root assignments in updates are compiled as updates, not new surfaces. Deletion goes through `update_a2ui`; standalone surface-less RPC belongs to `call_a2ui_renderer`. The adapter does not execute functions or apply partial compiler results.

Source and compiled wire payloads use the existing 64 KiB UTF-8 / nesting-32 / 128-message binding limits. `INVALID_EXPRESS` errors identify `#/express` and preserve SDK correction help and source locations where available (`line` is one-based, `column` zero-based). Persistence and restoration remain wire-only, including locally edited data. `decompileExpress(messages, registry, catalogId?)` infers a creation message's catalog; pass the catalog explicitly for custom-catalog update-only exports.

See [the headless example](../examples/headless-backend.ts), which opts into Express without loading terminal widgets. The public adapter is synchronous today, but the interface permits asynchronous adapters and carries the tool-call ID and abort signal. Streaming, free-form assistant-output parsing, and a separate SDK `RendererState` mirror are intentionally not installed.

## Other rendering environments

`pi-a2ui-tui/core` exports `CatalogRegistry`, `SurfaceRuntime`, and processing/snapshot helpers without importing Pi or terminal widgets. It is a renderer-neutral **Node/TypeScript runtime**, not a browser bundle or a web server. Use it through Pi's TypeScript loader or a compatible transpiler such as tsx.

A host can construct a registry from ordinary SDK catalogs, construct a `SurfaceRuntime`, consume its resolved `rootNode` and `dataModel`, observe invalidation, apply ordered updates, and forward outbound messages. Invalidation tracks local binding writes and asynchronously settled expressions; disposal stops those subscriptions. The core also exports SDK `getValue`/`effect` and the generic `childNodes` traversal helper. The terminal `Surface` is one presentation adapter over this runtime; terminal line rendering and keyboard handling no longer live in the runtime.

The default terminal host still has only two presentations; other `/tools` backends choose their own renderer IDs and behavior:

| Environment        | Presentation         | Interactive |
| ------------------ | -------------------- | ----------- |
| TUI                | Inline terminal card | Yes         |
| print / JSON / RPC | Static text snapshot | No          |

Discovery and present/update results expose `renderer` and `interactive`. Turn context includes the same information in **Pi-specific** `a2uiHost`; it is not an extension to the standard A2UI capabilities schema. In text mode, ask in plain text and wait for an explicit answer instead of waiting for a UI action.

A browser/desktop adapter still needs its own catalog implementations, mounting lifecycle, and authenticated surface/action transport with reconnect and state synchronization. No such transport is started here. Do not attempt to send terminal component factories through Pi's RPC `setWidget`: that API only supports text arrays remotely. Protocol portability does not make every terminal catalog portable to another renderer.
