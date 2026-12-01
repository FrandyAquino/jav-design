/**
 * Guarda lo que hay en el portapapeles (un frame copiado en Pen con ⌘C) como caso del banco de pegado de Pen.
 *
 *   npx tsx scripts/pen-fixture.ts <nombre>
 *
 * Escribe `.factory/pen-fixtures/<nombre>/clip.html` (fuera de git: son diseños reales). Después exporta ese
 * mismo frame desde Pen como PNG a 1x y guárdalo como `ref.png` en esa carpeta; `scripts/check-pen-paste.ts`
 * compara el pegado en Jav con esa referencia. Si el frame tiene imágenes, copia los archivos (los de la carpeta del
 * `.pen`) a `images/` en esa carpeta: el banco los carga con «Elegir carpeta de imágenes». Solo macOS (lee el
 * portapapeles con osascript).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isPenClipboardHtml } from "../src/core/pen/penClipboard.ts";

const name = process.argv[2] ?? "";
if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) {
  console.error("uso: npx tsx scripts/pen-fixture.ts <nombre> (minúsculas, números y guiones)");
  process.exit(1);
}
const jxa = 'ObjC.import("AppKit"); const s = $.NSPasteboard.generalPasteboard.stringForType("public.html"); s.isNil() ? "" : ObjC.unwrap(s)';
const html = execFileSync("osascript", ["-l", "JavaScript", "-e", jxa], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trimEnd();
if (!isPenClipboardHtml(html)) {
  console.error("El portapapeles no tiene capas de Pen: selecciona el frame en Pen, pulsa ⌘C y vuelve a ejecutar.");
  process.exit(1);
}
const dir = resolve(import.meta.dirname, "..", ".factory", "pen-fixtures", name);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "clip.html"), html);
console.log(`Guardado ${join(dir, "clip.html")} (${Math.round(html.length / 1024)} KB).`);
console.log(`Ahora exporta el mismo frame desde Pen como PNG a 1x y guárdalo como ${join(dir, "ref.png")}.`);
console.log(`Si tiene imágenes, copia sus archivos a ${join(dir, "images")}/.`);
