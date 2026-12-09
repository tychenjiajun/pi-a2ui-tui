import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { TuiBackend } from "../src/tui-backend.js";
import { Session } from "../src/session.js";
import { LIMITS, MAX_BODY_ROWS, MAX_MESSAGES, MAX_RESULT_BYTES, MAX_RESULT_DEPTH } from "../src/protocol.js";

const pi = { appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI;

test("binding limits are advertised instead of discovered by rejection", () => {
  const backend = new TuiBackend(new Session(pi));
  const listing = backend.listCatalogs({ includeSchemas: false }, {} as never);
  assert.deepEqual(listing.limits, LIMITS, "list_a2ui_catalogs exposes the transport limits");
  assert.equal(LIMITS.messagesPerCall, MAX_MESSAGES);
  assert.equal(LIMITS.requestBytes, MAX_RESULT_BYTES);
  assert.equal(LIMITS.nestingDepth, MAX_RESULT_DEPTH);
  assert.equal(LIMITS.bodyRowsPerPage, MAX_BODY_ROWS);
});

test("catalog instructions state the image source rule and the limits policy", () => {
  const backend = new TuiBackend(new Session(pi));
  const instructions = backend.listCatalogs({ includeSchemas: false }, {} as never).instructions ?? "";
  assert.match(instructions, /Remote\s+URLs are never fetched/);
  assert.match(instructions, /absolute local path/);
  assert.match(instructions, /1-128 messages per call/);
  assert.match(instructions, /not A2UI protocol\s+rules/);
});

test("a remote Image.src is rejected with an actionable error", () => {
  const session = new Session(pi);
  try {
    assert.throws(
      () =>
        session.present({
          title: "Bad image",
          messages: [
            {
              version: "1.0",
              createSurface: {
                surfaceId: "img",
                catalogId: "urn:pi:a2ui:tui:v1",
                components: [{ id: "root", component: "Image", src: "https://example.com/a.png", alt: "A" }],
              },
            },
          ],
        }),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, "UNSUPPORTED_A2UI");
        assert.match(error.message, /data: URI or an absolute local path/);
        return true;
      },
    );
    assert.deepEqual(session.surfaceIds(), [], "the surface is never created");
  } finally {
    session.dispose();
  }
});

test("image sources that this binding can read are accepted", () => {
  const session = new Session(pi);
  try {
    const result = session.present({
      title: "Local image",
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "img",
            catalogId: "urn:pi:a2ui:tui:v1",
            components: [{ id: "root", component: "Image", src: "/tmp/does-not-exist.png", alt: "A" }],
          },
        },
      ],
    });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(session.surfaceIds(), ["img"]);
  } finally {
    session.dispose();
  }
});
