import { create } from "zustand";
import { damagedNoticeKey, parseDamagedNotice, type DamagedNotice } from "../../core/model/damagedProject.ts";

/**
 * Avisos de proyecto dañado (#24). Pueden llegar dos a la misma conexión (el último proyecto no se pudo abrir y el
 * que lo sustituyó se restauró del historial): se muestran juntos, cada uno hasta que la persona lo cierra. Viven
 * fuera del editor inerte y no caducan (no son el aviso rojo de 6 s).
 */
export const useDocNotice = create<{ notices: DamagedNotice[] }>(() => ({ notices: [] }));

/** Cerrados en esta ventana: el mismo aviso recibido al reconectar no reaparece. */
const dismissed = new Set<string>();

export function receiveDocNotice(raw: unknown) {
  const notice = parseDamagedNotice(raw);
  if (!notice) return;
  const key = damagedNoticeKey(notice);
  const { notices } = useDocNotice.getState();
  if (dismissed.has(key) || notices.some((n) => damagedNoticeKey(n) === key)) return;
  useDocNotice.setState({ notices: [...notices, notice] });
}

export function dismissDocNotice(key: string) {
  dismissed.add(key);
  useDocNotice.setState({ notices: useDocNotice.getState().notices.filter((n) => damagedNoticeKey(n) !== key) });
}
