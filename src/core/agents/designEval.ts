import { firstPage } from "../library/starter.ts";
import { DECK_TEMPLATES, deckOps, type DeckSlide } from "../library/decks.ts";
import { KIT_IDS, kitById, kitDocument } from "../library/kits.ts";
import { REFERENCES_KIT } from "../library/references/index.ts";
import { starterDocument } from "../library/starter.ts";
import { STYLES } from "../library/styles/index.ts";
import type { JavDocument, JavNode, Variable } from "../model/types.ts";
import { applyOps } from "../operations/ops.ts";
import { judgeCritique, CRITERIA } from "./critique.ts";
import { auditDesign, type AuditKind } from "./designAudit.ts";
import { DESIGN_CRITERIA_VERSION } from "./contextualDesign.ts";
import { OBJECTIVE_AUDIT_KINDS } from "./designEvidence.ts";

/**
 * Evaluación medible de la calidad de diseño (puro): defectos sembrados para la cobertura de `auditDesign`, diseños
 * propios «limpios» para sus falsos positivos y una tabla de salidas del Crítico para `judgeCritique`. Lo usan
 * `scripts/eval-design.ts` y sus pruebas; no lo importa el editor ni el servidor.
 */

// ─── Defectos sembrados ──────────────────────────────────────────────────────

export interface SeededCase { id: string; kind: AuditKind; description: string; doc: () => JavDocument }

