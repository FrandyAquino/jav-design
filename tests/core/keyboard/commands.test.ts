import assert from "node:assert/strict";
import { test } from "node:test";
import { KEYBOARD_COMMANDS, keyboardCommand } from "../../../src/core/keyboard/commands.ts";
import {
  ariaKeyshortcuts,
  bindingsFor,
  commandAccelerator,
  commandChords,
  concreteChords,
  displayText,
  electronAccelerator,
  findCollisions,
} from "../../../src/core/keyboard/resolve.ts";
import { KEY_PLATFORMS, type Binding, type CommandSpec } from "../../../src/core/keyboard/types.ts";

const commands: readonly CommandSpec[] = KEYBOARD_COMMANDS;

test("ids únicos con forma `ámbito.acción` y etiquetas en español no vacías", () => {
  const ids = commands.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of commands) {
    assert.match(c.id, /^[a-z][A-Za-z]*\.[a-z][A-Za-z0-9]*$/, c.id);
    assert.ok(c.label.trim().length > 1, c.id);
  }
});

test("el registro es datos serializables: sin funciones y JSON de ida y vuelta idéntico", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), commands);
  const walk = (v: unknown): void => {
    assert.notEqual(typeof v, "function");
    if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(commands);
});

test("ningún choque de combinaciones dentro de un ámbito, en Mac, Windows y Linux", () => {
  for (const platform of KEY_PLATFORMS) assert.deepEqual(findCollisions(commands, platform), [], platform);
});

test("la detección de choques ve la misma tecla escrita como letra y como posición (A ↔ KeyA)", () => {
  const a: CommandSpec = { ...keyboardCommand("editor.selectAll"), id: "x.a", keys: { default: [{ kind: "chord", chord: { key: "A", primary: true } }] } };
  const b: CommandSpec = { ...a, id: "x.b", keys: { default: [{ kind: "chord", chord: { code: "KeyA", primary: true } }] } };
  const found = findCollisions([a, b], "mac");
  assert.equal(found.length, 2, "Meta+KeyA y Control+KeyA");
  assert.deepEqual(found[0]!.ids, ["x.a", "x.b"]);
});

test("cada acorde tiene una tecla lógica o una física, nunca las dos, y `matching` lo dice", () => {
  for (const c of commands) {
    const kinds = new Set<string>();
    for (const platform of KEY_PLATFORMS) {
      for (const b of bindingsFor(c, platform)) {
        const chords = b.kind === "chord" ? [b.chord] : b.steps;
        for (const ch of chords) {
          assert.ok((ch.key === undefined) !== (ch.code === undefined), c.id);
          kinds.add(ch.key !== undefined ? "logical" : "physical");
        }
      }
    }
    const expected = kinds.size === 2 ? "mixed" : [...kinds][0];
    assert.equal(c.matching, expected, c.id);
  }
});

test("solo comandos sin tecla en una plataforma la dejan vacía a propósito (Salir en Mac es un rol nativo; repartir solo tiene tecla en Mac)", () => {
  const empty = commands.flatMap((c) => KEY_PLATFORMS.filter((p) => bindingsFor(c, p).length === 0).map((p) => `${c.id}@${p}`));
  assert.deepEqual(empty, ["editor.distributeH@windows", "editor.distributeH@linux", "editor.distributeV@windows", "editor.distributeV@linux", "native.quit@mac"]);
});

test("`primary` = ⌘ o Ctrl en cualquier sistema: dos alternativas exactas, la del sistema primero", () => {
  const undo = keyboardCommand("editor.undo");
  assert.deepEqual(commandChords(undo, "mac"), [
    { key: "Z", ctrl: false, meta: true, alt: false, shift: false },
    { key: "Z", ctrl: true, meta: false, alt: false, shift: false },
  ]);
  assert.deepEqual(commandChords(undo, "windows").map((c) => [c.ctrl, c.meta]), [[true, false], [false, true]]);
  assert.deepEqual(commandChords(undo, "linux").map((c) => [c.ctrl, c.meta]), [[true, false], [false, true]]);
  // Un modificador concreto no se expande: ⌃⌘M en Mac es UNA combinación.
  assert.deepEqual(commandChords(keyboardCommand("editor.mask"), "mac"), [{ code: "KeyM", ctrl: true, meta: true, alt: false, shift: false }]);
  assert.deepEqual(commandChords(keyboardCommand("editor.mask"), "windows"), [{ code: "KeyM", ctrl: true, meta: false, alt: true, shift: false }]);
});

