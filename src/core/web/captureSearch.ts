// Navegador integrado (spec 066 · fase 4+, «Navegador integrado»): barra que acepta una dirección o un texto que se
// busca, buscador configurable e historial de búsquedas y páginas. Puro (sin Node, DOM ni React): lo comparten el
// servidor (que construye la URL de búsqueda y guarda el historial) y el editor (que decide qué es la entrada,
// valida lo que llega y filtra las sugerencias).
import { DESKTOP_CAPTURE_LIMITS } from "../editorProtocol.ts";
import { foldText } from "../model/text.ts";
import { isLocalhostName, normalizeUrlInput } from "./urlPolicy.ts";

// ── Buscadores ────────────────────────────────────────────────────────────────────────────────────────────────

/** Buscadores admitidos (lista cerrada). La URL se construye solo aquí, con `URL` + `URLSearchParams`. */
export type CaptureSearchEngine = "duckduckgo" | "google" | "bing" | "brave";
export const CAPTURE_SEARCH_ENGINES: readonly CaptureSearchEngine[] = Object.freeze(["duckduckgo", "google", "bing", "brave"]);
export const DEFAULT_SEARCH_ENGINE: CaptureSearchEngine = "duckduckgo";

interface EngineSpec {
  label: string;
  /** Origen https fijo: la búsqueda solo va aquí. */
  origin: string;
  path: string;
  param: string;
}

const ENGINES: Readonly<Record<CaptureSearchEngine, EngineSpec>> = Object.freeze({
  duckduckgo: { label: "DuckDuckGo", origin: "https://duckduckgo.com", path: "/", param: "q" },
  google: { label: "Google", origin: "https://www.google.com", path: "/search", param: "q" },
  bing: { label: "Bing", origin: "https://www.bing.com", path: "/search", param: "q" },
  brave: { label: "Brave Search", origin: "https://search.brave.com", path: "/search", param: "q" },
});

export const isSearchEngine = (x: unknown): x is CaptureSearchEngine => CAPTURE_SEARCH_ENGINES.includes(x as CaptureSearchEngine);
export const searchEngineLabel = (engine: CaptureSearchEngine): string => ENGINES[engine]?.label ?? ENGINES[DEFAULT_SEARCH_ENGINE].label;

export const CAPTURE_SEARCH_LIMITS = Object.freeze({
  /** Texto buscado (una línea). */
  queryChars: 256,
  /** Entrada de la barra antes de decidir (lo que pase de aquí se corta). */
  inputChars: 2048,
  /** Entradas del historial (en memoria y en disco). */
  historyEntries: 200,
  /** Texto de una entrada de página: `origen + ruta`. */
  visitChars: 512,
  /** `capture-history.json` leído. */
  historyBytes: 256 * 1024,
  /** Sugerencias bajo la barra. */
  suggestions: 8,
  /** Id de una entrada (hexadecimal). */
  idChars: 24,
});

const CONTROLS = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** Texto de búsqueda en una línea: sin controles ni saltos, espacios colapsados, con tope. Vacío si no queda nada. */
export function cleanQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.slice(0, CAPTURE_SEARCH_LIMITS.inputChars).replace(CONTROLS, " ").replace(/\s+/g, " ").trim().slice(0, CAPTURE_SEARCH_LIMITS.queryChars).trim();
}

/** URL de búsqueda del buscador elegido, o null si no hay texto. Nunca plantillas: origen fijo + un parámetro. */
export function searchUrl(engine: CaptureSearchEngine, raw: unknown): string | null {
  let query = cleanQuery(raw);
  if (!query) return null;
  const spec = ENGINES[isSearchEngine(engine) ? engine : DEFAULT_SEARCH_ENGINE];
  const build = (q: string) => {
    const url = new URL(spec.path, spec.origin);
    url.searchParams.set(spec.param, q);
    return url.href;
  };
  let href = build(query);
  // Codificado (CJK, emoji) puede pasar del tope de navegación: se recorta el texto por caracteres hasta que quepa.
  while (href.length > DESKTOP_CAPTURE_LIMITS.urlChars && query.length > 0) {
    query = [...query].slice(0, -Math.max(1, Math.ceil([...query].length / 16))).join("").trim();
    href = build(query);
  }
  return query ? href : null;
}

/** `origen + ruta` de la página de resultados de un buscador (para no llenar el historial de visitas con ellas). */
export function isSearchResultsPage(visit: string): boolean {
  return CAPTURE_SEARCH_ENGINES.some((e) => visit === `${ENGINES[e].origin}${ENGINES[e].path}`);
}

// ── Barra: dirección o búsqueda ──────────────────────────────────────────────────────────────────────────────

export type AddressIntent = { kind: "empty" } | { kind: "url"; url: string } | { kind: "search"; query: string };

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Nombre de host con al menos un punto y un dominio final de letras (también IDN). */
const HOSTNAME = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,63}|xn--[a-z0-9-]{1,59})\.?$/u;

/**
 * ¿Lo escrito es una dirección o un texto que buscar? Una dirección es `http(s)://…`, `localhost`, una IP o un
 * nombre con punto (con puerto y ruta opcionales). Todo lo demás se busca, también `javascript:…`, `file:…` o
 * `about:…` (como texto: nunca se abre ese esquema). Con espacios siempre es una búsqueda.
 */
