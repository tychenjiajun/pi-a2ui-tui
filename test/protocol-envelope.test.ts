import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Session } from "../src/session.js";
import { A2uiInputError } from "../src/protocol.js";

function fakePi(entries: Array<{ type: string; customType?: string; data?: unknown }> = []): ExtensionAPI {
  return {
    appendEntry: (customType: string, data: unknown) => {
      entries.push({ type: "custom", customType, data });
      return String(entries.length);
    },
    sendMessage: () => {},
  } as unknown as ExtensionAPI;
}

function present(session: Session, create: Record<string, unknown>, extra: unknown[] = []): void {
  session.present({
    title: "Conformance",
    messages: [{ version: "1.0", createSurface: create }, ...extra],
  });
}

function create(components: Array<Record<string, unknown>>, rest: Record<string, unknown> = {}) {
  return {
    surfaceId: "s1",
    catalogId: "urn:pi:a2ui:tui:v1",
    components,
    ...rest,
  };
}

function render(session: Session, surfaceId = "s1"): string {
  return session["surfaces"].get(surfaceId)!.render(80).join("\n");
}

function codeOf(fn: () => unknown): { code?: string; path?: string } {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof A2uiInputError, `expected A2uiInputError, got ${String(error)}`);
    return { code: error.code, path: error.path };
  }
  assert.fail("expected the call to fail");
}

test("createSurface applies dataModel before components resolve", () => {
  const session = new Session(fakePi());
  present(
    session,
    create([{ id: "root", component: "Text", text: { "@path": "/name" } }], { dataModel: { name: "Ada" } }),
  );
  assert.match(render(session), /Ada/);
  session.dispose();
});

test("a surface renders a placeholder until root arrives, then renders progressively", () => {
  const session = new Session(fakePi());
  present(
    session,
    create([
      { id: "title", component: "Text", text: "hello" },
      { id: "root", component: "VStack", children: ["title"] },
    ]),
  );
  assert.match(render(session), /hello/);

  present(session, {
    surfaceId: "s2",
    catalogId: "urn:pi:a2ui:tui:v1",
    components: [{ id: "title", component: "Text", text: "orphan" }],
  });
  assert.match(render(session, "s2"), /Waiting for the surface root/);
  session.update("s2", [
    {
      version: "1.0",
      updateComponents: { surfaceId: "s2", components: [{ id: "root", component: "VStack", children: ["title"] }] },
    },
  ]);
  assert.match(render(session, "s2"), /orphan/);
  session.dispose();
});

test("updateDataModel upserts, deletes with null and replaces the whole model", () => {
  const session = new Session(fakePi());
  present(session, create([{ id: "root", component: "Text", text: { "@path": "/user/name" } }], { dataModel: {} }));
  session.update("s1", [{ version: "1.0", updateDataModel: { surfaceId: "s1", path: "/user/name", value: "Ada" } }]);
  assert.match(render(session), /Ada/);
  session.update("s1", [{ version: "1.0", updateDataModel: { surfaceId: "s1", path: "/user/name", value: null } }]);
  assert.doesNotMatch(render(session), /Ada/);
  session.update("s1", [{ version: "1.0", updateDataModel: { surfaceId: "s1", value: { user: { name: "Grace" } } } }]);
  assert.match(render(session), /Grace/);
  session.dispose();
});

test("deleteSurface removes the surface and frees its id for reuse", () => {
  const session = new Session(fakePi());
  present(session, create([{ id: "root", component: "Text", text: "one" }]));
  session.update("s1", [{ version: "1.0", deleteSurface: { surfaceId: "s1" } }]);
  assert.deepEqual(session.surfaceIds(), []);
  present(session, create([{ id: "root", component: "Text", text: "two" }]));
  assert.deepEqual(session.surfaceIds(), ["s1"]);
  assert.match(render(session), /two/);
  session.dispose();
});

test("a duplicate surfaceId reports INTEGRITY_ERROR", () => {
  const session = new Session(fakePi());
  present(session, create([{ id: "root", component: "Text", text: "one" }]));
  assert.equal(
    codeOf(() => present(session, create([{ id: "root", component: "Text", text: "two" }]))).code,
    "INTEGRITY_ERROR",
  );
  session.dispose();
});

test("updates to an unknown surface report INTEGRITY_ERROR", () => {
  const session = new Session(fakePi());
  assert.equal(
    codeOf(() => session.update("nope", [{ version: "1.0", updateDataModel: { surfaceId: "nope", value: 1 } }])).code,
    "INTEGRITY_ERROR",
  );
  session.dispose();
});

test("the Surface container cannot be redefined by updateComponents", () => {
  const session = new Session(fakePi());
  present(session, create([{ id: "root", component: "Text", text: "one" }]));
  const result = codeOf(() =>
    session.update("s1", [
      {
        version: "1.0",
        updateComponents: { surfaceId: "s1", components: [{ id: "root", component: "Surface", child: "root" }] },
      },
    ]),
  );
  assert.equal(result.code, "VALIDATION_FAILED");
  assert.equal(result.path, "/components/0");
  session.dispose();
});

