import { newId } from "../../core/model/id.ts";
import { isNoteNode } from "../../core/model/note.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import { isLocked } from "../lib/doc.ts";
import { readableInk } from "./readableInk.ts";
import { sendAndSelect } from "./selectCopies.ts";
import { useEditor } from "./store.ts";
import { viewCenter } from "./viewArea.ts";

/** Texto más largo que esto se pega con ancho fijo, para que salte de línea en vez de salirse del lienzo. */
const WRAP_CHARS = 60;
const WRAP_WIDTH = 480;
/** Tope de un pegado: un archivo entero en el portapapeles no es una capa de texto. */
export const MAX_PASTED_TEXT = 20_000;

/** Texto del portapapeles listo para una capa: saltos normalizados y sin caracteres de control. Vacío si no hay nada. */
export const cleanPastedText = (raw: string): string =>
  // eslint-disable-next-line no-control-regex
  raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/^\s*\n|\s+$/g, "").slice(0, MAX_PASTED_TEXT);

/** Pega texto suelto como capa: dentro del frame elegido o, si no, en el centro de lo que se ve. False si no había texto. */
export function pasteText(raw: string): boolean {
  const state = useEditor.getState();
  const text = cleanPastedText(raw);
  if (!text || !state.doc) return false;
  const chosen = state.selection.length === 1 ? locate(state.doc, state.selection[0]!)?.node : undefined;
  const parent = chosen?.type === "frame" && !chosen.web && !isNoteNode(chosen) && !isLocked(state.doc, chosen.id) ? chosen : null;
  const lines = text.split("\n");
  const longest = Math.max(...lines.map((line) => line.length));
  const wraps = longest > WRAP_CHARS;
  const width = wraps ? WRAP_WIDTH : longest * 8;
  const at = viewCenter();
  const place = !parent ? { x: Math.round(at.x - width / 2), y: Math.round(at.y - lines.length * 12) } : (parent.layout ?? "none") === "none" ? { x: 24, y: 24 } : {};
  const id = newId(collectIds(state.doc));
  const node = { id, type: "text", name: text.split("\n")[0]!.slice(0, 40), text, fontSize: 16, color: readableInk(state.doc, parent?.id ?? null), ...place, ...(wraps ? { width: parent && (parent.layout ?? "none") !== "none" ? "fill" : WRAP_WIDTH } : {}) };
  void sendAndSelect([{ op: "insert", parent: parent?.id ?? null, page: state.pageId, node, as: "pegado" }], "Pegar texto");
  return true;
}
