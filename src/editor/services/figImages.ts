import { MAX_CANVAS_IMAGE_BYTES, type AttachmentType } from "../../core/agents/chat.ts";
import type { FigImages } from "../../core/figma/figPaints.ts";
import { encodeBase64 } from "../../core/model/fontInfo.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";

/**
 * Imágenes de un `.fig` (spec 026 · D9b), dentro del worker: solo las que usa el documento, de los bytes del
 * propio ZIP (nada va a la red). Raster detectado por magic bytes (`sniffImage`; SVG nunca); ≤ 3 MB y lados
 * ≤ 8000 px → `data:` tal cual; si no, se recomprime a WebP con `createImageBitmap` + `OffscreenCanvas` (lado
 * 4096 y calidad 0,85; después 2048 y 0,75). Lo que no se puede preparar no está en el mapa y la conversión
 * pone un marcador gris con su aviso. El presupuesto de 16 M caracteres por uso lo aplica `core` (`figFills`).
 */

const MB = 1024 * 1024;

export const FIG_IMAGE_LIMITS = {
  /** `data:` final, en bytes de imagen (el mismo tope que pegar una imagen en el canvas). */
  maxBytes: MAX_CANVAS_IMAGE_BYTES,
  maxSide: 8000,
  /** Archivo de imagen más grande que esto → marcador sin decodificar. */
  maxFileBytes: 32 * MB,
  /** Píxeles que se aceptan decodificar (≈ 400 MB de RGBA): las medidas salen de la cabecera, antes. */
  maxDecodePixels: 100_000_000,
  maxImages: 500,
  /** Pasos de recompresión, en orden. */
  steps: [
    { side: 4096, quality: 0.85 },
    { side: 2048, quality: 0.75 },
  ],
} as const;

const MIME: Record<AttachmentType, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export interface PreparedImage {
  src: string;
  width: number;
  height: number;
}

/** Recomprime una imagen a lado ≤ `side`; `null` si no se puede (sin `OffscreenCanvas`, imagen rota…). */
export type Recompress = (bytes: Uint8Array, info: ImageInfo, side: number, quality: number) => Promise<Uint8Array | null>;

/** `data:` de unos bytes ya detectados. */
export const dataUrl = (bytes: Uint8Array, info: ImageInfo): string => `data:${MIME[info.type]};base64,${encodeBase64(bytes)}`;

/** ¿Cabe tal cual? */
export function fitsAsIs(bytes: Uint8Array, info: ImageInfo): boolean {
  return bytes.length <= FIG_IMAGE_LIMITS.maxBytes && info.width <= FIG_IMAGE_LIMITS.maxSide && info.height <= FIG_IMAGE_LIMITS.maxSide;
}

/** Recompresión del navegador (solo en el worker): WebP con `OffscreenCanvas`. */
export const browserRecompress: Recompress = async (bytes, info, side, quality) => {
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[info.type] }));
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height, 1));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality });
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
};

/** Una imagen → `data:` listo, o `null` (marcador). */
export async function prepareImage(bytes: Uint8Array, recompress: Recompress = browserRecompress): Promise<PreparedImage | null> {
  if (bytes.length > FIG_IMAGE_LIMITS.maxFileBytes) return null;
  const info = sniffImage(bytes);
  if (!info) return null;
  if (fitsAsIs(bytes, info)) return { src: dataUrl(bytes, info), width: info.width, height: info.height };
  if (info.width * info.height > FIG_IMAGE_LIMITS.maxDecodePixels) return null;
  for (const { side, quality } of FIG_IMAGE_LIMITS.steps) {
    // Un fallo al recomprimir es un marcador, no un error de todo el archivo.
    const out = await recompress(bytes, info, side, quality).catch(() => null);
    if (!out) return null;
    // Lo que devuelve el navegador también es dato: se vuelve a detectar y a medir.
    const outInfo = sniffImage(out);
    if (outInfo && fitsAsIs(out, outInfo)) return { src: dataUrl(out, outInfo), width: outInfo.width, height: outInfo.height };
  }
  return null;
}

/**
 * Prepara las imágenes usadas (`figImageUses`: hash → usos), como mucho 500 distintas (las más usadas
 * primero, a igualdad en el orden en que aparecen). Un hash sin archivo en el ZIP no entra.
 */
export async function prepareFigImages(
  images: ReadonlyMap<string, Uint8Array>,
  uses: ReadonlyMap<string, number>,
  recompress: Recompress = browserRecompress,
): Promise<FigImages & { size: number }> {
  const ready = new Map<string, PreparedImage>();
  const wanted = [...uses.entries()]
    .filter(([hash]) => images.has(hash))
    .sort((a, b) => b[1] - a[1])
    .slice(0, FIG_IMAGE_LIMITS.maxImages);
  for (const [hash] of wanted) {
    const prepared = await prepareImage(images.get(hash)!, recompress);
    if (prepared) ready.set(hash, prepared);
  }
  return { get: (hash) => ready.get(hash.toLowerCase()) ?? null, has: (hash) => images.has(hash.toLowerCase()), size: ready.size };
}
