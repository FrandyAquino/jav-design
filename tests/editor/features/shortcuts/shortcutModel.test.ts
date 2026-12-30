import assert from "node:assert/strict";
import test from "node:test";
import { KEYBOARD_COMMANDS } from "../../../../src/core/keyboard/commands.ts";
import { findShortcuts, highlightedKeys, indexShortcuts, suggestionsFor } from "../../../../src/editor/features/shortcuts/shortcutModel.ts";

const { main, full } = indexShortcuts(true);
const windows = indexShortcuts(false);
function lookup(query: string, index = main) {
  const result = findShortcuts(index, query);
  const items = result.groups.flatMap(group => group.items);
  return { items, keys: [...highlightedKeys(items, result).keys()] };
}

test("El catálogo inicial de Pen cubre todas las letras reales de herramienta y conserva la ayuda completa", () => {
  assert.deepEqual(main.groups.map(group => group.items.length), [9, 7, 7, 6]);
  assert.equal(main.total, 29);
  assert.equal(full.groups.length, 10);
  assert.equal(full.total, 97);
  const tools = main.groups[0]!.items;
  const keys = highlightedKeys(tools, findShortcuts(main, ""));
  // Letras reales de herramienta: las del registro (`core/keyboard`), sin modificadores; Espacio también sale de ahí
  // (`canvas.panHold`, la mano temporal mantenida).
  const expected = KEYBOARD_COMMANDS.filter(c => c.group === "Herramientas").flatMap(c => c.keys.default)
    .flatMap(b => (b.kind === "chord" && !b.chord.shift ? [b.chord.key ?? b.chord.code!.replace("Key", "")] : []));
  assert.deepEqual([...keys.keys()].sort(), [...expected, "Shift"].sort());
  assert.equal(keys.get("Shift"), "+L flecha");
  assert.equal(keys.get("Space"), "Mover lienzo");
  assert.ok(main.groups.every((group, i) => group.items.every(item => full.groups[i]!.items.includes(item))));
});

test("Se puede buscar una acción sin tildes, por tecla suelta y por combinación", () => {
  for (const query of ["dupl", "DUPLICAR", "d", "⌘D", "Cmd + D", "Ctrl+D"]) {
    const { items, keys } = lookup(query);
    assert.deepEqual(items.map(item => item.label), ["Duplicar"], query);
    assert.deepEqual(keys, ["Meta", "D"]);
  }
  assert.equal(lookup("  seleccion multiple ").items[0]!.label, "Selección múltiple");
  assert.deepEqual(lookup("ñ").items, []);
  assert.deepEqual(lookup("n").keys, ["N"]);
  assert.deepEqual(lookup("R").keys, ["R"]);
  assert.deepEqual(lookup("L").keys, ["L"]);
  assert.deepEqual(lookup("Mayús+L").keys, ["Shift", "L"]);
  assert.deepEqual(lookup("espacio").keys, ["Space"]);
  assert.deepEqual(lookup("ctrl + x").keys, ["Meta", "X"]);
});

test("Mac y Windows conservan sus combinaciones y gestos propios sin depender del equipo actual", () => {
  assert.equal(lookup("dupl", windows.main).items[0]!.chips[0]!.text, "Ctrl+D");
  assert.equal(lookup("mascara", windows.full).items[0]!.chips[0]!.text, "Ctrl+Alt+M");
  assert.equal(lookup("mascara", full).items[0]!.chips[0]!.text, "⌃⌘M");
  assert.deepEqual(lookup("ctrl+cmd+m", full).keys, ["Control", "Meta", "M"]);
  assert.deepEqual(lookup("⌃⌘M", full).keys, ["Control", "Meta", "M"]);
  assert.deepEqual(lookup("Ctrl+Alt+M", windows.full).keys, ["Meta", "Alt", "M"]);
  assert.equal(lookup("romper simetria", windows.main).items[0]!.chips[0]!.text, "Alt al arrastrar");
  assert.equal(lookup("dupl").items[0]!.chips[0]!.text, "⌘D");
  assert.deepEqual(lookup("doble clic").keys, []);
});

test("Sin coincidencias se apaga el teclado y se sugieren acciones que existen", () => {
  assert.deepEqual(lookup("zoom 200").keys, []);
  assert.deepEqual(suggestionsFor(main, "zoom 200").map(item => item.label), ["Zoom", "Mover lienzo", "Interactuar"]);
  assert.equal(suggestionsFor(main, "pluma inexistente")[0]?.label, "Pluma");
  assert.equal(findShortcuts(main, "").count, 29);
});

test("el signo más al final de una combinación es la tecla de zoom", () => {
  for (const index of [full, windows.full]) {
    for (const query of ["Ctrl++", "⌘+", "Ctrl + +", "Cmd + +", "⌘ +", "⌘-", "Ctrl+-"]) {
      const {items, keys} = lookup(query, index);
      assert.deepEqual(items.map(item => item.label), ["Zoom"], query);
      assert.deepEqual(keys, ["Meta", query.endsWith("-") ? "Minus" : "Plus"]);
    }
    assert.ok(lookup("Ctrl", index).items.length > 10);
  }
});

test("Atajos lista el 100 % con ⌘0 y ⇧0, y ⇧1 sigue siendo Ajustar a pantalla (#50)", () => {
  const hit = lookup("100", full).items.find(item => item.label === "Zoom al 100 %");
  assert.ok(hit, "«100» encuentra el 100 %");
  assert.deepEqual(hit.chips.map(chip => chip.text), ["⌘0", "⇧0"]);
  assert.deepEqual(lookup("⌘0", full).items.map(item => item.label), ["Zoom al 100 %"]);
  assert.equal(lookup("tamaño real", windows.full).items[0]?.chips[0]?.text, "Ctrl+0");
  assert.ok(lookup("ajustar a pantalla", full).items.some(item => item.chips.some(chip => chip.text === "⇧1")));
});

test("Pegar para reemplazar y el cuentagotas están en la ayuda completa, con su combinación", () => {
  assert.deepEqual(lookup("reemplazar", full).keys, ["Shift", "Meta", "R"]);
  assert.deepEqual(lookup("cuentagotas", full).keys, ["C"]);
  assert.deepEqual(lookup("reemplazar").items, []);
});
