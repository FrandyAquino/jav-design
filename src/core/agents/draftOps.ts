/**
 * Borrador en vivo de un `jav_batch_design`: convierte los argumentos que el modelo lleva escritos en un lote que ya se
 * puede pintar. Solo es para mirar: el lote de verdad lo valida y confirma el RPC cuando llega entero.
 *
 * Los ids que faltan se ponen por posición (los mismos en cada pasada), para que el lienzo actualice las capas en vez
 * de volver a montarlas. Nada remoto ni de adjuntos: el borrador nunca provoca una petición.
 */
import type { DocumentDelta } from "../operations/documentDelta.ts";
import type { Op } from "../operations/ops.ts";
import { parsePartialJson } from "./partialJson.ts";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

const OPEN_TEXT: ReadonlySet<string> = new Set(["text"]);
/** Ops que se entienden a medio escribir; el resto espera a estar completo (mover o borrar a medias confunde). */
const GROWING = new Set(["insert", "update"]);
/** Capas que no son nada sin este campo. */
const REQUIRED: Record<string, string> = { icon: "icon", path: "paths", instance: "ref", table: "table" };
const PLACEHOLDER = "#8A8A8A2E";
/** Tope de argumentos que se previsualizan: más allá se espera al lote entero. */
export const DRAFT_MAX_CHARS = 600_000;

export interface DraftBatch {
  ops: Op[];
  variables?: Rec;
  page?: string;
  docId?: string;
}

/**
 * ¿Puede acabar en una petición? Cualquier `src`, dirección, adjunto, `url(…)` o ruta (también relativa). Un borrador
 * no los pinta: la imagen llega con el lote confirmado, ya validada.
 */
const external = (value: unknown): boolean =>
  typeof value === "string" ? /:\/\/|^\s*(?:\/|\.{1,2}\/|data:|blob:|attachment:)|url\(|image-set\(|^[^\s()$@][^\s()]*\.[a-z][a-z0-9]{1,4}(?:[?#]\S*)?\s*$/i.test(value)
    : Array.isArray(value) ? value.some(external)
      : isRec(value) ? Object.entries(value).some(([key, v]) => (key === "src" && v !== undefined && v !== null) || external(v)) : false;
/** Contenido de texto suelto: «docs/guía.pdf» se puede leer sin pedir nada. */
const PLAIN = new Set(["text", "name", "type", "id"]);

/** Campos que se pueden pintar sin pedir nada; una imagen sin `src` queda como hueco. */
function bare(input: Rec): Rec {
  const node: Rec = {};
  for (const [key, value] of Object.entries(input)) if (key === "children" || PLAIN.has(key) || (key !== "src" && !external(value))) node[key] = value;
  if (node.type === "image") {
    node.type = "rect";
    node.fill = PLACEHOLDER;
    delete node.fit;
  }
  return node;
}

function draftNode(input: unknown, id: string): Rec | null {
  if (!isRec(input) || typeof input.type !== "string") return null;
  const need = Object.hasOwn(REQUIRED, input.type) ? REQUIRED[input.type]! : null;
  if ((need && input[need] === undefined) || input.code !== undefined || input.chart !== undefined) return null;
  const node: Rec = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "children" || (!PLAIN.has(key) && (key === "src" || external(value)))) continue;
    node[key] = value;
  }
  if (typeof node.id !== "string") node.id = id;
  if (node.type === "text") node.text ??= "";
  if (node.type === "image" && node.src === undefined) {
    node.type = "rect";
    node.fill = PLACEHOLDER;
    delete node.fit;
  }
  if (Array.isArray(input.children)) {
    node.children = input.children.map((child, i) => draftNode(child, `${id}-${i}`)).filter((child) => child !== null);
  }
  return node;
}

/**
 * Capas nuevas de una vista previa ya aplicada, sin recursos: duplicar una imagen (quizá fuera de la vista) copia su
 * `src` aunque la op no lo lleve escrito, y pintarla la pediría antes de confirmar.
 */
export function withoutResources(delta: DocumentDelta, isNew: (id: string) => boolean): DocumentDelta {
  const nodes = delta.nodes.map((entry) => (isNew(entry.id) ? { ...entry, changes: entry.changes.map((c) => (!("remove" in c) && !c.path.length && isRec(c.value) ? { ...c, value: bare(c.value) } : c)) } : entry));
  return { ...delta, nodes };
}

/** Lote pintable con lo escrito hasta ahora; null si todavía no hay nada que enseñar o no se puede leer. */
export function draftBatch(json: string, prefix: string): DraftBatch | null {
  if (json.length > DRAFT_MAX_CHARS) return null;
  let parsed: ReturnType<typeof parsePartialJson>;
  try {
    parsed = parsePartialJson(json, OPEN_TEXT);
  } catch {
    return null;
  }
  const args = parsed.value;
  if (!isRec(args) || !Array.isArray(args.ops)) return null;
  const last = args.ops.length - 1;
  const ops: Rec[] = [];
  args.ops.forEach((raw: unknown, i) => {
    if (!isRec(raw) || typeof raw.op !== "string") return;
    if (i === last && !parsed.complete && !GROWING.has(raw.op)) return;
    const op: Rec = { ...raw };
    if (raw.op === "insert" || raw.op === "replace") {
      // Sin saber aún dónde va, aparecería suelta en la página para saltar después a su sitio.
      if (i > 0 && i === last && !parsed.complete && raw.op === "insert" && raw.parent === undefined && raw.page === undefined) return;
      const node = draftNode(raw.node, `${prefix}-${i}`);
      if (!node) return;
      op.node = node;
    } else if (raw.op === "update") {
      if (typeof raw.id !== "string" || !isRec(raw.props)) return;
      op.props = Object.fromEntries(Object.entries(raw.props).filter(([key, value]) => PLAIN.has(key) || (key !== "src" && !external(value))));
    } else if (external(Object.entries(raw).filter(([key]) => key !== "name").map(([, value]) => value))) return;
    ops.push(op);
  });
  if (!ops.length) return null;
  const variables = isRec(args.variables)
    ? Object.fromEntries(Object.entries(args.variables).filter(([, v]) => isRec(v) && v.type !== undefined && v.value !== undefined && !external(v.value)))
    : {};
  return {
    ops: ops as unknown as Op[],
    ...(Object.keys(variables).length ? { variables } : {}),
    ...(typeof args.page === "string" ? { page: args.page } : {}),
    ...(typeof args.docId === "string" ? { docId: args.docId } : {}),
  };
}
