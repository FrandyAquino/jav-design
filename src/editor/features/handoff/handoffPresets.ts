import { designComponents } from '../../../core/handoff/componentMatch.ts';
import { nextRequirementId, REQUIREMENT_LIMITS, requirementsKey, requirementTextProblem, type DevRequirement } from '../../../core/model/devRequirements.ts';
import { oneLine } from '../../../core/model/text.ts';
import type { JavDocument, JavNode } from '../../../core/model/types.ts';

/**
 * Presets de entrega (U14): elecciones locales que se repiten al entregar un frame. Solo valores sugeridos:
 * formato de código, checklist de texto inerte y la raíz y huella de mapeos con que se guardó (para avisar si
 * cambiaron). Nunca rutas, secretos, comandos, proveedor, consumidor, recibos ni aceptaciones humanas: no conceden
 * permisos y no se aplican sin que la persona revise. La selección y los permisos vigentes siempre prevalecen.
 */
export const PRESET_KEY = 'jav.handoff.presets';
export const PRESET_VERSION = 1;
export const PRESET_LIMITS = Object.freeze({ presets: 8, name: 40, bytes: 16384 });
/** Formatos que ofrece hoy la pestaña Dev; otro valor guardado invalida el almacén. */
export const PRESET_FORMATS = ['html-css', 'react-tailwind'] as const;
export type PresetFormat = (typeof PRESET_FORMATS)[number];

export interface HandoffPreset {
  id: string;
  name: string;
  format: PresetFormat;
  checklist: string[];
  /** Huella opaca de las conexiones Code Connect al guardar (no guarda módulos ni nombres). */
  mappingKey: string;
  root?: { docId: string; frameId: string };
}
export interface PresetStore { presets: HandoffPreset[]; corrupt: boolean }

const ID = /^[a-z0-9-]{1,40}$/i;
const REF = /^[A-Za-z0-9._:/-]{1,200}$/;
const KEYS = new Set(['id', 'name', 'format', 'checklist', 'mappingKey', 'root']);
const empty = (corrupt: boolean): PresetStore => ({ presets: [], corrupt });

function parsePreset(v: unknown): HandoffPreset | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !KEYS.has(k))) return null;
  if (typeof o.id !== 'string' || !ID.test(o.id)) return null;
  if (typeof o.name !== 'string' || !o.name || oneLine(o.name, PRESET_LIMITS.name) !== o.name) return null;
  if (!PRESET_FORMATS.includes(o.format as PresetFormat)) return null;
  if (!Array.isArray(o.checklist) || o.checklist.length > REQUIREMENT_LIMITS.max) return null;
  if (!o.checklist.every((t) => typeof t === 'string' && requirementTextProblem(t) === null && t === t.trim())) return null;
  if (typeof o.mappingKey !== 'string' || !/^[0-9a-f]{1,16}$/.test(o.mappingKey)) return null;
  let root: HandoffPreset['root'];
  if (o.root !== undefined) {
    const r = o.root as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || Object.keys(r).length !== 2 || typeof r.docId !== 'string' || typeof r.frameId !== 'string' || !REF.test(r.docId) || !REF.test(r.frameId)) return null;
    root = { docId: r.docId, frameId: r.frameId };
  }
  return { id: o.id, name: o.name, format: o.format as PresetFormat, checklist: [...o.checklist as string[]], mappingKey: o.mappingKey, ...(root && { root }) };
}

/** Todo o nada: un almacén con una entrada inválida se ignora entero y se avisa; nunca se aplica a medias. */
export function readPresetStore(raw: string | null): PresetStore {
  if (raw === null) return empty(false);
  if (raw.length > PRESET_LIMITS.bytes * 4 || !fitsLimit(raw)) return empty(true);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return empty(true); }
  const o = parsed as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.version !== PRESET_VERSION || !Array.isArray(o.presets) || o.presets.length > PRESET_LIMITS.presets) return empty(true);
  const presets: HandoffPreset[] = [];
  for (const item of o.presets) {
    const p = parsePreset(item);
    if (!p || presets.some((q) => q.id === p.id)) return empty(true);
    presets.push(p);
  }
  return { presets, corrupt: false };
}

export const writePresetStore = (s: PresetStore) => JSON.stringify({ version: PRESET_VERSION, presets: s.presets });

/** Bytes UTF-8 reales del texto serializado (comillas y escapes incluidos). */
const byteLength = (text: string) => new TextEncoder().encode(text).length;
export const fitsLimit = (raw: string) => byteLength(raw) <= PRESET_LIMITS.bytes;

