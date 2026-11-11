import type { JavNode } from "../model/types.ts";

type Entry = { node: JavNode; path: string; parent: string | null };
function entries(root: JavNode): Entry[] {
  const out: Entry[] = [];
  const visit = (node: JavNode, path: string, parent: string | null) => {
    // Sin nombre no hay identidad por ruta. JSON evita colisiones con separadores en nombres hostiles.
    out.push({ node, path, parent });
    for (const c of node.children ?? []) visit(c, c.name?.trim() && path ? `${path}/${JSON.stringify(c.name.trim())}` : "", node.id);
  };
  visit(root, "$root", null);
  return out;
}
const compatible = (a: JavNode, b: JavNode) => a.type === b.type && (a.layout ?? "none") === (b.layout ?? "none");

/** Orden estable; ninguna coincidencia ambigua se resuelve por orden de capas. */
export function matchSlideLayers(from: JavNode, to: JavNode): Map<string, string> {
  const a = entries(from), b = entries(to);
  const pairs = new Map<string, string>();
  const used = new Set<string>();
  if (compatible(from, to)) { pairs.set(from.id, to.id); used.add(to.id); }
  for (const key of [(e: Entry) => e.node.id, (e: Entry) => e.path, (e: Entry) => e.node.name?.trim() ?? ""]) {
    const counts = (list: Entry[]) => {
      const m = new Map<string, { first: Entry; count: number }>();
      for (const e of list.slice(1)) {
        const k = key(e);
        if (!k) continue;
        const existing = m.get(k);
        if (existing) existing.count++;
        else m.set(k, { first: e, count: 1 });
      }
      return m;
    };
    const aa = counts(a), bb = counts(b);
    for (const [k, list] of aa) {
      const x = list.first, other = bb.get(k);
      if (list.count !== 1 || other?.count !== 1 || pairs.has(x.node.id) || used.has(other.first.node.id)) continue;
      const y = other.first;
      if (!compatible(x.node, y.node)) continue;
      pairs.set(x.node.id, y.node.id); used.add(y.node.id);
    }
  }
  // Un auto layout con estructura distinta necesita medir layout real: se funde sin fingir coordenadas.
  const targets = new Map(b.map((e) => [e.node.id, e.node]));
  for (const { node } of a) {
    const other = targets.get(pairs.get(node.id) ?? "");
    if (other && node.layout && node.layout !== "none") {
      const expected = (node.children ?? []).map((c) => pairs.get(c.id));
      const actual = (other.children ?? []).map((c) => c.id);
      if (expected.length !== actual.length || expected.some((id, i) => id !== actual[i])) pairs.delete(node.id);
    }
  }
  // Las coordenadas locales solo son interpolables bajo padres correspondientes y compatibles.
  const aa = new Map(a.map((e) => [e.node.id, e]));
  const bb = new Map(b.map((e) => [e.node.id, e]));
  for (const e of a.slice(1)) {
    const target = pairs.get(e.node.id);
    const parent = e.parent ? aa.get(e.parent) : undefined;
    if (target && (!parent || pairs.get(parent.node.id) !== bb.get(target)?.parent)) pairs.delete(e.node.id);
  }
  return pairs;
}

const numeric = ["x", "y", "width", "height", "rotation", "opacity", "radius", "fontSize", "gap", "padding"] as const;
const defaults: Partial<Record<(typeof numeric)[number], number>> = { x: 0, y: 0, rotation: 0, opacity: 1, radius: 0 };
function color(a: unknown, b: unknown, t: number): string | null {
  const parse = (v: unknown) => {
    if (typeof v !== "string" || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v)) return null;
    const s = v.length === 4 ? v.slice(1).split("").map((x) => x + x).join("") : v.slice(1);
    return [0, 2, 4].map((i) => Number.parseInt(s.slice(i, i + 2), 16));
  };
  const x = parse(a), y = parse(b);
  return x && y ? `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}` : null;
}

/** Copia destino: propiedades compatibles del origen en t=0 y destino en t=1, sin mutar entradas. */
export function interpolateSlide(destination: JavNode, source: JavNode, pairs: ReadonlyMap<string, string>, progress: number): JavNode {
  const t = Math.min(1, Math.max(0, progress));
  if (t === 1) return destination;
  const byId = new Map(entries(source).map((e) => [e.node.id, e.node]));
  const visit = (node: JavNode): JavNode => {
    const from = byId.get(pairs.get(node.id) ?? "");
    // Un cambio de layout se funde como un subárbol completo, sin interpolar coordenadas locales incompatibles.
    if (!from || !compatible(node, from)) return node;
    const out = { ...node };
    for (const k of numeric) {
      const a = from[k] ?? defaults[k], b = node[k] ?? defaults[k];
      if (typeof a === "number" && typeof b === "number") Object.assign(out, { [k]: a + (b - a) * t });
    }
    if (from.stroke && node.stroke && !Array.isArray(from.stroke) && !Array.isArray(node.stroke)) {
      const a = from.stroke, b = node.stroke;
      const c = color(a.color, b.color, t);
      out.stroke = { ...b, ...(c ? { color: c } : {}), ...(typeof a.width === "number" && typeof b.width === "number" ? { width: a.width + (b.width - a.width) * t } : {}) };
    }
    for (const k of ["fill", "color"] as const) {
      const c = color(from[k], node[k], t);
      if (c) Object.assign(out, { [k]: c });
    }
    if (node.children) out.children = node.children.map(visit);
    return out;
  };
  return visit(destination);
}
