import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { variantsFixture } from "../../../scripts/check-react-export.ts";

/**
 * Spec 031 · D8/D9: el HTML no tiene código propio de variantes; pinta lo que da `expandInstance` (con `bindProps`):
 * textos de la propiedad, capas ocultas por una booleana e intercambios.
 */

/** Bloque de la instancia con `data-name="name"` (de su línea a su cierre, por indentación). */
function block(html: string, name: string): string {
  const lines = html.split("\n");
  const start = lines.findIndex((l) => l.includes(`data-name="${name}">`));
  assert.ok(start >= 0, `falta «${name}»`);
  const indent = lines[start].match(/^\s*/)![0];
  const end = lines.findIndex((l, i) => i > start && l === `${indent}</div>`);
  return lines.slice(start, end + 1).join("\n");
}

const html = () => exportHtml(variantsFixture(), "screen");

test("predeterminada y otra variante: el texto por defecto, el icono por defecto y el contenido del slot", () => {
  const out = html();
  const def = block(out, "Predeterminada");
  assert.match(def, /width:140px;height:40px/);
  assert.match(def, />Comprar</);
  assert.match(def, /data-lucide="arrow-right"/);
  const large = block(out, "Grande");
  assert.match(large, /width:168px;height:48px/);
  assert.match(large, /data-name="Acciones">\n\s+<div [^>]*>Extra<\/div>/);
});

test("propiedad de texto, booleana a false e intercambio", () => {
  const out = html();
  assert.match(block(out, "Pagar"), /data-name="Etiqueta">Pagar</);
  const noIcon = block(out, "Sin icono");
  assert.match(noIcon, /display:none" data-name="Icono"/);
  const swap = block(out, "Corazón");
  assert.match(swap, /data-lucide="heart"/);
  assert.doesNotMatch(swap, /arrow-right/);
});

test("el override gana a la propiedad; la booleana de un componente suelto oculta su capa", () => {
  const out = html();
  const over = block(out, "Override");
  assert.match(over, />Pagar ya</);
  assert.doesNotMatch(over, />Pagar</);
  assert.match(block(out, "Tarjeta"), /display:none;[^"]*" data-name="Insignia"/);
  assert.doesNotMatch(block(out, "Tarjeta nueva"), /display:none/);
  assert.match(block(out, "Expandida"), />Ver más</);
});
