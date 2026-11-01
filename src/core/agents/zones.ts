import { clip } from "../operations/batchReport.ts";
import type { Op } from "../operations/ops.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { normalizeGroups } from "../model/group.ts";
import type { VariablesPatch } from "../model/themes.ts";
import type { JavDocument, JavNode, JavPage } from "../model/types.ts";

/**
 * Zonas de agentes en paralelo (spec 021 · D4): un agente de grupo solo puede cambiar lo que hay dentro
 * de su contenedor reservado. Todo es puro: el RPC calcula el lote con `applyOps` y, antes de hacer
 * commit, pregunta aquí si algo se salió. Si hay cualquier violación, el lote entero se rechaza.
 *
 * La comprobación no se fía de `BatchResult.changed`: compara el documento de antes con el de después,
 * así que ninguna op (ni una futura) puede colarse por no marcar lo que tocó.
 */

/** Contenedor reservado de un agente: id del frame y su nombre visible («Nova · Cabecera»). */
export interface Zone {
  zoneId: string;
  name: string;
}

/** Algo de fuera del contenedor que el lote cambió: un nodo o una página (lista de raíces, nombre, fondo). */
export interface ZoneViolator {
  id: string;
  /** Nombre o texto del nodo/página, recortado; vacío si no tiene. */
  name: string;
}

export const PAGE_OPS = ["addPage", "deletePage", "duplicatePage", "movePage", "renamePage", "updatePage"] as const;
export type PageOpName = (typeof PAGE_OPS)[number];

/** Máximo de nombres en el mensaje de `zoneMessage` (el resto, «y N más»). */
export const MAX_VIOLATORS_SHOWN = 5;

interface Place {
  node: JavNode;
  /** Padre (nodo) o null si es raíz de su página. */
  parent: string | null;
  page: string;
  /** Dentro del contenedor (descendiente estricto). El propio contenedor no cuenta como dentro. */
  inside: boolean;
}

interface Index {
  nodes: Map<string, Place>;
  pages: Map<string, JavPage>;
  pageOrder: string[];
}

function indexDoc(doc: JavDocument, zoneId: string): Index {
  const nodes = new Map<string, Place>();
  const pages = new Map<string, JavPage>();
  const visit = (list: JavNode[], parent: string | null, page: string, inside: boolean) => {
    for (const node of list) {
      // Ids repetidos (documento corrupto): la primera aparición manda, como en `locate`.
      if (!nodes.has(node.id)) nodes.set(node.id, { node, parent, page, inside });
      if (node.children) visit(node.children, node.id, page, inside || node.id === zoneId);
    }
  };
  for (const page of doc.pages) {
    pages.set(page.id, page);
    visit(page.children, null, page.id, false);
  }
  return { nodes, pages, pageOrder: doc.pages.map((p) => p.id) };
}

/** Igualdad de datos JSON sin depender del orden de las claves (applyProps borra y añade claves). */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameData(v, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra);
  const kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(rb, k) && sameData(ra[k], rb[k]));
}

/** Props propias del nodo o la página, sin los hijos (los hijos se comparan como lista de ids). */
function ownProps(value: JavNode | JavPage): Record<string, unknown> {
  const { children: _children, ...rest } = value as JavNode;
  return rest;
}

function ids(list: JavNode[] | undefined): string[] {
  return (list ?? []).map((n) => n.id);
}

function nodeName(node: JavNode): string {
  const raw = node.name || (typeof node.text === "string" ? node.text : "") || (node.type === "icon" ? node.icon ?? "" : "");
  return clip(raw);
}

/**
 * Qué cambió el lote fuera del contenedor `zoneId`. `[]` = el lote es válido.
 *
 * - `before`: documento sobre el que se aplicó el lote; `after`: `BatchResult.doc`.
 * - `changed`: `BatchResult.changed`. Solo ordena el resultado (lo que el lote tocó a propósito va primero);
 *   la comprobación compara los documentos y no depende de él. Admite ids `instancia/hijo`.
 * - Solo mira las páginas y sus nodos. Variables y temas: `variablePatchViolations`.
 *
 * Reglas:
 * - El contenedor tiene que existir antes y después, en el mismo padre, página y posición. Sus propias props
 *   (tamaño, layout, relleno, nombre…) sí puede cambiarlas.
 * - Un nodo vale si está dentro del contenedor en el documento de antes (si existía) y en el de después (si
 *   existe). Crear o borrar dentro vale; mover de fuera hacia dentro o de dentro hacia fuera, no.
 * - Cualquier nodo de fuera tiene que quedar igual: props (también `overrides` de instancias y componentes
 *   maestros) y lista de hijos en el mismo orden. Crear o borrar fuera es violación.
 * - Las páginas tienen que quedar iguales: mismas páginas en el mismo orden, mismo nombre y fondo, mismas raíces.
 * - Copiar (`duplicate`/`repeat`) algo de fuera hacia dentro vale: lo de fuera no cambia.
 *
 * `normalizeGroups` se aplica también al documento de antes, para que un grupo de fuera que ya venía sin
 * normalizar no cuente como cambio del agente.
 */
