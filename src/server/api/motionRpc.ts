import { createHash } from "node:crypto";
import { cloneDocumentData } from "../../core/model/clone.ts";
import {
  MotionSchema,
  motionRoots,
  motionExportPlan,
  MOTION_EXPORT_LIMITS,
} from "../../core/model/motion.ts";
import {
  MotionFormatSchema,
  MotionResultSchema,
} from "../../core/export/motion.ts";
import { pptxDocumentJson } from "../../core/export/pptxScene.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorBridge, Rpc } from "./rpc.ts";
import { BATCH_GUARD } from "./batchGuard.ts";
import { PPTX_ABORT } from "./pptxRpc.ts";
export function createMotionRpc(
  store: DocStore,
  bridge: EditorBridge,
  batch: Rpc[string],
  refuse: (p: Record<string, unknown>) => void,
  docId: (p: Record<string, unknown>) => string,
  authorizeExport: (p: Record<string, unknown>, id: string) => Promise<void>,
): Rpc {
  return {
    async getMotion(p) {
      const doc = await store.get(docId(p));
      if (!isNodeIdParam(p.id)) throw new Error("motion: id inválido");
      const n = motionRoots(doc).find((n) => n.id === p.id);
      if (!n) throw new Error("motion: selecciona frame raíz");
      return { id: n.id, motion: cloneDocumentData(n.motion ?? null) };
    },
    async setMotion(p) {
      refuse(p);
      if (!isNodeIdParam(p.id)) throw new Error("motion: id inválido");
      const motion = p.motion === null ? null : MotionSchema.parse(p.motion);
      const guard = (doc: JavDocument) => {
        const n = motionRoots(doc).find((n) => n.id === p.id);
        if (!n) throw new Error("motion: selecciona frame raíz");
        if (
          p.expected !== undefined &&
          JSON.stringify(n.motion ?? null) !== p.expected
        )
          throw new Error(
            "Las pistas cambiaron mientras editabas. Conserva el borrador y recarga la revisión.",
          );
      };
      if (
        p.expected !== undefined &&
        (typeof p.expected !== "string" || p.expected.length > 3000000)
      )
        throw new Error("motion: revisión de pistas inválida");
      return batch({
        docId: p.docId,
        agent: p.agent,
        ops: [{ op: "update", id: p.id, props: { motion } }],
        intent: "Editar Motion",
        [BATCH_GUARD]: guard,
      });
    },
    async exportMotion(p) {
      refuse(p);
      const id = docId(p);
      await authorizeExport(p, id);
      if (store.active !== id)
        throw new Error("motion: el documento ya no está activo");
      const { doc, revision } = await store.getVersioned(id),
        format = MotionFormatSchema.parse(p.format);
      if (!isNodeIdParam(p.id)) throw new Error("motion: id inválido");
      const n = motionRoots(doc).find((n) => n.id === p.id);
      if (!n?.motion) throw new Error("motion: frame sin timeline");
      const plan = motionExportPlan(n, n.motion),
        controller = new AbortController();
      const stale = () => {
        if (store.active !== id || store.headRevision(id) !== revision)
          controller.abort(new Error("Motion: documento/revisión cambiado"));
      };
      const cancel = () => controller.abort(new Error("Motion cancelado"));
      const timer = setTimeout(cancel, MOTION_EXPORT_LIMITS.timeoutMs),
        signal = p[PPTX_ABORT];
      store.on("change", stale);
      store.on("active", stale);
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        if (signal?.aborted) cancel();
        stale();
        controller.signal.throwIfAborted();
        const documentHash = createHash("sha256")
          .update(pptxDocumentJson(doc))
          .digest("hex");
        const result = MotionResultSchema.parse(
          await bridge.request(
            "motion:export",
            { docId: id, frameId: n.id, format, revision, documentHash },
            MOTION_EXPORT_LIMITS.timeoutMs,
            controller.signal,
          ),
        );
        stale();
        controller.signal.throwIfAborted();
        if (
          result.format !== format ||
          result.width !== plan.width ||
          result.height !== plan.height ||
          result.durationMs !== plan.durationMs ||
          result.frames !== plan.frames ||
          result.fps !== plan.fps
        )
          throw new Error("Motion: resultado no corresponde al snapshot");
        const data = Buffer.from(result.data, "base64");
        if (data.length > MOTION_EXPORT_LIMITS.bytes)
          throw new Error("Motion: salida supera 16 MiB");
        const valid =
          format === "mp4"
            ? data.subarray(4, 8).toString() === "ftyp"
            : format === "webm"
              ? data
                  .subarray(0, 4)
                  .equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
              : format === "gif"
                ? data.subarray(0, 6).toString() === "GIF89a"
                : (() => {
                    const j = JSON.parse(data.toString());
                    return j.v && j.fr === plan.fps && Array.isArray(j.layers);
                  })();
        if (
          !valid ||
          result.mimeType !==
            {
              mp4: "video/mp4",
              webm: "video/webm",
              gif: "image/gif",
              lottie: "application/json",
            }[format]
        )
          throw new Error("Motion: contenedor o MIME inválido");
        return result;
      } finally {
        clearTimeout(timer);
        store.off("change", stale);
        store.off("active", stale);
        signal?.removeEventListener("abort", cancel);
      }
    },
  };
}
