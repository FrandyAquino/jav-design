/**
 * Estadísticas agregadas del historial del chat (`documents/.agents.json`) para saber qué herramientas, prompts y
 * descripciones confunden a los agentes. Puro: recibe hilos ya leídos (datos hostiles, se revisa la forma campo a
 * campo) y devuelve solo cifras, nombres de herramienta y categorías de error enmascaradas. Nunca devuelve textos de
 * mensajes, prompts, adjuntos, títulos ni ids: el historial es privado.
 */
import { MAX_REVIEW_ROUNDS } from "./chat.ts";
import { MAX_TURN_DIAGNOSTICS } from "./deliveryVerification.ts";
import { CRITERIA, SEVERITIES, judgeCritique, type Criterion, type Severity } from "./critique.ts";

/* ───────────── Entrada ───────────── */

interface Item {
  kind: string;
  text: string;
  tool?: string;
  status?: string;
  role?: string;
  at?: number;
}

interface Thread {
  provider: string;
  model: string;
  items: Item[];
  sessions: Record<string, string>;
  usage?: { bySession: Record<string, { input: number; cached: number; output: number }>; costBySession: Record<string, number> };
  legacyCost?: number;
  diagnostics: Diagnostic[];
}

interface Diagnostic {
  at: number;
  durationMs?: number;
  outcome: 'running' | 'success' | 'error' | 'stopped' | 'unknown';
  verification: 'verified' | 'unverified' | 'stale' | 'not-required' | 'unknown';
  tokenStatus: 'delta' | 'reset' | 'unknown';
}

const str = (v: unknown, max = 200_000): string => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Normaliza un hilo crudo; `undefined` si no tiene forma de hilo. */
export function readThread(raw: unknown): Thread | undefined {
  const t = obj(raw);
  if (!t || !Array.isArray(t.items)) return undefined;
  const items: Item[] = [];
  for (const r of t.items) {
    const i = obj(r);
    if (!i || typeof i.kind !== "string") continue;
    const at = Date.parse(str(i.at, 40));
    items.push({
      kind: i.kind,
      text: str(i.text),
      ...(typeof i.tool === "string" ? { tool: i.tool.slice(0, 80) } : {}),
      ...(typeof i.status === "string" ? { status: i.status } : {}),
      ...(typeof i.role === "string" ? { role: i.role } : {}),
      ...(Number.isFinite(at) ? { at } : {}),
    });
  }
  const sessions: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(t.sessions) ?? {})) if (typeof v === "string") sessions[k] = v;
  const u = obj(t.usage);
  const bySession: Record<string, { input: number; cached: number; output: number }> = {};
  const costBySession: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(u?.bySession) ?? {})) {
    const s = obj(v);
    if (s) bySession[k] = { input: num(s.input), cached: num(s.cached), output: num(s.output) };
  }
  for (const [k, v] of Object.entries(obj(u?.costBySession) ?? {})) costBySession[k] = num(v);
  const diagnostics: Diagnostic[] = (Array.isArray(t.turnDiagnostics) ? t.turnDiagnostics.slice(-MAX_TURN_DIAGNOSTICS) : []).flatMap(raw => {
    const value = obj(raw), at = Date.parse(str(value?.startedAt, 40));
    if (!value || !Number.isFinite(at)) return [];
    return [{
      at,
      ...(typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0 ? { durationMs: value.durationMs } : {}),
      outcome: (['running', 'success', 'error', 'stopped'].includes(String(value.outcome)) ? value.outcome : 'unknown') as Diagnostic['outcome'],
      verification: (['verified', 'unverified', 'stale', 'not-required'].includes(String(value.verification)) ? value.verification : 'unknown') as Diagnostic['verification'],
      tokenStatus: (['delta', 'reset'].includes(String(value.tokenStatus)) ? value.tokenStatus : 'unknown') as Diagnostic['tokenStatus'],
    }];
  });
  return {
    provider: str(t.provider, 40) || "?",
    model: str(t.model, 80) || "(por defecto)",
    items,
    sessions,
    diagnostics,
    ...(u ? { usage: { bySession, costBySession } } : {}),
    ...(num(t.costUsd) ? { legacyCost: num(t.costUsd) } : {}),
  };
}

