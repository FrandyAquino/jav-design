import { prototypeFrames, type PrototypeLink } from "./prototype.ts";
import type { JavDocument, JavNode } from "./types.ts";

/**
 * Estado de un enlace en el resumen del flujo. `ok`/`back` funcionan; el resto explica por qué no:
 * destino inexistente, oculto, nota o capa que no es frame raíz; origen oculto o fuera de un frame raíz visible.
 */
export type PrototypeLinkStatus = "ok" | "back" | "missing" | "hidden" | "note" | "notRoot" | "sourceHidden" | "sourceOutside";
export interface PrototypeOverviewLink {
  sourceId: string; sourceName: string; frameId: string | null;
  trigger: PrototypeLink["trigger"]; action: PrototypeLink["action"]; delayMs?: number;
  targetId?: string; targetName?: string; targetPageId?: string; status: PrototypeLinkStatus;
}
export interface PrototypeOverview {
  start: JavNode | null; frames: JavNode[]; links: PrototypeOverviewLink[];
  /**
   * Frames alcanzables desde el inicio por enlaces que funcionan, en orden de recorrido. `null`: sin inicio o
   * sin calcular porque el documento supera `PROTOTYPE_REACH_MAX_LINKS`; entonces tampoco hay lista de frames sin camino.
   */
  reachable: string[] | null; unreachable: JavNode[] | null;
  /** Enlaces que no funcionan en todo el documento (no solo los listados); `null` si se superó el tope. */
  problems: number | null;
  /** La lista se cortó en `PROTOTYPE_OVERVIEW_MAX_LINKS` o el recuento en `PROTOTYPE_REACH_MAX_LINKS`. */
  truncated: boolean;
}
export const PROTOTYPE_OVERVIEW_MAX_LINKS = 300;
/** Enlaces clasificados para el alcance y el recuento de problemas; por encima, el alcance queda sin calcular. */
export const PROTOTYPE_REACH_MAX_LINKS = 20_000;
const nameOf = (n: JavNode): string => n.name || (n.type === "text" && typeof n.text === "string" ? n.text.slice(0, 40) : "") || n.id;

/** Lista acotada del flujo. Solo lee ids del documento actual: nunca sigue ni ejecuta enlaces. */
export function prototypeOverview(doc: JavDocument, startId: string | null): PrototypeOverview {
  const frames = prototypeFrames(doc), valid = new Map(frames.map((n) => [n.id, n]));
  const index = new Map<string, { node: JavNode; root: JavNode; parent: JavNode | null; page: string; hiddenPath: boolean }>();
  const links: PrototypeOverviewLink[] = [];
  let truncated = false;
  for (const page of doc.pages) for (const root of page.children) {
    const visit = (n: JavNode, parent: JavNode | null, hidden: boolean) => {
      const hiddenPath = hidden || n.visible === false;
      index.set(n.id, { node: n, root, parent, page: page.id, hiddenPath });
      for (const c of n.children ?? []) visit(c, n, hiddenPath);
    };
    visit(root, null, false);
  }
  // Se clasifican todos los enlaces (hasta el tope de alcance); solo los primeros se listan.
  const edges = new Map<string, string[]>();
  let problems = 0, total = 0, reachKnown = true;
  const problemRows: PrototypeOverviewLink[] = [], workingRows: PrototypeOverviewLink[] = [];
  for (const [, at] of index) {
    for (const l of at.node.prototype ?? []) {
      if (++total > PROTOTYPE_REACH_MAX_LINKS) { reachKnown = false; truncated = true; break; }
      const target = l.targetId ? index.get(l.targetId) : undefined;
      let status: PrototypeLinkStatus = l.action === "back" ? "back" : !target ? "missing" : target.parent ? "notRoot"
        : target.node.note ? "note" : target.node.visible === false ? "hidden" : target.node.type !== "frame" ? "notRoot" : "ok";
      if (!valid.has(at.root.id)) status = "sourceOutside";
      else if (at.hiddenPath) status = "sourceHidden";
      if (status !== "ok" && status !== "back") problems++;
      if (status === "ok") edges.set(at.root.id, [...(edges.get(at.root.id) ?? []), l.targetId!]);
      const bad = status !== "ok" && status !== "back";
      // Los problemas van primero: un enlace roto más allá del tope sigue siendo localizable.
      if ((bad ? problemRows : workingRows).length >= PROTOTYPE_OVERVIEW_MAX_LINKS) { truncated = true; continue; }
      (bad ? problemRows : workingRows).push({ sourceId: at.node.id, sourceName: nameOf(at.node), frameId: valid.has(at.root.id) ? at.root.id : null,
        trigger: l.trigger, action: l.action, ...(l.delayMs ? { delayMs: l.delayMs } : {}),
        ...(l.targetId ? { targetId: l.targetId } : {}), ...(target ? { targetName: nameOf(target.node), targetPageId: target.page } : {}), status });
    }
    if (!reachKnown) break;
  }
  links.push(...problemRows, ...workingRows.slice(0, Math.max(0, PROTOTYPE_OVERVIEW_MAX_LINKS - problemRows.length)));
  if (links.length < problemRows.length + workingRows.length) truncated = true;
  const start = startId ? valid.get(startId) ?? null : null;
  let reachable: string[] | null = null;
  if (start && reachKnown) {
    reachable = [];
    const seen = new Set([start.id]);
    for (let i = 0, queue = [start.id]; i < queue.length; i++) {
      reachable.push(queue[i]!);
      for (const t of edges.get(queue[i]!) ?? []) if (!seen.has(t)) { seen.add(t); queue.push(t); }
    }
  }
  const unreachable = start && reachable ? frames.filter((n) => !reachable.includes(n.id)) : null;
  return { start, frames, links, reachable, unreachable, problems: reachKnown ? problems : null, truncated };
}
