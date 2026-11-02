import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CODE_OPTIONS } from "../../../../src/core/export/code.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import {
  DEFAULT_CODE_PREFS,
  MAX_SHOWN,
  clipCode,
  clippedNotice,
  formatBytes,
  normalizeCodePrefs,
  targetFor,
} from "../../../../src/editor/features/code/codeModel.ts";

test("targetFor: página entera solo con una página que existe", () => {
  const doc = starterDocument();
  assert.deepEqual(targetFor(doc, ["cta"], "page-1", "page"), { target: { page: "page-1" }, widened: false });
  assert.equal(targetFor(doc, [], "no-existe", "page"), null);
});

test("targetFor: sin selección (o solo capas que ya no existen) no hay nada que exportar", () => {
  const doc = starterDocument();
  assert.equal(targetFor(doc, [], "page-1", "selection"), null);
  assert.equal(targetFor(doc, ["fantasma"], "page-1", "selection"), null);
});

test("targetFor: conserva el orden, quita repetidas y las que no existen", () => {
  const doc = starterDocument();
  assert.deepEqual(targetFor(doc, ["jav-dashboard", "fantasma", "jav-kit", "jav-dashboard"], "page-1", "selection"), {
    target: { ids: ["jav-dashboard", "jav-kit"] },
    widened: false,
  });
});

test("targetFor: un hijo de instancia sube a la instancia raíz y lo avisa", () => {
  const doc = starterDocument();
  assert.deepEqual(targetFor(doc, ["cta/btn-label"], "page-1", "selection"), { target: { ids: ["cta"] }, widened: true });
  assert.deepEqual(targetFor(doc, ["cta", "cta/btn-label"], "page-1", "selection"), { target: { ids: ["cta"] }, widened: true });
});

test("targetFor: un descendiente de otra capa seleccionada sobra", () => {
  const doc = starterDocument();
  assert.deepEqual(targetFor(doc, ["btn-label", "jav-button", "jav-kit"], "page-1", "selection")?.target, { ids: ["jav-kit"] });
  assert.deepEqual(targetFor(doc, ["btn-label", "jav-badge"], "page-1", "selection")?.target, { ids: ["btn-label", "jav-badge"] });
});

test("clipCode: no toca lo que cabe y cuenta bytes UTF-8", () => {
  const clip = clipCode("<p>Año €</p>");
  assert.equal(clip.clipped, false);
  assert.equal(clip.text, "<p>Año €</p>");
  assert.equal(clip.bytes, 15);
});

test("clipCode: recorta en un salto de línea y sin partir un par sustituto", () => {
  const line = "x".repeat(99) + "\n";
  const code = line.repeat(10);
  const clip = clipCode(code, 450);
  assert.equal(clip.clipped, true);
  assert.equal(clip.text, line.repeat(4).slice(0, -1));
  assert.equal(clip.bytes, 1000);

  const emoji = "a".repeat(9) + "😀" + "b".repeat(20);
  const cut = clipCode(emoji, 10);
  assert.equal(cut.text, "a".repeat(9));
  assert.equal(clipCode("x".repeat(MAX_SHOWN + 1)).text.length, MAX_SHOWN);
});

test("formatBytes y aviso de recorte", () => {
  assert.equal(formatBytes(820), "820 B");
  assert.equal(formatBytes(1536), "1,5 KB");
  assert.equal(formatBytes(400 * 1024), "400 KB");
  assert.equal(formatBytes(1.25 * 1024 * 1024), "1,3 MB");
  assert.match(clippedNotice({ text: "", clipped: true, bytes: 2 * 1024 * 1024 }), /400 KB de 2,0 MB.*copia el código completo/);
});

test("normalizeCodePrefs: predeterminados del contrato y campos rotos descartados uno a uno", () => {
  assert.deepEqual(DEFAULT_CODE_PREFS.options, DEFAULT_CODE_OPTIONS);
  assert.deepEqual(normalizeCodePrefs(null), DEFAULT_CODE_PREFS);
  assert.deepEqual(normalizeCodePrefs("basura"), DEFAULT_CODE_PREFS);
  assert.deepEqual(normalizeCodePrefs({ format: "html-css", options: { fullDocument: true, assets: "sí", layerAttrs: "ids" } }), {
    format: "html-css",
    options: { fullDocument: true, assets: true, layerAttrs: "ids" },
  });
  assert.deepEqual(normalizeCodePrefs({ format: "vue", options: { layerAttrs: "todo", extra: 1 } }), DEFAULT_CODE_PREFS);
});
