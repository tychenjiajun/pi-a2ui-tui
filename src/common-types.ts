import { V10_STANDARD_DEFS } from "@a2ui/web_core/v1_0";
import { isRecord } from "./protocol.js";

/** Bundle only the SDK standard definitions transitively referenced by a catalog. */
export function commonTypeDefs(document: unknown): Record<string, unknown> {
  const local = isRecord(document) && isRecord(document.$defs) ? document.$defs : {};
  const definitions: Record<string, unknown> = {};
  const pending: unknown[] = [document];
  const visited = new Set<object>();
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object" || visited.has(node)) continue;
    visited.add(node);
    if (isRecord(node) && typeof node.$ref === "string") {
      const name = /^(?:(?:[^#]*?\/)?common_types\.json)?#\/\$defs\/([^/]+)$/.exec(node.$ref)?.[1];
      if (
        name &&
        !Object.hasOwn(local, name) &&
        !Object.hasOwn(definitions, name) &&
        Object.hasOwn(V10_STANDARD_DEFS, name)
      ) {
        const definition = V10_STANDARD_DEFS[name];
        definitions[name] = definition;
        pending.push(definition);
      }
    }
    pending.push(...Object.values(node));
  }
  // Discovery clients must not be able to mutate the SDK's shared schema objects.
  return structuredClone(definitions);
}
