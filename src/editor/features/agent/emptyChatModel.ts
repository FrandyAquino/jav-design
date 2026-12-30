/**
 * Modelo puro del chat vacío (spec 009 · A): qué contexto recibirá el agente y qué ideas se ofrecen.
 * Sin React ni store para poder probarlo con `npm test`. El icono viaja como nombre; EmptyChat lo mapea a lucide.
 */
import type { AgentRole } from "../../../core/agents/chat.ts";
import type { GroupMode } from "../../../core/agents/group.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { NODE_TYPE_LABEL, activePage, layerName } from "../../lib/doc.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { trimName } from "../../lib/deletion.ts";

export type EmptyContextKind = "none" | "page-empty" | "page" | "one" | "many" | "unsent";

export function emptyWelcome(role: AgentRole, readOnly: boolean): { title: string; description: string; ideas: AgentRole; mode?: string } {
  if (role === "critic") {
    return { title: "¿Qué revisamos hoy?", description: "El Crítico revisa con capturas y no edita nada.", ideas: role };
  }
  if (readOnly) {
    return {
      title: "¿Qué revisamos hoy?",
      description: "El agente puede analizar el documento y responder preguntas sin editar el lienzo.",
      ideas: "critic",
      mode: "Solo lectura · Sin revisión automática",
    };
  }
  return { title: "¿Qué diseñamos hoy?", description: "Describe lo que necesitas y el agente lo construye en el lienzo.", ideas: role };
}

export interface EmptyContext {
  kind: EmptyContextKind;
  /** Nombre (recortado a 32) de la capa o, con varias, de la primera. */
  name?: string;
  /** Segunda capa de la selección (solo `many`). */
  second?: string;
  /** Tipo en español de la capa (solo `one`). */
  typeLabel?: string;
  /** `one`: la capa es un frame. */
  frame?: boolean;
  /** `many`: nº de capas; `unsent`: nº de capas sin enviar; `page`: nº de elementos de la página. */
  count?: number;
  page?: string;
  /** Elementos raíz de la página activa. */
  elements?: number;
  role: AgentRole;
}

export type EmptyIcon =
  | "Layers" | "Smartphone" | "Shuffle" | "ScanSearch" | "Wand2" | "Paintbrush" | "Component" | "LogIn"
  | "LayoutTemplate" | "Footprints" | "LayoutDashboard" | "SquarePlus" | "Palette" | "Contrast" | "Files"
  | "Settings" | "ShoppingCart" | "UserRound" | "CalendarDays";

export interface EmptySuggestion {
  icon: EmptyIcon;
  title: string;
  description: string;
  prompt: string;
}

// Un solo recorte de nombres en todo el editor (por puntos de código: no parte emojis).
export { trimName };

/** El chip solo pinta dos nombres; el total conserva también los IDs que ya no estén disponibles. */
export function selectionChipContext(doc: JavDocument | null, selection: readonly string[]): { names: string[]; count: number } {
  if (!doc) return { names: [], count: 0 };
  return { names: selection.slice(0, 2).map(id => findResolvedInEditor(doc, id)?.name ?? id), count: selection.length };
}

export function emptyContext(input: { doc: JavDocument | null; pageId: string; selection: string[]; withSelection: boolean; role: AgentRole }): EmptyContext {
  const { doc, pageId, selection, withSelection, role } = input;
  if (!doc) return { kind: "none", role };
  const page = activePage({ doc, pageId });
  const pageName = page?.name ?? "";
  const count = page?.children.length ?? 0;
  // Un ID real existe sin expandir su instancia; solo los internos necesitan resolución para contar.
  const live = selection.filter(id => locateInEditor(doc, id) || findResolvedInEditor(doc, id));
  const base = { page: pageName, elements: count, role };
  if (live.length > 0 && !withSelection) return { kind: "unsent", count: live.length, ...base };
  if (live.length === 1) {
    const n = findResolvedInEditor(doc, live[0]!)!;
    return { kind: "one", name: trimName(layerName(n)), typeLabel: NODE_TYPE_LABEL[n.type], frame: n.type === "frame", ...base };
  }
  if (live.length > 1) return { kind: "many", name: trimName(layerName(findResolvedInEditor(doc, live[0]!)!)), second: trimName(layerName(findResolvedInEditor(doc, live[1]!)!)), count: live.length, ...base };
  return { kind: count === 0 ? "page-empty" : "page", count, ...base };
}

