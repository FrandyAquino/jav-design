// Comprobación de lo que devuelve el editor antes de escribirlo (Sprint 7 · R4): la firma de los bytes manda,
// nunca el `mimeType` que dice la respuesta. Una imagen vacía o de otro formato es un error de render (código 7).
import type { ImageFormat } from "./args.ts";
import { CliError } from "./errors.ts";

/** Tope de lo que se acepta del editor por imagen (el editor recorta a 4000 px por lado). */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 5 && ascii(b, 0, 5) === "%PDF-") return "pdf";
  return null;
}

const ascii = (b: Uint8Array, start: number, length: number) => String.fromCharCode(...b.subarray(start, start + length));

/** Ancho y alto del IHDR de un PNG (para la evidencia); `null` si no es PNG. */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (sniffImage(b) !== "png" || b.length < 24 || ascii(b, 12, 4) !== "IHDR") return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Base64 → bytes del formato pedido, o `CliError("render")`. */
export function decodeImage(base64: unknown, format: ImageFormat): Buffer {
  if (typeof base64 !== "string" || !base64) throw new CliError("render", "el editor no devolvió una imagen");
  if (base64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4) throw new CliError("render", "la imagen devuelta es demasiado grande");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new CliError("render", "la imagen devuelta no es base64 válido");
  const bytes = Buffer.from(base64, "base64");
  const got = sniffImage(bytes);
  if (got !== format) throw new CliError("render", `el editor devolvió ${got ?? "un formato desconocido"} en vez de ${format}`);
  if (format === "pdf" && !bytes.subarray(-1024).toString("latin1").includes("%%EOF")) throw new CliError("render", "el PDF devuelto está incompleto");
  return bytes;
}
