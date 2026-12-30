import { exportHtml } from "../../core/export/exportHtml.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { preloadIconGlyphs } from "../../core/render/iconSets.ts";

export async function downloadFrameHtml(doc: JavDocument, id: string): Promise<string> {
  const node = locate(doc, id)?.node;
  if (!node) throw new Error(`nodo "${id}" no existe`);
  const refs = iconRefsIn(doc, [node]);
  const icons = refs.some(ref => ref.set !== "lucide") ? await preloadIconGlyphs(refs) : undefined;
  return exportHtml(doc, { id }, undefined, icons, { fitFrame: true });
}