const review = (name: string): EmptySuggestion => ({
  icon: "ScanSearch",
  title: "Revisar y corregir",
  description: "Jerarquía, contraste, espaciado",
  prompt: `Revisa «${name}»: jerarquía, contraste, espaciado y copy. Corrige lo que falle.`,
});

/** Ideas según contexto y modo (spec 009 · A, tabla). El máximo son 4. `seed` rota las ideas de un lienzo vacío. */
export function emptySuggestions(ctx: EmptyContext, role: AgentRole = ctx.role, seed = 0): EmptySuggestion[] {
  const N = ctx.name ?? "";
  const P = ctx.page || "Página 1";
  const K = ctx.count ?? 0;
  if (role === "critic") {
    if (ctx.kind === "one") {
      return [
        { icon: "ScanSearch", title: `Criticar «${N}»`, description: "Con capturas y severidad", prompt: `Critica «${N}» con capturas y ordena los problemas por severidad.` },
        { icon: "Contrast", title: "Contraste y toque", description: "AA y objetivos de 44 px", prompt: `Comprueba contraste AA y tamaños de toque en «${N}».` },
      ];
    }
    if (ctx.kind === "many") {
      return [
        { icon: "ScanSearch", title: "Criticar la selección", description: "Con capturas y severidad", prompt: `Critica las ${K} capas seleccionadas con capturas y ordena los problemas por severidad.` },
        { icon: "Contrast", title: "Contraste y toque", description: "AA y objetivos de 44 px", prompt: `Comprueba contraste AA y tamaños de toque en las ${K} capas seleccionadas.` },
      ];
    }
    return [
      { icon: "ScanSearch", title: "Revisar la página", description: "Problemas por severidad", prompt: `Revisa la página «${P}» y lista los problemas por severidad.` },
      { icon: "Files", title: "Revisar el documento", description: "Todas las páginas", prompt: "Revisa todo el documento y lista los problemas." },
    ];
  }
  if (ctx.kind === "one" && ctx.frame) {
    return [
      { icon: "Layers", title: `Estados de «${N}»`, description: "Vacío, carga y error al lado", prompt: `Añade a «${N}» sus estados vacío, carga y error como frames al lado.` },
      { icon: "Smartphone", title: "Versión móvil", description: "390 px, junto al original", prompt: `Crea la versión móvil (390 px) de «${N}» junto al original.` },
      { icon: "Shuffle", title: "2 variantes", description: "Otra jerarquía, al lado", prompt: `Haz 2 variantes de «${N}» con otra jerarquía visual, al lado del original.` },
      review(N),
    ];
  }
  if (ctx.kind === "one") {
    return [
      { icon: "Wand2", title: `Mejorar «${N}»`, description: "Que encaje con su pantalla", prompt: `Mejora «${N}» para que encaje con el resto de la pantalla.` },
      review(N),
    ];
  }
  if (ctx.kind === "many") {
    return [
      { icon: "Paintbrush", title: "Unificar estilo", description: "Mismos colores, radios y tipografía", prompt: `Unifica el estilo de las ${K} capas seleccionadas: colores, radios y tipografía.` },
      { icon: "Component", title: "Hacer componente", description: "Reutilizable en todo el documento", prompt: "Convierte la selección en un componente reutilizable y sustituye las copias por instancias." },
      { icon: "ScanSearch", title: "Revisar la selección", description: "Jerarquía, contraste, espaciado", prompt: `Revisa las ${K} capas seleccionadas y corrige lo que falle.` },
    ];
  }
  if (ctx.kind === "page" || (ctx.kind === "unsent" && (ctx.elements ?? 0) > 0)) {
    return [
      { icon: "ScanSearch", title: "Revisar la página", description: "Problemas por prioridad", prompt: `Revisa la página «${P}» y lista los problemas por prioridad.` },
      { icon: "SquarePlus", title: "Pantalla nueva", description: "Coherente con las existentes", prompt: `Añade a «${P}» una pantalla de ajustes coherente con las existentes.` },
      { icon: "Smartphone", title: "Versión móvil", description: "De cada pantalla", prompt: `Crea la versión móvil (390 px) de cada pantalla de «${P}».` },
      { icon: "Palette", title: "Pasar a variables", description: "Colores y tipografía", prompt: `Pasa los colores y la tipografía de «${P}» a variables y úsalas.` },
    ];
  }
  // Página vacía, selección sin enviar o sin documento: ideas para empezar de cero, que rotan con `seed`.
  return rotate(FRESH, seed, 4);
}

