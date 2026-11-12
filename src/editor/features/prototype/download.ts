import { exportPrototypeHtml } from "../../../core/export/prototypeHtml.ts";
import { prototypeFrames } from "../../../core/model/prototype.ts";
import { iconRefsIn } from "../../../core/render/iconRefs.ts";
import { preloadIconGlyphs } from "../../../core/render/iconSets.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
export async function downloadPrototype(): Promise<void> {
  const { doc, docId, selection, pageId } = useEditor.getState();
  if (!doc) return;
  const frames = prototypeFrames(doc), start = frames.find((n) => n.id === selection[0]) ?? frames.find((n) => doc.pages.find((p) => p.id === pageId)?.children.includes(n));
  if (!start) throw new Error("Prototipo: esta página no tiene frames raíz visibles");
  const icons = await preloadIconGlyphs(iconRefsIn(doc, frames));
  if (useEditor.getState().doc !== doc || useEditor.getState().docId !== docId) throw new Error("El documento cambió durante la exportación");
  const { html, warnings } = exportPrototypeHtml(doc, start.id, icons);
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" })), a = document.createElement("a");
  a.href = url; a.download = "prototipo.html"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  pushToast({ message: warnings.join(" "), tone: "info", actions: [], duration: 8000 });
}
