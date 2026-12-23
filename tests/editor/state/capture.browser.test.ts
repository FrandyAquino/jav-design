import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaptureHistoryEntry } from "../../../src/core/web/captureSearch.ts";

// Navegador integrado: transiciones puras del estado del editor (sugerencias, Esc por niveles, «Elemento padre»,
// carga y fallo de carga) y la validación de lo que llega del servidor. Sin Electron ni red.
const g = globalThis as unknown as { window?: unknown };
g.window ??= new EventTarget();

const { captureViewOf, createCaptureClient } = await import("../../../src/editor/services/captureClient.ts");
const {
  INITIAL_CAPTURE_STATE,
  captureEscapeAction,
  captureSuggestions,
  nextSuggestion,
  reduceCapture,
} = await import("../../../src/editor/state/capture.ts");
const { loadErrorText, LOAD_FAILED_TEXT, LOAD_OFFLINE_TEXT, parentBlocker, historyEntryText, historyWhen } = await import("../../../src/editor/features/capture/captureBarModel.ts");

type S = typeof INITIAL_CAPTURE_STATE;
const entries: CaptureHistoryEntry[] = [
  { id: "00000001", kind: "search", text: "recetas de pan", at: 3 },
  { id: "00000002", kind: "visit", text: "https://panaderia.es/", at: 2 },
  { id: "00000003", kind: "visit", text: "https://otra.com/x", at: 1 },
];
const open = (): S =>
  reduceCapture({ ...INITIAL_CAPTURE_STATE, bar: "shown", browser: "opening" }, {
    type: "view",
    view: { state: "open", url: "e.com/", blocked: null, source: "desktop", embedded: true, canBack: false, canForward: false, picked: false, devtools: false },
  });

test("sugerencias: escribir las abre sin activa; flechas recorren y vuelven a lo escrito; filtra el historial", () => {
  let s = reduceCapture(open(), { type: "history", entries });
  s = reduceCapture(s, { type: "address", value: "pan" });
  assert.equal(s.suggestOpen, true);
  assert.equal(s.suggestActive, -1);
  assert.deepEqual(captureSuggestions(s).map((e) => e.id), ["00000002", "00000001"]);
  assert.equal(nextSuggestion(-1, 2, 1), 0);
  assert.equal(nextSuggestion(1, 2, 1), -1);
  assert.equal(nextSuggestion(-1, 2, -1), 1);
  assert.equal(nextSuggestion(0, 0, 1), -1);
  s = reduceCapture(s, { type: "suggest", active: 1 });
  assert.equal(s.suggestActive, 1);
  // Fuera de rango → ninguna.
  assert.equal(reduceCapture(s, { type: "suggest", active: 9 }).suggestActive, -1);
  // Sin vista integrada o capturando: no hay sugerencias.
  assert.deepEqual(captureSuggestions({ ...s, embedded: false }), []);
  assert.deepEqual(captureSuggestions({ ...s, phase: "running" }), []);
});

test("Esc sube un nivel: elección → sugerencias → borrador → cerrar", () => {
  const base = { picking: false, address: null, addressProblem: null, suggestions: 0 };
  assert.equal(captureEscapeAction({ ...base, picking: true, suggestions: 3 }), "cancelPick");
  assert.equal(captureEscapeAction({ ...base, suggestions: 2, address: "x" }), "closeSuggestions");
  // Abiertas pero sin ninguna a la vista: Esc pasa al nivel siguiente.
  assert.equal(captureEscapeAction({ ...base, suggestions: 0, address: "x" }), "discardAddress");
  assert.equal(captureEscapeAction({ ...base, address: "x" }), "discardAddress");
  assert.equal(captureEscapeAction(base), "close");
  const locked = { ...base, picked: "button · 96×40", address: "pan", suggestions: 2 };
  assert.equal(captureEscapeAction(locked, true), "closeSuggestions");
  assert.equal(captureEscapeAction({ ...locked, suggestions: 0 }, true), "discardAddress");
  assert.equal(captureEscapeAction({ ...locked, suggestions: 0, address: null }, true), "keepInspection");
  assert.equal(captureEscapeAction(locked), "repick");
});

