import { z } from "zod";
import { oneLine } from "../model/text.ts";

/**
 * Veredicto del Crítico del chat. El Crítico termina su respuesta con un bloque ```json con puntuaciones por
 * criterio, hallazgos y veredicto; quien decide si el diseño queda aprobado es el servidor (`judgeCritique`): el
 * `verdict` del modelo nunca basta para aprobar, pero un CAMBIOS sí lo impide. Los campos se leen uno a uno (un
 * hallazgo raro se descarta o baja a «baja», no tira el bloque). Sin bloque válido (hilos antiguos, modelo que no
 * siguió el formato) solo aprueba una línea exacta `VEREDICTO: APROBADO`, sin un `VEREDICTO: CAMBIOS` posterior ni
 * hallazgos [alta]/[media] en línea de lista; por eso el turno del Crítico pide también esa línea final. El texto del Crítico es dato: se acota antes de leerlo, se recorre sin regex
 * con retroceso y nada de él se ejecuta.
 */

export const CRITERIA = ["funciona", "jerarquia", "layout", "tipografia", "color", "consistencia", "ux", "pulido"] as const;
export type Criterion = (typeof CRITERIA)[number];

export const SEVERITIES = ["alta", "media", "baja"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Nota mínima de cada criterio para aprobar. */
export const MIN_SCORE = 7;
/** Severidades que bloquean la aprobación. */
export const BLOCKING: readonly Severity[] = ["alta", "media"];
/** Hallazgos que se conservan (los más graves primero). */
export const MAX_FINDINGS = 40;
/** Texto del Crítico que se examina (por el final, donde va el bloque). */
export const CRITIQUE_SCAN_MAX = 64_000;
export const FIELD_MAX = { node: 128, problem: 400, fix: 400 } as const;
/** Tope del listado que recibe el turno de corrección. */
export const FINDINGS_RENDER_MAX = 6_000;

export interface CritiqueFinding {
  severity: Severity;
  node: string;
  problem: string;
  fix: string;
}

export interface Critique {
  scores: Record<Criterion, number>;
  findings: CritiqueFinding[];
  /** Lo que opina el modelo; no decide. */
  verdict: "APROBADO" | "CAMBIOS";
}

export type CritiqueJudgement =
  | { kind: "structured"; critique: Critique; approved: boolean }
  /** `missing`: no hay bloque · `invalid`: hay bloque pero no se pudo leer. */
  | { kind: "legacy"; approved: boolean; reason: "missing" | "invalid" };

/**
 * Notas: número o cadena numérica («8», "7.5", "8,5", "8/10"), redondeada y acotada a 0–10. Una nota ilegible
 * invalida el bloque (cae al veredicto en texto): inventar un 0 mandaría a corregir algo que nadie midió.
 */
const SCORE_TEXT = /^(-?\d{1,3}(?:[.,]\d{1,3})?)(?:\s{0,4}\/\s{0,4}10)?$/;
const score = z
  .union([z.number(), z.string().trim().max(16).regex(SCORE_TEXT).transform((s) => Number(SCORE_TEXT.exec(s)![1]!.replace(",", ".")))])
  .pipe(z.number().finite())
  .transform((n) => Math.min(10, Math.max(0, Math.round(n))));

/**
 * Sinónimos de severidad que usan los modelos. Lo desconocido («info», «sugerencia», «nota») cuenta como baja: un
 * campo raro no debe tirar el bloque entero y quemar las rondas.
 */
const SEVERITY_SYNONYMS: Record<string, Severity> = {
  alta: "alta", alto: "alta", critica: "alta", critico: "alta", critical: "alta", high: "alta", bloqueante: "alta",
  blocker: "alta", grave: "alta", severa: "alta", severo: "alta", urgente: "alta",
  media: "media", medio: "media", medium: "media", moderada: "media", moderado: "media", importante: "media",
  mayor: "media", major: "media",
  baja: "baja", bajo: "baja", low: "baja", menor: "baja", minor: "baja",
};
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/** Severidad de un texto: sinónimo exacto o, si no, `undefined` (quien llama decide). */
const severityOf = (v: unknown): Severity | undefined => (typeof v === "string" ? SEVERITY_SYNONYMS[fold(v.slice(0, 40))] : undefined);

const field = (v: unknown, max: number) => (typeof v === "string" ? oneLine(v, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "");

/**
 * Un hallazgo, campo a campo. Severidad desconocida → baja. Lo que no tiene forma de hallazgo (sin severidad legible,
 * no es objeto) se descarta solo, salvo que su texto diga alta o media: entonces sigue bloqueando. Un hallazgo sin
 * descripción también cuenta.
 */
function readFinding(raw: unknown): CritiqueFinding | undefined {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const f = raw as Record<string, unknown>;
    const severity = severityOf(f.severity) ?? (typeof f.severity === "string" && f.severity.trim() ? "baja" : undefined);
    if (!severity) return undefined;
    return { severity, node: field(f.node, FIELD_MAX.node), problem: field(f.problem, FIELD_MAX.problem) || "(sin descripción)", fix: field(f.fix, FIELD_MAX.fix) };
  }
  if (typeof raw !== "string") return undefined;
  // «[alta] hero — …» o «alta: …» como cadena suelta: solo cuenta si bloquea.
  const head = /^\s{0,8}\[?\s{0,8}([\p{L}]{1,20})/u.exec(raw.slice(0, 64))?.[1];
  const severity = severityOf(head);
  return severity && BLOCKING.includes(severity) ? { severity, node: "", problem: oneLine(raw, FIELD_MAX.problem) || "(sin descripción)", fix: "" } : undefined;
}

const CritiqueSchema = z.object({
  scores: z.object(Object.fromEntries(CRITERIA.map((c) => [c, score])) as Record<Criterion, typeof score>),
  findings: z.array(z.unknown()).transform((list) => list.map(readFinding).filter((f): f is CritiqueFinding => !!f)),
  // Lo que no sea APROBADO cuenta como CAMBIOS (conservador).
  verdict: z
    .unknown()
    .optional()
    .transform((v) => (typeof v === "string" && v.trim().toUpperCase() === "APROBADO" ? "APROBADO" : "CAMBIOS") as Critique["verdict"]),
});

const rank = (s: Severity) => SEVERITIES.indexOf(s);

interface Span {
  start: number;
  end: number;
  body: string;
}

const isHSpace = (c: string | undefined) => c === " " || c === "\t";

/**
 * Bloques ``` del texto, emparejados en orden (apertura, cierre). Sin regex: indexOf y avance lineal. Una apertura
 * cuenta como json si su etiqueta es vacía o `json` y va seguida de salto de línea.
 */
function fencedBlocks(source: string): (Span & { json: boolean })[] {
  const out: (Span & { json: boolean })[] = [];
  let at = source.indexOf("```");
  while (at !== -1) {
    let i = at + 3;
    while (isHSpace(source[i])) i++;
    if (source.startsWith("json", i) || source.startsWith("JSON", i)) i += 4;
    while (isHSpace(source[i])) i++;
    if (source[i] === "\r") i++;
    const json = source[i] === "\n";
    // Con etiqueta distinta (```ts) el cuerpo empieza tras la línea de la apertura.
    const lineEnd = json ? i : source.indexOf("\n", i);
    if (lineEnd === -1) break;
    const close = source.indexOf("```", lineEnd + 1);
    if (close === -1) break;
    out.push({ start: at, end: close + 3, body: source.slice(lineEnd + 1, close), json });
    at = source.indexOf("```", close + 3);
  }
  return out;
}

/** Último bloque ``` (```json o sin etiqueta) cuyo contenido parece un objeto. */
function lastFenced(source: string): Span | undefined {
  return fencedBlocks(source).findLast((b) => b.json && b.body.trimStart().startsWith("{"));
}

/** Último objeto `{"scores"…}` del texto, con su llave de cierre emparejada (lineal, respeta cadenas JSON). */
function lastObject(source: string): Span | undefined {
  let start = -1;
  for (let at = source.lastIndexOf('"scores"'); at > 0 && start === -1; at = source.lastIndexOf('"scores"', at - 1)) {
    let j = at - 1;
    while (j >= 0 && /\s/.test(source[j]!)) j--;
    if (source[j] === "{") start = j;
    else if (j < 0) break;
  }
  if (start === -1) return undefined;
  let depth = 0;
  let inString = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return { start, end: i + 1, body: source.slice(start, i + 1) };
  }
  return undefined;
}

/**
 * Final del texto (`CRITIQUE_SCAN_MAX`). Si el corte cae dentro de un bloque ``` (vallas impares antes), empieza
 * después de su cierre para no emparejar vallas al revés.
 */
function tail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  if (raw.length <= CRITIQUE_SCAN_MAX) return raw;
  const cut = raw.length - CRITIQUE_SCAN_MAX;
  let fences = 0;
  for (let at = raw.indexOf("```"); at !== -1 && at < cut; at = raw.indexOf("```", at + 3)) fences++;
  const source = raw.slice(cut);
  if (fences % 2 === 0) return source;
  const close = source.indexOf("```");
  return close === -1 ? source : source.slice(close + 3);
}
const locate = (source: string) => lastFenced(source) ?? lastObject(source);

