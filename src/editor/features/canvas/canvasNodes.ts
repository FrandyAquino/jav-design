import { cutAtNote } from "../../../core/model/note.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { parentIdOf } from "../../lib/dom.ts";
import type { Tool } from "../../state/store.ts";
import { slotZonePick } from "./slotPick.ts";

/** Qué capa elige un clic sobre `path` (ids desde la raíz) con la selección actual; `deep` = ⌘/Ctrl. */
export function pick(doc: JavDocument, path: string[], selection: string[], deep: boolean): string {
  if (deep) return path[path.length - 1];
  // Una nota adhesiva es una pieza: un clic normal la elige entera (su texto, con ⌘ o doble clic).
  path = cutAtNote(doc, path);
  // Zona vacía de un slot con su instancia elegida: el slot (spec 030 · D6).
  const slot = slotZonePick(doc, path, selection);
  if (slot) return slot;
  // Los marcos de primer nivel son contenedores (como en Figma): un clic sobre su contenido elige
  // el hijo directo; el marco se elige por su etiqueta o por su fondo vacío.
  const container = path.length > 1 && doc.pages.some((p) => p.children.some((n) => n.id === path[0] && n.type === "frame"));
  if (container) selection = selection.filter((s) => s !== path[0]);
  for (const sel of selection) if (path.includes(sel)) return sel;
  for (const sel of selection) {
    const selParent = parentIdOf(sel);
    const j = path.findIndex((_, k) => (k === 0 ? null : path[k - 1]) === selParent);
    if (j >= 0) return path[j];
  }
  return container ? path[1] : path[0];
}

/** El clic profundiza al soltar; arrastrar conserva el frame que la persona ya eligió. */
export function pickForDrag(doc: JavDocument, path: string[], selection: string[], deep: boolean, extend: boolean): { id: string; clickTarget?: string } {
  const clicked = pick(doc, path, selection, deep);
  const root = path[0];
  const selectedFrame = !deep && !extend && clicked !== root && selection.includes(root) && doc.pages.some(page => page.children.some(node => node.id === root && node.type === "frame"));
  return selectedFrame ? { id: root, clickTarget: clicked } : { id: clicked };
}

export function newNode(tool: Tool, doc: JavDocument, size: { w: number; h: number } | null): Omit<JavNode, "id"> {
  const v = (name: string, fallback: string) => (doc.variables[name] ? `$${name}` : fallback);
  switch (tool) {
    case "frame":
      return { type: "frame", name: "Frame", width: size?.w ?? 390, height: size?.h ?? 844, fill: v("jav.surface", "#FFFFFF"), children: [] };
    case "rect":
      return { type: "rect", name: "Rectángulo", width: size?.w ?? 120, height: size?.h ?? 80, fill: v("jav.violet.soft", "#ECE9FF"), radius: 8 };
    case "ellipse":
      return { type: "ellipse", name: "Elipse", width: size?.w ?? 96, height: size?.h ?? 96, fill: v("jav.coral", "#FF7A45") };
    default:
      return { type: "text", name: "Texto", text: "Texto Jav", fontSize: 16, color: v("jav.ink", "#14131A"), ...(size ? { width: size.w } : {}) };
  }
}