export function addressIntent(raw: unknown): AddressIntent {
  if (typeof raw !== "string") return { kind: "empty" };
  const s = raw.slice(0, CAPTURE_SEARCH_LIMITS.inputChars).trim();
  if (!s) return { kind: "empty" };
  const search = (): AddressIntent => {
    const query = cleanQuery(s);
    return query ? { kind: "search", query } : { kind: "empty" };
  };
  if (/\s/.test(s) || /[\p{Cc}\p{Cf}]/u.test(s)) return search();
  if (/^https?:\/\//i.test(s)) return { kind: "url", url: normalizeUrlInput(s) };
  // Otro esquema (`javascript:`, `data:`, `file:`, `about:`, `mailto:`…) se busca como texto. `host:puerto` no es un
  // esquema.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return search();
  const authority = /^[^/?#]*/.exec(s)![0];
  // `usuario@host` o barras invertidas: ambiguo (un correo, una ruta de Windows); se busca, nunca se abre.
  if (authority.includes("@") || authority.includes("\\")) return search();
  const host = /^(\[[^\]]*\]|[^/:?#]*)/.exec(s)![1]!;
  // El nombre se canoniza como lo haría el navegador (IDN → punycode, separadores Unicode → «.»): `ejemplo.рф` y
  // `ejemplo.xn--p1ai` se tratan igual. La IP se mira en lo escrito (`1.5` no es una IP aunque `URL` la complete).
  let canonical = "";
  try {
    canonical = new URL(`http://${host}`).hostname;
  } catch {
    return search();
  }
  const looksLikeHost =
    isLocalhostName(canonical) || IPV4.test(host) || (host.startsWith("[") && host.endsWith("]")) || HOSTNAME.test(canonical);
  if (!looksLikeHost) return search();
  // Con el host canónico (`equipo。localhost` = `equipo.localhost`: mismo protocolo); IPv6 tal cual.
  const url = normalizeUrlInput(`${host.startsWith("[") ? host : canonical}${s.slice(host.length)}`);
  // Solo una URL http(s) completa y válida (un puerto con letras, `host:abc`, se busca como texto).
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return search();
  } catch {
    return search();
  }
  return { kind: "url", url };
}

// ── Historial ───────────────────────────────────────────────────────────────────────────────────────────────

/** `visit` = página visitada (`origen + ruta`, sin query ni fragmento); `search` = texto buscado. */
export type CaptureHistoryKind = "visit" | "search";
export const CAPTURE_HISTORY_KINDS: readonly CaptureHistoryKind[] = Object.freeze(["visit", "search"]);

export interface CaptureHistoryEntry {
  id: string;
  kind: CaptureHistoryKind;
  text: string;
  /** Milisegundos desde 1970. */
  at: number;
}

const ID_RE = new RegExp(`^[a-f0-9]{8,${CAPTURE_SEARCH_LIMITS.idChars}}$`);

/** `origen + ruta` de una URL http(s) sin credenciales (como `capture-last.json`), o null. */
export function historyVisitOf(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
  const out = `${url.origin}${url.pathname}`;
  return out.length <= CAPTURE_SEARCH_LIMITS.visitChars ? out : null;
}

/** Entrada con forma comprobada (al leer el archivo y al recibirla el editor), o null. */
export function historyEntryOf(x: unknown): CaptureHistoryEntry | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return null;
  if (!CAPTURE_HISTORY_KINDS.includes(r.kind as CaptureHistoryKind)) return null;
  if (typeof r.at !== "number" || !Number.isSafeInteger(r.at) || r.at < 0) return null;
  if (typeof r.text !== "string") return null;
  if (r.kind === "visit") {
    const visit = historyVisitOf(r.text);
    return visit === r.text ? { id: r.id, kind: "visit", text: visit, at: r.at } : null;
  }
  const query = cleanQuery(r.text);
  return query && query === r.text ? { id: r.id, kind: "search", text: query, at: r.at } : null;
}

/** Lista con forma comprobada, sin ids repetidos y con tope (lo que no vale se descarta). */
export function historyListOf(x: unknown): CaptureHistoryEntry[] {
  if (!Array.isArray(x)) return [];
  const out: CaptureHistoryEntry[] = [];
  const ids = new Set<string>();
  for (const item of x.slice(0, CAPTURE_SEARCH_LIMITS.historyEntries * 2)) {
    const e = historyEntryOf(item);
    if (!e || ids.has(e.id)) continue;
    ids.add(e.id);
    out.push(e);
    if (out.length >= CAPTURE_SEARCH_LIMITS.historyEntries) break;
  }
  return out;
}

/** Lo que se enseña de una página: sin `https://` ni la barra final de la raíz. */
export function historyVisitLabel(visit: string): string {
  return visit.replace(/^https?:\/\//i, "").replace(/^([^/]+)\/$/, "$1");
}

/**
 * Sugerencias para lo escrito: entradas que contienen el texto (sin mayúsculas ni tildes), primero las que empiezan
 * por él; las más recientes antes. Sin texto, las más recientes. Sin repetidos (mismo tipo y texto).
 */
export function historySuggestions(entries: readonly CaptureHistoryEntry[], input: string, max: number = CAPTURE_SEARCH_LIMITS.suggestions): CaptureHistoryEntry[] {
  const needle = foldText(input.trim());
  const seen = new Set<string>();
  const starts: CaptureHistoryEntry[] = [];
  const contains: CaptureHistoryEntry[] = [];
  const sorted = [...entries].sort((a, b) => b.at - a.at);
  for (const e of sorted) {
    const key = `${e.kind}\0${e.text}`;
    if (seen.has(key)) continue;
    const hay = foldText(e.kind === "visit" ? historyVisitLabel(e.text) : e.text);
    if (needle) {
      const i = hay.indexOf(needle);
      if (i < 0) continue;
      // Lo escrito tal cual (igual a la entrada) no se sugiere: ya está en la barra.
      if (hay === needle) continue;
      (i === 0 ? starts : contains).push(e);
    } else starts.push(e);
    seen.add(key);
  }
  return [...starts, ...contains].slice(0, Math.max(0, max));
}
