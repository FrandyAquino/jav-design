/**
 * Foto de referencia de las exportaciones para las pasadas de `/untangle-codebase` (docs/untangle/): exporta cada kit
 * (con su demo) y el documento inicial en todos los formatos de código y escribe un JSON con la salida. Comparar dos
 * fotos (antes/después de un refactor) dice si la salida cambió en algún byte.
 *
 *   npx tsx scripts/untangle-export-golden.ts <salida.json>
 */
import { writeFileSync } from "node:fs";
import { exportCode, type CodeFormat } from "../src/core/export/code.ts";
import { exportHtml } from "../src/core/export/exportHtml.ts";
import { kitDocument, KITS } from "../src/core/library/kits.ts";
import { starterDocument } from "../src/core/library/starter.ts";
import { iconRefsIn } from "../src/core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../src/core/render/iconSets.ts";
import type { JavDocument } from "../src/core/model/types.ts";

const out = process.argv[2];
if (!out) throw new Error("uso: untangle-export-golden.ts <salida.json>");

const FORMATS: CodeFormat[] = ["react-tailwind", "html-tailwind", "html-css"];
const docs: [string, JavDocument][] = [["starter", starterDocument("Inicio")], ...Object.keys(KITS).map((id) => [id, kitDocument(id, id)] as [string, JavDocument])];

await ensureIconCatalogs();
const golden: Record<string, unknown> = {};
for (const [name, doc] of docs) {
  for (const page of doc.pages) {
    const icons = await preloadIconGlyphs(iconRefsIn(doc, page.children));
    golden[`${name}/${page.id}/legacy-html`] = exportHtml(doc, { page: page.id }, undefined, icons);
    for (const format of FORMATS) {
      for (const fullDocument of [true, false]) {
        try {
          golden[`${name}/${page.id}/${format}/${fullDocument ? "full" : "fragment"}`] = exportCode(doc, { page: page.id }, format, { fullDocument }, icons);
        } catch (err) {
          golden[`${name}/${page.id}/${format}/${fullDocument ? "full" : "fragment"}`] = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }
  }
}
writeFileSync(out, JSON.stringify(golden, null, 1));
console.log(`${Object.keys(golden).length} salidas en ${out}`);
