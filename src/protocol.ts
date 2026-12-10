import { stripVTControlCharacters } from "node:util";
import { A2uiError } from "@a2ui/web_core/errors";
import { mapErrorToRendererMessage } from "@a2ui/web_core/processing";

export const MAX_MESSAGES = 128;
export const MAX_RESULT_BYTES = 64 * 1024;
export const MAX_RESULT_DEPTH = 32;
/** Terminal rows rendered per surface page. */
export const MAX_BODY_ROWS = 40;
/** Largest image the terminal adapter will read (data: URI or local file). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Limits of this Pi-side transport binding. A2UI v1.0 fixes none of these
 * numbers: the protocol leaves framing, size and depth bounds to the binding
 * and only requires ordered, exactly-once delivery. They are advertised in
 * `list_a2ui_catalogs` so an agent can plan instead of discovering them by
 * rejection.
 */
export const LIMITS = {
  messagesPerCall: MAX_MESSAGES,
  requestBytes: MAX_RESULT_BYTES,
  nestingDepth: MAX_RESULT_DEPTH,
  bodyRowsPerPage: MAX_BODY_ROWS,
  imageBytes: MAX_IMAGE_BYTES,
  imageSources: ["data:image/*", "absolute local path"],
  transport: "one renderer-to-agent message per user action, in generation order",
} as const;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A tool call never blocks: the surface is drawn and the agent continues. */
export type ToolResult = { status: "displayed" | "applied" } | { status: "error"; message: string; code?: string };

// oxlint-disable-next-line eslint/no-control-regex -- APC cursor markers are the target
const APC_MARKER = /\u001b_[^\u0007]*\u0007/g;
const BIDI_OVERRIDE = /[\u202a-\u202e\u2066-\u2069]/g;
// oxlint-disable-next-line eslint/no-control-regex -- control characters are the target
const CONTROL_SINGLE_LINE = /[\x00-\x1f\x7f-\x9f]/g;
// oxlint-disable-next-line eslint/no-control-regex -- every control character except newline is the target
const CONTROL_MULTI_LINE = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/g;

/**
 * One sanitizer for untrusted surface text: ANSI/APC sequences, bidi overrides
 * and control characters never reach the terminal. Multi-line mode keeps `\n`,
 * normalises other line breaks and expands tabs so column widths stay predictable.
 */
export function sanitizeText(value: string, keepLineBreaks = false): string {
  const stripped = stripVTControlCharacters(value)
    .replace(APC_MARKER, "")
    .replace(BIDI_OVERRIDE, keepLineBreaks ? "" : " ");
  if (!keepLineBreaks) return stripped.replace(CONTROL_SINGLE_LINE, " ");
  return stripped.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(CONTROL_MULTI_LINE, "");
}

/** Single-line terminal text: controls and bidi overrides become spaces. */
export function terminalText(value: string): string {
  return sanitizeText(value);
}

/** Multi-line text safe for a tool result: strips ANSI, APC markers and controls. */
export function plainBlock(value: string): string {
  return sanitizeText(value, true);
}

export function errorMessage(error: unknown): string {
  return terminalText(error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

export interface A2uiErrorContext {
  /** RFC 6901 JSON Pointer to the offending field. */
  path?: string;
  surfaceId?: string;
  functionCallId?: string;
  /** Express source line (one-based) and SDK column (zero-based). */
  line?: number;
  column?: number;
  help?: string;
}

export class A2uiInputError extends Error {
  readonly path?: string;
  readonly surfaceId?: string;
  readonly functionCallId?: string;
  readonly line?: number;
  readonly column?: number;
  readonly help?: string;

  constructor(
    readonly code: string,
    message: string,
    context: A2uiErrorContext = {},
  ) {
    super(message);
    this.name = "A2uiInputError";
    this.path = context.path;
    this.surfaceId = context.surfaceId;
    this.functionCallId = context.functionCallId;
    this.line = context.line;
    this.column = context.column;
    this.help = context.help;
  }
}

/**
 * Reuse the Core SDK's error taxonomy: an A2UI failure keeps its protocol code
 * (`VALIDATION_FAILED`, `INTEGRITY_ERROR`, `CATALOG_NOT_FOUND`, ...) and its
 * JSON Pointer, so tool results speak the same language as the wire protocol.
 */
export function protocolError(error: unknown): unknown {
  if (error instanceof A2uiInputError) return error;
  if (error instanceof A2uiError) {
    // The SDK's mapper produces the codes the v1.0 error message defines:
    // VALIDATION_FAILED, UNALLOWED_PARENT/CHILD, INTEGRITY_ERROR, CATALOG_NOT_FOUND.
    const { error: body } = mapErrorToRendererMessage(error, { version: "1.0" });
    return new A2uiInputError(body.code, body.message, {
      ...(body.path ? { path: body.path } : {}),
      ...(body.surfaceId ? { surfaceId: body.surfaceId } : {}),
      ...(body.functionCallId ? { functionCallId: body.functionCallId } : {}),
    });
  }
  return error;
}

/** JSON text from a tool argument, bounded in size and depth. */
export function normalizeJson(value: unknown, label: string): JsonValue {
  const json = typeof value === "string" ? value : JSON.stringify(value);
  if (json === undefined) throw new A2uiInputError("INVALID_ARGUMENTS", `${label} is not JSON-serialisable.`);
  if (Buffer.byteLength(json, "utf8") > MAX_RESULT_BYTES)
    throw new A2uiInputError("INVALID_ARGUMENTS", `${label} exceeds the 64 KiB limit.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new A2uiInputError("INVALID_ARGUMENTS", `${label} is not valid JSON: ${errorMessage(error)}`);
  }
  const stack: Array<{ value: unknown; depth: number }> = [{ value: parsed, depth: 0 }];
  while (stack.length) {
    const item = stack.pop()!;
    if (item.depth > MAX_RESULT_DEPTH)
      throw new A2uiInputError(
        "INVALID_ARGUMENTS",
        `${label} exceeds the maximum nesting depth of ${MAX_RESULT_DEPTH}.`,
      );
    if (typeof item.value === "number" && !Number.isFinite(item.value))
      throw new A2uiInputError("INVALID_ARGUMENTS", `${label} contains a non-finite number.`);
    if (item.value !== null && typeof item.value === "object") {
      for (const child of Object.values(item.value)) stack.push({ value: child, depth: item.depth + 1 });
    }
  }
  return parsed as JsonValue;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