/* ───────────── Turnos ───────────── */

export interface Turn {
  role: string;
  items: Item[];
}

const DESIGNER_ROLES = new Set(["designer", "ui", "ux"]);
export const isDesignerRole = (role: string) => DESIGNER_ROLES.has(role);

/** Un turno: tramo seguido de un mismo rol entre mensajes del usuario y avisos de estado (rondas, plan, detenido). */
export function segmentTurns(items: readonly Item[]): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | undefined;
  for (const it of items) {
    if (it.kind === "user" || it.kind === "status") {
      cur = undefined;
      continue;
    }
    const role = it.role ?? "?";
    if (!cur || cur.role !== role) {
      cur = { role, items: [] };
      turns.push(cur);
    }
    cur.items.push(it);
  }
  return turns;
}

/* ───────────── Errores ───────────── */

/** Categorías conocidas: [nombre, patrón]. El orden importa (la primera que encaja). */
const ERROR_CATEGORIES: readonly [string, RegExp][] = [
  ["editor sin respuesta (tiempo agotado)", /no respondi[oó].{0,40}a tiempo|timed? ?out|tiempo (m[aá]ximo|agotado)/i],
  ["editor no conectado", /editor.{0,30}(no est[aá] conectado|no hay editor|desconectad)/i],
  ["página inexistente", /p[aá]gina .{0,80}no existe/i],
  ["id/nodo desconocido", /(nodo|id|capa|node).{0,80}(no existe|desconocid|not found|no encontrad)/i],
  ["no es descendiente (ruta de instancia)", /no es un descendiente/i],
  ["clave no reconocida en props/overrides", /unrecognized key|clave (desconocida|no reconocida)/i],
  ["relleno (fill) inválido", /\bfill\b.{0,40}(usa un color|lista no puede estar vac)/i],
  ["src de imagen inválido", /src inv[aá]lido/i],
  ["valor no válido (esquema)", /invalid|inv[aá]lid|expected|esperaba|no v[aá]lid/i],
  ["fuera de la zona del grupo", /zona|contenedor reservado/i],
  ["solo lectura / permiso", /solo lectura|permiso|not allowed|no permitid/i],
  ["conflicto de revisión", /revisi[oó]n|conflict|cambi[oó] mientras/i],
  ["tope o límite superado", /m[aá]ximo|tope|l[ií]mite|too (large|many)/i],
];

/** Sin texto de error: el proveedor marcó la herramienta como fallida sin dar el mensaje. */
export const NO_DETAIL = "sin detalle (el proveedor no guardó el mensaje)";

/** Enmascara un texto de error: comillas, rutas, ids y dígitos fuera; ≤ 120 caracteres. */
export function maskError(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/"[^"]{0,400}"|'[^']{0,400}'|«[^»]{0,400}»|`[^`]{0,400}`/g, "«…»")
    .replace(/\b[\w-]+(?:\[\d+\]|\.[\w-]+)(?:\[\d+\]|\.[\w$@-]+){1,40}/g, "<ruta>")
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{4,}\b/gi, "<id>")
    .replace(/[0-9a-f]{8,}/gi, "<id>")
    .replace(/\d+/g, "#")
    .trim()
    .slice(0, 120);
}

/**
 * Detalle de error de un item de herramienta fallida. El transcript guarda `resumen · error`, pero el resumen (el
 * `intent` del agente) puede contener « · » y es contenido: solo cuenta como error un sufijo que lo parece.
 */
