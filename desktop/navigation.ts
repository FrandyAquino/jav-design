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

/** Nombre de archivo de una descarga, sin carpetas ni caracteres que Windows no admite. */
export function safeDownloadName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f<>:"|?*]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 120);
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean);
  return clean && !reserved ? clean : "snapshot.html";
}
