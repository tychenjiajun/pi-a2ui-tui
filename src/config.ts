import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, relative, resolve } from "node:path";
import { Catalog } from "@a2ui/web_core/catalog";
import { z } from "zod";
import { tuiCatalog, TUI_CATALOG_ID } from "./catalog.js";
import { CatalogRegistry, type RuntimeCatalog } from "./registry.js";
import { A2uiInputError, isRecord, MAX_RESULT_BYTES } from "./protocol.js";
import { defineTuiCatalog, validateTuiCatalog } from "./provider.js";
import type { TuiComponentApi } from "./renderer.js";

const EntrySchema = z
  .object({
    file: z.string().min(1),
    extends: z.string().default(TUI_CATALOG_ID),
    widgets: z.record(z.string(), z.string()).default({}),
    replace: z.boolean().default(false),
  })
  .strict();
const ConfigSchema = z
  .object({
    catalogs: z.array(EntrySchema).default([]),
    defaultCatalogId: z.string().min(1).optional(),
  })
  .strict();

export interface ConfigurationOptions {
  agentDir: string;
  cwd: string;
  projectTrusted: boolean;
  catalogs?: readonly RuntimeCatalog[];
  defaultCatalogId?: string;
}

function jsonFile(path: string): unknown {
  if (extname(path) !== ".json") throw new Error(`Only .json configuration files are allowed: ${path}`);
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > MAX_RESULT_BYTES)
    throw new Error(`Configuration must be a regular JSON file no larger than ${MAX_RESULT_BYTES} bytes: ${path}`);
  const buffer = readFileSync(path);
  if (buffer.length > MAX_RESULT_BYTES) throw new Error(`Configuration is too large: ${path}`);
  return JSON.parse(buffer.toString("utf8"));
}

function isMissing(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function catalogFile(directory: string, file: string): string {
  if (isAbsolute(file)) throw new Error("Catalog file paths must be relative to the a2ui directory.");
  const root = realpathSync(directory);
  const path = realpathSync(resolve(directory, file));
  const local = relative(root, path);
  if (local === ".." || local.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(local))
    throw new Error(`Catalog file escapes its a2ui directory: ${file}`);
  return path;
}

/** Load declarative JSON only. Executable plugins must use Pi's trusted extension loader. */
export function loadConfiguration(options: ConfigurationOptions): CatalogRegistry {
  const catalogs = new Map<string, RuntimeCatalog>([[tuiCatalog.id, tuiCatalog]]);
  for (const catalog of options.catalogs ?? []) {
    validateTuiCatalog(catalog);
    if (catalogs.has(catalog.id)) throw new A2uiInputError("INTEGRITY_ERROR", `Duplicate catalog ${catalog.id}.`);
    catalogs.set(catalog.id, catalog);
  }
  let defaultCatalogId = options.defaultCatalogId ?? TUI_CATALOG_ID;
  const paths = [resolve(options.agentDir, "a2ui/config.json")];
  if (options.projectTrusted) paths.push(resolve(options.cwd, ".pi/a2ui/config.json"));
  for (const path of paths) {
    let input: unknown;
    try {
      input = jsonFile(path);
    } catch (error) {
      if (isMissing(error)) continue;
      throw new A2uiInputError("INVALID_ARGUMENTS", `Cannot load ${path}: ${String(error)}`);
    }
    try {
      const config = ConfigSchema.parse(input);
      const localIds = new Set<string>();
      for (const entry of config.catalogs) {
        const document = jsonFile(catalogFile(dirname(path), entry.file));
        if (!isRecord(document)) throw new Error("Catalog document must be an object.");
        if (document.protocolVersion !== "1.0") throw new Error("Catalog document must declare protocolVersion 1.0.");
        const declared = Catalog.fromJson(document, "1.0");
        if (declared.functions.size)
          throw new Error(
            "JSON catalogs inherit functions from extends; omit functions. Use a trusted provider for custom functions.",
          );
        if (declared.id === TUI_CATALOG_ID) throw new Error("The built-in terminal catalog cannot be replaced.");
        if (localIds.has(declared.id)) throw new Error(`Duplicate catalog ${declared.id} in ${path}.`);
        localIds.add(declared.id);
        if (catalogs.has(declared.id) && !entry.replace)
          throw new Error(`Catalog ${declared.id} already exists; set replace explicitly.`);
        const base = catalogs.get(entry.extends);
        if (!base) throw new Error(`Base catalog ${entry.extends} must be registered first.`);
        for (const name of Object.keys(entry.widgets))
          if (!declared.components.has(name)) throw new Error(`Widget mapping names unknown component ${name}.`);
        const components = [...declared.components.values()].map((component): TuiComponentApi => {
          const source = base.components.get(entry.widgets[component.name] ?? component.name) as
            | TuiComponentApi
            | undefined;
          if (!source?.widget) throw new Error(`No widget mapping for ${declared.id}#${component.name}.`);
          return { ...component, widget: source.widget };
        });
        const catalog = defineTuiCatalog({
          id: declared.id,
          components,
          functions: [...base.functions.values()],
          instructions:
            typeof document.instructions === "string" ? document.instructions : "Use the schemas of this catalog.",
        });
        catalogs.set(catalog.id, catalog);
      }
      if (config.defaultCatalogId) defaultCatalogId = config.defaultCatalogId;
    } catch (error) {
      throw new A2uiInputError("INVALID_ARGUMENTS", `Invalid A2UI configuration ${path}: ${String(error)}`);
    }
  }
  return new CatalogRegistry([...catalogs.values()], defaultCatalogId);
}