export function errorDetail(text: string): string | undefined {
  const parts = text.split(" · ");
  for (let i = parts.length - 1; i >= 1; i--) {
    const tail = parts.slice(i).join(" · ").trim();
    if (/^(error|mcp error|fall|no |el editor|op\[|invalid|tool )/i.test(tail)) return tail;
  }
  if (/^(error|mcp error)\b/i.test(text.trim())) return text.trim();
  return undefined;
}

/** Categoría de un error; los desconocidos van como `otro: <texto enmascarado>`. */
export function categorizeError(detail: string | undefined): string {
  if (!detail) return NO_DETAIL;
  for (const [name, re] of ERROR_CATEGORIES) if (re.test(detail)) return name;
  return `otro: ${maskError(detail.replace(/^(mcp )?error:?\s*/i, ""))}`;
}

/* ───────────── Informe ───────────── */

export interface GroupStats {
  role: string;
  provider: string;
  model: string;
  threads: number;
  turns: number;
  toolCalls: number;
  toolCallsPerTurn: number;
  turnSecondsMedian: number | null;
  turnSecondsP90: number | null;
}

export interface ToolStats {
  tool: string;
  calls: number;
  errors: number;
  errorRate: number;
  categories: { category: string; count: number }[];
}

export interface ModelUsage {
  provider: string;
  model: string;
  threads: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** Solo Claude informa coste; Codex sale `null`. */
  costUsd: number | null;
  /** Tokens por rol cuando la sesión sigue enlazada a ese rol (las antiguas, `sin asignar`). */
  byRole: Record<string, number>;
}

export interface TranscriptReport {
  since: string | null;
  threads: number;
  skippedThreads: number;
  items: number;
  turns: number;
  groups: GroupStats[];
  tools: ToolStats[];
  usage: ModelUsage[];
  turnErrors: { category: string; count: number }[];
  /** Herramientas fallidas sin mensaje de error guardado, por proveedor. */
  errorsWithoutDetail: Record<string, number>;
  /** Evidencia del servidor al cerrar cada turno; historial acotado, no reconstruido de nombres de tools. */
  diagnostics: {
    turns: number;
    outcomes: Record<Diagnostic['outcome'], number>;
    verification: Record<Diagnostic['verification'], number>;
    tokenDeltaTurns: number;
    tokenResetTurns: number;
    durationMsMedian: number | null;
  };
  batch: {
    calls: number;
    failed: number;
    failedRate: number;
    /** Media de ops por lote entre los que guardan «· N ops» en su resumen (historial reciente); null si ninguno. */
    opsPerCall: number | null;
    failuresRetried: number;
    retrySucceeded: number;
    failuresAbandoned: number;
  };
  /** Heurísticas del transcript antiguo: estas cifras NO certifican raíz, revisión ni éxito del render. */
  verification: {
    designerTurns: number;
    designerTurnsWithBatch: number;
    screenshotAfterLastBatch: number;
    screenshotAfterLastBatchRate: number;
    withAudit: number;
    withAuditRate: number;
    screenshotsPerBatch: number;
    getNodesPerBatch: number;
    batchesPerTurnMedian: number | null;
    guidelinesFirstRate: number;
  };
  /** Juicios extraídos del texto del crítico, distintos de la certificación en diagnostics.verification. */
  review: {
    rounds: number;
    correctionRounds: number;
    criticTurns: number;
    approved: number;
    approveRate: number;
    structured: number;
    legacyMissing: number;
    legacyInvalid: number;
    avgScores: Partial<Record<Criterion, number>>;
    findingsBySeverity: Record<Severity, number>;
    avgFindingsPerCritique: number;
    criticTurnsWithScreenshot: number;
  };
  recommendations: string[];
}

const ratio = (a: number, b: number) => (b ? a / b : 0);
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
}
const pct = (r: number) => `${Math.round(r * 100)} %`;

/** Mensaje final del Crítico en un turno (texto tras su última herramienta) y la narración anterior. */
function criticTexts(turn: Turn): { final: string; narration: string } {
  const texts = turn.items.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === "assistant");
  const lastTool = turn.items.findLastIndex((it) => it.kind === "tool");
  let final = texts.filter(({ i }) => i > lastTool);
  if (!final.length) final = texts.slice(-1);
  const finalSet = new Set(final.map(({ i }) => i));
  return {
    final: final.map(({ it }) => it.text).join("\n\n"),
    narration: texts.filter(({ i }) => !finalSet.has(i)).map(({ it }) => it.text).join("\n\n"),
  };
}

