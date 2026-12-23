import assert from "node:assert/strict";
import { test } from "node:test";
import { captureRequest } from "../../../src/editor/services/captureRequest.ts";
import { capturePptxScene } from "../../../src/editor/services/pptxScene.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { createHash } from "node:crypto";
import { pptxDocumentJson } from "../../../src/core/export/pptxScene.ts";

test("Inicio prepara la página activa en el escenario temporal y la suelta al cancelar", async () => {
  const saved = useEditor.getState();
  const doc = blankDocument("Precarga");
  const page = doc.pages[0];
  page.background = "#ffffff";
  page.children = [{ id: "marco", type: "frame", width: 120, height: 90 }];
  const globals = globalThis as Record<string, unknown>;
  const original = new Map(["CSS", "document", "requestAnimationFrame", "cancelAnimationFrame"].map(key => [key, globals[key]]));
  const entered: string[] = [];
  let mounted = false;
  let controller = new AbortController();
  try {
    useEditor.setState({ doc, docId: "fijo", pageId: page.id, stage: null, selection: [] });
    globals.CSS = { escape: (id: string) => id };
    const style = { textContent: "", remove() {} };
    globals.document = {
      getElementById: () => style,
      querySelector(selector: string) {
        if (selector === "[data-jav-capture-only]") return mounted ? {} : null;
        if (selector.startsWith("[data-jav-stage]")) {
          entered.push(useEditor.getState().stage!.pageId);
          controller.abort(new Error("Cancelada en montaje"));
        }
        return null;
      },
    };
    globals.requestAnimationFrame = (fn: () => void) => { queueMicrotask(fn); return 1; };
    globals.cancelAnimationFrame = () => {};
    const request = { type: "screenshot" as const, docId: "fijo", page: page.id };
    await assert.rejects(captureRequest(request, controller.signal, "fijo"), /no está listo/);
    mounted = true;
    for (const id of [undefined, "marco"]) {
      controller = new AbortController();
      await assert.rejects(captureRequest({ ...request, id }, controller.signal, "fijo"), /Cancelada en montaje/);
      assert.equal(useEditor.getState().stage, null);
    }
    assert.deepEqual(entered, [page.id, page.id]);
    assert.equal(useEditor.getState().doc, doc);
    assert.deepEqual(useEditor.getState().selection, []);
    const next = structuredClone(doc);
    next.fonts = { local: { family: "Prueba", style: "normal", weight: 400, format: "woff2", data: "AAAA" } };
    const hash = createHash("sha256").update(pptxDocumentJson(next)).digest("hex");
    controller = new AbortController();
    const pending = captureRequest({ ...request, documentHash: hash, revision: "nueva" }, controller.signal, "fijo");
    useEditor.setState({ doc: next });
    await assert.rejects(pending, /Cancelada en montaje/);
    assert.match(style.textContent, /font-family:"Prueba"/);
    assert.equal(useEditor.getState().stage, null);
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
    useEditor.setState(saved, true);
  }
});

test("la primera captura espera el catálogo y la hoja de fuentes dentro del mismo plazo", async () => {
  const { syncDocumentFonts, waitForFonts } = await import("../../../src/editor/services/fonts.ts");
  const doc = blankDocument("Catálogo");
  doc.pages[0].children = [{ id: "texto", type: "text", fontFamily: "Roboto", text: "A" }];
  const globals = globalThis as Record<string, unknown>;
  const prior = new Map(["document", "getComputedStyle", "fetch"].map(k => [k, globals[k]]));
  const order: string[] = [];
  try {
    globals.document = {
      getElementById: () => null,
      head: { querySelector: () => null, appendChild: () => order.push("hoja") },
      createElement: () => ({ setAttribute() {} }),
      fonts: { ready: Promise.resolve(), load: async () => { order.push("fuente"); return []; } },
    };
    globals.getComputedStyle = () => ({ fontFamily: "Roboto", fontWeight: "400", fontStyle: "normal" });
    globals.fetch = async () => new Response('@font-face{font-family:"Roboto"}');
    syncDocumentFonts(doc);
    const root = { querySelectorAll: () => [], textContent: "A" } as unknown as HTMLElement;
    assert.ok(await waitForFonts(root));
    assert.deepEqual(order, ["hoja", "fuente", "fuente"]);
  } finally {
    for (const [key, value] of prior) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
  }
});

test("la espera de pintura termina en una pestaña sin cuadros de animación", async () => {
  const saved = useEditor.getState();
  const doc = blankDocument("Oculta");
  const hash = createHash("sha256").update(pptxDocumentJson(doc)).digest("hex");
  let cancelled = 0;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => { cancelled++; };
  try {
    useEditor.setState({ docId: "doc", doc, patches: {}, editingText: null });
    // Sin DOM, llegar hasta la medición demuestra que no quedó esperando al compositor.
    const deadline = AbortSignal.timeout(800);
    await assert.rejects(captureRequest({ type: "screenshot", docId: "doc", page: doc.pages[0]!.id, scale: 1, documentHash: hash, revision: "rev" }, deadline, "doc"), /document is not defined/);
    assert.equal(cancelled, 2);
  } finally {
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
    useEditor.setState(saved);
  }
});
test("capturas diferidas: cancelación y destino equivocado se rechazan antes del DOM", async () => {
  const original = useEditor.getState();
  try {
    useEditor.setState({ docId: "fijo", doc: blankDocument("Prueba"), patches: {} });
    const request = { type: "pptx:scene" as const, docId: "fijo", pageId: "p", revision: "r", documentHash: "a".repeat(64) };
    const abort = new AbortController(); abort.abort();
    await assert.rejects(captureRequest(request, abort.signal, "fijo"));
    await assert.rejects(captureRequest(request, new AbortController().signal, "anterior"), /documento cambió/);
    await assert.rejects(captureRequest({ ...request, docId: "otro" }, new AbortController().signal, "fijo"), /otro documento/);
    await assert.rejects(capturePptxScene(request, new AbortController().signal), /revisión del editor/);
    assert.equal(useEditor.getState().stage, original.stage);
  } finally { useEditor.setState(original); }
});

test("captura acreditada espera el snapshot solicitado y no rasteriza uno antiguo", async () => {
  const saved = useEditor.getState();
  const doc = blankDocument("Antes");
  try {
    useEditor.setState({ docId: "doc", doc, patches: {}, editingText: null });
    await assert.rejects(captureRequest({ type: "screenshot", docId: "doc", page: doc.pages[0]!.id, scale: 1, documentHash: "f".repeat(64), revision: "rev-nueva" }, AbortSignal.timeout(50), "doc"), { name: "TimeoutError" });
    useEditor.setState({ patches: { node: { x: 10 } } });
    await assert.rejects(captureRequest({ type: "screenshot", docId: "doc", page: doc.pages[0]!.id, scale: 1, documentHash: "f".repeat(64), revision: "rev-nueva" }, new AbortController().signal, "doc"), /edición/);
  } finally { useEditor.setState(saved); }
});
