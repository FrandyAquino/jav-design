import { INCOMPLETE, SEMANTIC_LABEL, semanticIssues, semanticSupport, HEADINGS, LANDMARKS, isStaticSemantic } from "../../../core/model/semantics.ts";
import type { JavDocument, JavNode, StaticSemantic } from "../../../core/model/types.ts";
import { expandInstance, MAX_INSTANCE_DEPTH } from "../../../core/render/resolve.ts";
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

/**
 * ¿La expansión de `inst` será completa? Recorre por su cuenta (acotado) las referencias que la expansión podría
 * seguir —`ref`, valores de intercambio y defaults de intercambio— y responde que no ante profundidad mayor que
 * `MAX_INSTANCE_DEPTH`, ciclo, componente ausente o demasiadas capas. Así un árbol recortado por los topes del
 * resolvedor (que deja huecos inertes) nunca se toma como completo.
 */
export function expansionComplete(doc: JavDocument, inst: JavNode, maxNodes = 5000): boolean {
  let left = maxNodes;
  const reusable = (id: unknown) => {
    if (typeof id !== "string") return null;
    const n = locateInEditor(doc, id)?.node;
    return n?.reusable ? n : null;
  };
  const refsOf = (n: JavNode): unknown[] => [n.ref, ...Object.values(n.propValues ?? {})];
  const instance = (n: JavNode, depth: number, chain: Set<string>): boolean => {
    if (depth > MAX_INSTANCE_DEPTH) return false;
    const comp = reusable(n.ref);
    if (!comp || chain.has(comp.id)) return false;
    const swaps = (comp.componentProps ?? []).filter((p) => p.type === "swap").map((p) => p.default);
    const extra = [...refsOf(n).slice(1), ...swaps].map(reusable).filter((c): c is JavNode => c !== null && c.id !== comp.id);
    chain.add(comp.id);
    const ok = tree(comp, depth, chain) && extra.every((c) => !chain.has(c.id) && instance({ id: "", type: "instance", ref: c.id }, depth + 1, chain));
    chain.delete(comp.id);
    return ok;
  };
  const tree = (n: JavNode, depth: number, chain: Set<string>): boolean => {
    for (const c of n.children ?? []) {
      if (--left < 0) return false;
      if (c.type === "instance" ? !instance(c, depth + 1, chain) : !tree(c, depth, chain)) return false;
    }
    return true;
  };
  return instance(inst, 0, new Set());
}

function issuesOf(doc: JavDocument, id: string, node: JavNode): string[] {
  const expand = (n: JavNode) => (expansionComplete(doc, n) ? expandInstance(doc, n) : null);
  const issues = semanticIssues(node, ancestorsOf(doc, id), expand);
  // Code Connect (U12): con semántica explícita la exportación conserva el componente generado, no el del repo.
  if (!id.includes("/") && (node.semantic !== undefined || node.alt !== undefined || node.href !== undefined)) {
    const owner = [locateInEditor(doc, id)?.node, ...ancestorsOf(doc, id)].find((n) => n?.reusable && n.codeConnect);
    if (owner) issues.push("Code Connect: con semántica, texto alternativo o enlace, se exporta el componente generado en lugar del del repositorio.");
  }
  // La propia selección viene de una expansión: si pudo quedar recortada, nada de lo dicho es definitivo.
  const root = locateInEditor(doc, id.split("/")[0]!)?.node;
  if (root?.type !== "instance" || expansionComplete(doc, root)) return issues;
  // Se retiran las afirmaciones que dependen del contenido (podría faltar) y se dice que es incompleto.
  const content = /nombre accesible|sin texto|elementos de lista|no debería contener/;
  return [...issues.filter((i) => !content.test(i) && i !== INCOMPLETE), INCOMPLETE];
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
  const issues = nodes.length === 1 ? issuesOf(doc, ids[0]!, nodes[0]!) : [];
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
