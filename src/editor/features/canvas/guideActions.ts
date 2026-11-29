import { newId } from "../../../core/model/id.ts";
import { GUIDE_LIMIT, MAX_GUIDES, type ManualGuide, type GuideChange } from "../../../core/model/precision.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

export function changeGuide(docId: string, pageId: string, guide: Omit<ManualGuide, "id"> & { id?: string }, remove = false, delta?: number) {
  const s = useEditor.getState();
  if (s.docId !== docId || s.pageId !== pageId || !s.doc || !Number.isFinite(guide.position) || Math.abs(guide.position) > GUIDE_LIMIT) return;
  const page = s.doc.pages.find((p) => p.id === pageId);
  if (!page) return;
  const before = page.guides ?? [];
  if (guide.id && !before.some((g) => g.id === guide.id)) return;
  if (!remove && delta === undefined && before.some((g) => g.id === guide.id && g.axis === guide.axis && g.position === guide.position)) return;
  if (!guide.id && (remove || before.length >= MAX_GUIDES)) return;
  const id = guide.id ?? newId(new Set(before.map((g) => g.id)));
  const next = { id, axis: guide.axis, position: guide.position };
  const guideChange: GuideChange = remove ? { action: "remove", id } : delta !== undefined ? { action: "offset", id, delta } : { action: guide.id ? "set" : "add", guide: next };
  sendOps([{ op: "updatePage", page: pageId, props: { guideChange } }], remove ? "Eliminar guía" : guide.id ? "Mover guía" : "Crear guía");
}
