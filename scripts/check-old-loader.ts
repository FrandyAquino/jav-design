/**
 * Sonda de compatibilidad (U9): carga documentos con campos opcionales nuevos usando el cargador de OTRA versión
 * (validar → `repairDocument` → validar, el mismo orden que `DocStore`). No copia esquemas: importa el código real de
 * un árbol extraído con `git archive <commit> src/core | tar -x -C <dir>` (con `node_modules` enlazado).
 *
 *   node --import tsx scripts/check-old-loader.ts <dir>
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const base = resolve(process.argv[2] ?? ".");
const { validateDocument, repairDocument } = (await import(pathToFileURL(`${base}/src/core/model/schema.ts`).href)) as {
  validateDocument: (raw: unknown) => unknown;
  repairDocument: (raw: unknown) => string[];
};
const page = (children: unknown[]) => ({ format: "jav", version: 2, pages: [{ id: "p", name: "P", children }] });
const cases: Record<string, unknown> = {
  plain: page([{ type: "text", id: "t", text: "hola" }]),
  textRuns: page([{ type: "text", id: "t", text: "hola", textRuns: [{ start: 0, end: 2, bold: true }] }]),
  importReceipt: page([{ type: "frame", id: "f", importReceipt: { v: 1 } }]),
  devRequirements: page([{ type: "frame", id: "f", devRequirements: [{ id: "r1", text: "x" }] }]),
};
for (const [name, doc] of Object.entries(cases)) {
  let out: string;
  try {
    validateDocument(structuredClone(doc));
    out = "abre";
  } catch {
    const copy = structuredClone(doc);
    const dropped = repairDocument(copy);
    try {
      validateDocument(copy);
      out = `abre tras reparar (descarta ${JSON.stringify(dropped)})`;
    } catch (e) {
      out = `RECHAZA: ${(e as Error).message}`;
    }
  }
  console.log(`${name}: ${out}`);
}
