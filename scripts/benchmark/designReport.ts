import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { blankDocument } from "../../src/core/library/starter.ts";
import { walk } from "../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { DESIGN_CRITERIA_VERSION } from "../../src/core/agents/contextualDesign.ts";
import type { Brief } from "./briefs.ts";

/** Orden estable de claves: la comparación mide datos, no el orden de serialización. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
export const comparableConfig = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** Experimento explícito: activar la skill es la única diferencia permitida entre configuraciones. */
export function comparableSkillTreatment(a: unknown, b: unknown): boolean {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const { skills: before, ...restA } = a as Record<string, unknown>;
  const { skills: after, ...restB } = b as Record<string, unknown>;
  return before === "off" && after === "on" && comparableConfig(restA, restB);
}

interface DesignSample {
  status: string;
  configurationValid?: boolean;
  editContract?: { violations: string[]; unmet: string[] };
  screenshots: string[];
  expectedScreenshots?: number;
}

/** Acredita ejecución y contratos; las notas estéticas y los defectos de auditoría se informan aparte. */
export function designAcceptance(samples: readonly DesignSample[], expected: number, editorErrors: readonly string[]) {
  const incomplete = samples.filter(s => s.status !== "ok" || s.configurationValid !== true).length + Math.max(0, expected - samples.length);
  const missingCaptures = samples.reduce((n, s) => n + Math.max(0, (s.expectedScreenshots ?? 1) - s.screenshots.length), 0);
  const violations = samples.reduce((n, s) => n + (s.editContract?.violations.length ?? 0), 0);
  const unmet = samples.reduce((n, s) => n + (s.editContract?.unmet.length ?? 0), 0);
  return { accepted: expected > 0 && samples.length === expected && !incomplete && !missingCaptures && !violations && !unmet && !editorErrors.length,
    expected, completed: samples.filter(s => s.status === "ok").length, incomplete, missingCaptures, violations, unmet, editorErrors: editorErrors.length };
}

export function seedDocument(briefs: readonly Brief[]): JavDocument {
  const doc = blankDocument("Benchmark de diseño");
  // Identidad estable: una repetición comienza con exactamente el mismo documento.
  doc.pages[0]!.id = "bench-page";
  doc.meta.createdAt = doc.meta.updatedAt = "2000-01-01T00:00:00.000Z";
  let x = 0;
  doc.pages[0]!.children = briefs.flatMap((b) => b.frames.map((f): JavNode => {
    const node: JavNode = { id: f.id, type: "frame", name: `${b.title} · ${f.id}`, x, y: 0, width: f.width, height: f.height, fill: "#ffffff", ...(f.children ? { children: structuredClone(f.children) } : {}) };
    x += f.width + 200;
    return node;
  }));
  return doc;
}

function nodes(doc: JavDocument, roots: Set<string>) {
  const found = new Map<string, JavNode>();
  for (const page of doc.pages) for (const root of page.children) if (roots.has(root.id)) walk([root], (n) => { found.set(n.id, n); });
  return found;
}

/** Contrato de los casos de edición: conserva propiedades, orden, identidad y presencia de capas. */
export function checkEditContract(before: JavDocument, after: JavDocument, brief: Brief, wholeDocument = false) {
  if (!brief.edits) return undefined;
  const roots = new Set(brief.frames.map((f) => f.id));
  const a = nodes(before, roots), b = nodes(after, roots);
  const allowed = new Map(brief.edits.map((edit) => [edit.id, new Set(Object.keys(edit.props))]));
  const stable = (node: JavNode) => Object.fromEntries(Object.entries(node)
    .filter(([key]) => !allowed.get(node.id)?.has(key))
    .map(([key, value]) => [key, key === "children" ? node.children?.map((child) => child.id) : value]));
  const violations = [...new Set([...a.keys(), ...b.keys()])].filter((id) => {
    const old = a.get(id), next = b.get(id);
    return !old || !next || canonical(stable(old)) !== canonical(stable(next));
  });
  if (wholeDocument) {
    const outside = (doc: JavDocument) => ({ ...doc, meta: { ...doc.meta, updatedAt: undefined },
      pages: doc.pages.map(page => ({ ...page, children: page.children.map(root => roots.has(root.id) ? root.id : root) })) });
    if (canonical(outside(before)) !== canonical(outside(after))) violations.push("$document");
  }
  const unmet = brief.edits.filter((edit) => {
    const node = b.get(edit.id);
    return !node || Object.entries(edit.props).some(([key, value]) => canonical(node[key as keyof JavNode]) !== canonical(value));
  }).map((edit) => edit.id);
  return { violations, unmet };
}

export function aggregateSamples(samples: readonly (number | null | undefined)[]) {
  const values = samples.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return {
    n: values.length, missing: samples.length - values.length,
    mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
  };
}

const SERVER_SOURCES = [
  "src/server/agents/prompts.ts", "src/core/agents/contextualDesign.ts", "src/core/agents/critique.ts",
  "src/core/agents/designScale.ts", "src/server/agents/cli.ts", "src/core/agents/settings.ts",
  "src/server/api/guidelines.ts", "src/core/agents/tools.ts", "src/core/agents/designAudit.ts",
  "src/core/agents/skills.ts", "src/core/agents/deckGuide.ts", "src/server/agents/skills.ts",
];
const HARNESS_SOURCES = ["scripts/bench-design.ts", "scripts/benchmark/briefs.ts", "scripts/benchmark/designReport.ts", "scripts/benchmark/harness.ts", "scripts/benchmark/criticHarness.ts", "src/core/agents/skillContracts.ts"];
const EVALUATOR_SOURCES = ["src/core/agents/designEvidence.ts", "src/core/agents/designAudit.ts", "src/core/agents/designAuditRules.ts", "src/core/agents/designAuditCraft.ts", "src/core/agents/designAuditModes.ts", "src/core/agents/designScale.ts"];

/** Huellas del checkout servido y del evaluador por separado: --server-root no etiqueta fuentes locales como remotas. */
export async function benchmarkMetadata(serverRoot: string, harnessRoot: string, briefs: readonly Brief[], settings: unknown) {
  const fingerprints = async (root: string, files: string[]): Promise<Record<string, string | null>> => Object.fromEntries(await Promise.all(files.map(async (file) => {
    try { return [file, createHash("sha256").update(await readFile(join(root, file))).digest("hex")] as const; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return [file, null] as const;
    }
  })));
  return {
    schemaVersion: 2, evaluatorCriteriaVersion: DESIGN_CRITERIA_VERSION,
    node: process.version, platform: process.platform, arch: process.arch,
    serverSources: await fingerprints(serverRoot, SERVER_SOURCES),
    harnessSources: await fingerprints(harnessRoot, HARNESS_SOURCES),
    evaluatorSources: await fingerprints(harnessRoot, EVALUATOR_SOURCES),
    casesHash: digest(briefs), seedHash: digest(seedDocument(briefs)), settings,
    measurement: "static-objective/contextual-audit/subjective-critic",
  };
}
