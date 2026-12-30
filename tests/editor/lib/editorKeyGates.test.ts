import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import { keyboardCommand, type CommandId } from "../../../src/core/keyboard/commands.ts";
import type { KeyPlatform } from "../../../src/core/keyboard/types.ts";
import { backKeys, frontKeys } from "../../../src/editor/lib/arrangeKeys.ts";
import { enabledWithTool } from "../../../src/editor/lib/editorKeyGates.ts";
import { shortcutCatalog } from "../../../src/editor/features/shortcuts/shortcutCatalog.ts";
import { hotkeyDeclaration, scopeDeclarations } from "../../../src/editor/state/appHotkeys.ts";
import { keyEvent, usEvent, type KeySpec, type Mods } from "../../helpers/keyEvents.ts";

/*
 * Los atajos del editor desde la fase 2: el registro con el emparejador publicado de TanStack 1.1.0 y la puerta de
 * herramienta de `app/EditorHotkeys.tsx`. Sustituye a las pruebas de los clasificadores borrados (`interactKeys`,
 * `canvasShortcuts`, `isNoteShortcut`, `isMaskShortcut`, `isPaletteShortcut`) con los mismos casos.
 */

const EDITOR = [...new Map([...scopeDeclarations("editor", "mac"), ...scopeDeclarations("interact", "mac")].map((d) => [d.id, d.id])).keys()];

/** Comandos del editor que compiten por el evento con esta herramienta (lo que puede ejecutar `EditorHotkeys`). */
function fires(event: KeyboardEvent, platform: KeyPlatform = "mac", tool = "select"): CommandId[] {
  return EDITOR.filter((id) => enabledWithTool(id, tool) && hotkeyDeclaration(id, platform).chords.some((c) => matchesKeyboardEvent(event, c, platform)));
}
const us = (code: string, mods: Mods = {}, platform: KeyPlatform = "mac") => usEvent(code, mods, platform);
const raw = (spec: KeySpec) => keyEvent(spec);
const repeatsOnce = (id: CommandId) => keyboardCommand(id).repeat === "once";

test("Interactuar: salir, ayuda, herramientas, historial, zoom, páginas y paneles siguen valiendo", () => {
  for (const [e, label] of [
    [us("Escape"), "Esc"], [us("Slash", { shift: true }), "?"],
    ...["KeyV", "KeyF", "KeyR", "KeyO", "KeyT", "KeyP", "KeyN", "KeyL", "KeyK", "KeyI", "KeyH", "KeyZ"].map((c) => [us(c), c] as const),
    [us("KeyZ", { meta: true }), "⌘Z"], [us("KeyZ", { meta: true, shift: true }), "⇧⌘Z"], [us("KeyY", { meta: true }), "⌘Y"], [us("KeyZ", { ctrl: true }), "⌃Z"],
    [us("Equal", { meta: true }), "⌘="], [us("Equal", { meta: true, shift: true }), "⌘+"], [us("Minus", { meta: true }), "⌘-"], [us("Digit0", { meta: true }), "⌘0"],
    [us("Digit0", { shift: true }), "⇧0"], [us("Digit1", { shift: true }), "⇧1"], [us("Digit2", { shift: true }), "⇧2"],
    [us("PageUp"), "RePág"], [us("PageDown"), "AvPág"], [us("Backslash", { meta: true }), "⌘\\"],
    [us("KeyK", { meta: true }), "⌘K"], [us("Enter", { meta: true }), "⌘↵"],
  ] as const) assert.equal(fires(e, "mac", "interact").length, 1, label);
});

