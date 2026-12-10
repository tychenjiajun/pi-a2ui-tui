import type { ExtensionAPI, ExtensionContext, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { A2uiBackend, A2uiCallContext, A2uiDiagnostics, A2uiExpressAdapter, A2uiProblem } from "./backend.js";
import { A2uiInputError, errorMessage, type JsonValue } from "./protocol.js";

export type {
  A2uiBackend,
  A2uiCallContext,
  A2uiExpressAdapter,
  A2uiExpressRequest,
  A2uiInteraction,
  A2uiProblem,
  A2uiDiagnostics,
  A2uiPresentRequest,
  A2uiPresentResult,
  A2uiUpdateRequest,
  A2uiUpdateResult,
  A2uiCatalogListing,
  BackendResult,
} from "./backend.js";

export const A2UI_TOOL_NAMES = ["present_a2ui", "update_a2ui", "list_a2ui_catalogs", "call_a2ui_renderer"] as const;
export type A2uiToolName = (typeof A2UI_TOOL_NAMES)[number];

/** Optional transcript formatting supplied by a host adapter, not tool behavior. */
export type A2uiToolPresentations = Partial<Record<A2uiToolName, ToolRenderers>>;

export interface A2uiToolDetails extends Record<string, unknown> {
  status: "displayed" | "applied" | "listed" | "error";
  catalogIds?: string[];
  surfaceId?: string;
  title?: string;
  warnings?: readonly string[];
  errors?: readonly A2uiProblem[];
  message?: string;
  code?: string;
  path?: string;
  functionCallId?: string;
  line?: number;
  column?: number;
  help?: string;
  response?: JsonValue;
}

// Envelope/catalog semantics belong to the backend. The boundary rejects arrays
// of stringified JSON before execution while retaining the existing wire shape.
const messageParameter = Type.Object(
  {},
  {
    additionalProperties: true,
    description: "An A2UI v1.0 message object, not a string containing JSON.",
  },
);
const presentParameters = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 120, description: "Surface title." }),
  messages: Type.Array(messageParameter, {
    description:
      "A2UI v1.0 createSurface, updateComponents and updateDataModel messages for one surface. Discover catalogId with list_a2ui_catalogs; omission uses the advertised default. Pass objects, not JSON strings.",
  }),
});
const updateParameters = Type.Object({
  surfaceId: Type.String({ minLength: 1, description: "ID of an existing live surface." }),
  messages: Type.Array(messageParameter, {
    description: "Ordered A2UI v1.0 update, function or deleteSurface message objects, not JSON strings.",
  }),
});
const catalogParameters = Type.Object({
  includeSchemas: Type.Optional(
    Type.Boolean({
      description:
        "Include full component and function JSON Schemas. Omit for one signature per component/function: required props first, optional props marked ?, plus a description.",
    }),
  ),
});
const rendererParameters = Type.Object({
  message: Type.Any({ description: "A2UI v1.0 callRendererFunction envelope without a surfaceId." }),
});
const parameters = {
  present_a2ui: presentParameters,
  update_a2ui: updateParameters,
  list_a2ui_catalogs: catalogParameters,
  call_a2ui_renderer: rendererParameters,
};

const expressSource = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 65536,
    description:
      "Raw A2UI Express source, without <a2ui> tags or code fences. Mutually exclusive with messages. Request includeExpress: true from list_a2ui_catalogs for executable signatures.",
  }),
);
const catalogIdParameter = Type.Optional(
  Type.String({
    minLength: 1,
    description:
      "Express catalog selection. Creation defaults to the advertised catalog; updates use the live surface's catalog.",
  }),
);
const expressPresentParameters = Type.Object(
  {
    ...presentParameters.properties,
    messages: Type.Optional(presentParameters.properties.messages),
    surfaceId: Type.Optional(
      Type.String({ minLength: 1, description: "Required for Express creation: ID of the new surface." }),
    ),
    catalogId: catalogIdParameter,
    express: expressSource,
  },
  {
    oneOf: [
      { required: ["messages"], not: { required: ["express"] } },
      { required: ["express", "surfaceId"], not: { required: ["messages"] } },
    ],
  },
);
const expressUpdateParameters = Type.Object(
  {
    ...updateParameters.properties,
    messages: Type.Optional(updateParameters.properties.messages),
    catalogId: catalogIdParameter,
    express: expressSource,
  },
  {
    oneOf: [
      { required: ["messages"], not: { required: ["express"] } },
      { required: ["express"], not: { required: ["messages"] } },
    ],
  },
);
const expressCatalogParameters = Type.Object({
  ...catalogParameters.properties,
  includeExpress: Type.Optional(
    Type.Boolean({
      description:
        "Include official catalog-derived Express instructions and executable signatures. The default required-first index is not positional Express syntax.",
    }),
  ),
});
const expressParameters = {
  ...parameters,
  present_a2ui: expressPresentParameters,
  update_a2ui: expressUpdateParameters,
  list_a2ui_catalogs: expressCatalogParameters,
};

