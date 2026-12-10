---
name: a2ui
description: >-
  Collect real user input, choices, clarification or approval through an available A2UI renderer.
  Use whenever the agent needs a user decision before continuing, especially as an ask_user alternative:
  choosing options, resolving scope, filling fields, reviewing edits or approving an operation,
  even if the user did not request a UI. Not for ordinary answers, explanations, progress reports or decorative displays.
---

# Ask the user through A2UI

Use an interactive surface when you need the user to answer or act, not merely read a response. This replaces an `ask_user`-style question workflow; it does not register or assume a tool named `ask_user` exists.

Do not ask for facts you can discover yourself, or request a decision the user has already made. When a decision is needed and A2UI is available, actually present the question rather than only describing a UI or printing a numbered questionnaire.

## Discover the renderer

Find the A2UI tools through the host's tool discovery if they are not directly exposed, then call `list_a2ui_catalogs`. Ask for `includeSchemas: true` to get component, binding and action schemas; without it the listing is only a name-and-prop index. Choose an advertised catalog and use its schemas rather than an assumed component set or action-property name; the protocol and tool operations are portable, but the component catalog determines how to express the interaction.

If A2UI is unavailable or cannot render the question, use another available question mechanism or ask in plain text and wait. Never invent an unavailable `ask_user` call, then treat its failure as permission to choose an answer yourself.

## Construct valid parameters

When discovery advertises `express` in `inputFormats`, request `includeExpress: true` for official catalog-derived instructions. For nested layouts, prefer raw Express in the tool's `express` string, without sentinel tags or Markdown fences. Supply `surfaceId` when creating; choose exactly one of `express` or `messages`. The lean required-first index is not a positional Express contract: use the generated signatures or keyword arguments. The same explicit submission and wait-for-user rules apply to both formats.

For nontrivial JSON payloads, prefer codemode or an equivalent scripting tool when available. Parse a catalog-matched JSON example and adapt it, or build bindings, action contexts, components and messages in small named pieces. Reuse shared actions instead of repeating deep object literals. Moving one giant literal into a script does not prevent syntax errors.

When using JSON, pass `messages` as an actual array of objects, not a JSON string or an array of stringified messages. The tool wrapper handles transport serialization. Small direct calls remain appropriate; scripting is a construction aid, not a rendering requirement. See the [construction example](references/ask-user-patterns.md#constructing-the-reference-payload).

## Ask, wait, resume

1. **Identify the blocking decision.** State a concise question, distinguish the options and explain meaningful consequences. Use stable field/option identifiers and include an explicit way to cancel or defer. For consequential operations, show the exact target and effect being approved.
2. **Compose from the active catalog.** Bind editable values and explicitly wire submission/cancellation using the catalog's supported actions. Include the current answers and any request/version identifier needed to recognize the decision in the outbound context. A default may be preselected, but is not consent.
3. **Present or reuse.** Use `present_a2ui` for a new question and retain its returned surface identifier. Reuse it with `update_a2ui` for corrections or intermediate edits. Consult a host-provided live-surface inventory if available; do not assume a particular host metadata field exists.
4. **Stop gated work and wait.** Presenting returns before the user answers. End the turn and resume on a real user action; do not manufacture a selection, approval or completed task from a successful tool result. Local edits and navigation are not necessarily submission.
5. **Interpret the action.** Distinguish intermediate changes, submission, review requests and cancellation. Validate the submitted values and that any approval still refers to the current target/version. Use the actual answers, not the displayed defaults. Update the same surface if more input or correction is needed.
6. **Proceed only as authorized.** On a valid submission, perform the requested work and report what actually succeeded. On cancellation, do not perform the gated operation. On failure, keep the question available for correction or retry where useful.
7. **Finish the lifecycle.** Send `deleteSurface` through `update_a2ui` when the question is resolved, cancelled or superseded. Do not delete it merely because it was rendered or the user changed view/focus.

The renderer owns interaction instructions; do not hardcode terminal or browser controls into this workflow. Bind an explicit submission action wherever the user is meant to submit an answer.

## Choose a question pattern

For download preferences, implementation-scope clarification and publish/review/cancel approval, see [question patterns and examples](references/ask-user-patterns.md). Any runnable payload there is catalog-specific: inspect its catalog identifier and adapt it to the active catalog rather than assuming it is portable.
