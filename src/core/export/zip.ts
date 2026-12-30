import { crc32 } from "../figma/zip.ts";

export const ZIP_LIMIT = 192 * 1024 * 1024;

/** ZIP sin compresión para PNG, JPEG, WebP y otros archivos ya codificados. */
export function storedZipParts(entries: readonly { name: string; bytes: Uint8Array<ArrayBuffer> }[]): Uint8Array<ArrayBuffer>[] {
  const encoder = new TextEncoder();
  if (entries.length > 0xffff) throw new Error("El ZIP contiene demasiados archivos");
  const files = entries.map(file => {
    if (!file.name || /[/\\:\u0000-\u001f]/.test(file.name) || /^\.{1,2}$/.test(file.name)) throw new Error("Nombre de archivo ZIP no válido");
    const name = encoder.encode(file.name);
    if (name.length > 0xffff) throw new Error("Nombre de archivo ZIP demasiado largo");
    return { ...file, name };
  });
  const length = files.reduce((sum, file) => sum + 76 + 2 * file.name.length + file.bytes.length, 22);
  if (length > ZIP_LIMIT) throw new Error("El ZIP supera el límite de 192 MB");
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directorySize = files.reduce((sum, file) => sum + 46 + file.name.length, 0);
  const directory = new Uint8Array(directorySize + 22);
  const centralView = new DataView(directory.buffer);
  let offset = 0;
  let central = 0;
  for (const { name, bytes } of files) {
    const checksum = crc32(bytes);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x800, true);
    localView.setUint16(12, 0x21, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, bytes.length, true);
    localView.setUint32(22, bytes.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    parts.push(local, bytes);

    centralView.setUint32(central, 0x02014b50, true);
    centralView.setUint16(central + 4, 20, true);
    centralView.setUint16(central + 6, 20, true);
    centralView.setUint16(central + 8, 0x800, true);
    centralView.setUint16(central + 14, 0x21, true);
    centralView.setUint32(central + 16, checksum, true);
    centralView.setUint32(central + 20, bytes.length, true);
    centralView.setUint32(central + 24, bytes.length, true);
    centralView.setUint16(central + 28, name.length, true);
    centralView.setUint32(central + 42, offset, true);
    directory.set(name, central + 46);
    offset += local.length + bytes.length;
    central += 46 + name.length;
  }
  centralView.setUint32(central, 0x06054b50, true);
  centralView.setUint16(central + 8, files.length, true);
  centralView.setUint16(central + 10, files.length, true);
  centralView.setUint32(central + 12, directorySize, true);
  centralView.setUint32(central + 16, offset, true);
  parts.push(directory);
  return parts;
}