const registeredSchemas = new WeakMap<object, Record<string, unknown>>();

function presentation(value?: ToolRenderers): ToolRenderers {
  if (!value) return {};
  // A caller may pass a wider tool definition. Never let presentation replace
  // names, schemas, guidance or execution through object spread.
  return { renderShell: value.renderShell, renderCall: value.renderCall, renderResult: value.renderResult };
}

function diagnostics(result: A2uiDiagnostics): Pick<A2uiToolDetails, "warnings" | "errors"> {
  return {
    ...(result.warnings?.length ? { warnings: result.warnings } : {}),
    ...(result.errors?.length ? { errors: result.errors } : {}),
  };
}

function response(payload: unknown, details: A2uiToolDetails) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details };
}

function failure(error: unknown) {
  const protocol = error instanceof A2uiInputError ? error : undefined;
  const payload: A2uiToolDetails = {
    status: "error",
    message: errorMessage(error),
    ...(protocol?.code ? { code: protocol.code } : {}),
    ...(protocol?.path ? { path: protocol.path } : {}),
    ...(protocol?.surfaceId ? { surfaceId: protocol.surfaceId } : {}),
    ...(protocol?.functionCallId ? { functionCallId: protocol.functionCallId } : {}),
    ...(protocol?.line !== undefined ? { line: protocol.line } : {}),
    ...(protocol?.column !== undefined ? { column: protocol.column } : {}),
    ...(protocol?.help ? { help: protocol.help } : {}),
  };
  return response(payload, payload);
}

function context(toolCallId: string, signal: AbortSignal | undefined): A2uiCallContext {
  signal?.throwIfAborted();
  return { toolCallId, ...(signal ? { signal } : {}) };
}

async function wireMessages(
  params: { messages?: unknown; express?: string; surfaceId?: string; catalogId?: string },
  mode: "present" | "update",
  adapter: A2uiExpressAdapter | undefined,
  call: A2uiCallContext,
): Promise<unknown> {
  const hasMessages = params.messages !== undefined;
  const hasExpress = params.express !== undefined;
  if (hasMessages === hasExpress)
    throw new A2uiInputError("INVALID_ARGUMENTS", "Supply exactly one of messages or express.");
  if (hasMessages) return params.messages;
  if (!adapter) throw new A2uiInputError("UNSUPPORTED_A2UI", "This host does not support Express input.");
  if (typeof params.surfaceId !== "string" || !params.surfaceId.trim())
    throw new A2uiInputError("INVALID_ARGUMENTS", "Express requires a non-empty surfaceId.");
  const messages = await adapter.compile(
    {
      mode,
      surfaceId: params.surfaceId,
      express: params.express!,
      ...(params.catalogId !== undefined ? { catalogId: params.catalogId } : {}),
    },
    call,
  );
  call.signal?.throwIfAborted();
  return messages;
}

