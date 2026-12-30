/**
 * Respuestas del Coordinador (`thread.judge.lead`): responde con un bloque ```json (plan de partes, direcciones de
 * variaciones o correcciones de la revisión). En el chat no se enseña el JSON crudo: se lee aquí y se pinta como
 * lista. Puro y tolerante: un JSON a medias (streaming) es `pending`; uno ilegible deja el texto tal cual.
 */
import { extractJson } from "../../../core/agents/orchestra.ts";
import { oneLine } from "../../../core/model/text.ts";

export type LeadView =
  | { kind: "plan"; decisions: string[]; parts: { name: string; brief: string; criteria: string[] }[] }
  | { kind: "directions"; items: { label: string; brief: string; dims: string[] }[] }
  | { kind: "review"; fixes: { name: string; message: string }[] }
  | { kind: "pending" };

const MAX_ITEMS = 12;
const str = (v: unknown, max: number) => (typeof v === "string" ? oneLine(v, max) : "");
const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, MAX_ITEMS) : []);
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_ITEMS).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Texto fuera de los bloques ``` (lo que el Coordinador escribió alrededor del JSON). */
export function proseOf(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, "").trim();
}

/** null = no hay JSON del Coordinador (se pinta el texto normal). */
export function leadView(text: string): LeadView | null {
  const fence = /```(?:json)?/i.test(text);
  const raw = extractJson(text) as Record<string, unknown> | null;
  if (!raw) return fence ? { kind: "pending" } : null;
  if (Array.isArray(raw.parts)) {
    const parts = list(raw.parts).map((p) => ({ name: str(p.name, 60), brief: str(p.brief, 400), criteria: strs(p.criteria, 160) })).filter((p) => p.name || p.brief);
    if (parts.length) return { kind: "plan", decisions: strs(raw.decisions, 200), parts };
  }
  if (Array.isArray(raw.directions)) {
    const items = list(raw.directions).map((d) => ({ label: str(d.label, 60), brief: str(d.brief, 400), dims: strs(d.dims, 80) })).filter((d) => d.label || d.brief);
    if (items.length) return { kind: "directions", items };
  }
  if ("fixes" in raw) {
    return { kind: "review", fixes: list(raw.fixes).map((f) => ({ name: str(f.name, 40), message: str(f.message, 400) })).filter((f) => f.message) };
  }
  return fence ? { kind: "pending" } : null;
}
