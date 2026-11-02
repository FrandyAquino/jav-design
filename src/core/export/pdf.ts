/**
 * PDF raster mínimo (spec 027 · D4): una página por imagen JPEG, embebida tal cual con `DCTDecode`.
 * Puro y sin dependencias; lo usan la descarga del editor, `jav_export_image` y las presentaciones (spec 029).
 * El tamaño de página va en puntos (px CSS × 0.75); la imagen puede tener más resolución (escala 2× o 3×).
 */

export interface PdfPage {
  /** Bytes de un JPEG (baseline o progresivo). */
  jpeg: Uint8Array;
  /** Tamaño de la página en px CSS (no el de la imagen). */
  width: number;
  height: number;
}

export const MAX_PDF_PAGES = 500;
const PT_PER_PX = 0.75;

export class PdfError extends Error {}

/** Ancho, alto y componentes de color del marcador SOF de un JPEG, o null si no es un JPEG legible. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number; components: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    // Relleno (0xFF repetidos) y marcadores sin longitud.
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.length) return null;
    // SOF0…SOF15 salvo DHT (C4), JPG (C8) y DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 8) return null;
      const height = (bytes[i + 5]! << 8) | bytes[i + 6]!;
      const width = (bytes[i + 7]! << 8) | bytes[i + 8]!;
      const components = bytes[i + 9]!;
      return width > 0 && height > 0 && (components === 1 || components === 3 || components === 4) ? { width, height, components } : null;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    i += 2 + len;
  }
  return null;
}

const ascii = (s: string) => new TextEncoder().encode(s);
const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** Construye el PDF. Lanza `PdfError` si no hay páginas, hay demasiadas o una imagen no es JPEG. */
export function imagesToPdf(pages: readonly PdfPage[]): Uint8Array<ArrayBuffer> {
  if (!pages.length) throw new PdfError("no hay páginas que exportar");
  if (pages.length > MAX_PDF_PAGES) throw new PdfError(`como mucho ${MAX_PDF_PAGES} páginas por PDF`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    size += b.length;
  };
  const offsets: number[] = [];
  const object = (n: number, body: (Uint8Array | string)[]) => {
    offsets[n] = size;
    push(ascii(`${n} 0 obj\n`));
    for (const part of body) push(typeof part === "string" ? ascii(part) : part);
    push(ascii("\nendobj\n"));
  };

  // 1 catálogo, 2 árbol de páginas; por página: página, contenido e imagen.
  const pageObj = (i: number) => 3 + i * 3;
  push(ascii("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"));
  object(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  object(2, [`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`]);
  pages.forEach((page, i) => {
    const info = jpegSize(page.jpeg);
    if (!info) throw new PdfError(`la página ${i + 1} no es un JPEG válido`);
    if (!(page.width > 0 && page.height > 0 && Number.isFinite(page.width) && Number.isFinite(page.height))) throw new PdfError(`la página ${i + 1} no tiene tamaño`);
    const w = fmt(page.width * PT_PER_PX);
    const h = fmt(page.height * PT_PER_PX);
    const n = pageObj(i);
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    const space = info.components === 1 ? "/DeviceGray" : info.components === 4 ? "/DeviceCMYK" : "/DeviceRGB";
    // Los JPEG CMYK de Adobe van invertidos: Decode lo corrige.
    const decode = info.components === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : "";
    object(n, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`]);
    object(n + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
    object(n + 2, [
      `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${space} /BitsPerComponent 8${decode} /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
      page.jpeg,
      "\nendstream",
    ]);
  });
  const count = 3 + pages.length * 3;
  const xref = size;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(ascii(`${table}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));

  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
