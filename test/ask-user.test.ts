import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";

const spec = JSON.parse(readFileSync(new URL("../examples/ask-user.json", import.meta.url), "utf8"));

function question(t: TestContext) {
  const sent: Array<{ message: { content: string }; options: { deliverAs: string; triggerTurn: boolean } }> = [];
  const session = new Session({
    appendEntry() {},
    sendMessage: (message: { content: string }, options: { deliverAs: string; triggerTurn: boolean }) => {
      sent.push({ message, options });
    },
  } as unknown as ExtensionAPI);
  t.after(() => session.dispose());
  const result = session.present(spec);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  const card = session.card(result);
  card.focused = true;
  card.render(96);
  const chooseFallback = () => {
    card.handleInput("\u001b[B");
    card.render(96);
    card.handleInput("\r");
    card.render(96);
    assert.equal(card.surface()!.dataModel.get("/scope"), "add_fallback");
  };
  return { sent, session, result, card, chooseFallback };
}

test("rendering an ask-user question and changing a selection do not submit or approve it", async (t) => {
  const f = question(t);
  assert.equal(f.card.surface()!.dataModel.get("/scope"), "mirror_only");
  assert.equal(f.sent.length, 0, "a preselected default is not an answer");
  f.chooseFallback();
  f.card.handleInput("\u001b");
  f.card.handleInput("\u0011");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(f.sent.length, 0, "selection, leaving focus and folding are not submission");
  assert.deepEqual(f.session.surfaceIds(), [f.result.surfaceId]);
});

for (const via of ["notes submit", "confirm action"]) {
  test(`ask-user ${via} sends the actual decision as an asynchronous follow-up`, async (t) => {
    const f = question(t);
    f.chooseFallback();
    f.card.handleInput("\t");
    f.card.render(96);
    f.card.handleInput("Keep the existing engine first.");
    f.card.render(96);
    if (via === "confirm action") {
      f.card.handleInput("\t");
      f.card.handleInput("\t");
      f.card.render(96);
    }
    f.card.handleInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(f.sent.length, 1);
    const payload = JSON.parse(f.sent[0]!.message.content);
    assert.equal(payload.message.action.name, "decision-submitted");
    assert.deepEqual(payload.message.action.context, {
      requestId: "scope-v1",
      scope: "add_fallback",
      notes: "Keep the existing engine first.",
    });
    assert.equal(payload.metadata, undefined, "the answer does not require data-model sync");
    assert.deepEqual(f.sent[0]!.options, { deliverAs: "followUp", triggerTurn: true });
    assert.deepEqual(f.session.surfaceIds(), [f.result.surfaceId], "only the agent ends the business lifecycle");

    f.session.update(f.result.surfaceId, [{ version: "1.0", deleteSurface: { surfaceId: f.result.surfaceId } }]);
    assert.deepEqual(f.session.surfaceIds(), []);
  });
}

test("ask-user cancellation is distinct from submission and identifies the request", async (t) => {
  const f = question(t);
  f.card.handleInput("\t");
  f.card.handleInput("\t");
  f.card.render(96);
  f.card.handleInput("\r");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(f.sent.length, 1);
  const payload = JSON.parse(f.sent[0]!.message.content);
  assert.equal(payload.message.action.name, "decision-cancelled");
  assert.deepEqual(payload.message.action.context, { requestId: "scope-v1" });
  assert.deepEqual(f.session.surfaceIds(), [f.result.surfaceId]);
  f.session.update(f.result.surfaceId, [{ version: "1.0", deleteSurface: { surfaceId: f.result.surfaceId } }]);
  assert.deepEqual(f.session.surfaceIds(), []);
});
