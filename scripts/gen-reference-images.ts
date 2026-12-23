/** Generar las 16 referencias canónicas con Chrome local, sin red y sin abrir documentos. */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { REFERENCE_ENTRIES } from "../src/core/library/references/index.ts";
import { referenceScene } from "../src/core/library/references/read.ts";
import { paintReference, prepareReference, referenceKey, REFERENCE_RENDER_TIMEOUT } from "../src/server/export/referenceRenderer.ts";

const dir = new URL("../src/server/export/reference-images/", import.meta.url);
const images: Record<string, { file: string; sha256: string; width: number; height: number }> = {};
await mkdir(dir, { recursive: true });
for (const { node: { id } } of REFERENCE_ENTRIES) {
  for (const mode of ["claro", "oscuro"] as const) {
    const { doc } = referenceScene({ id, mode });
    const signal = AbortSignal.timeout(REFERENCE_RENDER_TIMEOUT);
    const prepared = await prepareReference(doc, id, signal);
    const { data, width, height } = await paintReference(prepared, signal);
    const png = Buffer.from(data, "base64");
    const file = `${id}-${mode}.png`;
    images[referenceKey(prepared)] = { file, sha256: createHash("sha256").update(png).digest("hex"), width, height };
    await writeFile(new URL(file, dir), png);
  }
}
await writeFile(new URL("../referenceImages.gen.ts", dir),
  "// Generado por scripts/gen-reference-images.ts. No editar a mano.\n" +
  "export const REFERENCE_IMAGES: Readonly<Record<string, { file: string; sha256: string; width: number; height: number }>> = " +
  JSON.stringify(images, null, 2) + ";\n");
console.log(`Referencias generadas: ${Object.keys(images).length}`);
