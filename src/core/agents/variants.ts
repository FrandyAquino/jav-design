/**
 * Variantes (spec 019): «dame 3 opciones». Lógica pura que comparten servidor y editor: qué frame sirve de
 * origen, las copias (un `duplicate` por agente, en un solo lote), el lote de «Usar esta variante» y la
 * lectura de la respuesta del Crítico. No importa de `group.ts` (que importa de aquí: sería un ciclo), por eso
 * repite `containerName` y la separación entre contenedores con los mismos valores.
 */
import { STYLE_IDS, styleById } from "../library/styles/index.ts";
import { MAX_PAGES } from "../model/pages.ts";
import { rotatedAabb } from "../model/transform.ts";
import { locate, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, JavPage, Size } from "../model/types.ts";
import { MAX_CREATED_PER_BATCH, type Op } from "../operations/ops.ts";

// ── Tipos (contrato V2) ──────────────────────────────────────────────

export type VariantAxis = "layout" | "style";
export type PickAction = "archive" | "delete";
export const VARIANT_AXES: readonly VariantAxis[] = ["layout", "style"];
export const PICK_ACTIONS: readonly PickAction[] = ["archive", "delete"];

export const MIN_VARIANTS = 2;
/** = `MAX_GROUP_AGENTS` de group.ts. */
export const MAX_VARIANTS = 6;
export const ARCHIVE_PAGE = "Variantes";
/** = `PART_MAX` de group.ts. */
export const DIRECTION_MAX = 80;
/** = `CONTAINER_GAP` de group.ts (y el `gap` por defecto de `findSpace`). */
export const VARIANT_GAP = 120;
/** = `CONTAINER_NAME_MAX` de group.ts y `PAGE_NAME_MAX`. */
export const VARIANT_NAME_MAX = 60;
/** Nombre visible del origen guardado en `VariantInfo.sourceName`. */
export const SOURCE_NAME_MAX = 60;
/** Capas que puede crear el lote de las copias (el de `applyOps`). */
export const VARIANT_MAX_NODES = MAX_CREATED_PER_BATCH;
/** Ancho de una copia de un origen `fill` cuando el editor no midió su tamaño. */
export const FILL_FALLBACK_WIDTH = 1440;
/** Ancho que se supone a una raíz sin ancho numérico al ponerla en fila (como `findSpace`). */
export const UNKNOWN_EXTENT = 400;
export const JUDGE_REASON_MAX = 200;
/** Tope de lectura de la respuesta del juez (los mensajes del chat no pasan de 20 000). */
export const JUDGE_TEXT_MAX = 40_000;

export const LAYOUT_DIRECTIONS = ["Columna centrada", "Dos columnas", "Tarjetas en rejilla", "Asimétrica editorial", "Compacta y densa", "Con mucho aire"] as const;

export interface VariantPicked {
  zoneId: string;
  action: PickAction;
  /** ISO. */
  at: string;
}

export interface VariantInfo {
  /** Nodo de partida (NODE_ID, sin "/"). */
  sourceId: string;
  /** Nombre visible del origen al lanzar, una línea, ≤ 60. */
  sourceName: string;
  /** Página del origen (y de las copias). */
  pageId: string;
  axis: VariantAxis;
  /** El Crítico puntúa solo al terminar todas (V6). */
  judge: boolean;
  /** V7; igual en todos los hilos del grupo. */
  picked?: VariantPicked;
}

export interface JudgeLink {
  groupId: string;
  origin: "editor" | "mcp";
  by?: string;
  deadline?: string;
}

export interface JudgeScore {
  name: string;
  /** 0…10, paso 0,5. */
  score: number;
  /** Una línea, ≤ 200. */
  reason: string;
}

export interface Judgement {
  scores: JudgeScore[];
  recommended: string | null;
  /** true si no hubo línea RECOMENDADA válida y se tomó la mejor nota. */
  inferred: boolean;
}

// ── Validación de datos guardados ────────────────────────────────────

const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const isNodeId = (v: unknown): v is string => typeof v === "string" && NODE_ID.test(v) && !RESERVED.has(v);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export const isVariantAxis = (v: unknown): v is VariantAxis => v === "layout" || v === "style";
export const isPickAction = (v: unknown): v is PickAction => v === "archive" || v === "delete";

