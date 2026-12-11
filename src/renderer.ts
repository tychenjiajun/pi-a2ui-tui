import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  Image,
  Input,
  Loader,
  Markdown,
  SelectList,
  SettingsList,
  Text,
  getCapabilities,
  visibleWidth,
  type Component,
  type SelectItem,
  type SettingItem,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { MAX_IMAGE_BYTES as IMAGE_BYTE_LIMIT, sanitizeText } from "./protocol.js";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { getValue } from "@a2ui/web_core/reactivity";
import { ResolvedBinding, isComponentNode, type ComponentNode } from "@a2ui/web_core/resolution";
import type { DataModel } from "@a2ui/web_core/state";
import type { ComponentApi } from "@a2ui/web_core/catalog";
import { childNodes } from "./tree.js";
export { childNodes } from "./tree.js";

export type SurfaceAction = () => void | Promise<void>;

/** Theme adapters built from the surface's theme, never from a global one. */
export function markdownTheme(theme: Theme) {
  return {
    heading: (text: string) => theme.fg("mdHeading", text),
    link: (text: string) => theme.fg("mdLink", text),
    linkUrl: (text: string) => theme.fg("mdLinkUrl", text),
    code: (text: string) => theme.fg("mdCode", text),
    codeBlock: (text: string) => theme.fg("mdCodeBlock", text),
    codeBlockBorder: (text: string) => theme.fg("mdCodeBlockBorder", text),
    quote: (text: string) => theme.fg("mdQuote", text),
    quoteBorder: (text: string) => theme.fg("mdQuoteBorder", text),
    hr: (text: string) => theme.fg("mdHr", text),
    listBullet: (text: string) => theme.fg("mdListBullet", text),
    bold: (text: string) => theme.bold(text),
    italic: (text: string) => theme.italic(text),
    underline: (text: string) => theme.underline(text),
    strikethrough: (text: string) => theme.strikethrough(text),
  };
}

export function selectListTheme(theme: Theme) {
  return {
    selectedPrefix: (text: string) => theme.fg("accent", text),
    selectedText: (text: string) => theme.fg("accent", text),
    description: (text: string) => theme.fg("muted", text),
    scrollInfo: (text: string) => theme.fg("muted", text),
    noMatch: (text: string) => theme.fg("muted", text),
  };
}

export function settingsListTheme(theme: Theme) {
  return {
    label: (text: string, selected: boolean) => (selected ? theme.fg("accent", text) : text),
    value: (text: string, selected: boolean) => (selected ? theme.fg("accent", text) : theme.fg("muted", text)),
    description: (text: string) => theme.fg("dim", text),
    cursor: theme.fg("accent", "→ "),
    hint: (text: string) => theme.fg("dim", text),
  };
}

/**
 * Themes are applied as literal escape codes inside rendered lines, so cached
 * lines must be invalidated when the user switches themes mid-session. Every
 * token a cached widget may emit is sampled: markdown renders through the
 * `md*` tokens, which can move without `accent` moving.
 */
const CACHED_THEME_TOKENS = [
  "accent",
  "muted",
  "error",
  "border",
  "mdHeading",
  "mdLink",
  "mdLinkUrl",
  "mdCode",
  "mdCodeBlock",
  "mdCodeBlockBorder",
  "mdQuote",
  "mdQuoteBorder",
  "mdHr",
  "mdListBullet",
] as const;

function themeSignature(theme: Theme): string {
  return CACHED_THEME_TOKENS.map((token) => theme.fg(token, "|")).join("");
}

export type Props = Record<string, unknown>;

export interface RenderHost {
  /** Absent outside TUI mode: the surface then renders once as plain text. */
  tui?: TUI;
  theme: Theme;
  onInvalidate(): void;
  onAction(node: ComponentNode, action: SurfaceAction): void;
}

export interface NodeWidget extends Component {
  readonly node: ComponentNode;
  readonly interactive: boolean;
  /** Absolute row of this widget inside the surface body, set by the layout. */
  top: number;
  update?(props: Props): void;
  handleInput?(data: string): boolean;
  activate?(): void;
  setFocused?(focused: boolean): void;
  dispose?(): void;
}

/** A trusted terminal implementation attached to its catalog component API. */
export interface WidgetDefinition {
  create(context: WidgetContext, node: ComponentNode): NodeWidget;
  interactive?(props: Props): boolean;
  children?(props: Props): ComponentNode[];
  inputHints?(props: Props): string[];
}

export interface TuiComponentApi extends ComponentApi {
  readonly widget: WidgetDefinition;
}

export function widgetDefinition(node: ComponentNode): WidgetDefinition | undefined {
  const widget = (node.impl as Partial<TuiComponentApi> | undefined)?.widget;
  return widget && typeof widget.create === "function" ? widget : undefined;
}

export interface WidgetContext {
  readonly host: RenderHost;
  readonly dataModel: DataModel;
  notify(message: string, level?: "info" | "warning" | "error"): void;
  build(node: ComponentNode): NodeWidget;
  registerStop(widget: NodeWidget): void;
}

/** A resolved prop holds either a literal or a `ResolvedBinding` snapshot. */
export function bindingValue<T = unknown>(input: unknown): T | undefined {
  if (input instanceof ResolvedBinding) return input.value as T;
  return input as T;
}

