import { pageById } from "../model/pages.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode, JavPage, NodeProps, NodeType } from "../model/types.ts";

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
  op: "insert" | "update" | "replace" | "delete" | "move" | "duplicate" | "repeat" | "addPage" | "renamePage" | "updatePage" | "movePage" | "duplicatePage" | "deletePage" | "boolean" | "setInstance";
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
  /** update: props cambiadas; duplicate/repeat: claves de overrides; setInstance: `eje=valor` e ids de propiedades. */
  keys?: string[];
  /** update sobre "instancia/hijo": la parte "hijo". */
  child?: string;
  /** delete: nodos borrados (incluido él); deletePage: nodos que tenía la página. */
  removed?: number;
  /** boolean: operación (union, subtract, intersect, exclude). */
  operation?: "union" | "subtract" | "intersect" | "exclude";
  /** boolean: operandos (borrados), de abajo arriba en el orden que se pidieron. */
  targets?: NodeLabel[];
  /** insert/replace/duplicate/repeat/duplicatePage: nodos creados al aplicar la op (ops posteriores pueden añadir más). */
  nodes?: number;
}

export const MAX_CREATED_LINES = 150;
const MAX_LABEL = 40;

const TYPE_NAMES: Record<NodeType, string> = {
  frame: "frame",
  group: "grupo",
  rect: "rectángulo",
  ellipse: "elipse",
  text: "texto",
  image: "imagen",
  icon: "icono",
  instance: "instancia",
  path: "trazado",
  polygon: "polígono",
  star: "estrella",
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

/** Props de nodo en lenguaje de persona, con artículo (`text` → «el texto»). Claves desconocidas, tal cual. */
const PROP_NAMES: Partial<Record<keyof NodeProps, string>> = {
  name: "el nombre",
  x: "la posición X",
  y: "la posición Y",
  width: "el ancho",
  height: "el alto",
  visible: "la visibilidad",
  opacity: "la opacidad",
  fill: "el relleno",
  stroke: "el borde",
  radius: "el radio",
  shadow: "la sombra",
  clip: "el recorte",
  overflow: "el scroll",
  layout: "el auto layout",
  gap: "el espacio entre hijos",
  padding: "el padding",
  align: "la alineación",
  justify: "la distribución",
  wrap: "el ajuste de línea",
  text: "el texto",
  fontSize: "el tamaño de letra",
  fontWeight: "el peso de letra",
  fontFamily: "la fuente",
  color: "el color",
  lineHeight: "el interlineado",
  letterSpacing: "el espaciado entre letras",
  textAlign: "la alineación del texto",
  src: "la imagen",
  fit: "el ajuste de imagen",
  icon: "el icono",
  reusable: "el estado de componente",
  ref: "el componente",
  overrides: "los cambios de la instancia",
  paths: "los puntos",
  fillRule: "la regla de relleno",
  viewBox: "el viewBox",
  pointCount: "el número de lados",
  innerRadius: "el radio interior",
  strokeCap: "la terminación del borde",
  strokeJoin: "las uniones del borde",
  startArrow: "el extremo inicial",
  endArrow: "el extremo final",
};

/** Nombre de cada booleana en el resumen («Unión de 3 capas → «Unión»»). Sin importar boolean.ts (polygon-clipping). */
const BOOLEAN_LABELS: Record<NonNullable<OpEntry["operation"]>, string> = {
  union: "Unión",
  subtract: "Resta",
  intersect: "Intersección",
  exclude: "Exclusión",
};

/**
 * «el texto», «el texto y el color», «a, b y c». `props`: las claves son props de nodo (update) y se
 * traducen; si no (overrides de duplicate/repeat), son ids o nombres de hijos y van tal cual.
 */
function list(keys: string[] | undefined, props = false): string {
  const words = (keys ?? [])
    .map((k) => (props && Object.hasOwn(PROP_NAMES, k) ? PROP_NAMES[k as keyof NodeProps]! : clip(k)))
    .filter(Boolean);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} y ${words[words.length - 1]}` : (words[0] ?? "");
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
        const keys = list(e.keys, true) || "nada";
        if (e.child) {
          // El hijo va por su nombre o texto, sin tipo («de «Plan Pro»», no «de texto «Plan Pro»»), y la
          // instancia una sola vez: `target` ya incluye el tipo, solo falta el artículo.
          const childNode = locate(doc, e.child)?.node;
          const childLabel = childNode ? labelOf(childNode, doc) : null;
          const cap = childLabel && caption(childLabel);
          const child = !childLabel
            ? `«${clip(e.child)}»`
            : cap
              ? `«${cap}»${ids ? ` (${childLabel.id})` : ""}`
              : fmt(childLabel);
          const inst = e.target ? `la ${fmt(e.target)}` : "una instancia";
          return `cambió ${keys} de ${child} en ${inst}`;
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
        // «a el canvas» → «al canvas».
        return `movió ${target(e)} ${p.startsWith("el ") ? `al ${p.slice(3)}` : `a ${p}`}`;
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
      case "updatePage": {
        if (!e.page) return `op[${e.index}]`;
        const what = e.keys?.includes("guides") ? (e.keys.includes("background") ? "el fondo y las guías" : "las guías") : "el fondo";
        return `cambió ${what} de la página «${e.page.name}»`;
      }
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
      case "boolean": {
        const what = e.operation ? BOOLEAN_LABELS[e.operation] : "Combinación";
        const k = e.targets?.length ?? 0;
        const node = roots[0] ? locate(doc, roots[0])?.node : undefined;
        const name = node ? caption(labelOf(node, doc)) : null;
        const result = name ? `«${name}»${ids ? ` (${node!.id})` : ""}` : roots[0] ? label(roots[0]) : "un trazado";
        return `${what} de ${plural(k, "capa", "capas")} → ${result}`;
      }
      case "setInstance": {
        // Spec 031 · D4: ««Botón» → size=lg, label».
        const cap = e.target ? caption(e.target) : null;
        const who = !e.target ? "una instancia" : cap ? `«${cap}»${ids ? ` (${e.target.id})` : ""}` : fmt(e.target);
        const keys = (e.keys ?? []).map(clip).join(", ");
        return keys ? `${who} → ${keys}` : who;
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
