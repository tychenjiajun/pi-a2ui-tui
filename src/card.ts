import {
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Surface } from "./surface.js";
import { MAX_BODY_ROWS } from "./protocol.js";

export interface CardHooks {
  theme(): Theme | undefined;
  /** Give keyboard focus to this card. */
  focus(card: InlineSurfaceCard): void;
  /** Return keyboard focus to the editor. */
  blur(card: InlineSurfaceCard): void;
  requestRender(): void;
  mouse: boolean;
  /** Whether shortcut and help lines around the body are shown. Default: true. */
  guidance?(): boolean;
}

export type CardState = { kind: "waiting" } | { kind: "ready" } | { kind: "error"; message: string };

const MAX_COLUMNS = 96;
const FOCUS_SHORTCUT = process.platform === "darwin" ? "Ctrl+Option+A" : "Ctrl+Alt+A";

/**
 * One A2UI surface in the transcript (a tool result or UI-only entry): a header
 * and a paged body of pi-tui lines, followed by contextual keyboard help.
 * The surface stays alive across turns and holds keyboard
 * focus only while the user is looking at it.
 */
export class InlineSurfaceCard implements Component {
  readonly capturesViewportInput = true;
  open = true;
  focused = false;
  private page = 0;
  private width = MAX_COLUMNS;
  private height = 1;
  private body: string[] = [];
  private bodyHeight = 0;
  private actionStart = 0;

  constructor(
    readonly cardId: string,
    readonly hooks: CardHooks,
    readonly surface: () => Surface | undefined,
    private readonly title: () => string,
    private readonly state: () => CardState,
  ) {}

  get pages(): { page: number; pages: number; rows: number } {
    const rows = this.body.length;
    return { page: this.page + 1, pages: Math.max(1, Math.ceil(rows / MAX_BODY_ROWS)), rows };
  }

  changed(invalidateView = true): void {
    if (invalidateView) this.renderText = "";
    this.hooks.requestRender();
  }

  blur(): void {
    this.hooks.blur(this);
  }

  private renderText = "";

  render(available: number): string[] {
    this.width = Math.max(1, Math.min(MAX_COLUMNS, available));
    const theme = this.hooks.theme();
    const guidance = this.hooks.guidance?.() ?? true;
    const title = this.title();
    this.bodyHeight = 0;
    const action = truncateToWidth(
      this.open ? "[Ctrl+Q]" : this.state().kind === "error" ? "[…]" : "[Open]",
      this.width,
    );
    this.actionStart = Math.max(0, this.width - visibleWidth(action));
    const label = truncateToWidth((this.open ? "▾ " : "▸ ") + title, Math.max(0, this.actionStart - 1));
    const padding = " ".repeat(Math.max(0, this.actionStart - visibleWidth(label)));
    const color = this.focused ? "accent" : "toolTitle";
    const header = theme
      ? theme.fg(color, theme.bold(label)) + padding + theme.fg("accent", action)
      : label + padding + action;
    const state = this.state();
    if (state.kind === "waiting") {
      this.height = 1;
      return [header];
    }
    if (state.kind === "error") {
      const line = "  " + truncateToWidth(state.message, Math.max(1, this.width - 2));
      this.height = 2;
      return [header, theme ? theme.fg("error", line) : line];
    }
    if (!this.open) {
      const lines = [header];
      if (guidance) {
        const summary = `${this.pages.rows} row${this.pages.rows === 1 ? "" : "s"} · ${this.hooks.mouse ? "click to open" : `${FOCUS_SHORTCUT} open a card`}`;
        lines.push(...this.helpLines(summary));
      }
      this.height = lines.length;
      return lines;
    }
    const surface = this.surface();
    this.body = surface ? surface.render(this.width) : [];
    const start = Math.min(this.page * MAX_BODY_ROWS, Math.max(0, this.body.length - 1));
    const slice = this.body.slice(start, start + MAX_BODY_ROWS);
    this.bodyHeight = slice.length;
    const lines = [header, ...slice];
    if (this.pages.pages > 1) {
      const rows = `rows ${start + 1}–${start + slice.length} of ${this.body.length}`;
      const position = guidance ? `${rows} · PgUp/PgDn` : rows;
      lines.push(theme ? theme.fg("muted", truncateToWidth("  " + position, this.width)) : position);
    }
    const warnings = surface?.unsupportedComponents ?? [];
    if (warnings.length) {
      const text = "  ⚠ unsupported: " + warnings.join(", ");
      lines.push(theme ? theme.fg("warning", truncateToWidth(text, this.width)) : text);
    }
    for (const problem of surface?.errors ?? []) {
      const text = `  ⚠ ${problem.code}: ${problem.message}`;
      lines.push(theme ? theme.fg("error", truncateToWidth(text, this.width)) : text);
    }
    const hints = this.focused
      ? (surface?.renderer.inputHints() ?? [])
      : [`${FOCUS_SHORTCUT} focus a card`, ...(this.hooks.mouse ? ["click body to focus"] : [])];
    if (surface?.renderer.stopsCount) hints.push("Tab next", "Shift+Tab previous");
    hints.push("Esc chat", "Ctrl+Q fold");
    if (guidance) lines.push(...this.helpLines(hints.join(" · ")));
    this.renderText = lines.join("\n");
    this.height = lines.length;
    return lines;
  }

