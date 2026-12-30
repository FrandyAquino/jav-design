import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatAttachment } from "../../../src/core/agents/chat.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import {
  SELECTION_CAPTURE_FAILED,
  captureForSend,
  captureTraySnapshot,
  isTraySnapshotCurrent,
  detachTray,
  moveTray,
  setDraft,
  consumeDraft,
  draftSnapshot,
  switchTray,
  focusAfterClose,
  galleryMove,
  selectionCaptureName,
  selectionCaptureSkip,
  trayItemInfo,
  trayThumbSrc,
  useTray,
  type TrayItem,
} from "../../../src/editor/services/attachments.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

const attachment: ChatAttachment = { id: "0123456789abcdef0123456789abcdef", name: "captura.png", type: "png", width: 1280, height: 720, bytes: 112 * 1024, source: "upload" };

test('materializar un lanzamiento puede cambiar de hilo sin vaciar la bandeja nueva', async () => {
  const a = { key: 'a', name: 'A', attachment }, b = { key: 'b', name: 'B', attachment };
  useTray.setState({ current: 'new', draft: 'Encargo A', items: [a], drafts: { new: 'Encargo A', b: 'Borrador B' }, trays: { new: [a], b: [b] } });
  const origin = captureTraySnapshot();
  let release!: () => void;
  const materialized = new Promise<void>(resolve => { release = resolve; });
  const launch = (async () => {
    await materialized;
    assert.equal(isTraySnapshotCurrent(origin), true);
    const sent = detachTray(origin.tray);
    setDraft('', origin.tray);
    return sent;
  })();
  switchTray('b'); release();
  assert.deepEqual(await launch, { tray: 'new', items: [a] });
  assert.equal(useTray.getState().draft, 'Borrador B');
  assert.deepEqual(useTray.getState().items, [b]);
  useTray.setState({ current: 'new', draft: '', items: [], drafts: {}, trays: {} });
});

test('cambiar el borrador original durante materialización invalida el lanzamiento sin borrar nada', () => {
  useTray.setState({ current: 'new', draft: 'Antes', items: [], drafts: { new: 'Antes' }, trays: {} });
  const origin = captureTraySnapshot();
  setDraft('Después', 'new');
  assert.equal(isTraySnapshotCurrent(origin), false);
  assert.equal(useTray.getState().draft, 'Después');
  useTray.setState({ current: 'new', draft: '', items: [], drafts: {}, trays: {} });
});

test("trayThumbSrc: usa la URL del servidor en cuanto hay adjunto, aunque el blob: siga ahí", () => {
  assert.equal(trayThumbSrc({ preview: "blob:x", attachment }), `/api/attachments/${attachment.id}.png`);
  assert.equal(trayThumbSrc({ preview: "blob:x" }), "blob:x");
  assert.equal(trayThumbSrc({}), undefined);
});

test("trayItemInfo: ficha del adjunto o medidas locales con «Subiendo…»", () => {
  assert.equal(trayItemInfo({ key: "t1", name: "captura.png", attachment }), "captura.png · 1280 × 720 · PNG · 112 KB");
  assert.equal(trayItemInfo({ key: "t1", name: "foto.jpg", width: 440, height: 268 }), "foto.jpg · 440 × 268 · Subiendo…");
  assert.equal(trayItemInfo({ key: "t1", name: "captura.png" }), "captura.png · Subiendo…");
});

test("galleryMove: flechas sin dar la vuelta, Inicio/Fin, nada con una sola imagen", () => {
  assert.equal(galleryMove(1, 3, "ArrowRight"), 2);
  assert.equal(galleryMove(2, 3, "ArrowRight"), 2);
  assert.equal(galleryMove(0, 3, "ArrowLeft"), 0);
  assert.equal(galleryMove(2, 3, "Home"), 0);
  assert.equal(galleryMove(0, 3, "End"), 2);
  assert.equal(galleryMove(0, 1, "ArrowRight"), null);
  assert.equal(galleryMove(0, 3, "Enter"), null);
});

test("focusAfterClose: la que abrió, si no la siguiente, si no la última; null sin miniaturas", () => {
  assert.equal(focusAfterClose(["a", "b", "c"], "b", 1), "b");
  assert.equal(focusAfterClose(["a", "c"], "b", 1), "c");
  assert.equal(focusAfterClose(["a"], "c", 2), "a");
  assert.equal(focusAfterClose([], "a", 0), null);
});

test("selectionCaptureSkip: sin selección, con captura manual (subida o capturándose) o sin hueco no hay captura", () => {
  const up = (key: string): TrayItem => ({ key, name: "foto.png", source: "upload" });
  assert.equal(selectionCaptureSkip([], 0), "no-selection");
  assert.equal(selectionCaptureSkip([], 2), null);
  assert.equal(selectionCaptureSkip([up("a")], 1), null);
  assert.equal(selectionCaptureSkip([{ key: "c", name: "captura.png", source: "capture" }], 1), "manual");
  assert.equal(selectionCaptureSkip([{ key: "c", name: "captura.png", attachment: { ...attachment, source: "capture" } }], 1), "manual");
  // Una selección automática anterior que volvió a la bandeja no cuenta como manual.
  assert.equal(selectionCaptureSkip([{ key: "s", name: "s.png", attachment: { ...attachment, source: "selection" } }], 1), null);
  assert.equal(selectionCaptureSkip(["a", "b", "c", "d", "e", "f"].map(up), 1), "full");
});

