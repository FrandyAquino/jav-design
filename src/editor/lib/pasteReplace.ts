import { isFreeChild } from "../../core/model/layout.ts";
import { collectIds, locate, walk } from "../../core/model/tree.ts";
import { newId } from "../../core/model/id.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import type { JavDocument, JavNode, Variable } from "../../core/model/types.ts";
import type { ClipboardPayload } from "../../core/operations/edit.ts";
import { MAX_CREATED_PER_BATCH, MAX_OPS_EDITOR } from "../../core/operations/limits.ts";
import type { Op } from "../../core/operations/ops.ts";
import { planPaste } from "../../core/operations/pastePlan.ts";
import { isLocked, layerName } from "./doc.ts";

/**
 * «Pegar para reemplazar» (⇧⌘R): cada capa elegida se sustituye por las capas del portapapeles en el mismo
 * padre, página e índice y en la misma posición. Plan puro: un solo lote (un ⌘Z) o un motivo claro para negarse.
 */
export interface ReplacePlan {
  ops: Op[];
  /** Raíces nuevas, para dejarlas elegidas. */
  ids: string[];
  variables?: Record<string, Variable>;
  themes?: Record<string, ThemeAxisInput>;
  warnings: string[];
}

export type ReplaceResult = { plan: ReplacePlan } | { problem: string };

const quoted = (doc: JavDocument, id: string) => `«${layerName(locate(doc, id)!.node)}»`;

/** Capas más altas de la selección (si va un padre y su hijo, solo el padre) y el primer motivo para negarse. */
export function replaceTargets(doc: JavDocument, selection: readonly string[]): { ids: string[] } | { problem: string } {
  if (selection.length === 0) return { problem: "Elige la capa que quieres reemplazar." };
  if (selection.some((id) => id.includes("/"))) {
    return { problem: "Es parte de una instancia: desvincúlala para reemplazar sus capas." };
  }
  const chosen = new Set(selection);
  const ids: string[] = [];
  for (const id of selection) {
    const found = locate(doc, id);
    if (!found) return { problem: "Una de las capas elegidas ya no existe." };
    if (isLocked(doc, id)) return { problem: `${quoted(doc, id)} está bloqueada: desbloquéala para reemplazarla.` };
    if (found.parent?.type === "instance") return { problem: `${quoted(doc, id)} está en un slot de una instancia: no se puede reemplazar desde aquí.` };
    let component = false;
    walk([found.node], (n) => { if (n.reusable) component = true; });
    if (component) return { problem: `${quoted(doc, id)} es un componente: reemplazarlo rompería sus instancias.` };
    // Un ancestro también elegido ya se lleva a este por delante.
    let covered = false;
    for (let up = found.parent; up; up = locate(doc, up.id)?.parent ?? null) if (chosen.has(up.id)) covered = true;
    if (!covered) ids.push(id);
  }
  return { ids };
}

const countNodes = (nodes: JavNode[]) => {
  let n = 0;
  walk(nodes, () => { n++; });
  return n;
};

/** Doc con ids reservados: así dos copias del mismo portapapeles no repiten ids internos al remapearlos. */
function reserve(doc: JavDocument, ids: Iterable<string>): JavDocument {
  const filler = [...ids].map((id) => ({ id, type: "frame" as const }) as JavNode);
  return filler.length ? { ...doc, pages: [...doc.pages, { id: "reserved-paste", name: "", children: filler }] } : doc;
}

/** Dónde estaba de verdad una capa elegida: su página y su padre (`null` = raíz), no solo la página que se ve. */
export interface ReplaceAnchor { page: string; parent: string | null }

/** Ancla de cada capa elegida; `null` si ya no está en el documento. */
export function replaceAnchors(doc: JavDocument, selection: readonly string[]): Map<string, ReplaceAnchor | null> {
  const anchors = new Map<string, ReplaceAnchor | null>();
  for (const id of selection) {
    const found = locate(doc, id);
    anchors.set(id, found ? { page: found.page.id, parent: found.parent?.id ?? null } : null);
  }
  return anchors;
}

/**
 * ¿Siguen todas las capas donde estaban al elegirlas? Otro editor puede haberlas movido de página o de padre mientras
 * se leía el portapapeles; reemplazar entonces sustituiría una capa que la persona ya no ve donde la eligió.
 */
export function anchorsHold(doc: JavDocument, anchors: ReadonlyMap<string, ReplaceAnchor | null>): boolean {
  const now = replaceAnchors(doc, [...anchors.keys()]);
  for (const [id, before] of anchors) {
    const after = now.get(id) ?? null;
    if (before === null || after === null ? before !== after : before.page !== after.page || before.parent !== after.parent) return false;
  }
  return true;
}

const TOO_MANY = "Son demasiadas capas para reemplazar de una vez.";

/** Origen de cada capa copiada, igual que lo lee `pasteOps` (su x/y o, sin ellas, su caja medida), antes de que las quite. */
function sourceOrigins(payload: ClipboardPayload): { x: number; y: number }[] {
  return payload.nodes.map((n) => {
    const b = payload.bounds?.[n.id]?.inner ?? payload.bounds?.[n.id];
    return { x: typeof n.x === "number" ? n.x : (b?.x ?? 0), y: typeof n.y === "number" ? n.y : (b?.y ?? 0) };
  });
}

