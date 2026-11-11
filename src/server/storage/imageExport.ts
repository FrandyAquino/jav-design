import { extname } from "node:path";
import type { ExportFormat } from "../../core/model/types.ts";
import { EXPORT_ROOT, ExportPathError, exportTarget, writeGenerated } from "./exports.ts";

/**
 * Destino y escritura de `jav_export_image` (spec 027 · D6), fuera de `mcp.ts` para poder probarlos: `mcp.ts`
 * arranca un servidor stdio al importarse. Cualquier agente (también los externos) escribe solo en el sandbox,
 * porque el contenido es binario elegido por el render, no por quien llama.
 */

/** Extensiones válidas de `path` por formato: la extensión siempre dice lo que hay dentro. */
export const IMAGE_EXT: Record<ExportFormat, string[]> = {
  png: [".png"],
  jpeg: [".jpg", ".jpeg"],
  webp: [".webp"],
  pdf: [".pdf"],
};

/** Lo que devuelve el RPC `exportImage` y aquí importa: el formato que resolvió el render y sus bytes en base64. */
export interface ImageShot {
  format: ExportFormat;
  data?: unknown;
  /** Solo en PDF: el documento en base64. */
  pdf?: unknown;
}

const pdfNeedsPath = (root: string) => new Error(`PDF necesita path: indica un archivo .pdf dentro de ${root}`);

/** Destino validado antes de pedir la captura (un path inválido no debe costar un render); `null` = devolver la imagen. */
export function imageTarget(path: string | undefined, format: ExportFormat | undefined, root = EXPORT_ROOT): string | null {
  const target = path === undefined ? null : exportTarget(path, { sandbox: true, root });
  if (!target && format === "pdf") throw pdfNeedsPath(root);
  return target;
}

/** Sin path: la imagen en base64. Sin format, el ajuste guardado en la capa puede ser PDF y no hay imagen que devolver. */
export function inlineImage(shot: ImageShot, root = EXPORT_ROOT): string {
  if (shot.format === "pdf" || typeof shot.data !== "string") throw pdfNeedsPath(root);
  return shot.data;
}

/**
 * Escribe la captura en `target` con la extensión del formato que resolvió el render (no el pedido: el guardado en
 * la capa puede ser otro). Devuelve los bytes escritos.
 */
export async function writeImage(target: string, shot: ImageShot, overwrite: boolean | undefined, root = EXPORT_ROOT): Promise<number> {
  const base64 = shot.format === "pdf" ? shot.pdf : shot.data;
  if (typeof base64 !== "string") throw new Error("el servidor no devolvió la imagen");
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  await writeGenerated(target, bytes, { allowedExt: IMAGE_EXT[shot.format], overwrite, sandboxRoot: root });
  return bytes.length;
}

/**
 * Destino de `jav_export_presentation` (spec 029): obligatorio, siempre en el sandbox y `.pdf`. Se comprueba antes de
 * capturar porque un PDF de muchas diapositivas cuesta muchos renders.
 */
export function presentationTarget(path: string | undefined, root = EXPORT_ROOT, format: "pdf" | "pptx" = "pdf"): string {
  if (!path) throw new ExportPathError(`falta path: indica un archivo .${format} dentro de ${root}`);
  const target = exportTarget(path, { sandbox: true, root });
  if (extname(target).toLowerCase() !== `.${format}`) throw new ExportPathError(`la presentación se exporta como .${format}`);
  return target;
}