export function zoneViolations(before: JavDocument, after: JavDocument, changed: Iterable<string>, zoneId: string): ZoneViolator[] {
  const baseline = cloneDocumentData(before);
  normalizeGroups(baseline, new Set(), []);
  const a = indexDoc(baseline, zoneId);
  const b = indexDoc(after, zoneId);
  const out = new Map<string, ZoneViolator>();
  const flag = (id: string, name: string) => {
    if (!out.has(id)) out.set(id, { id, name });
  };

  const zoneBefore = a.nodes.get(zoneId);
  const zoneAfter = b.nodes.get(zoneId);
  if (!zoneBefore || !zoneAfter) {
    // Sin contenedor no hay nada que proteger por dentro: falla cerrado.
    const node = zoneBefore?.node ?? zoneAfter?.node;
    flag(zoneId, node ? nodeName(node) : "");
  } else if (zoneBefore.parent !== zoneAfter.parent || zoneBefore.page !== zoneAfter.page) {
    flag(zoneId, nodeName(zoneAfter.node));
  }

  // 1 · Nodos: cruzar la frontera, crear o borrar fuera, o cambiar las props de algo de fuera.
  const all = new Set<string>([...a.nodes.keys(), ...b.nodes.keys()]);
  for (const id of all) {
    if (id === zoneId) continue;
    const pa = a.nodes.get(id);
    const pb = b.nodes.get(id);
    const okBefore = !pa || pa.inside;
    const okAfter = !pb || pb.inside;
    if (!okBefore || !okAfter) {
      if (pa && pb && !pa.inside && !pb.inside) {
        // Fuera antes y después: solo vale si sus props no cambiaron (los hijos se miran en el paso 2).
        if (!sameData(ownProps(pa.node), ownProps(pb.node))) flag(id, nodeName(pb.node));
      } else {
        flag(id, nodeName((pb ?? pa)!.node));
      }
    }
  }

  // 1b · Instancias de fuera que pasan a pintar algo del contenedor: una instancia rota de fuera cuyo `ref`
  // apunta a un id que el agente crea (o vuelve componente) dentro cambiaría lo de fuera sin tocar sus datos.
  const inZone = (p: Place, id: string) => p.inside || id === zoneId;
  for (const [id, pb] of b.nodes) {
    if (inZone(pb, id) || pb.node.type !== "instance" || typeof pb.node.ref !== "string") continue;
    const ref = pb.node.ref;
    const tb = b.nodes.get(ref);
    if (!tb || !inZone(tb, ref)) continue;
    const ta = a.nodes.get(ref);
    if (!ta || !inZone(ta, ref) || (!ta.node.reusable && tb.node.reusable)) flag(id, nodeName(pb.node));
  }

  // 2 · Listas de hijos de lo de fuera (y del padre del contenedor): mismo orden una vez quitado lo ya
  // señalado. Así un nodo movido se nombra a sí mismo y no a su padre; reordenar fuera nombra al padre.
  const explained = (id: string) => out.has(id);
  const sameList = (x: string[], y: string[]) => {
    const fx = x.filter((id) => !explained(id));
    const fy = y.filter((id) => !explained(id));
    return fx.length === fy.length && fx.every((id, i) => id === fy[i]);
  };
  for (const [id, pa] of a.nodes) {
    const pb = b.nodes.get(id);
    if (!pb || pa.inside || pb.inside || explained(id)) continue;
    // El contenedor es de su agente por dentro: sus hijos no se comparan.
    if (id === zoneId) continue;
    if (!sameList(ids(pa.node.children), ids(pb.node.children))) flag(id, nodeName(pb.node));
  }

  // 3 · Páginas: mismas, en el mismo orden, con sus props y sus raíces.
  const pageIds = new Set<string>([...a.pageOrder, ...b.pageOrder]);
  for (const id of pageIds) {
    const pa = a.pages.get(id);
    const pb = b.pages.get(id);
    if (!pa || !pb) {
      flag(id, clip((pb ?? pa)!.name ?? ""));
      continue;
    }
    if (!sameData(ownProps(pa), ownProps(pb)) || !sameList(ids(pa.children), ids(pb.children))) flag(id, clip(pb.name ?? ""));
  }
  const orderA = a.pageOrder.filter((id) => b.pages.has(id));
  const orderB = b.pageOrder.filter((id) => a.pages.has(id));
  if (orderA.some((id, i) => id !== orderB[i])) {
    for (let i = 0; i < orderA.length; i++) {
      if (orderA[i] !== orderB[i]) flag(orderB[i], clip(b.pages.get(orderB[i])?.name ?? ""));
    }
  }

  // Lo que el lote tocó a propósito primero (por la instancia si es `instancia/hijo`), después el resto.
  const first: ZoneViolator[] = [];
  for (const raw of changed) {
    const id = raw.includes("/") && !out.has(raw) ? raw.slice(0, raw.indexOf("/")) : raw;
    const v = out.get(id);
    if (v && !first.includes(v)) first.push(v);
  }
  return [...first, ...[...out.values()].filter((v) => !first.includes(v))];
}

