import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { pickColorForSelection } from "../../../src/editor/state/eyedropper.ts";
import { useResponsive } from "../../../src/editor/state/responsive.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// Cuentagotas de la tecla C: el color solo vale para la selección con la que se pidió.

/** Sin soltar la conexión, sus plazos de 30 s retienen el proceso de pruebas. */
let dispose: (() => void) | undefined;
after(() => dispose?.());

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: { type: string; ops?: Op[]; intent?: string }[] = [];
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
}

/** `EyeDropper` falso: `open` queda pendiente hasta `finish(hex)`; un `abort` rechaza como el navegador. */
class FakeEyeDropper {
  static opened = 0;
  static finish: ((hex: string) => void) | null = null;
  open({ signal }: { signal?: AbortSignal } = {}) {
    FakeEyeDropper.opened++;
    return new Promise<{ sRGBHex: string }>((resolve, reject) => {
      FakeEyeDropper.finish = (hex) => resolve({ sRGBHex: hex });
      signal?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError")));
    });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const sentOps = () => FakeSocket.last!.sent.filter((m) => m.type === "ops");
let restore: () => void = () => {};

function docWith(count: number): JavDocument {
  let doc = blankDocument("Cuentagotas");
  // Un lote admite 40 ops: de 30 en 30.
  for (let from = 0; from < count; from += 30) {
    const batch = Array.from({ length: Math.min(30, count - from) }, (_, i): Op => ({ op: "insert", parent: null, node: { id: `r${from + i}`, type: "rect", x: (from + i) * 10, y: 0, width: 5, height: 5, fill: "#000000" } }));
    doc = applyOps(doc, batch).doc;
  }
  return doc;
}

function load(doc: JavDocument, selection: string[], docId = "uno") {
  useEditor.setState({ doc, docId, pageId: doc.pages[0]!.id, selection });
}

beforeEach(() => {
  const ws = globalThis.WebSocket;
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  const win = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "http:", host: "localhost:1" } });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { EyeDropper: FakeEyeDropper } });
  FakeEyeDropper.opened = 0;
  dispose = connect();
  FakeSocket.last!.onopen?.();
  FakeSocket.last!.sent = [];
  restore = () => {
    globalThis.WebSocket = ws;
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
    if (win) Object.defineProperty(globalThis, "window", win);
    else Reflect.deleteProperty(globalThis, "window");
  };
});

afterEach(() => {
  useResponsive.getState().setPreview(null);
  for (const t of useToasts.getState().toasts) dismissToast(t.id);
  restore();
});

test("un color por capa elegida, en un solo lote", async () => {
  load(docWith(2), ["r0", "r1"]);
  const done = pickColorForSelection();
  await tick();
  FakeEyeDropper.finish!("#AABBCC");
  await done;
  const [batch] = sentOps();
  assert.equal(batch!.intent, "Cuentagotas");
  assert.deepEqual(batch!.ops!.map((op) => op.op === "update" && (op.props as { fill?: unknown }).fill), ["#aabbcc", "#aabbcc"]);
});

test("si cambia la selección mientras se elige, el selector se cierra y no se pinta nada", async () => {
  load(docWith(2), ["r0"]);
  const done = pickColorForSelection();
  await tick();
  useEditor.setState({ selection: ["r1"] });
  await done;
  assert.equal(sentOps().length, 0);
});

test("si cambia el documento mientras se elige, no se pinta en el otro", async () => {
  load(docWith(1), ["r0"]);
  const done = pickColorForSelection();
  await tick();
  FakeEyeDropper.finish!("#112233");
  useEditor.setState({ docId: "dos" });
  await done;
  assert.equal(sentOps().length, 0);
});

test("41 capas caben en un lote del editor: un solo mensaje", async () => {
  load(docWith(41), Array.from({ length: 41 }, (_, i) => `r${i}`));
  const done = pickColorForSelection();
  await tick();
  FakeEyeDropper.finish!("#112233");
  await done;
  assert.deepEqual(sentOps().map((m) => m.ops!.length), [41]);
});

