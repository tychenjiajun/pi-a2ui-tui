import { defaultRegistry } from "./catalog.js";
import type { CatalogRegistry } from "./registry.js";
import { SurfaceRuntime } from "./runtime.js";
import { isRecord, terminalText, type JsonValue } from "./protocol.js";
import { SurfaceRenderer, type AccessibilityEntry, type RenderHost, type SurfaceAction } from "./renderer.js";

export type { SurfaceError } from "./runtime.js";

export interface SurfaceOptions {
  surfaceId: string;
  cardId: string;
  title: string;
  messages: JsonValue[];
  registry?: CatalogRegistry;
  host: () => RenderHost;
  onOutbound(message: JsonValue, metadata: JsonValue | undefined): void;
  notify(message: string, level?: "info" | "warning" | "error"): void;
  onInvalidate(): void;
}

/** Terminal presentation adapter over the renderer-neutral surface runtime. */
export class Surface extends SurfaceRuntime {
  readonly renderer: SurfaceRenderer;
  readonly cardId: string;
  readonly title: string;
  private readonly notify: SurfaceOptions["notify"];

  constructor(options: SurfaceOptions) {
    super({ ...options, registry: options.registry ?? defaultRegistry });
    this.cardId = options.cardId;
    this.title = options.title;
    this.notify = (message, level) => options.notify(message, level);
    try {
      this.renderer = new SurfaceRenderer(
        options.host(),
        () => this.rootNode,
        this.dataModel,
        (message, level) => options.notify(terminalText(message), level ?? "warning"),
      );
    } catch (error) {
      super.dispose();
      throw error;
    }
  }

  get unsupportedComponents(): string[] {
    return this.renderer.unsupported();
  }

  get accessibility(): AccessibilityEntry[] {
    return this.renderer.accessibility();
  }

  describeFocused(): AccessibilityEntry | undefined {
    return this.renderer.describeFocused();
  }

  override apply(messages: JsonValue[]): void {
    super.apply(messages);
    this.renderer.reconcile();
  }

  render(width: number): string[] {
    return this.renderer.render(width);
  }

  handleInput(data: string): boolean {
    return this.renderer.handleInput(data);
  }

  dispatch(
    node: { context?: { componentModel?: { properties?: Record<string, unknown> } } },
    action: SurfaceAction,
  ): void {
    const properties = node.context?.componentModel?.properties;
    const raw = properties?.action;
    const call = isRecord(raw) ? raw.functionCall : undefined;
    if (isRecord(call) && (call["@call"] ?? call.call) === "openUrl" && isRecord(call.args)) {
      if (typeof call.args.url === "string") this.notify(`openUrl: ${terminalText(call.args.url)}`, "info");
    }
    this.dispatchAction(action);
  }

  override dispose(): void {
    if (this.dead) return;
    this.renderer.dispose();
    super.dispose();
  }
}
