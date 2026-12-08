import assert from "node:assert/strict";
import test from "node:test";
import { A2uiInputError, plainBlock, normalizeJson, terminalText } from "../src/protocol.js";

test("normalizeJson bounds size and depth", () => {
  assert.deepEqual(normalizeJson('{"a":1}', "x"), { a: 1 });
  assert.throws(() => normalizeJson("{oops", "x"), A2uiInputError);
  assert.throws(() => normalizeJson("\u0000", "x"), A2uiInputError);
  let nested: unknown = 1;
  for (let index = 0; index < 40; index++) nested = [nested];
  assert.throws(() => normalizeJson(JSON.stringify(nested), "x"), /maximum nesting depth/);
  assert.throws(() => normalizeJson(JSON.stringify({ big: "x".repeat(70 * 1024) }), "x"), /64 KiB/);
});

test("terminalText removes control characters and bidi overrides", () => {
  assert.equal(terminalText("a\u001b[31mb\u202e"), "ab ");
  assert.equal(terminalText("line\nbreak"), "line break");
});

test("plainBlock strips ANSI and cursor markers but keeps line breaks", () => {
  const text = "one\u001b[31m\u001b_pi:fc\u0007two\u001b_pi:/fc\u0007\nthree";
  assert.equal(plainBlock(text), "onetwo\nthree");
});
