import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IconButton, iconButtonActivate } from "../../../../src/editor/features/inspector/InspectorControls.tsx";

test("un IconButton no disponible sigue enfocable: aria-disabled y motivo como descripción", () => {
  const html = renderToStaticMarkup(createElement(IconButton, { title: "Añadir relleno", disabled: "Máximo 8 rellenos", onClick: () => {}, children: "+" }));
  assert.doesNotMatch(html, /\sdisabled=""/);
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /aria-description="Máximo 8 rellenos"/);
  assert.match(html, /data-tip="Máximo 8 rellenos"/);
});

test("disponible: sin aria-disabled ni descripción", () => {
  const html = renderToStaticMarkup(createElement(IconButton, { title: "Quitar", onClick: () => {}, children: "-" }));
  assert.doesNotMatch(html, /\saria-(disabled|description)=/);
});

test("activar con motivo no ejecuta la acción", () => {
  let n = 0;
  iconButtonActivate("Máximo", () => n++);
  assert.equal(n, 0);
  iconButtonActivate(null, () => n++);
  assert.equal(n, 1);
});
