import { applyTheme, modesAt } from "./theme.ts";
// Spec 033 · D6/D9: qué iconos pinta un subárbol, para precargar sus glifos antes de exportar.
import type { JavDocument, JavNode, ThemeModes } from "../model/types.ts";
import { iconSetOf, type IconRef } from "./iconSets.ts";
import { expandInstance, MAX_INSTANCE_DEPTH, resolveValue } from "./resolve.ts";

/**
 * Iconos que pinta `roots` (instancias expandidas, overrides y propValues incluidos), sin repetir. Un icono sin
 * nombre (o con una `$var` que no da texto) entra como `{ set, name: "" }`: pinta la reserva de su familia.
 */
export function iconRefsIn(doc: JavDocument, roots: readonly JavNode[]): IconRef[] {
  const seen = new Set<string>();
  const out: IconRef[] = [];
  const add = (node: JavNode, modes: ThemeModes) => {
    let raw: unknown = node.icon;
    if (typeof raw === "string" && raw.startsWith("$")) raw = resolveValue(doc, raw, modes);
    const name = typeof raw === "string" && raw.trim() ? raw : "";
    const set = iconSetOf(node);
    const key = `${set}\n${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ set, name });
  };
  const visit = (node: JavNode, depth: number, modes: ThemeModes) => {
    if (node.type === "instance") {
      // El contenido de un slot entra crudo en la expansión: sus instancias se expanden al visitarlo.
      const expanded = depth <= MAX_INSTANCE_DEPTH ? expandInstance(doc, node) : null;
      if (expanded) visit(expanded, depth + 1, modes);
      return;
    }
    const own = applyTheme(doc, modes, node.theme);
    if (node.type === "icon") add(node, own);
    for (const child of node.children ?? []) visit(child, depth, own);
  };
  for (const root of roots) visit(root, 0, modesAt(doc, root.id));
  return out;
}
