import type { PptxSceneRequest } from "./pptxScene.ts";
import { captureFrame, screenshot, type ScreenshotRequest } from "./screenshot.ts";
import { useEditor } from "../state/store.ts";
import { pendingEditMessage } from "../state/cropActions.ts";
import { syncDocumentFonts } from "./fonts.ts";
import { flushSync } from "react-dom";
import { pptxDocumentJson } from "../../core/export/pptxScene.ts";

type VersionedScreenshot = { type: "screenshot"; docId?: unknown; documentHash?: unknown; revision?: unknown } & ScreenshotRequest;

async function captureVersioned(request: VersionedScreenshot, signal: AbortSignal, docId: string) {
  if (request.documentHash === undefined && request.revision === undefined) return screenshot(request, signal);
  if (typeof request.documentHash !== "string" || !/^[a-f0-9]{64}$/.test(request.documentHash) || typeof request.revision !== "string" || !request.revision || request.revision.length > 200) throw new Error("La identidad de la captura es inválida");
  const deadline = Date.now() + 5000;
  request.progress?.("revisión");
  let lastDoc: ReturnType<typeof useEditor.getState>["doc"] | undefined;
  let hash = "";
  for (;;) {
    signal.throwIfAborted();
    const state = useEditor.getState(), doc = state.doc;
    if (!doc || state.docId !== docId) throw new Error("El documento cambió antes de la captura");
    if (state.editingText || Object.keys(state.patches).length) throw new Error(pendingEditMessage("comprobar el diseño"));
    if (lastDoc !== doc) {
      lastDoc = doc;
      hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pptxDocumentJson(doc))))].map(n => n.toString(16).padStart(2, "0")).join("");
    }
    if (useEditor.getState().doc === doc && hash === request.documentHash) {
      const current = useEditor.getState();
      if (current.docId !== docId) throw new Error("El documento cambió antes de la captura");
      if (current.editingText || Object.keys(current.patches).length) throw new Error(pendingEditMessage("comprobar el diseño"));
      const changed = new AbortController();
      const unsubscribe = useEditor.subscribe(next => {
        if (next.doc !== doc || next.docId !== docId || next.editingText || Object.keys(next.patches).length) changed.abort(new Error("La revisión cambió durante la captura"));
      });
      const captureSignal = AbortSignal.any([signal, changed.signal]);
      try {
        flushSync(() => {});
        request.progress?.("pintura");
        // Chromium suspende rAF al ocultar la ventana. La medición posterior fuerza el layout.
        await captureFrame(captureSignal);
        await captureFrame(captureSignal);
        captureSignal.throwIfAborted();
        request.progress?.("montaje");
        const image = await screenshot(request, captureSignal);
        captureSignal.throwIfAborted();
        return { ...image, documentHash: hash, revision: request.revision };
      } finally { unsubscribe(); }
    }
    if (Date.now() >= deadline) throw new Error("El editor aún no ha aplicado la revisión solicitada; vuelve a pedir la captura");
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

/** Selector y cancelación diferidos: el protocolo no arrastra el exportador al bundle inicial. */
export async function captureRequest(request: VersionedScreenshot | ({ type: "pptx:scene" } & PptxSceneRequest) | ({ type: "motion:export" } & import("../../core/export/motion.ts").MotionExportRequest), signal: AbortSignal, docId: string) {
  signal.throwIfAborted();
  if (useEditor.getState().docId !== docId) throw new Error("el documento cambió antes de la captura");
  if (typeof request.docId === "string" && request.docId !== docId) throw new Error("el editor tiene abierto otro documento");
  let abort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); signal.addEventListener("abort", abort, { once: true }); });
  try {
    const work = request.type === "motion:export" ? import("./motionBridge.ts").then(m => {
      signal.throwIfAborted();
      // Motion usa un renderer independiente de CaptureStage.
      const state = useEditor.getState();
      if (state.doc && state.docId === docId && typeof document !== "undefined" && document.querySelector("[data-jav-capture-only]")) {
        syncDocumentFonts(state.doc);
      }
      return m.captureMotionExport(request, signal);
    }) : request.type === "pptx:scene" ? import("./pptxScene.ts").then((m) => { signal.throwIfAborted(); return m.capturePptxScene(request, signal); }) : captureVersioned(request, signal, docId);
    return await Promise.race([work, cancelled]);
  } finally { signal.removeEventListener("abort", abort); }
}
