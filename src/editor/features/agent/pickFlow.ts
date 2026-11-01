import type { PickAction } from "../../../core/agents/variants.ts";
import { locate } from "../../../core/model/tree.ts";
import { pickVariant, showError, undo } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import { groupOf } from "./groupModel.ts";
import { pickToast, sourceExists, type PickResult } from "./variantsModel.ts";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * «Usar esta variante» (spec 019 · V7), igual desde el selector de la barra y desde el menú contextual: envía
 * `agent:pickVariant` y, con `agent:picked`, abre la conversación de la elegida, va a su página, selecciona su
 * frame y avisa con «Deshacer». Con error: aviso de error y la promesa se rechaza (el selector sigue abierto).
 */
export async function pickAndFollow(groupId: string, zoneId: string, action: PickAction): Promise<PickResult> {
  const before = useEditor.getState();
  const anchor = Object.values(before.threads).find((t) => t.group?.id === groupId);
  const view = anchor ? groupOf(before.threads, anchor.id) : null;
  const zoneName = view?.members.find((m) => m.zoneId === zoneId)?.zoneName ?? "la variante";
  // Medido antes de enviar: después el original ya está archivado o borrado.
  const withOriginal = view ? sourceExists(view, before.docId === view.docId ? before.doc : null) : true;
  let result: PickResult;
  try {
    result = await pickVariant(groupId, zoneId, action);
  } catch (err) {
    showError(errorText(err));
    throw err;
  }
  const s = useEditor.getState();
  s.setActiveThread(result.threadId);
  const at = s.doc ? locate(s.doc, result.zoneId) : null;
  if (at && at.page.id !== s.pageId) s.setPage(at.page.id);
  if (at) useEditor.getState().setSelection([result.zoneId]);
  pushToast({ ...pickToast(result, zoneName, withOriginal), actions: [{ label: "Deshacer", keyshortcuts: "Meta+Z", run: undo }] });
  return result;
}
