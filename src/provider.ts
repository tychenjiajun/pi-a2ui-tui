import { Catalog, type FunctionImplementation } from "@a2ui/web_core/catalog";
import { tuiCatalog } from "./catalog.js";
import type { RuntimeCatalog } from "./registry.js";
import type { TuiComponentApi } from "./renderer.js";
import { A2uiInputError } from "./protocol.js";

export interface TuiCatalogOptions {
  id: string;
  components: readonly TuiComponentApi[];
  functions?: readonly FunctionImplementation[];
  instructions: string;
}

/** Define a versioned catalog with schemas and trusted widget implementations together. */
export function defineTuiCatalog(options: TuiCatalogOptions): RuntimeCatalog {
  const names = options.components.map((component) => component.name);
  if (new Set(names).size !== names.length)
    throw new A2uiInputError("INTEGRITY_ERROR", `Duplicate component names in ${options.id}.`);
  const catalog = new Catalog(
    options.id,
    "1.0",
    options.components,
    options.functions ?? [...tuiCatalog.functions.values()],
    undefined,
    options.instructions,
  );
  validateTuiCatalog(catalog);
  return catalog;
}

/** Do not advertise a catalog that this backend cannot implement completely. */
export function validateTuiCatalog(catalog: RuntimeCatalog): void {
  for (const component of catalog.components.values()) {
    const widget = (component as Partial<TuiComponentApi>).widget;
    if (!widget || typeof widget.create !== "function")
      throw new A2uiInputError(
        "UNSUPPORTED_CATALOG",
        `${catalog.id}#${component.name} has no terminal widget implementation.`,
      );
  }
}
