import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_COMPONENTIZE_DEFAULT } from "../../../../src/core/editorProtocol.ts";
import { WEB_WARNINGS } from "../../../../src/core/web/webImport.ts";
import { COMPONENTIZE_HINT, COMPONENTIZE_LABEL, MORE_LABEL, moreTip } from "../../../../src/editor/features/capture/captureBarModel.ts";
import { captureResultOf, createCaptureClient } from "../../../../src/editor/services/captureClient.ts";
import { createPendingRequests } from "../../../../src/editor/services/pendingRequests.ts";

// `state/capture.ts` se autorregistra en `window` al cargarse: el objetivo existe antes de importarlo.
const g = globalThis as unknown as { window?: unknown };
g.window ??= new EventTarget();
const { COMPONENTIZE_KEY, COMPONENTS_NOTICE, INITIAL_CAPTURE_STATE, captureSuccessToast, componentsSuffix, loadComponentize, reduceCapture } = await import(
  "../../../../src/editor/state/capture.ts"
);

const CANARY = "CANARIO_PAGINA_c0mp";

test("toast de éxito sin componentes: igual que en la fase 2", () => {
  assert.deepEqual(captureSuccessToast({ name: "h · Captura 1440×900", nodes: 12, warnings: [] }), { message: "Captura creada: «h · Captura 1440×900» · 12 capas", duration: 4000 });
  assert.deepEqual(captureSuccessToast({ name: "h", nodes: 12, warnings: [], components: 0 }), { message: "Captura creada: «h» · 12 capas", duration: 4000 });
  // Cifras sin forma no añaden nada.
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(componentsSuffix(bad), "");
});

test("toast de éxito con componentes: « · {k} repeticiones como componentes» y el aviso del catálogo no cuenta dos veces", () => {
  const notice = WEB_WARNINGS.components(600);
  const t = captureSuccessToast({ name: "h", nodes: 1800, warnings: [notice], components: 600 });
  assert.deepEqual(t, { message: "Captura creada: «h» · 1800 capas · 600 repeticiones como componentes", duration: 6000 });
  assert.equal(componentsSuffix(1), " · 1 repetición como componente");

  const mixed = captureSuccessToast({ name: "h", nodes: 50, warnings: ["Se ignoraron 2 pseudo-elementos (::before, ::after).", notice], components: 600 });
  assert.equal(mixed.message, "Captura creada: «h» · 50 capas · 600 repeticiones como componentes · 1 aviso");
  assert.equal(mixed.tip, "Se ignoraron 2 pseudo-elementos (::before, ::after).");
  assert.equal(mixed.duration, 8000);

  // Sin componentes en el resultado, el aviso (si llegara) sigue contando: no se esconde nada.
  assert.equal(captureSuccessToast({ name: "h", nodes: 5, warnings: [notice] }).message, "Captura creada: «h» · 5 capas · 1 aviso");
});

test("COMPONENTS_NOTICE casa con todas las formas del catálogo y con nada más", () => {
  for (const k of [1, 2, 8, 599, 1000, 12_345, 1_000_000]) assert.ok(COMPONENTS_NOTICE.test(WEB_WARNINGS.components(k)), WEB_WARNINGS.components(k));
  for (const other of [WEB_WARNINGS.page("ejemplo.com"), WEB_WARNINGS.blocked(3), `600 repeticiones se agruparon como componentes. ${CANARY}`, "repeticiones se agruparon como componentes."]) {
    assert.equal(COMPONENTS_NOTICE.test(other), false, other);
  }
});

test("canario: el nombre del resultado lo pone Jav; el toast solo añade cifras", () => {
  const r = captureResultOf({ id: "a", name: "h · Captura 1×1", nodes: 3, components: 9, warnings: [], extra: CANARY });
  assert.ok(r);
  const t = captureSuccessToast(r);
  assert.ok(!JSON.stringify(t).includes(CANARY));
  assert.equal(t.message, "Captura creada: «h · Captura 1×1» · 3 capas · 9 repeticiones como componentes");
});

test("captureResultOf: `components` solo si es un entero ≥ 0", () => {
  assert.equal(captureResultOf({ id: "a", components: 12 })?.components, 12);
  assert.equal(captureResultOf({ id: "a", components: 0 })?.components, 0);
  for (const bad of [-1, 2.5, "7", null, Number.NaN]) assert.equal("components" in captureResultOf({ id: "a", components: bad })!, false, String(bad));
});

test("take: `componentize` solo viaja apagado (ausente = predeterminado en el servidor); un valor no booleano no envía nada", async () => {
  let n = 0;
  const sent: Record<string, unknown>[] = [];
  const client = createCaptureClient({ requests: createPendingRequests(() => `r${++n}`), isOpen: () => true, send: (m) => (sent.push(m), true) });
  assert.equal(CAPTURE_COMPONENTIZE_DEFAULT, true);
  const on = client.take({ region: "viewport", delayMs: 0, componentize: true }, () => {});
  const off = client.take({ region: "page", delayMs: 0, componentize: false }, () => {});
  assert.deepEqual(sent, [
    { type: "capture:take", ref: on.ref, region: "viewport", delayMs: 0 },
    { type: "capture:take", ref: off.ref, region: "page", delayMs: 0, componentize: false },
  ]);
  const bad = client.take({ region: "viewport", delayMs: 0, componentize: "no" as unknown as boolean }, () => {});
  await assert.rejects(bad.promise);
  assert.equal(sent.length, 2);
  on.cancel();
  off.cancel();
  await Promise.allSettled([on.promise, off.promise]);
});

test("estado: «Agrupar» se cambia en reposo, se ignora en curso y no acepta otra cosa que booleanos", () => {
  const open = { ...INITIAL_CAPTURE_STATE, bar: "shown" as const, browser: "open" as const, url: "ejemplo.com" };
  assert.equal(open.componentize, true);
  const off = reduceCapture(open, { type: "field", componentize: false });
  assert.equal(off.componentize, false);
  assert.equal(off.region, open.region);
  assert.equal(reduceCapture(off, { type: "field", componentize: "true" }), off);
  assert.equal(reduceCapture(off, { type: "field", componentize: false }), off);
  const running = reduceCapture(off, { type: "take", target: { docId: "d", pageId: "p" }, now: 0 });
  assert.equal(reduceCapture(running, { type: "field", componentize: true }), running);
  // Cerrar la barra no olvida la preferencia.
  assert.equal(reduceCapture(off, { type: "hide" }).componentize, false);
});

test("preferencia recordada: «0»/«1» en su clave; sin valor o sin almacenamiento, el predeterminado", () => {
  const store = (v: string | null) => ({ getItem: (k: string) => (k === COMPONENTIZE_KEY ? v : null) });
  assert.equal(loadComponentize(store("0")), false);
  assert.equal(loadComponentize(store("1")), true);
  assert.equal(loadComponentize(store(null)), true);
  assert.equal(loadComponentize(store("basura")), true);
  assert.equal(loadComponentize(null), true);
  assert.equal(loadComponentize({ getItem: () => { throw new Error("bloqueado"); } }), true);
});

test("menú «Más opciones»: textos fijos y estado en el tooltip", () => {
  assert.equal(MORE_LABEL, "Más opciones");
  assert.equal(COMPONENTIZE_LABEL, "Agrupar repeticiones en componentes");
  assert.ok(COMPONENTIZE_HINT.length > 0 && !COMPONENTIZE_HINT.includes("\n"));
  assert.equal(moreTip(true), "Más opciones. Agrupa repeticiones");
  assert.equal(moreTip(false), "Más opciones. Sin agrupar repeticiones");
});