test("si el perfil responsive cambia y vuelve mientras se elige, el selector se cierra", async () => {
  load(docWith(1), ["r0"]);
  const preview = (profile: "mobile" | "tablet") => useResponsive.getState().setPreview({ docId: useEditor.getState().docId, rootId: "r0", profile, width: 390 });
  preview("mobile");
  const done = pickColorForSelection();
  await tick();
  preview("tablet");
  preview("mobile");
  await done;
  useResponsive.getState().setPreview(null);
  assert.equal(sentOps().length, 0);
});

test("más capas que un lote (1001): no abre el selector y explica el límite", async () => {
  load(docWith(1001), Array.from({ length: 1001 }, (_, i) => `r${i}`));
  await pickColorForSelection();
  assert.equal(FakeEyeDropper.opened, 0);
  assert.equal(sentOps().length, 0);
  assert.match(useToasts.getState().toasts.map((t) => t.message).join("\n"), /como mucho 1000 capas/);
});

test("el color se aplica sobre el documento de ahora: una capa borrada mientras tanto se omite", async () => {
  load(docWith(2), ["r0", "r1"]);
  const done = pickColorForSelection();
  await tick();
  const without = applyOps(useEditor.getState().doc!, [{ op: "delete", id: "r1" }]).doc;
  useEditor.setState({ doc: without });
  FakeEyeDropper.finish!("#445566");
  await done;
  const [batch] = sentOps();
  assert.deepEqual(batch!.ops!.map((op) => (op as { id: string }).id), ["r0"]);
});

function responsiveDoc(): JavDocument {
  return applyOps(blankDocument("Responsive"), [
    { op: "insert", parent: null, node: { id: "page", type: "frame", x: 0, y: 0, width: 1440, height: 600, responsive: { enabled: true } } },
    {
      op: "insert",
      parent: "page",
      node: {
        id: "caja",
        type: "rect",
        width: 100,
        height: 40,
        fill: ["#111111", "#222222"],
        breakpoints: { mobile: { fill: [{ type: "solid", color: "#333333", opacity: 0.4 }, "#444444", "#555555"] } },
      },
    },
  ]).doc;
}

test("en responsive (móvil) parte de los rellenos efectivos del perfil, no de los de la base", async () => {
  load(responsiveDoc(), ["caja"]);
  useResponsive.getState().setPreview({ docId: "uno", rootId: "page", profile: "mobile", width: 390 });
  const done = pickColorForSelection();
  FakeEyeDropper.finish!("#ABCDEF");
  await done;
  assert.equal(sentOps().length, 1);
  const op = sentOps()[0]!.ops![0] as { id: string; props: { breakpoints?: { mobile?: { fill?: unknown } }; fill?: unknown } };
  assert.equal(op.props.fill, undefined, "la base no se toca");
  assert.deepEqual(op.props.breakpoints?.mobile?.fill, [{ type: "solid", color: "#abcdef", opacity: 0.4 }, "#444444", "#555555"]);
});

test("si cambia el perfil responsive mientras se elige el color, no se pinta nada", async () => {
  load(responsiveDoc(), ["caja"]);
  useResponsive.getState().setPreview({ docId: "uno", rootId: "page", profile: "mobile", width: 390 });
  const done = pickColorForSelection();
  useResponsive.getState().setPreview({ docId: "uno", rootId: "page", profile: "tablet", width: 768 });
  await tick();
  FakeEyeDropper.finish?.("#abcdef");
  await done;
  assert.equal(sentOps().length, 0);
});

test("sin selección copia el hexadecimal y no toca el documento", async () => {
  load(docWith(1), []);
  const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const copied: string[] = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (t: string) => void copied.push(t) } } });
  try {
    const done = pickColorForSelection();
    await tick();
    FakeEyeDropper.finish!("#A1B2C3");
    await done;
  } finally {
    if (nav) Object.defineProperty(globalThis, "navigator", nav);
  }
  assert.deepEqual(copied, ["#a1b2c3"]);
  assert.equal(sentOps().length, 0);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /#a1b2c3 copiado/);
});