test("Interactuar: todo lo que edita la selección invisible queda fuera", () => {
  for (const [e, label] of [
    [us("Delete"), "Supr"], [us("Backspace"), "⌫"], [us("Enter"), "↵"], [us("F2"), "F2"], [raw({ key: "ContextMenu", code: "ContextMenu" }), "Menú"],
    [us("F10", { shift: true }), "⇧F10"], [us("KeyD", { meta: true }), "⌘D"], [us("KeyG", { meta: true }), "⌘G"], [us("KeyG", { meta: true, shift: true }), "⇧⌘G"],
    [us("KeyG", { meta: true, alt: true }), "⌥⌘G"], [us("KeyA", { shift: true }), "⇧A"], [us("KeyH", { shift: true }), "⇧H"], [us("KeyV", { shift: true }), "⇧V"],
    [us("BracketRight", { meta: true }), "⌘]"], [us("BracketLeft", { meta: true }), "⌘["], [us("KeyH", { meta: true, shift: true }), "⇧⌘H"],
    [us("KeyL", { meta: true, shift: true }), "⇧⌘L"], [us("KeyK", { meta: true, alt: true }, "mac"), "⌥⌘K"], [us("KeyB", { meta: true, alt: true }), "⌥⌘B"],
    [us("KeyA", { meta: true }), "⌘A"], [us("KeyL", { shift: true }), "⇧L"], [us("KeyI", { alt: true }), "⌥I"], [us("KeyM"), "M"],
  ] as const) assert.deepEqual(fires(e, "mac", "interact"), [], label);
});

test("Interactuar: las flechas desplazan el frame (40/400 px) y nunca mueven capas; fuera de Interactuar, al revés", () => {
  for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
    assert.deepEqual(fires(us(code), "mac", "interact"), ["interact.scroll"]);
    assert.deepEqual(fires(us(code, { shift: true }), "mac", "interact"), ["interact.scrollLarge"]);
    assert.deepEqual(fires(us(code), "windows", "select"), ["editor.nudge"]);
    assert.deepEqual(fires(us(code, { shift: true }), "windows", "select"), ["editor.nudgeLarge"]);
  }
});

test("⌘' / Ctrl+' alterna el ajuste a píxeles (también en español); sin modificador o con ⇧ no; ⌘− sigue alejando", () => {
  assert.deepEqual(fires(us("Quote", { meta: true })), ["editor.togglePixelSnap"]);
  assert.deepEqual(fires(raw({ key: "'", code: "Minus", ctrlKey: true }), "windows"), ["editor.togglePixelSnap"], "distribución española");
  assert.deepEqual(fires(us("Quote")), []);
  assert.deepEqual(fires(us("Quote", { meta: true, shift: true })), []);
  assert.deepEqual(fires(us("Minus", { meta: true })), ["editor.zoomOut"]);
  assert.ok(repeatsOnce("editor.togglePixelSnap"));
});

test("⇧R alterna reglas; R sola es Rectángulo y ⇧⌘R pega para reemplazar", () => {
  assert.deepEqual(fires(us("KeyR", { shift: true })), ["editor.toggleRulers"]);
  assert.deepEqual(fires(us("KeyR")), ["tool.rect"]);
  assert.deepEqual(fires(us("KeyR", { shift: true, meta: true })), ["editor.pasteReplace"]);
});

test("zoom por teclado (#50): ⌘0/Ctrl+0 y ⇧0 al 100 %, ⇧1 encuadra, ⇧2 la selección; 0 suelto es opacidad y ⌥⌘0 nada", () => {
  assert.deepEqual(fires(us("Digit0", { meta: true })), ["editor.zoom100"]);
  assert.deepEqual(fires(us("Digit0", { ctrl: true }, "windows"), "windows"), ["editor.zoom100"]);
  assert.deepEqual(fires(raw({ key: "=", code: "Digit0", keyCode: 48, shiftKey: true }), "windows"), ["editor.zoom100"], "⇧0 por código");
  assert.deepEqual(fires(us("Digit1", { shift: true })), ["editor.fit"]);
  assert.deepEqual(fires(us("Digit2", { shift: true })), ["editor.zoomSelection"]);
  assert.deepEqual(fires(us("Equal", { meta: true })), ["editor.zoomIn"]);
  assert.deepEqual(fires(us("Minus", { ctrl: true }, "windows"), "windows"), ["editor.zoomOut"]);
  assert.deepEqual(fires(us("Digit0")), ["editor.opacity"]);
  assert.deepEqual(fires(us("Digit0", { meta: true, alt: true })), []);
  assert.ok(!repeatsOnce("editor.zoomIn") && !repeatsOnce("editor.zoomOut"), "el zoom repite con la tecla mantenida");
});

