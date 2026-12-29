import type { JavDocument, JavNode } from "../model/types.ts";
import { foldText } from "../model/text.ts";
import { ARC_SECTIONS, arcSection } from "./arc/manifest.ts";

/** Categoría de una librería arbitraria sin metadatos. */
export const UNCATEGORIZED = { id: "sin-categoria", name: "Sin categoría" } as const;

export type ComponentCategory = { id: string; name: string };
export type CategorizedComponent = { node: JavNode; category: ComponentCategory };

/**
 * Componentes del documento con su categoría. Solo el manifiesto ligero de Arc (ids y nombres de sección)
 * aporta categorías: nunca se importa el catálogo de nodos para clasificar.
 */
export function categorizeComponents(doc: JavDocument): CategorizedComponent[] {
  const out: CategorizedComponent[] = [];
  const visit = (node: JavNode, category: ComponentCategory) => {
    if (node.reusable) out.push({ node, category });
    for (const child of node.children ?? []) visit(child, category);
  };
  for (const page of doc.pages) {
    for (const root of page.children) {
      const section = arcSection(root);
      visit(root, section ? { id: section.id, name: section.name } : UNCATEGORIZED);
    }
  }
  return out;
}

/** Categorías presentes, en el orden del manifiesto y «Sin categoría» al final. */
export function presentCategories(items: readonly CategorizedComponent[]): (ComponentCategory & { count: number })[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.category.id, (counts.get(item.category.id) ?? 0) + 1);
  const order: ComponentCategory[] = [...ARC_SECTIONS.map((s) => ({ id: s.id, name: s.name })), UNCATEGORIZED];
  return order.filter((c) => counts.has(c.id)).map((c) => ({ ...c, count: counts.get(c.id)! }));
}

/**
 * Sinónimos español/inglés. Son datos de búsqueda, sin ranking ni inferencia: una palabra de la consulta
 * coincide si aparece en el texto o si aparece alguno de los términos de su grupo.
 */
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ["boton", "button", "btn", "cta"],
  ["principal", "primary", "primario"],
  ["secundario", "secondary"],
  ["reserva", "booking", "book", "cita", "appointment", "agenda", "schedule"],
  ["calendario", "calendar", "fecha", "date"],
  ["tarjeta", "card"],
  ["formulario", "form", "campo", "field", "input", "entrada"],
  ["grafica", "grafico", "chart", "graph"],
  ["tabla", "table"],
  ["navegacion", "nav", "navbar", "menu"],
  ["dialogo", "dialog", "modal"],
  ["avatar", "perfil", "profile", "usuario", "user"],
  ["insignia", "badge", "chip", "etiqueta", "tag"],
  ["interruptor", "switch", "toggle"],
  ["casilla", "checkbox"],
  ["buscar", "busqueda", "search"],
  ["precio", "precios", "pricing"],
  ["aviso", "alert", "alerta", "toast", "notificacion", "notification"],
  ["encabezado", "cabecera", "header", "hero"],
  ["pie", "footer"],
  ["pestanas", "tabs"],
  ["desplegable", "selector", "select", "dropdown"],
  ["deslizador", "slider", "rango", "range"],
  ["progreso", "progress"],
  ["mensaje", "message", "chat"],
  ["acceso", "login", "signin", "sesion"],
  ["icono", "icon"],
  ["grupo", "group"],
  ["copiar", "copy"],
  ["pagina", "page"],
  ["sitio", "site", "web"],
];

const groupsByTerm = new Map<string, readonly string[][]>();
for (const group of ALIAS_GROUPS) for (const term of group) groupsByTerm.set(term, [...(groupsByTerm.get(term) ?? []), [...group]]);

/** Términos equivalentes a una palabra ya normalizada (incluida ella misma). */
export function aliasTerms(word: string): string[] {
  const out = new Set([word]);
  for (const group of groupsByTerm.get(word) ?? []) for (const term of group) out.add(term);
  return [...out];
}

/** Coincidencia con alias: todas las palabras deben aparecer, cada una o un sinónimo suyo. Consulta vacía = true. */
export function matchesWithAliases(text: string, query: string): boolean {
  const words = foldText(query).split(/[\s\-_/]+/).filter(Boolean);
  if (!words.length) return true;
  const hay = foldText(text);
  return words.every((w) => aliasTerms(w).some((term) => hay.includes(term)));
}

/** Texto que se busca de un componente: nombre visible, id y nombre de su categoría. */
export function searchTextOf(item: CategorizedComponent): string {
  return `${item.node.name ?? ""} ${item.node.id} ${item.category.name}`;
}

/**
 * Resultados del panel: lo visible en la categoría elegida y cuántos coinciden en todas. «Nada coincide»
 * depende solo de `matchesAll`; una categoría vacía muestra su propio aviso sin ocultar el filtro.
 */
export function discoveryResults(items: readonly CategorizedComponent[], category: string, query: string, all = "todas") {
  const matching = items.filter((c) => matchesWithAliases(searchTextOf(c), query));
  const shown = category === all ? matching : matching.filter((c) => c.category.id === category);
  return { shown, matchesAll: matching.length, elsewhere: matching.length - shown.length };
}