/** `picked` de `.agents.json` o del lanzador; inválido → undefined. */
export function parseVariantPicked(raw: unknown): VariantPicked | undefined {
  if (!isRecord(raw)) return undefined;
  const { zoneId, action, at } = raw;
  if (!isNodeId(zoneId) || !isPickAction(action) || typeof at !== "string" || at.length > 40 || Number.isNaN(Date.parse(at))) return undefined;
  return { zoneId, action, at };
}

/**
 * `VariantInfo` reconstruido campo a campo (para `parseThreadGroup`); inválido → undefined. Un `picked`
 * inválido se descarta sin invalidar el resto.
 */
export function parseVariantInfo(raw: unknown): VariantInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const { sourceId, sourceName, pageId, axis, judge } = raw;
  if (!isNodeId(sourceId) || !isNodeId(pageId) || !isVariantAxis(axis) || typeof judge !== "boolean" || typeof sourceName !== "string") return undefined;
  const name = oneLine(sourceName, SOURCE_NAME_MAX);
  if (!name) return undefined;
  const picked = parseVariantPicked(raw.picked);
  return { sourceId, sourceName: name, pageId, axis, judge, ...(picked ? { picked } : {}) };
}

// ── Textos ───────────────────────────────────────────────────────────

/**
 * Texto de una línea para la UI y los prompts: sin control, sin marcas de dirección ni de ancho cero, sin «»
 * (van alrededor como delimitadores) y recortado.
 */
