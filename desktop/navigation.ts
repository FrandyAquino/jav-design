/**
 * Qué hace la app de escritorio con cada URL a la que el editor (o un snapshot) intenta ir (puro, probado en
 * tests/desktop).
 *
 * - `editor`: mismo origen exacto, cualquier ruta salvo `/s/…` → navegación normal dentro del editor.
 * - `snapshot`: `/s/<token>` del propio servidor → ventana aparte, sin JavaScript ni Node y en sandbox; la página
 *   lleva además su CSP `sandbox` sin scripts (servidor).
 * - `snapshot-download`: `/s/<token>/download` → descarga (diálogo de guardar del sistema), nunca navegación.
 * - `external`: https → navegador del sistema.
 * - `deny`: todo lo demás (otros puertos u orígenes locales, `file:`, `javascript:`, rutas `/s/` mal formadas…).
 *
 * Se compara el texto exacto: una URL con `..`, `%2e`, consulta, fragmento o mayúsculas en `/S/` no se normaliza a
 * una ruta válida, se deniega (el servidor hace lo mismo con la ruta cruda).
 */

export type NavKind = "editor" | "snapshot" | "snapshot-download" | "external" | "deny";

export interface NavDecision {
  kind: NavKind;
  /** Token del snapshot (`snapshot` y `snapshot-download`). */
  token?: string;
}

const SNAPSHOT = /^\/s\/([A-Za-z0-9_-]{43})(\/download)?$/;

export function classifyUrl(url: string, editorOrigin: string): NavDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "deny" };
  }
  if (parsed.origin === editorOrigin && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
    const rest = url.startsWith(editorOrigin) ? url.slice(editorOrigin.length) : null;
    const looksSnapshot = /^\/s(?:\/|$)/i.test(parsed.pathname) || (rest !== null && /^\/s(?:\/|$)/i.test(rest));
    if (!looksSnapshot) return { kind: "editor" };
    const m = rest === null ? null : SNAPSHOT.exec(rest);
    if (!m) return { kind: "deny" };
    return { kind: m[2] ? "snapshot-download" : "snapshot", token: m[1]! };
  }
  if (parsed.protocol === "https:") return { kind: "external" };
  return { kind: "deny" };
}

/** URL canónica de un snapshot (la única que puede cargar su ventana). */
export const snapshotUrl = (editorOrigin: string, token: string) => `${editorOrigin}/s/${token}`;
export const snapshotDownloadUrl = (editorOrigin: string, token: string) => `${editorOrigin}/s/${token}/download`;

/**
 * ¿Puede salir esta descarga? Solo `blob:` del origen del editor, `data:` y la descarga de un snapshot propio. Un enlace
 * directo a `/api/…` se cancela: el editor descarga por `fetch` + `blob:` (`editor/services/fileDownload.ts`).
 */
export function isAllowedDownload(url: string, editorOrigin: string): boolean {
  return url.startsWith(`blob:${editorOrigin}/`) || url.startsWith("data:") || classifyUrl(url, editorOrigin).kind === "snapshot-download";
}

/**
 * Nombre de archivo de una descarga, sin carpetas ni caracteres que Windows no admite. La extensión se conserva al
 * recortar y al sustituir un nombre reservado (un `.jav` sigue siendo `.jav`).
 */
export function safeDownloadName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f<>:"|?*]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(clean)?.[0] ?? "";
  // Tope en unidades UTF-16 (≤ 240 bytes en UTF-8, bajo los 255 de APFS/NTFS) sin partir un par sustituto.
  let stem = "";
  for (const ch of clean.slice(0, clean.length - ext.length)) {
    if (stem.length + ch.length > 120 - ext.length) break;
    stem += ch;
  }
  stem = stem.replace(/[.\s]+$/g, "");
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem.split(".")[0] ?? "");
  return stem && !reserved ? stem + ext : `snapshot${ext || ".html"}`;
}
