import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HREF_ERROR,
  clampLines,
  fitLines,
  hrefError,
  nearestWeight,
  sourceTag,
  statusLine,
  toggleDecoration,
  weightLabel,
  weightOptions,
} from "../../../../src/editor/features/inspector/textSectionModel.ts";

test("weightOptions: pesos disponibles con nombre y el actual como sintético si falta", () => {
  assert.deepEqual(weightOptions([400, 700], 400), [
    { value: "400", label: "400 · Normal" },
    { value: "700", label: "700 · Negrita" },
  ]);
  assert.deepEqual(
    weightOptions([700, 400, 400], 600).map((o) => o.label),
    ["400 · Normal", "600 · Seminegrita (sintética)", "700 · Negrita"],
  );
  assert.equal(weightLabel(450), "450");
});

test("nearestWeight elige el más cercano (empate: el más pesado)", () => {
  assert.equal(nearestWeight([400, 700], 400), 400);
  assert.equal(nearestWeight([400, 700], 600), 700);
  assert.equal(nearestWeight([300, 500], 400), 500);
  assert.equal(nearestWeight([], 650), 650);
});

test("subrayado y tachado se excluyen; pulsar el activo lo quita", () => {
  assert.equal(toggleDecoration(undefined, "underline"), "underline");
  assert.equal(toggleDecoration("underline", "line-through"), "line-through");
  assert.equal(toggleDecoration("line-through", "underline"), "underline");
  assert.equal(toggleDecoration("underline", "underline"), null);
  assert.equal(toggleDecoration("none", "line-through"), "line-through");
});

test("fitLines: líneas que caben con alto fijo; 2 en alto automático; siempre 1–20", () => {
  assert.equal(fitLines("fixed", 48, 16, 1.5), 2);
  assert.equal(fitLines("fixed", 47, 16, 1.5), 1);
  assert.equal(fitLines("fixed", 10, 16, 1.5), 1);
  assert.equal(fitLines("fixed", 5000, 10, 1), 20);
  assert.equal(fitLines("fixed", 0, 16, 1.4), 1);
  assert.equal(fitLines("auto-height", 300, 16, 1.4), 2);
  assert.equal(clampLines(0), 1);
  assert.equal(clampLines(21), 20);
  assert.equal(clampLines(2.6), 3);
  assert.equal(clampLines(Number.NaN), 1);
});

test("hrefError: vacío quita; lista blanca de esquemas con el copy de la spec", () => {
  assert.equal(hrefError(""), null);
  assert.equal(hrefError("  "), null);
  for (const ok of ["https://jav.design", "mailto:a@b.c", "tel:+34 600 000 000", "#precios", "/docs/inicio"]) assert.equal(hrefError(ok), null, ok);
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "//evil.com", 'https://x.com/"a', "jav.design"]) {
    assert.equal(hrefError(bad), HREF_ERROR, bad);
  }
  assert.equal(HREF_ERROR, "Usa https://, mailto:, tel:, #ancla o una ruta que empiece por /");
});

test("statusLine: un texto por estado, nada si está lista o es la de siempre", () => {
  assert.equal(statusLine("ready", "Roboto"), null);
  assert.equal(statusLine("default", "Inter"), null);
  assert.deepEqual(statusLine("loading", "Lobster"), { tone: "muted", text: "Cargando «Lobster»…" });
  assert.deepEqual(statusLine("offline", "Lobster"), {
    tone: "muted-hi",
    offline: true,
    text: "Sin conexión: «Lobster» se ve con la fuente de reserva hasta que se pueda descargar.",
  });
  assert.equal(statusLine("unknown", "Helvetica Neue")?.text, "«Helvetica Neue» no está en Google Fonts ni en el documento: solo se verá si está instalada.");
  assert.deepEqual(statusLine("missing", "Acme Sans"), { tone: "danger", text: "Falta «Acme Sans»: se quitó del documento. Elige otra o vuelve a subirla." });
});

test("sourceTag: Inter y Google dicen Google; propia y sistema", () => {
  assert.equal(sourceTag("default"), "Google");
  assert.equal(sourceTag("google"), "Google");
  assert.equal(sourceTag("document"), "Propia");
  assert.equal(sourceTag("system"), "Sistema");
});