test("invalid component props report a JSON pointer path", () => {
  const session = new Session(fakePi());
  present(session, create([{ id: "root", component: "Text", text: "one" }]));
  const result = codeOf(() =>
    session.update("s1", [
      {
        version: "1.0",
        updateComponents: { surfaceId: "s1", components: [{ id: "root", component: "Text", text: 42 }] },
      },
    ]),
  );
  assert.equal(result.code, "VALIDATION_FAILED");
  assert.equal(result.path, "/components/0/text");
  session.dispose();
});

test("a component naming an unknown catalog is rejected", () => {
  const session = new Session(fakePi());
  const result = codeOf(() =>
    present(session, create([{ id: "root", component: "Text", text: "one", "@catalogId": "urn:acme:other" }])),
  );
  assert.equal(result.code, "CATALOG_NOT_FOUND");
  session.dispose();
});

test("surface and component metadata extensions survive a snapshot", () => {
  const entries: Array<{ type: string; customType?: string; data?: unknown }> = [];
  const session = new Session(fakePi(entries));
  present(
    session,
    create([{ id: "root", component: "Text", text: "one", "@metadata": { extensions: { com_acme_tag: 7 } } }], {
      metadata: { extensions: { com_acme_audit: { who: "agent" } } },
    }),
  );
  const surface = session["surfaces"].get("s1")!;
  surface.setExtension("com_acme_flag", true);
  assert.deepEqual(
    { ...surface.metadata?.extensions },
    {
      com_acme_audit: { who: "agent" },
      com_acme_flag: true,
    },
  );
  const state = surface.snapshot();
  const snapshot = (state[0] as Record<string, any>).createSurface;
  assert.deepEqual(snapshot.metadata.extensions, { com_acme_audit: { who: "agent" }, com_acme_flag: true });
  assert.deepEqual(snapshot.components[0]["@metadata"].extensions, { com_acme_tag: 7 });
  session.dispose();
});

test("an invalid extension identifier is rejected", () => {
  const session = new Session(fakePi());
  const result = codeOf(() =>
    present(
      session,
      create([{ id: "root", component: "Text", text: "one" }], { metadata: { extensions: { "bad-name": 1 } } }),
    ),
  );
  assert.equal(result.code, "VALIDATION_FAILED");
  session.dispose();
});

test("an invalid component metadata extension identifier is rejected", () => {
  const session = new Session(fakePi());
  const result = codeOf(() =>
    present(
      session,
      create([{ id: "root", component: "Text", text: "one", "@metadata": { extensions: { "bad-name": 1 } } }]),
    ),
  );
  assert.equal(result.code, "VALIDATION_FAILED");
  session.dispose();
});

test("envelopes must be v1.0 and carry exactly one message key", () => {
  const session = new Session(fakePi());
  assert.equal(
    codeOf(() =>
      session.present({
        title: "x",
        messages: [{ version: "0.9", createSurface: { surfaceId: "s1", catalogId: "urn:pi:a2ui:tui:v1" } }],
      }),
    ).code,
    "UNSUPPORTED_A2UI",
  );
  assert.equal(
    codeOf(() =>
      session.present({
        title: "x",
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId: "s1", catalogId: "urn:pi:a2ui:tui:v1" },
            deleteSurface: { surfaceId: "s1" },
          },
        ],
      }),
    ).code,
    "UNSUPPORTED_A2UI",
  );
  session.dispose();
});

test("callRendererFunction and agentFunctionResponse are valid updates", () => {
  const session = new Session(fakePi());
  present(
    session,
    create([{ id: "root", component: "Text", text: { "@path": "/name" } }], { dataModel: { name: "Ada" } }),
  );
  session.update("s1", [
    {
      version: "1.0",
      callRendererFunction: {
        surfaceId: "s1",
        functionCallId: "cf-1",
        callFunction: { "@call": "formatString", catalogId: "urn:pi:a2ui:tui:v1", args: { value: "Hi" } },
      },
    },
    { version: "1.0", agentFunctionResponse: { functionCallId: "af-1", value: "settled" } },
  ]);
  session.dispose();
});

test("renderer evaluation failures are reported with the protocol error code", () => {
  const session = new Session(fakePi());
  const result = session.present({
    title: "Errors",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "s1",
          catalogId: "urn:pi:a2ui:tui:v1",
          components: [{ id: "root", component: "Text", text: { "@call": "@index" } }],
        },
      },
    ],
  });
  render(session);
  const errors = session["surfaces"].get("s1")!.errors;
  assert.equal(errors.length, 1);
  assert.equal(errors[0]!.code, "EXPRESSION_ERROR");
  assert.equal(errors[0]!.surfaceId, "s1");
  assert.match(errors[0]!.message, /@index/);
  assert.deepEqual(result.errors, errors);
  session.dispose();
});
