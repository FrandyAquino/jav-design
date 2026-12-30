import type { JavDocument, JavNode } from "../model/types.ts";
import { treeIndex } from "../model/treeIndex.ts";
import type { DocumentDelta, ValueChange } from "./documentDelta.ts";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === "object" && !Array.isArray(v);
const ids = (nodes: readonly JavNode[] | undefined): string[] => (nodes ?? []).map((n) => n.id);
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === "string");

/** Mezcla a tres bandas de una lista de hijos: a `onto` se le quita y se le pone lo que `next` cambió sobre `base`. */
export function mergeChildren(base: readonly string[], next: readonly string[], onto: readonly string[]): string[] {
  const was = new Set(base);
  const keep = new Set(next);
  const out = onto.filter((id) => !was.has(id) || keep.has(id));
  // Reordenar: si `next` cambió el orden de las que siguen en los tres, ocupan sus mismos huecos en el orden nuevo.
  const present = new Set(out);
  const common = new Set(base.filter((id) => keep.has(id) && present.has(id)));
  const order = next.filter((id) => common.has(id));
  if (base.filter((id) => common.has(id)).some((id, i) => id !== order[i])) {
    let k = 0;
    out.forEach((id, i) => { if (common.has(id)) out[i] = order[k++]!; });
  }
  // Cada nueva va detrás del hermano que la precede y ya está; las del principio, delante del primero que las sigue.
  const head: string[] = [];
  const after = new Map<string, string[]>();
  let anchor: string | null = null;
  let first: string | null = null;
  for (const id of next) {
    if (present.has(id)) {
      anchor = id;
      first ??= id;
    } else if (!was.has(id)) {
      if (anchor === null) head.push(id);
      else if (after.has(anchor)) after.get(anchor)!.push(id);
      else after.set(anchor, [id]);
    }
  }
  if (!head.length && !after.size) return out;
  if (first === null) return [...out, ...head];
  return out.flatMap((id) => [...(id === first ? head : []), id, ...(after.get(id) ?? [])]);
}

/**
 * Lleva `delta` (calculado sobre `base`) a otro documento, `onto`, que ya tiene otros cambios: las listas de hijos se
 * mezclan en vez de sustituirse, así dos agentes que añaden hermanas en el mismo contenedor se ven a la vez. Solo para
 * vistas previas: los deltas confirmados son autoritativos y nunca pasan por aquí. Si no encaja,
 * `applyDocumentDelta` lo rechaza.
 */
export function overlayDelta(base: JavDocument, delta: DocumentDelta, onto: JavDocument): DocumentDelta {
  if (base === onto) return delta;
  const from = treeIndex(base);
  const to = treeIndex(onto);
  const nodes = delta.nodes.flatMap(({ id, changes }) => {
    const old = from.node(id);
    const now = to.node(id);
    if (old && !now) return [];
    const merged = changes.flatMap((c): ValueChange[] => {
      if ("remove" in c) return c.path[0] === "children" && now?.children?.length ? [] : [c];
      if (c.path.length === 1 && c.path[0] === "children" && isIds(c.value)) {
        return [{ path: c.path, value: mergeChildren(ids(old?.children), c.value, ids(now?.children)) }];
      }
      if (!c.path.length && now && isRec(c.value) && isIds(c.value.children)) {
        return [{ path: c.path, value: { ...c.value, children: mergeChildren([], c.value.children, ids(now.children)) } }];
      }
      return [c];
    });
    return merged.length ? [{ id, changes: merged }] : [];
  });
  return { root: delta.root.map((c) => mergePages(base, c, onto)), nodes, removed: delta.removed.filter((id) => to.node(id) !== undefined) };
}

/** `pages` viaja entero en el delta: aquí cada página conserva lo que otros le hayan puesto. */
function mergePages(base: JavDocument, change: ValueChange, onto: JavDocument): ValueChange {
  if ("remove" in change || change.path.length !== 1 || change.path[0] !== "pages" || !Array.isArray(change.value)) return change;
  const next = new Map(change.value.filter(isRec).map((p) => [p.id as string, p]));
  const was = new Map(base.pages.map((p) => [p.id, p]));
  const pages: Rec[] = [];
  for (const page of onto.pages) {
    const mine = next.get(page.id);
    const old = was.get(page.id);
    if (old && !mine) continue;
    const children = mine && isIds(mine.children) ? mergeChildren(ids(old?.children), mine.children, ids(page.children)) : ids(page.children);
    pages.push({ ...page, ...(mine && mine.background !== old?.background ? { background: mine.background } : {}), ...(mine && mine.name !== old?.name ? { name: mine.name } : {}), children });
  }
  for (const [id, page] of next) if (!was.has(id) && !pages.some((p) => p.id === id)) pages.push(page);
  return { path: change.path, value: pages };
}
