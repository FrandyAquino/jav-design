import { pageById } from "./pages.ts";
import { locate } from "./tree.ts";
import type { JavDocument, JavNode, JavPage, NodeType } from "./types.ts";

/** Lo mínimo para nombrar un nodo en la respuesta de un lote (se toma antes de borrarlo o reemplazarlo). */
export interface NodeLabel {
  id: string;
  type: NodeType;
  name?: string;
  text?: string;
}

/** Página tal como estaba al aplicar la op (el nombre puede cambiar después en el mismo lote). */
export interface PageLabel {
  id: string;
  name: string;
}

/** Qué hizo cada op del lote; lo rellena `applyOps` y lo formatea `describeBatch`. */
export interface OpEntry {
  index: number;
  op: "insert" | "update" | "replace" | "delete" | "move" | "duplicate" | "repeat" | "addPage" | "renamePage" | "movePage" | "duplicatePage" | "deletePage";
  /**
   * Ops de nodo: página donde ocurrió (la de destino en insert/move/duplicate/repeat), para el feed y `{p}`.
   * Ops de página: la página afectada (renamePage: con el nombre anterior).
   */
  page?: PageLabel;
  /** renamePage: nombre nuevo. */
  name?: string;
  /** duplicatePage: la página nueva. */
  copy?: PageLabel;
  /** movePage: posición final (base 0). */
  position?: number;
  /** update/delete/move/duplicate/repeat: nodo origen; replace: el anterior. */
  target?: NodeLabel;
  /** Destino; null = canvas; undefined = no aplica. */
  parent?: NodeLabel | null;
  /** Ids raíz creados, en orden. */
  created?: string[];
  /** update: props cambiadas; duplicate/repeat: claves de overrides. */
  keys?: string[];
  /** update sobre "instancia/hijo": la parte "hijo". */
  child?: string;
  /** delete: nodos borrados (incluido él); deletePage: nodos que tenía la página. */
  removed?: number;
  /** insert/replace/duplicate/repeat/duplicatePage: nodos creados al aplicar la op (ops posteriores pueden añadir más). */
  nodes?: number;
}

export const MAX_CREATED_LINES = 150;
const MAX_LABEL = 40;

const TYPE_NAMES: Record<NodeType, string> = {
  frame: "frame",
  rect: "rectángulo",
  ellipse: "elipse",
  text: "texto",
  image: "imagen",
  icon: "icono",
  instance: "instancia",
};

/**
 * Etiqueta de un nodo. Con `doc`, una instancia sin nombre toma el del componente
 * (último segmento: «Jav/Encabezado de sección» → «Encabezado de sección»).
 */
export function labelOf(node: JavNode, doc?: JavDocument): NodeLabel {
  const label: NodeLabel = { id: node.id, type: node.type };
  let name = node.name;
  if (!name && node.type === "icon" && node.icon) name = node.icon;
  if (!name && node.type === "instance" && node.ref && doc) {
    const compName = locate(doc, node.ref)?.node.name;
    if (compName) name = compName.split("/").pop()?.trim() || compName;
  }
  if (name) label.name = name;
  if (typeof node.text === "string" && node.text) label.text = node.text;
  return label;
}

/** Texto seguro y corto: sin saltos ni caracteres de control, máximo 40 caracteres con «…». */
export function clip(value: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > MAX_LABEL ? `${chars.slice(0, MAX_LABEL).join("").trimEnd()}…` : flat;
}

function caption(label: NodeLabel): string | null {
  const raw = label.name || label.text;
  if (!raw) return null;
  const clipped = clip(raw);
  return clipped || null;
}

