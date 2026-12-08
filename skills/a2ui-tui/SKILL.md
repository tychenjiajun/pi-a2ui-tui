---
name: a2ui-tui
description: Compose A2UI v1.0 surfaces for the pi-a2ui-tui extension in the Pi terminal. Use when a task asks to show a form, picker, status panel or any interactive UI in the terminal, when calling present_a2ui/update_a2ui, or when choosing components from urn:pi:a2ui:tui:v1.
---

# Composing A2UI surfaces for the Pi terminal

`pi-a2ui-tui` renders A2UI v1.0 surfaces with pi-tui built-in components. There is no browser and no HTML: a surface is JSON, and anything the terminal cannot express is rejected visibly instead of faked.

## Before composing

Call `list_a2ui_catalogs` (and pass `includeSchemas: true` when prop names matter). The catalog is `urn:pi:a2ui:tui:v1`, not the A2UI Basic Catalog.

Available components: `Text`, `Markdown`, `Box`, `VStack`, `HStack`, `Spacer`, `Input`, `SelectList`, `SettingsList`, `Loader`, `Image`.

Not available: `Button`, `Card`, `Tabs`, `Modal`, `CheckBox`, `Slider`, `DateTimeInput`, `ChoicePicker`, `Icon`, `Video`, `AudioPlayer`, `Divider`. Do not emit them; they render as `⚠ unsupported component: X` and appear in the tool result's `warnings`.

## Shape of a call

```
present_a2ui({
  title: "Coffee order",
  messages: [
    { version: "1.0", createSurface: {
        surfaceId: "coffee-order",
        catalogId: "urn:pi:a2ui:tui:v1",
        components: [...],
        dataModel: { name: "", size: "m" }
    }},
    { version: "1.0", updateComponents: { surfaceId: "coffee-order", components: [...] } }
  ]
})
```

`catalogId` may be omitted; it is filled in. Any other catalog id is rejected.

Direct calls and codemode calls both display interactive inline cards. Inside codemode, use `await tools.present_a2ui(args)` normally; nested results mount a durable UI-only card without adding an LLM message or triggering another turn. Parse example JSON rather than reconstructing a large messages array by hand.

## Layout idioms

- One root component per surface. `Box` (border/padding/background) wrapping a `VStack` is the standard panel.
- `VStack`/`HStack` take `children`: ids, or a template `{ "componentId": "row", "path": "/items" }` to repeat a component per array entry. Inside a template `{ "@path": "field" }` resolves against that entry.
- Terminal width is scarce: the card is at most 96 columns and the body pages at 40 rows. Prefer one idea per row.
- Spacing: `gap` 0–2, `paddingX`/`paddingY` 0–2, `Spacer`, `Box.border`.
- Headings: `Text` with `variant: "heading"`; secondary text with `variant: "caption"`; long prose with `Markdown`.
- Colors are theme tokens only: `text`, `muted`, `dim`, `accent`, `success`, `warning`, `error`, `border`, `borderAccent`, `mdHeading`, `mdLink`, `mdCode`, `toolTitle`, `toolOutput`. Backgrounds: `selectedBg`, `userMessageBg`, `customMessageBg`, `toolPendingBg`, `toolSuccessBg`, `toolErrorBg`.

## Interaction

- `Input`, `SelectList`, `SettingsList` are interactive; bind their value with `{ "@path": "/field" }`.
- Any component with an `action` becomes a focusable row. Build buttons as `HStack` of `Text` rows carrying actions, verbs last:

```json
{ "id": "actions", "component": "HStack", "gap": 2, "children": ["cancel", "confirm"] },
{ "id": "cancel", "component": "Text", "text": "Cancel", "color": "muted", "action": { "event": { "name": "cancel" } } },
{ "id": "confirm", "component": "Text", "text": "Create", "color": "accent", "bold": true, "action": { "event": { "name": "create" } } }
```

- Actions start a follow-up turn; the surface stays alive. Include the values you need in `context` with `@path` bindings, e.g. `{ "event": { "name": "create", "context": { "name": { "@path": "/name" } } } }`.
- Explain how to focus the UI: `Ctrl+Alt+A` (`Ctrl+Option+A` on macOS) opens and focuses the newest surface; it does not automatically take focus when created. `Esc` returns to the prompt; `Ctrl+Q` folds the card. Mouse focus is available in fullscreen mode.
- `Input.submit`, `SelectList.select`, `SettingsList.change` fire on their own keys. An Input does not implicitly submit its surface on Enter: declare `submit` if you expect a response, e.g. `{ "event": { "name": "name-submitted", "context": { "name": { "@path": "/name" } } } }`. Usually only one of them plus the action rows is needed.
- Validation: `@checks` on `Input` with `required`, `regex`, `length`, `numeric`, `email`; the first failure renders under the field and blocks nothing automatically — check it in your action context.
- Dynamic text: `{ "@call": "formatString", "args": { "value": "Total: ${/total}" } }`, plus `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, `and`, `or`, `not`.
- `openUrl` does not open anything; the URL is shown as a notification.
- A function the catalog does not implement is sent to you as `callAgentFunction`; answer it with an `agentFunctionResponse` in `update_a2ui` and the binding settles. Keep such calls out of passive bindings unless you can answer promptly.
- `@accessibility`: `{ "hidden": true }` removes a component and its subtree from the surface and from focus order; `label`/`description` give the row an accessible name; `live` (`polite`/`assertive`) announces changed text.

## Reading tool results

Successful results may carry `warnings` (unsupported components) and `errors` (renderer evaluation failures with `code`, `message`, `surfaceId`, sometimes `path`). An `EXPRESSION_ERROR` almost always means a bad `@path`, an unknown function name, or a function that needs a user gesture in a passive binding; fix the binding instead of re-presenting. Validation failures are returned as `{ status: "error", code, surfaceId?, path?, message }` — `VALIDATION_FAILED` points at the JSON Pointer that failed.

## Updating instead of re-presenting

Use `update_a2ui` for anything after the first draw: change the data model, replace a subtree, or `deleteSurface` when done. Re-presenting the same surface id fails.

```json
{ "version": "1.0", "updateDataModel": { "surfaceId": "coffee-order", "value": { "name": "Ada" } } }
{ "version": "1.0", "updateComponents": { "surfaceId": "coffee-order", "components": [ ... ] } }
```

## Owning the surface lifecycle

You own each surface's business lifecycle. There is no surface-count limit or automatic eviction, so explicitly send `deleteSurface` via `update_a2ui` when the task is completed, cancelled or superseded. Reuse an existing surface for ongoing work instead of creating duplicates.

The Pi-internal `a2ui-context` message includes `liveSurfaces: [{ surfaceId, title }]` every turn, even for surfaces without `sendDataModel`. Consult this list after context compaction to find surfaces to reuse or delete.

Users control interaction, focus and folding; folding a card or pressing Esc does not delete its surface or cancel its task. A Cancel action reaches you as an event: handle the cancellation and send `deleteSurface` if the task is finished. Session cleanup releases runtime resources without recording a business deletion; undeleted surfaces can be restored.

```json
{ "version": "1.0", "deleteSurface": { "surfaceId": "coffee-order" } }
```

## Limits

128 messages per call, 64 KiB per call, 40 rows per page, actions rate limited to 5 per 500 ms burst.

## When the terminal is not the right medium

Do not build a fake chart, image gallery or multi-tab app out of text rows. If the content needs pixels, say so in prose, or use `Image` with a `data:` URI or an absolute local path (Kitty/iTerm2 terminals only; remote URLs are not fetched).
