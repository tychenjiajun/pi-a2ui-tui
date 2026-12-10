import { A2uiCompilationError, ExpressParser, ExpressPromptGenerator, ExpressUndefinedRootError } from "@a2ui/agent";
import type { A2uiExpressAdapter, A2uiExpressRequest } from "./backend.js";
import type { CatalogRegistry } from "./registry.js";
import { presentMessages, updateMessages } from "./processing.js";
import {
  A2uiInputError,
  errorMessage,
  isRecord,
  MAX_MESSAGES,
  MAX_RESULT_BYTES,
  MAX_RESULT_DEPTH,
  normalizeJson,
  protocolError,
  type JsonValue,
} from "./protocol.js";

export interface ExpressAdapterOptions {
  /** Resolve per call so trusted configuration reloads cannot leave stale catalogs. */
  registry: CatalogRegistry | (() => CatalogRegistry);
  /** An update must compile against the live surface's catalog, not the session default. */
  catalogForSurface?: (surfaceId: string) => string;
}

/** A renderer-neutral, catalog-driven input adapter. Compilation never executes actions. */
export function createExpressAdapter(options: ExpressAdapterOptions): A2uiExpressAdapter {
  const registry = () => (typeof options.registry === "function" ? options.registry() : options.registry);
  return {
    compile(request, context) {
      context.signal?.throwIfAborted();
      const current = registry();
      const existing = request.mode === "update" ? options.catalogForSurface?.(request.surfaceId) : undefined;
      if (existing && request.catalogId !== undefined && request.catalogId !== existing)
        throw new A2uiInputError("UNSUPPORTED_CATALOG", "An Express update cannot switch a surface's catalog.", {
          surfaceId: request.surfaceId,
        });
      const catalog = current.require(existing ?? request.catalogId ?? current.defaultCatalogId);
      if (typeof request.surfaceId !== "string" || !request.surfaceId.trim())
        throw new A2uiInputError("INVALID_ARGUMENTS", "Express requires a non-empty surfaceId.");
      if (typeof request.express !== "string" || !request.express.trim())
        throw new A2uiInputError("INVALID_ARGUMENTS", "express must be a non-empty source string.", {
          path: "#/express",
        });
      if (Buffer.byteLength(request.express, "utf8") > MAX_RESULT_BYTES)
        throw new A2uiInputError("INVALID_ARGUMENTS", "express exceeds the 64 KiB limit.", { path: "#/express" });
      assertSourceNesting(request.express);
      const parser = new ExpressParser(catalog, request.surfaceId, "1.0");
      // Tool context defines update mode, including when the source replaces root.
      const source =
        request.mode === "update"
          ? `surface(${JSON.stringify(request.surfaceId)}, update=true)\n${request.express}`
          : request.express;
      let compiled: JsonValue[];
      let offset = request.mode === "update" ? 1 : 0;
      try {
        try {
          compiled = parser.compile(source) as unknown as JsonValue[];
        } catch (error) {
          // SDK 0.3 treats an empty forced-update scope before a standalone
          // delete as an undefined root. Retry without that scope; the same
          // target/mode checks below still reject creates or surface-less RPC.
          if (offset && error instanceof A2uiCompilationError && error.cause instanceof ExpressUndefinedRootError) {
            offset = 0;
            compiled = parser.compile(request.express) as unknown as JsonValue[];
          } else throw error;
        }
      } catch (error) {
        const diagnostic = error instanceof A2uiCompilationError ? error : undefined;
        const message = errorMessage(error).replace(
          /\b(line )(\d+)/gi,
          (_match, prefix: string, line: string) => `${prefix}${Math.max(1, Number(line) - offset)}`,
        );
        throw new A2uiInputError("INVALID_EXPRESS", message, {
          path: "#/express",
          surfaceId: request.surfaceId,
          ...(diagnostic?.line !== undefined ? { line: Math.max(1, diagnostic.line - offset) } : {}),
          ...(diagnostic?.column !== undefined ? { column: diagnostic.column } : {}),
          ...(diagnostic?.helpMessage ? { help: errorMessage(diagnostic.helpMessage) } : {}),
        });
      }
      assertScope(compiled, request);
      const messages =
        request.mode === "present" ? presentMessages(compiled, current) : updateMessages(request.surfaceId, compiled);
      context.signal?.throwIfAborted();
      return messages;
    },
    instructions(context) {
      context.signal?.throwIfAborted();
      const current = registry();
      const signatures = new ExpressPromptGenerator(
        [...current.catalogs],
        undefined,
        undefined,
        "1.0",
      ).generateCatalogInstructions();
      return [
        "Write raw A2UI Express in the tool's express string; do not include <a2ui> tags or Markdown fences.",
        "Supply exactly one of express or messages. Express creation requires surfaceId; catalogId defaults to the advertised default. Updates use the live surface's catalog.",
        "Use only one surface per call. Tool context supplies the target and update mode; omit surface(...) headers. Define root when creating. In update_a2ui, assigning root updates it rather than creating a surface.",
        "Use nested component calls or named components, positional or keyword arguments, and _ for skipped optional arguments. Prefer keywords when unsure of argument order.",
        "Bind data with $/absolute/path or $relativeField in templates; initialize or update it with $/path = value. Maps use {key: value}; strings use double quotes.",
        'Actions use Event("name", {key: $/path}); catalog functions, ?checks and _template($/items, row) use the generated signatures below. Only bind submit actions where needed: optional actions remain optional.',
        "deleteSurface(surfaceId) is supported only through update_a2ui. Use call_a2ui_renderer, not standalone function statements, for surface-less RPC.",
        "These are executable Express signatures. The lean required-first discovery index is descriptive, not a positional Express contract.",
        signatures,
      ].join("\n\n");
    },
  };
}

