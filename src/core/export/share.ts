// Sprint 7 · snapshots compartidos de solo lectura: contrato puro entre servidor y editor (límites, textos, forma
// de la lista). Sin Node, DOM ni React. El HTML del snapshot lo arma `shareHtml.ts`; las fuentes, `shareFonts.ts`.
import { safeBaseName } from "../model/safe.ts";

/** Token del enlace: 32 bytes aleatorios en base64url (sin relleno) = 43 caracteres. */
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** Id del snapshot: SHA-256 del token en hexadecimal. También es el nombre de sus archivos en disco. */
export const SHARE_ID_RE = /^[a-f0-9]{64}$/;
/** Ruta pública: `/s/<token>` (ver) y `/s/<token>/download` (descargar). */
export const SHARE_ROUTE_PREFIX = "/s/";

export const SHARE_LIMITS = {
  /** Snapshots activos por documento. */
  perDocument: 20,
  /** Snapshots activos en total (todos los documentos). */
  total: 100,
  /** Tamaño máximo del HTML de un snapshot (con imágenes y fuentes dentro). */
  bytes: 40 * 1024 * 1024,
  /** Tamaño máximo sumando todos los snapshots guardados. */
  totalBytes: 400 * 1024 * 1024,
} as const;

/** Mensajes para la persona. El servidor solo reenvía estos (y los de `ShareError`); lo demás es genérico. */
export const SHARE_ERRORS = {
  docMissing: "Ese documento ya no existe.",
  missing: "Ese snapshot ya no existe o se revocó.",
  busy: "Ya se está creando un snapshot; espera a que termine.",
  perDocument: `Este documento ya tiene ${SHARE_LIMITS.perDocument} snapshots. Revoca alguno para crear otro.`,
  total: `Ya hay ${SHARE_LIMITS.total} snapshots guardados. Revoca alguno para crear otro.`,
  tooBig: `El snapshot pasaría de ${SHARE_LIMITS.bytes / (1024 * 1024)} MB con sus imágenes y fuentes. Reduce o comprime imágenes y vuelve a intentarlo.`,
  totalBytes: `Los snapshots guardados ocupan ya casi ${SHARE_LIMITS.totalBytes / (1024 * 1024)} MB. Revoca alguno para crear otro.`,
  icons: "No se pudieron cargar los trazados de los iconos para incrustarlos. Vuelve a intentarlo.",
  unsafe: "El contenido generado no pasó la comprobación de seguridad del snapshot; no se guardó nada.",
  create: "No se pudo crear el snapshot.",
  list: "No se pudo leer la lista de snapshots.",
  revoke: "No se pudo revocar el snapshot.",
  unavailable: "Los snapshots no están disponibles en este servidor.",
} as const;

const quoted = (names: readonly string[]) => names.map((n) => `«${n}»`).join(", ");

/** Imágenes fuera del documento (http(s) o rutas): el snapshot no las pide a la red, así que no se crea. */
export function remoteImagesError(names: readonly string[], count: number): string {
  const what = count === 1 ? "una imagen que no está guardada" : `${count} imágenes que no están guardadas`;
  const where = names.length ? ` (por ejemplo en ${quoted(names)})` : "";
  return `El documento usa ${what} dentro del archivo${where}. El snapshot no descarga imágenes de internet ni de otras rutas: sustitúyelas por imágenes subidas (arrastra el archivo al lienzo) y vuelve a intentarlo.`;
}

/** Fuente de Google que no está en la caché local ni se pudo descargar. */
export function fontMissingError(family: string): string {
  return `No se pudo incrustar la fuente «${family}»: no está en la caché local de Jav y no se pudo descargar de Google Fonts. Conéctate a internet (o desactiva JAV_FONTS_OFFLINE) y vuelve a intentarlo.`;
}

/** Error con un texto apto para la persona (el WS lo reenvía tal cual). */
export class ShareError extends Error {}

/** Aviso honesto de alcance: el servidor de Jav solo escucha en 127.0.0.1 y rechaza otros Host. */
export const SHARE_LOCAL_ONLY =
  "El enlace solo se abre en este equipo y mientras Jav esté en marcha: el servidor escucha únicamente en 127.0.0.1 y no es accesible desde otros dispositivos, la red local ni internet. Para enviarlo a otra persona, descarga el archivo HTML: funciona sin Jav y sin conexión.";

