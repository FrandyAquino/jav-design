import assert from "node:assert/strict";
import { test } from "node:test";
import { capturePickPathOf } from "../../../../src/editor/services/captureClient.ts";
import { crumbItems, crumbTip, elementName, pickedSize, recentParts, recentVisits } from "../../../../src/editor/features/capture/captureBarModel.ts";

test("elementName: nombres legibles por etiqueta; títulos numerados; personalizados y desconocidos", () => {
  assert.equal(elementName("section"), "Sección");
  assert.equal(elementName("button"), "Botón");
  assert.equal(elementName("body"), "Página");
  assert.equal(elementName("h2"), "Título 2");
  assert.equal(elementName("h7"), "Elemento");
  assert.equal(elementName("mi-boton"), "Componente");
  assert.equal(elementName("marquee"), "Elemento");
  // Nunca hereda de Object.prototype.
  assert.equal(elementName("constructor"), "Elemento");
  assert.equal(elementName("tostring"), "Elemento");
});

test("crumbItems: del más lejano al elegido; `levels` = cuántos niveles sube elegir ese paso", () => {
  const items = crumbItems(["body", "main", "section", "a"]);
  assert.deepEqual(
    items.map((i) => [i.tag, i.name, i.levels]),
    [
      ["body", "Página", 3],
      ["main", "Contenido principal", 2],
      ["section", "Sección", 1],
      ["a", "Enlace", 0],
    ],
  );
  assert.equal(crumbTip(items[3]!, null), "Enlace · <a> · Elegido");
  assert.equal(crumbTip(items[2]!, null), "Sección · <section>. Clic para elegir este elemento");
  assert.equal(crumbTip(items[2]!, "Ya hay una captura en curso"), "Sección · <section>. Ya hay una captura en curso");
  assert.deepEqual(crumbItems([]), []);
});

test("pickedSize: solo el tamaño de una etiqueta bien formada", () => {
  assert.equal(pickedSize("section · 640×480"), "640×480");
  assert.equal(pickedSize(null), null);
  assert.equal(pickedSize("section"), null);
  assert.equal(pickedSize("section · <b>"), null);
});

test("recentVisits: solo visitas, sin repetidas, en orden y con tope; null hasta que llega el historial", () => {
  const e = (kind: "visit" | "search", text: string) => ({ id: text, kind, text, at: 0 });
  const list = [e("visit", "https://a.com/"), e("search", "zapatos"), e("visit", "https://b.com/x"), e("visit", "https://a.com/")];
  assert.deepEqual(recentVisits(list)!.map((x) => x.text), ["https://a.com/", "https://b.com/x"]);
  assert.equal(recentVisits(null), null);
  assert.equal(recentVisits(list, 1)!.length, 1);
});

test("recentParts: host sin www como título y la ruta como detalle; búsquedas con su texto", () => {
  assert.deepEqual(recentParts({ kind: "visit", text: "https://www.stripe.com/pricing" }), { title: "stripe.com", detail: "/pricing", name: "Página: www.stripe.com/pricing" });
  assert.deepEqual(recentParts({ kind: "visit", text: "https://linear.app/" }), { title: "linear.app", detail: "linear.app", name: "Página: linear.app" });
  assert.deepEqual(recentParts({ kind: "search", text: "landing saas" }), { title: "landing saas", detail: "Búsqueda", name: "Búsqueda: landing saas" });
});

test("capturePickPathOf: solo etiquetas válidas y con tope; si no, la etiqueta del elegido sola", () => {
  assert.deepEqual(capturePickPathOf(["body", "main", "a"], "a · 10×10"), ["body", "main", "a"]);
  assert.deepEqual(capturePickPathOf(undefined, "a · 10×10"), ["a"]);
  assert.deepEqual(capturePickPathOf([], "a · 10×10"), ["a"]);
  assert.deepEqual(capturePickPathOf(["body", "div class=x"], "a · 10×10"), ["a"], "una etiqueta con texto invalida la ruta entera");
  assert.deepEqual(capturePickPathOf(["body", 3], "a · 10×10"), ["a"]);
  assert.deepEqual(capturePickPathOf(["body", "form"], "section · 120×31"), ["section"], "la ruta tiene que acabar en el elegido");
  assert.deepEqual(capturePickPathOf(Array.from({ length: 33 }, () => "div"), "div · 1×1"), ["div"], "más de `pathDepth`");
});