/** Convert bounded wire messages into raw Express for examples, export or debugging. */
export function decompileExpress(value: unknown, registry: CatalogRegistry, catalogId?: string): string {
  const messages = normalizeJson(value, "messages");
  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES)
    throw new A2uiInputError("INVALID_ARGUMENTS", `messages must be an array of 1–${MAX_MESSAGES} A2UI messages.`);
  const first = messages[0];
  const create = isRecord(first) && isRecord(first.createSurface) ? first.createSurface : undefined;
  const selected = catalogId ?? (typeof create?.catalogId === "string" ? create.catalogId : registry.defaultCatalogId);
  const parser = new ExpressParser(registry.require(selected), "main", "1.0");
  try {
    const source = parser.decompile(messages as Parameters<ExpressParser["decompile"]>[0]);
    if (Buffer.byteLength(source, "utf8") > MAX_RESULT_BYTES)
      throw new A2uiInputError("INVALID_ARGUMENTS", "Decompiled Express exceeds the 64 KiB limit.");
    assertSourceNesting(source);
    return source;
  } catch (error) {
    throw protocolError(error);
  }
}

/** Resource guard only: the official parser remains responsible for grammar and semantics. */
function assertSourceNesting(source: string): void {
  let depth = 0;
  let quote = "";
  let raw = false;
  for (let i = 0; i < source.length; i++) {
    if (quote) {
      if (!raw && source[i] === "\\") i++;
      else if (source.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = "";
      }
      continue;
    }
    if (source[i] === "#" || source.startsWith("//", i) || source.startsWith("--", i)) {
      const end = source.indexOf("\n", i);
      if (end === -1) return;
      i = end;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) return;
      i = end + 1;
    } else if (source[i] === '"') {
      quote = source.startsWith('"""', i) ? '"""' : '"';
      raw = source[i - 1] === "r";
      i += quote.length - 1;
    } else if ("([{".includes(source[i]!)) {
      if (++depth > MAX_RESULT_DEPTH)
        throw new A2uiInputError(
          "INVALID_ARGUMENTS",
          `express exceeds the maximum nesting depth of ${MAX_RESULT_DEPTH}.`,
          { path: "#/express" },
        );
    } else if (")]}".includes(source[i]!)) {
      depth = Math.max(0, depth - 1);
    }
  }
}

function assertScope(messages: JsonValue[], request: A2uiExpressRequest): void {
  for (const message of messages) {
    if (!isRecord(message)) continue;
    const key = Object.keys(message).find((name) => name !== "version");
    const payload = key ? message[key] : undefined;
    if (!isRecord(payload) || payload.surfaceId !== request.surfaceId)
      throw new A2uiInputError(
        "INVALID_EXPRESS",
        "Express must target only the requested surface; use call_a2ui_renderer for surface-less RPC.",
        {
          path: "#/express",
          surfaceId: request.surfaceId,
        },
      );
  }
}