test("AZERTY: Ctrl+à (posición 0) es el 100 % — mejora aceptada en la fase 2", () => {
  assert.deepEqual(fires(raw({ key: "à", code: "Digit0", keyCode: 48, ctrlKey: true }), "windows"), ["editor.zoom100"]);
});

test("⌥⌘K en Mac (escribe «˚») crea componente — mejora aceptada en la fase 2", () => {
  assert.deepEqual(fires(usEvent("KeyK", { meta: true, alt: true }, "mac", { keyCode: 75 })), ["editor.makeComponent"]);
});

test("N: Nota solo sin modificadores y sin repetición, por posición; vale en Interactuar", () => {
  assert.deepEqual(fires(us("KeyN")), ["tool.note"]);
  assert.deepEqual(fires(us("KeyN", { shift: true })), []);
  assert.deepEqual(fires(us("KeyN", { meta: true })), [], "⌘N es del navegador");
  assert.deepEqual(fires(us("KeyN", { ctrl: true }, "windows"), "windows"), []);
  assert.deepEqual(fires(us("KeyN", { alt: true })), [], "⌥N es la tecla muerta ˜");
  assert.ok(repeatsOnce("tool.note"));
  assert.deepEqual(fires(raw({ key: "n", code: "KeyB" })), [], "por código: otra tecla física con «n» no cuenta");
  assert.deepEqual(fires(us("KeyN"), "mac", "interact"), ["tool.note"]);
});

test("máscara: ⌃⌘M en Mac y Ctrl+Alt+M fuera, por código y con los modificadores exactos", () => {
  assert.deepEqual(fires(us("KeyM", { ctrl: true, meta: true }, "mac")), ["editor.mask"]);
  assert.deepEqual(fires(us("KeyM", { meta: true }, "mac")), [], "⌘M a secas es de Electron");
  assert.deepEqual(fires(us("KeyM", { ctrl: true, meta: true, alt: true }, "mac")), []);
  assert.deepEqual(fires(us("KeyM", { ctrl: true, alt: true }, "windows"), "windows"), ["editor.mask"]);
  assert.deepEqual(fires(us("KeyM", { ctrl: true, meta: true }, "windows"), "windows"), []);
  assert.deepEqual(fires(us("KeyN", { ctrl: true, meta: true }, "mac")), []);
  assert.deepEqual(fires(us("KeyM", { ctrl: true, meta: true, shift: true }, "mac")), []);
  assert.ok(repeatsOnce("editor.mask"));
});

test("paleta: ⌘K / Ctrl+K abre; K, ⌥⌘K, ⇧⌘K, composición y la repetición no", () => {
  assert.deepEqual(fires(us("KeyK", { meta: true })), ["editor.palette"]);
  assert.deepEqual(fires(raw({ key: "K", code: "KeyK", ctrlKey: true }), "windows"), ["editor.palette"]);
  assert.deepEqual(fires(us("KeyK")), ["tool.scale"], "K sola es la herramienta Escala");
  assert.deepEqual(fires(usEvent("KeyK", { meta: true, alt: true }, "mac", { keyCode: 75 })), ["editor.makeComponent"]);
  assert.deepEqual(fires(us("KeyK", { meta: true, shift: true })), []);
  assert.deepEqual(fires(raw({ key: "k", code: "KeyK", metaKey: true, isComposing: true })), []);
  assert.deepEqual(fires(us("KeyJ", { meta: true })), []);
  assert.ok(repeatsOnce("editor.palette"));
});

