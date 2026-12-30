/**
 * Reparto de **un solo diseño** entre varios agentes: el coordinador describe cómo se colocan las partes en un frame
 * raíz (`layout`), con qué fondo y qué variables compartidas, y esto lo convierte en un único lote de contenedores.
 *
 * Todo lo que llega es texto de un modelo que leyó el documento: dato. Solo se aceptan formas cerradas; lo que no
 * encaja se descarta (columna simple, sin tokens) en vez de fallar: mejor empezar a dibujar que discutir el JSON.
 */
import type { Op } from "../operations/ops.ts";
import { oneLine } from "../model/text.ts";
import type { JavNode, Variable } from "../model/types.ts";
import { containerName, SCREEN_PRESETS, type ScreenPreset } from "./group.ts";

export type ArrangeDirection = "row" | "column";
/** Hoja = índice de la parte; rama = fila o columna de partes. */
export type ArrangeNode = number | { direction: ArrangeDirection; children: ArrangeNode[] };

export const ARRANGE_MAX_DEPTH = 3;
export const PLAN_TOKENS_MAX = 24;
/** Hueco que ocupa una parte antes de que su agente dibuje: se quita al terminar. */
export const PART_PLACEHOLDER_HEIGHT = 160;
/** Alto que se reserva para cada vecina de una fila que debe llenar la pantalla (cabecera, pie). */
const SIBLING_HEIGHT = 80;

const TOKEN_NAME = /^[a-z][a-z0-9.-]{0,39}$/;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FONT = /^[\p{L}\p{N} ]{2,60}$/u;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const key = (name: string) => oneLine(name, 80).toLocaleLowerCase("es");

/** Columna simple con todas las partes en orden. */
export const columnOf = (n: number): ArrangeNode => ({ direction: "column", children: Array.from({ length: n }, (_, i) => i) });

/** Ramas de un árbol sin contar la raíz: cuántos frames intermedios hacen falta. */
export function branchCount(node: ArrangeNode): number {
  return typeof node === "number" ? 0 : node.children.reduce<number>((sum, c) => sum + (typeof c === "number" ? 0 : 1 + branchCount(c)), 0);
}

/**
 * `{"direction":"column","children":["Cabecera",{"direction":"row","children":["Menú","Panel"]}]}` → árbol de índices.
 * Cada parte aparece exactamente una vez y la profundidad no pasa de `ARRANGE_MAX_DEPTH`; si no, columna simple.
 */
export function parseArrange(raw: unknown, parts: readonly string[]): ArrangeNode {
  const byName = new Map(parts.map((name, i) => [key(name), i]));
  const used = new Set<number>();
  const read = (value: unknown, depth: number): ArrangeNode | null => {
    if (typeof value === "string") {
      const i = byName.get(key(value));
      if (i === undefined || used.has(i)) return null;
      used.add(i);
      return i;
    }
    if (!isRecord(value) || depth > ARRANGE_MAX_DEPTH) return null;
    const direction = value.direction;
    if ((direction !== "row" && direction !== "column") || !Array.isArray(value.children) || !value.children.length || value.children.length > parts.length) return null;
    const children: ArrangeNode[] = [];
    for (const child of value.children) {
      const node = read(child, depth + 1);
      if (node === null) return null;
      children.push(node);
    }
    // Una rama con un solo hijo no aporta nada: se queda el hijo.
    return children.length === 1 && depth > 1 ? children[0]! : { direction, children };
  };
  const tree = read(raw, 1);
  return tree !== null && typeof tree !== "number" && used.size === parts.length ? tree : columnOf(parts.length);
}

/** Variables compartidas del plan: nombre corto → valor. Color en hex, número o familia tipográfica. */
export function parsePlanTokens(raw: unknown): Record<string, Variable> {
  const out: Record<string, Variable> = {};
  if (!isRecord(raw)) return out;
  for (const [name, value] of Object.entries(raw)) {
    if (Object.keys(out).length >= PLAN_TOKENS_MAX) break;
    if (!TOKEN_NAME.test(name) || Object.hasOwn(Object.prototype, name)) continue;
    if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 10_000) out[name] = { type: "number", value };
    else if (typeof value === "string" && HEX.test(value.trim())) out[name] = { type: "color", value: value.trim() };
    else if (typeof value === "string" && FONT.test(value.trim())) out[name] = { type: "string", value: value.trim() };
  }
  return out;
}

