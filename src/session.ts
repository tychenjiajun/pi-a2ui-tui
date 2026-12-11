import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { InlineSurfaceCard, type CardState } from "./card.js";
import { Surface, type SurfaceError } from "./surface.js";
import type { RenderHost } from "./renderer.js";
import {
  A2uiInputError,
  errorMessage,
  isRecord,
  plainBlock,
  protocolError,
  terminalText,
  type JsonValue,
} from "./protocol.js";
import { presentMessages, updateMessages } from "./snapshot.js";
import { defaultRegistry } from "./catalog.js";
import type { CatalogRegistry } from "./registry.js";

/** Styling used when there is no TUI (print/json mode): plain text. */
const IDENTITY_THEME = {
  fg: (_token: string, text: string) => text,
  bg: (_token: string, text: string) => text,
  bold: (text: string) => text,
  italic: (text: string) => text,
  underline: (text: string) => text,
} as unknown as Theme;

export interface SurfaceRecord {
  surfaceId: string;
  cardId: string;
  title: string;
  state: JsonValue[];
}

export interface PresentResult {
  surfaceId: string;
  cardId: string;
  title: string;
  warnings: string[];
  errors: SurfaceError[];
  interactive: boolean;
  renderer: "tui" | "text";
  /** Present in non-TUI modes: the surface rendered once as plain text. */
  text?: string;
}

/**
 * Owns live surfaces, their cards and persisted state. The agent manages their
 * business lifecycle with create/update/delete messages; session cleanup only
 * releases runtime resources and does not record business deletions.
 */
export class Session {
  private context?: ExtensionContext;
  private tui?: TUI;
  private theme?: Theme;
  private readonly surfaces = new Map<string, Surface>();
  private readonly cards = new Map<string, InlineSurfaceCard>();
  private readonly titles = new Map<string, string>();
  private readonly errors = new Map<string, string>();
  private readonly order: string[] = [];
  private readonly persisted = new Map<string, string>();
  private previousFocus?: Component;
  private guidanceVisible = true;
  private readonly themeProxy: Theme = new Proxy({} as Theme, {
    get: (_target, property) => {
      const theme = this.theme ?? IDENTITY_THEME;
      const value = (theme as unknown as Record<string | symbol, unknown>)[property as string];
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(theme) : value;
    },
  });

  constructor(
    private readonly pi: ExtensionAPI,
    private catalogs: CatalogRegistry = defaultRegistry,
  ) {}

  /**
   * Deliver one renderer-to-agent message. The A2UI transport contract requires
   * every message to be delivered exactly once, in generation order, so actions
   * are forwarded synchronously and never merged, dropped or reordered.
   */
  private deliver(
    surfaceId: string,
    cardId: string,
    title: string,
    message: JsonValue,
    metadata: JsonValue | undefined,
  ): void {
    this.pi.sendMessage(
      {
        customType: "a2ui-response",
        content: JSON.stringify(metadata === undefined ? { message } : { message, metadata }),
        display: true,
        details: { surfaceId, cardId, title, value: message, ...(metadata ? { metadata } : {}) },
      },
      { deliverAs: "followUp", triggerTurn: true },
    );
  }

  get registry(): CatalogRegistry {
    return this.catalogs;
  }

  /** Resolve inference against the live surface, including after session restoration. */
  catalogForSurface(surfaceId: string): string {
    const surface = this.surfaces.get(surfaceId);
    if (!surface) throw new A2uiInputError("INTEGRITY_ERROR", `Unknown surface ${surfaceId}.`, { surfaceId });
    return surface.catalogId;
  }

  /** Change catalog selection only between live sessions, before restoration. */
  configure(registry: CatalogRegistry): void {
    if (this.surfaces.size)
      throw new A2uiInputError("INTEGRITY_ERROR", "Dispose live surfaces before changing catalogs.");
    this.catalogs = registry;
  }

