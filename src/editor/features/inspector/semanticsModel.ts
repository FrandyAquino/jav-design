import { SEMANTIC_LABEL, semanticIssues, semanticSupport, HEADINGS, LANDMARKS, isStaticSemantic } from "../../../core/model/semantics.ts";
import type { JavDocument, JavNode, StaticSemantic } from "../../../core/model/types.ts";
import { expandInstance } from "../../../core/render/resolve.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";

/** U12 · estado del inspector de semántica para una o varias capas. Solo campos explícitos; nunca el nombre. */

export const NONE = "none";
export const MIXED_VALUE = "mixed";
export type SemanticChoice = StaticSemantic | typeof NONE;
export type AltMode = "unset" | "described" | "decorative";

export interface SemanticsState {
  ids: string[];
  /** Etiquetas que admiten todas las capas elegidas (intersección). Vacía = no se ofrece el selector. */
  options: StaticSemantic[];
  /** Valor común, `null` si difiere entre capas. */
  semantic: SemanticChoice | null;
  /** Todas admiten texto alternativo. */
  alt: boolean;
  altMode: AltMode | null;
  altText: string | null;
  /** Capas que no admiten nada de esto (grupos, iconos, vectores…). */
  unsupported: number;
  issues: string[];
  /** Alguna capa es interna de instancia: quitar el campo borra el override y vuelve al valor del componente. */
  inInstance: boolean;
}

/** Mismo tope que `alt` en schema.ts. */
export const MAX_ALT = 256;

function ancestorsOf(doc: JavDocument, id: string): JavNode[] {
  const rootId = id.split("/")[0]!;
  const chain: JavNode[] = [];
  if (id.includes("/")) {
    const root = findResolvedInEditor(doc, rootId);
    const path: JavNode[] = [];
    const dfs = (node: JavNode): boolean => {
      for (const child of node.children ?? []) {
        if (child.id === id) return true;
        path.push(child);
        if (dfs(child)) return true;
        path.pop();
      }
      return false;
    };
    if (root && dfs(root)) chain.push(...path.reverse(), root);
  }
  let parent = locateInEditor(doc, rootId)?.parent ?? null;
  for (let guard = 0; parent && guard < 256; guard++) {
    chain.push(parent);
    parent = locateInEditor(doc, parent.id)?.parent ?? null;
  }
  return chain;
}

export function semanticsState(doc: JavDocument, selected: readonly string[]): SemanticsState {
  const ids: string[] = [];
  const nodes: JavNode[] = [];
  let options: StaticSemantic[] | null = null;
  let alt = true;
  let unsupported = 0;
  for (const id of selected) {
    const node = findResolvedInEditor(doc, id);
    if (!node) continue;
    const support = semanticSupport(node.type);
    if (!support.semantics.length && !support.alt) { unsupported++; continue; }
    ids.push(id);
    nodes.push(node);
    options = options === null ? [...support.semantics] : options.filter((s) => support.semantics.includes(s));
    alt &&= support.alt;
  }
  if (!nodes.length) alt = false;
  const shared = <T,>(pick: (n: JavNode) => T): T | null => nodes.length && nodes.every((n) => pick(n) === pick(nodes[0]!)) ? pick(nodes[0]!) : null;
  const semantic = shared((n) => (isStaticSemantic(n.semantic) ? n.semantic : NONE) as SemanticChoice);
  const altMode = shared((n): AltMode => (n.alt === undefined ? "unset" : n.alt === "" ? "decorative" : "described"));
  const altText = shared((n) => n.alt ?? "");
  const issues = nodes.length === 1 ? semanticIssues(nodes[0]!, ancestorsOf(doc, ids[0]!), (n) => expandInstance(doc, n)) : [];
  return { ids, options: options ?? [], semantic, alt, altMode, altText, unsupported, issues, inInstance: ids.some((id) => id.includes("/")) };
}

/** Opciones del selector agrupadas; un valor actual que el tipo ya no ofrece se muestra igual para no esconderlo. */
export function semanticOptions(state: SemanticsState): { value: SemanticChoice; label: string }[] {
  const order: StaticSemantic[] = [...HEADINGS, ...LANDMARKS, "p", "ul", "ol", "li"];
  const values = order.filter((s) => state.options.includes(s));
  if (state.semantic && state.semantic !== NONE && !values.includes(state.semantic)) values.push(state.semantic);
  return [{ value: NONE, label: "Sin etiqueta" }, ...values.map((s) => ({ value: s, label: `${SEMANTIC_LABEL[s]} · ${s}` }))];
}

/** Props del lote: `null` quita el campo y la exportación vuelve a su representación por defecto. */
export const semanticPatch = (choice: SemanticChoice): { semantic: StaticSemantic | null } => ({ semantic: choice === NONE ? null : choice });

export function altPatch(mode: AltMode, text: string): { alt: string | null } | null {
  if (mode === "unset") return { alt: null };
  if (mode === "decorative") return { alt: "" };
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\s]+/g, " ").trim().slice(0, MAX_ALT);
  return clean ? { alt: clean } : null;
}