/** Ancho de una parte dentro de una fila: px acotados o el resto del espacio. */
export function parsePartWidth(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 48 && raw <= 2_000 ? Math.round(raw) : undefined;
}

/** Fondo del frame raíz: hex o una de las variables del plan (`$nombre`). */
export function parsePlanBackground(raw: unknown, tokens: Record<string, Variable>): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (HEX.test(value)) return value;
  const name = value.replace(/^\$/, "");
  return Object.hasOwn(tokens, name) && tokens[name]!.type === "color" ? `$${name}` : undefined;
}

export interface DesignContainersInput {
  preset: ScreenPreset;
  /** Nombre visible del frame raíz. */
  title: string;
  labels: readonly string[];
  names: readonly string[];
  widths?: readonly (number | undefined)[];
  layout: ArrangeNode;
  background?: string;
  /** Ids de los contenedores de las partes, en el orden de `labels`. */
  ids: readonly string[];
  /** Id de la raíz y de las ramas intermedias: hacen falta `1 + branchCount(layout)`. */
  frameIds: readonly string[];
  x: number;
  page?: string;
}

/** Un solo `insert` con la raíz, las ramas y el contenedor de cada agente (un ⌘Z lo quita entero). */
export function planDesignContainers(input: DesignContainersInput): Op[] {
  const { preset, labels, names, ids, layout } = input;
  if (input.frameIds.length < 1 + branchCount(layout)) throw new Error("planDesignContainers: faltan ids de frame");
  const { width, height } = SCREEN_PRESETS[preset];
  let next = 1;
  const build = (node: ArrangeNode, parent: ArrangeDirection, minHeight: number): JavNode => {
    const inRow = parent === "row";
    if (typeof node === "number") {
      return {
        type: "frame", id: ids[node]!, name: containerName(names[node]!, labels[node]!), layout: "vertical",
        width: inRow ? (input.widths?.[node] ?? "fill") : "fill",
        height: inRow ? "fill" : "hug",
        minHeight,
      };
    }
    const id = input.frameIds[next++]!;
    return {
      type: "frame", id, name: node.direction === "row" ? "Fila" : "Columna", layout: node.direction === "row" ? "horizontal" : "vertical",
      width: "fill", height: inRow ? "fill" : "hug",
      ...(node.direction === "row" ? { minHeight } : {}),
      children: node.children.map((c) => build(c, node.direction, node.direction === "row" ? minHeight : PART_PLACEHOLDER_HEIGHT)),
    };
  };
  const tree = typeof layout === "number" ? { direction: "column" as const, children: [layout] } : layout;
  const rows = tree.children.filter((c) => typeof c !== "number" && c.direction === "row").length;
  // Una única fila entre cabecera y pie es el cuerpo de una aplicación: llena la pantalla desde el principio.
  const bodyHeight = tree.direction === "row" ? height : rows === 1 ? Math.max(PART_PLACEHOLDER_HEIGHT, height - SIBLING_HEIGHT * (tree.children.length - 1)) : PART_PLACEHOLDER_HEIGHT * 2;
  const root: JavNode = {
    type: "frame", id: input.frameIds[0]!, name: input.title, x: input.x, y: 0, width, height: "hug", minHeight: height,
    layout: tree.direction === "row" ? "horizontal" : "vertical", clip: true, fill: input.background ?? "#FFFFFF",
    children: tree.children.map((c) => build(c, tree.direction, tree.direction === "row" ? height : typeof c === "number" ? PART_PLACEHOLDER_HEIGHT : bodyHeight)),
  };
  return [input.page ? { op: "insert", parent: null, page: input.page, node: root } : { op: "insert", parent: null, node: root }];
}

/** Cierre: cada parte pierde el alto de reserva y se queda con su nombre, sin el del agente. */
export function settleDesignOps(parts: readonly { id: string; label: string; node: JavNode | undefined }[]): Op[] {
  return parts.flatMap(({ id, label, node }): Op[] => {
    if (!node) return [];
    const props: Record<string, unknown> = {};
    if (label && node.name !== label) props.name = label;
    if (node.children?.length && node.height === "hug" && node.minHeight === PART_PLACEHOLDER_HEIGHT) props.minHeight = null;
    return Object.keys(props).length ? [{ op: "update", id, props } as Op] : [];
  });
}
