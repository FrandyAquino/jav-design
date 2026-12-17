import assert from "node:assert/strict";
import { test } from "node:test";
import { captureRequest } from "../../../src/editor/services/captureRequest.ts";
import { capturePptxScene } from "../../../src/editor/services/pptxScene.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { createHash } from "node:crypto";
import { pptxDocumentJson } from "../../../src/core/export/pptxScene.ts";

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
