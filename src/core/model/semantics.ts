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

const isHeading = (s: StaticSemantic | null) => s !== null && (HEADINGS as readonly string[]).includes(s);

/**
 * Recorrido del árbol efectivo: `expand` sustituye una instancia por su expansión (props, overrides y variante
 * ya aplicados) y `budget` acota el trabajo. Agotar el presupuesto o no poder expandir marca el resultado como
 * incompleto: nunca se afirma algo que no se comprobó.
 */
export const INCOMPLETE = "No se pudo comprobar todo el contenido (demasiadas capas o un componente sin resolver).";
export type Expand = (node: JavNode) => JavNode | null;
interface Walk { left: number; incomplete: boolean; expand?: Expand }
const newWalk = (expand?: Expand): Walk => ({ left: 5000, incomplete: false, expand });

function effective(node: JavNode, walk: Walk): JavNode | null {
  if (node.type !== "instance") return node;
  const expanded = walk.expand?.(node) ?? null;
  if (!expanded) walk.incomplete = true;
  return expanded;
}

/** Hijos que cuentan para la estructura: los grupos no tienen etiqueta propia y se atraviesan; las instancias se expanden. */
function structuralChildren(node: JavNode, walk: Walk): JavNode[] {
  const out: JavNode[] = [];
  for (const raw of node.children ?? []) {
    if (--walk.left < 0) { walk.incomplete = true; break; }
    const child = effective(raw, walk);
    if (!child) continue;
    if (child.type === "group") out.push(...structuralChildren(child, walk));
    else out.push(child);
  }
  return out;
}

function someDescendant(node: JavNode, test: (n: JavNode) => boolean, walk: Walk): boolean {
  for (const raw of node.children ?? []) {
    if (--walk.left < 0) { walk.incomplete = true; return false; }
    const child = effective(raw, walk);
    if (!child) continue;
    if (test(child) || someDescendant(child, test, walk)) return true;
  }
  return false;
}

/**
 * ¿Tendrá nombre accesible un enlace? Cuenta solo lo que se exporta como nombre: texto visible no vacío y
 * imágenes descritas con `alt`. Capas ocultas o decorativas no cuentan; el nombre de la capa, nunca. Bajo el
 * enlace todo enlace interno se omite al exportar, así que los descendientes se resuelven sin su `href`.
 * `"unknown"`: el árbol no se pudo evaluar entero (presupuesto agotado o instancia sin expandir).
 */
export function hasAccessibleText(node: JavNode, opts: { inLink?: boolean; expand?: Expand } = {}): boolean | "unknown" {
  const walk = newWalk(opts.expand);
  const found = textIn(node, walk, opts.inLink ?? false);
  return found ? true : walk.incomplete ? "unknown" : false;
}

function textIn(raw: JavNode, walk: Walk, inLink: boolean): boolean {
  if (--walk.left < 0) { walk.incomplete = true; return false; }
  const node = effective(raw, walk);
  if (!node || node.visible === false) return false;
  const b = semanticBehavior(node, { ignoreLink: inLink });
  if (b.kind === "hidden") return false;
  if (b.kind === "image") return true;
  if (node.type === "text" && (node.text ?? "").trim()) return true;
  return (node.children ?? []).some((c) => textIn(c, walk, true));
}

/** Etiqueta efectiva de un antepasado: los que están bajo un enlace se resuelven sin su `href`, como al exportar. */
function ancestorContext(ancestors: readonly JavNode[]): { tags: (StaticSemantic | null)[]; insideLink: boolean } {
  // `ancestors` va de cerca a lejos: el contexto de enlace se acumula desde el más lejano.
  const out: (StaticSemantic | null)[] = new Array(ancestors.length).fill(null);
  let inLink = false;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const b = semanticBehavior(ancestors[i]!, { ignoreLink: inLink });
    out[i] = b.kind === "tag" ? b.tag : null;
    if (b.kind === "link") inLink = true;
  }
  return { tags: out, insideLink: inLink };
}

/**
 * Advertencias de la capa ya resuelta (`node`, con overrides aplicados) y sus antepasados de cerca a lejos,
 * derivadas del comportamiento efectivo (el mismo resolvedor y contexto de enlace que la exportación).
 * Son avisos: el documento sigue siendo válido y no se «arregla» nada.
 */
export function semanticIssues(node: JavNode, ancestors: readonly JavNode[], expand?: Expand): string[] {
  const issues: string[] = [];
  const { tags, insideLink } = ancestorContext(ancestors);
  const b = semanticBehavior(node, { ignoreLink: insideLink });
  // Descendientes en el mismo contexto: bajo un enlace, los suyos también se omiten.
  const innerTag = (n: JavNode) => { const c = semanticBehavior(n, { ignoreLink: insideLink }); return c.kind === "tag" ? c.tag : null; };
  if (node.semantic !== undefined && !isStaticSemantic(node.semantic) || node.semantic !== undefined && node.type !== "text" && node.type !== "frame") {
    issues.push("Esta etiqueta no se exporta en este tipo de capa.");
  }
  // Un enlace bajo otro se omite al exportar: se avisa y la capa sigue con su alt o etiqueta reales.
  if (insideLink && (node.type === "text" || node.type === "frame") && isSafeHref(node.href)) issues.push("Enlace dentro de otro enlace: se exporta sin este enlace.");
  if (b.kind === "link") {
    const named = hasAccessibleText(node, { expand });
    if (named === false) issues.push("Enlace sin texto visible ni imagen descrita: no tendrá nombre accesible.");
    if (named === "unknown") issues.push(INCOMPLETE);
    if ((node.semantic !== undefined || node.alt !== undefined)) issues.push("Tiene enlace: se exporta como enlace y la etiqueta y el texto alternativo se ignoran.");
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
  const named = isHeading(tag) ? hasAccessibleText(node, { inLink: insideLink, expand }) : true;
  if (named === false) issues.push("Encabezado sin texto.");
  if (named === "unknown") issues.push(INCOMPLETE);
  const walk = newWalk(expand);
  const parentAt = ancestors.findIndex((a) => a.type !== "group");
  const parentTag = parentAt >= 0 ? tags[parentAt] : null;
  if (tag === "li" && parentTag !== "ul" && parentTag !== "ol") issues.push("Un elemento de lista debe estar directamente dentro de una lista.");
  if ((tag === "ul" || tag === "ol") && structuralChildren(node, walk).some((c) => innerTag(c) !== "li")) {
    issues.push("Las capas directas de una lista deberían ser elementos de lista.");
  }
  if ((isHeading(tag) || tag === "p") && someDescendant(node, (n) => innerTag(n) !== null, walk)) {
    issues.push("Un encabezado o párrafo no debería contener otras etiquetas estructurales.");
  }
  if (tags.some((t) => isHeading(t) || t === "p")) {
    issues.push("Está dentro de un encabezado o párrafo.");
  }
  if (walk.incomplete && !issues.includes(INCOMPLETE)) issues.push(INCOMPLETE);
  if (tag === "main" && tags.includes("main")) issues.push("Contenido principal dentro de otro contenido principal.");
  return issues;
}
