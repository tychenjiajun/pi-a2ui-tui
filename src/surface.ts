import type { MessageProcessor } from "@a2ui/web_core/processing";
import { NodeResolver } from "@a2ui/web_core/resolution";
import type { SurfaceModel } from "@a2ui/web_core/state";
import { getValue } from "@a2ui/web_core/reactivity";
import { A2uiInputError, isRecord, protocolError, terminalText, type JsonValue } from "./protocol.js";
import { compactSurfaceState, createProcessor } from "./snapshot.js";
import { A2uiEventLimiter } from "./limiter.js";
import { SurfaceRenderer, type AccessibilityEntry, type RenderHost, type SurfaceAction } from "./renderer.js";

export interface SurfaceOptions {
  surfaceId: string;
  cardId: string;
  title: string;
  /** Initial createSurface/update messages. */
  messages: JsonValue[];
  host: () => RenderHost;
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
 * One live surface: the A2UI processor, the resolved node tree, the TUI
 * renderer and the persisted state. No browser, no script, no RPC pipe.
 */
export class Surface {
  readonly renderer: SurfaceRenderer;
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

  constructor(private readonly options: SurfaceOptions) {
    this.processor = createProcessor((message) => this.deliver(message as JsonValue));
    // Expression failures are dispatched once per (code, component, path) while
    // the createSurface batch is applied, so subscribe before processing starts.
    let surface: SurfaceModel | undefined;
    const created = this.processor.onSurfaceCreated((model) => {
      if (surface || model.id !== options.surfaceId) return;
      surface = model;
      this.subscribe(model);
    });
    try {
      this.processor.processMessages(this.options.messages as Parameters<MessageProcessor["processMessages"]>[0]);
      if (!surface) throw new A2uiInputError("INVALID_A2UI", `Surface ${options.surfaceId} was not created.`);
      this.surface = surface;
      this.resolver = new NodeResolver(surface as never);
      const first = options.messages[0];
      const create = isRecord(first) ? first.createSurface : undefined;
      this.sendDataModel = isRecord(create) && create.sendDataModel === true;
      this.state = compactSurfaceState(options.messages);
      this.renderer = new SurfaceRenderer(
        options.host(),
        () => getValue(this.resolver.rootNode) as never,
        surface.dataModel,
        (message, level) => options.notify(terminalText(message), level ?? "warning"),
      );
    } catch (error) {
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
  get cardId(): string {
    return this.options.cardId;
  }
  get title(): string {
    return this.options.title;
  }
  get dead(): boolean {
    return this.disposed;
  }
  get dataModel(): SurfaceModel["dataModel"] {
    return this.surface.dataModel;
  }
  get unsupportedComponents(): string[] {
    return this.renderer.unsupported();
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

  /** Protocol accessibility view: explicit attributes plus inferred semantics. */
  get accessibility(): AccessibilityEntry[] {
    return this.renderer.accessibility();
  }

  describeFocused(): AccessibilityEntry | undefined {
    return this.renderer.describeFocused();
  }

  /** Feed ordered A2UI updates; the caller validated them already. */
  apply(messages: JsonValue[]): void {
    const deleting = messages.some((message) => isRecord(message) && isRecord(message.deleteSurface));
    this.processor.processMessages(messages as Parameters<MessageProcessor["processMessages"]>[0]);
    if (!deleting) this.state = compactSurfaceState([...this.state, ...messages], { metadata: this.surface.metadata });
    this.options.onInvalidate();
    // Renderer-side functions and checks can settle after the synchronous pass.
    setTimeout(() => this.options.onInvalidate(), 0);
  }

  render(width: number): string[] {
    return this.renderer.render(width);
  }

  handleInput(data: string): boolean {
    return this.renderer.handleInput(data);
  }

  /** Current compact state, with locally edited data for `sendDataModel` surfaces. */
  snapshot(): JsonValue[] {
    const model = this.surface.dataModel.get("/");
    const first = this.state[0];
    if (!isRecord(first) || !isRecord(first.createSurface)) return this.state;
    const updates: JsonValue[] = [];
    if (model !== undefined)
      updates.push({ version: "1.0", updateDataModel: { surfaceId: this.id, value: model as JsonValue } });
    return compactSurfaceState([...this.state, ...updates], { metadata: this.surface.metadata });
  }

  /** The data model, for the turn-boundary capability envelope. */
  model(): JsonValue {
    return (this.surface.dataModel.get("/") ?? {}) as JsonValue;
  }

  dispatch(
    node: { context?: { componentModel?: { properties?: Record<string, unknown> } } },
    action: SurfaceAction,
  ): void {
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
    const opened = openUrlOf(node.context?.componentModel?.properties);
    if (opened) this.options.notify(`openUrl: ${opened}`, "info");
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
    this.warningSubscription?.unsubscribe();
    this.errorSubscription?.unsubscribe();
    this.renderer.dispose();
    try {
      this.resolver.dispose();
    } catch {
      /* the processor may already be gone */
    }
    this.processor.dispose();
  }
}

/** Read the raw action payload to surface `openUrl` without a browser. */
function openUrlOf(properties: Record<string, unknown> | undefined): string | undefined {
  const action = properties?.action;
  if (!isRecord(action)) return undefined;
  const call = action.functionCall;
  if (!isRecord(call)) return undefined;
  const name = call["@call"] ?? call.call;
  if (name !== "openUrl") return undefined;
  const args = call.args;
  const url = isRecord(args) ? args.url : undefined;
  return typeof url === "string" ? url : undefined;
}