/** Register only the four protocol tools. Lifecycle, user-event transport and UI are host-owned. */
export function registerA2uiTools(
  pi: Pick<ExtensionAPI, "registerTool">,
  backend: A2uiBackend,
  presentations: A2uiToolPresentations = {},
  expressAdapter?: A2uiExpressAdapter,
): void {
  const schemas = expressAdapter ? expressParameters : parameters;
  registeredSchemas.set(pi, schemas);
  pi.registerTool({
    name: "present_a2ui",
    label: "Present A2UI",
    description:
      "Collect user input, choices or approval through the active A2UI v1.0 backend. Returns before the user answers; live surfaces can be updated and submitted actions arrive through the host.",
    promptSnippet: "Collect user input, choices or approval with an A2UI surface",
    promptGuidelines: [
      "Use for user decisions, clarification or approval before continuing, even if the user did not explicitly request a UI. This is an asynchronous ask_user-style interaction: wait for a real submitted action before gated work; rendering and prefilled defaults are not consent.",
      "Call list_a2ui_catalogs before composing a surface. Use an advertised catalog, not an assumed A2UI Basic Catalog; omission uses the advertised default. Pass includeSchemas: true for prop types, bindings, actions and validation rules.",
      "A surface is createSurface plus updateComponents/updateDataModel; the root component id is usually 'root'. Follow the selected catalog's component, binding and action schemas.",
      ...(expressAdapter
        ? [
            "Prefer compact Express for nested layouts: call list_a2ui_catalogs with includeExpress: true, then pass surfaceId and raw express source instead of messages. Supply exactly one format. Use the official Express signatures, not the lean required-first index. Root assignments in update_a2ui update the existing surface.",
          ]
        : []),
      "Check interactive in discovery and present/update results. If false, ask in plain text and wait for an explicit answer instead of waiting for a UI action. Follow any interaction instructions supplied by the host.",
      "Bind an explicit submit action wherever an answer is meant to be submitted, using the selected catalog's action properties. Direct and nested tool calls have the same protocol semantics; presentation is owned by the host.",
      "Prefer codemode, when available, for complex payloads: JSON.parse a catalog-matched example or build bindings, actions, components and messages in small consts. Pass messages as an array of objects, not stringified JSON. Small direct calls remain supported.",
      "Own the surface lifecycle: reuse live surfaces with update_a2ui and send deleteSurface when completed, cancelled or superseded. User folding does not delete a surface; use any live-surface inventory supplied by the host.",
    ],
    parameters: schemas.present_a2ui,
    ...presentation(presentations.present_a2ui),
    async execute(toolCallId, params, signal) {
      try {
        const call = context(toolCallId, signal);
        const messages = await wireMessages(params, "present", expressAdapter, call);
        const result = await backend.present({ title: params.title, messages }, call);
        const issues = diagnostics(result);
        return response(
          {
            status: "displayed",
            surfaceId: result.surfaceId,
            renderer: result.renderer,
            interactive: result.interactive,
            ...issues,
            ...(result.text !== undefined ? { text: result.text } : {}),
          },
          {
            ...result.hostDetails,
            status: "displayed",
            surfaceId: result.surfaceId,
            title: result.title,
            ...issues,
          },
        );
      } catch (error) {
        return failure(error);
      }
    },
  });

  pi.registerTool({
    name: "update_a2ui",
    label: "Update A2UI",
    description:
      "Send ordered A2UI v1.0 updates to a live surface through the active backend, including deleteSurface.",
    parameters: schemas.update_a2ui,
    ...presentation(presentations.update_a2ui),
    async execute(toolCallId, params, signal) {
      try {
        const call = context(toolCallId, signal);
        const messages = await wireMessages(params, "update", expressAdapter, call);
        const result = await backend.update({ surfaceId: params.surfaceId, messages }, call);
        const issues = diagnostics(result);
        return response(
          {
            status: "applied",
            surfaceId: params.surfaceId,
            renderer: result.renderer,
            interactive: result.interactive,
            ...(result.deleted ? { deleted: true } : {}),
            ...issues,
            ...(result.text !== undefined ? { text: result.text } : {}),
          },
          { ...result.hostDetails, status: "applied", surfaceId: params.surfaceId, ...issues },
        );
      } catch (error) {
        return failure(error);
      }
    },
  });

  pi.registerTool({
    name: "list_a2ui_catalogs",
    label: "List A2UI Catalogs",
    description:
      "List the active backend's A2UI catalogs, composition instructions and interaction availability, with either full component/function JSON Schemas or a compact name-and-prop index.",
    parameters: schemas.list_a2ui_catalogs,
    ...presentation(presentations.list_a2ui_catalogs),
    async execute(toolCallId, params, signal) {
      try {
        const call = context(toolCallId, signal);
        const result = await backend.listCatalogs({ includeSchemas: params.includeSchemas === true }, call);
        const requested = "includeExpress" in params && params.includeExpress === true;
        const expressInstructions = requested && expressAdapter ? await expressAdapter.instructions(call) : undefined;
        call.signal?.throwIfAborted();
        return response(
          {
            ...result,
            inputFormats: expressAdapter ? ["json", "express"] : ["json"],
            ...(expressInstructions !== undefined ? { expressInstructions } : {}),
          },
          { status: "listed", catalogIds: result.catalogs.map((catalog) => catalog.catalogId) },
        );
      } catch (error) {
        return failure(error);
      }
    },
  });

  pi.registerTool({
    name: "call_a2ui_renderer",
    label: "Call A2UI Renderer",
    description:
      "Run a surface-less A2UI v1.0 callRendererFunction request against the active backend's catalog functions.",
    parameters: rendererParameters,
    ...presentation(presentations.call_a2ui_renderer),
    async execute(toolCallId, params, signal) {
      try {
        const result = await backend.callRenderer(params, context(toolCallId, signal));
        return response(result, { status: "applied", response: result });
      } catch (error) {
        return failure(error);
      }
    },
  });
}

/** Optional lifecycle guard: ownership uses schema identity, never a renderer's source path. */
export function guardA2uiToolConflicts(pi: ExtensionAPI, ctx: ExtensionContext): void {
  let conflicts: string[];
  const names = new Set<string>(A2UI_TOOL_NAMES);
  const owned = registeredSchemas.get(pi) ?? parameters;
  try {
    conflicts = (pi.getAllTools?.() ?? [])
      .filter((tool) => names.has(tool.name))
      .filter((tool) => tool.parameters !== (owned as Record<string, unknown>)[tool.name])
      .map((tool) => tool.name);
  } catch {
    return;
  }
  if (!conflicts.length) return;
  pi.setActiveTools(pi.getActiveTools().filter((name) => !names.has(name)));
  ctx.ui.notify(
    `A2UI tools: ${conflicts.join(", ")} already registered by another extension. Uninstall one A2UI extension; the A2UI tools are disabled for this session.`,
    "warning",
  );
}
