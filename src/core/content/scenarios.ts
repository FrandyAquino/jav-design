import type { JavDocument, JavNode } from "../model/types.ts";
import type { Op } from "../operations/ops.ts";
import { RESERVED_KEYS } from "../model/safe.ts";

/**
 * Escenarios de contenido locales (U8): mapas acotados id de texto → texto plano sobre una raíz. Viven en las
 * preferencias del navegador, nunca en el `.jav`: previsualizar no toca el documento y aplicar es un lote de `update`
 * con `expectedText`, que el servidor vuelve a comprobar bajo su candado (todo o nada, un deshacer).
 */
export type ScenarioPreset = "normal" | "long" | "empty" | "error";
export interface ContentScenario {
  id: string;
  name: string;
  /** Texto del documento al crear el escenario: si cambia, el escenario queda desactualizado. */
  baseline: Record<string, string>;
  texts: Record<string, string>;
  /** Revisión confirmada del servidor al crearlo; solo informativa, la guarda real es `baseline`. */
  origin: string | null;
  createdAt: number;
}
export interface ScenarioStore { v: 1; roots: Record<string, ContentScenario[]> }
export interface TextTarget { id: string; name: string; text: string }
export type ScenarioStatus =
  | { kind: "ready" }
  | { kind: "applied" }
  | { kind: "missing-root" }
  | { kind: "stale"; changed: string[]; missing: string[] };

export const MAX_SCENARIOS = 12;
export const MAX_TARGETS = 200;
export const MAX_TEXT = 2000;
export const MAX_NAME = 60;
export const MAX_ROOTS = 40;
export const MAX_STORE_CHARS = 512 * 1024;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
// Controles (salvo salto de línea y tabulador) y marcas bidireccionales que pueden disfrazar el texto.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export const cleanText = (value: string): string => value.replace(CONTROL, "").slice(0, MAX_TEXT);
export const cleanName = (value: string): string => cleanText(value).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
export const emptyStore = (): ScenarioStore => ({ v: 1, roots: {} });
const keyOf = (docId: string, rootId: string) => `${docId}\u0000${rootId}`;

function rootOf(doc: JavDocument, rootId: string): JavNode | null {
  for (const page of doc.pages) for (const node of page.children) if (node.id === rootId) return node.type === "frame" ? node : null;
  return null;
}

/** Textos propios de la raíz en orden visual del árbol. No entra en instancias: sus textos son del componente. */
export function textTargets(doc: JavDocument, rootId: string): TextTarget[] | null {
  const root = rootOf(doc, rootId);
  if (!root) return null;
  const out: TextTarget[] = [];
  const visit = (nodes: JavNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (out.length >= MAX_TARGETS) return;
      if (n.type === "text" && ID.test(n.id)) out.push({ id: n.id, name: n.name ?? n.id, text: n.text ?? "" });
      if (n.type !== "instance") visit(n.children);
    }
  };
  visit(root.children);
  return out;
}

export function presetText(preset: ScenarioPreset, original: string): string {
  if (preset === "empty") return "";
  if (preset === "error") return "Error: no se pudo cargar el contenido.";
  if (preset === "long") {
    const base = original.trim() || "Texto de ejemplo";
    return cleanText(Array.from({ length: 4 }, () => base).join(" "));
  }
  return cleanText(original);
}

const PRESET_NAMES: Record<ScenarioPreset, string> = { normal: "Normal", long: "Largo", empty: "Vacío", error: "Error" };
export const presetName = (preset: ScenarioPreset) => PRESET_NAMES[preset];

export function createScenario(doc: JavDocument, rootId: string, name: string, preset: ScenarioPreset, origin: string | null = null, id = randomId()): ContentScenario | null {
  const targets = textTargets(doc, rootId);
  if (!targets || !targets.length) return null;
  const baseline: Record<string, string> = {}, texts: Record<string, string> = {};
  for (const t of targets) { baseline[t.id] = t.text; texts[t.id] = presetText(preset, t.text); }
  return { id, name: cleanName(name) || presetName(preset), baseline, texts, origin, createdAt: Date.now() };
}

