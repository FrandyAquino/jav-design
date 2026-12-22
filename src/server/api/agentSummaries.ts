import { AGENT_CAPTURE_LIMITS } from "../../core/agents/toolLimits.ts";
import { BRAND_GUIDE_PREFIX } from "../../core/library/brandStyle.ts";
import { KITS, kitSections } from "../../core/library/kits.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { oneLine } from "../../core/model/text.ts";
import { locate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, Variable } from "../../core/model/types.ts";
import { expandInstance } from "../../core/render/resolve.ts";
import type { CaptureLayer } from "./captureLayoutText.ts";

/**
 * Resúmenes compactos para agentes (`getState`, `screenshot`). Todo va acotado y sin contenido sensible: ni `data`
 * de fuentes ni imágenes, ni `brand.guide.*` (metadata de la guía, no un token visual).
 */

const SEGMENT_MAX = 8;

/** Id de capa de un parámetro o de un dato del editor: segmentos de id válidos separados por `/` (instancias). */
const isLayerId = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 400 && value.split("/").length <= SEGMENT_MAX && value.split("/").every(isNodeIdParam);

/** Busca capas, también dentro de instancias, expandiendo cada instancia raíz una sola vez. */
function layerLookup(doc: JavDocument) {
  const expanded = new Map<string, Map<string, JavNode> | null>();
  return (id: string): JavNode | null => {
    const direct = locate(doc, id)?.node;
    if (direct) return direct;
    const root = id.split("/")[0]!;
    if (!expanded.has(root)) {
      const inst = locate(doc, root)?.node;
      const tree = inst?.type === "instance" ? expandInstance(doc, inst) : null;
      const index = tree ? new Map<string, JavNode>() : null;
      if (tree && index) walk([tree], (n) => { index.set(n.id, n); });
      expanded.set(root, index);
    }
    return expanded.get(root)?.get(id) ?? null;
  };
}

const label = (raw: unknown, max: number) => (typeof raw === "string" ? oneLine(raw, max) : undefined);
const FLAGS = new Set(["outside", "clipped", "overflow", "scrollable"]);
const coord = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e6 ? Math.round(v) : null);


/** `layout` que devuelve el editor con la captura: dato no confiable; solo capas que existen, números finitos y banderas conocidas. */
export function captureLayoutOf(doc: JavDocument, raw: unknown): CaptureLayer[] {
  if (!Array.isArray(raw)) return [];
  const find = layerLookup(doc);
  const out: CaptureLayer[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, AGENT_CAPTURE_LIMITS.layoutItems)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (!isLayerId(entry.id) || seen.has(entry.id)) continue;
    const [x, y, width, height] = [coord(entry.x), coord(entry.y), coord(entry.width), coord(entry.height)];
    if (x === null || y === null || width === null || height === null || width < 0 || height < 0) continue;
    const node = find(entry.id);
    if (!node) continue;
    seen.add(entry.id);
    const flags = Array.isArray(entry.flags) ? [...new Set(entry.flags.filter((f): f is string => typeof f === "string" && FLAGS.has(f)))] : [];
    const name = label(node.name, 60);
    out.push({ id: entry.id, ...(name ? { name } : {}), type: node.type, x, y, width, height, ...(flags.length ? { flags } : {}) });
  }
  return out;
}

// ── Tokens de getState ──────────────────────────────────────────────────────────────────────────────

/** `selectionScan`: entradas de la selección que se miran como mucho (las inválidas también cuentan). */
export const TOKEN_SUMMARY_LIMITS = { tokens: 60, valueChars: 48, nameChars: 64, prefixes: 30, selection: 20, selectionScan: 200 } as const;

export interface TokenEntry { name: string; type: Variable["type"]; value: string | number; themed?: true }
export interface TokensSummary {
  total: number;
  shown: number;
  truncated: boolean;
  groups: Record<string, TokenEntry[]>;
  /** Prefijos presentes (`style`, `jav`, `arc-…`, ≤ 30), con cuántos tokens tiene cada uno. */
  prefixes: Record<string, number>;
  /** Prefijos que no caben en `prefixes`. */
  prefixesOmitted?: number;
  /** Sistema detectado: estilo de Jav aplicado, kits importados por sus tokens o componentes. */
  systems: string[];
}

