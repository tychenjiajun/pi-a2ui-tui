import { ResolvedBinding, isComponentNode, type ComponentNode } from "@a2ui/web_core/resolution";

/** Discover resolved child slots without imposing child/children prop names. */
export function childNodes(props: Record<string, unknown>): ComponentNode[] {
  const found: ComponentNode[] = [];
  const visited = new Set<object>();
  const walk = (input: unknown): void => {
    const value = input instanceof ResolvedBinding ? input.value : input;
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (isComponentNode(value)) found.push(value);
    else for (const item of Object.values(value)) walk(item);
  };
  walk(props);
  return found;
}
