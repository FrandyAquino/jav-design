import { isNoteNode } from "../../../core/model/note.ts";
import { expandInstance } from "../../../core/render/resolve.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, NodeProps } from "../../../core/model/types.ts";
import { isLocked } from "../../lib/doc.ts";

/** ¿El frame puede medir lo que mide su contenido en este eje? Sin nada en el flujo, o con hijas que lo llenan, se quedaría en nada. */
function canHug(doc: JavDocument, node: JavNode, axis: "width" | "height"): boolean {
  const flow = (node.children ?? []).map((n) => (n.type === "instance" ? (expandInstance(doc, n) ?? n) : n)).filter((n) => !n.absolute && n.visible !== false);
  return flow.length > 0 && flow.every((n) => n[axis] !== "fill");
}

/**
 * Doble clic en un tirador, como en Figma: un texto o un auto layout pasa a medir su contenido en los ejes de ese
 * tirador. En un texto, un lateral lo deja en su ancho natural y libera también el alto. Null si no hay nada que cambiar.
 */
export function hugFromHandle(doc: JavDocument, id: string, handle: string): Pick<NodeProps, "width" | "height"> | null {
  if (id.includes("/") || !/^(n|s|e|w|ne|nw|se|sw)$/.test(handle) || isLocked(doc, id)) return null;
  const node = locate(doc, id)?.node;
  if (!node || isNoteNode(node)) return null;
  const text = node.type === "text";
  if (!text && (node.type !== "frame" || (node.layout ?? "none") === "none")) return null;
  const wide = /[ew]/.test(handle), tall = /[ns]/.test(handle) || (text && wide);
  const props: Pick<NodeProps, "width" | "height"> = {};
  if (wide && (node.width ?? "hug") !== "hug" && (text || canHug(doc, node, "width"))) props.width = "hug";
  if (tall && (node.height ?? "hug") !== "hug" && (text || canHug(doc, node, "height"))) props.height = "hug";
  return Object.keys(props).length ? props : null;
}