/**
 * Mismo nombre (sin mayúsculas) sustituye; el más reciente va primero y el más antiguo sale al llegar al tope.
 * Devuelve `null` si el resultado no se podría volver a leer (tamaño serializado o forma): el almacén no cambia.
 */
export function savePreset(s: PresetStore, p: HandoffPreset): PresetStore | null {
  const rest = s.presets.filter((q) => q.id !== p.id && q.name.toLowerCase() !== p.name.toLowerCase());
  const next = { presets: [p, ...rest].slice(0, PRESET_LIMITS.presets), corrupt: false };
  return roundTrips(next) ? next : null;
}
export const removePreset = (s: PresetStore, id: string): PresetStore => ({ presets: s.presets.filter((p) => p.id !== id), corrupt: false });

/** Lo que se escribe tiene que leerse igual: misma validación que la lectura, antes de confirmar. */
export function roundTrips(s: PresetStore): boolean {
  const raw = writePresetStore(s);
  if (!fitsLimit(raw)) return false;
  const back = readPresetStore(raw);
  return !back.corrupt && JSON.stringify(back.presets) === JSON.stringify(s.presets);
}

/**
 * Huella de las conexiones Code Connect del alcance real de la entrega: los mismos componentes que recibe el
 * contexto (`designComponents`, que sigue instancias anidadas y variantes con su propio tope y control de ciclos).
 */
export function mappingKey(frame: JavNode, doc: JavDocument): string {
  let list: [string, unknown][];
  try { list = designComponents(doc, frame).map((c) => [c.id, c.codeConnect ?? null]); } catch { list = []; }
  const text = JSON.stringify(list.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

export function presetFromCurrent(a: { name: string; docId: string; frame: JavNode; format: PresetFormat; id: string; doc?: JavDocument }): HandoffPreset {
  const name = oneLine(a.name, PRESET_LIMITS.name) || 'Preset';
  // Forma canónica (recortada y válida) para que lo guardado sea exactamente lo que el lector acepta.
  const checklist = (a.frame.devRequirements ?? []).map((r) => r.text.trim()).filter((t) => requirementTextProblem(t) === null).slice(0, REQUIREMENT_LIMITS.max);
  const root = REF.test(a.docId) && REF.test(a.frame.id) ? { docId: a.docId, frameId: a.frame.id } : undefined;
  const doc = a.doc ?? ({ version: 2, pages: [{ id: 'p', name: '', children: [a.frame] }], variables: {} } as unknown as JavDocument);
  return { id: a.id, name, format: a.format, checklist, mappingKey: mappingKey(a.frame, doc), ...(root && { root }) };
}

export interface PresetReview {
  /** `same`: guardado para esta raíz; `other`: era otra raíz u otro documento; se usará la actual. */
  root: 'same' | 'other' | 'none';
  mappings: 'same' | 'changed';
  formatChange: boolean;
  /** Op única (`update` con `expectedRequirements`) que solo se envía si la persona confirma. */
  checklistOps: { op: 'update'; id: string; expectedRequirements: string; props: { devRequirements: DevRequirement[] } } | null;
  /** Cambiar la lista deja históricas las comprobaciones humanas de la lista actual. */
  invalidatesChecks: boolean;
}

export function reviewPreset(p: HandoffPreset, cur: { docId: string; frame: JavNode; format: PresetFormat; doc: JavDocument }): PresetReview {
  const root = !p.root ? 'none' : p.root.docId === cur.docId && p.root.frameId === cur.frame.id ? 'same' : 'other';
  const now = (cur.frame.devRequirements ?? []).map((r) => r.text.trim());
  const differs = p.checklist.length > 0 && JSON.stringify(now) !== JSON.stringify(p.checklist);
  let list: DevRequirement[] = [];
  if (differs) for (const text of p.checklist) list = [...list, { id: nextRequirementId(list), text }];
  return {
    root,
    mappings: mappingKey(cur.frame, cur.doc) === p.mappingKey ? 'same' : 'changed',
    formatChange: p.format !== cur.format,
    checklistOps: differs ? { op: 'update', id: cur.frame.id, expectedRequirements: requirementsKey(cur.frame), props: { devRequirements: list } } : null,
    invalidatesChecks: differs && now.length > 0,
  };
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
export const loadPresets = (): PresetStore => { try { return readPresetStore(storage()?.getItem(PRESET_KEY) ?? null); } catch { return empty(true); } };
/** Devuelve `false` si el navegador no permite guardar (cuota, modo privado). */
export function storePresets(s: PresetStore): boolean {
  try { const st = storage(); if (!st) return false; if (s.presets.length) st.setItem(PRESET_KEY, writePresetStore(s)); else st.removeItem(PRESET_KEY); return true; } catch { return false; }
}

