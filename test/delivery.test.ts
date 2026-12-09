import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Session } from "../src/session.js";

const coffee = JSON.parse(readFileSync(new URL("../examples/coffee-order.json", import.meta.url), "utf8"));

interface Harness {
  session: Session;
  card: ReturnType<Session["card"]>;
  sent: Array<{ content: unknown; details?: Record<string, unknown> }>;
}

function harness(): Harness {
  const sent: Harness["sent"] = [];
  const session = new Session({
    appendEntry() {},
    sendMessage: (message: unknown) => sent.push(message as never),
  } as never);
  const result = session.present(coffee);
  const card = session.card(result);
  card.focused = true;
  card.render(96);
  return { session, card, sent };
}

const names = (f: Harness): string[] =>
  f.sent.map((entry) => (JSON.parse(entry.content as string) as { message: Record<string, any> }).message.action.name);

test("every dispatched action is delivered exactly once, in generation order", async () => {
  const f = harness();
  // Two commits back to back must not be merged by the transport layer.
  for (let index = 0; index < 3; index++) f.card.handleInput("\t");
  f.card.handleInput("\r"); // cancel
  await new Promise((resolve) => setTimeout(resolve, 0));
  f.card.handleInput("\t");
  f.card.handleInput("\r"); // confirm
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(names(f), ["cancel", "confirm"], "one message per action, in order");
  f.session.dispose();
});

test("a fast key-repeat is not rate limited away", async () => {
  const f = harness();
  for (let index = 0; index < 3; index++) f.card.handleInput("\t");
  // Eight presses inside one burst: every action is a User Action and none may
  // be dropped by a renderer-side rate limiter.
  for (let index = 0; index < 8; index++) f.card.handleInput("\r");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    names(f),
    Array.from({ length: 8 }, () => "cancel"),
    "no action is dropped",
  );
  f.session.dispose();
});

test("passive edits send nothing", async () => {
  const f = harness();
  f.card.handleInput("Ada");
  f.card.handleInput("\t");
  f.card.handleInput("\r");
  f.card.render(96);
  f.card.handleInput("\r");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(f.sent.length, 0);
  assert.equal(f.card.surface()!.dataModel.get("/name"), "Ada");
  f.session.dispose();
});