function randomId(): string {
  return `sc-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/** Copia de la raíz con los textos del escenario. Comparte los nodos que no cambian; nunca muta el documento. */
export function previewRoot(doc: JavDocument, rootId: string, scenario: ContentScenario): JavNode | null {
  const root = rootOf(doc, rootId);
  if (!root) return null;
  const swap = (n: JavNode): JavNode => {
    if (n.type === "text" && Object.hasOwn(scenario.texts, n.id)) return { ...n, text: scenario.texts[n.id] };
    if (n.type === "instance" || !n.children) return n;
    const children = n.children.map(swap);
    return children.some((c, i) => c !== n.children![i]) ? { ...n, children } : n;
  };
  return swap(root);
}

export function scenarioStatus(doc: JavDocument, rootId: string, scenario: ContentScenario): ScenarioStatus {
  const targets = textTargets(doc, rootId);
  if (!targets) return { kind: "missing-root" };
  const current = new Map(targets.map(t => [t.id, t.text]));
  const changed: string[] = [], missing: string[] = [];
  let applied = true;
  for (const [id, before] of Object.entries(scenario.baseline)) {
    const now = current.get(id);
    if (now === undefined) { missing.push(id); continue; }
    if (now !== scenario.texts[id]) applied = false;
    if (now !== before && now !== scenario.texts[id]) changed.push(id);
  }
  if (missing.length || changed.length) return { kind: "stale", changed, missing };
  // Aplicado solo si todos coinciden con el escenario; una mezcla de ambos también es desactualizado.
  if (applied && Object.keys(scenario.baseline).some(id => scenario.baseline[id] !== scenario.texts[id])) return { kind: "applied" };
  const mixed = Object.keys(scenario.baseline).filter(id => current.get(id) !== scenario.baseline[id]);
  return mixed.length ? { kind: "stale", changed: mixed, missing: [] } : { kind: "ready" };
}

/** Ops del lote de aplicar, o null si el escenario no está vigente o no cambia nada. */
export function applyScenarioOps(doc: JavDocument, rootId: string, scenario: ContentScenario): Op[] | null {
  if (scenarioStatus(doc, rootId, scenario).kind !== "ready") return null;
  const ops: Op[] = [];
  for (const [id, before] of Object.entries(scenario.baseline)) {
    const text = cleanText(scenario.texts[id] ?? before);
    if (text !== before) ops.push({ op: "update", id, props: { text }, expectedText: JSON.stringify(before) });
  }
  return ops.length ? ops : null;
}

export function scenariosFor(store: ScenarioStore, docId: string, rootId: string): ContentScenario[] {
  return store.roots[keyOf(docId, rootId)] ?? [];
}

/** Añade o sustituye; null si la raíz ya tiene el máximo. Las raíces más antiguas salen al pasar `MAX_ROOTS`. */
export function putScenario(store: ScenarioStore, docId: string, rootId: string, scenario: ContentScenario): ScenarioStore | null {
  const key = keyOf(docId, rootId), list = store.roots[key] ?? [];
  const exists = list.some(s => s.id === scenario.id);
  if (!exists && list.length >= MAX_SCENARIOS) return null;
  const next = exists ? list.map(s => s.id === scenario.id ? scenario : s) : [...list, scenario];
  const { [key]: _drop, ...rest } = store.roots;
  const keys = Object.keys(rest).slice(-(MAX_ROOTS - 1));
  return { v: 1, roots: { ...Object.fromEntries(keys.map(k => [k, rest[k]])), [key]: next } };
}

export function removeScenario(store: ScenarioStore, docId: string, rootId: string, id: string): ScenarioStore {
  const key = keyOf(docId, rootId), list = (store.roots[key] ?? []).filter(s => s.id !== id);
  const { [key]: _drop, ...rest } = store.roots;
  return { v: 1, roots: list.length ? { ...rest, [key]: list } : rest };
}

export const forgetRoot = (store: ScenarioStore, docId: string, rootId: string): ScenarioStore => {
  const { [keyOf(docId, rootId)]: _drop, ...rest } = store.roots;
  return { v: 1, roots: rest };
};

const isText = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_TEXT;
function textMap(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length || entries.length > MAX_TARGETS) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of entries) { if (!ID.test(k) || RESERVED_KEYS.has(k) || !isText(v)) return null; out[k] = cleanText(v); }
  return out;
}
function parseScenario(value: unknown): ContentScenario | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const baseline = textMap(v.baseline), texts = textMap(v.texts);
  if (typeof v.id !== "string" || !ID.test(v.id) || typeof v.name !== "string" || !baseline || !texts) return null;
  if (Object.keys(texts).some(k => !Object.hasOwn(baseline, k))) return null;
  const name = cleanName(v.name);
  if (!name) return null;
  const origin = typeof v.origin === "string" && v.origin.length <= 200 ? v.origin : null;
  return { id: v.id, name, baseline, texts, origin, createdAt: typeof v.createdAt === "number" && Number.isFinite(v.createdAt) ? v.createdAt : 0 };
}

/** Lectura tolerante: lo ilegible, enorme o mal formado se descarta entero o por escenario, nunca lanza. */
export function parseStore(raw: string | null): ScenarioStore {
  if (!raw || raw.length > MAX_STORE_CHARS) return emptyStore();
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return emptyStore(); }
  if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== 1) return emptyStore();
  const roots = (data as { roots?: unknown }).roots;
  if (!roots || typeof roots !== "object" || Array.isArray(roots)) return emptyStore();
  const out: Record<string, ContentScenario[]> = {};
  for (const [key, list] of Object.entries(roots as Record<string, unknown>).slice(-MAX_ROOTS)) {
    const [docId, rootId, extra] = key.split("\u0000");
    if (extra !== undefined || !docId || !rootId || !ID.test(rootId) || docId.length > 200 || RESERVED_KEYS.has(key) || !Array.isArray(list)) continue;
    const parsed = list.slice(0, MAX_SCENARIOS).map(parseScenario).filter((s): s is ContentScenario => !!s);
    if (parsed.length) out[key] = parsed;
  }
  return { v: 1, roots: out };
}

/** Serializa sin recortar: quien guarda comprueba `MAX_STORE_CHARS` y conserva lo anterior si no cabe. */
export function serializeStore(store: ScenarioStore): string {
  return JSON.stringify(store);
}
