import { create } from "zustand";
import { damagedNoticeKey, parseDamagedNotice, type DamagedNotice } from "../../core/model/damagedProject.ts";

/**
 * Aviso de proyecto dañado (#24). Vive fuera del editor inerte: lo pinta la app por encima de Inicio y del editor,
 * una sola vez, hasta que la persona lo cierra. No caduca (no es el aviso rojo de 6 s).
 */
export const useDocNotice = create<{ notice: DamagedNotice | null }>(() => ({ notice: null }));

/** Cerrados en esta ventana: el mismo aviso recibido al reconectar no reaparece. */
const dismissed = new Set<string>();

export function receiveDocNotice(raw: unknown) {
  const notice = parseDamagedNotice(raw);
  if (!notice || dismissed.has(damagedNoticeKey(notice))) return;
  useDocNotice.setState({ notice });
}

export function dismissDocNotice() {
  const { notice } = useDocNotice.getState();
  if (notice) dismissed.add(damagedNoticeKey(notice));
  useDocNotice.setState({ notice: null });
}