/** `{tipo} «{name | texto}» ({id})` o `{tipo} ({id})`. */
export function formatLabel(label: NodeLabel, withId = true): string {
  const type = TYPE_NAMES[label.type] ?? label.type;
  const cap = caption(label);
  const id = withId ? ` (${label.id})` : "";
  return cap ? `${type} «${cap}»${id}` : withId ? `${type}${id}` : type;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function countNodes(node: JavNode): number {
  let n = 1;
  for (const c of node.children ?? []) n += countNodes(c);
  return n;
}

function list(keys: string[] | undefined): string {
  return (keys ?? []).map(clip).filter(Boolean).join(", ");
}

/** Describe un lote ya aplicado: una frase por op y el árbol de nodos creados (sobre el documento final). */
export function describeBatch(
  doc: JavDocument,
  entries: OpEntry[],
  bindings: Record<string, string>,
  /** ids: false para textos que lee una persona (feed de actividad) en vez de un agente. */
  { ids = true }: { ids?: boolean } = {},
): { summary: string[]; created: string } {
  const fmt = (l: NodeLabel) => formatLabel(l, ids);
  const label = (id: string): string => {
    const node = locate(doc, id)?.node;
    return node ? fmt(labelOf(node, doc)) : ids ? `nodo (${id})` : "un nodo";
  };
  const target = (e: OpEntry): string => (e.target ? fmt(e.target) : "un nodo");
  /** Nombre actual de la página (o el que tenía si ya no existe). */
  const pageName = (p: PageLabel): string => pageById(doc, p.id)?.name ?? p.name;
  /** Raíz: «el canvas» con una sola página; con varias, «la página «X»». */
  const canvas = (page: PageLabel | JavPage | undefined): string =>
    doc.pages.length > 1 && page ? `la página «${pageName(page)}»` : "el canvas";
  const where = (p: NodeLabel | null | undefined, rootId?: string, page?: PageLabel): string | null => {
    if (p === null) return canvas(page);
    if (p) return fmt(p);
    if (!rootId) return null;
    const found = locate(doc, rootId);
    if (!found) return null;
    return found.parent ? fmt(labelOf(found.parent, doc)) : canvas(found.page);
  };
  const total = (ids: string[] | undefined, nodes?: number): number =>
    nodes ?? (ids ?? []).reduce((sum, id) => {
      const node = locate(doc, id)?.node;
      return sum + (node ? countNodes(node) : 1);
    }, 0);

  const summary = entries.map((e): string => {
    const roots = e.created ?? [];
    switch (e.op) {
      case "insert": {
        const n = roots[0] ? label(roots[0]) : "un nodo";
        const k = total(roots, e.nodes);
        const p = where(e.parent, roots[0], e.page);
        const dest = p ? ` en ${p}` : "";
        return k > 1 ? `insertó ${n} con ${k} nodos${dest}` : `insertó ${n}${dest}`;
      }
      case "update": {
        const keys = list(e.keys) || "nada";
        if (e.child) {
          const childNode = locate(doc, e.child)?.node;
          const child = childNode ? fmt(labelOf(childNode, doc)) : `«${clip(e.child)}»`;
          return `cambió ${keys} de ${child} en la instancia ${target(e)}`;
        }
        return `cambió ${keys} de ${target(e)}`;
      }
      case "replace": {
        const n = roots[0] ? label(roots[0]) : "un nodo";
        return `reemplazó ${target(e)} por ${n} (${plural(total(roots, e.nodes), "nodo", "nodos")})`;
      }
      case "delete": {
        const rest = (e.removed ?? 1) - 1;
        if (rest <= 0) return `borró ${target(e)}`;
        return rest === 1 ? `borró ${target(e)} y su descendiente` : `borró ${target(e)} y sus ${rest} descendientes`;
      }
      case "move": {
        const p = where(e.parent, e.target?.id, e.page) ?? canvas(e.page);
        return `movió ${target(e)} a ${p}`;
      }
      case "duplicate": {
        const copy = roots[0] ? label(roots[0]) : "una copia";
        const keys = list(e.keys);
        return keys ? `duplicó ${target(e)} → ${copy} cambiando ${keys}` : `duplicó ${target(e)} → ${copy}`;
      }
      case "repeat": {
        const k = roots.length;
        return `repitió ${target(e)} ${k === 1 ? "1 vez" : `${k} veces`} (${plural(total(roots, e.nodes), "nodo", "nodos")})`;
      }
      case "addPage": {
        if (!e.page) return `op[${e.index}]`;
        return ids ? `creó la página «${e.page.name}» (${e.page.id})` : `creó la página «${e.page.name}»`;
      }
      case "renamePage":
        return e.page ? `renombró la página «${e.page.name}» a «${e.name ?? pageName(e.page)}»` : `op[${e.index}]`;
      case "movePage":
        return e.page ? `movió la página «${e.page.name}» a la posición ${(e.position ?? 0) + 1}` : `op[${e.index}]`;
      case "duplicatePage": {
        if (!e.page || !e.copy) return `op[${e.index}]`;
        return `duplicó la página «${e.page.name}» → «${e.copy.name}» (${plural(e.nodes ?? 0, "nodo", "nodos")})`;
      }
      case "deletePage": {
        if (!e.page) return `op[${e.index}]`;
        const k = e.removed ?? 0;
        if (k <= 0) return `borró la página «${e.page.name}»`;
        return k === 1 ? `borró la página «${e.page.name}» y su nodo` : `borró la página «${e.page.name}» y sus ${k} nodos`;
      }
      default:
        return `op[${e.index}]`;
    }
  });

  // Alias inversos: id → ["@a", "@a.Cita"], en el orden de `bindings`.
  const aliases = new Map<string, string[]>();
  for (const [alias, id] of Object.entries(bindings)) {
    const tags = aliases.get(id) ?? [];
    tags.push(`@${clip(alias)}`);
    aliases.set(id, tags);
  }

  const lines: string[] = [];
  let extra = 0;
  const seen = new Set<string>();
  const emit = (node: JavNode, depth: number) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    if (lines.length < MAX_CREATED_LINES) {
      const l = labelOf(node, doc);
      const cap = caption(l);
      const tags = aliases.get(node.id);
      lines.push(
        `${"  ".repeat(depth)}${node.id} · ${TYPE_NAMES[node.type] ?? node.type}${cap ? ` «${cap}»` : ""}${tags ? ` ${tags.join(" ")}` : ""}`,
      );
    } else {
      extra++;
    }
    for (const c of node.children ?? []) emit(c, depth + 1);
  };
  for (const e of entries) {
    for (const id of e.created ?? []) {
      const node = locate(doc, id)?.node;
      if (node) emit(node, 0);
    }
  }
  if (extra > 0) lines.push(`… y ${extra} nodos más; léelos con jav_get_nodes`);

  return { summary, created: lines.join("\n") };
}