test("repetición: solo navegación, zoom, historial y herramientas; lo transaccional, una vez por pulsación", () => {
  const transactional: CommandId[] = [
    "editor.duplicate", "editor.delete", "editor.group", "editor.ungroup", "editor.wrapFrame", "editor.autoLayout", "editor.flipH", "editor.flipV",
    "editor.forward", "editor.backward", "editor.front", "editor.back", "editor.toggleVisibility", "editor.toggleLock", "editor.makeComponent",
    "editor.detach", "editor.flatten", "editor.mask", "editor.union", "editor.copyHtml", "editor.selectAll", "editor.selectSimilar", "editor.rename",
    "editor.contextMenu", "editor.present", "editor.presentPresenter", "editor.togglePanels", "editor.toggleRulers", "editor.shortcuts", "ide.save",
    "home.search", "home.newDocument", "home.import", "home.importSystems",
  ];
  for (const id of transactional) assert.ok(repeatsOnce(id), id);
  for (const id of ["editor.nudge", "editor.nudgeLarge", "interact.scroll", "editor.zoomIn", "editor.undo", "editor.redo", "editor.prevPage", "editor.escape"] as CommandId[]) {
    assert.ok(!repeatsOnce(id), id);
  }
});

test("frente/fondo en Windows (decisión del dueño): Ctrl+Mayús+] y Ctrl+Mayús+[; AltGr escribe «]» y «[» sin disparar nada", () => {
  // Teclado español en Windows: la posición BracketRight es «+» (Mayús «*», AltGr «]»); BracketLeft es la muerta «`»
  // (Mayús «^», AltGr «[»).
  assert.deepEqual(fires(raw({ key: "*", code: "BracketRight", ctrlKey: true, shiftKey: true }), "windows"), ["editor.front"]);
  assert.deepEqual(fires(raw({ key: "Dead", code: "BracketLeft", ctrlKey: true, shiftKey: true }), "windows"), ["editor.back"]);
  assert.deepEqual(fires(raw({ key: "]", code: "BracketRight", ctrlKey: true, altKey: true, altGraph: true }), "windows"), [], "AltGr+] escribe «]»");
  assert.deepEqual(fires(raw({ key: "[", code: "BracketLeft", ctrlKey: true, altKey: true, altGraph: true }), "windows"), [], "AltGr+[ escribe «[»");
  assert.deepEqual(fires(raw({ key: "]", code: "BracketRight", ctrlKey: true, altKey: true }), "windows"), [], "Ctrl+Alt+] ya no es «Traer al frente» en Windows");
  // Ctrl+] sigue siendo «Subir una capa» y ya no acepta Mayús de más (el alias accidental que chocaría con el frente).
  // En español esa tecla escribe «+»: el emparejador reconoce también «Acercar» (⌘+), pero TanStack elige la
  // coincidencia física (puntuación 2·3+1 frente a 2·3), así que la acción de «Subir una capa» mira lo que escribe la
  // tecla y acerca. `scripts/check-editor-hotkeys.ts` lo comprueba en Chrome (zoom y ningún lote).
  assert.deepEqual(fires(raw({ key: "+", code: "BracketRight", ctrlKey: true }), "windows"), ["editor.forward", "editor.zoomIn"]);
  assert.deepEqual(fires(raw({ key: "`", code: "BracketLeft", ctrlKey: true }), "windows"), ["editor.backward"]);
  // Mac y Linux conservan ⌥⌘] / Ctrl+Alt+].
  assert.deepEqual(fires(us("BracketRight", { meta: true, alt: true }, "mac")), ["editor.front"]);
  assert.deepEqual(fires(us("BracketRight", { meta: true, shift: true }, "mac")), [], "⇧⌘] no es nada en Mac");
  assert.deepEqual(fires(us("BracketLeft", { ctrl: true, alt: true }, "linux"), "linux"), ["editor.back"]);
  // En Linux, Chromium informa AltGr como AltGraph sin Ctrl ni Alt: no llega a ser Ctrl+Alt+].
  assert.deepEqual(fires(raw({ key: "]", code: "BracketRight", altGraph: true }), "linux"), []);
});