/** Ideas para un lienzo vacío. Concretas y sin depender de un kit: el agente elige el estilo del documento. */
const FRESH: EmptySuggestion[] = [
  { icon: "LogIn", title: "Login móvil", description: "Con el estilo Jav", prompt: "Diseña una pantalla de login móvil con el estilo Jav." },
  { icon: "LayoutTemplate", title: "Landing de producto", description: "Hero, precios y preguntas", prompt: "Diseña una landing de producto con hero, precios y preguntas frecuentes." },
  { icon: "Footprints", title: "Onboarding", description: "3 pasos para una app de finanzas", prompt: "Diseña un onboarding de 3 pasos para una app de finanzas." },
  { icon: "LayoutDashboard", title: "Dashboard", description: "Tarjetas de métricas y tabla", prompt: "Diseña un dashboard con tarjetas de métricas y una tabla de actividad." },
  { icon: "Settings", title: "Ajustes de cuenta", description: "Perfil, avisos y seguridad", prompt: "Diseña una pantalla de ajustes de cuenta con perfil, notificaciones y seguridad." },
  { icon: "ShoppingCart", title: "Carrito de compra", description: "Resumen y pago en un paso", prompt: "Diseña un carrito de compra móvil con resumen del pedido y pago en un paso." },
  { icon: "UserRound", title: "Perfil público", description: "Avatar, datos y actividad", prompt: "Diseña un perfil público de usuario con avatar, datos clave y actividad reciente." },
  { icon: "CalendarDays", title: "Reservas", description: "Calendario y horas libres", prompt: "Diseña una pantalla de reservas con calendario semanal y horas disponibles." },
];

/** `count` ideas seguidas desde `seed` (en bloques de `count`), dando la vuelta a la lista. */
function rotate<T>(list: readonly T[], seed: number, count: number): T[] {
  const start = ((Math.trunc(seed) * count) % list.length + list.length) % list.length;
  return Array.from({ length: Math.min(count, list.length) }, (_, i) => list[(start + i) % list.length]!);
}

/** Lo que el chat vacío necesita saber del modo grupo del compositor (spec 021): modo, nº de agentes y rondas de crítica. */
export interface EmptyGroup {
  mode: GroupMode;
  count: number;
  /** Rondas de crítica automática que lleva cada agente lanzado desde el editor (D5). */
  rounds: number;
  /** Variantes: el Crítico de variantes puntúa al terminar (`LaunchDraft.judge`). */
  judge?: boolean;
}

/**
 * Línea de modo del chat vacío en modo grupo: el flujo Diseñador → Crítico de un solo agente no describe un lanzamiento
 * en grupo. «Repartir · 3 agentes · 1 ronda de crítica cada uno» / «Lado a lado · 2 agentes · sin crítica automática»;
 * en Variantes con juez, «… · el Crítico puntúa».
 */
export function groupModeLine(g: EmptyGroup): string {
  const mode = g.mode === "split" ? "Repartir" : g.mode === "compare" ? "Lado a lado" : "Variantes";
  const agents = `${g.count} ${g.count === 1 ? "agente" : "agentes"}`;
  const review = g.rounds < 1 ? "sin crítica automática" : `${g.rounds} ${g.rounds === 1 ? "ronda" : "rondas"} de crítica cada uno`;
  const judge = g.mode === "variants" && g.judge ? " · el Crítico puntúa" : "";
  return `${mode} · ${agents} · ${review}${judge}`;
}

/**
 * Descripción bajo «¿Qué diseñamos hoy?» en modo grupo, según el modo. En Variantes no repite lo de «una copia de…»:
 * ya lo dice la ayuda del lanzador, justo debajo.
 */
export function groupDescription(mode: GroupMode): string {
  if (mode === "variants") return "Escribe qué quieres explorar (opcional).";
  return mode === "split"
    ? "Escribe el encargo: cada agente diseña su parte en su propio contenedor, a la vez."
    : "Escribe el encargo: cada agente hace su propia versión en su contenedor, lado a lado.";
}