test("selectionCaptureName: seleccion-<capa>.png limpio", () => {
  assert.equal(selectionCaptureName("Login"), "seleccion-Login.png");
  assert.equal(selectionCaptureName("  "), "seleccion-capa.png");
  assert.equal(selectionCaptureName(undefined), "seleccion-capa.png");
});

const pageDoc = {
  version: 2,
  name: "P",
  variables: {},
  pages: [
    { id: "p1", name: "Página 1", children: [{ id: "a", type: "rect", name: "Botón", x: 0, y: 0, width: 10, height: 10 }] },
    { id: "p2", name: "Página 2", children: [{ id: "b", type: "rect", x: 0, y: 0, width: 10, height: 10 }] },
  ],
} as unknown as JavDocument;

test("captureForSend: sin selección de la página activa o con captura manual, null sin capturar ni avisar", async () => {
  useToasts.setState({ toasts: [] });
  useEditor.setState({ doc: pageDoc, pageId: "p1", selection: ["b"] });
  assert.equal(await captureForSend(), null);
  useEditor.setState({ selection: ["a"] });
  useTray.setState({ trays: { new: [{ key: "c", name: "captura.png", source: "capture" }] }, current: "new" });
  assert.equal(await captureForSend(), null);
  assert.equal(useToasts.getState().toasts.length, 0);
  useTray.setState({ trays: {}, items: [] });
});

test("captureForSend: si la captura falla, null y aviso info", async () => {
  useToasts.setState({ toasts: [] });
  useEditor.setState({ doc: pageDoc, pageId: "p1", selection: ["a"] });
  useTray.setState({ trays: {}, items: [], current: "new" });
  const warn = console.warn;
  console.warn = () => {};
  try {
    // Sin DOM (node) la captura lanza: se envía sin imagen.
    assert.equal(await captureForSend(), null);
  } finally {
    console.warn = warn;
  }
  const [toast] = useToasts.getState().toasts;
  assert.equal(toast?.message, SELECTION_CAPTURE_FAILED);
  assert.equal(toast?.tone, "info");
  useEditor.setState({ doc: null, selection: [] });
});

test("una cancelación de contexto evita la subida y el aviso de fallo de raster", async () => {
  useToasts.setState({ toasts: [] });
  useEditor.setState({ doc: pageDoc, pageId: "p1", selection: ["a"] });
  assert.equal(await captureForSend("new", 4000, undefined, AbortSignal.abort()), null);
  assert.equal(useToasts.getState().toasts.length, 0);
});

test("el rechazo local restaura texto, skill y adjuntos a la bandeja sin duplicarlos", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { holdDelivery, deliveries } = await import("../../../src/editor/features/agent/deliveries.ts");
  const { useSkillChips } = await import("../../../src/editor/features/agent/skillChips.ts");
  const items = [{ key: "img", name: attachment.name, attachment }];
  useTray.setState({ current: "new", drafts: {}, draft: "", items: [], trays: {} });
  holdDelivery({ ref: "unsent", tray: "new", payload: { text: "Encargo", skill: "design", items } });
  deliveries.reject("unsent", "La selección cambió.");
  deliveries.reject("unsent", "Repetido");
  assert.equal(useTray.getState().draft, "Encargo");
  assert.deepEqual(useTray.getState().items, items);
  assert.equal(useSkillChips.getState().new, "design");
  assert.deepEqual(deliveries.getSnapshot(), []);
});

test('#32 confirmar un lanzamiento solo vacía el texto enviado desde su bandeja de origen', () => {
  useTray.setState({ current: 'new', draft: 'Mejora el frame', items: [], drafts: { new: 'Mejora el frame', a: 'guardar borrador A' }, trays: {} });
  const origin = draftSnapshot();
  // ACK diferido: la persona abre otra conversación con su propio borrador.
  switchTray('a');
  consumeDraft(origin);
  assert.equal(useTray.getState().draft, 'guardar borrador A');
  assert.equal(useTray.getState().drafts.a, 'guardar borrador A');
  assert.equal(useTray.getState().drafts.new, undefined);
  // Una edición posterior del origen se conserva.
  setDraft('Mejora el frame y más', 'new');
  consumeDraft(origin);
  assert.equal(useTray.getState().drafts.new, 'Mejora el frame y más');
  // Recorrido normal: sin cambiar de hilo se limpia lo enviado.
  switchTray('new');
  const again = draftSnapshot();
  consumeDraft(again);
  assert.equal(useTray.getState().draft, '');
});

test("moveTray: lleva texto e imágenes juntos y no pisa un destino ocupado", () => {
  const a = { key: "a", name: "A", attachment }, b = { key: "b", name: "B", attachment };
  useTray.setState({ current: "h1", draft: "Texto A", items: [a], drafts: { h1: "Texto A" }, trays: { h1: [a], new: [b] } });
  assert.equal(moveTray("h1", "new"), false);
  assert.deepEqual(useTray.getState().trays, { h1: [a], new: [b] });
  useTray.setState({ trays: { h1: [a] } });
  assert.equal(moveTray("h1", "new"), true);
  assert.deepEqual([useTray.getState().trays, useTray.getState().drafts, useTray.getState().draft], [{ new: [a] }, { new: "Texto A" }, ""]);
  useTray.setState({ current: "new", draft: "", items: [], drafts: {}, trays: {} });
});