export const SHARE_IDE_ONLY =
  "En el IDE, el enlace solo funciona en este equipo mientras este documento está abierto. Al cerrarlo se eliminan los snapshots de la sesión. Descarga el HTML para conservar una copia o enviarla a otra persona: funciona sin Jav y sin conexión.";

/** Qué incluye un snapshot (se enseña en el diálogo y en la cabecera del propio snapshot). */
export const SHARE_SCOPE =
  "Copia fija de solo lectura de todo el documento (todas sus páginas visibles) con imágenes, fuentes e iconos dentro. Lo que edites después no la cambia.";

/** Revocar: qué hace y qué no. */
export const SHARE_REVOKE_NOTE = "Revocar desactiva el enlace para siempre. Las copias que ya se descargaron no se pueden borrar.";

export interface ShareInfo {
  analytics?: boolean;
  /** SHA-256 del token (64 hex): identifica el snapshot para revocarlo. */
  id: string;
  /** Enlace local exacto (`http://127.0.0.1:<puerto>/s/<token>`). */
  url: string;
  /** Enlace de descarga (`…/download`). */
  downloadUrl: string;
  /** Nombre del documento al crear el snapshot (congelado). */
  title: string;
  pages: number;
  bytes: number;
  /** Revisión del documento capturada (marca opaca del servidor). */
  revision: string;
  /** ISO 8601. */
  createdAt: string;
  /** Nombre de archivo de la descarga. */
  fileName: string;
}

export interface ShareListView {
  /** Snapshots del documento pedido, del más reciente al más antiguo. */
  items: ShareInfo[];
  /** Snapshots de documentos que ya no existen (para poder revocarlos). */
  orphans: ShareInfo[];
  total: number;
  limits: { perDocument: number; total: number; bytes: number };
}

/** `<título>-snapshot-AAAAMMDD-HHMM.html` (UTC), sin rutas ni caracteres raros. */
export function shareFileName(title: string, createdAt: string): string {
  const base = safeBaseName(title, "documento", "-");
  const d = new Date(createdAt);
  const stamp = Number.isFinite(d.getTime())
    ? `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`
    : "snapshot";
  return `${base}-snapshot-${stamp}.html`;
}

const pad = (n: number) => String(n).padStart(2, "0");

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const LOCAL_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/s\/[A-Za-z0-9_-]{43}(?:\/(?:download|view))?$/;

/** Valida un `ShareInfo` que llega por la red (el editor no se fía de la forma). */
export function parseShareInfo(raw: unknown): ShareInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 64);
  const url = str(r.url, 200);
  const downloadUrl = str(r.downloadUrl, 220);
  const title = str(r.title, 200);
  const revision = str(r.revision, 64);
  const createdAt = str(r.createdAt, 40);
  const fileName = str(r.fileName, 200);
  const pages = typeof r.pages === "number" && Number.isInteger(r.pages) && r.pages >= 0 && r.pages <= 1000 ? r.pages : null;
  const bytes = typeof r.bytes === "number" && Number.isInteger(r.bytes) && r.bytes >= 0 ? r.bytes : null;
  if (!id || !SHARE_ID_RE.test(id) || !url || !LOCAL_URL.test(url) || !downloadUrl || !LOCAL_URL.test(downloadUrl)) return null;
  if (!title || !revision || !createdAt || !fileName || pages === null || bytes === null) return null;
  return { id, url, downloadUrl, title, pages, bytes, revision, createdAt, fileName, ...(r.analytics === true ? { analytics: true } : {}) };
}

export function parseShareListView(raw: unknown): ShareListView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.items) || !Array.isArray(r.orphans)) return null;
  const items = r.items.map(parseShareInfo);
  const orphans = r.orphans.map(parseShareInfo);
  if (items.some((i) => !i) || orphans.some((i) => !i)) return null;
  const total = typeof r.total === "number" && Number.isInteger(r.total) && r.total >= 0 ? r.total : null;
  const l = r.limits as Record<string, unknown> | undefined;
  const limit = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
  const perDocument = limit(l?.perDocument);
  const totalLimit = limit(l?.total);
  const bytes = limit(l?.bytes);
  if (total === null || !perDocument || !totalLimit || !bytes) return null;
  return { items: items as ShareInfo[], orphans: orphans as ShareInfo[], total, limits: { perDocument, total: totalLimit, bytes } };
}