/** Ops de página del lote, en orden y sin repetir. Con zona, cualquiera es rechazo. Acepta ops sin validar. */
export function pageOpsIn(ops: readonly (Op | unknown)[]): PageOpName[] {
  const found: PageOpName[] = [];
  if (!Array.isArray(ops)) return found;
  for (const op of ops) {
    const name = op && typeof op === "object" ? (op as { op?: unknown }).op : undefined;
    if (typeof name === "string" && (PAGE_OPS as readonly string[]).includes(name) && !found.includes(name as PageOpName)) {
      found.push(name as PageOpName);
    }
  }
  return found;
}

/** Violación de un parche de variables con zona: tocar una variable que ya existe o tocar los temas. */
export type VariableViolation = { kind: "variable"; name: string } | { kind: "themes" };

/**
 * En paralelo solo se pueden añadir variables nuevas: cambiar o borrar (`null`) una que ya existe en `doc`,
 * o mandar `themes` (aunque venga vacío), es violación. `[]` = el parche es válido.
 */
export function variablePatchViolations(doc: JavDocument, patch: VariablesPatch): VariableViolation[] {
  const out: VariableViolation[] = [];
  const vars = patch.variables;
  if (vars && typeof vars === "object") {
    for (const name of Object.keys(vars)) {
      if (Object.hasOwn(doc.variables, name)) out.push({ kind: "variable", name });
    }
  }
  if (patch.themes !== undefined) out.push({ kind: "themes" });
  return out;
}

function agentName(name: string): string {
  return clip(name) || "El agente";
}

/**
 * Mensaje de rechazo de `zoneViolations` (D4). `name` = nombre del agente («Nova»); `violators` no vacío.
 * Ej.: `Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» (z1abc). Fuera de su contenedor:
 * «Hero» (h1), «Precios» (p2). Inserta con parent "z1abc".`
 */
export function zoneMessage(name: string, zone: Zone, violators: readonly ZoneViolator[]): string {
  const shown = violators.slice(0, MAX_VIOLATORS_SHOWN).map((v) => (v.name ? `«${clip(v.name)}» (${v.id})` : `(${v.id})`));
  const rest = violators.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} y ${rest} más` : shown.join(", ");
  return `${agentName(name)} solo puede cambiar lo que hay dentro de «${clip(zone.name)}» (${zone.zoneId}). Fuera de su contenedor: ${list}. Inserta con parent "${zone.zoneId}".`;
}

/** Mensaje de rechazo de `pageOpsIn` (D4). */
export function pageOpsMessage(name: string): string {
  return `Mientras trabaja en paralelo, ${agentName(name)} no puede crear ni cambiar páginas.`;
}

/** Mensaje de rechazo de `variablePatchViolations` (D4); `violations` no vacío. */
export function variablesMessage(violations: readonly VariableViolation[]): string {
  const existing = violations.filter((v): v is { kind: "variable"; name: string } => v.kind === "variable").map((v) => `«${clip(v.name)}»`);
  if (existing.length === 0) return "En paralelo solo se pueden añadir variables nuevas: los temas (ejes y modos) los comparten los demás agentes.";
  const shown = existing.slice(0, MAX_VIOLATORS_SHOWN);
  const rest = existing.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} y ${rest} más` : shown.join(", ");
  const verb = existing.length === 1 ? "ya existe y la comparten" : "ya existen y las comparten";
  return `En paralelo solo se pueden añadir variables nuevas: ${list} ${verb} los demás agentes.`;
}

/** Mensaje de rechazo de `importKit`, `undo` y `redo` con zona (D4). */
export function historyMessage(name: string): string {
  return `Mientras trabaja en paralelo, ${agentName(name)} no puede importar kits ni deshacer: el historial es de todos.`;
}
