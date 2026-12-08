import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";

const pi = { appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI;

for (const file of ["coffee-order", "release-checklist", "ask-user"]) {
  test(`example ${file} renders without warnings`, () => {
    const spec = JSON.parse(readFileSync(new URL(`../examples/${file}.json`, import.meta.url), "utf8")) as {
      title: string;
      messages: unknown[];
    };
    const session = new Session(pi);
    const result = session.present({ title: spec.title, messages: spec.messages });
    assert.deepEqual(result.warnings, []);
    assert.ok((result.text ?? "").length > 0);
    assert.ok(!(result.text ?? "").includes("unsupported component"));
    session.dispose();
    assert.deepEqual(session.surfaceIds(), []);
  });
}

test("coffee-order Input Enter submits the current name and keeps the surface alive", async () => {
  const sent: Array<{ content: string }> = [];
  const session = new Session({
    appendEntry() {},
    sendMessage: (message: { content: string }) => sent.push(message),
  } as unknown as ExtensionAPI);
  try {
    const spec = JSON.parse(readFileSync(new URL("../examples/coffee-order.json", import.meta.url), "utf8"));
    const result = session.present(spec);
    const card = session.card(result);
    card.render(80);
    card.handleInput("Ada");
    card.render(80);
    card.handleInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sent.length, 1);
    const payload = JSON.parse(sent[0]!.content);
    assert.equal(payload.message.action.name, "name-submitted");
    assert.deepEqual(payload.message.action.context, { name: "Ada" });
    assert.deepEqual(session.surfaceIds(), ["coffee-order"]);
  } finally {
    session.dispose();
  }
});