test("frente/fondo: lo que enseñan la ayuda, el menú y la paleta coincide con lo que hace el teclado en cada sistema", () => {
  assert.equal(frontKeys("windows"), "Shift+Meta+]");
  assert.equal(backKeys("windows"), "Shift+Meta+[");
  assert.equal(frontKeys("mac"), "Alt+Meta+]");
  assert.equal(backKeys("linux"), "Alt+Meta+[");
  const row = (platform: KeyPlatform) => {
    const { groups, extra } = shortcutCatalog(platform === "mac", platform);
    return [...groups, ...extra].flatMap((g) => [...g.items, ...(g.more ?? [])]).find(([label]) => label === "Traer al frente · enviar al fondo")![1];
  };
  assert.deepEqual(row("windows"), ["Shift+Meta+]", "Shift+Meta+["]);
  assert.deepEqual(row("mac"), ["Alt+Meta+]", "Alt+Meta+["]);
  assert.deepEqual(row("linux"), ["Alt+Meta+]", "Alt+Meta+["]);
});

test("alinear y repartir: ⌥ + letra alinea; ⌃⌥H/V reparten solo en Mac, donde ⌃⌥V no pega el estilo", () => {
  for (const [code, id] of [["KeyA", "editor.alignLeft"], ["KeyH", "editor.alignHCenter"], ["KeyD", "editor.alignRight"], ["KeyW", "editor.alignTop"], ["KeyV", "editor.alignVCenter"], ["KeyS", "editor.alignBottom"]] as const) {
    assert.deepEqual(fires(us(code, { alt: true })), [id]);
    assert.deepEqual(fires(us(code, { alt: true }), "mac", "interact"), []);
  }
  assert.deepEqual(fires(us("KeyH", { ctrl: true, alt: true })), ["editor.distributeH"]);
  assert.deepEqual(fires(us("KeyV", { ctrl: true, alt: true })), ["editor.distributeV"]);
  assert.deepEqual(fires(us("KeyV", { meta: true, alt: true })), ["editor.pasteStyle"]);
  assert.deepEqual(fires(us("KeyV", { ctrl: true, alt: true }, "windows"), "windows"), ["editor.pasteStyle"]);
  assert.deepEqual(fires(us("KeyH", { ctrl: true, alt: true }, "windows"), "windows"), []);
});

test("documentos y vista: ⌃Tab, ⇧⌘T y ⇧⌘\\ valen también en Interactuar; Tab, ⇧I y C solo editando", () => {
  for (const tool of ["select", "interact"]) {
    assert.deepEqual(fires(us("Tab", { ctrl: true }), "mac", tool), ["editor.previousDocument"]);
    assert.deepEqual(fires(us("KeyT", { meta: true, shift: true }), "mac", tool), ["editor.reopenDocument"]);
    assert.deepEqual(fires(us("Backslash", { meta: true, shift: true }), "mac", tool), ["editor.toggleChatWide"]);
  }
  for (const [e, id] of [[us("Tab"), "editor.nextSibling"], [us("Tab", { shift: true }), "editor.prevSibling"], [us("KeyI", { shift: true }), "editor.toggleLive"], [us("KeyC"), "editor.eyedropper"], [us("Enter", { shift: true }), "editor.selectContainer"]] as const) {
    assert.deepEqual(fires(e), [id]);
    assert.deepEqual(fires(e, "mac", "interact"), []);
  }
  assert.equal(keyboardCommand("editor.previousDocument").typing, "allow");
});
