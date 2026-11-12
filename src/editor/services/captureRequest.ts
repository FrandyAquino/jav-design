import type { PptxSceneRequest } from "./pptxScene.ts";
import { screenshot, type ScreenshotRequest } from "./screenshot.ts";
import { useEditor } from "../state/store.ts";

/** Selector y cancelación diferidos: el protocolo no arrastra el exportador al bundle inicial. */
export async function captureRequest(request: ({ type: "screenshot"; docId?: unknown } & ScreenshotRequest) | ({ type: "pptx:scene" } & PptxSceneRequest) | ({ type: "motion:export" } & import("../../core/export/motion.ts").MotionExportRequest), signal: AbortSignal, docId: string) {
  signal.throwIfAborted();
  if (useEditor.getState().docId !== docId) throw new Error("el documento cambió antes de la captura");
  if (typeof request.docId === "string" && request.docId !== docId) throw new Error("el editor tiene abierto otro documento");
  let abort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); signal.addEventListener("abort", abort, { once: true }); });
  try {
    const work = request.type === "motion:export" ? import("./motionBridge.ts").then(m => m.captureMotionExport(request, signal)) : request.type === "pptx:scene" ? import("./pptxScene.ts").then((m) => { signal.throwIfAborted(); return m.capturePptxScene(request, signal); }) : screenshot(request, signal);
    return await Promise.race([work, cancelled]);
  } finally { signal.removeEventListener("abort", abort); }
}
