/**
 * Validación de valores que acaban dentro de CSS, atributos o código generado (canvas, HTML y TSX exportados).
 * Los documentos, kits y agentes son entrada no confiable: un color o un icono no pueden traer comillas,
 * llaves, `;` ni `url(` que permitan romper el contexto donde se insertan.
 */

import type { ExportFormat, ExportSetting } from "./types.ts";

const VAR_REF = /^\$[\w.-]+$/;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAMED = /^[a-z]{3,20}$/i;
const COLOR_FN =
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient)\([\w#%.,()\s/+-]*\)$/i;
/** Funciones CSS que cargan recursos o ejecutan algo: nunca dentro de un color. */
const FORBIDDEN_FN = /\b(?:url|src|image|image-set|element|cross-fade|expression|paint|env|attr)\s*\(/i;

/** Paréntesis equilibrados: un "(" sin cerrar se comería el resto del CSS donde se inserta. */
function balanced(v: string): boolean {
  let depth = 0;
  for (const ch of v) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

/** Color CSS seguro: `$variable`, hex, nombre, función de color o degradado sin recursos externos. */
/** Color escrito a mano: un hex sin «#» (como en Figma) lo recibe; lo demás queda igual. */
export const typedColor = (raw: string): string => {
  const c = raw.trim();
  return /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ? `#${c}` : c;
};

export function isSafeColor(value: string): boolean {
  const v = value.trim();
  if (v.length === 0 || v.length > 300) return false;
  if (VAR_REF.test(v) || HEX.test(v) || NAMED.test(v)) return true;
  return COLOR_FN.test(v) && !FORBIDDEN_FN.test(v) && balanced(v);
}

/** Color de una parada de degradado: un color seguro que no sea a su vez un degradado. */
export const isSafeStopColor = (value: string) => isSafeColor(value) && !/gradient\(/i.test(value);

/** Nombre de icono Lucide: letras, números, espacios, _ y -. */
export const isSafeIdent = (value: string) => /^[A-Za-z0-9 _-]{1,64}$/.test(value) || VAR_REF.test(value);

/** Familia tipográfica: como un identificador, más el punto ("Inter 4.0"). */
export const isSafeFont = (value: string) => /^[A-Za-z0-9 ._-]{1,64}$/.test(value) || VAR_REF.test(value);

/** Texto que va dentro de un comentario de código (// o /* *\/): una sola línea y sin cerrar el comentario. */
export const commentSafe = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\*\//g, "*").slice(0, 120);

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml|bmp|x-icon|vnd\.microsoft\.icon|tiff|heic|heif);base64,[A-Za-z0-9+/=]+$/;
const HTTP_URL = /^https?:\/\/[^\s"'`<>\\{}]+$/;
const RELATIVE = /^(?!\/\/)[\w./-]+$/;

/** URL de imagen: http(s), data:image en base64 o ruta relativa. Nada de javascript:, data:text…, ni comillas. */
export function isSafeSrc(value: string): boolean {
  if (value.length > 4_500_000) return false;
  return VAR_REF.test(value) || DATA_IMAGE.test(value) || HTTP_URL.test(value) || RELATIVE.test(value);
}

/** Valor de variable de tipo texto: sin caracteres que rompan CSS o código. */
export const isSafeText = (value: string) => value.length <= 500 && !/[{}<>`\\;]/.test(value);

/** Último filtro en el punto de salida: quita lo que podría escapar de un valor CSS o de una cadena. */
export function cssSafe(value: string): string {
  const forbidden = new RegExp(FORBIDDEN_FN.source, "gi");
  let v = value.replace(/["'`\\;{}<>$]/g, "");
  // Sin funciones de recursos ni `/*` / `*/` (un comentario sin cerrar se comería el resto del tema
  // exportado). Se repite hasta que no cambie: quitar uno puede formar otro (`//**` → `/*`, `ur/**/l(` → `url(`).
  for (let prev = ""; prev !== v; ) {
    prev = v;
    v = v.replace(forbidden, "").replace(/\/\*|\*\//g, "");
  }
  return v;
}

/**
 * Nombre de página: 1–60 caracteres tras recortar, sin saltos de línea ni control, sin `< > { } \` \\`,
 * sin empezar por `@` (alias del lote) y distinto de `*` (todas las páginas en búsquedas).
 */
export function isSafePageName(value: string): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  return v.length > 0 && v.length <= 60 && !v.startsWith("@") && v !== "*" && !/[\u0000-\u001f\u007f\u2028\u2029<>{}`\\]/.test(v);
}

/**
 * Claves que nunca pueden venir del documento, de un agente ni de un archivo importado: escritas con `obj[clave]` en
 * un objeto normal tocan `Object.prototype` (contaminación del prototipo).
 */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Id de nodo que llega como parámetro (RPC, WS): letras, números, `_` y `-`, ≤ 128, y nunca una clave de
 * `Object.prototype`. Sin «/»: no apunta dentro de una instancia (ahí no se inserta ni se copia).
 */
export function isNodeIdParam(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,128}$/.test(value) && !RESERVED_KEYS.has(value);
}

/**
 * Id de eje o de modo de tema: minúsculas ASCII, números y guiones, empezando por letra (máx. 32).
 * Va tal cual a selectores CSS (`[data-theme-modo="oscuro"]`) y atributos JSX.
 */
export function isSafeThemeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(value) && !RESERVED_KEYS.has(value);
}

/** Nombre visible de eje o modo: 1–32 caracteres tras recortar, sin control ni `< > { } \` \\`. */
export function isSafeThemeName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const v = value.trim();
  return v.length > 0 && v.length <= 32 && !/[\u0000-\u001f\u007f\u2028\u2029<>{}`\\]/.test(v);
}

const HREF_PATTERNS = [
  /^https?:\/\/[^\s"'`<>\\{}]+$/,
  /^mailto:[^\s"'`<>\\{}]+$/,
  /^tel:[+\d\s().-]{3,32}$/,
  /^#[\w-]{1,64}$/,
  /^\/(?!\/)[\w./~%?=&#-]*$/,
];

/**
 * Enlace de un texto o frame (solo se usa al exportar): http(s), mailto, tel, #ancla o ruta absoluta.
 * Lista blanca de esquemas: `javascript:`, `data:` o `//host` no encajan en ninguno.
 */
export function isSafeHref(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2000 && HREF_PATTERNS.some((re) => re.test(value));
}

/** Nombre de archivo de fuente: 1–80 caracteres, sin barras, control ni caracteres que rompan CSS o comentarios. */
export function isSafeFontFile(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 80 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f\u2028\u2029\/\\<>{}`"';*]/.test(value)
  );
}

const EXPORT_EXT: Record<ExportFormat, string> = { png: ".png", jpeg: ".jpg", webp: ".webp", pdf: ".pdf" };

/**
 * Base de un nombre de archivo sin extensión: sin separadores de ruta, controles ni puntos iniciales (ni `..` ni
 * archivos ocultos), ≤ 80 caracteres. Un único saneado para todas las descargas: una corrección aquí llega a todas.
 * `joiner` "-" convierte también espacios en guiones (nombres de archivo de código).
 */
export function safeBaseName(name: string, fallback: string, joiner: " " | "-" = " "): string {
  return (
    name
      .normalize("NFC")
      .replace(/[^\p{L}\p{N} ._-]+/gu, "-")
      .replace(joiner === "-" ? /[\s-]+/g : /\s+/g, joiner)
      .replace(/^[\s.-]+|[\s.-]+$/g, "")
      .slice(0, 80)
      .replace(/[\s.-]+$/g, "") || fallback
  );
}

/**
 * Nombre de archivo para descargar una capa (spec 027 · D2): base saneada (`safeBaseName`), sufijo `@2x`/`@3x`
 * y extensión del formato.
 */
export function exportFileName(name: string, setting: ExportSetting): string {
  return `${safeBaseName(name, "capa")}${setting.scale > 1 ? `@${setting.scale}x` : ""}${EXPORT_EXT[setting.format]}`;
}
