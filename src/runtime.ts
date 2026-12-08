import type { MessageProcessor } from "@a2ui/web_core/processing";
import { NodeResolver, type ComponentNode } from "@a2ui/web_core/resolution";
import type { SurfaceModel } from "@a2ui/web_core/state";
import { effect, getValue } from "@a2ui/web_core/reactivity";
import { childNodes } from "./tree.js";
import { A2uiInputError, isRecord, protocolError, terminalText, type JsonValue } from "./protocol.js";
import { compactSurfaceState, createProcessor, presentMessages } from "./processing.js";
import type { CatalogRegistry } from "./registry.js";
import { A2uiEventLimiter } from "./limiter.js";
export type RuntimeAction = () => void | Promise<void>;

export interface SurfaceRuntimeOptions {
  surfaceId: string;
  /** Initial createSurface/update messages. */
  messages: JsonValue[];
  registry: CatalogRegistry;
  /** Deliver an outbound A2UI message to the agent as a follow-up turn. */
  onOutbound(message: JsonValue, metadata: JsonValue | undefined): void;
  notify(message: string, level?: "info" | "warning" | "error"): void;
  /** Called when the surface changed and needs a redraw. */
  onInvalidate(): void;
}

export interface SurfaceError {
  code: string;
  message: string;
  path?: string;
  functionCallId?: string;
  surfaceId: string;
}

/**
 * Renderer-neutral surface state, resolution, actions and persistence.
 * Presentation adapters consume rootNode/dataModel and own their UI lifecycle.
 */
export class SurfaceRuntime {
  private readonly processor: MessageProcessor;
  private readonly resolver: NodeResolver;
  private readonly surface: SurfaceModel;
  private readonly limiter = new A2uiEventLimiter();
  private limited = false;
  private disposed = false;
  private readonly warnings = new Set<string>();
  private readonly problems: SurfaceError[] = [];
  private readonly problemKeys = new Set<string>();
  private state: JsonValue[];
  readonly sendDataModel: boolean;

  private warningSubscription?: { unsubscribe(): void };
  private errorSubscription?: { unsubscribe(): void };
  private stopWatching?: () => void;

  constructor(private readonly options: SurfaceRuntimeOptions) {
    const messages = presentMessages(options.messages, options.registry);
    this.processor = createProcessor(options.registry, (message) => this.deliver(message as JsonValue));
    // Expression failures are dispatched once per (code, component, path) while
    // the createSurface batch is applied, so subscribe before processing starts.
    let surface: SurfaceModel | undefined;
    let resolver: NodeResolver | undefined;
    const created = this.processor.onSurfaceCreated((model) => {
      if (surface || model.id !== options.surfaceId) return;
      surface = model;
      this.subscribe(model);
    });
    try {
      this.processor.processMessages(messages as Parameters<MessageProcessor["processMessages"]>[0]);
      if (!surface) throw new A2uiInputError("INVALID_A2UI", `Surface ${options.surfaceId} was not created.`);
      this.surface = surface;
      this.resolver = resolver = new NodeResolver(surface);
      const first = messages[0];
      const create = isRecord(first) ? first.createSurface : undefined;
      this.sendDataModel = isRecord(create) && create.sendDataModel === true;
      this.state = compactSurfaceState(messages, options.registry);
      let initialized = false;
      this.stopWatching = effect(() => {
        const root = getValue(this.resolver.rootNode);
        const visited = new Set<ComponentNode>();
        const watch = (node: ComponentNode): void => {
          if (visited.has(node)) return;
          visited.add(node);
          getValue(node.metadata);
          for (const child of childNodes(getValue(node.props))) watch(child);
        };
        if (root) watch(root);
        if (initialized && !this.disposed) this.options.onInvalidate();
        initialized = true;
      });
    } catch (error) {
      this.stopWatching?.();
      resolver?.dispose();
      this.warningSubscription?.unsubscribe();
      this.errorSubscription?.unsubscribe();
      this.processor.dispose();
      throw protocolError(error);
    } finally {
      created.unsubscribe();
    }
  }