test("navegar cierra las sugerencias y borra el fallo de carga anterior", () => {
  let s = reduceCapture(open(), { type: "history", entries });
  s = reduceCapture(s, { type: "address", value: "pan" });
  s = { ...s, loadError: "failed" };
  s = reduceCapture(s, { type: "navigateStart", url: "pan" });
  assert.equal(s.suggestOpen, false);
  assert.equal(s.loadError, null);
  assert.equal(s.navigating, true);
});

test("conexión perdida: `interrupted` solo si cortó una captura; se borra al cerrar o al volver a abrir", () => {
  let s = open();
  s = reduceCapture(s, { type: "disconnected" });
  assert.equal(s.interrupted, false, "sin captura en curso");
  s = open();
  s = reduceCapture(s, { type: "take", target: { docId: "d", pageId: "p" }, now: 1 });
  assert.notEqual(s.phase, "idle");
  s = reduceCapture(s, { type: "disconnected" });
  assert.equal(s.interrupted, true);
  assert.equal(reduceCapture(s, { type: "disconnected" }).interrupted, true, "el reintento fallido no lo borra");
  assert.equal(reduceCapture(s, { type: "hide" }).interrupted, false);
  assert.equal(reduceCapture(s, { type: "opening" }).interrupted, false);
});

test("ruta de jerarquía: si el servidor suelta el elegido (navegó) con una subida en curso, la subida deja de valer", () => {
  let s = open();
  s = reduceCapture(s, { type: "pickStart" });
  s = reduceCapture(s, { type: "pickDone", label: "a · 10×10", path: ["body", "section", "a"] });
  s = reduceCapture(s, { type: "parentStart" });
  assert.equal(s.parenting, true);
  s = reduceCapture(s, { type: "view", view: { state: "open", url: "otra.com/", source: "desktop", embedded: true, picked: false } as never });
  assert.equal(s.picked, null);
  assert.deepEqual(s.pickedPath, []);
  assert.equal(s.parenting, false, "la subida pendiente se suelta");
  const late = reduceCapture(s, { type: "parentDone", label: "section · 640×480", path: ["body", "section"] });
  assert.equal(late, s, "una respuesta tardía no restaura el elegido viejo");
});

test("«Elemento padre»: solo con algo elegido; la etiqueta nueva pasa a «Elemento»; un fallo deja el error fijo", () => {
  let s = open();
  assert.equal(reduceCapture(s, { type: "parentStart" }), s, "sin elegido no hace nada");
  s = reduceCapture(s, { type: "pickStart" });
  s = reduceCapture(s, { type: "pickDone", label: "a · 10×10", path: ["body", "section", "a"] });
  assert.deepEqual(s.pickedPath, ["body", "section", "a"]);
  s = reduceCapture(s, { type: "parentStart" });
  assert.equal(s.parenting, true);
  assert.equal(reduceCapture(s, { type: "parentStart" }), s, "uno a la vez");
  const done = reduceCapture(s, { type: "parentDone", label: "section · 640×480", path: ["body", "section"] });
  assert.equal(done.picked, "section · 640×480");
  assert.deepEqual(done.pickedPath, ["body", "section"]);
  assert.equal(done.region, "element");
  assert.equal(done.parenting, false);
  const failed = reduceCapture(s, { type: "parentEnd", error: "x", code: "convert" });
  assert.equal(failed.parenting, false);
  assert.equal(failed.picked, "a · 10×10");
  assert.equal(failed.errorCode, "convert");
  assert.equal(parentBlocker({ ...done, devtools: false }), null);
  assert.ok(parentBlocker({ ...done, picked: null }));
  assert.ok(parentBlocker({ ...done, phase: "running" }));
});

test("carga y fallo de carga: solo con la vista integrada y con texto fijo", () => {
  const s = reduceCapture(open(), {
    type: "view",
    view: { state: "open", url: "e.com/", blocked: null, source: "desktop", embedded: true, loading: true, loadError: "offline" },
  });
  assert.equal(s.loading, true);
  assert.equal(s.loadError, "offline");
  assert.equal(loadErrorText("offline"), LOAD_OFFLINE_TEXT);
  assert.equal(loadErrorText("failed"), LOAD_FAILED_TEXT);
  assert.equal(loadErrorText(null), null);
  const headed = reduceCapture(s, { type: "view", view: { state: "open", url: "e.com/", blocked: null, loading: true, loadError: "failed" } });
  assert.equal(headed.loading, false);
  assert.equal(headed.loadError, null);
});