export interface AnalyzeOptions {
  /** ISO; solo cuentan los items desde esa fecha. */
  since?: string;
}

/** Acumulador: `add` por hilo (memoria acotada: no guarda hilos) y `report` al final. */
export function createTranscriptAnalyzer(options: AnalyzeOptions = {}) {
  const since = options.since ? Date.parse(options.since) : NaN;
  const groups = new Map<string, { g: GroupStats; durations: number[]; threadSeen: number }>();
  const tools = new Map<string, { calls: number; errors: number; cats: Map<string, number> }>();
  const usage = new Map<string, ModelUsage & { hasCost: boolean }>();
  const turnErrors = new Map<string, number>();
  const noDetail: Record<string, number> = {};
  const diagnostics = {
    turns: 0,
    outcomes: { running: 0, success: 0, error: 0, stopped: 0, unknown: 0 },
    verification: { verified: 0, unverified: 0, stale: 0, 'not-required': 0, unknown: 0 },
    tokenDeltaTurns: 0, tokenResetTurns: 0,
  };
  const measuredDurations: number[] = [];
  let threads = 0, skipped = 0, itemCount = 0, turnCount = 0;
  const batch = { calls: 0, failed: 0, failuresRetried: 0, retrySucceeded: 0, failuresAbandoned: 0 };
  let opsTotal = 0, opsCounted = 0;
  const ver = { designerTurns: 0, withBatch: 0, shotAfter: 0, audit: 0, shots: 0, nodes: 0, batches: 0, guidelinesFirst: 0, batchCounts: [] as number[] };
  const rev = {
    rounds: 0, corrections: 0, criticTurns: 0, approved: 0, structured: 0, missing: 0, invalid: 0, findings: 0, withShot: 0,
    scoreSum: Object.fromEntries(CRITERIA.map((c) => [c, 0])) as Record<Criterion, number>,
    sev: Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>,
  };
  let threadIndex = 0;

  function add(raw: unknown) {
    const thread = readThread(raw);
    if (!thread) { skipped++; return; }
    for (const record of thread.diagnostics) {
      if (Number.isFinite(since) && record.at < since) continue;
      diagnostics.turns++;
      diagnostics.outcomes[record.outcome]++;
      diagnostics.verification[record.verification]++;
      if (record.tokenStatus === 'delta') diagnostics.tokenDeltaTurns++;
      if (record.tokenStatus === 'reset') diagnostics.tokenResetTurns++;
      if (record.durationMs !== undefined) measuredDurations.push(record.durationMs);
    }
    const items = Number.isFinite(since) ? thread.items.filter((it) => (it.at ?? 0) >= since) : thread.items;
    if (!items.length) return;
    threads++;
    threadIndex++;
    itemCount += items.length;

    for (const it of items) {
      if (it.kind === "status") {
        if (/^Revisión · ronda/.test(it.text)) rev.rounds++;
        else if (/^Corrección · ronda/.test(it.text)) rev.corrections++;
      }
      if (it.kind === "error") {
        const cat = categorizeError(it.text.trim() || undefined);
        turnErrors.set(cat, (turnErrors.get(cat) ?? 0) + 1);
      }
      if (it.kind !== "tool" || !it.tool) continue;
      const t = tools.get(it.tool) ?? { calls: 0, errors: 0, cats: new Map() };
      t.calls++;
      if (it.status === "error") {
        t.errors++;
        const cat = categorizeError(errorDetail(it.text));
        if (cat === NO_DETAIL) noDetail[thread.provider] = (noDetail[thread.provider] ?? 0) + 1;
        t.cats.set(cat, (t.cats.get(cat) ?? 0) + 1);
      }
      tools.set(it.tool, t);
    }

    for (const turn of segmentTurns(items)) {
      turnCount++;
      const key = `${turn.role}|${thread.provider}|${thread.model}`;
      const entry = groups.get(key) ?? {
        g: { role: turn.role, provider: thread.provider, model: thread.model, threads: 0, turns: 0, toolCalls: 0, toolCallsPerTurn: 0, turnSecondsMedian: null, turnSecondsP90: null },
        durations: [],
        threadSeen: 0,
      };
      if (entry.threadSeen !== threadIndex) { entry.g.threads++; entry.threadSeen = threadIndex; }
      entry.g.turns++;
      const calls = turn.items.filter((it) => it.kind === "tool");
      entry.g.toolCalls += calls.length;
      const first = turn.items.find((it) => it.at !== undefined)?.at;
      const last = turn.items.findLast((it) => it.at !== undefined)?.at;
      if (first !== undefined && last !== undefined && last >= first) entry.durations.push((last - first) / 1000);
      groups.set(key, entry);

      // Lotes: fallos y reintentos (el siguiente lote del mismo turno tras uno fallido).
      calls.forEach((c, i) => {
        if (c.tool !== "jav_batch_design") return;
        batch.calls++;
        const ops = /(?:^|· )(\d+) ops?(?= ·|$)/.exec(c.text);
        if (ops) { opsTotal += Number(ops[1]); opsCounted++; }
        if (c.status !== "error") return;
        batch.failed++;
        const next = calls.slice(i + 1).find((n) => n.tool === "jav_batch_design");
        if (!next) batch.failuresAbandoned++;
        else { batch.failuresRetried++; if (next.status !== "error") batch.retrySucceeded++; }
      });

      if (isDesignerRole(turn.role)) {
        ver.designerTurns++;
        if (calls[0]?.tool === "jav_get_guidelines" || calls[0]?.tool === "jav_get_state") ver.guidelinesFirst++;
        const batches = calls.filter((c) => c.tool === "jav_batch_design");
        if (batches.length) {
          ver.withBatch++;
          ver.batchCounts.push(batches.length);
          ver.batches += batches.length;
          ver.shots += calls.filter((c) => c.tool === "jav_screenshot").length;
          ver.nodes += calls.filter((c) => c.tool === "jav_get_nodes").length;
          const lastBatch = calls.findLastIndex((c) => c.tool === "jav_batch_design");
          if (calls.slice(lastBatch + 1).some((c) => c.tool === "jav_screenshot" && c.status !== "error")) ver.shotAfter++;
          if (calls.some((c) => c.tool === "jav_audit_design")) ver.audit++;
        }
      }

      if (turn.role === "critic") {
        rev.criticTurns++;
        if (calls.some((c) => c.tool === "jav_screenshot")) rev.withShot++;
        const { final, narration } = criticTexts(turn);
        const j = judgeCritique(final, narration);
        if (j.approved) rev.approved++;
        if (j.kind === "structured") {
          rev.structured++;
          for (const c of CRITERIA) rev.scoreSum[c] += j.critique.scores[c];
          for (const f of j.critique.findings) rev.sev[f.severity]++;
          rev.findings += j.critique.findings.length;
        } else if (j.reason === "missing") rev.missing++;
        else rev.invalid++;
      }
    }

    // Uso: es del hilo entero (no se puede filtrar por fecha); se reparte por rol si la sesión sigue enlazada.
    if (thread.usage || thread.legacyCost) {
      const key = `${thread.provider}|${thread.model}`;
      const u = usage.get(key) ?? { provider: thread.provider, model: thread.model, threads: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: 0, byRole: {}, hasCost: false };
      u.threads++;
      const roleOf = new Map(Object.entries(thread.sessions).map(([r, s]) => [s, r]));
      for (const [session, s] of Object.entries(thread.usage?.bySession ?? {})) {
        u.inputTokens += s.input; u.cachedTokens += s.cached; u.outputTokens += s.output;
        const r = roleOf.get(session) ?? "sin asignar";
        u.byRole[r] = (u.byRole[r] ?? 0) + s.input + s.cached + s.output;
      }
      // Codex no informa USD: tampoco se promocionan cifras heredadas sin procedencia a coste observado.
      const costs = thread.provider === 'codex' ? [] : Object.values(thread.usage?.costBySession ?? {});
      const legacyCost = thread.provider === 'codex' ? 0 : thread.legacyCost;
      if (costs.length || legacyCost) u.hasCost = true;
      u.costUsd = (u.costUsd ?? 0) + costs.reduce((a, b) => a + b, 0) + (thread.usage ? 0 : (legacyCost ?? 0));
      usage.set(key, u);
    }
  }

  function report(): TranscriptReport {
    const toolList: ToolStats[] = [...tools].map(([tool, t]) => ({
      tool,
      calls: t.calls,
      errors: t.errors,
      errorRate: round(ratio(t.errors, t.calls)),
      categories: [...t.cats].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    })).sort((a, b) => b.calls - a.calls);
    const groupList = [...groups.values()].map(({ g, durations }) => ({
      ...g,
      toolCallsPerTurn: round(ratio(g.toolCalls, g.turns), 2),
      turnSecondsMedian: quantile(durations, 0.5),
      turnSecondsP90: quantile(durations, 0.9),
    })).sort((a, b) => b.turns - a.turns);
    const r: TranscriptReport = {
      since: options.since ?? null,
      threads,
      skippedThreads: skipped,
      items: itemCount,
      turns: turnCount,
      groups: groupList,
      tools: toolList,
      usage: [...usage.values()].map(({ hasCost, ...u }) => ({ ...u, costUsd: hasCost ? round(u.costUsd ?? 0, 4) : null })),
      turnErrors: [...turnErrors].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
      errorsWithoutDetail: noDetail,
      diagnostics: { ...diagnostics, outcomes: { ...diagnostics.outcomes }, verification: { ...diagnostics.verification }, durationMsMedian: quantile(measuredDurations, 0.5) },
      batch: { ...batch, failedRate: round(ratio(batch.failed, batch.calls)), opsPerCall: opsCounted ? round(opsTotal / opsCounted) : null },
      verification: {
        designerTurns: ver.designerTurns,
        designerTurnsWithBatch: ver.withBatch,
        screenshotAfterLastBatch: ver.shotAfter,
        screenshotAfterLastBatchRate: round(ratio(ver.shotAfter, ver.withBatch)),
        withAudit: ver.audit,
        withAuditRate: round(ratio(ver.audit, ver.withBatch)),
        screenshotsPerBatch: round(ratio(ver.shots, ver.batches), 2),
        getNodesPerBatch: round(ratio(ver.nodes, ver.batches), 2),
        batchesPerTurnMedian: quantile(ver.batchCounts, 0.5),
        guidelinesFirstRate: round(ratio(ver.guidelinesFirst, ver.designerTurns)),
      },
      review: {
        rounds: rev.rounds,
        correctionRounds: rev.corrections,
        criticTurns: rev.criticTurns,
        approved: rev.approved,
        approveRate: round(ratio(rev.approved, rev.criticTurns)),
        structured: rev.structured,
        legacyMissing: rev.missing,
        legacyInvalid: rev.invalid,
        avgScores: rev.structured ? Object.fromEntries(CRITERIA.map((c) => [c, round(rev.scoreSum[c] / rev.structured, 1)])) : {},
        findingsBySeverity: rev.sev,
        avgFindingsPerCritique: round(ratio(rev.findings, rev.structured), 1),
        criticTurnsWithScreenshot: rev.withShot,
      },
      recommendations: [],
    };
    r.recommendations = recommend(r);
    return r;
  }

  return { add, report };
}

