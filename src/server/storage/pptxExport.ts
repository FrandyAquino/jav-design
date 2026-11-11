import { randomUUID } from "node:crypto";
import { link, lstat, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { EXPORT_ROOT, ExportPathError, writeGenerated } from "./exports.ts";

/** Publica un ZIP completo; nunca trunca el destino. Mismas guardas sandbox/extensión/overwrite que las imágenes. */
export async function writePptx(target: string, bytes: Uint8Array, overwrite?: boolean, root = EXPORT_ROOT) {
  const old = await lstat(target).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; return null; });
  if (old && (!old.isFile() || old.isSymbolicLink())) throw new ExportPathError("El destino PPTX no es un archivo regular");
  if (old && !overwrite) throw new ExportPathError("El archivo ya existe; usa overwrite: true para reemplazarlo");
  if (!target.toLowerCase().endsWith(".pptx")) throw new ExportPathError("La presentación se exporta como .pptx");
  const temp = join(dirname(target), `jav-pptx-${randomUUID()}.pptx`);
  try {
    await writeGenerated(temp, bytes, { allowedExt: [".pptx"], sandboxRoot: root });
    if (overwrite) await rename(temp, target);
    else await link(temp, target);
  } finally { await unlink(temp).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; }); }
}