export function writable(input: unknown): ((next: unknown) => void) | undefined {
  if (input && typeof input === "object" && typeof (input as { set?: unknown }).set === "function")
    return (input as { set: (next: unknown) => void }).set;
  return undefined;
}

/** Surface text is untrusted: never let it move the cursor or reorder the screen. */
export function clean(text: string): string {
  return sanitizeText(text, true);
}

export function asString(input: unknown, fallback = ""): string {
  const raw = bindingValue(input);
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === "string") return clean(raw);
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  return fallback;
}

function asNumber(input: unknown): number | undefined {
  const raw = bindingValue(input);
  return typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : undefined;
}

function asBoolean(input: unknown): boolean {
  return bindingValue(input) === true;
}

export type AccessibilityLive = "off" | "polite" | "assertive";

/** One node's protocol accessibility state, resolved from `@accessibility`. */
export interface AccessibilityEntry {
  componentId: string;
  type: string;
  label?: string;
  description?: string;
  live?: AccessibilityLive;
  hidden: boolean;
  interactive: boolean;
}

interface ResolvedAccessibility {
  label?: string;
  description?: string;
  live?: AccessibilityLive;
  hidden: boolean;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || value instanceof ResolvedBinding) return undefined;
  return value as Record<string, unknown>;
}

/**
 * The Core SDK's binder mirrors `@accessibility` onto `props.accessibility`,
 * resolving each Dynamic value. This adapter reads that mirror without
 * re-implementing binding or coercion.
 */
function accessibilityOf(props: Props): ResolvedAccessibility {
  const raw = recordOf(props.accessibility);
  if (!raw) return { hidden: false };
  const live = raw.live === "off" || raw.live === "polite" || raw.live === "assertive" ? raw.live : undefined;
  const label = asString(raw.label);
  const description = asString(raw.description);
  return {
    hidden: asBoolean(raw.hidden),
    ...(label ? { label } : {}),
    ...(description ? { description } : {}),
    ...(live ? { live } : {}),
  };
}

function isHiddenNode(node: ComponentNode): boolean {
  return accessibilityOf((getValue(node.props) ?? {}) as Props).hidden;
}

/** Visible content is a component's default accessible name (spec: inferred semantics). */
const LABEL_PROPS = ["label", "text", "markdown", "alt", "placeholder"] as const;

function inferredLabel(props: Props, accessibility: ResolvedAccessibility): string | undefined {
  if (accessibility.label) return accessibility.label;
  for (const key of LABEL_PROPS) {
    const value = asString(props[key]);
    if (value) return value;
  }
  return undefined;
}

function isInteractiveNode(node: ComponentNode, props: Props): boolean {
  return widgetDefinition(node)?.interactive?.(props) ?? isAction(props.action);
}

function childrenOf(node: ComponentNode, props: Props): ComponentNode[] {
  return widgetDefinition(node)?.children?.(props) ?? childNodes(props);
}

function asChildren(input: unknown): ComponentNode[] {
  const raw = bindingValue(input);
  if (Array.isArray(raw)) return raw.filter(isComponentNode);
  if (isComponentNode(raw)) return [raw];
  return [];
}

function isAction(input: unknown): input is SurfaceAction {
  return typeof input === "function";
}

export function absolutePath(base: string, path: string): string {
  if (path.startsWith("/")) return path;
  if (!path) return base || "/";
  return `${base === "/" ? "" : base}/${path}`;
}

/** Zero-width terminal markers that occupy no columns but must be preserved. */
// oxlint-disable-next-line eslint/no-control-regex -- APC cursor markers are the target
const APC = /\u001b_[^\u0007]*\u0007/g;

function widthOf(line: string): number {
  return visibleWidth(line.replace(APC, ""));
}

