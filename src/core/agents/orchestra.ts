/**
 * Orquestador de agentes en paralelo (spec 065). Lógica pura que lee lo que responde el orquestador en sus turnos
 * de solo lectura: el plan de reparto (D2), las direcciones de las variaciones (D4) y la revisión final (D2 · 4).
 *
 * La respuesta es texto de un modelo que leyó el documento: dato hostil. Solo se acepta un objeto JSON con la forma
 * de cada esquema (zod), con topes de longitud y cantidad, en una línea y sin caracteres de control; nunca se
 * ejecuta nada de él. Lo que se usa luego (nombres de parte, etiquetas) pasa además por `cleanPart`.
 */
import { z } from "zod";
import { oneLine } from "../model/text.ts";
import type { Variable } from "../model/types.ts";
import { parseArrange, parsePartWidth, parsePlanBackground, parsePlanTokens, type ArrangeNode } from "./arrange.ts";
import { cleanPart, MAX_GROUP_AGENTS } from "./group.ts";
import type { VariantAxis } from "./variants.ts";

/** Tope de lectura de la respuesta del orquestador (los mensajes del chat no pasan de 20 000). */
export const LEAD_TEXT_MAX = 40_000;
export const BRIEF_MAX = 2_000;
export const CRITERIA_MAX = 12;
export const CRITERION_MAX = 200;
export const DECISIONS_MAX = 12;
export const DECISION_MAX = 300;
export const DIMS_MAX = 8;
export const DIM_MAX = 120;
export const FIX_MAX = 2_000;
/** Turnos de plan (o de direcciones) por lanzamiento: el primero y un reintento con el error. */
export const PLAN_ATTEMPTS = 2;

export interface PlanPart {
  /** Nombre corto de la parte (`cleanPart`): etiqueta del contenedor y de la UI. */
  name: string;
  /** Encargo concreto del agente: qué construir, contenido, límites. */
  brief: string;
  /** Criterios verificables de «terminado». */
  criteria: string[];
  /** Solo en «un solo diseño»: ancho en px dentro de una fila (sin él, llena). */
  width?: number;
}

export interface OrchestraPlan {
  /** Decisiones compartidas (paleta, tipografía, espaciado, tono) que todos deben seguir. */
  decisions: string[];
  parts: PlanPart[];
  /** Nombre del diseño (frame raíz de «un solo diseño»). */
  name?: string;
  /** Cómo se colocan las partes en el frame raíz; índices de `parts`. */
  layout: ArrangeNode;
  background?: string;
  /** Variables nuevas que comparten todos; las que ya existan en el documento no se tocan. */
  tokens: Record<string, Variable>;
}

export interface Direction {
  /** Etiqueta corta (`cleanPart`): nombre del contenedor de la variante. */
  label: string;
  brief: string;
  /** Dimensiones en las que se diferencia (arquetipo, densidad, tipografía…). */
  dims: string[];
}

export interface ReviewFix {
  /** Nombre del agente (uno de los del grupo). */
  name: string;
  message: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const line = (max: number) => z.string().transform((s) => oneLine(s, max));
const lines = (maxItems: number, maxLen: number) =>
  z
    .array(z.unknown())
    .optional()
    .transform((a) => (a ?? []).filter((x): x is string => typeof x === "string").map((s) => oneLine(s, maxLen)).filter(Boolean).slice(0, maxItems));

/** Texto suelto o lista de frases: los modelos alternan las dos formas. */
const prose = (v: unknown): unknown => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(" ") : v);
/** Formas equivalentes de una parte (`title`, `description`, un criterio suelto): pedir el plan otra vez cuesta medio minuto. */
const partInput = (raw: unknown): unknown => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const p = raw as Record<string, unknown>;
  const { criteria } = p;
  return {
    name: p.name ?? p.title ?? p.part, brief: prose(p.brief ?? p.description ?? p.task), width: p.width,
    criteria: Array.isArray(criteria) ? criteria : typeof criteria === "string" ? [criteria] : undefined,
  };
};
const PartSchema = z.preprocess(partInput, z.object({ name: z.string(), brief: line(BRIEF_MAX), criteria: lines(CRITERIA_MAX, CRITERION_MAX), width: z.unknown().optional() }));
const PlanSchema = z.object({
  decisions: lines(DECISIONS_MAX, DECISION_MAX), parts: z.array(z.unknown()).min(1),
  name: z.unknown().optional(), layout: z.unknown().optional(), background: z.unknown().optional(), tokens: z.unknown().optional(),
});
const DirectionSchema = z.object({ label: z.string(), brief: line(BRIEF_MAX), dims: lines(DIMS_MAX, DIM_MAX) });
const DirectionsSchema = z.object({ directions: z.array(z.unknown()).min(1) });
const FixSchema = z.object({ name: z.string(), message: line(FIX_MAX) });
const ReviewSchema = z.object({ fixes: z.array(z.unknown()).optional() });

/**
 * Objeto JSON de una respuesta: el último bloque ```json``` que se pueda leer o, si no hay, el texto entre la
 * primera `{` y la última `}`. null si no hay ninguno.
 */
export function extractJson(text: unknown): unknown {
  if (typeof text !== "string") return null;
  const src = text.slice(0, LEAD_TEXT_MAX);
  const fences = [...src.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/gi)].map((m) => m[1]!).reverse();
  for (const body of fences) {
    const v = tryParse(body);
    if (v !== null) return v;
  }
  const start = src.indexOf("{");
  const end = src.lastIndexOf("}");
  return start >= 0 && end > start ? tryParse(src.slice(start, end + 1)) : null;
}

