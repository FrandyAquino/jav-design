import { nextRequirementId, REQUIREMENT_LIMITS, requirementLinks, requirementTextProblem, type DevRequirement, type RequirementLink } from '../../../core/model/devRequirements.ts';
import type { HandoffStatus } from '../../../core/handoff/receipts.ts';
import type { JavNode } from '../../../core/model/types.ts';

/**
 * Requisitos del frame en Dev (U11). Evidencia por requisito: solo la comprobación humana registrada por el servidor
 * para esta revisión y esta lista exacta. Un recibo visual del frame nunca se presenta como comprobación individual.
 */
export type Evidence = 'current' | 'historical' | 'none';
export interface RequirementRow { req: DevRequirement; link: RequirementLink; layerName?: string; evidence: Evidence; at?: number }

/**
 * `fresh`: el estado del servidor se pidió con la misma lista que se ve ahora. Si no, toda la evidencia vigente se
 * muestra como pendiente de actualizar (nunca como comprobada) y no se puede comprobar.
 */
export function requirementRows(frame: JavNode, status: HandoffStatus | null, fresh: boolean): RequirementRow[] {
  const links = requirementLinks(frame);
  return (frame.devRequirements ?? []).map((req) => {
    const link = links.get(req.id)!;
    const mine = status?.checks.filter((c) => c.requirementId === req.id) ?? [];
    const current = fresh ? mine.find((c) => c.current) : undefined;
    const past = mine.find((c) => !c.current) ?? (fresh ? undefined : mine[0]);
    return {
      req, link: link.state, layerName: link.node?.name ?? link.node?.id,
      evidence: current ? 'current' : past ? 'historical' : 'none',
      at: (current ?? past)?.at,
    };
  });
}

/** Capas del frame que se pueden enlazar (acotadas: la lista es para elegir, no para recorrer pantallas enormes). */
export function linkableLayers(frame: JavNode, max = 200): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const stack = [...(frame.children ?? [])].reverse();
  while (stack.length && out.length < max) {
    const node = stack.pop()!;
    out.push({ id: node.id, label: node.name ?? `${node.type} · ${node.id}` });
    if (node.children && node.type !== 'instance') stack.push(...[...node.children].reverse());
  }
  return out;
}

export interface DraftRow { id: string; text: string; layer: string }

export const draftOf = (frame: JavNode): DraftRow[] => (frame.devRequirements ?? []).map((r) => ({ id: r.id, text: r.text, layer: r.layer ?? '' }));

export function addDraft(rows: DraftRow[]): DraftRow[] {
  if (rows.length >= REQUIREMENT_LIMITS.max) return rows;
  return [...rows, { id: nextRequirementId(rows.map((r) => ({ id: r.id, text: r.text }))), text: '', layer: '' }];
}

/** Valor para `update`: `null` quita el campo. Lanza con el primer problema, en español, para mostrarlo. */
export function draftValue(rows: DraftRow[]): DevRequirement[] | null {
  if (!rows.length) return null;
  return rows.map((r, i) => {
    const text = r.text.trim();
    const problem = requirementTextProblem(text);
    if (problem) throw Error(`Requisito ${i + 1}: ${problem.replace('devRequirements: ', '')}.`);
    return { id: r.id, text, ...(r.layer && { layer: r.layer }) };
  });
}

export interface StatusTicket { seq: number; doc: unknown; gen: number }

/**
 * Vigencia y orden del estado del servidor en el panel. Lecturas y mutaciones (aceptar, comprobar, retirar) comparten
 * contador: solo se aplica la respuesta de la última petición. El estado es vigente si una respuesta correcta se pidió
 * con el snapshot del documento que se ve y sin cambios privados posteriores (`invalidate`, p. ej. otra ventana retiró
 * una comprobación). Un fallo nunca confirma: tras una invalidación sigue inválido hasta una respuesta correcta.
 */
export function createStatusTracker() {
  let seq = 0, gen = 0;
  let confirmed: { doc: unknown; gen: number } | null = null;
  return {
    invalidate() { gen++; },
    begin(doc: unknown): StatusTicket { return { seq: ++seq, doc, gen }; },
    isLatest: (t: StatusTicket) => t.seq === seq,
    /** Respuesta correcta: la confirma si sigue siendo la última petición; `false` si llegó tarde y se descarta. */
    confirm(t: StatusTicket) {
      if (t.seq !== seq) return false;
      confirmed = { doc: t.doc, gen: t.gen };
      return true;
    },
    fresh: (doc: unknown, loading: boolean) => !loading && !!confirmed && confirmed.doc === doc && confirmed.gen === gen,
  };
}
export type StatusTracker = ReturnType<typeof createStatusTracker>;
