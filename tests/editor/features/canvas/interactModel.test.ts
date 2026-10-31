import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ARROW_BIG_PX,
  ARROW_PX,
  CLICK_SLOP,
  arrowScroll,
  isClick,
  linkAction,
  onScrollbar,
  truncateLabel,
} from "../../../../src/editor/features/canvas/interactModel.ts";

test("linkAction: https se abre con la etiqueta host + ruta", () => {
  assert.deepEqual(linkAction("https://jav.design/precios"), { kind: "open", url: "https://jav.design/precios", label: "jav.design/precios" });
  // La raíz no añade «/»; la consulta y el ancla no salen en la etiqueta, sí en la url.
  assert.deepEqual(linkAction("https://jav.design/"), { kind: "open", url: "https://jav.design/", label: "jav.design" });
  const q = linkAction("https://jav.design/a?b=1#c");
  assert.equal(q?.kind, "open");
  assert.equal(q?.kind === "open" && q.label, "jav.design/a");
  assert.equal(q?.kind === "open" && q.url, "https://jav.design/a?b=1#c");
});

test("linkAction: la etiqueta de https se trunca a 40 caracteres", () => {
  const a = linkAction(`https://jav.design/${"x".repeat(80)}`);
  assert.equal(a?.kind, "open");
  const label = a?.kind === "open" ? a.label : "";
  assert.equal(label.length, 40);
  assert.ok(label.startsWith("jav.design/xxx"));
  assert.ok(label.endsWith("…"));
});

test("linkAction: anclas, rutas, mailto y tel se copian", () => {
  assert.deepEqual(linkAction("#faq"), { kind: "copy", href: "#faq", label: "#faq" });
  assert.deepEqual(linkAction("/precios"), { kind: "copy", href: "/precios", label: "/precios" });
  assert.deepEqual(linkAction("mailto:hola@jav.design"), { kind: "copy", href: "mailto:hola@jav.design", label: "mailto:hola@jav.design" });
  assert.deepEqual(linkAction("tel:+34 600 000 000"), { kind: "copy", href: "tel:+34 600 000 000", label: "tel:+34 600 000 000" });
  // http no se abre desde el lienzo (escritorio solo abre https): funciona en la exportación.
  assert.equal(linkAction("http://jav.design")?.kind, "copy");
  const long = linkAction(`/${"a".repeat(100)}`);
  assert.equal(long?.kind === "copy" && long.label.length, 60);
  assert.equal(long?.kind === "copy" && long.href.length, 101);
});

test("linkAction: javascript:, data:, //host o inválido → null", () => {
  for (const href of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>", "//evil.test", "", "https://", "https://a b", "ftp://x", 42, null, undefined]) {
    assert.equal(linkAction(href), null, String(href));
  }
});

test("truncateLabel deja intacto lo que cabe", () => {
  assert.equal(truncateLabel("abc", 3), "abc");
  assert.equal(truncateLabel("abcd", 3), "ab…");
});

test("onScrollbar a zoom 1: la franja fuera del área útil es barra", () => {
  // Frame de 200 × 300 en (100, 50) con barra vertical de 8 px: clientWidth 192.
  const rect = { left: 100, top: 50, width: 200, height: 300 };
  const client = { width: 192, height: 300 };
  assert.equal(onScrollbar(rect, client, 1, { x: 295, y: 100 }), true);
  assert.equal(onScrollbar(rect, client, 1, { x: 292, y: 100 }), true);
  assert.equal(onScrollbar(rect, client, 1, { x: 291, y: 100 }), false);
  assert.equal(onScrollbar(rect, client, 1, { x: 150, y: 340 }), false);
  // Fuera de la caja, nunca.
  assert.equal(onScrollbar(rect, client, 1, { x: 305, y: 100 }), false);
  assert.equal(onScrollbar(rect, client, 1, { x: 295, y: 20 }), false);
  // Barra horizontal (clientHeight 292) y borde de 1 px (clientLeft/Top).
  assert.equal(onScrollbar(rect, { width: 200, height: 292 }, 1, { x: 150, y: 345 }), true);
  assert.equal(onScrollbar(rect, { left: 1, top: 1, width: 190, height: 298 }, 1, { x: 291, y: 100 }), true);
  assert.equal(onScrollbar(rect, { left: 1, top: 1, width: 190, height: 298 }, 1, { x: 290, y: 100 }), false);
});

test("onScrollbar a zoom 0.5: la caja en pantalla es la mitad y el área útil sigue en px de contenido", () => {
  // Mismo frame (200 × 300 de contenido) a 0.5: en pantalla mide 100 × 150; la barra de 8 px ocupa 4 px.
  const rect = { left: 100, top: 50, width: 100, height: 150 };
  const client = { width: 192, height: 300 };
  assert.equal(onScrollbar(rect, client, 0.5, { x: 197, y: 100 }), true);
  assert.equal(onScrollbar(rect, client, 0.5, { x: 196, y: 100 }), true);
  assert.equal(onScrollbar(rect, client, 0.5, { x: 195, y: 100 }), false);
  assert.equal(onScrollbar(rect, client, 0.5, { x: 150, y: 199 }), false);
  assert.equal(onScrollbar(rect, client, 0.5, { x: 201, y: 100 }), false);
});

test("isClick: hasta CLICK_SLOP px de pantalla es clic", () => {
  assert.equal(CLICK_SLOP, 3);
  assert.equal(isClick({ x: 10, y: 10 }, { x: 10, y: 10 }), true);
  assert.equal(isClick({ x: 10, y: 10 }, { x: 13, y: 10 }), true);
  assert.equal(isClick({ x: 10, y: 10 }, { x: 13, y: 12 }), false);
  assert.equal(isClick({ x: 10, y: 10 }, { x: 20, y: 10 }), false);
});

test("arrowScroll: 40 px por flecha, 400 con Mayús; otras teclas, nada", () => {
  assert.deepEqual(arrowScroll("ArrowDown", false), { dx: 0, dy: ARROW_PX });
  assert.deepEqual(arrowScroll("ArrowUp", false), { dx: 0, dy: -40 });
  assert.deepEqual(arrowScroll("ArrowLeft", true), { dx: -ARROW_BIG_PX, dy: 0 });
  assert.deepEqual(arrowScroll("ArrowRight", true), { dx: 400, dy: 0 });
  assert.equal(arrowScroll("Enter", false), null);
  assert.equal(arrowScroll("a", true), null);
});