/** Atajo para pruebas y archivos pequeños. */
export function analyzeTranscripts(threads: Iterable<unknown>, options: AnalyzeOptions = {}): TranscriptReport {
  const a = createTranscriptAnalyzer(options);
  for (const t of threads) a.add(t);
  return a.report();
}

/* ───────────── Recomendaciones ───────────── */

/** Arreglo propuesto por categoría de error (sobre la descripción de la herramienta o el mensaje del RPC). */
const CATEGORY_FIX: Record<string, string> = {
  "editor sin respuesta (tiempo agotado)": "decir en la descripción que la captura depende del editor abierto y que, ante «no respondió a tiempo», se reintente una vez con un id más pequeño en vez de repetir la página entera",
  "página inexistente": "aclarar en la descripción de `page` que acepta el id o el nombre exacto que devuelve jav_get_state, nunca un nombre inventado",
  "id/nodo desconocido": "recordar que los ids se leen de jav_get_state/jav_search_nodes y que dentro de instancias se usa `instancia/idHijo`",
  "no es descendiente (ruta de instancia)": "documentar con un ejemplo cómo direccionar hijos de instancias (`inst/idHijo`, `@alias`) y que el id debe ser del componente, no de otra instancia",
  "clave no reconocida en props/overrides": "listar en la guía qué claves acepta `overrides` (las de NodeProps) y que `overrides` no admite `children`/claves de estructura; el error debería sugerir la clave válida más cercana",
  "relleno (fill) inválido": "explicar que para quitar un relleno se usa `fill: null`, no una lista vacía, y dar los formatos válidos (color, $variable, degradado, capas)",
  "src de imagen inválido": "decir en la descripción que `src` solo admite https://, data:image/… o attachment:, y cómo usar jav_stock_photo/adjuntos en su lugar",
  "valor no válido (esquema)": "incluir en el error el formato esperado y un ejemplo mínimo",
};

