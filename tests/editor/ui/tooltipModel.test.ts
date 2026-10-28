// Vive en src/editor/ (no en lib/) para que lo recoja el glob de `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatShortcut, keepSuppressed, placeTooltip, sameText, suppressedAfterBlur, tipDescribes, tipKey, tipSource, tipText, tipWorthShowing } from "../../../src/editor/ui/tooltipModel.ts";

test("tooltip: atajos en formato Mac", () => {
  assert.equal(formatShortcut("V", true), "V");
  assert.equal(formatShortcut("Meta+Z", true), "⌘Z");
  assert.equal(formatShortcut("Shift+Meta+Z", true), "⇧⌘Z");
  assert.equal(formatShortcut("Meta+Shift+z", true), "⇧⌘Z");
  assert.equal(formatShortcut("Meta+Alt+K", true), "⌥⌘K");
  assert.equal(formatShortcut("Shift+1", true), "⇧1");
  assert.equal(formatShortcut("Shift+Tab", true), "⇧Tab");
  assert.equal(formatShortcut("Meta+Plus Control+Plus", true), "⌘+");
  assert.equal(formatShortcut("F2", true), "F2");
  assert.equal(formatShortcut("", true), "");
  assert.equal(formatShortcut(null, true), "");
});

test("tooltip: atajos fuera de Mac (⌘ se muestra como Ctrl)", () => {
  assert.equal(formatShortcut("Meta+Z", false), "Ctrl+Z");
  assert.equal(formatShortcut("Shift+Meta+Z", false), "Ctrl+Mayús+Z");
  assert.equal(formatShortcut("Meta+Control+K", false), "Ctrl+K");
});

test("tooltip: arriba por defecto, abajo si no cabe, siempre dentro del viewport", () => {
  const vp = { width: 1000, height: 800 };
  const size = { width: 100, height: 24 };
  // Herramienta de la barra inferior: arriba.
  const tool = placeTooltip({ left: 480, top: 740, width: 32, height: 32 }, size, vp);
  assert.equal(tool.side, "top");
  assert.equal(tool.y, 740 - 8 - 24);
  assert.equal(tool.x, 480 + 16 - 50);
  // Botón de la barra superior: no cabe arriba, va abajo.
  const top = placeTooltip({ left: 900, top: 6, width: 32, height: 32 }, size, vp);
  assert.equal(top.side, "bottom");
  assert.equal(top.y, 46);
  // Pegado al borde derecho: se mete dentro con 8 px de margen.
  const right = placeTooltip({ left: 980, top: 400, width: 20, height: 20 }, size, vp);
  assert.equal(right.x, 1000 - 8 - 100);
  const left = placeTooltip({ left: 0, top: 400, width: 20, height: 20 }, size, vp);
  assert.equal(left.x, 8);
  // Preferencia abajo que no cabe: arriba.
  assert.equal(placeTooltip({ left: 400, top: 780, width: 20, height: 16 }, size, vp, "bottom").side, "top");
});

test("tooltip: comparar con el texto visible", () => {
  assert.ok(sameText("Agente", "  agente "));
  assert.ok(sameText("Conectando…", "Conectando"));
  assert.ok(!sameText("Abrir chat con agentes", "Agente"));
  assert.ok(!sameText("", ""));
});

test("tooltip: sameText ignora puntuación, espacios y mayúsculas", () => {
  assert.ok(sameText("Ana trabajando… · Abrir chat", "Ana trabajando… Abrir chat"));
  assert.ok(sameText("Copiar id: card-1", "Copiar id card-1"));
  assert.ok(sameText("«Hola»", "hola"));
  assert.ok(!sameText("$jav.brand", "jav.brand"));
  assert.ok(!sameText("…", "·"));
});

test("tooltip: de dónde sale el texto (data-tip, aria-label de icono, title nativo intacto)", () => {
  assert.equal(tipSource({ tip: "Deshacer" }), "tip");
  assert.equal(tipSource({ tip: "Deshacer", title: "Otro" }), "tip");
  // Un title (componente no migrado) manda el nativo: la capa no muestra el suyo ni sigue subiendo.
  assert.equal(tipSource({ title: "Nativo", ariaLabel: "Cerrar", interactive: true, visible: "" }), "stop");
  assert.equal(tipSource({ ariaLabel: "Cerrar", interactive: true, visible: "" }), "label");
  assert.equal(tipSource({ ariaLabel: "Cerrar", interactive: true, visible: "Cerrar" }), null);
  assert.equal(tipSource({ ariaLabel: "Lista", interactive: false, visible: "" }), null);
  assert.equal(tipSource({ tip: "x", off: true }), "stop");
  assert.equal(tipSource({ tip: "x", canvas: true }), "stop");
  assert.equal(tipSource({ tip: "  " }), null);
  assert.equal(tipText({ tip: " Deshacer " }), "Deshacer");
  assert.equal(tipText({ ariaLabel: "Cerrar aviso", interactive: true, visible: "" }), "Cerrar aviso");
  assert.equal(tipText({ title: "Nativo" }), "");
});

test("tooltip: atajo de data-tip-key o aria-keyshortcuts", () => {
  assert.equal(tipKey("↵", "Meta+Z", true), "↵");
  assert.equal(tipKey(null, "Shift+Meta+Z", true), "⇧⌘Z");
  assert.equal(tipKey(undefined, "Shift+Meta+Z", false), "Ctrl+Mayús+Z");
  assert.equal(tipKey("", null, true), "");
});

test("tooltip: cuándo se muestra y cuándo describe", () => {
  assert.ok(!tipWorthShowing("Agente", "", "Agente", false));
  assert.ok(tipWorthShowing("Agente", "", "Agente", true)); // cortado
  assert.ok(tipWorthShowing("Frame", "F", "", false));
  assert.ok(tipWorthShowing("Frame", "F", "Frame", false)); // con atajo siempre
  assert.ok(tipWorthShowing("Abrir chat con agentes", "", "Agente", false));
  assert.ok(!tipWorthShowing("", "F", "", false));
  // Describe solo si añade algo al nombre y al texto visible.
  assert.ok(!tipDescribes("Ana trabajando… · Abrir chat", "Ana trabajando… Abrir chat", "Ana trabajando…"));
  assert.ok(!tipDescribes("Deshacer", "Deshacer", ""));
  assert.ok(tipDescribes("Ajustar a pantalla", "Zoom 100 %. Ajustar a pantalla", "100%"));
  assert.ok(tipDescribes("Escribe un mensaje", "Enviar", ""));
});

test("tooltip: supresión hasta salir del elemento", () => {
  const a = { id: "a" };
  const b = { id: "b" };
  assert.equal(keepSuppressed(a, a), a); // sigue en el mismo
  assert.equal(keepSuppressed(a, b), null); // pasó a otro destino
  assert.equal(keepSuppressed(a, null), null); // a un sitio sin tooltip
  assert.equal(keepSuppressed(a, a, true), null); // a un campo de texto
  assert.equal(keepSuppressed(null, a), null);
  // Tab → campo → Mayús+Tab: perder el foco termina la supresión.
  assert.equal(suppressedAfterBlur(a, a), null);
  assert.equal(suppressedAfterBlur(a, b), a);
  assert.equal(suppressedAfterBlur(null, a), null);
});