/**
 * Hallazgo [alta]/[media] en una línea de lista (`1. [alta] …`, `- [media] …`). Una mención en prosa («no quedan
 * problemas [alta] ni [media]») no es un hallazgo. Se prueba línea a línea, sin `m` ni `\s` que cruce saltos.
 */
const BLOCKING_ITEM = /^[ \t>]{0,8}(?:\d{1,3}[.)]|[-*+•])[ \t]{0,8}(?:\*\*|__)?\[[ \t]{0,8}(?:alta|media)[ \t]{0,8}\]/i;
// Las líneas vacías no contienen hallazgos ni veredictos. Agrupar los saltos evita
// crear y procesar decenas de miles de cadenas vacías en una respuesta mal formada.
const LINES = /[\n\r\u2028\u2029]+/;
const blocksApproval = (line: string) => BLOCKING_ITEM.test(line.slice(0, 64));
const hasBlockingItem = (source: string) => source.includes("[") && source.split(LINES).some(blocksApproval);

function readBlock(block: Span | undefined): Critique | null | undefined {
  if (!block) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(block.body);
  } catch {
    return null;
  }
  const parsed = CritiqueSchema.safeParse(json);
  if (!parsed.success) return null;
  const findings = parsed.data.findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f.severity) - rank(b.f.severity) || a.i - b.i)
    .slice(0, MAX_FINDINGS)
    .map(({ f }) => f);
  return { scores: parsed.data.scores, findings, verdict: parsed.data.verdict };
}