  get interaction(): { renderer: "tui" | "text"; interactive: boolean } {
    return { renderer: this.tui ? "tui" : "text", interactive: !!this.tui };
  }

  get isTui(): boolean {
    return !!this.tui;
  }

  /** Whether cards show the shortcut and help lines around a surface. */
  get guidance(): boolean {
    return this.guidanceVisible;
  }

  setGuidance(visible: boolean): void {
    if (this.guidanceVisible === visible) return;
    this.guidanceVisible = visible;
    for (const card of this.cards.values()) card.changed();
    this.requestRender();
  }

  /** Capture the TUI and theme without rendering anything above the editor. */
  bind(ctx: ExtensionContext): void {
    this.context = ctx;
    if (ctx.mode !== "tui" || this.tui) return;
    ctx.ui.setWidget("pi-a2ui-tui:host", (tui, theme) => {
      this.tui = tui;
      this.theme = theme;
      return {
        render: () => [],
        invalidate() {},
        dispose: () => {
          this.tui = undefined;
          this.theme = undefined;
          this.dispose();
        },
      };
    });
  }

  requestRender(): void {
    this.tui?.requestRender();
  }

  private host(onAction: RenderHost["onAction"]): RenderHost {
    return {
      ...(this.tui ? { tui: this.tui } : {}),
      theme: this.themeProxy,
      onInvalidate: () => this.requestRender(),
      onAction,
    };
  }

  card(record: { surfaceId: string; cardId: string; title: string }): InlineSurfaceCard {
    const existing = this.cards.get(record.cardId);
    if (existing) return existing;
    const state = (): CardState => {
      const error = this.errors.get(record.surfaceId);
      if (error) return { kind: "error", message: error };
      if (!this.surfaces.has(record.surfaceId)) return { kind: "waiting" };
      return { kind: "ready" };
    };
    const card = new InlineSurfaceCard(
      record.cardId,
      {
        theme: () => this.theme,
        focus: (target) => this.focus(target),
        blur: (target) => this.blur(target),
        requestRender: () => this.requestRender(),
        mouse: this.tui?.mode === "fullscreen",
        guidance: () => this.guidanceVisible,
      },
      () => this.surfaces.get(record.surfaceId),
      () => this.titles.get(record.surfaceId) ?? record.title,
      state,
    );
    this.cards.set(record.cardId, card);
    return card;
  }

  private focus(card: InlineSurfaceCard): void {
    if (!this.tui) return;
    const current = this.focusedComponent();
    // Remember the component that owns the keyboard between cards (Pi's prompt
    // editor) so leaving a card hands input back instead of stranding it.
    if (current && current !== card && !(current instanceof InlineSurfaceCard)) this.previousFocus = current;
    this.tui.setFocus(card);
    card.focused = true;
    this.requestRender();
  }

  private blur(card: InlineSurfaceCard): void {
    if (!this.tui) return;
    if (this.focusedComponent() === card) this.tui.setFocus(this.restoreFocus());
    card.focused = false;
    this.requestRender();
  }

  private focusedComponent(): Component | null {
    const tui = this.tui as (TUI & { getFocusedComponent?(): Component | null }) | undefined;
    return tui?.getFocusedComponent?.() ?? null;
  }

  /** The mounted component that should own input while no card does. */
  private restoreFocus(): Component | null {
    const previous = this.previousFocus;
    if (previous && this.mounted().includes(previous)) return previous;
    // The remembered component can be unmounted (dialog closed, TUI remounted):
    // `setFocus(null)` would swallow every keystroke, so find the prompt editor.
    return (
      this.mounted().find((component) => {
        const candidate = component as Component & { getText?: unknown; handleInput?: unknown };
        return typeof candidate.getText === "function" && typeof candidate.handleInput === "function";
      }) ?? null
    );
  }

