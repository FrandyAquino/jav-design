import { applyVariablesPatch, type VariablesPatch } from "../model/themes.ts";
import { RESERVED_KEYS } from "../model/safe.ts";
import { readBrandStyle } from "../library/brandStyle.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { checkSlots } from "../model/slots.ts";
import { checkVariantSets } from "../model/componentVariants.ts";
import { checkComponentProps } from "../model/componentProps.ts";
import { validateDocument } from "../model/schema.ts";
import type { JavDocument, JavNode, JavPage } from "../model/types.ts";

type RecordValue = Record<string, unknown>;
const object = (v: unknown): v is RecordValue => !!v && typeof v === "object" && !Array.isArray(v);
export function branchEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => branchEqual(v, b[i]));
  if (!object(a) || !object(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => branchEqual(Object.hasOwn(a, k) ? a[k] : undefined, Object.hasOwn(b, k) ? b[k] : undefined));
}
function index(doc: JavDocument): RecordValue {
  const nodes: RecordValue = Object.create(null) as RecordValue;
  const pages: RecordValue = Object.create(null) as RecordValue;
  const visit = (n: JavNode) => {
    if (Object.hasOwn(nodes, n.id)) throw new Error("id duplicado");
    const { children, ...props } = n;
    nodes[n.id] = { ...props, ...(children ? { children: children.map((c) => c.id) } : {}) };
    children?.forEach(visit);
  };
  doc.pages.forEach((p) => { pages[p.id] = { ...p, children: p.children.map((n) => n.id) }; p.children.forEach(visit); });
  const { name: _name, meta: _meta, library: _library, pages: _pages, ...rest } = doc;
  return { ...rest, pageOrder: doc.pages.map((p) => p.id), pages, nodes };
}
function build(data: RecordValue, source: JavDocument): JavDocument {
  const nodes = data.nodes as RecordValue;
  const visited = new Set<string>();
  const children = (ids: unknown): JavNode[] => {
    if (!Array.isArray(ids)) throw new Error("orden inválido");
    return ids.map((id: unknown) => {
      if (typeof id !== "string" || visited.has(id) || !Object.hasOwn(nodes, id)) throw new Error("árbol inválido");
      visited.add(id);
      const { children: childIds, ...props } = nodes[id] as RecordValue;
      return { ...props, ...(childIds === undefined ? {} : { children: children(childIds) }) } as unknown as JavNode;
    });
  };
  const { nodes: _nodes, pages: records, pageOrder, ...rest } = data;
  if (!Array.isArray(pageOrder) || !object(records)) throw new Error("páginas inválidas");
  const pages = pageOrder.map((id: string): JavPage => {
    if (!Object.hasOwn(records, id)) throw new Error("página ausente");
    const p = records[id] as RecordValue;
    return { ...p, children: children(p.children) } as unknown as JavPage;
  });
  if (visited.size !== Object.keys(nodes).length || pageOrder.length !== Object.keys(records).length) throw new Error("capas huérfanas");
  return { ...rest, name: source.name, meta: source.meta, ...(source.library ? { library: source.library } : {}), pages } as unknown as JavDocument;
}
/** Lists are atomic; properties and stable node IDs merge independently. No silent conflict resolution. */
export function mergeBranch(base: JavDocument, source: JavDocument, branch: JavDocument): { document: JavDocument | null; changes: string[]; conflicts: string[] } {
  const conflicts: string[] = [];
  const changes: string[] = [];
  const merge = (b: unknown, s: unknown, t: unknown, path: string): unknown => {
    if (branchEqual(b, t)) return s;
    if (branchEqual(s, t)) return s;
    if (branchEqual(b, s) && !(object(b) && object(s) && object(t))) { changes.push(path); return t; }
    if (object(b) && object(s) && object(t)) {
      const out: RecordValue = {};
      for (const k of new Set([...Object.keys(b), ...Object.keys(s), ...Object.keys(t)])) {
        if (RESERVED_KEYS.has(k)) throw new Error("clave inválida");
        const v = merge(Object.hasOwn(b, k) ? b[k] : undefined, Object.hasOwn(s, k) ? s[k] : undefined, Object.hasOwn(t, k) ? t[k] : undefined, path ? `${path}.${k}` : k);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    conflicts.push(path);
    return s;
  };
  try {
    const hasGuide = [base, source, branch].some((d) => Object.keys(d.variables).some((k) => k.startsWith("brand.guide.")));
    if (hasGuide) {
      const brandState = (d: JavDocument) => ({ variables: Object.fromEntries(Object.entries(d.variables).filter(([k]) => k.startsWith("brand.guide.") || k.startsWith("style."))), mode: d.themes?.find((axis) => axis.id === "modo") });
      const bBrand = brandState(base), sBrand = brandState(source), tBrand = brandState(branch);
      if (!branchEqual(bBrand, sBrand) && !branchEqual(bBrand, tBrand) && !branchEqual(sBrand, tBrand)) return { document: null, changes, conflicts: ["guía de marca, tokens de estilo y eje Modo"] };
    }
    const b = index(base), s = index(source), t = index(branch);
    const merged = merge(b, s, t, "") as RecordValue;
    if (conflicts.length) return { document: null, changes, conflicts };
    const doc = cloneDocumentData(build(merged, source));
    validateDocument(doc);
    const variables: NonNullable<VariablesPatch['variables']> = { ...doc.variables };
    for (const name of Object.keys(source.variables)) if (!Object.hasOwn(doc.variables, name)) variables[name] = null;
    const themes: NonNullable<VariablesPatch['themes']> = Object.fromEntries((doc.themes ?? []).map(axis => [axis.id, { name: axis.name, modes: axis.modes }]));
    for (const axis of source.themes ?? []) if (!doc.themes?.some(next => next.id === axis.id)) themes[axis.id] = null;
    try {
      const validated = applyVariablesPatch({ ...doc, variables: source.variables, themes: source.themes }, { variables, themes });
      if (validated.changedNodes.length || !branchEqual(validated.doc.variables, doc.variables)) throw new Error('la combinación exige reparar variables o temas');
    } catch (error) {
      return { document: null, changes, conflicts: [`variables y temas: ${error instanceof Error ? error.message.slice(0, 300) : 'combinación inválida'}`] };
    }
    if (hasGuide) readBrandStyle(doc);
    const marked = new Map(Object.keys(merged.nodes as RecordValue).map((id) => [id, 0]));
    const beforeChecks = cloneDocumentData(doc);
    for (const check of [checkSlots, checkVariantSets, checkComponentProps]) {
      if (check(doc, marked).errors.length) throw new Error("componentes incompatibles");
    }
    if (!branchEqual(beforeChecks, doc)) throw new Error("la combinación exige reparar componentes");
    // A merge must not introduce a dangling component reference, even if repair allows legacy ones.
    const nodeMap = merged.nodes as RecordValue;
    for (const [id, raw] of Object.entries(nodeMap)) {
      const n = raw as RecordValue;
      if (n.type !== "instance" || typeof n.ref !== "string") continue;
      const target = nodeMap[n.ref] as RecordValue | undefined;
      if (target?.reusable === true) continue;
      const old = (s.nodes as RecordValue)[id] as RecordValue | undefined;
      if (old?.ref !== n.ref || Object.hasOwn(s.nodes as object, n.ref)) conflicts.push(`nodes.${id}.ref`);
    }
    return { document: conflicts.length ? null : doc, changes, conflicts };
  } catch {
    return { document: null, changes, conflicts: [...conflicts, "estructura: la combinación no es un documento válido"] };
  }
}

/** Bounded review labels: never return embedded fonts/images or whole document values. */
export function branchChangeDetails(source: JavDocument, result: JavDocument, paths: string[]) {
  const before = index(source), after = index(result);
  const at = (root: unknown, path: string): unknown => {
    if (!object(root)) return undefined;
    if (Object.hasOwn(root, path)) return root[path];
    for (let i = path.length - 1; i >= 0; i--) {
      if (path[i] !== ".") continue;
      const key = path.slice(0, i);
      if (Object.hasOwn(root, key)) return at(root[key], path.slice(i + 1));
    }
    return undefined;
  };
  const label = (value: unknown): string => {
    if (value === undefined) return "Ausente";
    if (typeof value === "string") return value.startsWith("data:") || value.length > 1000 ? "Recurso o contenido extenso" : value.slice(0, 160);
    if (Array.isArray(value)) return `${value.length} elementos`;
    if (object(value)) return typeof value.name === "string" ? value.name.slice(0, 160) : `Propiedades: ${Object.keys(value).slice(0, 8).join(", ")}`;
    return String(value);
  };
  return paths.flatMap((path) => {
    const previous = at(before, path), next = at(after, path);
    const details: { path: string; before: string; after: string }[] = [];
    if (path.endsWith('.table.rows') && Array.isArray(previous) && Array.isArray(next)) {
      for (let row = 0; row < Math.max(previous.length, next.length); row++) {
        const a = previous[row] as string[] | undefined, b = next[row] as string[] | undefined;
        for (let col = 0; col < Math.max(a?.length ?? 0, b?.length ?? 0); col++) if (a?.[col] !== b?.[col])
          details.push({ path: `${path}[${row + 1}][${col + 1}]`, before: a?.[col] ?? 'Ausente', after: b?.[col] ?? 'Ausente' });
      }
      return details;
    }
    if (path.endsWith('.table.columns') && Array.isArray(previous) && Array.isArray(next)) {
      for (let col = 0; col < Math.max(previous.length, next.length); col++) if (previous[col] !== next[col])
        details.push({ path: `${path}[${col + 1}]`, before: label(previous[col]), after: label(next[col]) });
      return details;
    }
    if (path.endsWith('.chart.source') && typeof previous === 'string' && typeof next === 'string') {
      // Cada fragmento es una entrada revisable: un cambio al final no queda oculto por un resumen de tamaño.
      for (let offset = 0; offset < Math.max(previous.length, next.length); offset += 1000) {
        const a = previous.slice(offset, offset + 1000), b = next.slice(offset, offset + 1000);
        if (a !== b) details.push({ path: `${path} [${offset + 1}–${offset + 1000}]`, before: a, after: b });
      }
      return details;
    }
    return [{ path, before: path.startsWith('fonts.') ? 'Fuente incorporada' : label(previous), after: path.startsWith('fonts.') ? 'Fuente incorporada' : label(next) }];
  });
}