function tryParse(body: string): unknown {
  try {
    const v: unknown = JSON.parse(body.trim());
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const noJson = "no encontré un objeto JSON en tu respuesta";

/**
 * Plan de reparto: 1…`max` partes con nombre distinto (`cleanPart`), encargo y criterios. Las partes de más se
 * descartan (el orquestador puede usar menos agentes, nunca más).
 */
export function parsePlan(text: unknown, max: number): Parsed<OrchestraPlan> {
  const raw = extractJson(text);
  if (!raw) return { ok: false, error: noJson };
  const plan = PlanSchema.safeParse(raw);
  if (!plan.success) return { ok: false, error: 'el JSON necesita "parts" (lista con al menos una parte)' };
  const limit = Math.max(1, Math.min(MAX_GROUP_AGENTS, Math.floor(max) || 1));
  const parts: PlanPart[] = [];
  const seen = new Set<string>();
  for (const item of plan.data.parts.slice(0, limit)) {
    const p = PartSchema.safeParse(item);
    if (!p.success) return { ok: false, error: 'cada parte necesita "name" y "brief" (texto)' };
    const name = cleanPart(p.data.name);
    if (!name) return { ok: false, error: "una parte no tiene nombre" };
    if (!p.data.brief) return { ok: false, error: `la parte «${name}» no tiene encargo` };
    const key = name.toLocaleLowerCase("es");
    if (seen.has(key)) return { ok: false, error: `hay dos partes con el nombre «${name}»` };
    seen.add(key);
    const width = parsePartWidth(p.data.width);
    parts.push({ name, brief: p.data.brief, criteria: p.data.criteria, ...(width ? { width } : {}) });
  }
  const tokens = parsePlanTokens(plan.data.tokens);
  const background = parsePlanBackground(plan.data.background, tokens);
  const name = typeof plan.data.name === "string" ? cleanPart(plan.data.name) : "";
  return {
    ok: true,
    value: {
      decisions: plan.data.decisions, parts, tokens, layout: parseArrange(plan.data.layout, parts.map((p) => p.name)),
      ...(name ? { name } : {}), ...(background ? { background } : {}),
    },
  };
}

/** Direcciones de las variaciones: exactamente `n` (las de más se descartan), con etiquetas distintas. */
export function parseDirections(text: unknown, n: number): Parsed<Direction[]> {
  const raw = extractJson(text);
  if (!raw) return { ok: false, error: noJson };
  const all = DirectionsSchema.safeParse(raw);
  if (!all.success) return { ok: false, error: 'el JSON necesita "directions" (una lista)' };
  const want = Math.max(1, Math.min(MAX_GROUP_AGENTS, Math.floor(n) || 1));
  if (all.data.directions.length < want) return { ok: false, error: `hacen falta ${want} direcciones y diste ${all.data.directions.length}` };
  const out: Direction[] = [];
  const seen = new Set<string>();
  for (const item of all.data.directions.slice(0, want)) {
    const d = DirectionSchema.safeParse(item);
    if (!d.success) return { ok: false, error: 'cada dirección necesita "label" y "brief" (texto)' };
    const label = cleanPart(d.data.label);
    if (!label || !d.data.brief) return { ok: false, error: "una dirección no tiene etiqueta o encargo" };
    const key = label.toLocaleLowerCase("es");
    if (seen.has(key)) return { ok: false, error: `hay dos direcciones con la etiqueta «${label}»` };
    seen.add(key);
    out.push({ label, brief: d.data.brief, dims: d.data.dims });
  }
  return { ok: true, value: out };
}

/**
 * Revisión final: correcciones para agentes de `names` (una por agente, la última gana). Sin JSON o sin `fixes`
 * válidos = nada que corregir (la revisión no bloquea nada).
 */
export function parseReview(text: unknown, names: readonly string[]): ReviewFix[] {
  const raw = extractJson(text);
  const review = raw ? ReviewSchema.safeParse(raw) : null;
  if (!review?.success) return [];
  const byKey = new Map(names.map((n) => [n.toLocaleLowerCase("es"), n]));
  const out = new Map<string, ReviewFix>();
  for (const item of review.data.fixes ?? []) {
    const f = FixSchema.safeParse(item);
    if (!f.success || !f.data.message) continue;
    const name = byKey.get(oneLine(f.data.name, 40).toLocaleLowerCase("es"));
    if (name) out.set(name, { name, message: f.data.message });
  }
  return [...out.values()];
}

/** Qué varía y qué se conserva en cada eje (D4): lo leen el orquestador y cada variante. */
export const AXIS_RULES: Record<VariantAxis, { label: string; keep: string; change: string; dims: string }> = {
  layout: {
    label: "Layout",
    keep: "la identidad visual (tokens, tipografía, color, radios) y el contenido",
    change: "la disposición, la jerarquía, el agrupado, el arquetipo de layout y el ritmo de espaciado",
    dims: "arquetipo (columna, rejilla, dividido, asimétrico, panel lateral, tarjetas…), jerarquía, densidad, orden del contenido, alineación",
  },
  style: {
    label: "Estilo",
    keep: "la estructura y el contenido",
    change: "la dirección visual: tipografía, paleta, densidad, forma, elevación y tratamiento",
    dims: "tipografía (familia, escala, peso), paleta y contraste, radios y forma, elevación y bordes, densidad, tratamiento de imagen",
  },
  creative: {
    label: "Creativo",
    keep: "el objetivo del frame (qué tiene que conseguir quien lo usa)",
    change: "el concepto: inspiración de otro campo (editorial, señalética, interfaz de juego, instrumento, impresión…), puede replantear estructura, estética e interacción",
    dims: "metáfora o campo de inspiración, estructura, estética, interacción, tono",
  },
};
