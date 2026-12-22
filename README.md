# pi-a2ui-tui — A2UI for the Pi coding agent

**pi-a2ui-tui** is a Pi extension that renders [A2UI v1.0](https://a2ui.org/) forms, approval cards, and read-only status panels directly in the terminal, without a browser.

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/LICENSE)
[![npm version](https://img.shields.io/npm/v/pi-a2ui-tui)](https://www.npmjs.com/package/pi-a2ui-tui)
[![npm downloads](https://img.shields.io/npm/dm/pi-a2ui-tui)](https://www.npmjs.com/package/pi-a2ui-tui)
[![Pi extension](https://img.shields.io/badge/Pi-extension-7c3aed)](https://pi.dev/docs/latest/packages)
[![Pi package](https://img.shields.io/badge/Pi-package-7c3aed)](https://pi.dev/docs/latest/packages)

[中文文档](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/README.zh-CN.md) · [Pi Gallery](https://pi.dev/packages/pi-a2ui-tui) · [Pi package docs](https://pi.dev/docs/latest/packages) · [Report an issue](https://github.com/tychenjiajun/pi-a2ui-tui/issues)

## Install the Pi A2UI extension

Install from GitHub now:

```bash
pi install git:github.com/tychenjiajun/pi-a2ui-tui
```

After the first npm release, use `pi install npm:pi-a2ui-tui`.

Requires Node.js **22.19.0+** and Pi **1.11.0+**. To try a checkout, run `pnpm install` and `pi -e ./index.ts` from its root (development uses pnpm **12.30.1**).

![pi-a2ui-tui: native A2UI forms and read-only cards in the Pi terminal](https://raw.githubusercontent.com/tychenjiajun/pi-a2ui-tui/main/assets/preview.png)

## Demo: from a chat question to an interactive terminal form

**Before:** the agent asks for a name and size, and you type both into chat. **After:** edit the coffee-order form with the keyboard and press **Place order** to send the selection; a separate shipping-status card can update without taking focus.

![Animated walkthrough: plain-text coffee-order prompt, A2UI form, and read-only shipping status](https://raw.githubusercontent.com/tychenjiajun/pi-a2ui-tui/main/assets/demo.gif)

The extension activates its four A2UI tools when a session starts. It keeps the protocol tool names (`present_a2ui`, `update_a2ui`, `list_a2ui_catalogs`, `call_a2ui_renderer`); if another A2UI extension already registered them, this one disables its tools for the session and warns instead of silently overriding.

## Optional user-decision skill

The package includes the renderer-agnostic [a2ui skill](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/SKILL.md). It helps the agent collect real user input, choices, clarification or approval—an asynchronous `ask_user`-style workflow, even when the user did not explicitly request a UI. Ordinary answers and progress reports stay as text. The skill discovers the active catalog rather than assuming terminal components or host metadata.

Presenting is not answering: the agent must wait for an actual submitted decision before doing gated work. A displayed default is not consent. Tool schemas, essential guidance and the live catalog work without loading the skill.

Package installation exports both the extension and its skill. To test both from this checkout (`-e` alone loads only the extension file):

```bash
pi -e ./index.ts --skill ./skills/a2ui
```

Try a natural decision request, without explicitly asking for UI:

```text
Before editing, ask me whether to change only the model download host,
add a portable engine fallback, or replace the existing engine.
Let me add optional constraints and wait for my decision before changing files.
```

See [question patterns](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/references/ask-user-patterns.md) for download preferences, scope clarification and publish/review/cancel approval. The runnable [ask-user example](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/ask-user.json) targets this extension's terminal catalog; it is not a universal A2UI payload.

For nested layouts, use Express when discovery advertises it. For complex JSON parameters, prefer codemode when available: parse a matching example or assemble small reusable objects. `messages` must be an array of message objects, not stringified JSON. Small direct calls remain supported. The [construction recipe](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/references/ask-user-patterns.md#constructing-the-reference-payload) is exercised by the real-codemode integration tests.

## A2UI Express and JSON input

The terminal host accepts both wire JSON and [A2UI Express](https://a2ui.org/concepts/inference-formats/), compiled by the official `@a2ui/agent` SDK. Discovery reports `inputFormats`; request `list_a2ui_catalogs({ includeExpress: true })` for catalog-derived Express signatures and instructions. The default required-first index is a JSON discovery aid, **not** the positional Express contract. Keyword arguments avoid order ambiguity.

For example, through codemode:

```js
text(
  await tools.present_a2ui({
    title: "Confirm your name",
    surfaceId: "name-confirm",
    express: `
$/name = ""
root = VStack([
  Input(value=$/name, label="Name", checks=[?required],
        submit=Event("confirm", {name: $/name})),
  Text("Cancel", action=Event("cancel"))
])`,
  }),
);
```

Use `update_a2ui({ surfaceId: "name-confirm", express: '$/name="Ada"' })` to update data, assign `root` to change the existing layout, or send `express: 'deleteSurface("name-confirm")'` to delete it. Rendering or prefilling is still not a submitted answer.

- Supply exactly one of `messages` or `express`. Express is a raw source string, without `<a2ui>` tags or Markdown fences.
- Express creation requires `surfaceId`; optional `catalogId` selects one registered catalog. Updates automatically use the live surface's catalog and cannot switch it.
- Each call targets one surface. The tool supplies surface/update context; omit `surface(...)` headers. Surface-less RPC still uses `call_a2ui_renderer`.
- Source and compiled output are bounded: 64 KiB UTF-8, source/JSON nesting 32, and at most 128 compiled messages. Strings and comments do not count toward source nesting.
- Compilation errors return `INVALID_EXPRESS`, `path: "#/express"`, and SDK `help`, `line` (one-based) and `column` (zero-based) when available. Failed compilation never applies partial output.
- Only standard wire messages are persisted. `decompileExpress` from `pi-a2ui-tui/core` converts wire examples back into raw Express; see the [adapter API](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/EXTENDING.md#express-adapter).

## A2UI terminal component catalog

By default, `list_a2ui_catalogs` returns `urn:pi:a2ui:tui:v1`. User/provider catalogs are listed alongside it. Without `includeSchemas` a catalog is an index of one-line signatures — `Input(value, @checks?, label?, placeholder?, prompt?, submit?)` — plus a description and the component's `allowedParents`/`allowedChildren`, the compact constructor form an A2UI skill generator advertises instead of a JSON Schema. Pass `includeSchemas: true` for the catalog-shaped document: the full JSON Schemas, the `x-props` name index per component, `$schema`, and the standard-type definitions the catalog references derived from the Core SDK and bundled into `$defs`. Component references keep the protocol's canonical `common_types.json#/$defs/...` form, so a reader resolves one by dropping the document name and looking the type up in `$defs` — nothing needs fetching. The built-in catalog contains:

| Component           | pi-tui              | Notes                                                                                                       |
| ------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Text`              | `Text`              | plain or wrapped text; `variant`, `color` (theme token), `bold`, `italic`, `underline`, `maxLines`, padding |
| `Markdown`          | `Markdown`          | themed Markdown with optional `maxLines`                                                                    |
| `Box`               | `Box`               | `paddingX/Y`, `background` (theme token), `border`, one `child`                                             |
| `VStack` / `HStack` | `VStack` / `HStack` | `children` (static ids or `{componentId, path}` template), `gap`, `align`                                   |
| `Spacer`            | `Spacer`            | blank `lines`                                                                                               |
| `Input`             | `Input`             | two-way `value` binding, `label`, `placeholder`, `submit` action, `@checks`                                 |
| `SelectList`        | `SelectList`        | `options`, two-way `value` binding, `select` action                                                         |
| `SettingsList`      | `SettingsList`      | `items` with per-item `path`, `change` action                                                               |
| `Loader`            | `Loader`            | animated `message` (static text outside the TUI)                                                            |
| `Image`             | `Image`             | `data:` URI or absolute local path; Kitty/iTerm2 only                                                       |

The built-in catalog deliberately has **no** `Button`, `Card`, `Tabs`, `Modal`, `CheckBox`, `Slider`, `DateTimeInput`, `ChoicePicker`, `Icon`, `Video`, `AudioPlayer` or `Divider`. pi-tui has no such primitive, and pretending otherwise would be a fake UI. A JSON surface using an unknown component renders a visible `⚠ unsupported component: X` line and reports the name in the tool result instead of failing. Express rejects names absent from its selected catalog at compilation.

This is an A2UI **protocol client with a Pi-specific catalog**, not an implementation of the A2UI Basic Catalog. A `createSurface` may select any registered catalog; unregistered catalog IDs are rejected with an actionable error.

## Custom catalogs and components

- **JSON definitions:** load catalog schemas and installed-widget mappings from `~/.pi/agent/a2ui/config.json` or a trusted project's `.pi/a2ui/config.json`. Project settings take precedence; replacements must be explicit.
- **New widget implementations:** use `defineTuiCatalog` and `createA2uiExtension` from `pi-a2ui-tui/api` in a normal trusted Pi extension. Load that provider instead of the default extension so the A2UI tools have one owner.
- **Other hosts:** `registerA2uiTools(pi, backend)` from `pi-a2ui-tui/tools` registers the same four tools against any `A2uiBackend`, without loading terminal widgets. `pi-a2ui-tui/core` supplies an optional renderer-neutral Node runtime. Interactive browser/desktop rendering still requires that host's adapter and transport.

See the [extension guide](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/EXTENDING.md), [JSON configuration example](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/custom-catalog-config/config.json), [runnable Gauge provider](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/custom-catalog.ts), and [independent headless backend](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/headless-backend.ts).

## Protocol conformance (v1.0)

The protocol layer is the official [`@a2ui/web_core`](https://www.npmjs.com/package/@a2ui/web_core) Core SDK; this extension adds transport, surface lifecycle and the terminal renderer. Express compilation, signature generation and decompilation use the official [`@a2ui/agent`](https://www.npmjs.com/package/@a2ui/agent) Agent SDK; protocol mechanics are not re-implemented:

- **Envelopes** — `createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`, `callRendererFunction`, `agentFunctionResponse`, all validated by the SDK's v1.0 schemas. Progressive rendering buffers components until `root` arrives; a surface reports `Waiting for the surface root…` until then.
- **Data binding** — JSON Pointers, relative paths in collection scopes, `@index`, `${…}` interpolation (`formatString`), protocol type conversion, two-way input writes that create missing paths, and upsert/`null`-delete `updateDataModel` semantics.
- **Renderer logic** — `@checks` with `ValidationResult`/`DynamicBoolean` coercion; local function actions; `allowedCallers` and `requiresUserActivation` boundaries. A function the catalog does not implement is routed to the agent as `callAgentFunction`, and its `agentFunctionResponse` settles the binding.
- **Renderer-to-agent messages** — `action` (resolved `userMessage` and `context`, ISO 8601 timestamp), `callAgentFunction`, a `rendererFunctionResponse` for every `callRendererFunction`, and `error`.
- **Capabilities and sync** — `a2uiRendererCapabilities` comes from `getRendererCapabilities` over the live catalog, and `a2uiRendererDataModel` from `getRendererDataModel`, so the advertised catalog ids cannot drift from the rendered catalog; catalog documents are served by `list_a2ui_catalogs`.
- **Metadata** — surface and component `metadata.extensions`, UAX #31 validation, and the SDK accessor pattern (`metadata`, `setExtension`, `removeExtension`, `onMetadataChanged`). Unknown extension keys are accepted and ignored.
- **Errors** — protocol codes with JSON Pointer paths: `VALIDATION_FAILED`, `UNALLOWED_PARENT`/`UNALLOWED_CHILD`, `INTEGRITY_ERROR`, `CATALOG_NOT_FOUND`, `EXPRESSION_ERROR`, `EXECUTION_ERROR`, `INVALID_FUNCTION_CALL`. Tool results use the standard error shape (`code`, `surfaceId`, `path`, `message`), and renderer evaluation failures appear in the tool result's `errors` plus the card.
- **Accessibility** — `@accessibility.hidden` removes a subtree and its focus stops, `label`/`description` are exposed to the host, `live: polite|assertive` announces changed text, and labels are inferred from visible content when none are declared. Hiding the focused control moves focus to the surviving control at the same position rather than restarting at the first one.

Catalog compatibility is explicit: the renderer implements its registered catalogs, not an assumed A2UI Basic Catalog.

## Keyboard controls and focus

Everything happens in one inline card per surface. A muted, wrapping footer explains how to focus it and switch controls; while focused, it also shows the current control's keys (including whether Input Enter has a submit action). Help stays outside the paged body.

- Cards do not automatically take keyboard focus. `Ctrl+Alt+A` (`Ctrl+Option+A` on macOS) opens and focuses the newest card with visible controls, or the newest card if none have controls. Clicking the body focuses that card in fullscreen mode.
- `Tab` / `Shift+Tab` move between interactive rows (`Input`, `SelectList`, `SettingsList`, and any component carrying an `action`).
- `Enter` activates the focused action row or fires an Input's explicit `submit` action. An Input without `submit` does nothing on Enter; there is no implicit whole-surface submit. `Space` works on action-only rows.
- `Esc` returns the keyboard to the prompt without destroying the surface.
- `Ctrl+Q` folds the card and returns focus to the prompt; use `Ctrl+Alt+A` to open and focus a card again.
- Focus is host policy, not A2UI: it only ever moves into a card on request, and leaving (or losing) a card always hands the keyboard back to the prompt editor — never to another card, never to nothing. `deleteSurface` blurs the card and leaves an inert tombstone line, so a deleted surface cannot swallow the next keystrokes.
- `PgUp` / `PgDn` page a surface taller than 40 rows.
- `/a2ui-guidance` (optionally `on` or `off`) is the one command that shows or hides that footer and the fold hint; the header, body and page position stay visible.

Value edits write straight into the A2UI data model. `@checks` (`required`, `regex`, `length`, `numeric`, `email`) re-evaluate on every edit and the first failure renders under its field. An `action` — an event or a local function call — starts an agent turn; the surface survives it.

## Surfaces and limits

- The agent owns each surface's business lifecycle: create it, reuse it with `update_a2ui`, and send `deleteSurface` when completed, cancelled or superseded. There is no surface-count limit or automatic eviction.
- Users interact with, focus and fold cards; folding or leaving a card does not delete its surface. The Pi-internal `a2ui-context` message lists all `liveSurfaces` (`surfaceId`, `title`) each turn so the agent can manage them.
- A `present_a2ui`/`update_a2ui` call accepts 1–128 protocol messages, ≤ 64 KiB of JSON per call, nesting depth 32. These are Pi transport limits, not A2UI rules — the protocol fixes no numeric bounds — so `list_a2ui_catalogs` advertises them as `limits` and the catalog instructions repeat them.
- A rendered body is capped at **40 rows** per page (display only; the surface and its data model stay complete).
- `deleteSurface` records a business deletion and releases resources. Session switch, fork, tree navigation and shutdown only release runtime resources; all undeleted surfaces can be rebuilt from the selected branch's snapshots.
- Every action is delivered exactly once, in the order it was generated: `present_a2ui` replies, `confirm`-style commits and renderer function replies are never merged, dropped or reordered. Each one is a separate follow-up turn, so surfaces that make every keystroke an action cost a turn per keystroke — bind passive edits to the data model instead (see the [A2UI specification](https://a2ui.org/specification/v1.0-a2ui/#renderer-to-agent-updates): _passive data changes do not trigger a network request on their own_).

## Persistence

Each surface is persisted as a compact `createSurface` snapshot: resolved components plus the current data model, including local edits at every turn boundary. `sendDataModel: true` additionally shares the model with the agent in turn context and outbound action metadata; `liveSurfaces` is included regardless of this setting. There is no JavaScript heap to restore — only data. `deleteSurface` records a tombstone so deleted surfaces stay deleted after restore.

## Not TUI mode

In `print`, `json` and `rpc` modes there is no card, so `present_a2ui` renders the surface once to plain text and returns it in the tool result. Discovery and present/update results report `renderer: "text", interactive: false`; turn context includes Pi-specific `a2uiHost` with the same information. No UI action can arrive in these modes: ask in plain text and wait for an explicit answer instead. A browser/RPC client needs a separate rendering and action bridge; this package does not start one.

## Remote and untrusted content

`Image` accepts `data:` URIs and absolute local image paths up to 5 MB only. A literal remote `src` is rejected at the tool boundary (`UNSUPPORTED_A2UI`) rather than silently degraded; a remote value that only appears at runtime through a binding renders as `[image: alt]`. `openUrl` never opens anything: the URL is surfaced as a notification. All strings are terminal-sanitized (ANSI, bidi and other control characters removed) before rendering.

## Manual smoke test

From this checkout, run `pi -e ./index.ts` in an interactive terminal (install dependencies with `pnpm install` first). Load the extension only once. Restart Pi after changes when testing with `-e`.

Ask the agent:

```text
Call list_a2ui_catalogs, then use codemode to read and JSON.parse
examples/coffee-order.json and call tools.present_a2ui with that object.
Render the actual UI, not Markdown or a JSON listing.

This is a demo; do not place a real order.
Name, size and extras are local edits: do not expect a message for them.
On confirm, summarize the selected values from the data model and send
deleteSurface; on cancel, send deleteSurface.
```

Edit the fields locally, then pick a verb: **confirm** is the only message the example sends, and its metadata carries the whole data model. Press **Ctrl+Alt+A** (**Ctrl+Option+A** on macOS) to focus the card, **Tab/Shift+Tab** to move between rows, **Esc** to return to the prompt, and **Ctrl+Q** to fold without deleting. Use a fresh session or delete the old `coffee-order` surface before presenting the example again.

To test a display-only card, leave the coffee form open and ask the agent to present [`examples/shipping-status.json`](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/shipping-status.json) the same way. Its status can update without taking focus. From the prompt, `Ctrl+Alt+A` still takes you to the coffee form.

## FAQ

### Can Pi render A2UI without a browser?

Yes. This extension renders natively with `pi-tui`; it does not launch Chromium or run agent-supplied JavaScript. It supports both A2UI v1.0 wire JSON and A2UI Express input.

### Can an A2UI surface be display-only in Pi?

Yes. The [shipping-status example](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/shipping-status.json) displays tracking information and updates through data binding without buttons or actions. It stays visible without taking keyboard focus from an interactive form.

### How do I focus an A2UI form in Pi?

Press **Ctrl+Alt+A** (**Ctrl+Option+A** on macOS) to focus the newest card with visible controls; use **Tab** and **Shift+Tab** to move among controls. Press **Esc** to return to the prompt. If no card has controls, the shortcut opens the newest card for reading and paging.

### Do Basic Catalog examples from the web run unchanged?

Not necessarily. A2UI defines the message format; each renderer implements a catalog. Use this extension's terminal catalog or a trusted custom catalog, and replace unsupported web-only components when adapting an example.

### Does the Pi A2UI extension work in print, JSON, or RPC mode?

It returns a plain-text rendering in those modes, without accepting user actions. Use interactive Pi TUI mode for forms and approvals, or provide a separate renderer and action bridge.

## Development

```bash
pnpm install
pnpm test        # node:test via tsx
pnpm typecheck
pnpm lint
```

- [docs/A2UI-TUI-ARCHITECTURE.md](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/A2UI-TUI-ARCHITECTURE.md) — layers, state, limits
- [examples](https://github.com/tychenjiajun/pi-a2ui-tui/tree/main/examples) — complete surfaces as JSON
- [skills/a2ui](https://github.com/tychenjiajun/pi-a2ui-tui/tree/main/skills/a2ui) — catalog-driven user-decision workflow for agents

## License

MIT. See [NOTICE](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/NOTICE) for the A2UI protocol dependency.