test("alternativas ≠ secuencias: una lista son varias formas de una pulsación; una secuencia va marcada", () => {
  const redo = keyboardCommand("editor.redo");
  assert.equal(bindingsFor(redo, "mac").length, 2);
  assert.ok(bindingsFor(redo, "mac").every((b) => b.kind === "chord"));
  // Hoy ningún comando es una secuencia (el «ir a» de la presentación es un búfer variable, no una secuencia fija).
  assert.equal(commands.flatMap((c) => KEY_PLATFORMS.flatMap((p) => bindingsFor(c, p))).filter((b) => b.kind === "sequence").length, 0);
  const seq: Binding = { kind: "sequence", steps: [{ key: "G" }, { key: "G" }], timeoutMs: 800 };
  assert.deepEqual(commandChords({ keys: { default: [seq] } }, "mac"), [], "una secuencia no se aplana en alternativas");
  assert.deepEqual(electronAccelerator(seq, "mac"), { ok: false, reason: "sequence" });
});

test("texto visible: símbolos en Mac, «Ctrl+Mayús+…» fuera, como `formatShortcut`", () => {
  const cases: [Parameters<typeof keyboardCommand>[0], string, string][] = [
    ["editor.redo", "⇧⌘Z", "Ctrl+Mayús+Z"],
    ["editor.selectSimilar", "⌥⌘A", "Ctrl+Alt+A"],
    ["editor.mask", "⌃⌘M", "Ctrl+Alt+M"],
    ["editor.togglePanels", "⌘\\", "Ctrl+\\"],
    ["editor.zoom100", "⌘0", "Ctrl+0"],
    ["editor.fit", "⇧1", "Mayús+1"],
    ["editor.delete", "⌫", "⌫"],
    ["editor.contextMenu", "⇧F10", "Mayús+F10"],
    ["editor.shortcuts", "?", "?"],
    ["composer.interrupt", "⌘↵", "Ctrl+↵"],
    ["editor.prevPage", "RePág", "RePág"],
  ];
  for (const [id, mac, pc] of cases) {
    assert.equal(displayText(keyboardCommand(id), "mac"), mac, id);
    assert.equal(displayText(keyboardCommand(id), "windows"), pc, id);
    assert.equal(displayText(keyboardCommand(id), "linux"), pc, id);
  }
  assert.equal(displayText(keyboardCommand("native.quit"), "mac"), "");
});

test("aria-keyshortcuts: todas las alternativas, la del sistema primero, «Plus» para +", () => {
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.redo"), "mac"), "Shift+Meta+Z Control+Shift+Z Meta+Y Control+Y");
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.redo"), "windows"), "Control+Shift+Z Shift+Meta+Z Control+Y Meta+Y");
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.zoomIn"), "mac"), "Meta+= Control+= Meta+Plus Control+Plus");
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.forward"), "linux"), "Control+] Meta+]");
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.mask"), "mac"), "Control+Meta+M");
  assert.equal(ariaKeyshortcuts(keyboardCommand("editor.togglePixelSnap"), "mac"), "Meta+' Control+'", "letra y código de ' coinciden");
  assert.equal(ariaKeyshortcuts(keyboardCommand("presentation.next"), "mac"), "ArrowRight ArrowDown Space PageDown");
});

test("aceleradores de Electron: los del menú nativo se generan; lo que no se puede expresar se rechaza", () => {
  assert.deepEqual(commandAccelerator(keyboardCommand("native.redo"), "mac"), { ok: true, accelerator: "Cmd+Shift+Z" });
  assert.deepEqual(commandAccelerator(keyboardCommand("native.redo"), "windows"), { ok: true, accelerator: "Ctrl+Shift+Z" });
  assert.deepEqual(commandAccelerator(keyboardCommand("native.quit"), "linux"), { ok: true, accelerator: "Ctrl+Q" });
  assert.deepEqual(commandAccelerator(keyboardCommand("native.quit"), "mac"), { ok: false, reason: "none" });
  assert.deepEqual(commandAccelerator(keyboardCommand("editor.undo"), "mac"), { ok: false, reason: "primary" }, "«⌘ o Ctrl» no existe en Electron");
  assert.deepEqual(commandAccelerator(keyboardCommand("editor.flatten"), "mac"), { ok: false, reason: "physical" });
  assert.deepEqual(commandAccelerator(keyboardCommand("editor.prevPage"), "windows"), { ok: true, accelerator: "PageUp" });
  assert.deepEqual(electronAccelerator({ kind: "chord", chord: { key: "+", meta: true } }, "mac"), { ok: true, accelerator: "Cmd+Plus" });
});

test("expansión pura: sin `primary` ni modificadores, una sola combinación sin nada pulsado", () => {
  assert.deepEqual(concreteChords({ key: "V" }, "windows"), [{ key: "V", ctrl: false, meta: false, alt: false, shift: false }]);
});

test("las marcas `undocumented` están en los comandos que hoy no enseña ningún sitio (ver parity.test.ts)", () => {
  const marked = commands.filter((c) => c.undocumented).map((c) => c.id);
  assert.ok(marked.includes("ide.save") && marked.includes("home.newDocument") && marked.includes("composer.togglePlan"));
  assert.ok(!marked.includes("editor.undo"));
});
