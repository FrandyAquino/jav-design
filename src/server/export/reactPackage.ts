import { crc32 } from "node:zlib";
import { buildReactPackage, isSafePackagePath, REACT_PACKAGE_MAX_BYTES, REACT_PACKAGE_MAX_FILES, ReactPackageError, type ReactPackage } from "../../core/export/reactPackage.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { locate } from "../../core/model/tree.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../core/render/iconSets.ts";
import type { DocStore } from "../storage/documents.ts";

/**
 * Ensamblado del paquete React (U1) en el servidor: congela el documento con su revisión, genera el paquete puro
 * (`core/export/reactPackage.ts`) y lo empaqueta en un ZIP sin compresión (método «store»), con fechas fijas para
 * que dos descargas de la misma revisión sean idénticas byte a byte. Solo lectura: no toca el documento ni el disco.
 */

export const STALE_PACKAGE = "Cambió la revisión del documento. Revisa el paquete otra vez antes de descargarlo.";

/** Paquete de `nodeId` en `docId`. Con `expectedRevision`, se cancela si la revisión no coincide antes o después. */
export async function reactPackageFor(store: DocStore, docId: string, nodeId: string, expectedRevision?: string): Promise<ReactPackage> {
  const { doc, revision } = await store.getVersioned(docId);
  if (expectedRevision !== undefined && expectedRevision !== revision) throw new ReactPackageError(STALE_PACKAGE);
  const frozen = cloneDocumentData(doc);
  const root = locate(frozen, nodeId)?.node;
  if (!root) throw new ReactPackageError("La capa elegida ya no existe. Vuelve a seleccionarla.");
  const refs = iconRefsIn(frozen, [root]);
  let icons;
  if (refs.some((r) => r.set !== "lucide")) {
    await ensureIconCatalogs();
    icons = await preloadIconGlyphs(refs);
  }
  const pkg = buildReactPackage(frozen, nodeId, { docId, revision }, icons);
  if (expectedRevision !== undefined && store.headRevision(docId) !== revision) throw new ReactPackageError(STALE_PACKAGE);
  return pkg;
}

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01

/** ZIP «store» de los archivos del paquete dentro de `folder/`. Revalida nombres y topes antes de escribir nada. */
export function zipPackage(pkg: ReactPackage): Buffer {
  if (pkg.files.length > REACT_PACKAGE_MAX_FILES || pkg.bytes > REACT_PACKAGE_MAX_BYTES) throw new ReactPackageError("El paquete supera los límites de tamaño.");
  if (!isSafePackagePath(pkg.folder)) throw new ReactPackageError("El paquete tiene un nombre de archivo no permitido.");
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of pkg.files) {
    if (!isSafePackagePath(f.path)) throw new ReactPackageError("El paquete tiene un nombre de archivo no permitido.");
    const name = Buffer.from(`${pkg.folder}/${f.path}`, "utf8");
    const data = typeof f.data === "string" ? Buffer.from(f.data, "utf8") : Buffer.from(f.data);
    const crc = crc32(data) >>> 0;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // versión necesaria
    head.writeUInt16LE(0x0800, 6); // nombres UTF-8
    head.writeUInt16LE(0, 8); // store
    head.writeUInt16LE(DOS_TIME, 10);
    head.writeUInt16LE(DOS_DATE, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(0, 10);
    dir.writeUInt16LE(DOS_TIME, 12);
    dir.writeUInt16LE(DOS_DATE, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    local.push(head, name, data);
    offset += head.length + name.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(pkg.files.length, 8);
  end.writeUInt16LE(pkg.files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBuf, end]);
}
