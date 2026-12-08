import { stripVTControlCharacters } from "node:util";
import { A2uiError } from "@a2ui/web_core/errors";
import { mapErrorToRendererMessage } from "@a2ui/web_core/processing";

export const MAX_MESSAGES = 128;
export const MAX_RESULT_BYTES = 64 * 1024;
export const MAX_RESULT_DEPTH = 32;
/** Terminal rows rendered per surface page. */
export const MAX_BODY_ROWS = 40;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A tool call never blocks: the surface is drawn and the agent continues. */
export type ToolResult = { status: "displayed" | "applied" } | { status: "error"; message: string; code?: string };

export function terminalText(value: string): string {
  // oxlint-disable-next-line eslint/no-control-regex -- sanitizing terminal output, so control characters are the target
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
}

/** Multi-line text safe for a tool result: strips ANSI, APC markers and controls. */
export function plainBlock(value: string): string {
  return (
    stripVTControlCharacters(value)
      // oxlint-disable-next-line eslint/no-control-regex -- APC cursor markers are the target
      .replace(/\u001b_[^\u0007]*\u0007/g, "")
      // oxlint-disable-next-line eslint/no-control-regex -- remaining control characters are the target
      .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
  );
}

export function errorMessage(error: unknown): string {
  return terminalText(error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

export interface A2uiErrorContext {
  /** RFC 6901 JSON Pointer to the offending field. */
  path?: string;
  surfaceId?: string;
  functionCallId?: string;
}

export class A2uiInputError extends Error {
  readonly path?: string;
  readonly surfaceId?: string;
  readonly functionCallId?: string;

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
