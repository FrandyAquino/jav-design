/**
 * ⌘W en curso: el documento que se deja y al que se va. Módulo sin dependencias a propósito: lo leen la red
 * (`openDocument`) y las pestañas, y el store ya importa la red.
 */
export interface PendingClose { from: string; to: string }
let closing: PendingClose | null = null;

export const pendingClose = () => closing;
export function setPendingClose(next: PendingClose | null) { closing = next; }
/** Olvida un cierre cuyo destino no llegó a abrirse. */
export function cancelPendingClose() { closing = null; }
