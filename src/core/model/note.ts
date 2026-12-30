import type { JavDocument, JavNode, NodeType } from "./types.ts";
import { locate } from "./tree.ts";

/**
 * Marca opcional `note: true` (Sprint 6 · pizarra). Solo en frames. No cambia cómo se pinta ni cómo se exporta: la
 * nota sigue siendo un frame con su texto. La marca solo le dice al lienzo que la trate como una pieza (un clic la
 * elige entera y se arrastra, doble clic o Enter escriben en su texto, sin etiqueta de frame encima) y le dice a un
 * agente que lee el documento que esa capa es una nota de planificación. Nada de seguridad ni permisos depende de ella.
 */

export const NOTE_TYPE_MESSAGE = "note: solo un frame puede ser una nota adhesiva";

export function notePropProblem(type: NodeType | string, props: object): string | null {
  const v = (props as Record<string, unknown>).note;
  return v !== undefined && v !== null && type !== "frame" ? NOTE_TYPE_MESSAGE : null;
}

/** Claves que `notePropProblem` rechazaría (para `repairDocument`). */
export function disallowedNoteKeys(type: NodeType | string, props: object): string[] {
  return notePropProblem(type, props) ? ["note"] : [];
}

export const isNoteNode = (node: Pick<JavNode, "type" | "note"> | null | undefined): boolean => node?.type === "frame" && node.note === true;

/** Texto donde se escribe en la nota: su primer hijo directo de tipo texto. */
export const noteTextOf = (node: JavNode): JavNode | undefined => node.children?.find((c) => c.type === "text");

/** Texto de las notas elegidas, en orden, si la selección son solo notas con algo escrito; si no, null. */
export function notesText(doc: JavDocument, ids: readonly string[]): string | null {
  const texts: string[] = [];
  for (const id of ids) {
    const node = locate(doc, id)?.node;
    if (!isNoteNode(node)) return null;
    const text = noteTextOf(node!)?.text?.trim();
    if (text) texts.push(text);
  }
  return texts.length ? texts.join("\n\n") : null;
}

/**
 * Camino de un clic (ids desde la raíz) cortado en la primera nota: lo de dentro de una nota no se elige con un clic
 * normal (sí con ⌘/Ctrl, que va a lo más profundo). Ids de instancia (`a/b`) nunca son notas.
 */
export function cutAtNote(doc: JavDocument, path: string[]): string[] {
  // Se llama en cada movimiento del puntero: un solo `locate` y luego se baja por los hijos del camino.
  const first = path[0] ? locate(doc, path[0]) : null;
  let siblings: JavNode[] | undefined = first ? (first.parent?.children ?? first.page.children) : undefined;
  for (let i = 0; i < path.length && siblings; i++) {
    const node: JavNode | undefined = siblings.find((n) => n.id === path[i]);
    if (!node) return path;
    if (isNoteNode(node)) return path.slice(0, i + 1);
    siblings = node.children;
  }
  return path;
}
