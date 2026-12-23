import { AGENT_CAPTURE_LIMITS } from "../../core/agents/toolLimits.ts";
import { exportHtmlCode } from "../../core/export/exportHtml.ts";
import { inlineLucide, SHARE_META_CSP, validateShareHtml } from "../../core/export/shareHtml.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../core/render/iconSets.ts";
import { registryFontCss } from "../registries/runtimeResources.ts";
import { captureProposal } from "./proposalRenderer.ts";

const MAX_SIDE = AGENT_CAPTURE_LIMITS.maxSide;
export const REFERENCE_IMAGE_BYTES = 512 * 1024;
export const REFERENCE_RENDER_TIMEOUT = 12_000;

/** Proyecta el layout canónico con el exportador de Jav y pinta el frame a 1× en Chrome aislado. */
export async function renderReferenceFrame(doc: JavDocument, id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const node = locate(doc, id)?.node;
  if (node?.type !== "frame") throw new Error("Falta el frame de referencia.");
  const { width, height } = node;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= MAX_SIDE;
  if (!valid(width) || (height !== "hug" && !valid(height)))
    throw new Error(`La referencia debe caber en ${MAX_SIDE} px por lado.`);

  await ensureIconCatalogs();
  const icons = await preloadIconGlyphs(iconRefsIn(doc, [node]));
  const body = inlineLucide(exportHtmlCode(doc, { ids: [id] }, false, "none", icons), icons);
  const font = await registryFontCss();
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"><style>${font}
*{box-sizing:border-box}html,body{margin:0;overflow:hidden}body{background:#fff}*{animation:none!important;transition:none!important}</style></head><body>${body}</body></html>`;
  if (Buffer.byteLength(html) > 256 * 1024) throw new Error("El HTML de la referencia supera el límite de bytes.");
  const validation = validateShareHtml(html, { responsive: true, tables: true });
  if (validation.remote || validation.problems.length)
    throw new Error("La referencia requiere contenido fuera de la proyección HTML sin red.");
  signal.throwIfAborted();
  const limitations = ["Render del HTML estático a 1× con Inter local. Los controles se muestran sin interacción."];
  const result = await captureProposal({
    html, width, height: height === "hug" ? MAX_SIDE : height, limitations,
    ...(height === "hug" ? { fitRootHeight: true as const } : {}),
  }, signal);
  if (Buffer.byteLength(result.data, "base64") > REFERENCE_IMAGE_BYTES)
    throw new Error("El PNG de la referencia supera el límite de bytes.");
  return result;
}
