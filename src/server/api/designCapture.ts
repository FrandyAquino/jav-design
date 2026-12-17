import { AGENT_CAPTURE_LIMITS, CAPTURE_LIMITS, DESIGN_LIMITS } from "../../core/agents/toolLimits.ts";
import { pptxDocumentJson } from "../../core/export/pptxScene.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { modesAt } from "../../core/render/theme.ts";
import { walk } from "../../core/model/tree.ts";
import { resolveResponsiveTree } from "../../core/model/responsive.ts";
import { captureLayoutOf } from "./agentSummaries.ts";
import { digest } from "./designPayload.ts";
import type { EditorBridge } from "./rpc.ts";

export interface CaptureTarget {
  docId: string;
  pageId: string;
  frameId: string;
  revision: string;
  windowId?: string;
  viewportWidth?: number;
}
export async function designCapture(
  bridge: EditorBridge,
  doc: JavDocument,
  frame: JavNode,
  target: CaptureTarget,
  reference: boolean,
  signal?: AbortSignal,
) {
  if (!bridge.connected() || (bridge.views && !target.windowId)) throw Error("Abre el documento en una ventana del editor.");
  const { docId, pageId, frameId, revision, windowId, viewportWidth } = target;
  const documentHash = digest(pptxDocumentJson(doc));
  const maxSide = reference ? CAPTURE_LIMITS.maxSide : AGENT_CAPTURE_LIMITS.maxSide;
  const response = await bridge.request(
    "screenshot",
    {
      docId,
      page: pageId,
      id: frameId,
      revision,
      documentHash,
      scale: 1,
      layout: true,
      context: 0,
      maxSide,
      handoff: true,
      viewportWidth,
    },
    20_000,
    signal,
    windowId,
  );
  const shot = response as Record<string, unknown> | null;
  if (shot?.revision !== revision || shot.documentHash !== documentHash) throw Error("La captura no confirmó la revisión.");
  const { data, width, height, scale } = shot;
  if (
    typeof data !== "string" ||
    !data.startsWith("iVBORw0KGgo") ||
    shot.mimeType !== "image/png" ||
    data.length > (reference ? 22 * 1024 * 1024 : DESIGN_LIMITS.imageBase64) ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > maxSide ||
    typeof scale !== "number" ||
    !(scale > 0 && scale <= 1)
  )
    throw Error("Imagen inválida o demasiado grande. Selecciona una sección.");
  const bytes = Buffer.from(data.slice(0, 40), "base64");
  if (bytes.length < 24 || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height)
    throw Error("Las dimensiones del PNG no coinciden.");
  const warnings = Array.isArray(shot.warnings)
    ? shot.warnings
        .filter((w): w is string => typeof w === "string")
        .slice(0, 10)
        .map((w) => w.slice(0, 240))
    : [];
  if (reference && scale !== 1) throw Error("La referencia excede el límite a escala 1×.");
  const ids = new Map<string, JavNode>();
  walk([viewportWidth ? resolveResponsiveTree(doc, frame, viewportWidth) : frame], (n) => {
    ids.set(n.id, n);
  });
  const layout = captureLayoutOf(doc, shot.layout).filter((l) => ids.has(l.id) || ids.has(l.id.split("/")[0]!));
  const capture = { status: "ready", width, height, scale, layout, warnings, timingsMs: shot.timingsMs };
  if (!reference) return { capture, image: data };
  const regions = layout.flatMap(({ id, x, y, width: w, height: h }) => {
    if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > width || y + h > height) return [];
    const node = ids.get(id);
    const text = node?.type === "text" ? node.text : undefined;
    return [{ name: id, box: { x, y, width: w, height: h }, ...(text !== undefined && text.length <= 16384 ? { text } : {}) }];
  });
  return {
    capture,
    image: data,
    reference: {
      revision,
      frameId,
      viewportWidth: viewportWidth ?? width,
      width,
      height,
      scale,
      theme: modesAt(doc, frameId),
      regions,
      warnings,
    },
  };
}
