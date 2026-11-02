import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CodeResult } from "../../../src/core/export/code.ts";
import { codeExportParams, inlineCode, themePathFor, wantsCodeExport, writeCode } from "../../../src/server/storage/codeExport.ts";

const root = mkdtempSync(join(tmpdir(), "jav-code-export-"));
const FONT = "@font-face { font-family: \"Mía\"; src: url(data:font/woff2;base64,AAAA) format(\"woff2\"); }";

test("jav_export_html: sin opciones nuevas sigue por exportHtml (llamadas de siempre)", () => {
  assert.equal(wantsCodeExport({ id: "a" }), false);
  assert.equal(wantsCodeExport({ page: "Inicio", docId: "d" }), false);
  for (const extra of [{ format: "html-css" as const }, { ids: ["a"] }, { fullDocument: false }, { assets: true }, { layerAttrs: "none" as const }]) {
    assert.equal(wantsCodeExport({ id: "a", ...extra }), true, JSON.stringify(extra));
  }
});

test("jav_export_html: por defecto html-css y documento completo; solo se pasan las opciones dadas", () => {
  assert.deepEqual(codeExportParams({ ids: ["a", "b"] }), { docId: undefined, format: "html-css", fullDocument: true, ids: ["a", "b"] });
  assert.deepEqual(codeExportParams({ id: "a", format: "html-tailwind", fullDocument: false, assets: false, layerAttrs: "ids" }), {
    docId: undefined, format: "html-tailwind", fullDocument: false, id: "a", assets: false, layerAttrs: "ids",
  });
});

test("jav_export_html: la respuesta sin path omite los datos de fuentes, también en el tema, y lleva los avisos", () => {
  const out = inlineCode({ code: `<style>${FONT}</style><div></div>`, language: "html", css: FONT, filename: "a.html", warnings: ["Copia esta imagen en ./assets/: a.png"] });
  assert.doesNotMatch(out, /data:font/);
  assert.match(out, /Mía/);
  assert.match(out, /tema \(CSS, Tailwind v4\)/);
  assert.match(out, /Avisos:\n- Copia esta imagen/);
  assert.match(out, /Fuentes propias omitidas en esta respuesta \(Mía\)/);
});

test("jav_export_html: escribir un fragmento lo marca como generado (volver a exportar no exige overwrite) y el tema va al lado", async () => {
  const target = join(root, "hero.html");
  const result: CodeResult = { code: `<div class="p-4">${FONT}</div>\n`, language: "html", css: "/* generado por Jav Design */ @theme {}", filename: "hero.html", warnings: [] };
  const text = await writeCode(target, result, undefined, root);
  assert.match(text, /hero\.css/);
  assert.equal(themePathFor(target), join(root, "hero.css"));
  const html = readFileSync(target, "utf8");
  assert.match(html, /^<!-- Generado por Jav Design -->\n<div/);
  // A disco van completas.
  assert.match(html, /data:font\/woff2/);
  assert.equal(readFileSync(join(root, "hero.css"), "utf8"), result.css);
  await writeCode(target, result, undefined, root);
  // Un documento completo ya trae la marca: se escribe tal cual.
  const full = '<!doctype html>\n<html><head><meta name="generator" content="Jav Design"></head><body></body></html>\n';
  await writeCode(join(root, "full.html"), { code: full, language: "html", filename: "f.html", warnings: [] }, undefined, root);
  assert.equal(readFileSync(join(root, "full.html"), "utf8"), full);
  // Archivo ajeno: overwrite.
  writeFileSync(join(root, "ajeno.html"), "<p>mío</p>");
  await assert.rejects(writeCode(join(root, "ajeno.html"), result, undefined, root), /no lo generó Jav Design/);
  await assert.rejects(writeCode(join(root, "x.txt"), result, undefined, root), /extensión no permitida/);
});
