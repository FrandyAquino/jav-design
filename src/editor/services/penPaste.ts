import { PEN_CONVERT_ERRORS, penToPasteNode } from "../../core/pen/penConvert.ts";
import { PEN_PASTE_ERRORS, PenImportError, readPenPayload } from "../../core/pen/penClipboard.ts";
import { PEN_CONVERT_LIMITS } from "../../core/pen/penLimits.ts";
import { penStaticAsset } from "../../core/pen/penStaticAsset.ts";
import type { PenImages } from "../../core/pen/penShared.ts";
import type { NodeInput } from "../../core/model/schema.ts";

/**
 * Pegado de Pen dentro del worker (spec 064 · D7): lee el `text/html`, convierte con `core/pen` y lista las
 * imágenes que trae (solo sus `url`; los bytes no viajan en el portapapeles). Puro: sin store, socket, DOM ni red,
 * así se prueba en Node. Las imágenes que la persona elige llegan ya comprobadas (`PreparedPenImage`) y se buscan
 * por nombre de archivo, nunca por ruta.
 */

/** Imagen ya leída de la carpeta elegida: `data:` comprobado por bytes (`prepareImage`) y medidas reales. */
export interface PreparedPenImage {
  src: string;
  width: number;
  height: number;
}

export const PEN_IMAGE_LIMITS = {
  /** `url` distintas que se listan (y archivos distintos que se leen). */
  maxImages: 500,
  /** Longitud de una `url` de Pen que se considera; más larga, se ignora. */
  maxUrlChars: 4096,
  /** Nombre de archivo (basename) que se considera. */
  maxNameChars: 255,
  /** Caracteres de `data:` que pueden entrar en el documento entre todos los usos (como en Figma). */
  budgetChars: 16_000_000,
  /** Capas crudas que se recorren buscando imágenes (las de la conversión, con margen). */
  maxWalk: PEN_CONVERT_LIMITS.maxNodes,
  maxDepth: PEN_CONVERT_LIMITS.maxDepth,
} as const;

/** Motivo del pegado cuyo `insert` no cabe en un mensaje del socket. */
export const REASON_PEN_TOO_BIG = "lo copiado es demasiado grande para pegarlo (más de 24 MB); copia menos capas";
const MAX_INSERT_CHARS = 24 * 1024 * 1024;

/**
 * Nombre de archivo de una `url` de Pen (`./img/a.png`, `file:///…/A.PNG?x#y`) en minúsculas, o null si no hay
 * uno usable. Solo el último segmento: nunca rutas, `.`, `..`, separadores ni caracteres de control.
 */
export function penImageName(url: string): string | null {
  if (url.length === 0 || url.length > PEN_IMAGE_LIMITS.maxUrlChars) return null;
  let end = url.length;
  for (const c of ["?", "#"]) {
    const i = url.indexOf(c);
    if (i >= 0 && i < end) end = i;
  }
  const path = url.slice(0, end);
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  let name = path.slice(cut + 1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // Escape roto: se usa tal cual (el archivo de la carpeta también se compara tal cual).
  }
  name = name.trim().toLowerCase();
  if (!name || name === "." || name === ".." || name.length > PEN_IMAGE_LIMITS.maxNameChars) return null;
  // Tras decodificar, un `%2F` no puede convertir el nombre en una ruta.
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || name[i] === "/" || name[i] === "\\") return null;
  }
  return name;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `url` distintas de los rellenos `image` del árbol crudo de Pen (en orden de aparición), con topes de capas,
 * profundidad y cantidad. Solo las que tienen un nombre de archivo usable.
 */
export function penImageUrls(roots: readonly unknown[]): string[] {
  const out = new Set<string>();
  const stack: { raw: unknown; depth: number }[] = [...roots].reverse().map((raw) => ({ raw, depth: 0 }));
  let seen = 0;
  while (stack.length > 0 && seen < PEN_IMAGE_LIMITS.maxWalk && out.size < PEN_IMAGE_LIMITS.maxImages) {
    const { raw, depth } = stack.pop()!;
    if (!isObj(raw) || depth > PEN_IMAGE_LIMITS.maxDepth) continue;
    seen++;
    const asset = penStaticAsset(raw);
    if (asset) out.add(asset);
    if (out.size >= PEN_IMAGE_LIMITS.maxImages) break;
    const fills = Array.isArray(raw.fill) ? raw.fill : [raw.fill];
    for (const f of fills) {
      if (isObj(f) && f.type === "image" && f.enabled !== false && typeof f.url === "string" && penImageName(f.url)) out.add(f.url);
      if (out.size >= PEN_IMAGE_LIMITS.maxImages) break;
    }
    if (Array.isArray(raw.children)) for (let i = raw.children.length - 1; i >= 0; i--) stack.push({ raw: raw.children[i], depth: depth + 1 });
  }
  return [...out];
}

/** `PenImages` del contrato de `core/pen` sobre las imágenes preparadas (clave: nombre de archivo en minúsculas). */
export function penImagesFrom(prepared: ReadonlyMap<string, PreparedPenImage>, budgetChars: number = PEN_IMAGE_LIMITS.budgetChars): PenImages {
  return {
    get(url: string) {
      const name = typeof url === "string" ? penImageName(url) : null;
      return (name && prepared.get(name)) || null;
    },
    budget: { chars: budgetChars },
  };
}

export interface PenPasteJob {
  html: string;
  at: { x: number; y: number };
  /** Imágenes elegidas por la persona (nombre → imagen). Sin ellas, marcadores grises. */
  images?: readonly (readonly [string, PreparedPenImage])[];
}

export interface PenPasteResult {
  node: NodeInput;
  warnings: string[];
  /** `url` de imágenes de lo copiado (para ofrecer la carpeta). */
  imageUrls: string[];
}

/** Errores conocidos con un motivo para la persona; cualquier otro, «no se pudo leer» (sin detalles internos). */
const KNOWN_REASONS: ReadonlySet<string> = new Set<string>([...Object.values(PEN_PASTE_ERRORS), ...Object.values(PEN_CONVERT_ERRORS)]);
export function penReasonOf(err: unknown): string {
  if (err instanceof PenImportError && err.message) return err.message;
  // `core/pen` lanza `Error` a propósito con su motivo; TypeError/RangeError serían fallos internos.
  if (err instanceof Error && err.constructor === Error && err.message && (KNOWN_REASONS.has(err.message) || err.message.startsWith("lo copiado "))) return err.message;
  return PEN_PASTE_ERRORS.unreadable;
}

/** El trabajo del worker. Lanza con un motivo de `penReasonOf`. */
export function runPenPasteJob(job: PenPasteJob): PenPasteResult {
  const payload = readPenPayload(job.html);
  if (!payload) throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  const { nodes: roots, vars } = payload;
  const prepared = new Map<string, PreparedPenImage>();
  for (const entry of job.images ?? []) {
    if (prepared.size >= PEN_IMAGE_LIMITS.maxImages) break;
    const [name, img] = entry;
    if (typeof name === "string" && isObj(img) && typeof img.src === "string" && img.src.startsWith("data:image/")) prepared.set(name, img);
  }
  const res = penToPasteNode(roots, job.at, { vars, images: prepared.size ? penImagesFrom(prepared) : null });
  const json = JSON.stringify({ op: "insert", parent: null, node: res.node });
  if (json.length > MAX_INSERT_CHARS || new TextEncoder().encode(json).byteLength > MAX_INSERT_CHARS) throw new PenImportError(REASON_PEN_TOO_BIG);
  return { node: res.node, warnings: res.warnings, imageUrls: penImageUrls(roots) };
}