/** Lee el bloque estructurado del Crítico; `null` si falta o no es válido. */
export function parseCritique(raw: string): Critique | null {
  return readBlock(locate(tail(raw))) ?? null;
}

/**
 * Aprobado: ningún hallazgo alto ni medio, todas las notas ≥ `MIN_SCORE` y el propio Crítico dice APROBADO (su
 * verdict no basta para aprobar, pero sí para no hacerlo).
 */
export function isApproved(c: Critique): boolean {
  return c.verdict === "APROBADO" && !c.findings.some((f) => BLOCKING.includes(f.severity)) && CRITERIA.every((k) => c.scores[k] >= MIN_SCORE);
}

const DECOR = new Set([..." \t>*_`#-"]);
const TRAIL = new Set([..." \t*_`"]);

/** Quita decoración markdown de los extremos de una línea (sin regex: lineal también con líneas hostiles). */
function bareLine(line: string): string {
  const clean = line.replace(/\p{Cf}/gu, "");
  let a = 0;
  let b = clean.length;
  while (a < b && (DECOR.has(clean[a]!) || /\s/.test(clean[a]!))) a++;
  while (b > a && (TRAIL.has(clean[b - 1]!) || /\s/.test(clean[b - 1]!))) b--;
  return clean.slice(a, b);
}

/**
 * Formato antiguo: alguna línea es exactamente `VEREDICTO: APROBADO`, ninguna posterior es `VEREDICTO: CAMBIOS`
 * (manda la última línea de veredicto) y no hay hallazgos [alta]/[media] en línea de lista. Una frase que menciona el veredicto
 * («no puedo dar VEREDICTO: APROBADO») no es una línea de veredicto.
 */
const VERDICT_LINE = /^VEREDICTO:\s{0,4}(APROBADO|CAMBIOS)\.?$/i;
/** `VEREDICTO: APROBADO|CAMBIOS` de una línea (con decoración markdown), o `undefined`. */
function verdictOf(line: string): "APROBADO" | "CAMBIOS" | undefined {
  const bare = bareLine(line);
  if (bare.length > 40) return undefined;
  return VERDICT_LINE.exec(bare)?.[1]!.toUpperCase() as "APROBADO" | "CAMBIOS" | undefined;
}
const isVerdictLine = (text: string) => text.length <= 80 && !LINES.test(text) && verdictOf(text) !== undefined;

export function legacyApproved(raw: string): boolean {
  const source = tail(raw);
  if (!source.includes(":")) return false;
  let last: string | undefined;
  for (const line of source.split(LINES)) {
    if (blocksApproval(line)) return false;
    // Quitar la decoración y los caracteres invisibles solo puede acortar la línea.
    if (line.length >= "VEREDICTO:CAMBIOS".length && line.includes(":")) last = verdictOf(line) ?? last;
  }
  return last === "APROBADO";
}

