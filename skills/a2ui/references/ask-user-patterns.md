# User-decision patterns

These cases generalize question attempts from previous Pi sessions. In those attempts, `ask_user` was unavailable. The lesson is to collect a real answer through available tools—not to invent that tool or silently replace an unanswered question with a default. No session-specific project names, URLs or destination identifiers are needed here.

## 1. Download preferences

**Blocking question:** Which output does the user want?

Offer stable choices such as `merged_video`, `audio_only` and `separate_streams`, with an optional destination or other preferences if those are genuinely undecided. A recommended option can be preselected. Submit the selected identifier and related values together; only then begin the download.

If the user already specified the format and destination, do not ask again. Rendering the preference form, changing an option or losing focus is not submission.

## 2. Implementation scope

**Blocking question:** Does the change affect only the download source, add a fallback engine, or replace the current implementation?

Make the consequences explicit:

| Stable choice    | Meaning                                                   |
| ---------------- | --------------------------------------------------------- |
| `mirror_only`    | Change the model download host; keep the current engine.  |
| `add_fallback`   | Keep the engine and add a portable fallback where needed. |
| `replace_engine` | Replace the current engine and its default behavior.      |

An optional notes field lets the user qualify a choice. Wait for a submitted decision before making scope-dependent edits; an intermediate selection is not approval to edit.

## 3. Publish or overwrite approval

**Blocking question:** May the agent publish this exact draft to this exact destination?

Show the destination, whether content will be created or overwritten, and enough preview/diff to identify the proposed change. Offer `publish`, `review_or_edit` and `cancel` actions. Bind a draft/version identifier into the submitted context so an old approval cannot authorize a different revision.

- `publish`: validate the current draft and target, then perform the approved publication.
- `review_or_edit`: show or revise the draft, keep the interaction alive, and request fresh approval if the approved content changes.
- `cancel`: do not publish; resolve and delete the question surface.

A render-success result or preselected `publish` value is not permission. Keep the surface available for retry or correction if publishing fails.

## Runnable reference: Pi terminal catalog

[Implementation-scope question](../../../examples/ask-user.json) implements the second pattern with the Pi terminal catalog (`urn:pi:a2ui:tui:v1`). It is **not a universal A2UI payload**. Use it only when that catalog is advertised; otherwise compose an equivalent interaction from the active renderer's schemas.

The example has a local scope selector, optional notes, and explicit Confirm/Cancel actions. Its initial selection is not an answer: only `decision-submitted` commits the selected values, while `decision-cancelled` aborts the question. The notes field has a submission action as another explicit commit path. Both events include `requestId`; the submission also includes `scope` and `notes`.

The [coffee-order form](../../../examples/coffee-order.json) and [release checklist](../../../examples/release-checklist.json) are additional references for the same terminal catalog, not components to assume in another renderer.

### Constructing the reference payload

Prefer parsing a working, catalog-matched example over manually reproducing its nested JSON. If composing from scratch, declare bindings and shared action contexts first, then components, then the messages array. Do not replace one giant tool argument with one equally large, fragile JavaScript literal.

After confirming that the terminal catalog is advertised, this codemode script adapts the reference with a shared submission action. The file path assumes the repository root as the working directory; in an installed package, resolve the linked JSON file relative to this reference. Choose an unused surface identifier for a new question; update an existing question instead of presenting it again.

```js
const args = JSON.parse(await tools.read({ path: "examples/ask-user.json" }));
const surface = args.messages[0].createSurface;
const bind = (path) => ({ "@path": path });
const context = Object.fromEntries(["requestId", "scope", "notes"].map((key) => [key, bind(`/${key}`)]));
const submitted = { event: { name: "decision-submitted", context } };

surface.surfaceId = "implementation-scope-built";
surface.dataModel.requestId = "scope-v2";
surface.components.find((node) => node.id === "notes").submit = submitted;
surface.components.find((node) => node.id === "confirm").action = submitted;

text(await tools.present_a2ui(args));
```

`args.messages` is still an array of objects. Do not pass `JSON.stringify(args.messages)` or stringify its elements. If a message is rejected as “not an object,” inspect the value's shape rather than changing the protocol version or catalog without evidence. Small direct calls are fine; codemode is optional, and both paths render the same UI.
