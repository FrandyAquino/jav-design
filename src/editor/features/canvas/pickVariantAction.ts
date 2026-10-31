import { useEditor } from "../../state/store.ts";
import { pickAndFollow } from "../agent/pickFlow.ts";
import { loadPrefs } from "../agent/prefs.ts";
import { variantOfNode } from "../agent/variantsModel.ts";

/**
 * «Usar esta variante» del menú contextual (spec 019): elige la variante cuyo contenedor está seleccionado, con la
 * acción recordada (`prefs.multi.pickAction`). Lo de después (hilo, página, selección, aviso, error) es
 * `pickAndFollow`, el mismo del selector de la barra.
 */
export async function pickCurrentVariant(): Promise<void> {
  const s = useEditor.getState();
  if (s.selection.length !== 1) return;
  const variant = variantOfNode(s.threads, s.selection[0]!, s.docId);
  if (!variant || variant.blocker) return;
  // El error ya sale como aviso dentro de `pickAndFollow`; aquí no hay popover que mantener abierto.
  await pickAndFollow(variant.groupId, variant.zoneId, loadPrefs().multi.pickAction).catch(() => {});
}