/** Visible width without the padding a component fills its column with. */
function naturalWidth(line: string): number {
  // oxlint-disable-next-line eslint/no-control-regex -- stripping a trailing ANSI reset
  const stripped = line.replace(/(\u001b\[[0-9;]*m)+$/g, "").replace(/\s+$/, "");
  return widthOf(stripped);
}

/** Copy zero-width marker and escape sequences verbatim, counting no columns. */
function truncate(line: string, width: number): string {
  let out = "";
  let used = 0;
  let rest = line;
  while (rest) {
    // oxlint-disable-next-line eslint/no-control-regex -- copying markers verbatim
    const marker = /^(\u001b_[^\u0007]*\u0007|\u001b\[[0-9;:?]*[A-Za-z])/.exec(rest);
    if (marker) {
      out += marker[0];
      rest = rest.slice(marker[0].length);
      continue;
    }
    const char = String.fromCodePoint(rest.codePointAt(0)!);
    const columns = visibleWidth(char);
    if (used + columns > width) break;
    out += char;
    used += columns;
    rest = rest.slice(char.length);
  }
  return out;
}

function truncateFrom(line: string, start: number): string {
  let out = "";
  let used = 0;
  let rest = line;
  while (rest) {
    // oxlint-disable-next-line eslint/no-control-regex -- copying markers verbatim
    const marker = /^(\u001b_[^\u0007]*\u0007|\u001b\[[0-9;:?]*[A-Za-z])/.exec(rest);
    if (marker) {
      out += marker[0];
      rest = rest.slice(marker[0].length);
      continue;
    }
    const char = String.fromCodePoint(rest.codePointAt(0)!);
    used += visibleWidth(char);
    if (used > start) out += char;
    rest = rest.slice(char.length);
  }
  return out;
}

/** Compose one rendered column into a line without leaking ANSI state. */
function compose(base: string, overlay: string, start: number, overlayWidth: number, total: number): string {
  const before = widthOf(base) >= start ? truncate(base, start) : base + " ".repeat(start - widthOf(base));
  const overlayPadded = overlay + " ".repeat(Math.max(0, overlayWidth - widthOf(overlay)));
  const tail = widthOf(base) > start + overlayWidth ? truncateFrom(base, start + overlayWidth) : "";
  return truncate(before + overlayPadded + tail, total);
}

function padLines(lines: readonly string[], width: number, left: number, right: number): string[] {
  const inner = Math.max(0, width - left - right);
  return lines.map((line) => {
    const clipped = truncate(line, inner);
    return " ".repeat(left) + clipped + " ".repeat(Math.max(0, inner - widthOf(clipped))) + " ".repeat(right);
  });
}

function clipLines(lines: readonly string[], width: number): string[] {
  return lines.map((line) => truncate(line, width));
}

export class SurfaceRenderer {
  private readonly cache = new Map<string, NodeWidget>();
  private readonly definitions = new Map<string, WidgetDefinition | undefined>();
  private stops: NodeWidget[] = [];
  private focus: string | undefined;
  private lastFocusIndex = 0;
  private rendered: string[] = [];
  private entries: AccessibilityEntry[] = [];
  private readonly announced = new Map<string, string>();
  private readonly context: WidgetContext;

  constructor(
    private readonly host: RenderHost,
    private readonly rootNode: () => ComponentNode | undefined,
    dataModel: DataModel,
    notify: (message: string, level?: "info" | "warning" | "error") => void,
  ) {
    this.context = {
      host,
      dataModel,
      notify,
      build: (node) => this.build(node),
      registerStop: (widget) => {
        if (!this.stops.includes(widget)) this.stops.push(widget);
      },
    };
  }

  /** The last rendered body lines, without any card chrome. */
  get lines(): readonly string[] {
    return this.rendered;
  }

  get focusIndex(): number {
    return Math.max(
      0,
      this.stops.findIndex((stop) => stop.node.instanceId === this.focus),
    );
  }

  get stopsCount(): number {
    return this.stops.length;
  }

  /** Check the resolved tree without laying out a card that may never have rendered. */
  hasVisibleControls(): boolean {
    const visit = (node: ComponentNode): boolean => {
      const props = getValue(node.props) ?? {};
      if (accessibilityOf(props).hidden || node.state === "unknown-type" || !widgetDefinition(node)) return false;
      return isInteractiveNode(node, props) || childrenOf(node, props).some(visit);
    };
    const root = this.rootNode();
    return root ? visit(root) : false;
  }

  /** Component types present in the tree that this catalog does not implement. */
  unsupported(): string[] {
    const found = new Set<string>();
    const walk = (node: ComponentNode) => {
      if (node.state === "unknown-type" || (node.state === "resolved" && !widgetDefinition(node))) found.add(node.type);
      const props = getValue(node.props) ?? {};
      for (const child of childrenOf(node, props)) walk(child);
    };
    const root = this.rootNode();
    if (root) walk(root);
    return [...found];
  }

  /** Release removed instances even when a card is currently folded. */
  reconcile(): void {
    const root = this.rootNode();
    const live = new Map<string, ComponentNode>();
    const visit = (node: ComponentNode): void => {
      if (live.has(node.instanceId)) return;
      live.set(node.instanceId, node);
      for (const child of childrenOf(node, getValue(node.props) ?? {})) visit(child);
    };
    if (root) visit(root);
    for (const [id, widget] of this.cache) {
      const node = live.get(id);
      if (node === widget.node && this.definitions.get(id) === widgetDefinition(node)) continue;
      widget.dispose?.();
      this.cache.delete(id);
      this.definitions.delete(id);
      this.focusFlags.delete(id);
    }
    this.stops = this.stops.filter((widget) => this.cache.get(widget.node.instanceId) === widget);
    this.entries = [];
  }

  render(width: number): string[] {
    this.reconcile();
    const root = this.rootNode();
    this.stops = [];
    if (!root) {
      this.entries = [];
      this.rendered = [this.host.theme.fg("muted", "Waiting for the surface root…")];
      return this.rendered;
    }
    this.entries = this.collectAccessibility(root);
    this.announceLiveRegions();
    if (isHiddenNode(root)) {
      this.rendered = [];
      this.applyFocus();
      return this.rendered;
    }
    const widget = this.build(root);
    widget.top = 0;
    this.rendered = clipLines(widget.render(width), width);
    this.applyFocus();
    return this.rendered;
  }

  /** The protocol accessibility view of the current tree. */
  accessibility(): AccessibilityEntry[] {
    if (!this.entries.length) {
      const root = this.rootNode();
      if (root) this.entries = this.collectAccessibility(root);
    }
    return this.entries;
  }

  /** The accessible name/description of the focused component. */
  describeFocused(): AccessibilityEntry | undefined {
    const entries = this.accessibility();
    return entries.find((entry) => entry.componentId === this.focus) ?? entries.find((entry) => entry.interactive);
  }

  private collectAccessibility(root: ComponentNode): AccessibilityEntry[] {
    const entries: AccessibilityEntry[] = [];
    const walk = (node: ComponentNode, inheritedHidden: boolean) => {
      const props = (getValue(node.props) ?? {}) as Props;
      const accessibility = accessibilityOf(props);
      const hidden = inheritedHidden || accessibility.hidden;
      const interactive = isInteractiveNode(node, props);
      if (accessibility.label || accessibility.description || accessibility.live || interactive) {
        const label = inferredLabel(props, accessibility);
        entries.push({
          componentId: node.componentId,
          type: node.type,
          hidden,
          interactive,
          ...(label ? { label } : {}),
          ...(accessibility.description ? { description: accessibility.description } : {}),
          ...(accessibility.live ? { live: accessibility.live } : {}),
        });
      }
      if (hidden) return;
      for (const child of childrenOf(node, props)) walk(child, hidden);
    };
    walk(root, false);
    return entries;
  }

  /** A terminal live region: changed text is announced through the host. */
  private announceLiveRegions(): void {
    for (const entry of this.entries) {
      if (!entry.live || entry.live === "off" || entry.hidden) continue;
      const text = entry.label ?? entry.description ?? "";
      const previous = this.announced.get(entry.componentId);
      this.announced.set(entry.componentId, text);
      if (previous !== undefined && previous !== text && text)
        this.context.notify(text, entry.live === "assertive" ? "warning" : "info");
    }
  }

  private applyFocus(): void {
    if (!this.stops.length) {
      this.focus = undefined;
      this.focusFlags.clear();
      return;
    }
    const index = this.stops.findIndex((stop) => stop.node.instanceId === this.focus);
    // A focused control can vanish (hidden subtree, filtered collection, replaced
    // component). Stay at its position instead of jumping back to the first one.
    if (index < 0) this.focus = this.stops[Math.min(this.lastFocusIndex, this.stops.length - 1)]!.node.instanceId;
    else this.lastFocusIndex = index;
    let changed = false;
    for (const stop of this.stops) {
      const focused = stop.node.instanceId === this.focus;
      if (this.focusFlags.get(stop.node.instanceId) === focused) continue;
      this.focusFlags.set(stop.node.instanceId, focused);
      stop.setFocused?.(focused);
      changed = true;
    }
    if (changed) setTimeout(() => this.host.onInvalidate(), 0);
  }

  private readonly focusFlags = new Map<string, boolean>();

  private build(node: ComponentNode): NodeWidget {
    if (isHiddenNode(node)) return new HiddenWidget(this.context, node);
    let widget = this.cache.get(node.instanceId);
    const definition = node.state === "unknown-type" ? undefined : widgetDefinition(node);
    if (!widget || this.definitions.get(node.instanceId) !== definition) {
      widget?.dispose?.();
      widget = definition ? definition.create(this.context, node) : new UnsupportedWidget(this.context, node);
      this.cache.set(node.instanceId, widget);
      this.definitions.set(node.instanceId, definition);
    }
    widget.update?.(getValue(node.props) ?? {});
    if (widget.interactive) this.context.registerStop(widget);
    return widget;
  }

  /** Help for the focused control; do not advertise actions it has not bound. */
  inputHints(): string[] {
    const stop = this.stops.find((entry) => entry.node.instanceId === this.focus);
    if (!stop) return [];
    return (
      widgetDefinition(stop.node)?.inputHints?.(getValue(stop.node.props) ?? {}) ??
      (stop.activate ? ["Enter activate"] : [])
    );
  }

  handleInput(data: string): boolean {
    return this.stops.find((stop) => stop.node.instanceId === this.focus)?.handleInput?.(data) ?? false;
  }

  activateFocused(): boolean {
    const stop = this.stops.find((entry) => entry.node.instanceId === this.focus);
    if (!stop?.activate) return false;
    stop.activate();
    return true;
  }

  cycle(delta: number): boolean {
    if (!this.stops.length) return false;
    const current = this.stops.findIndex((stop) => stop.node.instanceId === this.focus);
    const next =
      this.stops[
        ((((current < 0 ? 0 : current) + delta) % this.stops.length) + this.stops.length) % this.stops.length
      ]!;
    this.focus = next.node.instanceId;
    for (const stop of this.stops) {
      this.focusFlags.set(stop.node.instanceId, stop === next);
      stop.setFocused?.(stop === next);
    }
    this.host.onInvalidate();
    return true;
  }

  /** Focus the row under a body-local y coordinate. */
  focusAt(row: number): boolean {
    const hit = this.stops.filter((stop) => stop.top <= row).sort((a, b) => b.top - a.top)[0];
    if (!hit) return false;
    this.focus = hit.node.instanceId;
    for (const stop of this.stops) {
      this.focusFlags.set(stop.node.instanceId, stop === hit);
      stop.setFocused?.(stop === hit);
    }
    this.host.onInvalidate();
    return true;
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "press" && event.type !== "click") return undefined;
    if (!this.focusAt(event.y)) return undefined;
    if (event.type === "click" && (event.clickCount ?? 1) > 1) this.activateFocused();
    return { handled: true };
  }

  dispose(): void {
    for (const widget of this.cache.values()) widget.dispose?.();
    this.cache.clear();
    this.definitions.clear();
    this.focusFlags.clear();
    this.announced.clear();
    this.entries = [];
    this.stops = [];
    this.rendered = [];
  }
}

abstract class Widget implements NodeWidget {
  top = 0;
  interactive = false;
  protected props: Props = {};
  constructor(
    protected readonly context: WidgetContext,
    readonly node: ComponentNode,
  ) {}
  update(props: Props): void {
    this.props = props;
  }
  abstract render(width: number): string[];
  abstract invalidate(): void;
  protected action(input: unknown): SurfaceAction | undefined {
    return isAction(input) ? input : undefined;
  }
  protected dispatch(input: unknown): void {
    const action = this.action(input);
    if (action) this.context.host.onAction(this.node, action);
  }
  protected theme(): Theme {
    return this.context.host.theme;
  }
}

class TextWidget extends Widget {
  protected focused = false;
  constructor(context: WidgetContext, node: ComponentNode) {
    super(context, node);
    this.interactive = isAction(getValue(node.props)?.action);
  }
  override update(props: Props): void {
    super.update(props);
    this.interactive = isAction(props.action);
  }
  setFocused(focused: boolean): void {
    this.focused = focused;
  }
  handleInput(data: string): boolean {
    if (data !== "\r" && data !== "\n" && data !== " ") return false;
    this.activate();
    return true;
  }
  activate(): void {
    this.dispatch(this.props.action);
  }
  protected text(): string {
    return asString(this.props.text);
  }
  render(width: number): string[] {
    const theme = this.theme();
    const variant = this.props.variant;
    const token = typeof this.props.color === "string" ? (this.props.color as never) : undefined;
    const color = token ?? (variant === "caption" ? "muted" : variant === "heading" ? "accent" : undefined);
    let content = this.text();
    if (color) content = theme.fg(color as never, content);
    if (asBoolean(this.props.bold) || variant === "heading") content = theme.bold(content);
    if (asBoolean(this.props.italic)) content = theme.italic(content);
    if (asBoolean(this.props.underline)) content = theme.underline(content);
    if (this.interactive) content = (this.focused ? theme.fg("accent", "▸ ") : "  ") + content;
    const paddingX = asNumber(this.props.paddingX) ?? 0;
    const paddingY = asNumber(this.props.paddingY) ?? 0;
    const rendered = [...new Text(content, paddingX, paddingY).render(width)];
    const maxLines = asNumber(this.props.maxLines);
    if (maxLines !== undefined && rendered.length > maxLines) {
      const kept = rendered.slice(0, maxLines);
      kept[maxLines - 1] = truncate((kept[maxLines - 1] ?? "").replace(/\s+$/, "") + "…", width);
      return clipLines(kept, width);
    }
    return clipLines(rendered, width);
  }
  invalidate(): void {}
}

class MarkdownWidget extends TextWidget {
  private readonly cache = new Map<string, string[]>();
  protected override text(): string {
    return asString(this.props.markdown);
  }
  override render(width: number): string[] {
    const markdown = this.text();
    const theme = this.theme();
    const key = [
      width,
      this.interactive ? 1 : 0,
      this.focused ? 1 : 0,
      asNumber(this.props.maxLines) ?? "",
      themeSignature(theme),
      markdown,
    ].join("\u0000");
    const cached = this.cache.get(key);
    if (cached) return cached;
    // Parsing and wrapping markdown is the expensive part of a frame, and
    // measurement plus layout can ask for the same width twice.
    let lines = new Markdown(markdown, 0, 0, markdownTheme(theme) as never).render(width);
    const maxLines = asNumber(this.props.maxLines);
    if (maxLines !== undefined && lines.length > maxLines) lines = lines.slice(0, maxLines);
    if (this.interactive) {
      const marker = this.focused ? theme.fg("accent", "▸ ") : "  ";
      lines = lines.map((line) => marker + line);
    }
    const rendered = clipLines(lines, width);
    if (this.cache.size >= 8) this.cache.clear();
    this.cache.set(key, rendered);
    return rendered;
  }
}

class SpacerWidget extends Widget {
  render(): string[] {
    return Array.from({ length: asNumber(this.props.lines) ?? 1 }, () => "");
  }
  invalidate(): void {}
}

abstract class StackWidget extends Widget {
  protected kids: NodeWidget[] = [];
  abstract render(width: number): string[];
  protected gap = 0;
  protected align: "stretch" | "start" | "center" | "end" = "stretch";
  override update(props: Props): void {
    super.update(props);
    this.gap = Math.min(8, asNumber(props.gap) ?? 0);
    this.align = props.align === "start" || props.align === "center" || props.align === "end" ? props.align : "stretch";
    this.kids = asChildren(props.children)
      .filter((child) => !isHiddenNode(child))
      .map((child) => this.context.build(child));
  }
  invalidate(): void {
    for (const kid of this.kids) kid.invalidate();
  }
}

class VStackWidget extends StackWidget {
  render(width: number): string[] {
    const out: string[] = [];
    let y = this.top;
    for (const [index, kid] of this.kids.entries()) {
      kid.top = y;
      const lines = kid.render(width);
      out.push(...lines);
      y += lines.length;
      if (index < this.kids.length - 1) {
        for (let i = 0; i < this.gap; i++) out.push("");
        y += this.gap;
      }
    }
    return clipLines(out, width);
  }
}

class HStackWidget extends StackWidget {
  render(width: number): string[] {
    if (!this.kids.length) return [];
    // Column widths need every child's natural width, so the first pass measures
    // at the full width. Reuse those lines where the column keeps that width.
    const measured = this.kids.map((kid) => kid.render(width));
    const intrinsic = measured.map((lines) => lines.reduce((max, line) => Math.max(max, naturalWidth(line)), 0));
    const total = intrinsic.reduce((sum, value) => sum + value, 0) + this.gap * (this.kids.length - 1);
    const widths = total <= width ? this.grow(intrinsic, width - total) : this.shrink(intrinsic, width);
    const rendered = this.kids.map((kid, index) => {
      const columnWidth = widths[index]!;
      if (columnWidth === 0) return [];
      return columnWidth === width ? measured[index]! : kid.render(columnWidth);
    });
    const height = rendered.reduce((max, lines) => Math.max(max, lines.length), 0);
    const out = Array.from({ length: height }, () => "");
    let x = 0;
    for (const [index, lines] of rendered.entries()) {
      const columnWidth = widths[index]!;
      const offset =
        this.align === "center"
          ? Math.floor((height - lines.length) / 2)
          : this.align === "end"
            ? height - lines.length
            : 0;
      this.kids[index]!.top = this.top + offset;
      for (const [row, line] of lines.entries()) {
        const target = row + offset;
        if (target < 0 || target >= height) continue;
        out[target] = compose(out[target]!, line, x, columnWidth, width);
      }
      x += columnWidth + this.gap;
    }
    return clipLines(out, width);
  }
  private grow(intrinsic: number[], extra: number): number[] {
    if (!intrinsic.length) return [];
    const widths = [...intrinsic];
    widths[widths.length - 1] = widths[widths.length - 1]! + extra;
    return widths;
  }
  private shrink(intrinsic: number[], width: number): number[] {
    const budget = Math.max(1, width - this.gap * Math.max(0, this.kids.length - 1));
    const total = intrinsic.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return intrinsic.map(() => Math.max(1, Math.floor(budget / intrinsic.length)));
    return intrinsic.map((value) => Math.max(1, Math.floor((value * budget) / total)));
  }
}

class BoxWidget extends TextWidget {
  private child?: NodeWidget;
  override update(props: Props): void {
    super.update(props);
    const child = asChildren(props.child)[0];
    this.child = child && !isHiddenNode(child) ? this.context.build(child) : undefined;
  }
  render(width: number): string[] {
    const marker = this.interactive ? (this.focused ? this.theme().fg("accent", "▸ ") : "  ") : "";
    const available = width;
    if (this.interactive) width = Math.max(1, width - 2);
    const theme = this.theme();
    const padX = Math.min(4, asNumber(this.props.paddingX) ?? 1);
    const padY = Math.min(4, asNumber(this.props.paddingY) ?? 0);
    const border = asBoolean(this.props.border);
    const innerWidth = Math.max(1, width - padX * 2 - (border ? 2 : 0));
    if (this.child) this.child.top = this.top + padY + (border ? 1 : 0);
    const body = this.child ? this.child.render(innerWidth) : [];
    const padded = padLines(body, innerWidth, padX, padX);
    const framed = border
      ? [
          theme.fg("border", "┌" + "─".repeat(Math.max(0, width - 2)) + "┐"),
          ...padded.map((line) => theme.fg("border", "│") + line + theme.fg("border", "│")),
          theme.fg("border", "└" + "─".repeat(Math.max(0, width - 2)) + "┘"),
        ]
      : padded;
    const fill = Array.from({ length: padY }, () => " ".repeat(width));
    const lines = [...fill, ...framed, ...fill];
    const background = typeof this.props.background === "string" ? this.props.background : undefined;
    const styled = background ? lines.map((line) => theme.bg(background as never, line)) : lines;
    return clipLines(
      styled.map((line) => marker + line),
      available,
    );
  }
  invalidate(): void {
    this.child?.invalidate();
  }
}

class InputWidget extends Widget {
  private input = new Input({});
  private selfWrite = false;
  private lastPlaceholder = "";
  private label?: Text;
  private errorText?: Text;
  constructor(context: WidgetContext, node: ComponentNode) {
    super(context, node);
    this.interactive = true;
    this.input.onSubmit = () => this.dispatch(this.props.submit);
  }
  override update(props: Props): void {
    super.update(props);
    const placeholder = asString(props.placeholder);
    if (placeholder !== this.lastPlaceholder) {
      this.lastPlaceholder = placeholder;
      this.input = new Input({
        ...(placeholder ? { placeholder } : {}),
        ...(asString(props.prompt) ? { prompt: asString(props.prompt) } : {}),
      });
      this.input.onSubmit = () => this.dispatch(this.props.submit);
    }
    const external = asString(props.value);
    if (!this.selfWrite && this.input.getValue() !== external) this.input.setValue(external);
    this.selfWrite = false;
  }
  setFocused(focused: boolean): void {
    this.input.focused = focused;
  }
  handleInput(data: string): boolean {
    this.input.handleInput(data);
    this.commit();
    return true;
  }
  private commit(): void {
    const next = this.input.getValue();
    const current = asString(this.props.value);
    if (next === current) return;
    const write = writable(this.props.value);
    if (!write) return;
    this.selfWrite = true;
    write(next);
    this.context.host.onInvalidate();
    setTimeout(() => this.context.host.onInvalidate(), 0);
  }
  render(width: number): string[] {
    const out: string[] = [];
    const label = asString(this.props.label);
    if (label) {
      this.label ??= new Text("", 0, 0);
      this.label.setText(truncate(label, width));
      out.push(...this.label.render(width));
    }
    out.push(...this.input.render(width));
    const errors = bindingValue<unknown>(this.props.validationErrors);
    const first = Array.isArray(errors) && errors.length ? String(errors[0]) : "";
    if (first) {
      this.errorText ??= new Text("", 0, 0);
      this.errorText.setText(this.theme().fg("error", truncate(first, width)));
      out.push(...this.errorText.render(width));
    }
    return clipLines(out, width);
  }
  invalidate(): void {
    this.input.invalidate();
  }
}

class SelectListWidget extends Widget {
  private list?: SelectList;
  private signature = "";
  private focused = false;
  constructor(context: WidgetContext, node: ComponentNode) {
    super(context, node);
    this.interactive = true;
  }
  private items(): SelectItem[] {
    const raw = bindingValue<unknown>(this.props.options);
    if (!Array.isArray(raw)) return [];
    return raw.map((option, index) => {
      const record = (option ?? {}) as Props;
      const label = asString(record.label, asString(record.value, String(index)));
      return {
        value: asString(record.value, String(index)),
        label,
        ...(asString(record.description) ? { description: asString(record.description) } : {}),
      };
    });
  }
  override update(props: Props): void {
    super.update(props);
    const items = this.items();
    const selected = writable(props.value) ? asString(props.value) : undefined;
    const signature = JSON.stringify([items, selected]);
    if (signature === this.signature) return;
    this.signature = signature;
    const maxVisible = Math.min(8, asNumber(props.maxVisible) ?? Math.max(1, items.length));
    const list = new SelectList(items, Math.max(1, maxVisible), selectListTheme(this.theme()) as never);
    const index = selected === undefined ? -1 : items.findIndex((item) => item.value === selected);
    if (index >= 0) list.setSelectedIndex(index);
    list.onSelect = (item) => {
      const write = writable(this.props.value);
      if (write && asString(this.props.value) !== item.value) {
        write(item.value);
        this.context.host.onInvalidate();
      }
      this.dispatch(this.props.select);
    };
    this.list = list;
  }
  setFocused(focused: boolean): void {
    this.focused = focused;
  }
  handleInput(data: string): boolean {
    this.list?.handleInput(data);
    return true;
  }
  render(width: number): string[] {
    const marker = this.focused ? this.theme().fg("accent", "▸ ") : "  ";
    const lines = this.list ? this.list.render(width) : [this.theme().fg("muted", "(no options)")];
    return clipLines(
      lines.map((line) => marker + line),
      width,
    );
  }
  invalidate(): void {
    this.list?.invalidate();
  }
}

class SettingsListWidget extends Widget {
  private list?: SettingsList;
  private signature = "";
  private focused = false;
  constructor(context: WidgetContext, node: ComponentNode) {
    super(context, node);
    this.interactive = true;
  }
  private records(): Props[] {
    const raw = bindingValue<unknown>(this.props.items);
    return Array.isArray(raw) ? (raw as Props[]) : [];
  }
  private items(): SettingItem[] {
    return this.records().map((item) => {
      const path = absolutePath(this.node.dataPath, asString(item.path));
      const current = this.context.dataModel.get(path);
      return {
        id: asString(item.id),
        label: asString(item.label),
        ...(asString(item.description) ? { description: asString(item.description) } : {}),
        currentValue: current === undefined || current === null ? "" : String(current),
        ...(Array.isArray(item.values) ? { values: item.values.map((entry) => String(entry)) } : {}),
      };
    });
  }
  override update(props: Props): void {
    super.update(props);
    const items = this.items();
    const signature = JSON.stringify(items);
    if (signature === this.signature) return;
    this.signature = signature;
    const maxVisible = Math.min(8, asNumber(props.maxVisible) ?? Math.max(1, items.length));
    this.list = new SettingsList(
      items,
      Math.max(1, maxVisible),
      settingsListTheme(this.theme()) as never,
      (id, newValue) => {
        const record = this.records().find((item) => asString(item.id) === id);
        if (!record) return;
        this.context.dataModel.set(absolutePath(this.node.dataPath, asString(record.path)), newValue);
        this.signature = "";
        this.context.host.onInvalidate();
        this.dispatch(this.props.change);
      },
      () => {},
    );
  }
  setFocused(focused: boolean): void {
    this.focused = focused;
  }
  handleInput(data: string): boolean {
    this.list?.handleInput(data);
    return true;
  }
  render(width: number): string[] {
    const marker = this.focused ? this.theme().fg("accent", "▸ ") : "  ";
    const lines = this.list ? this.list.render(width) : [this.theme().fg("muted", "(no settings)")];
    return clipLines(
      lines.map((line) => marker + line),
      width,
    );
  }
  invalidate(): void {
    this.list?.invalidate();
  }
}

class LoaderWidget extends Widget {
  private loader?: Loader;
  private indicatorKey = "";
  override update(props: Props): void {
    super.update(props);
    const key = JSON.stringify([props.frames, props.intervalMs]);
    const tui = this.context.host.tui;
    if (tui && key !== this.indicatorKey) {
      this.loader?.stop();
      this.indicatorKey = key;
      const theme = this.context.host.theme;
      this.loader = new Loader(
        tui,
        (text) => theme.fg("accent", text),
        (text) => theme.fg("muted", text),
        asString(props.message),
        {
          ...(Array.isArray(props.frames) ? { frames: props.frames.map((frame) => clean(String(frame))) } : {}),
          ...(asNumber(props.intervalMs) !== undefined ? { intervalMs: asNumber(props.intervalMs) } : {}),
        },
      );
      this.loader.start();
    }
    this.loader?.setMessage(asString(props.message));
  }
  render(width: number): string[] {
    if (this.loader) return clipLines(this.loader.render(width), width);
    return [this.theme().fg("muted", "… " + asString(this.props.message))];
  }
  invalidate(): void {
    this.loader?.invalidate();
  }
  dispose(): void {
    this.loader?.stop();
  }
}

/** Local images are read on the render path: bound both file size and decoded URI size. */
export const MAX_IMAGE_BYTES = IMAGE_BYTE_LIMIT;
const MAX_IMAGE_URI_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3);

/** Decode a `data:` URI or a local image file within the size budget. */
export function imageSource(source: string): { base64: string; mime: string } | undefined {
  if (!source) return undefined;
  try {
    const data = source.startsWith("data:") ? parseDataUri(source) : localImage(source);
    if (!data || !data.mime.startsWith("image/")) return undefined;
    return data;
  } catch {
    // Unreadable paths fail closed: races, permissions and symlink loops are not images.
    return undefined;
  }
}

class ImageWidget extends TextWidget {
  private signature = "";
  private readonly cache = new Map<number, Component | undefined>();
  override render(width: number): string[] {
    const alt = asString(this.props.alt, "image");
    const source = asString(this.props.src);
    const theme = this.theme();
    const signature = JSON.stringify([
      source,
      alt,
      this.props.maxWidthCells,
      this.props.maxHeightCells,
      getCapabilities().images,
      themeSignature(theme),
    ]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.cache.clear();
    }
    if (!this.cache.has(width)) {
      if (this.cache.size >= 4) this.cache.clear();
      this.cache.set(width, this.decode(source, alt, width));
    }
    const image = this.cache.get(width);
    if (!image) {
      const marker = this.interactive ? (this.focused ? theme.fg("accent", "▸ ") : "  ") : "";
      return [marker + theme.fg("muted", `[image: ${alt}]`)];
    }
    const lines = [...image.render(width)];
    if (!this.interactive) return lines;
    const marker = this.focused ? theme.fg("accent", "▸ ") : "  ";
    return [marker + (lines[0] ?? ""), ...lines.slice(1)];
  }
  private decode(source: string, alt: string, width: number): Component | undefined {
    if (!source) return undefined;
    const capability = getCapabilities().images;
    if (capability !== "kitty" && capability !== "iterm2") return undefined;
    try {
      const data = imageSource(source);
      if (!data) return undefined;
      return new Image(
        data.base64,
        data.mime,
        { fallbackColor: (text: string) => this.theme().fg("muted", text) },
        {
          maxWidthCells: asNumber(this.props.maxWidthCells) ?? Math.max(1, width),
          maxHeightCells: asNumber(this.props.maxHeightCells) ?? 12,
          filename: alt,
        },
      );
    } catch {
      return undefined;
    }
  }
}

/** A regular local image file within the size budget; anything else is ignored. */
function localImage(path: string): { base64: string; mime: string } | undefined {
  if (!isAbsolute(path)) return undefined;
  const mime = mimeOf(path);
  if (!mime.startsWith("image/")) return undefined;
  const stat = statSync(path);
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_BYTES) return undefined;
  const buffer = readFileSync(path);
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return undefined;
  return { base64: buffer.toString("base64"), mime };
}

