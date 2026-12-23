import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_SEARCH_LIMITS } from "../../../src/core/web/captureSearch.ts";
import { createCaptureHistory } from "../../../src/server/web/captureHistory.ts";

// Historial del navegador integrado: solo en memoria (nunca en disco). Origen + ruta de páginas http(s), textos
// buscados en una línea, sin repetidos y con tope.

function make() {
  let clock = 1_000;
  return createCaptureHistory({ now: () => (clock += 10) });
}

test("guarda búsquedas y páginas (origen + ruta, sin query, fragmento ni credenciales), más recientes primero", () => {
  const h = make();
  h.addVisit("https://ejemplo.com/a?token=secreto#frag");
  h.addSearch("  recetas\nde pan ");
  assert.deepEqual(h.list().map((e) => [e.kind, e.text]), [["search", "recetas de pan"], ["visit", "https://ejemplo.com/a"]]);
  assert.doesNotMatch(JSON.stringify(h.list()), /secreto|frag/);
});

test("ignora lo que no es una página http(s) y las páginas de resultados de los buscadores", () => {
  const h = make();
  for (const raw of ["about:blank", "jav-local://tok/index.html", "javascript:alert(1)", "https://u:p@e.com/", "https://duckduckgo.com/?q=hola", 42, null]) h.addVisit(raw);
  h.addSearch("");
  h.addSearch("\n\t");
  assert.deepEqual(h.list(), []);
});

test("tope de entradas y sin repetidos (la repetida sube arriba)", () => {
  const h = make();
  for (let i = 0; i < CAPTURE_SEARCH_LIMITS.historyEntries + 30; i++) h.addSearch(`q${i}`);
  assert.equal(h.list().length, CAPTURE_SEARCH_LIMITS.historyEntries);
  h.addSearch("q100");
  assert.equal(h.list()[0]!.text, "q100");
  assert.equal(h.list().filter((e) => e.text === "q100").length, 1);
  h.addVisit("https://e.com/a?x=1");
  h.addVisit("https://e.com/a?x=2");
  assert.equal(h.list().filter((e) => e.text === "https://e.com/a").length, 1);
});

test("quitar una entrada y vaciar; la lista devuelta es una copia", () => {
  const h = make();
  h.addSearch("uno");
  h.addSearch("dos");
  const id = h.list().find((e) => e.text === "uno")!.id;
  assert.deepEqual(h.remove(id).map((e) => e.text), ["dos"]);
  assert.deepEqual(h.remove("ffffffffffffffff").map((e) => e.text), ["dos"]);
  const copy = h.list();
  copy[0]!.text = "manipulada";
  assert.equal(h.list()[0]!.text, "dos");
  h.clear();
  assert.deepEqual(h.list(), []);
});

test("cada historial web tiene su propia lista en memoria", () => {
  const first = make();
  first.addSearch("recetas");
  assert.deepEqual(make().list(), []);
});

test("el historial separa la E/S de archivos en el módulo privado", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../../src/server/web/captureHistory.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from "node:fs|from "node:path|JAV_PRIVATE_DIR\b.*=|writeFile|rename\(/);
});
