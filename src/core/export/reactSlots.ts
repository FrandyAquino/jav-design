// Slots en la exportación React (spec 030 · D5): nombres de las props de slot y camino del componente al slot.
import { applyTheme } from "../render/theme.ts";
import { linkOf } from "./exportHtml.ts";
import type { SlotInfo } from "../model/slots.ts";
import type { JavDocument, JavNode, ThemeModes } from "../model/types.ts";

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Nombres que una prop de slot nunca puede tomar: palabras reservadas de JS/TS (rompen la desestructuración),
 * `children` y `className` (las pone el exportador) y `key`/`ref` (React no las pasa al componente).
 */
const RESERVED = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "enum", "export",
  "extends", "false", "finally", "for", "function", "if", "import", "in", "instanceof", "new", "null", "return", "super",
  "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with", "yield", "let", "static", "implements",
  "interface", "package", "private", "protected", "public", "await", "arguments", "eval", "undefined", "NaN", "Infinity",
  "children", "className", "key", "ref",
]);

/**
 * Prop de cada slot (id del frame slot → nombre). Un slot → `children`; varios → `camel(nombre ?? id)` si es un
 * identificador libre y no reservado; si no, con sufijo `Slot` y luego `Slot2`, `Slot3`… `taken` son las props ya
 * usadas (las de texto); se amplía con las nuevas.
 */
export function slotPropNames(slots: readonly SlotInfo[], taken: Set<string>, camel: (s: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  if (slots.length === 1) {
    out.set(slots[0].id, "children");
    taken.add("children");
    return out;
  }
  for (const slot of slots) {
    const raw = camel(slot.name || slot.id);
    const base = IDENTIFIER.test(raw) ? raw : "slot";
    const free = (s: string) => !taken.has(s) && !RESERVED.has(s);
    let prop = free(base) ? base : `${base}Slot`;
    for (let i = 2; !free(prop); i++) prop = `${base}Slot${i}`;
    taken.add(prop);
    out.set(slot.id, prop);
  }
  return out;
}

/** Camino del componente al frame `slotId` (ambos incluidos), o null si no está dentro. */
export function pathToSlot(comp: JavNode, slotId: string): JavNode[] | null {
  if (comp.id === slotId) return [comp];
  for (const child of comp.children ?? []) {
    const rest = pathToSlot(child, slotId);
    if (rest) return [comp, ...rest];
  }
  return null;
}

/**
 * Lo que el contenido de un slot hereda de su sitio en el componente: los modos (los de la instancia ⊕ el
 * `theme` del componente ⊕ el de cada frame hasta el slot, como se pinta), el frame slot (su layout manda
 * sobre el contenido) y si algún frame del camino es un enlace (un `<a>` no puede ir dentro de otro).
 */
export function slotSite(doc: JavDocument, path: readonly JavNode[], modes: ThemeModes): { slot: JavNode; modes: ThemeModes; inLink: boolean } {
  const m = path.reduce((acc, n) => applyTheme(doc, acc, n.theme), modes);
  return { slot: path[path.length - 1], modes: m, inLink: path.some((n) => linkOf(n) !== null) };
}
