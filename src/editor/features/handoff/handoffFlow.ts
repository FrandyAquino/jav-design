import { isAcceptable, type HandoffReceipt, type HandoffStatus, type ReceiptStatus } from '../../../core/handoff/receipts.ts';
import { isDescendant, locate, walk } from '../../../core/model/tree.ts';
import type { JavDocument, JavNode } from '../../../core/model/types.ts';

/**
 * Recorrido guiado de la entrega (U3): estados separados de contexto, implementación externa, comparación visual,
 * comportamiento y aceptación humana. Solo deriva de la proyección del servidor; nunca de texto de un agente.
 */
export type StepTone = 'done' | 'waiting' | 'warning' | 'historical' | 'unchecked';
export interface FlowStep { key: 'context' | 'implementation' | 'visual' | 'behavior' | 'acceptance'; title: string; tone: StepTone; detail: string }

const frameOf = (doc: JavDocument, id: string | undefined) => {
  const node = id && !id.includes('/') ? locate(doc, id)?.node : undefined;
  return node?.type === 'frame' ? node : null;
};

/**
 * Destino de la entrega: solo el frame que la persona confirmó, nunca un antepasado deducido. Seleccionar una capa
 * dentro del destino (p. ej. para revisar una diferencia) lo conserva; otro frame seleccionado solo se ofrece.
 */
export function handoffTarget(doc: JavDocument | null, docId: string, selection: readonly string[], pinned: { docId: string; frameId: string } | null) {
  if (!doc) return { target: null, candidate: null, missing: false };
  const target = pinned && pinned.docId === docId ? frameOf(doc, pinned.frameId) : null;
  const selected = selection.length === 1 ? frameOf(doc, selection[0]) : null;
  const inside = !!target && !!selected && (selected.id === target.id || isDescendant(target, selected.id));
  return {
    target,
    candidate: selected && !inside ? selected : null,
    missing: !!pinned && pinned.docId === docId && !target,
  };
}

/** Capas del frame con Code Connect guardado (lo que el cliente externo verá como componentes del proyecto). */
export function mappedComponents(frame: JavNode): number {
  let count = 0;
  walk([frame], (n) => { if (n.codeConnect) count++; });
  return count;
}

const VISUAL: Record<ReceiptStatus, { tone: StepTone; detail: string }> = {
  match: { tone: 'done', detail: 'Coincide dentro de la tolerancia en el ancho medido.' },
  different: { tone: 'warning', detail: 'Se detectaron diferencias. Revísalas antes de aceptar.' },
  stale: { tone: 'warning', detail: 'El diseño o la compilación cambiaron durante la medición. Repite la comparación.' },
  unverified: { tone: 'warning', detail: 'Faltan medidas o recursos: la comparación no acredita la pantalla.' },
  incomparable: { tone: 'warning', detail: 'Ancho, escala, tema o recorte distintos: no se pudo comparar.' },
};

/** Trunca hacia abajo: 99,93 nunca se muestra como 100. */
export const scoreLabel = (score: number) => (Math.floor(score * 10) / 10).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const STATUS_LABEL: Record<ReceiptStatus, string> = {
  match: 'Coincide', different: 'Con diferencias', stale: 'Obsoleta', unverified: 'Sin verificar', incomparable: 'No comparable',
};

export interface FlowModel {
  steps: FlowStep[];
  /** Recibo vigente más reciente (el único aceptable). */
  current?: HandoffReceipt;
  canAccept: boolean;
  history: HandoffReceipt[];
}

export function flowModel(status: HandoffStatus, now: number): FlowModel {
  const live = status.contexts.filter((c) => c.revision === status.revision && c.expires > now);
  const current = status.receipts.find((r) => r.current);
  const history = status.receipts.filter((r) => !r.current);
  const attributable = live.filter((c) => c.consumer);
  const context: FlowStep = live.length && !attributable.length
    ? { key: 'context', title: 'Contexto capturado', tone: 'warning', detail: 'El contexto procede de un cliente sin conexión administrada y no admite comparaciones. Vuelve a leer el frame desde un cliente MCP administrado.' }
    : live.length
    ? { key: 'context', title: 'Contexto capturado', tone: 'done', detail: `${attributable[0]!.consumer} · formato ${attributable[0]!.format}${attributable.some((c) => c.referenceGranted) ? ' · referencia autorizada' : ''} · vence a las ${new Date(Math.max(...live.map((c) => c.expires))).toLocaleTimeString('es')}.` }
    : status.contexts.length
      ? { key: 'context', title: 'Contexto capturado', tone: 'historical', detail: 'El contexto es de otra revisión o caducó. Pide al cliente externo que vuelva a leer el frame.' }
      : { key: 'context', title: 'Contexto capturado', tone: 'waiting', detail: 'Pendiente. El cliente externo lee el frame con jav_get_design_context.' };
  const implementation: FlowStep = current
    // Un recibo prueba que se ejecutó una comparación, no que la implementación esté terminada: nunca «hecho».
    ? { key: 'implementation', title: 'Implementación externa', tone: 'unchecked', detail: 'Sin verificar: Jav no ve el repositorio. La comparación visual solo mide la pantalla capturada.' }
    : { key: 'implementation', title: 'Implementación externa', tone: 'waiting', detail: history.length ? 'Esperando una comparación de la revisión actual. Las anteriores son históricas.' : 'Esperando implementación externa. Jav no accede al repositorio.' };
  const visual: FlowStep = current
    ? { key: 'visual', title: 'Comparación visual', ...VISUAL[current.status] }
    : { key: 'visual', title: 'Comparación visual', tone: history.length ? 'historical' : 'waiting', detail: history.length ? 'Solo hay comparaciones históricas. Repite jav handoff compare.' : 'Sin comparación todavía.' };
  const behavior: FlowStep = { key: 'behavior', title: 'Comportamiento', tone: 'unchecked', detail: 'Sin comprobar: la utilidad solo compara la imagen y la geometría. Prueba la interacción en el proyecto.' };
  const acceptance: FlowStep = current?.accepted
    ? { key: 'acceptance', title: 'Aceptación humana', tone: 'done', detail: current.accepted.withDifferences ? 'Aceptada con diferencias en esta revisión.' : 'Aceptada en esta revisión.' }
    : { key: 'acceptance', title: 'Aceptación humana', tone: 'waiting', detail: current && isAcceptable(current.status) ? 'Pendiente de tu revisión.' : 'Disponible cuando haya una comparación completa de esta revisión.' };
  return {
    steps: [context, implementation, visual, behavior, acceptance],
    current,
    canAccept: !!current && !current.accepted && isAcceptable(current.status),
    history,
  };
}