test("captureViewOf: loading/loadError estrictos y solo con source desktop", () => {
  const v = captureViewOf({ state: "open", url: "e.com/", source: "desktop", embedded: true, loading: true, loadError: "offline" });
  assert.equal(v?.loading, true);
  assert.equal(v?.loadError, "offline");
  const bad = captureViewOf({ state: "open", url: "e.com/", source: "desktop", embedded: true, loading: "sí", loadError: "net::ERR_FAILED canario" });
  assert.equal(bad?.loading, false);
  assert.equal(bad?.loadError, null);
  const headed = captureViewOf({ state: "open", url: "e.com/", source: "headed", loading: true, loadError: "failed" });
  assert.equal(headed?.loading, false);
  assert.equal(headed?.loadError, null);
});

test("cliente: búsqueda solo con texto (sin URL ni buscador), historial validado y Borrar datos vacía el historial", async () => {
  const sent: Record<string, unknown>[] = [];
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void; kind: string }>();
  let n = 0;
  const requests = {
    start: <T,>(opts: { kind: string }, send: (ref: string) => void) => {
      const ref = `r${++n}`;
      const promise = new Promise<T>((resolve, reject) => pending.set(ref, { resolve: resolve as (v: unknown) => void, reject, kind: opts.kind }));
      send(ref);
      return { ref, promise };
    },
    settle: (ref: string, r: { ok: boolean; value?: unknown; error?: unknown }) => {
      const p = pending.get(ref);
      if (!p) return false;
      pending.delete(ref);
      if (r.ok) p.resolve(r.value);
      else p.reject(r.error);
      return true;
    },
    has: (ref: string) => pending.has(ref),
    data: () => undefined,
  };
  const client = createCaptureClient({ requests, isOpen: () => true, send: (m: Record<string, unknown>) => (sent.push(m), true) } as never);
  const search = client.search("  hola\nmundo ");
  assert.deepEqual(sent.at(-1), { type: "capture:search", ref: "r1", query: "hola mundo" });
  client.receive({ type: "capture:navigated", ref: "r1", ok: true });
  assert.deepEqual(await search, { blocked: null });
  await assert.rejects(client.search("   "));
  assert.equal(sent.length, 1);

  const hist = client.history();
  client.receive({
    type: "capture:history",
    ref: "r2",
    ok: true,
    entries: [...entries, { id: "bad", kind: "visit", text: "x" }, { id: "00000009", kind: "visit", text: "https://e.com/?token=1", at: 1 }],
  });
  assert.deepEqual(await hist, entries);
  void client.historyDelete("all");
  assert.deepEqual(sent.at(-1), { type: "capture:historyDelete", ref: "r3", all: true });
  void client.historyDelete("00000001");
  assert.deepEqual(sent.at(-1), { type: "capture:historyDelete", ref: "r4", id: "00000001" });
  void client.saveSettings({ engine: "google" });
  assert.deepEqual(sent.at(-1), { type: "capture:saveSettings", ref: "r5", engine: "google" });
  await assert.rejects(client.saveSettings({ engine: "https://evil/" as never }));

  const cleared = reduceCapture({ ...open(), history: entries }, { type: "cleared" });
  assert.deepEqual(cleared.history, []);
  assert.equal(cleared.bar, "hidden");
});

test("textos del historial: sin esquema, con el tipo en el nombre accesible y hora corta", () => {
  assert.deepEqual(historyEntryText(entries[1]!), { text: "panaderia.es", name: "Página: panaderia.es" });
  assert.deepEqual(historyEntryText(entries[0]!), { text: "recetas de pan", name: "Búsqueda: recetas de pan" });
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  assert.equal(historyWhen(new Date(2026, 11, 5, 9, 7).getTime(), now), "hoy, 09:07");
  assert.equal(historyWhen(new Date(2026, 11, 4, 22, 30).getTime(), now), "ayer, 22:30");
  assert.equal(historyWhen(new Date(2026, 0, 2).getTime(), now), "2/1/2026");
});

