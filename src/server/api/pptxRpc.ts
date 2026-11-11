import { createHash } from "node:crypto";
import { PPTX_LIMITS, parsePptxScene, pptxDocumentJson } from "../../core/export/pptxScene.ts";
import { slidesOf } from "../../core/model/slides.ts";
import { speakerNotesOf } from "../../core/model/speakerNotes.ts";
import type { JavPage } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorBridge } from "./rpc.ts";
import { serializePptx } from "../export/pptx.ts";
export const PPTX_ABORT = Symbol("pptxAbort");

/** La revisión de DocStore no es la de EditorHub. Identidad = revisión opaca + SHA256 del snapshot renderizado. */
export function createPptxExporter(store: DocStore, bridge: EditorBridge) {
  return async (docId: string, page: JavPage, includeNotes: boolean, signal?: AbortSignal) => {
    const { doc, revision } = await store.getVersioned(docId);
    if (doc.pages.find((p) => p.id === page.id) !== page) throw new Error("La página cambió antes de exportar PPTX");
    const slides = slidesOf(doc, page.id);
    if (!slides.length || slides.length > PPTX_LIMITS.slides) throw new Error(`PPTX necesita entre 1 y ${PPTX_LIMITS.slides} diapositivas`);
    let count = 0;
    const visit = (nodes: typeof page.children) => { for (const n of nodes) { if (++count > PPTX_LIMITS.objects) throw new Error("Demasiados nodos para PPTX"); if (n.children) visit(n.children); } };
    visit(page.children);
    const documentHash = createHash("sha256").update(pptxDocumentJson(doc)).digest("hex");
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error("Exportación PPTX cancelada"));
    const stale = () => {
      if (store.active !== docId || store.headRevision(docId) !== revision) controller.abort(new Error("El documento o su revisión cambió durante la exportación PPTX"));
    };
    const timer = setTimeout(cancel, PPTX_LIMITS.timeoutMs);
    signal?.addEventListener("abort", cancel, { once: true });
    store.on("active", stale); store.on("change", stale);
    const check = () => { if (signal?.aborted) cancel(); stale(); controller.signal.throwIfAborted(); };
    try {
      check();
      const raw = await bridge.request("pptx:scene", { docId, pageId: page.id, revision, documentHash }, PPTX_LIMITS.timeoutMs, controller.signal);
      check();
      const scene = parsePptxScene(raw);
      if (scene.docId !== docId || scene.pageId !== page.id || scene.revision !== revision || scene.documentHash !== documentHash || scene.slides.length !== slides.length || scene.slides.some((s, i) => s.id !== slides[i]!.id)) throw new Error("La escena PPTX no corresponde al documento y revisión solicitados");
      const notes = includeNotes ? new Map(page.children.map((n) => [n.id, speakerNotesOf(n)])) : undefined;
      const result = await serializePptx(scene, notes);
      check();
      if (result.data.length > PPTX_LIMITS.totalBytes) throw new Error("PPTX supera el tamaño máximo");
      return { format: "pptx", pptx: result.data.toString("base64"), pages: slides.length, warnings: result.warnings, page: { id: page.id, name: page.name } };
    } finally {
      clearTimeout(timer); signal?.removeEventListener("abort", cancel);
      store.off("active", stale); store.off("change", stale);
    }
  };
}
