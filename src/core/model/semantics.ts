import { isSafeHref } from "./safe.ts";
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

/**
 * Comportamiento exportado de una capa: única fuente de la prioridad enlace > alt > etiqueta que usan los
 * exportadores (core/export/semantics.ts) y las advertencias del inspector. Nunca mira el nombre.
 */
export type SemanticBehavior =
  | { kind: "link"; href: string }
  | { kind: "image"; label: string }
  | { kind: "hidden" }
  | { kind: "tag"; tag: StaticSemantic }
  | { kind: "none" };

export function semanticBehavior(node: JavNode, opts: { ignoreLink?: boolean } = {}): SemanticBehavior {
  if (!opts.ignoreLink && (node.type === "text" || node.type === "frame") && isSafeHref(node.href)) return { kind: "link", href: node.href };
  if (node.alt !== undefined && (node.type === "image" || node.type === "rect" || node.type === "frame")) {
    return node.alt ? { kind: "image", label: node.alt } : { kind: "hidden" };
  }
  if ((node.type === "text" || node.type === "frame") && isStaticSemantic(node.semantic)) return { kind: "tag", tag: node.semantic };
  return { kind: "none" };
}

/** Etiqueta estructural que de verdad se exporta (un enlace o un alt la anulan). */
const tagOf = (node: JavNode): StaticSemantic | null => {
  const b = semanticBehavior(node);
  return b.kind === "tag" ? b.tag : null;
};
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
 * ¿Tendrá nombre accesible un enlace? Cuenta solo lo que se exporta como nombre: texto visible no vacío y
 * imágenes descritas con `alt`. Capas ocultas o decorativas no cuentan; el nombre de la capa, nunca.
 */
export function hasAccessibleText(node: JavNode, budget = { left: 5000 }): boolean {
  if (--budget.left < 0 || node.visible === false) return false;
  const b = semanticBehavior(node);
  if (b.kind === "hidden") return false;
  if (b.kind === "image") return true;
  if (node.type === "text" && (node.text ?? "").trim()) return true;
  return (node.children ?? []).some((c) => hasAccessibleText(c, budget));
}

/**
 * Advertencias de la capa ya resuelta (`node`, con overrides aplicados) y sus antepasados de cerca a lejos,
 * derivadas del comportamiento efectivo. Son avisos: el documento sigue siendo válido y no se «arregla» nada.
 */
export function semanticIssues(node: JavNode, ancestors: readonly JavNode[]): string[] {
  const issues: string[] = [];
  const b = semanticBehavior(node);
  const insideLink = ancestors.some((a) => semanticBehavior(a).kind === "link");
  if (node.semantic !== undefined && !isStaticSemantic(node.semantic) || node.semantic !== undefined && node.type !== "text" && node.type !== "frame") {
    issues.push("Esta etiqueta no se exporta en este tipo de capa.");
  }
  if (b.kind === "link") {
    if (insideLink) issues.push("Enlace dentro de otro enlace: se exporta sin este enlace.");
    else if (!hasAccessibleText(node)) issues.push("Enlace sin texto visible ni imagen descrita: no tendrá nombre accesible.");
    if (node.semantic !== undefined || node.alt !== undefined) issues.push("Tiene enlace: se exporta como enlace y la etiqueta y el texto alternativo se ignoran.");
    return issues;
  }
  if (b.kind === "image" || b.kind === "hidden") {
    if (isStaticSemantic(node.semantic) && node.type === "frame") issues.push("El texto alternativo tiene prioridad: el frame se exporta como imagen.");
    if (node.type === "frame" && (node.children?.length ?? 0) > 0) {
      issues.push(b.kind === "image" ? "Como imagen, el contenido de sus capas queda oculto a los lectores de pantalla." : "Decorativo: el frame y sus capas quedan ocultos a los lectores de pantalla.");
    }
    return issues;
  }
  if (node.type === "image") issues.push("Sin texto alternativo: se exporta como antes, sin descripción verificada. Descríbela o márcala como decorativa.");
  if (b.kind !== "tag") return issues;
  const tag = b.tag;
  if (isHeading(tag) && !hasAccessibleText(node)) issues.push("Encabezado sin texto.");
  const parent = ancestors.find((a) => a.type !== "group");
  const parentTag = parent ? tagOf(parent) : null;
  if (tag === "li" && parentTag !== "ul" && parentTag !== "ol") issues.push("Un elemento de lista debe estar directamente dentro de una lista.");
  if ((tag === "ul" || tag === "ol") && structuralChildren(node).some((c) => tagOf(c) !== "li")) {
    issues.push("Las capas directas de una lista deberían ser elementos de lista.");
  }
  if ((isHeading(tag) || tag === "p") && someDescendant(node, (n) => tagOf(n) !== null)) {
    issues.push("Un encabezado o párrafo no debería contener otras etiquetas estructurales.");
  }
  if (ancestors.some((a) => { const t = tagOf(a); return isHeading(t) || t === "p"; })) {
    issues.push("Está dentro de un encabezado o párrafo.");
  }
  if (tag === "main" && ancestors.some((a) => tagOf(a) === "main")) issues.push("Contenido principal dentro de otro contenido principal.");
  return issues;
}
