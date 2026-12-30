// Recientes de Librerías: preferencia local por documento, acotada y sin autoridad. Solo guarda ids.

export const RECENT_KEY = "jav.libraries.recent";
export const MAX_RECENT = 8;
const MAX_DOCS = 20;
const MAX_ID = 200;

type Store = Record<string, string[]>;

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

const storage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID;

/** Lee y sanea: forma inesperada o datos de otra versión se descartan sin fallar. */
export function readRecentStore(raw: string | null): Store {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "null");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: Store = Object.create(null) as Store;
  for (const [doc, ids] of Object.entries(parsed as Record<string, unknown>).slice(-MAX_DOCS)) {
    if (!isId(doc) || !Array.isArray(ids)) continue;
    const clean = [...new Set(ids.filter(isId))].slice(0, MAX_RECENT);
    if (clean.length) out[doc] = clean;
  }
  return out;
}

/** Pone `id` el primero, sin duplicados, y recorta. Los documentos más antiguos salen primero. */
export function pushRecent(store: Store, docId: string, id: string): Store {
  if (!isId(docId) || !isId(id)) return store;
  const { [docId]: prev = [], ...rest } = store;
  const next = { ...rest, [docId]: [id, ...prev.filter((x) => x !== id)].slice(0, MAX_RECENT) };
  const docs = Object.keys(next);
  for (const old of docs.slice(0, Math.max(0, docs.length - MAX_DOCS))) delete next[old];
  return next;
}

/** Limpia ids que ya no son componentes del documento. Devuelve la lista vigente y si hubo cambios. */
export function liveRecent(store: Store, docId: string, exists: (id: string) => boolean): { ids: string[]; changed: boolean } {
  const prev = store[docId] ?? [];
  const ids = prev.filter(exists);
  return { ids, changed: ids.length !== prev.length };
}

export function loadRecent(): Store {
  return readRecentStore(storage()?.getItem(RECENT_KEY) ?? null);
}

export function saveRecent(store: Store): void {
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(store));
  } catch {
    // Sin almacenamiento disponible: los recientes son opcionales.
  }
}

export function rememberComponent(docId: string | null, id: string): void {
  if (docId) saveRecent(pushRecent(loadRecent(), docId, id));
}

/** Escribe la lista limpia de un documento (o la quita si queda vacía). */
export function pruneRecent(docId: string, ids: string[]): void {
  const store = loadRecent();
  if (ids.length) store[docId] = ids;
  else delete store[docId];
  saveRecent(store);
}
