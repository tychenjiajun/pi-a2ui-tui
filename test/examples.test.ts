import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";

const pi = { appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI;

for (const file of ["coffee-order", "release-checklist", "ask-user", "shipping-status"]) {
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

test("coffee-order keeps local edits off the wire until a commit action", async () => {
  const sent: Array<{ content: string }> = [];
  const session = new Session({
    appendEntry() {},
    sendMessage: (message: unknown) => sent.push(message as { content: string }),
  } as unknown as ExtensionAPI);
  try {
    const spec = JSON.parse(readFileSync(new URL("../examples/coffee-order.json", import.meta.url), "utf8"));
    const result = session.present(spec);
    const card = session.card(result);
    card.focused = true;
    card.render(80);

    // Typing and cycling the form are bindings, not User Actions (A2UI
    // "Agent synchronization"): they update the model and send nothing.
    card.handleInput("Jiajun");
    card.handleInput("\t");
    card.render(80);
    card.handleInput("\r");
    card.handleInput("\t");
    card.render(80);
    card.handleInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sent.length, 0, "local edits never start a turn");
    assert.equal(card.surface()!.dataModel.get("/name"), "Jiajun");
    assert.equal(card.surface()!.dataModel.get("/milk"), "oat");

    // The commit action carries the whole data model in its metadata.
    card.handleInput("\t");
    card.handleInput("\t");
    card.render(80);
    card.handleInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sent.length, 1);
    const payload = JSON.parse(sent[0]!.content);
    assert.equal(payload.message.action.name, "confirm");
    assert.deepEqual(payload.metadata.a2uiRendererDataModel.surfaces["coffee-order"], {
      name: "Jiajun",
      size: "m",
      milk: "oat",
      syrup: "none",
    });
    assert.deepEqual(session.surfaceIds(), ["coffee-order"]);
  } finally {
    session.dispose();
  }
});