function mimeOf(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

function parseDataUri(uri: string): { base64: string; mime: string } | undefined {
  if (uri.length > MAX_IMAGE_URI_CHARS) return undefined;
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(uri);
  const base64 = match?.[2];
  if (!match || !base64 || base64.length > MAX_IMAGE_URI_CHARS) return undefined;
  return { mime: match[1]!, base64 };
}

class UnsupportedWidget extends Widget {
  render(width: number): string[] {
    return [truncate(this.theme().fg("warning", `⚠ unsupported component: ${this.node.type}`), width)];
  }
  invalidate(): void {}
}

/** `@accessibility.hidden`: mounted in the tree but absent from the surface. */
class HiddenWidget extends Widget {
  render(): string[] {
    return [];
  }
  invalidate(): void {}
}

function widget(
  implementation: new (context: WidgetContext, node: ComponentNode) => NodeWidget,
  options: Omit<WidgetDefinition, "create"> = {},
): WidgetDefinition {
  return { create: (context, node) => new implementation(context, node), ...options };
}

/** Implementations are attached to catalog APIs, never looked up globally by name. */
export const TUI_WIDGETS = {
  Text: widget(TextWidget),
  Markdown: widget(MarkdownWidget),
  Box: widget(BoxWidget),
  VStack: widget(VStackWidget),
  HStack: widget(HStackWidget),
  Spacer: widget(SpacerWidget),
  Input: widget(InputWidget, {
    interactive: () => true,
    inputHints: (props) => ["Type to edit", isAction(props.submit) ? "Enter submit" : "Enter unbound"],
  }),
  SelectList: widget(SelectListWidget, { interactive: () => true, inputHints: () => ["↑/↓ choose", "Enter select"] }),
  SettingsList: widget(SettingsListWidget, {
    interactive: () => true,
    inputHints: () => ["↑/↓ setting", "Enter/Space change"],
  }),
  Loader: widget(LoaderWidget),
  Image: widget(ImageWidget),
} satisfies Record<string, WidgetDefinition>;