export function recommend(r: TranscriptReport): string[] {
  const out: { score: number; text: string }[] = [];
  for (const t of r.tools) {
    if (t.calls < 3 || t.errors === 0) continue;
    for (const c of t.categories.filter((c) => c.category !== NO_DETAIL).slice(0, 2)) {
      const share = c.count / t.calls;
      if (c.count < 2) continue;
      const fix = CATEGORY_FIX[c.category] ?? "revisar la descripción y el mensaje de error de esta herramienta";
      out.push({ score: c.count * 2 + share * 20, text: `${t.tool} falla ${pct(t.errorRate)} (${t.errors}/${t.calls}); ${c.count} por «${c.category}» → ${fix}.` });
    }
  }
  const noDetail = Object.values(r.errorsWithoutDetail).reduce((a, b) => a + b, 0);
  const allErrors = r.tools.reduce((a, t) => a + t.errors, 0);
  if (noDetail > 0)
    out.push({ score: noDetail * 1.5, text: `${noDetail}/${allErrors} herramientas fallidas no guardan el motivo (${Object.entries(r.errorsWithoutDetail).map(([k, n]) => `${k} ${n}`).join(", ")}) → si son de Codex y anteriores al 2026-11-29, el transcript aún no guardaba el texto del resultado de la llamada MCP fallida; si son recientes, revisar qué herramienta cierra sin mensaje.` });
  const v = r.verification;
  if (v.designerTurnsWithBatch >= 3 && v.screenshotAfterLastBatchRate < 0.9)
    out.push({ score: 15 * (1 - v.screenshotAfterLastBatchRate), text: `Solo ${pct(v.screenshotAfterLastBatchRate)} de los turnos del Diseñador con lotes terminan con jav_screenshot después del último lote → en el prompt del Diseñador exigir «el último paso de cada turno es una captura del frame tocado».` });
  if (v.designerTurnsWithBatch >= 3 && v.withAuditRate < 0.3)
    out.push({ score: 12 * (1 - v.withAuditRate), text: `jav_audit_design aparece en ${pct(v.withAuditRate)} de los turnos con lotes → mencionarla en el flujo de trabajo del Diseñador (antes de terminar) y en la descripción de jav_batch_design.` });
  if (v.designerTurnsWithBatch > 0 && v.screenshotsPerBatch < 0.5)
    out.push({ score: 6, text: `${v.screenshotsPerBatch} capturas por lote → recordar «verifica cada sección con jav_screenshot» también en la respuesta de jav_batch_design.` });
  const b = r.batch;
  if (b.failed >= 2 && b.failuresAbandoned / b.failed > 0.2)
    out.push({ score: 8, text: `${b.failuresAbandoned}/${b.failed} lotes fallidos no se reintentan en el mismo turno → el error de jav_batch_design debería terminar con «el lote no se aplicó: corrige la op y vuelve a enviarlo».` });
  const rv = r.review;
  if (rv.criticTurns >= 2 && rv.legacyMissing + rv.legacyInvalid > 0)
    out.push({ score: 10 * ratio(rv.legacyMissing + rv.legacyInvalid, rv.criticTurns), text: `${rv.legacyMissing + rv.legacyInvalid}/${rv.criticTurns} críticas sin bloque JSON válido (faltante ${rv.legacyMissing}, inválido ${rv.legacyInvalid}) → si son posteriores al formato estructurado, reforzar en el turno del Crítico que el bloque es obligatorio y va al final (en hilos anteriores es lo esperado).` });
  if (rv.criticTurns >= 2 && rv.criticTurnsWithScreenshot < rv.criticTurns)
    out.push({ score: 7, text: `${rv.criticTurns - rv.criticTurnsWithScreenshot}/${rv.criticTurns} turnos del Crítico sin jav_screenshot → pedir una captura antes de puntuar.` });
  if (rv.criticTurns >= 3 && rv.approveRate === 0)
    out.push({ score: 5, text: `El Crítico no aprobó ninguna de ${rv.criticTurns} revisiones → revisar si la rúbrica (todas ≥ 7, sin media/alta) es alcanzable en ${MAX_REVIEW_ROUNDS} rondas.` });
  const shellish = r.tools.find((t) => t.tool === "comando");
  if (shellish && shellish.calls > 0)
    out.push({ score: 4, text: `${shellish.calls} comandos de shell en turnos de Codex → las instrucciones deberían decir que solo existen herramientas jav_*.` });
  return out.sort((a, b) => b.score - a.score).slice(0, 10).map((o) => o.text);
}

