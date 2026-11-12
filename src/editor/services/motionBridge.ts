import { pptxDocumentJson } from "../../core/export/pptxScene.ts";
import type { MotionExportRequest } from "../../core/export/motion.ts";
import { useEditor } from "../state/store.ts";
import { exportMotion } from "./motionExport.tsx";
export async function captureMotionExport(
  request: MotionExportRequest,
  signal: AbortSignal,
) {
  const initial = useEditor.getState(),
    doc = initial.doc;
  if (!doc || initial.docId !== request.docId)
    throw new Error("Motion: documento distinto");
  const hash = [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(pptxDocumentJson(doc)),
      ),
    ),
  ]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
  signal.throwIfAborted();
  if (
    useEditor.getState().doc !== doc ||
    useEditor.getState().docId !== request.docId ||
    hash !== request.documentHash
  )
    throw new Error("Motion: revisión distinta");
  return exportMotion(request.frameId, request.format, signal);
}
