import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { CLIPBOARD_MARK, type ClipboardPayload } from "../../../src/core/operations/edit.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { pasteReplace } from "../../../src/editor/state/actions.ts";
import { useResponsive } from "../../../src/editor/state/responsive.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { dismissToast, useToasts } from "../../../src/editor/state/toasts.ts";

// ⇧⌘R: el destino se fija antes de leer el portapapeles y las capas nuevas se eligen solo tras el commit confirmado.

interface Sent { type: string; ref?: string; ops?: Op[]; intent?: string; variables?: unknown }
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
  sent: Sent[] = [];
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
const sentOps = () => FakeSocket.last!.sent.filter((m) => m.type === "ops");
const reply = (ok: boolean, error?: string) => FakeSocket.last!.onmessage!({ data: JSON.stringify({ type: "ops:result", ref: sentOps().at(-1)!.ref, ok, error }) });
const tick = () => new Promise((r) => setTimeout(r, 0));
const toasts = () => useToasts.getState().toasts.map((t) => t.message).join("\n");

function sceneDoc(): JavDocument {
  return applyOps(blankDocument("Pegar"), [
    { op: "insert", parent: null, node: { id: "a", type: "rect", x: 10, y: 10, width: 20, height: 20 } },
    { op: "insert", parent: null, node: { id: "b", type: "rect", x: 100, y: 10, width: 20, height: 20 } },
  ]).doc;
}
const payload = (): ClipboardPayload => ({ kind: CLIPBOARD_MARK, nodes: [{ id: "src", type: "ellipse", x: 500, y: 500, width: 8, height: 8 } as JavNode], bounds: {} });

let resolveClipboard: (text: string) => void = () => {};
let restore: () => void = () => {};

function load(doc: JavDocument, selection: string[], docId = "uno") {
  useEditor.setState({ doc, docId, pageId: doc.pages[0]!.id, selection });
}

beforeEach(() => {
  const ws = globalThis.WebSocket;
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "http:", host: "localhost:1" } });
  // Lectura del portapapeles pendiente hasta que la prueba la resuelve: simula la espera real.
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { readText: () => new Promise<string>((r) => (resolveClipboard = r)) } } });
  dispose = connect();
  FakeSocket.last!.onopen?.();
  FakeSocket.last!.sent = [];
  restore = () => {
    globalThis.WebSocket = ws;
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
    if (navigator) Object.defineProperty(globalThis, "navigator", navigator);
  };
});

afterEach(() => {
  useResponsive.getState().setPreview(null);
  for (const t of useToasts.getState().toasts) dismissToast(t.id);
  restore();
});

test("si la selección cambia mientras se lee el portapapeles, no se reemplaza la nueva", async () => {
  load(sceneDoc(), ["a"]);
  const done = pasteReplace();
  useEditor.setState({ selection: ["b"] });
  resolveClipboard(JSON.stringify(payload()));
  await done;
  assert.equal(sentOps().length, 0);
  assert.match(toasts(), /cambió mientras se leía el portapapeles/);
  assert.deepEqual(useEditor.getState().selection, ["b"]);
});

test("si otro editor mueve la capa a otra página mientras se lee el portapapeles, no se reemplaza nada", async () => {
  const base = applyOps(sceneDoc(), [{ op: "addPage", name: "Otra", as: "otra" }]).doc;
  load(base, ["a"]);
  const done = pasteReplace();
  // Misma selección y misma página visible, pero «a» ya vive en otra página.
  const moved = applyOps(useEditor.getState().doc!, [{ op: "move", id: "a", parent: null, page: "otra" }]).doc;
  useEditor.setState({ doc: moved });
  resolveClipboard(JSON.stringify(payload()));
  await done;
  assert.equal(sentOps().length, 0);
  assert.match(toasts(), /cambió de página o de contenedor/);
});

test("si otro editor la mete en un frame mientras se lee el portapapeles, no se reemplaza nada", async () => {
  const base = applyOps(sceneDoc(), [{ op: "insert", parent: null, node: { id: "caja", type: "frame", x: 300, y: 0, width: 100, height: 100 } }]).doc;
  load(base, ["a"]);
  const done = pasteReplace();
  useEditor.setState({ doc: applyOps(useEditor.getState().doc!, [{ op: "move", id: "a", parent: "caja" }]).doc });
  resolveClipboard(JSON.stringify(payload()));
  await done;
  assert.equal(sentOps().length, 0);
});

test("las capas nuevas se eligen solo tras la confirmación del servidor", async () => {
  load(sceneDoc(), ["a"]);
  const done = pasteReplace();
  resolveClipboard(JSON.stringify(payload()));
  await tick();
  assert.equal(sentOps().length, 1);
  assert.equal(sentOps()[0]!.intent, "Pegar para reemplazar");
  assert.deepEqual(useEditor.getState().selection, ["a"], "aún sin confirmar");
  reply(true);
  await done;
  const selection = useEditor.getState().selection;
  assert.equal(selection.length, 1);
  assert.notEqual(selection[0], "a");
});

test("si el servidor rechaza el lote, la selección no cambia a ids que no existen", async () => {
  load(sceneDoc(), ["a"]);
  const done = pasteReplace();
  resolveClipboard(JSON.stringify(payload()));
  await tick();
  reply(false, "no se pudo");
  await done;
  assert.deepEqual(useEditor.getState().selection, ["a"]);
});

test("si la persona cambia de selección antes de la confirmación, no se le pisa", async () => {
  load(sceneDoc(), ["a"]);
  const done = pasteReplace();
  resolveClipboard(JSON.stringify(payload()));
  await tick();
  useEditor.setState({ selection: ["b"] });
  reply(true);
  await done;
  assert.deepEqual(useEditor.getState().selection, ["b"]);
});

test("con la vista previa responsive activa se rechaza la estructura (misma guarda que sendOps) y no se elige nada", async () => {
  const doc = applyOps(sceneDoc(), [{ op: "insert", parent: null, node: { id: "page", type: "frame", x: 0, y: 200, width: 300, height: 200, responsive: { enabled: true } } }]).doc;
  load(doc, ["a"]);
  useResponsive.getState().setPreview({ docId: "uno", rootId: "page", profile: "mobile" as never, width: 390 });
  const done = pasteReplace();
  resolveClipboard(JSON.stringify(payload()));
  await done;
  assert.equal(sentOps().length, 0);
  assert.deepEqual(useEditor.getState().selection, ["a"]);
});

test("los avisos del plan salen tras el éxito, como en Pegar", async () => {
  load(sceneDoc(), ["a"]);
  // Variable copiada inválida: planPaste avisa que la ignora.
  const withWarning = { ...payload(), source: { docId: "otro", name: "Otro" }, variables: { "no valida!": { type: "color", value: "#fff" } } };
  const done = pasteReplace();
  resolveClipboard(JSON.stringify(withWarning));
  await tick();
  assert.equal(toasts().includes("no es válida"), false, "antes de confirmar no hay aviso");
  reply(true);
  await done;
  assert.match(toasts(), /no es válida/);
});