  private helpLines(text: string): string[] {
    const indent = this.width > 2 ? "  " : "";
    const theme = this.hooks.theme();
    return wrapTextWithAnsi(text, this.width - indent.length).map((line) => {
      const padded = indent + line;
      return theme ? theme.fg("muted", padded) : padded;
    });
  }

  handleInput(data: string): void {
    if (matchesKey(data, "ctrl+q")) {
      this.open = false;
      this.blur();
      this.changed();
      return;
    }
    if (matchesKey(data, "escape")) {
      this.blur();
      this.changed();
      return;
    }
    if (!this.open) {
      if (matchesKey(data, "enter") || matchesKey(data, "space")) {
        this.open = true;
        this.hooks.focus(this);
        this.changed();
      }
      return;
    }
    if (matchesKey(data, "pageUp")) {
      this.page = Math.max(0, this.page - 1);
      this.changed();
      return;
    }
    if (matchesKey(data, "pageDown")) {
      this.page = Math.min(this.pages.pages - 1, this.page + 1);
      this.changed();
      return;
    }
    if (matchesKey(data, "tab")) {
      this.surface()?.renderer.cycle(1);
      this.changed();
      return;
    }
    if (matchesKey(data, "shift+tab")) {
      this.surface()?.renderer.cycle(-1);
      this.changed();
      return;
    }
    const surface = this.surface();
    if (!surface) return;
    const consumed = surface.handleInput(data);
    if (!consumed && (matchesKey(data, "enter") || matchesKey(data, "space"))) surface.renderer.activateFocused();
    this.changed();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.x < 0 || event.x >= this.width || event.y < 0 || event.y >= this.height) return;
    if (event.type !== "press" && event.type !== "click") return undefined;
    if (event.y === 0) {
      if (event.type === "press" && this.state().kind === "ready") {
        if (this.open && event.x >= this.actionStart) this.open = false;
        else this.open = !this.open;
        this.changed();
      }
      return { handled: true, render: false };
    }
    // Card chrome (help, paging and diagnostics) must not activate body actions.
    if (!this.open || event.y > this.bodyHeight) return { handled: true, render: false };
    this.hooks.focus(this);
    const row = this.page * MAX_BODY_ROWS + event.y - 1;
    this.surface()?.renderer.focusAt(row);
    if (event.type === "click" && (event.clickCount ?? 1) > 1) this.surface()?.renderer.activateFocused();
    this.changed();
    return { handled: true, render: false };
  }

  invalidate(): void {
    this.renderText = "";
    this.surface()?.renderer.render(this.width);
  }

  /** The last rendered frame, for tests. */
  get frame(): string {
    return this.renderText;
  }
}