const prefixOf = (name: string) => {
  const dot = name.indexOf(".");
  if (dot > 0) return name.slice(0, dot);
  const dash = name.indexOf("-");
  return dash > 0 ? name.slice(0, dash) : "(sin prefijo)";
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
function toRecord<V>(entries: [string, V][]): Record<string, V> {
  const out: Record<string, V> = {};
  for (const [key, value] of entries) if (!Object.hasOwn(out, key)) Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

function tokenValue(value: unknown): string | number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value !== "string") return "";
  // Nunca contenido embebido ni URLs largas: solo su naturaleza.
  if (/^\s*data:/i.test(value) || /url\(/i.test(value)) return "[recurso omitido]";
  const flat = oneLine(value, TOKEN_SUMMARY_LIMITS.valueChars + 1);
  return flat.length > TOKEN_SUMMARY_LIMITS.valueChars ? `${flat.slice(0, TOKEN_SUMMARY_LIMITS.valueChars - 1)}…` : flat;
}

/** Tokens del documento agrupados por prefijo, repartidos entre grupos (todos tienen representación) y acotados. */
export function tokensSummary(doc: JavDocument): TokensSummary {
  const names = Object.keys(doc.variables).filter((n) => !n.startsWith(BRAND_GUIDE_PREFIX)).sort();
  // Map, nunca un objeto: un nombre como `__proto__-a` o `toString-a` es un prefijo válido de un documento hostil.
  const byPrefix = new Map<string, string[]>();
  for (const name of names) {
    const prefix = prefixOf(name);
    const list = byPrefix.get(prefix) ?? [];
    list.push(name);
    byPrefix.set(prefix, list);
  }
  // Primero `style` (lo que aplica jav_apply_style), después el resto por tamaño.
  const order = [...byPrefix.keys()].sort((a, b) => (a === "style" ? -1 : b === "style" ? 1 : byPrefix.get(b)!.length - byPrefix.get(a)!.length || a.localeCompare(b)));
  // Grupos y recuentos solo de los primeros prefijos: un documento con miles de prefijos no infla la respuesta.
  const shownPrefixes = order.slice(0, TOKEN_SUMMARY_LIMITS.prefixes);
  const groups = new Map<string, TokenEntry[]>();
  let shown = 0;
  for (let round = 0; shown < TOKEN_SUMMARY_LIMITS.tokens; round++) {
    let added = false;
    for (const prefix of shownPrefixes) {
      const name = byPrefix.get(prefix)![round];
      if (name === undefined || shown >= TOKEN_SUMMARY_LIMITS.tokens) continue;
      const variable = doc.variables[name]!;
      const list = groups.get(prefix) ?? [];
      list.push({ name: clip(name, TOKEN_SUMMARY_LIMITS.nameChars), type: variable.type, value: tokenValue(variable.value), ...(variable.axis && variable.values && Object.keys(variable.values).length ? { themed: true as const } : {}) });
      groups.set(prefix, list);
      shown++; added = true;
    }
    if (!added) break;
  }
  return {
    total: names.length, shown, truncated: shown < names.length,
    // Las claves vienen del documento: `defineProperty` deja `__proto__` como una clave propia más, sin tocar el prototipo.
    groups: toRecord([...groups].map(([p, list]) => [clip(p, TOKEN_SUMMARY_LIMITS.nameChars), list])),
    prefixes: toRecord(shownPrefixes.map((p) => [clip(p, TOKEN_SUMMARY_LIMITS.nameChars), byPrefix.get(p)!.length])),
    ...(order.length > shownPrefixes.length ? { prefixesOmitted: order.length - shownPrefixes.length } : {}),
    systems: detectSystems(doc, byPrefix),
  };
}

function detectSystems(doc: JavDocument, byPrefix: Map<string, string[]>): string[] {
  const out: string[] = [];
  if (byPrefix.has("style")) out.push("estilo de Jav aplicado (style.*)");
  const kitTokens = new Map<Record<string, Variable>, string[]>();
  // Un solo recorrido del documento, no uno por kit.
  const kitRoots = new Set(Object.values(KITS).flatMap(kitSections).map(section => section.kit.id));
  const present = new Set<string>();
  for (const page of doc.pages) walk(page.children, (node) => { if (kitRoots.has(node.id)) present.add(node.id); });
  for (const kit of Object.values(KITS)) {
    const sections = kitSections(kit);
    const count = sections.filter(section => present.has(section.kit.id)).length;
    if (count === sections.length) out.push(`kit «${kit.name}» importado (${kit.id})`);
    else if (count) out.push(`kit «${kit.name}» parcial (${count}/${sections.length} secciones, ${kit.id})`);
    const list = kitTokens.get(kit.variables) ?? [];
    list.push(kit.id);
    kitTokens.set(kit.variables, list);
  }
  // Un kit que amplía los tokens de otro (Referencias = $jav.* + $ref.*) solo cuenta si están sus tokens
  // propios: si no, cualquier documento con los de Jav parecería tener el kit ampliado.
  const sets = [...kitTokens];
  for (const [variables, ids] of sets) {
    const keys = Object.keys(variables);
    if (keys.length === 0) continue;
    const others = new Set(sets.filter(([v]) => v !== variables).flatMap(([v]) => Object.keys(v)));
    const own = keys.filter((k) => !others.has(k));
    const basis = own.length > 0 && own.length < keys.length ? own : keys;
    const hits = basis.filter((k) => Object.hasOwn(doc.variables, k)).length;
    if (hits / basis.length >= 0.8) out.push(`tokens del kit ${ids.join("/")} (${hits}/${basis.length})`);
  }
  if (doc.libraries?.length) out.push(`${doc.libraries.length} librería(s) compartida(s) vinculada(s)`);
  return out.slice(0, 12);
}

export interface SelectionDetail { id: string; type: string; name?: string; width?: JavNode["width"]; height?: JavNode["height"] }

/** Detalle de la selección (≤ 20), con capas de instancias incluidas. */
export function selectionDetails(doc: JavDocument, ids: readonly string[]): SelectionDetail[] {
  const find = layerLookup(doc);
  const out: SelectionDetail[] = [];
  for (const id of ids.slice(0, TOKEN_SUMMARY_LIMITS.selectionScan)) {
    if (out.length >= TOKEN_SUMMARY_LIMITS.selection) break;
    const node = isLayerId(id) ? find(id) : null;
    if (!node) continue;
    const name = label(node.name, 60);
    out.push({ id, type: node.type, ...(name ? { name } : {}), width: node.width, height: node.height });
  }
  return out;
}