  private subscribe(surface: SurfaceModel): void {
    this.warningSubscription = surface.onWarning.subscribe((payload: { message?: unknown }) => {
      if (typeof payload?.message === "string" && this.warnings.size < 8) {
        this.warnings.add(terminalText(payload.message).slice(0, 200));
        this.options.onInvalidate();
      }
    });
    this.errorSubscription = surface.onError.subscribe((payload: Record<string, unknown>) => {
      const code = typeof payload.code === "string" ? payload.code : "EXPRESSION_ERROR";
      const message = typeof payload.message === "string" ? payload.message : "Renderer evaluation failed.";
      const key = `${code}\u0000${message}`;
      if (this.problemKeys.has(key) || this.problems.length >= 8) return;
      this.problemKeys.add(key);
      const functionCallId = typeof payload.functionCallId === "string" ? payload.functionCallId : undefined;
      this.problems.push({
        code,
        message: terminalText(message).slice(0, 300),
        surfaceId: this.id,
        ...(typeof payload.path === "string" ? { path: payload.path } : {}),
        ...(functionCallId ? { functionCallId } : {}),
      });
      // An agent-function failure is reported back to the agent as a v1.0
      // `error` envelope (renderer_to_agent); surface evaluation errors stay in
      // the card and tool result so a broken binding cannot spin turns.
      if (functionCallId)
        this.deliver({ version: "1.0", error: { code, message, functionCallId } } as unknown as JsonValue);
      this.options.onInvalidate();
    });
  }

  get id(): string {
    return this.options.surfaceId;
  }
  get dead(): boolean {
    return this.disposed;
  }
  get dataModel(): SurfaceModel["dataModel"] {
    return this.surface.dataModel;
  }
  get rootNode() {
    return getValue(this.resolver.rootNode);
  }
  get warningText(): string[] {
    return [...this.warnings];
  }

  /** Renderer-side evaluation failures, reported in the tool result (spec: `error`). */
  get errors(): SurfaceError[] {
    return [...this.problems];
  }

  /** Surface metadata envelope (the SDK accessor pattern), including `extensions`. */
  get metadata(): SurfaceModel["metadata"] {
    return this.surface.metadata;
  }

  setMetadata(metadata: SurfaceModel["metadata"]): void {
    this.surface.metadata = metadata;
    this.options.onInvalidate();
  }

  setExtension(key: string, value: unknown): void {
    this.surface.setExtension(key, value);
    this.options.onInvalidate();
  }

  removeExtension(key: string): void {
    this.surface.removeExtension(key);
    this.options.onInvalidate();
  }

  onMetadataChanged(listener: Parameters<SurfaceModel["onMetadataChanged"]["subscribe"]>[0]): { unsubscribe(): void } {
    return this.surface.onMetadataChanged.subscribe(listener);
  }

  /** Feed ordered A2UI updates; the caller validated them already. */
  apply(messages: JsonValue[]): void {
    const deleting = messages.some((message) => isRecord(message) && isRecord(message.deleteSurface));
    this.processor.processMessages(messages as Parameters<MessageProcessor["processMessages"]>[0]);
    if (!deleting)
      this.state = compactSurfaceState([...this.state, ...messages], this.options.registry, {
        metadata: this.surface.metadata,
      });
    this.options.onInvalidate();
    // Renderer-side functions and checks can settle after the synchronous pass.
    setTimeout(() => {
      if (!this.disposed) this.options.onInvalidate();
    }, 0);
  }

  /** Current compact state, with locally edited data for `sendDataModel` surfaces. */
  snapshot(): JsonValue[] {
    const model = this.surface.dataModel.get("/");
    const first = this.state[0];
    if (!isRecord(first) || !isRecord(first.createSurface)) return this.state;
    const updates: JsonValue[] = [];
    if (model !== undefined)
      updates.push({ version: "1.0", updateDataModel: { surfaceId: this.id, value: model as JsonValue } });
    return compactSurfaceState([...this.state, ...updates], this.options.registry, { metadata: this.surface.metadata });
  }

  /** The data model, for the turn-boundary capability envelope. */
  model(): JsonValue {
    return (this.surface.dataModel.get("/") ?? {}) as JsonValue;
  }

  dispatchAction(action: RuntimeAction): void {
    if (!this.limiter.take()) {
      if (!this.limited) {
        this.limited = true;
        this.options.notify(
          `A2UI surface ${this.id} is emitting too many actions; extra turns are dropped.`,
          "warning",
        );
      }
      return;
    }
    void Promise.resolve(action()).catch(() => {});
    this.options.onInvalidate();
  }

  private deliver(message: JsonValue): void {
    // The SDK serializes `a2uiRendererDataModel` from the surfaces that opted in.
    const envelope = this.sendDataModel ? this.processor.getRendererDataModel("1.0") : undefined;
    const metadata = envelope ? ({ a2uiRendererDataModel: envelope } as unknown as JsonValue) : undefined;
    this.options.onOutbound(message, metadata);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWatching?.();
    this.warningSubscription?.unsubscribe();
    this.errorSubscription?.unsubscribe();
    try {
      this.resolver.dispose();
    } catch {
      /* the processor may already be gone */
    }
    this.processor.dispose();
  }
}
