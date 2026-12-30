import { expandInstance } from "../render/resolve.ts";
import { TEXT_RUN_LIMITS, type TextRun } from "./textRuns.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

/**
 * U9 · tope de tramos del texto RESUELTO de las instancias (props y overrides de solo texto remapean los tramos del
 * componente y cortar un enlace puede añadir uno). Usa el resolvedor común (`expandInstance`), sin reglas propias.
 * Solo hay riesgo si algún `textRuns` del documento está cerca del tope (cada remapeo añade como mucho un tramo y
 * la cadena de instancias es acotada); un documento normal no expande nada.
 */
const RISK = TEXT_RUN_LIMITS.max - 64;

function risky(doc: JavDocument): boolean {
  let hit = false;
  const runsOf = (v: unknown) => Array.isArray(v) && v.length >= RISK;
  for (const page of doc.pages) {
    walk(page.children, (n: JavNode) => {
      if (hit) return false;
      if (runsOf(n.textRuns) || Object.values(n.overrides ?? {}).some((p) => runsOf((p as { textRuns?: TextRun[] }).textRuns))) hit = true;
    });
    if (hit) return true;
  }
  return false;
}

/** Capas de texto resueltas por encima del tope: instancia, clave de override (ruta bajo la instancia) y texto. */
export function overCapLayers(doc: JavDocument): { instance: string; key: string; text: string }[] {
  if (!risky(doc)) return [];
  const out: { instance: string; key: string; text: string }[] = [];
  for (const page of doc.pages) {
    walk(page.children, (n: JavNode) => {
      if (n.type !== "instance") return;
      const expanded = expandInstance(doc, n);
      if (!expanded) return;
      const prefix = `${n.id}/`;
      walk([expanded], (k: JavNode) => {
        if (k.type === "text" && (k.textRuns?.length ?? 0) > TEXT_RUN_LIMITS.max && k.id.startsWith(prefix)) out.push({ instance: n.id, key: k.id.slice(prefix.length), text: k.text ?? "" });
      });
    });
  }
  return out;
}

/** Problema para un lote o una validación: el primer texto resuelto por encima del tope. */
export function effectiveTextRunsProblem(doc: JavDocument): string | null {
  const [first] = overCapLayers(doc);
  return first ? `${first.instance}/${first.key}: textRuns: máximo ${TEXT_RUN_LIMITS.max} tramos en el texto resuelto de la instancia (el formato del componente remapeado a su texto los supera); quita formato en el componente o cambia el texto de la instancia` : null;
}