test("revisión final: perder la conexión vacía el historial del editor (es de la conexión anterior)", () => {
  const s = reduceCapture({ ...open(), history: entries }, { type: "disconnected" });
  assert.equal(s.history, null);
  assert.deepEqual(captureSuggestions({ ...s, embedded: true, browser: "open" }), []);
});

test("inspección reversible: el candidato conserva la hoja profunda al pasar a la barra, solo la clave fijada permite captura", () => {
  const keys = Array.from({ length: 4 }, (_, i) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0"));
  const inspection = { path: ["body", "button.primary", "svg", "path"], keys, activeKey: keys[1]!, locked: false, label: "button.primary · 96×40" };
  const view = { state: "open" as const, source: "desktop" as const, embedded: true, url: "e.com/", blocked: null };
  const seeking = reduceCapture(open(), { type: "pickStart" });
  const hover = reduceCapture(seeking, { type: "view", view: { ...view, inspection } });
  assert.equal(hover.picked, null);
  assert.equal(hover.activeKey, null);
  assert.deepEqual(hover.candidate, inspection);
  const transfer = reduceCapture(hover, { type: "view", view: { ...view, inspection } });
  assert.deepEqual(transfer.candidate, inspection);
  assert.equal(reduceCapture(transfer, { type: "candidateClear", key: keys[2]! }), transfer);
  const cleared = reduceCapture(transfer, { type: "view", view });
  assert.equal(cleared.candidate, null);
  assert.equal(cleared.picking, true);
  const locked = reduceCapture(transfer, { type: "pickDone", ...inspection });
  assert.equal(locked.activeKey, keys[1]);
  assert.equal(locked.pickedPath.at(-1), "path");
  const pending = reduceCapture(locked, { type: "parentStart" });
  const leaf = reduceCapture(pending, { type: "parentDone", ...inspection, activeKey: keys[3], label: "path · 16×16" });
  assert.deepEqual(leaf.pickedKeys, keys);
  assert.equal(leaf.activeKey, keys[3]);
  const repick = reduceCapture(leaf, { type: "pickStart" });
  assert.equal(repick.picked, null);
  assert.equal(repick.region, "viewport");
  const stale = reduceCapture(pending, { type: "view", view: { ...view, inspectionEnd: "changed" } });
  assert.equal(stale.parenting, false);
  assert.match(stale.error!, /elemento cambió/);
  assert.equal(reduceCapture(stale, { type: "parentDone", ...inspection }), stale);
  const retryBody = reduceCapture(stale, { type: "parentStart", body: true });
  const repeat = reduceCapture(retryBody, { type: "view", view: { ...view, canBack: true, inspectionEnd: "changed" } });
  assert.equal(repeat.error, null, "otro empuje con el mismo motivo no repone el aviso");
  assert.equal(repeat.parenting, true, "el motivo anterior no cancela la selección nueva");
  const fresh = reduceCapture(repeat, { type: "view", view });
  assert.match(reduceCapture(fresh, { type: "view", view: { ...view, inspectionEnd: "changed" } }).error!, /elemento cambió/);
});

test("proyección moderna: rechaza claves duplicadas, ajenas, etiquetas sin correspondencia o datos no acotados", () => {
  const keys = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  const inspection = { path: ["body", "iframe (marco)"], keys, activeKey: keys[1], label: "iframe (marco) · 96×40", locked: true };
  const read = (extra: Record<string, unknown>) => captureViewOf({ state: "open", source: "desktop", embedded: true, inspection: { ...inspection, ...extra } })?.inspection;
  assert.deepEqual(read({}), inspection);
  for (const bad of [{ keys: [keys[1], keys[1]] }, { activeKey: "unknown" }, { path: ["body", "iframe?token=foo"] }, { label: "body · 96×40" }, { label: "iframe (marco) · 96×4000000" }]) {
    assert.equal(read(bad), undefined);
  }
});
