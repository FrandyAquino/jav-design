import assert from "node:assert/strict";
import { test } from "node:test";
import { humanizeToolNames, PROVIDERS, toolLabel } from "./chat.ts";

test("toolLabel traduce herramientas conocidas y nunca muestra jav_* crudo", () => {
  assert.equal(toolLabel("jav_screenshot"), "Captura");
  assert.equal(toolLabel("jav_algo_nuevo"), "Paso de Jav");
  assert.equal(toolLabel(undefined), "Paso");
  assert.equal(toolLabel("Bash"), "Bash");
  assert.equal(toolLabel("constructor"), "constructor");
});

test("humanizeToolNames quita paréntesis con herramientas", () => {
  assert.equal(humanizeToolNames("Crea en un espacio libre (jav_find_space) una tarjeta"), "Crea en un espacio libre una tarjeta");
  assert.equal(humanizeToolNames("Crea en un espacio libre (`jav_find_space`) una tarjeta"), "Crea en un espacio libre una tarjeta");
  assert.equal(humanizeToolNames("Busca espacio (jav_find_space)."), "Busca espacio.");
});

test("humanizeToolNames sustituye nombres sueltos por la etiqueta", () => {
  assert.equal(humanizeToolNames("Usé `jav_screenshot` para verificar"), "Usé «Captura» para verificar");
  assert.equal(humanizeToolNames("Usé jav_screenshot para verificar"), "Usé «Captura» para verificar");
  assert.equal(humanizeToolNames("Llamé a jav_algo_nuevo"), "Llamé a «Paso de Jav»");
});

test("humanizeToolNames deja intacto el texto sin herramientas y conserva saltos de línea", () => {
  assert.equal(humanizeToolNames("sin herramientas"), "sin herramientas");
  assert.equal(humanizeToolNames("uno\n\ndos (jav_undo)\ntres"), "uno\n\ndos\ntres");
});

test("Codex por defecto explica de dónde sale el modelo", () => {
  const codex = PROVIDERS.find((p) => p.id === "codex")!;
  assert.equal(codex.models[0].hint, "Usa el modelo de tu configuración");
});

test("humanizeToolNames conserva sangría de listas y espacios dobles fuera de herramientas", () => {
  const md = "- uno\n  - sub\n    - subsub\nDos  espacios\ty tab";
  assert.equal(humanizeToolNames(md), md);
  assert.equal(humanizeToolNames("- a (jav_undo)\n  - sub con jav_undo"), "- a\n  - sub con «Deshaciendo»");
});

test("humanizeToolNames no toca bloques de código", () => {
  const code = "```\nfoo  bar (jav_undo)\n  jav_screenshot\n```";
  assert.equal(humanizeToolNames(`Usé jav_undo\n${code}\nfin  (jav_undo)`), `Usé «Deshaciendo»\n${code}\nfin`);
  const abierto = "texto jav_undo\n```js\na  jav_undo";
  assert.equal(humanizeToolNames(abierto), "texto «Deshaciendo»\n```js\na  jav_undo");
});