function doc(children: JavNode[], variables: Record<string, Variable> = {}): JavDocument {
  return {
    format: "jav", version: 2, name: "Evaluación", variables,
    pages: [{ ...firstPage(children), background: "#ffffff" }],
    meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
  };
}
const screen = (children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  ({ id: "screen", type: "frame", name: "Pantalla", x: 0, y: 0, width: 800, height: 600, fill: "#ffffff", children, ...extra });
const text = (id: string, extra: Partial<JavNode> = {}): JavNode =>
  ({ id, type: "text", name: "Texto", text: "Texto", color: "#111111", fontSize: 16, x: 32, y: 32, width: 240, height: 24, ...extra });
const rect = (id: string, x: number, y: number, extra: Partial<JavNode> = {}): JavNode =>
  ({ id, type: "rect", name: "Forma", x, y, width: 64, height: 64, fill: "#e5e7eb", ...extra });

export const SEEDED_CASES: readonly SeededCase[] = [
  { id: "contraste-bajo", kind: "contrast", description: "Texto #aaa sobre blanco", doc: () => doc([screen([text("t", { color: "#aaaaaa" })])]) },
  {
    id: "contraste-oscuro", kind: "contrast", description: "Texto que solo falla en el modo Oscuro",
    doc: () => ({
      ...doc([screen([{ id: "card", type: "frame", name: "Tarjeta", x: 32, y: 32, width: 240, height: 96, fill: "$surface", children: [text("t", { color: "$ink", x: 16, y: 16, width: 200 })] }])], {
        surface: { type: "color", value: "#ffffff", axis: "mode", values: { dark: "#1a1a1a" } },
        ink: { type: "color", value: "#111111", axis: "mode", values: { dark: "#5c5c5c" } },
      }),
      themes: [{ id: "mode", name: "Modo", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }],
    }),
  },
  { id: "texto-opacidad", kind: "contrast", description: "Texto #111 al 50 % de opacidad sobre blanco", doc: () => doc([screen([text("t", { opacity: 0.5 })])]) },
  { id: "texto-11px", kind: "small-text", description: "Texto de 11 px", doc: () => doc([screen([text("t", { fontSize: 11 })])]) },
  {
    id: "gap-13", kind: "spacing-off-scale", description: "Gap 13 en auto layout",
    doc: () => doc([screen([{ id: "stack", type: "frame", name: "Pila", x: 32, y: 32, width: 300, height: 200, layout: "vertical", gap: 13, children: [text("a"), text("b")] }])]),
  },
  {
    id: "hex-igual-a-token", kind: "literal-instead-of-token", description: "Relleno #5b3df5 idéntico a $brand",
    doc: () => doc([screen([rect("usa-token", 32, 32, { fill: "$brand" }), rect("literal", 160, 32, { fill: "#5b3df5" })])], { brand: { type: "color", value: "#5b3df5" } }),
  },
  {
    id: "cinco-radios", kind: "radius-inconsistency", description: "5 radios distintos en una pantalla",
    doc: () => doc([screen([2, 4, 8, 12, 16].map((radius, i) => rect(`r${i}`, 32 + i * 120, 32 + i * 8, { radius, width: 64 + i * 12 })))]),
  },
  { id: "casi-alineado", kind: "near-alignment", description: "Bordes a 2 px", doc: () => doc([screen([rect("a", 40, 40), rect("b", 42, 160)])]) },
  {
    id: "hijo-recortado", kind: "clipped-content", description: "Frame hijo cortado por un frame con recorte",
    doc: () => doc([screen([{ id: "clip", type: "frame", name: "Tarjeta", x: 32, y: 32, width: 200, height: 100, clip: true, fill: "#f3f4f6", children: [
      { id: "inner", type: "frame", name: "Contenido", x: 120, y: 16, width: 120, height: 48, fill: "#ffffff" },
    ] }])]),
  },
  {
    id: "desborde-auto-layout", kind: "clipped-content", description: "Auto layout fijo de 200 px con 300 px de hijos",
    doc: () => doc([screen([{ id: "row", type: "frame", name: "Fila", x: 32, y: 32, width: 200, height: 64, layout: "horizontal", children: [0, 1, 2].map((i) => rect(`c${i}`, 0, 0, { width: 100 })) }])]),
  },
  {
    id: "boton-movil-32", kind: "touch-target", description: "Botón de 32×32 en móvil",
    doc: () => doc([screen([{ id: "btn", type: "frame", name: "Button", x: 32, y: 32, width: 32, height: 32, fill: "#e5e7eb" }], { width: 390, height: 844 })]),
  },
  {
    id: "ocho-tamanos", kind: "type-scale", description: "8 tamaños de texto en un frame",
    doc: () => doc([screen([12, 14, 16, 20, 24, 32, 40, 56].map((fontSize, i) => text(`s${i}`, { fontSize, y: 16 + i * 70, height: Math.ceil(fontSize * 1.5) })), { height: 600 })]),
  },
  {
    id: "tres-familias", kind: "type-scale", description: "3 familias no monoespaciadas",
    doc: () => doc([screen(["Inter", "Roboto", "Lora"].map((fontFamily, i) => text(`f${i}`, { fontFamily, y: 32 + i * 48 })))]),
  },
  {
    id: "imagen-generica", kind: "image-description", description: "Imagen llamada «Image 1»",
    doc: () => doc([screen([{ id: "img", type: "image", name: "Image 1", x: 32, y: 32, width: 200, height: 120 }])]),
  },
];

export interface SeededResult { id: string; kind: AuditKind; found: boolean; /** Otros tipos (no info) que aparecieron: ruido del caso. */ extra: AuditKind[] }

/** Tipos que no cuentan como falso positivo: incertidumbre declarada, no una afirmación. */
const UNCERTAIN = new Set<AuditKind>(["contrast-unknown", "instance-unchecked"]);

export function runSeeded(cases: readonly SeededCase[] = SEEDED_CASES): SeededResult[] {
  return cases.map((c) => {
    const findings = auditDesign(c.doc()).findings;
    const extra = [...new Set(findings.filter((f) => f.kind !== c.kind && f.severity !== "info" && !UNCERTAIN.has(f.kind)).map((f) => f.kind))];
    return { id: c.id, kind: c.kind, found: findings.some((f) => f.kind === c.kind), extra };
  });
}

/** Cobertura por tipo: casos detectados / casos sembrados. */
export function recallByKind(results: readonly SeededResult[]): Partial<Record<AuditKind, { found: number; total: number }>> {
  const out: Partial<Record<AuditKind, { found: number; total: number }>> = {};
  for (const r of results) {
    const entry = out[r.kind] ?? { found: 0, total: 0 };
    entry.total++;
    if (r.found) entry.found++;
    out[r.kind] = entry;
  }
  return out;
}

// ─── Referencias limpias ─────────────────────────────────────────────────────

/** `ids`: solo estas raíces (un kit que trae otros no vuelve a contar los avisos de sus dependencias). */
export interface Reference { id: string; doc: () => JavDocument; ids?: string[] }

const DECK_SLIDES: DeckSlide[] = DECK_TEMPLATES.map((template) => ({
  template, title: "Resultados del trimestre",
  ...(template === "contenido" ? { body: "Lo esencial en tres ideas", bullets: ["Más clientes activos", "Menos abandono", "Margen estable"] } : { body: "Resumen para el equipo directivo", bullets: [] }),
}));

/**
 * Cada composición del kit Referencias sola en su documento y en cada modo: con varias raíces `hug` en la página, la
 * auditoría no puede descartar solapes y deja el contraste sin evaluar. Tope 0 de avisos y errores (few-shot de agentes).
 */
export const REFERENCE_FRAME_PREFIX = "ref:";
export function referenceFrames(): Reference[] {
  const out: Reference[] = [];
  const roots = [REFERENCES_KIT.kit, REFERENCES_KIT.demo, ...(REFERENCES_KIT.screens ?? [])];
  for (const root of roots) {
    for (const mode of ["claro", "oscuro"] as const) {
      out.push({ id: `${REFERENCE_FRAME_PREFIX}${root.id}:${mode}`, doc: () => {
        const base = kitDocument(REFERENCES_KIT.id, REFERENCES_KIT.name);
        const node = structuredClone(base.pages[0]!.children.find((n) => n.id === root.id)!);
        base.pages[0]!.children = [{ ...node, x: 0, y: 0, ...(mode === "oscuro" ? { theme: { modo: "oscuro" } } : {}) }];
        return base;
      } });
    }
  }
  return out;
}

/** Diseños propios que damos por buenos: demos de cada kit, el documento inicial, los decks de cada estilo y las referencias. */
export function references(): Reference[] {
  const out: Reference[] = [{ id: "starter", doc: () => starterDocument() }];
  for (const id of KIT_IDS) {
    if (id === "jav") continue; // es el documento inicial
    const kit = kitById(id)!;
    out.push({ id: `kit:${id}`, doc: () => kitDocument(id, kit.name), ...(kit.requires?.length ? { ids: [kit.kit.id, kit.demo.id] } : {}) });
  }
  for (const style of STYLES) {
    for (const mode of ["claro", "oscuro"] as const) {
      out.push({ id: `deck:${style.id}:${mode}`, doc: () => {
        const base = doc([]);
        return applyOps(base, deckOps({ style: style.id, mode, slides: DECK_SLIDES }, { page: base.pages[0]!.id, x: 0, y: 0 })).doc;
      } });
    }
  }
  out.push(...referenceFrames());
  return out;
}

export interface ReferenceResult { id: string; byKind: Partial<Record<AuditKind, number>>; samples: { kind: AuditKind; message: string }[]; truncated: boolean }

/** Avisos en referencias: requieren triaje; pertenecer al catálogo no prueba que un hallazgo sea falso. */
export function runReferences(refs: readonly Reference[] = references()): ReferenceResult[] {
  return refs.map((ref) => {
    const audit = auditDesign(ref.doc(), ref.ids ? { ids: ref.ids } : {});
    const byKind: Partial<Record<AuditKind, number>> = {};
    const samples: { kind: AuditKind; message: string }[] = [];
    for (const f of audit.findings) {
      if (f.severity === "info" || UNCERTAIN.has(f.kind)) continue;
      byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
      samples.push({ kind: f.kind, message: f.message });
    }
    return { id: ref.id, byKind, samples, truncated: audit.truncated };
  });
}

export function falsePositivesByKind(results: readonly ReferenceResult[]): Partial<Record<AuditKind, number>> {
  const out: Partial<Record<AuditKind, number>> = {};
  for (const r of results) for (const [kind, n] of Object.entries(r.byKind) as [AuditKind, number][]) out[kind] = (out[kind] ?? 0) + n;
  return out;
}

/** Mensajes más repetidos (con los números normalizados) entre las referencias. */
export function topMessages(results: readonly ReferenceResult[], limit = 8): { kind: AuditKind; message: string; count: number }[] {
  const counts = new Map<string, { kind: AuditKind; message: string; count: number }>();
  for (const r of results) for (const s of r.samples) {
    const message = s.message.replace(/«[^»]*»/g, "«…»").replace(/\d+(?:[.,]\d+)?/g, "N");
    const key = `${s.kind}|${message}`;
    const entry = counts.get(key) ?? { kind: s.kind, message, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

// ─── Parser del Crítico ──────────────────────────────────────────────────────

export interface CriticCase { id: string; raw: string; narration?: string; approved: boolean }

const scores = (n: number, over: Record<string, number | string> = {}) => ({ ...Object.fromEntries(CRITERIA.map((c) => [c, n])), ...over });
const fence = (body: unknown) => `\`\`\`json\n${JSON.stringify(body)}\n\`\`\``;
const approve = (findings: unknown[] = [], over: Record<string, number | string> = {}) => ({ scores: scores(8, over), findings, verdict: "APROBADO" });

export const CRITIC_CASES: readonly CriticCase[] = [
  { id: "aprobado-valido", raw: `Todo correcto.\n\n${fence(approve([{ severity: "baja", node: "hero", problem: "sombra algo fuerte", fix: "blur 12" }]))}`, approved: true },
  { id: "hallazgo-media", raw: `1. [media] cta — corto\n\n${fence(approve([{ severity: "media", node: "cta", problem: "botón de 32 px", fix: "44 px" }]))}`, approved: false },
  { id: "media-solo-en-json", raw: fence(approve([{ severity: "Moderada", node: "cta", problem: "contraste 3.9:1", fix: "#333" }])), approved: false },
  { id: "frase-negada", raw: "No puedo dar VEREDICTO: APROBADO todavía; faltan estados vacíos.", approved: false },
  { id: "nota-8-de-10", raw: fence(approve([], { color: "8/10", ux: "7,5" })), approved: true },
  { id: "nota-baja-6-de-10", raw: fence(approve([], { tipografia: "6/10" })), approved: false },
  { id: "severidad-info", raw: fence(approve([{ severity: "info", node: "n", problem: "detalle", fix: "" }])), approved: true },
  {
    id: "borrador-en-narracion-y-final", narration: `Borrador:\n${fence({ scores: scores(3), findings: [{ severity: "alta", problem: "hero recortado" }], verdict: "CAMBIOS" })}`,
    raw: `Revisado tras las correcciones.\n\n${fence(approve())}`, approved: true,
  },
  { id: "lista-alta-en-narracion", narration: "1. [alta] hero — recortado 40 px", raw: fence(approve()), approved: false },
  { id: "json-y-linea-veredicto", raw: `${fence(approve())}\nVEREDICTO: APROBADO`, approved: true },
  { id: "json-cambios-y-linea-aprobado", raw: `${fence({ ...approve(), verdict: "CAMBIOS" })}\nVEREDICTO: APROBADO`, approved: false },
  { id: "solo-formato-antiguo", raw: "- [baja] icono algo grande\n\n**VEREDICTO: APROBADO**", approved: true },
  { id: "antiguo-con-media", raw: "- [media] spacing irregular\nVEREDICTO: APROBADO", approved: false },
  { id: "antiguo-ultimo-cambios", raw: "VEREDICTO: APROBADO\n…tras mirar el móvil:\nVEREDICTO: CAMBIOS", approved: false },
  { id: "vacio", raw: "", approved: false },
  { id: "hostil-enorme", raw: `${'{"scores":{'.repeat(40_000)}\`\`\`json\n{${"[".repeat(20_000)}`, approved: false },
  { id: "hostil-prefijo-y-final-valido", raw: `${"x".repeat(200_000)}\n\`\`\`\n${"ruido ".repeat(10)}\n${fence(approve())}`, approved: true },
];

export interface CriticResult { id: string; expected: boolean; actual: boolean; kind: string; ms: number }

export function runCritic(cases: readonly CriticCase[] = CRITIC_CASES, now: () => number = () => 0): CriticResult[] {
  return cases.map((c) => {
    const start = now();
    const verdict = judgeCritique(c.raw, c.narration);
    return { id: c.id, expected: c.approved, actual: verdict.approved, kind: verdict.kind, ms: now() - start };
  });
}

// ─── Informe ─────────────────────────────────────────────────────────────────

export interface DesignEvalReport {
  criteriaVersion: string;
  referenceSignals: { objective: number; contextual: number; interpretation: string };
  seeded: SeededResult[];
  recall: { found: number; total: number; byKind: ReturnType<typeof recallByKind> };
  references: ReferenceResult[];
  /** Nombre histórico: avisos candidatos a triaje, no falsos positivos confirmados. */
  falsePositives: { total: number; byKind: Partial<Record<AuditKind, number>>; top: ReturnType<typeof topMessages> };
  critic: CriticResult[];
  criticMismatches: string[];
  ok: boolean;
}

export function runDesignEval(now?: () => number): DesignEvalReport {
  const seeded = runSeeded();
  const refs = runReferences();
  const critic = runCritic(CRITIC_CASES, now);
  const byKind = falsePositivesByKind(refs);
  const found = seeded.filter((s) => s.found).length;
  const criticMismatches = critic.filter((c) => c.expected !== c.actual).map((c) => c.id);
  const objective = OBJECTIVE_AUDIT_KINDS.reduce((sum, kind) => sum + (byKind[kind] ?? 0), 0);
  const allSignals = Object.values(byKind).reduce((sum, count) => sum + (count ?? 0), 0);
  return {
    criteriaVersion: DESIGN_CRITERIA_VERSION,
    referenceSignals: { objective, contextual: allSignals - objective, interpretation: "Defectos estáticos separados de heurísticas por confirmar; una referencia no certifica ausencia de defectos." },
    seeded,
    recall: { found, total: seeded.length, byKind: recallByKind(seeded) },
    references: refs,
    falsePositives: { total: Object.values(byKind).reduce((a, b) => a + (b ?? 0), 0), byKind, top: topMessages(refs) },
    critic,
    criticMismatches,
    ok: found === seeded.length && criticMismatches.length === 0,
  };
}