  /** Components currently reachable from the TUI root, as input routing sees them. */
  private mounted(): Component[] {
    const found: Component[] = [];
    const seen = new Set<unknown>();
    const children = Array.isArray(this.tui?.children) ? this.tui.children : [];
    const stack: unknown[] = [...children];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      if (typeof (node as Component).render === "function") found.push(node as Component);
      const nested = (node as { children?: unknown }).children;
      if (Array.isArray(nested)) stack.push(...nested);
    }
    return found;
  }

  /** Prefer the newest card with visible controls; keep a read-only card reachable for paging. */
  focusNewest(): boolean {
    let target: InlineSurfaceCard | undefined;
    for (const surfaceId of [...this.order].reverse()) {
      const surface = this.surfaces.get(surfaceId);
      if (!surface) continue;
      const card = this.cards.get(surface.cardId);
      if (!card) continue;
      target ??= card;
      if (surface.renderer.hasVisibleControls()) {
        target = card;
        break;
      }
    }
    if (!target) return false;
    target.open = true;
    this.focus(target);
    return true;
  }

  present(params: { title: string; messages: unknown }): PresentResult {
    const messages = presentMessages(params.messages, this.catalogs);
    const first = messages[0];
    const create = isRecord(first) ? first.createSurface : undefined;
    const surfaceId = isRecord(create) && typeof create.surfaceId === "string" ? create.surfaceId : "";
    if (!surfaceId) throw new A2uiInputError("INVALID_A2UI", "A createSurface message is required.");
    if (this.surfaces.has(surfaceId))
      throw new A2uiInputError("INTEGRITY_ERROR", `Surface ${surfaceId} already exists; use update_a2ui.`, {
        surfaceId,
      });
    const cardId = randomUUID();
    const title = terminalText(params.title).slice(0, 120);
    // A surface id can be reused after deleteSurface; the tombstone of the
    // previous surface must not leak onto the new one.
    this.errors.delete(surfaceId);
    const surface = this.createSurface(surfaceId, cardId, title, messages);
    this.surfaces.set(surfaceId, surface);
    this.titles.set(surfaceId, title);
    this.order.push(surfaceId);
    this.card({ surfaceId, cardId, title });
    this.persist({ surfaceId, cardId, title, state: surface.snapshot() });
    return {
      surfaceId,
      cardId,
      title,
      warnings: surface.unsupportedComponents,
      errors: surface.errors,
      ...this.interaction,
      ...(this.tui ? {} : { text: plainBlock(surface.render(80).join("\n")) }),
    };
  }

  update(
    surfaceId: string,
    messages: unknown,
  ): {
    deleted: boolean;
    warnings: string[];
    errors: SurfaceError[];
    interactive: boolean;
    renderer: "tui" | "text";
    text?: string;
  } {
    const surface = this.surfaces.get(surfaceId);
    if (!surface) throw new A2uiInputError("INTEGRITY_ERROR", `Unknown surface ${surfaceId}.`, { surfaceId });
    const json = updateMessages(surfaceId, messages);
    try {
      surface.apply(json);
    } catch (error) {
      throw protocolError(error);
    }
    const deleting = json.some((message) => isRecord(message) && isRecord(message.deleteSurface));
    if (deleting) {
      const cardId = surface.cardId;
      this.drop(surfaceId);
      this.errors.set(surfaceId, "Surface deleted by the agent.");
      this.pi.appendEntry("a2ui-surface-deleted", { surfaceId, cardId });
      return { deleted: true, warnings: [], errors: [], ...this.interaction };
    }
    const warnings = surface.unsupportedComponents;
    this.errors.delete(surfaceId);
    this.persist({ surfaceId, cardId: surface.cardId, title: surface.title, state: surface.snapshot() });
    return {
      deleted: false,
      warnings,
      errors: surface.errors,
      ...this.interaction,
      ...(this.tui ? {} : { text: plainBlock(surface.render(80).join("\n")) }),
    };
  }

  private createSurface(surfaceId: string, cardId: string, title: string, messages: JsonValue[]): Surface {
    const holder: { surface?: Surface } = {};
    let created: Surface;
    try {
      created = new Surface({
        surfaceId,
        cardId,
        title,
        messages,
        registry: this.catalogs,
        host: () =>
          this.host((node, action) => {
            holder.surface?.dispatch(node as never, action);
          }),
        onOutbound: (message, metadata) => this.deliver(surfaceId, cardId, title, message, metadata),
        notify: (message, level) => this.context?.ui.notify(message, level ?? "warning"),
        onInvalidate: () => this.requestRender(),
      });
    } catch (error) {
      throw protocolError(error);
    }
    holder.surface = created;
    return created;
  }

  private drop(surfaceId: string): void {
    const surface = this.surfaces.get(surfaceId);
    surface?.dispose();
    this.surfaces.delete(surfaceId);
    this.titles.delete(surfaceId);
    this.persisted.delete(surfaceId);
    const index = this.order.indexOf(surfaceId);
    if (index >= 0) this.order.splice(index, 1);
    // A deleted surface must not keep the keyboard: the card stays in the
    // transcript as a tombstone, but input belongs to the prompt again.
    const card = surface ? this.cards.get(surface.cardId) : undefined;
    if (card?.focused) this.blur(card);
    this.requestRender();
  }

  private persist(record: SurfaceRecord): void {
    const signature = JSON.stringify([record.surfaceId, record.title, record.state]);
    if (this.persisted.get(record.surfaceId) === signature) return;
    this.persisted.set(record.surfaceId, signature);
    this.pi.appendEntry("a2ui-surface", record);
  }

  /** Rebuild every surface recorded in the current branch. */
  restore(ctx: ExtensionContext): void {
    this.dispose();
    const records = new Map<string, SurfaceRecord>();
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    for (const entry of branch) {
      if (entry.type !== "custom" || !isRecord(entry.data)) continue;
      const data = entry.data;
      if (entry.customType === "a2ui-surface-deleted" && typeof data.surfaceId === "string") {
        records.delete(data.surfaceId);
        continue;
      }
      if (entry.customType !== "a2ui-surface") continue;
      if (typeof data.surfaceId !== "string" || typeof data.cardId !== "string" || typeof data.title !== "string")
        continue;
      if (!Array.isArray(data.state)) continue;
      records.set(data.surfaceId, {
        surfaceId: data.surfaceId,
        cardId: data.cardId,
        title: terminalText(data.title).slice(0, 120),
        state: data.state as JsonValue[],
      });
    }
    for (const record of records.values()) {
      try {
        const surface = this.createSurface(record.surfaceId, record.cardId, record.title, record.state);
        this.surfaces.set(record.surfaceId, surface);
        this.titles.set(record.surfaceId, record.title);
        this.order.push(record.surfaceId);
      } catch (error) {
        this.errors.set(record.surfaceId, errorMessage(error));
      }
    }
  }

  snapshotForTurn(): { model: Record<string, JsonValue>; snapshots: SurfaceRecord[] } {
    const model: Record<string, JsonValue> = Object.create(null);
    const snapshots: SurfaceRecord[] = [];
    for (const [surfaceId, surface] of this.surfaces) {
      snapshots.push({ surfaceId, cardId: surface.cardId, title: surface.title, state: surface.snapshot() });
      if (surface.sendDataModel) model[surfaceId] = surface.model();
    }
    return { model, snapshots };
  }

  persistTurn(snapshots: SurfaceRecord[]): void {
    for (const record of snapshots) this.persist(record);
  }

  surfaceIds(): string[] {
    return [...this.surfaces.keys()];
  }

  dispose(): void {
    for (const surface of this.surfaces.values()) surface.dispose();
    this.surfaces.clear();
    this.titles.clear();
    this.errors.clear();
    this.order.length = 0;
    this.persisted.clear();
    for (const card of this.cards.values()) if (card.focused) this.blur(card);
    this.cards.clear();
    this.previousFocus = undefined;
    this.requestRender();
  }
}
