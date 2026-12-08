import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { Surface } from "../src/surface.js";
import type { RenderHost } from "../src/renderer.js";
import type { JsonValue } from "../src/protocol.js";

const fg = (_token: string, text: string) => text;
const bg = (_token: string, text: string) => text;
const plain = (text: string) => text;

export const plainTheme = {
  fg,
  bg,
  bold: plain,
  italic: plain,
  underline: plain,
  strikethrough: plain,
} as unknown as Theme;

export interface SurfaceFixture {
  surface: Surface;
  outbound: Array<{ message: JsonValue; metadata: JsonValue | undefined }>;
  notices: string[];
  renders: number;
  render(width?: number): string[];
  mouse(x: number, y: number, type?: TuiMouseEvent["type"]): void;
  dispose(): void;
}

export function createSurface(
  components: Array<Record<string, unknown>>,
  dataModel: Record<string, JsonValue> = {},
  options: { title?: string; sendDataModel?: boolean; catalogId?: string | null; theme?: Theme } = {},
): SurfaceFixture {
  const outbound: SurfaceFixture["outbound"] = [];
  const notices: string[] = [];
  const counters = { renders: 0 };
  const holder: { surface?: Surface } = {};
  const host: RenderHost = {
    theme: options.theme ?? plainTheme,
    onInvalidate: () => {
      counters.renders++;
    },
    onAction: (node, action) => {
      holder.surface?.dispatch(node as never, action);
    },
  };
  const create: Record<string, unknown> = { surfaceId: "s1", components };
  if (options.catalogId !== null) create.catalogId = options.catalogId ?? "urn:pi:a2ui:tui:v1";
  if (options.sendDataModel) create.sendDataModel = true;
  if (Object.keys(dataModel).length) create.dataModel = dataModel;
  const surface = new Surface({
    surfaceId: "s1",
    cardId: "c1",
    title: options.title ?? "Test surface",
    messages: [{ version: "1.0", createSurface: create }] as unknown as JsonValue[],
    host: () => host,
    onOutbound: (message, metadata) => {
      outbound.push({ message, metadata });
    },
    notify: (message) => notices.push(message),
    onInvalidate: () => {
      counters.renders++;
    },
  });
  holder.surface = surface;
  const fixture: SurfaceFixture = {
    surface,
    outbound,
    notices,
    get renders() {
      return counters.renders;
    },
    // oxlint-disable-next-line eslint/no-control-regex -- removing fake cursor markers
    render: (width = 48) => surface.render(width).map((line) => line.replace(/\u001b_pi:[a-z]+\u0007/g, "")),
    mouse: (x, y, type = "click") =>
      surface.renderer.handleMouse({
        type,
        x,
        y,
        screenX: x,
        screenY: y,
        button: "left",
        width: 48,
        height: 20,
        shift: false,
        alt: false,
        ctrl: false,
      }),
    dispose: () => surface.dispose(),
  };
  return fixture;
}

export function findLine(lines: string[], needle: string): number {
  return lines.findIndex((line) => line.includes(needle));
}
