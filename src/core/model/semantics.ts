import { STATIC_SEMANTICS, type JavNode, type NodeType, type StaticSemantic } from "./types.ts";

/**
 * U12 · Semántica explícita: qué ofrece el inspector por tipo de capa y qué advertencias honestas se muestran.
 * Solo lee `semantic`, `alt` y `href`; nunca deduce nada del nombre de la capa. Botón y enlace tienen contrato
 * aparte (docs/specs/067-contrato-boton-enlace.md) y aquí no se ofrecen.
 */

export const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const satisfies readonly StaticSemantic[];
export const LANDMARKS = ["header", "nav", "main", "footer", "section", "article", "aside"] as const satisfies readonly StaticSemantic[];
const TEXT_SEMANTICS: readonly StaticSemantic[] = ["p", ...HEADINGS, "li"];
const SEMANTIC_SET: ReadonlySet<string> = new Set(STATIC_SEMANTICS);

export const SEMANTIC_LABEL: Record<StaticSemantic, string> = {
  h1: "Encabezado 1", h2: "Encabezado 2", h3: "Encabezado 3", h4: "Encabezado 4", h5: "Encabezado 5", h6: "Encabezado 6",
  header: "Cabecera", nav: "Navegación", main: "Contenido principal", footer: "Pie", section: "Sección", article: "Artículo",
  aside: "Complementario", ul: "Lista", ol: "Lista numerada", li: "Elemento de lista", p: "Párrafo",
};

/** Qué admite un tipo: etiquetas estructurales (texto y frame) y/o texto alternativo (imagen, rectángulo, frame). */
export function semanticSupport(type: NodeType | string): { semantics: readonly StaticSemantic[]; alt: boolean } {
  if (type === "frame") return { semantics: STATIC_SEMANTICS, alt: true };
  if (type === "text") return { semantics: TEXT_SEMANTICS, alt: false };
  if (type === "image" || type === "rect") return { semantics: [], alt: true };
  return { semantics: [], alt: false };
}

export const isStaticSemantic = (value: unknown): value is StaticSemantic => typeof value === "string" && SEMANTIC_SET.has(value);

/** Etiqueta estructural efectiva (ignora la que el tipo no exporta, igual que los exportadores). */
const tagOf = (node: JavNode): StaticSemantic | null =>
  (node.type === "text" || node.type === "frame") && isStaticSemantic(node.semantic) ? node.semantic : null;

const isHeading = (s: StaticSemantic | null) => s !== null && (HEADINGS as readonly string[]).includes(s);

/** Hijos que cuentan para la estructura: los grupos no tienen etiqueta propia y se atraviesan. */
function structuralChildren(node: JavNode): JavNode[] {
  const out: JavNode[] = [];
  for (const child of node.children ?? []) {
    if (child.type === "group") out.push(...structuralChildren(child));
    else out.push(child);
  }
  return out;
}

function someDescendant(node: JavNode, test: (n: JavNode) => boolean, budget = { left: 5000 }): boolean {
  for (const child of node.children ?? []) {
    if (--budget.left < 0) return false;
    if (test(child) || someDescendant(child, test, budget)) return true;
  }
  return false;
}

/**
 * Advertencias de la capa ya resuelta (`node`, con overrides aplicados) y sus antepasados de cerca a lejos.
 * Son avisos: el documento sigue siendo válido y la exportación hace lo descrito, sin «arreglar» nada.
 */
export function semanticIssues(node: JavNode, ancestors: readonly JavNode[]): string[] {
  const issues: string[] = [];
  const tag = tagOf(node);
  const linked = (node.type === "text" || node.type === "frame") && typeof node.href === "string" && node.href !== "";
  if (node.semantic !== undefined && !tag) issues.push("Esta etiqueta no se exporta en este tipo de capa.");
  if (linked && (tag || node.alt !== undefined)) issues.push("Tiene enlace: se exporta como enlace y la semántica se ignora.");
  if (tag && node.alt !== undefined && node.type === "frame") issues.push("El texto alternativo tiene prioridad: el frame se exporta como imagen.");
  if (node.alt !== undefined && node.type === "frame" && (node.children?.length ?? 0) > 0) {
    issues.push("Como imagen, el contenido de sus capas queda oculto a los lectores de pantalla.");
  }
  if (node.type === "image" && node.alt === undefined) {
    issues.push("Sin texto alternativo: se exporta como antes, sin descripción verificada. Descríbela o márcala como decorativa.");
  }
  if (isHeading(tag) && node.type === "text" && !(node.text ?? "").trim()) issues.push("Encabezado sin texto.");
  const parent = ancestors.find((a) => a.type !== "group");
  const parentTag = parent ? tagOf(parent) : null;
  if (tag === "li" && parentTag !== "ul" && parentTag !== "ol") issues.push("Un elemento de lista debe estar directamente dentro de una lista.");
  if ((tag === "ul" || tag === "ol") && structuralChildren(node).some((c) => tagOf(c) !== "li")) {
    issues.push("Las capas directas de una lista deberían ser elementos de lista.");
  }
  if ((isHeading(tag) || tag === "p") && someDescendant(node, (n) => tagOf(n) !== null)) {
    issues.push("Un encabezado o párrafo no debería contener otras etiquetas estructurales.");
  }
  if (tag && ancestors.some((a) => { const t = tagOf(a); return isHeading(t) || t === "p"; })) {
    issues.push("Está dentro de un encabezado o párrafo.");
  }
  if (tag === "main" && ancestors.some((a) => tagOf(a) === "main")) issues.push("Contenido principal dentro de otro contenido principal.");
  return issues;
}