export function oneLine(raw: string, max: number): string {
  return raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/[«»]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** Nombre visible de un nodo para `VariantInfo.sourceName` y los mensajes: su nombre o, sin él, su id. */
export function sourceNameOf(node: Pick<JavNode, "id" | "name">): string {
  return oneLine(typeof node.name === "string" ? node.name : "", SOURCE_NAME_MAX) || node.id;
}

/** Igual que `containerName` de group.ts: «Nova · Dos columnas», recortado a 60. */
function containerName(name: string, label: string): string {
  const l = label.replace(/\s+/g, " ").trim();
  return (l ? `${name} · ${l}` : name).slice(0, VARIANT_NAME_MAX).trim();
}

/** Dirección de layout por defecto de la fila `i` (0…5; más allá vuelve a empezar). */
export function layoutDirection(i: number): string {
  const n = LAYOUT_DIRECTIONS.length;
  const k = Number.isInteger(i) ? ((i % n) + n) % n : 0;
  return LAYOUT_DIRECTIONS[k]!;
}

/**
 * Etiqueta del contenedor (= `group.direction`) de la variante `index` (V3): la dirección escrita; vacía, en
 * layout la de `LAYOUT_DIRECTIONS` y en estilo el nombre del estilo; sin estilo ni dirección, «Variante N».
 * `direction` ya viene limpia (`cleanPart`).
 */
export function variantLabel(axis: VariantAxis, index: number, direction?: string, style?: string): string {
  const d = (direction ?? "").trim();
  if (d) return d;
  if (axis === "layout") return layoutDirection(index);
  const s = style ? styleById(style) : undefined;
  return s ? s.name : `Variante ${index + 1}`;
}

/** Encargo por defecto cuando la persona no escribió nada (V4). */
export function variantTask(sourceName: string): string {
  return `Propón una variante de «${oneLine(sourceName, SOURCE_NAME_MAX)}» siguiendo tu dirección.`;
}

/**
 * Los primeros `n` estilos del catálogo, en orden, sin el aplicado al documento (`style.id`): la variante de
 * estilo tiene que verse distinta. Sin repetir; como mucho los que haya.
 */
export function defaultStyles(n: number, applied?: string | null): string[] {
  const k = Number.isInteger(n) && n > 0 ? n : 0;
  return STYLE_IDS.filter((id) => id !== applied).slice(0, k);
}

// ── Origen (V3) ──────────────────────────────────────────────────────

/** Capas de un subárbol, el nodo incluido. */
export function subtreeSize(node: JavNode): number {
  let n = 0;
  walk([node], () => {
    n++;
  });
  return n;
}

/**
 * Por qué `id` no sirve como origen de `n` variantes, o `null` si sirve. Mismo texto en editor y servidor.
 * Las instancias no son `frame`: caen en «no es frame» (que dice cómo convertir la selección).
 */
export function variantSourceProblem(doc: JavDocument, id: string, n: number = MIN_VARIANTS): string | null {
  const found = typeof id === "string" && id ? locate(doc, id) : null;
  if (!found) return "La selección ya no existe";
  const node = found.node;
  if (node.type !== "frame") return "Las variantes salen de un frame: selecciona uno (o envuelve la selección en un frame con ⌘⌥G)";
  if (node.reusable) return "No se pueden pedir variantes de un componente principal: duplícalo primero";
  const k = Number.isInteger(n) && n > 0 ? n : MIN_VARIANTS;
  if (subtreeSize(node) * k > VARIANT_MAX_NODES) {
    return `«${sourceNameOf(node)}» es demasiado grande para ${k} variantes (máx. ${VARIANT_MAX_NODES} capas por paso): pide menos o elige un frame más pequeño`;
  }
  return null;
}

/** Ancho horizontal que ocupa una raíz al ponerla en fila (caja visual si está girada), como `findSpace`. */
function extentOf(node: Pick<JavNode, "width" | "height" | "rotation">): number {
  const w = typeof node.width === "number" ? node.width : UNKNOWN_EXTENT;
  const h = typeof node.height === "number" ? node.height : UNKNOWN_EXTENT;
  return typeof node.rotation === "number" && node.rotation !== 0 ? rotatedAabb(w, h, node.rotation).w : w;
}

/**
 * Borde derecho de unas raíces (como `findSpace`, que centra la caja girada sobre la sin girar). Sin raíces,
 * `-VARIANT_GAP`: así la primera fila empieza en x = 0.
 */
export function rightEdgeOf(roots: readonly JavNode[]): number {
  if (roots.length === 0) return -VARIANT_GAP;
  let right = -Infinity;
  for (const n of roots) {
    const w = typeof n.width === "number" ? n.width : UNKNOWN_EXTENT;
    const end = typeof n.rotation === "number" && n.rotation !== 0 ? (n.x ?? 0) + w / 2 + extentOf(n) / 2 : (n.x ?? 0) + w;
    right = Math.max(right, end);
  }
  return Math.max(0, right);
}

/**
 * Datos de colocación de las copias para `planVariantContainers`: página del origen, borde derecho de esa
 * página y la `y` de la fila (la del origen si es raíz; si no, 0). `null` si el origen no existe.
 */
export function variantPlacement(doc: JavDocument, sourceId: string): { pageId: string; rightEdge: number; sourceTop: number } | null {
  const found = locate(doc, sourceId);
  if (!found) return null;
  const top = found.parent === null && typeof found.node.y === "number" ? found.node.y : 0;
  return { pageId: found.page.id, rightEdge: rightEdgeOf(found.page.children), sourceTop: top };
}

// ── Contenedores: copias (V3) ────────────────────────────────────────

export interface PlanVariantContainersInput {
  /** El origen tal como está en el documento (ya comprobado con `variantSourceProblem`). */
  source: JavNode;
  /** Página del origen: las copias van como raíces de esa página. */
  pageId: string;
  /** Etiqueta de cada contenedor (`variantLabel`). */
  labels: readonly string[];
  /** Nombres de los agentes, ya reservados. */
  names: readonly string[];
  /** Borde derecho de lo que hay en la página (`rightEdgeOf`). */
  rightEdge: number;
  /** `y` de la fila: la del origen si es raíz de la página; si no, 0 (`variantPlacement`). */
  sourceTop: number;
  /** Tamaño medido por el editor (enteros 1…10 000); solo se usa si el origen es `fill`. */
  sourceSize?: { width: number; height: number };
}

const isMeasure = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10_000;

/**
 * Ops de **un solo lote** con una copia del origen por agente (`duplicate … as: "v1"…"vN"`), en fila a la
 * derecha de la página. El lanzador lee los ids de `bindings`. Lanza un error en español si la entrada no
 * sirve; en ese caso no se lanza a nadie.
 */
export function planVariantContainers(input: PlanVariantContainersInput): { ops: Op[]; aliases: string[] } {
  const { source, pageId, labels, names } = input;
  const n = names.length;
  if (n < MIN_VARIANTS) throw new Error(`Pide al menos ${MIN_VARIANTS} variantes`);
  if (n > MAX_VARIANTS) throw new Error(`Como mucho ${MAX_VARIANTS} agentes por lanzamiento`);
  if (labels.length !== n) throw new Error("planVariantContainers: hace falta una etiqueta por agente");
  if (!isNodeId(source.id) || !isNodeId(pageId)) throw new Error("planVariantContainers: ids no válidos");
  if (source.type !== "frame") throw new Error("Las variantes salen de un frame: selecciona uno (o envuelve la selección en un frame con ⌘⌥G)");
  if (source.reusable) throw new Error("No se pueden pedir variantes de un componente principal: duplícalo primero");
  if (subtreeSize(source) * n > VARIANT_MAX_NODES) {
    throw new Error(`«${sourceNameOf(source)}» es demasiado grande para ${n} variantes (máx. ${VARIANT_MAX_NODES} capas por paso): pide menos o elige un frame más pequeño`);
  }
  if (!Number.isFinite(input.rightEdge) || !Number.isFinite(input.sourceTop)) throw new Error("planVariantContainers: posición no válida");

  const measured = input.sourceSize && isMeasure(input.sourceSize.width) && isMeasure(input.sourceSize.height) ? input.sourceSize : undefined;
  const width: Size | undefined = source.width === "fill" ? (measured?.width ?? FILL_FALLBACK_WIDTH) : source.width;
  const height: Size | undefined = source.height === "fill" ? (measured?.height ?? "hug") : source.height;
  // Para la fila: el ancho real si se conoce; si es «hug», el medido o el supuesto de `findSpace`.
  const step = typeof width === "number" ? width : (measured?.width ?? UNKNOWN_EXTENT);

  const ops: Op[] = [];
  const aliases: string[] = [];
  let x = input.rightEdge + VARIANT_GAP;
  for (let i = 0; i < n; i++) {
    const as = `v${i + 1}`;
    aliases.push(as);
    const props: Record<string, unknown> = {
      name: containerName(names[i]!, labels[i]!),
      x,
      y: input.sourceTop,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      // Una raíz es libre: estas props no aplican y no deben viajar con la copia.
      absolute: null,
      constraintX: null,
      constraintY: null,
    };
    ops.push({ op: "duplicate", id: source.id, parent: null, page: pageId, as, props });
    x += step + VARIANT_GAP;
  }
  return { ops, aliases };
}

// ── Elegir una variante (V7) ─────────────────────────────────────────

export interface PlanPickInput {
  doc: JavDocument;
  info: VariantInfo;
  /** `zoneId` de la variante elegida (de un miembro del grupo). */
  chosenId: string;
  /** `zoneId` de las demás variantes del grupo, en orden de `index` (las que no existan se ignoran). */
  otherIds: readonly string[];
  action: PickAction;
}

export interface PickPlan {
  /** Un solo lote; vacío si no hay nada que hacer (el llamador no aplica nada). */
  ops: Op[];
  /** Nodos que pasan a la página «Variantes» con este lote. */
  archived: number;
  /** Nodos borrados con este lote. */
  deleted: number;
  /** Nodo cuyo sitio ocupa la elegida (el original o la elegida anterior), o null si se queda donde está. */
  anchorId: string | null;
}

export const PICK_MISSING = "El frame de esa variante ya no existe";
export const PICK_NO_PAGES = "No caben más páginas: elige Borrar o borra alguna página";

/** Página «Variantes» (nombre como lo compara `addPage`: sin mayúsculas ni espacios de los lados). */
export function archivePageOf(doc: JavDocument): JavPage | undefined {
  const key = ARCHIVE_PAGE.toLowerCase();
  return doc.pages.find((p) => p.name.trim().normalize("NFC").toLowerCase() === key);
}

const PLACEMENT_KEYS = ["x", "y", "absolute", "constraintX", "constraintY", "rotation", "flipX", "flipY"] as const;

/**
 * El lote de «Usar esta variante» con los recuentos para la respuesta. La elegida ocupa el sitio del original
 * (padre, página e índice, justo antes de él) con su nombre y su colocación; el original y las demás se
 * archivan en «Variantes» o se borran. Si ya se eligió antes (`info.picked`) y el original está archivado o
 * borrado, la elegida ocupa el sitio de la anterior, y lo ya archivado no se mueve ni se renombra otra vez.
 */
export function planPickDetailed(input: PlanPickInput): PickPlan {
  const { doc, info, chosenId, action } = input;
  if (!isPickAction(action)) throw new Error("Acción desconocida: usa archivar o borrar");
  const chosen = isNodeId(chosenId) ? locate(doc, chosenId) : null;
  if (!chosen) throw new Error(PICK_MISSING);
  if (chosenId === info.sourceId) throw new Error("Elige una de las variantes, no el original");

  const archivePage = archivePageOf(doc);
  const onArchive = (id: string) => !!archivePage && locate(doc, id)?.page.id === archivePage.id;
  const source = locate(doc, info.sourceId);
  const sourceArchived = !!source && onArchive(info.sourceId);

  // Dónde va la elegida: el original si sigue en su sitio; si no, la elegida anterior si sigue fuera del archivo.
  const previous = info.picked && info.picked.zoneId !== chosenId ? locate(doc, info.picked.zoneId) : null;
  const anchor = source && !sourceArchived ? source : (!source || sourceArchived) && previous && !onArchive(previous.node.id) ? previous : null;

  const seen = new Set<string>([chosenId, info.sourceId]);
  const others: string[] = [];
  for (const id of input.otherIds) {
    if (!isNodeId(id) || seen.has(id)) continue;
    seen.add(id);
    // Dentro de la elegida no puede haber otra variante (zonas); si la hubiera, moverla rompería el lote.
    if (locate(doc, id) && !isInside(chosen.node, id)) others.push(id);
  }
  if (anchor && anchor.node.id !== info.sourceId && !others.includes(anchor.node.id)) others.unshift(anchor.node.id);

  const ops: Op[] = [];
  if (anchor) {
    if (isInside(chosen.node, anchor.node.id)) throw new Error("La variante contiene al original: no se puede colocar en su sitio");
    // `move` saca primero la elegida: si está antes en la misma lista, el índice del ancla baja uno.
    const sameList = chosen.siblings === anchor.siblings;
    const index = sameList && chosen.index < anchor.index ? anchor.index - 1 : anchor.index;
    ops.push({ op: "move", id: chosenId, parent: anchor.parent?.id ?? null, page: anchor.page.id, index });
    const a = anchor.node;
    const props: Record<string, unknown> = { name: a.name ?? null };
    for (const k of PLACEMENT_KEYS) props[k] = a[k] ?? null;
    if (a.width === "fill" || a.width === "hug") props.width = a.width;
    if (a.height === "fill" || a.height === "hug") props.height = a.height;
    ops.push({ op: "update", id: chosenId, props });
  }

  let archived = 0;
  let deleted = 0;
  if (action === "delete") {
    if (source) {
      ops.push({ op: "delete", id: info.sourceId });
      deleted++;
    }
    for (const id of others) {
      ops.push({ op: "delete", id });
      deleted++;
    }
  } else {
    // Lo que ya está en «Variantes» se queda como está (otra elección sobre el mismo grupo).
    const toArchive: { id: string; node: JavNode; rename?: string }[] = [];
    if (source && !sourceArchived) {
      toArchive.push({ id: info.sourceId, node: source.node, rename: `${sourceNameOf(source.node)} · original`.slice(0, VARIANT_NAME_MAX).trim() });
    }
    for (const id of others) if (!onArchive(id)) toArchive.push({ id, node: locate(doc, id)!.node });
    if (toArchive.length > 0) {
      let page: string;
      let x: number;
      if (archivePage) {
        page = archivePage.id;
        x = rightEdgeOf(archivePage.children) + VARIANT_GAP;
      } else {
        if (doc.pages.length >= MAX_PAGES) throw new Error(PICK_NO_PAGES);
        ops.push({ op: "addPage", name: ARCHIVE_PAGE, as: "archivo" });
        page = "@archivo";
        x = 0;
      }
      for (const item of toArchive) {
        ops.push({ op: "move", id: item.id, parent: null, page });
        ops.push({ op: "update", id: item.id, props: { x, y: 0, ...(item.rename ? { name: item.rename } : {}) } });
        x += extentOf(item.node) + VARIANT_GAP;
        archived++;
      }
    }
  }
  return { ops, archived, deleted, anchorId: anchor?.node.id ?? null };
}

/** `planPickDetailed(input).ops`: la firma del contrato V7. */
export function planPick(input: PlanPickInput): Op[] {
  return planPickDetailed(input).ops;
}

function isInside(ancestor: JavNode, id: string): boolean {
  let hit = false;
  walk(ancestor.children ?? [], (n) => {
    if (n.id === id) hit = true;
    return hit ? false : undefined;
  });
  return hit;
}

// ── Respuesta del Crítico (V6) ───────────────────────────────────────

const fold = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
/** Adornos de markdown que no cambian el sentido de la línea. */
const stripMarks = (line: string) => line.replace(/\*\*|__|`/g, "").replace(/^\s*(?:[-*•>]|\d+[.)])\s+/, "");
/** Comillas alrededor del nombre: «Nova», "Nova", 'Nova', “Nova”. */
const unquote = (s: string) => s.trim().replace(/^[«"'“‘]+/, "").replace(/[»"'”’]+$/, "").trim();

const SCORE_LINE = /^PUNTUACI[ÓO]N\s+(.{1,120}?)\s*:\s*(-?\d{1,12}(?:[.,]\d{1,4})?)\s*\/\s*10(?!\d)\s*(?:[-–—:|]+\s*)?(.*)$/iu;
const RECOMMENDED_LINE = /^RECOMENDADA\s*:\s*(.{1,120}?)\s*[.!]?\s*$/iu;

/**
 * Lee las líneas `PUNTUACIÓN <nombre>: <n>/10 — <motivo>` y `RECOMENDADA: <nombre>` de la respuesta del juez.
 * El texto es de un agente que leyó contenido del documento: solo cuentan nombres de `names` (se devuelven
 * tal como están en la lista), las notas se acotan a 0…10 en pasos de 0,5 y el motivo queda en una línea de
 * ≤ 200. Duplicados: gana la última línea. Sin RECOMENDADA válida, la mejor nota (empate: menor índice).
 */
export function parseJudgement(text: string, names: readonly string[]): Judgement {
  const index = new Map<string, number>();
  names.forEach((name, i) => {
    const key = fold(name);
    if (key && !index.has(key)) index.set(key, i);
  });
  const resolve = (raw: string): number | undefined => {
    const name = unquote(raw);
    const hit = index.get(fold(name));
    if (hit !== undefined) return hit;
    // «Nova · Dos columnas»: el nombre del contenedor también vale.
    const dot = name.indexOf("·");
    return dot > 0 ? index.get(fold(unquote(name.slice(0, dot)))) : undefined;
  };

  const byIndex = new Map<number, JudgeScore>();
  let recommended: number | undefined;
  const source = typeof text === "string" ? text.slice(0, JUDGE_TEXT_MAX) : "";
  for (const rawLine of source.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const line = stripMarks(rawLine.replace(/[\p{Cf}]/gu, "")).trim();
    if (!line) continue;
    const score = SCORE_LINE.exec(line);
    if (score) {
      const i = resolve(score[1]!);
      const value = Number(score[2]!.replace(",", "."));
      if (i === undefined || !Number.isFinite(value)) continue;
      const clamped = Math.min(10, Math.max(0, value));
      byIndex.set(i, { name: names[i]!, score: Math.round(clamped * 2) / 2, reason: oneLine(score[3] ?? "", JUDGE_REASON_MAX) });
      continue;
    }
    const rec = RECOMMENDED_LINE.exec(line);
    if (rec) {
      const i = resolve(rec[1]!);
      if (i !== undefined) recommended = i;
    }
  }

  const scores = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
  if (recommended !== undefined) return { scores, recommended: names[recommended]!, inferred: false };
  if (scores.length === 0) return { scores, recommended: null, inferred: false };
  let best = scores[0]!;
  for (const s of scores) if (s.score > best.score) best = s;
  return { scores, recommended: best.name, inferred: true };
}