export function planPasteReplace(doc: JavDocument, docId: string, payload: ClipboardPayload, selection: readonly string[]): ReplaceResult {
  const targets = replaceTargets(doc, selection);
  if ("problem" in targets) return targets;
  const clip = payload.nodes.length;
  if (clip === 0) return { problem: "No hay nada que pegar: copia capas de Jav primero." };
  if (clip > 1 && targets.ids.length > 1) {
    return { problem: `Copiaste ${clip} capas y elegiste ${targets.ids.length}: copia una sola o elige una sola para reemplazar.` };
  }
  // Lo imposible se rechaza antes de clonar nada: por objetivo van `clip` inserciones y un borrado, y las capas
  // copiadas son el mínimo de nodos que se crean (desvincular instancias solo añade).
  if ((clip + 1) * targets.ids.length > MAX_OPS_EDITOR || countNodes(payload.nodes) * targets.ids.length > MAX_CREATED_PER_BATCH) {
    return { problem: TOO_MANY };
  }
  // De abajo arriba dentro de cada padre: sustituir una capa no desplaza el índice de las anteriores.
  const ordered = targets.ids
    .map((id) => ({ id, found: locate(doc, id)! }))
    .sort((a, b) => b.found.index - a.found.index);
  const origins = sourceOrigins(payload);
  // Una sola traslación para todas las copiadas: la esquina superior izquierda del conjunto va a la de la capa
  // reemplazada y conservan entre sí su separación.
  const minX = Math.min(...origins.map((o) => o.x));
  const minY = Math.min(...origins.map((o) => o.y));

  const taken = collectIds(doc);
  const ops: Op[] = [];
  const roots: string[] = [];
  const reserved = new Set<string>();
  let created = 0;
  let variables: ReplacePlan["variables"];
  let themes: ReplacePlan["themes"];
  const warnings: string[] = [];
  try {
    for (const { found } of ordered) {
      const target = found.node;
      const parentId = found.parent?.id ?? null;
      const plan = planPaste(reserve(doc, reserved), docId, payload, parentId, 0, "keep");
      if (plan.conflicts.length) {
        return { problem: "Las variables del portapapeles chocan con las de este documento: usa Pegar para elegir qué hacer." };
      }
      variables ??= plan.variables;
      themes ??= plan.themes;
      for (const w of plan.warnings) if (!warnings.includes(w)) warnings.push(w);
      const inserts = plan.ops.filter((op): op is Extract<Op, { op: "insert" }> => op.op === "insert");
      // Presupuesto con los árboles que de verdad se insertan (las instancias desvinculadas se expanden).
      for (const op of inserts) {
        created += countNodes([op.node as unknown as JavNode]);
        if (created > MAX_CREATED_PER_BATCH) return { problem: TOO_MANY };
      }
      // `absolute` dentro de un auto layout también es libre, pero pasteOps ya quitó x/y/absolute (el padre es un flujo).
      const flow = !!found.parent && (found.parent.layout ?? "none") !== "none";
      const free = isFreeChild(target, found.parent) && !(target.absolute && flow);
      const pinned = !free && target.absolute && flow;
      // Coordenadas efectivas de la capa reemplazada: sin x/y (raíz o frame libre) está en 0.
      const tx = typeof target.x === "number" ? target.x : 0;
      const ty = typeof target.y === "number" ? target.y : 0;
      inserts.forEach((op, j) => {
        const node = op.node as Record<string, unknown>;
        // `planPaste` ya remapeó los vínculos de prototipo entre las copias con los ids que asignó: se respetan;
        // solo se generan si el plan no los trajo (sin vínculos, el servidor los daría).
        if (typeof node.id !== "string" || !node.id) node.id = newId(taken);
        else taken.add(node.id);
        roots.push(node.id as string);
        if (free || pinned) {
          const o = origins[j] ?? { x: minX, y: minY };
          node.x = Math.round(tx + o.x - minX);
          node.y = Math.round(ty + o.y - minY);
          if (pinned) node.absolute = true;
        }
        op.index = found.index + j;
        if (!parentId) op.page = found.page.id;
        ops.push(op);
        walk([node as unknown as JavNode], (n) => { if (typeof n.id === "string") reserved.add(n.id); });
      });
      ops.push({ op: "delete", id: target.id });
    }
  } catch (err) {
    return { problem: err instanceof Error ? err.message : String(err) };
  }
  if (ops.length > MAX_OPS_EDITOR) return { problem: TOO_MANY };
  return { plan: { ops, ids: roots, variables, themes, warnings } };
}

/** Motivo por el que «Pegar para reemplazar» no vale con esta selección, para deshabilitar la entrada del menú. */
export function replaceDisabledReason(doc: JavDocument, selection: readonly string[]): string | undefined {
  const t = replaceTargets(doc, selection);
  return "problem" in t ? t.problem : undefined;
}