/* ───────────── Lectura en flujo ───────────── */

/**
 * Separa los elementos de primer nivel de un array JSON que llega por trozos, sin parsear el archivo entero.
 * Respeta cadenas y escapes. `maxElement` acota cada elemento (un hilo enorme no se lee).
 */
export function createJsonArraySplitter(onElement: (json: string) => void, maxElement = 64 * 1024 * 1024) {
  let started = false, depth = 0, inString = false, escape = false;
  let buf: string[] = [];
  let size = 0;
  return {
    push(chunk: string) {
      let from = -1;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i]!;
        if (!started) {
          if (ch === "[") started = true;
          else if (!/\s/.test(ch)) throw new Error("el historial no es un array JSON");
          continue;
        }
        if (inString) {
          if (escape) escape = false;
          else if (ch === "\\") escape = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (depth === 0) {
          if (ch === "]") { started = false; continue; }
          if (ch === "," || /\s/.test(ch)) continue;
          if (ch !== "{" && ch !== "[") throw new Error("el historial tiene un elemento que no es un hilo");
          from = i;
          depth = 1;
          continue;
        }
        if (ch === '"') inString = true;
        else if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") {
          depth--;
          if (depth === 0) {
            const part = chunk.slice(from < 0 ? 0 : from, i + 1);
            buf.push(part);
            onElement(buf.join(""));
            buf = []; size = 0; from = -1;
          }
        }
      }
      if (depth >= 1) {
        const part = chunk.slice(from < 0 ? 0 : from);
        size += part.length;
        if (size > maxElement) throw new Error("un hilo supera el tope de lectura");
        buf.push(part);
      }
    },
    end() {
      if (depth !== 0 || inString) throw new Error("el historial está truncado");
    },
  };
}