/**
 * Decide el veredicto de una crítica: `raw` es el mensaje final del Crítico (donde va el bloque). `narration`
 * (opcional) es el resto del turno: sus hallazgos [alta]/[media] en lista también impiden aprobar, pero ningún bloque
 * suyo cuenta.
 */
export function judgeCritique(raw: string, narration = ""): CritiqueJudgement {
  const source = tail(raw);
  const block = locate(source);
  const critique = readBlock(block);
  // Solo cuentan hallazgos en línea de lista: un borrador listado antes del bloque (o en la narración) sí bloquea.
  const marked = hasBlockingItem(tail(narration));
  if (critique && block) {
    const visible = source.slice(0, block.start) + source.slice(block.end);
    return { kind: "structured", critique, approved: !marked && !hasBlockingItem(visible) && isApproved(critique) };
  }
  return { kind: "legacy", approved: !marked && legacyApproved(source), reason: block ? "invalid" : "missing" };
}

/** Criterios por debajo del mínimo, `tipografia 5/10, color 6/10`; "" si ninguno. */
export function lowScores(c: Critique): string {
  return CRITERIA.filter((k) => c.scores[k] < MIN_SCORE).map((k) => `${k} ${c.scores[k]}/10`).join(", ");
}

/** Listado compacto para el turno de corrección: hallazgos por gravedad y notas bajas, acotado a `max`. */
export function renderFindings(c: Critique, max = FINDINGS_RENDER_MAX): string {
  const head: string[] = [];
  const low = lowScores(c);
  if (low) head.push(`Notas por debajo de ${MIN_SCORE}: ${low}.`);
  if (!c.findings.length) head.push("Sin hallazgos concretos.");
  const lines = c.findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.node ? `\`${f.node}\` ` : ""}— ${f.problem}${f.fix ? ` → ${f.fix}` : ""}`);
  const out = [...head];
  let size = out.join("\n").length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (size + line.length + 1 > max - 40) {
      out.push(`… (${lines.length - i} hallazgos más sin mostrar)`);
      break;
    }
    out.push(line);
    size += line.length + 1;
  }
  return out.join("\n");
}

/** Quita el bloque estructurado final del texto visible del Crítico (lo que queda es su lista legible). */
export function stripCritiqueBlock(raw: string): string {
  if (typeof raw !== "string") return "";
  const source = tail(raw);
  const offset = raw.length - source.length;
  const block = locate(source);
  if (!block || !/"scores"/.test(block.body)) return raw;
  // Tras el bloque solo cabe la línea `VEREDICTO: …` de respaldo, que se queda visible.
  const rest = source.slice(block.end).trim();
  if (rest && !isVerdictLine(rest)) return raw;
  const before = raw.slice(0, offset + block.start).trimEnd();
  return rest ? (before ? `${before}\n\n${rest}` : rest) : before;
}

/** Anclas de la rúbrica: qué significa 3, 7 y 10 en cada criterio. */
export const RUBRIC: Record<Criterion, string> = {
  funciona: "3 incumple el encargo · 7 cumple el alcance y estados pedidos · 10 resuelve sus casos límite sin ampliar una edición acotada",
  jerarquia: "3 orden de lectura confuso · 7 prioridades claras para la tarea · 10 lectura o comparación inmediata según contexto",
  layout: "3 agrupación o alineación que impide la tarea · 7 espaciado coherente con el sistema y densidad requerida · 10 ritmo y agrupación afinados",
  tipografia: "3 texto ilegible o roles confusos · 7 roles legibles y coherentes con el sistema · 10 interlineado y medida afinados para el uso",
  color: "3 contraste insuficiente o semántica contradictoria · 7 AA y paleta del brief o sistema · 10 color que aclara contenido y estados",
  consistencia: "3 divergencias injustificadas para el mismo rol · 7 reutiliza tokens y componentes existentes · 10 coherencia con excepciones justificadas",
  ux: "3 flujo confuso o copy genérico · 7 flujo claro, copy concreto, objetivos ≥44px en móvil · 10 anticipa errores y vacíos",
  pulido: "3 restos, solapes o recortes · 7 sin defectos visibles · 10 detalle fino de radios, iconos y estados",
};

/** Formato del bloque final que se pide al Crítico. */
export const CRITIQUE_FORMAT =
  '```json\n{"scores":{"funciona":0,"jerarquia":0,"layout":0,"tipografia":0,"color":0,"consistencia":0,"ux":0,"pulido":0},"findings":[{"severity":"alta|media|baja","node":"id","problem":"…","fix":"valores exactos"}],"verdict":"APROBADO|CAMBIOS"}\n```';
