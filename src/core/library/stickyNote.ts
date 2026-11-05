import { newId } from "../model/id.ts";
import type { JavNode } from "../model/types.ts";
import type { Op } from "../operations/ops.ts";

/**
 * Nota adhesiva (Sprint 6 · pizarra): no es un tipo nuevo. Es un frame con auto layout vertical y un texto hijo, así
 * guardar, exportar, deshacer y el MCP funcionan sin cambios, y un agente la lee y edita con `jav_*` como cualquier
 * frame. La marca `note: true` (`core/model/note.ts`) solo cambia cómo la elige el lienzo; nada decide por el nombre
 * «Nota», que es solo la etiqueta de la capa.
 *
 * Colores en hex fijos (no `$variables` ni modos): la nota se lee igual con el chrome claro u oscuro y con cualquier
 * tema del documento. Todos son pasteles claros con la misma tinta oscura (contraste ≥ 7:1).
 */

export interface NoteColor {
  id: string;
  label: string;
  fill: string;
}

export const NOTE_COLORS: readonly NoteColor[] = [
  { id: "yellow", label: "Amarillo", fill: "#FFF1A8" },
  { id: "orange", label: "Naranja", fill: "#FFDDBF" },
  { id: "pink", label: "Rosa", fill: "#FFD6E2" },
  { id: "violet", label: "Violeta", fill: "#E5DCFF" },
  { id: "blue", label: "Azul", fill: "#CFE6FF" },
  { id: "green", label: "Verde", fill: "#D4F2D8" },
];

/** Tinta del texto: oscura y fija para todos los colores de nota. */
export const NOTE_INK = "#2A2414";
/** Tamaño por defecto (clic sin arrastrar) y mínimo al dibujarla, en px de mundo. */
export const NOTE_SIZE = 200;
export const NOTE_MIN = 80;
export const NOTE_PADDING = 16;
/** Contenido inicial: se elige entero al entrar a editar, así que escribir lo sustituye. */
export const NOTE_TEXT = "Nota";
export const NOTE_NAME = "Nota";
const ID_PREFIX = "note-";

export interface NoteIds {
  frame: string;
  text: string;
}

/** Ids nuevos con prefijo (`note-xxxxxx` y `note-xxxxxx-text`), libres en `taken`; los añade a `taken`. */
export function noteIds(taken: Set<string>): NoteIds {
  for (;;) {
    const base = newId(new Set(taken));
    const frame = `${ID_PREFIX}${base}`;
    const text = `${frame}-text`;
    if (taken.has(frame) || taken.has(text)) continue;
    taken.add(frame);
    taken.add(text);
    return { frame, text };
  }
}

export interface NoteBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Caja de la nota a partir del gesto en coordenadas de mundo: un clic (arrastre ≤ 4 px en algún eje) la pone de
 * `NOTE_SIZE` con la esquina en el puntero; un arrastre la dibuja con mínimo `NOTE_MIN` por lado.
 */
export function noteBox(start: { x: number; y: number }, end: { x: number; y: number }, round: (v: number) => number = Math.round): NoteBox {
  const w = Math.abs(end.x - start.x);
  const h = Math.abs(end.y - start.y);
  if (w <= 4 || h <= 4) return { x: round(start.x), y: round(start.y), width: NOTE_SIZE, height: NOTE_SIZE };
  return { x: round(Math.min(start.x, end.x)), y: round(Math.min(start.y, end.y)), width: Math.max(NOTE_MIN, round(w)), height: Math.max(NOTE_MIN, round(h)) };
}

export const noteFill = (colorId?: string): string => (NOTE_COLORS.find((c) => c.id === colorId) ?? NOTE_COLORS[0]!).fill;

/** Nodo de la nota (frame + texto). El texto ocupa el ancho y crece hacia abajo; el frame no recorta. */
export function stickyNoteNode(ids: NoteIds, box: NoteBox, opts: { color?: string; text?: string } = {}): JavNode {
  return {
    id: ids.frame,
    type: "frame",
    name: NOTE_NAME,
    note: true,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fill: noteFill(opts.color),
    radius: 6,
    shadow: { x: 0, y: 2, blur: 8, color: "rgba(20, 16, 4, 0.18)" },
    layout: "vertical",
    padding: NOTE_PADDING,
    children: [
      {
        id: ids.text,
        type: "text",
        name: "Texto",
        text: opts.text ?? NOTE_TEXT,
        width: "fill",
        fontSize: 16,
        lineHeight: 1.4,
        color: NOTE_INK,
      },
    ],
  };
}

/**
 * Un único `insert` en la raíz de la página activa (nunca dentro de un frame de diseño: una nota anota, no cambia la
 * exportación de una pantalla). Un lote = un commit = un ⌘Z que quita frame y texto juntos.
 */
export function stickyNoteOp(taken: Set<string>, box: NoteBox, opts: { color?: string; text?: string } = {}): { op: Op; ids: NoteIds } {
  const ids = noteIds(taken);
  return { op: { op: "insert", parent: null, node: stickyNoteNode(ids, box, opts) }, ids };
}
