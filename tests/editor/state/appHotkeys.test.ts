import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesKeyboardEvent, parseHotkey, validateHotkey, type RawHotkeyChord } from "@tanstack/react-hotkeys";
import { KEYBOARD_COMMANDS, type CommandId } from "../../../src/core/keyboard/commands.ts";
import { scopesOf } from "../../../src/core/keyboard/resolve.ts";
import { KEY_PLATFORMS, type CommandSpec, type KeyPlatform, type KeyScope } from "../../../src/core/keyboard/types.ts";
import { commandCallback, commandDefinitions, commandKeyHandler, hotkeyDeclaration, hotkeyOptions, scopeDeclarations } from "../../../src/editor/state/appHotkeys.ts";
import { keyEvent, usEvent, type KeySpec } from "../../helpers/keyEvents.ts";

const commands: readonly CommandSpec[] = KEYBOARD_COMMANDS;

/** Comandos de un ámbito que el emparejador publicado de TanStack 1.1.0 dispara con este evento. */
function fired(scope: KeyScope, event: KeyboardEvent, platform: KeyPlatform): CommandId[] {
  return scopeDeclarations(scope, platform)
    .filter((d) => d.chords.some((chord) => matchesKeyboardEvent(event, chord, platform)))
    .map((d) => d.id);
}
const ev = (spec: KeySpec) => keyEvent(spec);

/** El mismo acorde escrito como cadena de TanStack («Control+Alt+[KeyG]»). */
const chordString = (c: RawHotkeyChord) =>
  [c.ctrl && "Control", c.alt && "Alt", c.shift && "Shift", c.meta && "Meta", c.code !== undefined ? `[${c.code}]` : c.key].filter(Boolean).join("+");

test("cada acorde del registro es válido para TanStack 1.1.0 y su objeto equivale a su cadena", () => {
  for (const platform of KEY_PLATFORMS) {
    for (const c of commands) {
      for (const chord of hotkeyDeclaration(c.id as CommandId, platform).chords) {
        const text = chordString(chord);
        const result = validateHotkey(text);
        assert.equal(result.valid, true, `${c.id}@${platform} ${text}: ${JSON.stringify(result)}`);
        assert.deepEqual(parseHotkey(chord, platform), parseHotkey(text, platform), `${c.id}@${platform} ${text}`);
      }
    }
  }
});

test("valores por defecto explícitos: nada se deja al `'auto'` ni a la detección de TanStack", () => {
  const editor = hotkeyOptions(commands.find((c) => c.id === "editor.undo")!, "windows");
  assert.deepEqual(editor, {
    platform: "windows", scope: "editor", ignoreInputs: false, ignoreDefaultPrevented: true, capture: false, stopPropagation: false,
    preventDefault: false, eventType: "keydown", requireReset: false, conflictBehavior: "error",
  });
  const path = hotkeyOptions(commands.find((c) => c.id === "pathEdit.escape")!, "mac");
  assert.equal(path.capture, true, "los modos del lienzo escuchan en captura, como hoy");
  assert.equal(path.stopPropagation, true);
  assert.equal(hotkeyDeclaration("composer.send", "mac").targetKind, "element", "el compositor registra sobre su campo");
  assert.equal(hotkeyDeclaration("editor.undo", "mac").targetKind, "document");
  for (const c of commands) {
    const o = hotkeyOptions(c, "linux");
    assert.equal(o.requireReset, false, `${c.id}: la repetición «once» la decide commandCallback, no TanStack`);
    assert.equal(o.ignoreInputs, false, `${c.id}: la protección al escribir es la de Jav (commandCallback)`);
    assert.equal(o.preventDefault, false, `${c.id}: preventDefault lo decide la acción`);
    assert.equal(o.ignoreDefaultPrevented, true, c.id);
  }
});

test("«⌘ o Ctrl en cualquier sistema» sigue explícito: ⌃Z en Mac y Win+Z en Windows deshacen, como hoy", () => {
  assert.deepEqual(fired("editor", usEvent("KeyZ", { meta: true }, "mac"), "mac"), ["editor.undo"]);
  assert.deepEqual(fired("editor", usEvent("KeyZ", { ctrl: true }, "mac"), "mac"), ["editor.undo"]);
  assert.deepEqual(fired("editor", usEvent("KeyZ", { ctrl: true }, "windows"), "windows"), ["editor.undo"]);
  assert.deepEqual(fired("editor", usEvent("KeyZ", { meta: true }, "windows"), "windows"), ["editor.undo"]);
  assert.deepEqual(fired("editor", usEvent("KeyZ", { meta: true }, "linux"), "linux"), ["editor.undo"]);
  // Las dos a la vez no son ninguna de las dos alternativas exactas.
  assert.deepEqual(fired("editor", usEvent("KeyZ", { meta: true, ctrl: true }, "mac"), "mac"), []);
});

test("modificadores exactos: Mayús o ⌥ de más no disparan el comando sin ellos", () => {
  assert.deepEqual(fired("editor", usEvent("KeyD", { meta: true, shift: true }, "mac"), "mac"), []);
  assert.deepEqual(fired("editor", usEvent("KeyD", { ctrl: true, alt: true }, "windows"), "windows"), []);
  assert.deepEqual(fired("editor", usEvent("Backslash", { ctrl: true, shift: true }, "linux"), "linux"), ["editor.toggleChatWide"], "⇧ es otro comando, no los paneles");
  assert.deepEqual(fired("editor", usEvent("KeyF", { shift: true }, "mac"), "mac"), [], "⇧F no es la herramienta Frame");
  assert.deepEqual(fired("editor", usEvent("KeyH", { shift: true }, "mac"), "mac"), ["editor.flipH"]);
  assert.deepEqual(fired("editor", usEvent("KeyZ", { meta: true, shift: true }, "mac"), "mac"), ["editor.redo"]);
  assert.deepEqual(fired("editor", usEvent("KeyY", { ctrl: true }, "windows"), "windows"), ["editor.redo"], "Ctrl+Y es alternativa");
  assert.deepEqual(fired("editor", usEvent("KeyY", { ctrl: true, shift: true }, "windows"), "windows"), []);
});

test("símbolos que piden Mayús: ? abre la ayuda, ⌘+ acerca y ⌘= también", () => {
  assert.deepEqual(fired("editor", usEvent("Slash", { shift: true }, "mac"), "mac"), ["editor.shortcuts"]);
  assert.deepEqual(fired("editor", usEvent("Equal", { meta: true, shift: true }, "mac"), "mac"), ["editor.zoomIn"]);
  assert.deepEqual(fired("editor", usEvent("Equal", { ctrl: true }, "windows"), "windows"), ["editor.zoomIn"]);
  assert.deepEqual(fired("editor", usEvent("Minus", { ctrl: true }, "windows"), "windows"), ["editor.zoomOut"]);
});

test("zoom integrado: ⌘0 y ⇧0 son el 100 %, ⇧1 encuadra todo y ⇧2 la selección", () => {
  assert.deepEqual(fired("editor", usEvent("Digit0", { meta: true }, "mac"), "mac"), ["editor.zoom100"]);
  assert.deepEqual(fired("editor", usEvent("Digit0", { shift: true }, "mac"), "mac"), ["editor.zoom100"]);
  assert.deepEqual(fired("editor", usEvent("Digit1", { shift: true }, "windows"), "windows"), ["editor.fit"]);
  assert.deepEqual(fired("editor", usEvent("Digit2", { shift: true }, "linux"), "linux"), ["editor.zoomSelection"]);
  assert.deepEqual(fired("editor", usEvent("Digit1", { ctrl: true, shift: true }, "windows"), "windows"), []);
});

test("AZERTY (Windows): las letras lógicas siguen la distribución y las físicas la posición", () => {
  // La tecla rotulada «A» está en la posición de la Q.
  assert.deepEqual(fired("editor", ev({ key: "a", code: "KeyQ", keyCode: 65, ctrlKey: true }), "windows"), ["editor.selectAll"]);
  assert.deepEqual(fired("editor", ev({ key: "q", code: "KeyA", keyCode: 81, ctrlKey: true, altKey: true }), "windows"), ["editor.selectSimilar"]);
  // Fila de números: Ctrl+à (posición 0) es el 100 % aunque `key` no sea «0». El manejador actual mira `e.key === "0"`
  // y no lo reconoce: es una de las diferencias de `parity.test.ts`.
  assert.deepEqual(fired("editor", ev({ key: "à", code: "Digit0", keyCode: 48, ctrlKey: true }), "windows"), ["editor.zoom100"]);
  // ⇧1 en AZERTY escribe «1»: ajustar a pantalla va por código. La opacidad también reconoce el «1», pero con dos
  // coincidencias TanStack ejecuta la física.
  assert.deepEqual(fired("editor", ev({ key: "1", code: "Digit1", keyCode: 49, shiftKey: true }), "windows"), ["editor.opacity", "editor.fit"]);
});

test("Dvorak (Mac): ⌘D sigue la letra D; ⌘E (aplanar) sigue la posición E", () => {
  assert.deepEqual(fired("editor", ev({ key: "d", code: "KeyH", keyCode: 68, metaKey: true }), "mac"), ["editor.duplicate"]);
  assert.deepEqual(fired("editor", ev({ key: ".", code: "KeyE", metaKey: true }), "mac"), ["editor.flatten"]);
  assert.deepEqual(fired("editor", ev({ key: "o", code: "KeyS", keyCode: 79 }), "mac"), ["tool.ellipse"]);
});

test("español: ⌘' por letra o por código, ⇧0 escribe «=» y sigue siendo 100 %, \\ y [ por posición", () => {
  // Mac español: ' está en la posición de la tecla Minus.
  assert.deepEqual(fired("editor", ev({ key: "'", code: "Minus", metaKey: true }), "mac"), ["editor.togglePixelSnap"]);
  // La posición Quote en español es la tecla muerta ´; por código sigue siendo el ajuste a píxeles.
  assert.deepEqual(fired("editor", ev({ key: "Dead", code: "Quote", metaKey: true }), "mac"), ["editor.togglePixelSnap"]);
  assert.deepEqual(fired("editor", ev({ key: "=", code: "Digit0", keyCode: 48, shiftKey: true }), "windows"), ["editor.zoom100"]);
  assert.deepEqual(fired("editor", ev({ key: "ç", code: "Backslash", ctrlKey: true }), "windows"), ["editor.togglePanels"]);
  assert.deepEqual(fired("editor", ev({ key: "Dead", code: "BracketLeft", ctrlKey: true }), "windows"), ["editor.backward"]);
});

test("AltGr (Windows, Linux): escribir un carácter nunca dispara un atajo Ctrl+Alt", () => {
  // Polaco: AltGr+A = «ą». Sin la protección dispararía «Seleccionar similares».
  assert.deepEqual(fired("editor", ev({ key: "ą", code: "KeyA", keyCode: 65, ctrlKey: true, altKey: true, altGraph: true }), "windows"), []);
  // Alemán: AltGr+Q = «@».
  assert.deepEqual(fired("editor", ev({ key: "@", code: "KeyQ", keyCode: 81, ctrlKey: true, altKey: true, altGraph: true }), "windows"), []);
  // Español: AltGr+º = «\\». No es ⌘\\ (paneles).
  assert.deepEqual(fired("editor", ev({ key: "\\", code: "Backquote", ctrlKey: true, altKey: true, altGraph: true }), "windows"), []);
  // Linux: AltGr llega como AltGraph sin Ctrl; tampoco dispara.
  assert.deepEqual(fired("editor", ev({ key: "ł", code: "KeyL", keyCode: 76, altGraph: true }), "linux"), []);
  // Ctrl+Alt+K en un teclado US (AltGr no escribe nada): sigue siendo «Crear componente».
  assert.deepEqual(fired("editor", ev({ key: "k", code: "KeyK", keyCode: 75, ctrlKey: true, altKey: true, altGraph: true }), "windows"), ["editor.makeComponent"]);
});

test("teclas muertas: ⌥N (˜) no es la nota; ´ sola no dispara nada; con ⌘ cuenta la posición", () => {
  assert.deepEqual(fired("editor", usEvent("KeyN", { alt: true }, "mac"), "mac"), []);
  assert.deepEqual(fired("editor", ev({ key: "Dead", code: "Quote" }), "mac"), []);
  assert.deepEqual(fired("editor", ev({ key: "Dead", code: "KeyE", metaKey: true }), "mac"), ["editor.flatten"]);
  assert.deepEqual(fired("editor", ev({ key: "n", code: "KeyN", keyCode: 78 }), "mac"), ["tool.note"], "N sin muerta sí es la nota");
});

test("⌥ en Mac: las combinaciones físicas aciertan; «Crear componente» (lógica) también, por keyCode", () => {
  assert.deepEqual(fired("editor", usEvent("KeyC", { meta: true, alt: true }, "mac"), "mac"), ["editor.copyHtml"]);
  assert.deepEqual(fired("editor", usEvent("KeyG", { meta: true, alt: true }, "mac"), "mac"), ["editor.wrapFrame"]);
  // ⌥⌘K escribe «˚»: el manejador actual (`e.key`) no lo reconoce; TanStack sí (ver la tabla de parity.test.ts).
  assert.deepEqual(fired("editor", usEvent("KeyK", { meta: true, alt: true }, "mac", { keyCode: 75 }), "mac"), ["editor.makeComponent"]);
});

test("IME: durante la composición (isComposing o keyCode 229) nada dispara, tampoco Enter del chat", () => {
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", isComposing: true }), "mac"), []);
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", keyCode: 229 }), "windows"), []);
  assert.deepEqual(fired("editor", ev({ key: "Process", code: "KeyV", keyCode: 229 }), "windows"), []);
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter" }), "mac"), ["composer.send"]);
});

test("compositor: ⌘↵ en Mac y Ctrl+↵ fuera interrumpen; el modificador del otro sistema no hace nada", () => {
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", metaKey: true }), "mac"), ["composer.interrupt"]);
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", ctrlKey: true }), "mac"), []);
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", ctrlKey: true }), "windows"), ["composer.interrupt"]);
  assert.deepEqual(fired("composer", ev({ key: "Enter", code: "Enter", metaKey: true }), "windows"), []);
});

test("Interactuar: solo los comandos permitidos; las flechas desplazan, no mueven capas", () => {
  assert.deepEqual(fired("interact", usEvent("ArrowDown", {}, "mac"), "mac"), ["interact.scroll"]);
  assert.deepEqual(fired("interact", usEvent("ArrowDown", { shift: true }, "mac"), "mac"), ["interact.scrollLarge"]);
  assert.deepEqual(fired("interact", usEvent("KeyD", { meta: true }, "mac"), "mac"), [], "duplicar no vale en Interactuar");
  assert.deepEqual(fired("interact", usEvent("KeyL", { shift: true }, "mac"), "mac"), [], "⇧L (Flecha) no vale en Interactuar");
  assert.deepEqual(fired("interact", usEvent("KeyK", { meta: true }, "mac"), "mac"), ["editor.palette"]);
  assert.deepEqual(fired("interact", usEvent("Digit2", { shift: true }, "mac"), "mac"), ["editor.zoomSelection"]);
});

test("ámbitos con la misma tecla no se pisan: Escape es de un solo comando por ámbito", () => {
  const escapes = commands.filter((c) => c.keys.default.some((b) => b.kind === "chord" && b.chord.key === "Escape"));
  const byScope = new Map<string, string[]>();
  for (const c of escapes) for (const s of scopesOf(c)) byScope.set(s, [...(byScope.get(s) ?? []), c.id]);
  for (const [scope, ids] of byScope) assert.equal(ids.length, 1, `${scope}: ${ids.join(", ")}`);
  assert.ok(byScope.size >= 12, "editor, inicio, modos, presentación, prototipo, captura, compositor, código, avisos…");
});

test("definiciones de useHotkeys: una por combinación exacta, el mismo callback y la plataforma fijada", () => {
  const cb = () => {};
  const defs = commandDefinitions({ "editor.redo": cb }, "windows");
  assert.equal(defs.length, 4, "Ctrl+Mayús+Z, Win+Mayús+Z, Ctrl+Y, Win+Y");
  assert.ok(defs.every((d) => d.callback === defs[0]!.callback && d.options?.platform === "windows" && d.options?.scope === "editor"));
  assert.ok(defs.every((d) => !Array.isArray(d.hotkey)), "alternativas, nunca una secuencia");
});

test("envoltorio: la acción decide preventDefault; una guarda o un campo dejan la tecla sin tocar", () => {
  const event = (target: unknown = null) => {
    let prevented = 0;
    return { e: { target, preventDefault: () => void prevented++ } as unknown as KeyboardEvent, prevented: () => prevented };
  };
  const calls: string[] = [];
  const used = event();
  commandCallback("editor.undo", () => void calls.push("undo"))(used.e, {} as never);
  assert.deepEqual([calls, used.prevented()], [["undo"], 1]);
  const unused = event();
  commandCallback("editor.escape", () => false)(unused.e, {} as never);
  assert.equal(unused.prevented(), 0, "Escape no anula la tecla, como antes");
  const guarded = event();
  commandCallback("editor.delete", () => void calls.push("delete"), () => true)(guarded.e, {} as never);
  assert.deepEqual([calls.length, guarded.prevented()], [1, 0], "la guarda del dueño gana");
  // `isTypingTarget` necesita DOM; sin él (Node) ningún objetivo es un campo. La protección real la prueba
  // `scripts/check-editor-hotkeys.ts` en Chrome con cada tipo de campo.
});

test("commandKeyHandler (onKeyDown de Inicio): mismos acordes, repetición «once» y preventDefault según la acción", () => {
  const calls: string[] = [];
  const handle = commandKeyHandler({ "home.newDocument": () => void calls.push("nuevo"), "home.importSystems": () => false }, "mac");
  const ev = (spec: KeySpec) => { const e = keyEvent(spec) as KeyboardEvent & { prevented?: number }; e.prevented = 0; (e as { preventDefault: () => void }).preventDefault = () => void e.prevented!++; return e; };
  const n = ev({ key: "n", code: "KeyN", metaKey: true });
  assert.equal(handle(n), true);
  assert.deepEqual([calls, n.prevented], [["nuevo"], 1]);
  const held = ev({ key: "n", code: "KeyN", metaKey: true, repeat: true });
  assert.equal(handle(held), true, "reconocida");
  // Corregido tras la revisión: antes esta prueba esperaba `prevented = 0`, y eso dejaba ⌘N mantenido al navegador
  // (ventana nueva). La repetición de un comando que es nuestro se anula sin ejecutarse.
  assert.deepEqual([calls.length, held.prevented], [1, 1], "la repetición no repite un comando «once», pero se anula");
  const shifted = ev({ key: "N", code: "KeyN", metaKey: true, shiftKey: true });
  assert.equal(handle(shifted), false, "⇧⌘N (modificador de más) ya no es Nuevo documento");
  const i = ev({ key: "i", code: "KeyI", metaKey: true });
  assert.equal(handle(i), true);
  assert.equal(i.prevented, 0, "fuera de Sistemas la acción no usa la tecla");
});

const fakeEvent = (over: Record<string, unknown> = {}) => {
  const e = { repeat: false, target: null, prevented: 0, composedPath: () => [], ...over } as unknown as KeyboardEvent & { prevented: number };
  (e as { preventDefault: () => void }).preventDefault = () => void e.prevented++;
  return e;
};

test("repetición «once»: la primera repetición tras activarse el ámbito no ejecuta y se anula; las «allow» repiten", () => {
  for (const id of ["editor.delete", "editor.duplicate", "editor.group", "editor.toggleVisibility", "home.newDocument"] as CommandId[]) {
    let runs = 0;
    const cb = commandCallback(id, () => void runs++);
    const first = fakeEvent({ repeat: true }); // tecla mantenida desde Interactuar, Inicio, un modal u otro documento
    cb(first, {} as never);
    assert.deepEqual([runs, first.prevented], [0, 1], `${id}: repetición sin pulsación propia`);
    const fresh = fakeEvent();
    cb(fresh, {} as never);
    assert.deepEqual([runs, fresh.prevented], [1, 1], `${id}: una pulsación nueva sí ejecuta`);
  }
  let nudges = 0;
  const nudge = commandCallback("editor.nudge", () => void nudges++);
  for (let i = 0; i < 3; i++) nudge(fakeEvent({ repeat: i > 0 }), {} as never);
  assert.equal(nudges, 3, "las flechas repiten");
});

test("repetición de una tecla que no es nuestra (escribiendo, guarda) no se toca", () => {
  const input = { nodeType: 1, tagName: "INPUT", isContentEditable: false, closest: () => null };
  const typing = fakeEvent({ repeat: true, target: input, composedPath: () => [input] });
  commandCallback("editor.duplicate", () => assert.fail("no debe ejecutarse"))(typing, {} as never);
  assert.equal(typing.prevented, 0);
  const guarded = fakeEvent({ repeat: true });
  commandCallback("editor.duplicate", () => assert.fail("no debe ejecutarse"), () => true)(guarded, {} as never);
  assert.equal(guarded.prevented, 0);
});

test("shadow DOM: la protección al escribir mira el campo real (composedPath), no el anfitrión", () => {
  const host = { nodeType: 1, tagName: "JAV-WIDGET", isContentEditable: false, closest: () => null };
  const field = { nodeType: 1, tagName: "INPUT", isContentEditable: false, closest: () => null };
  let runs = 0;
  const e = fakeEvent({ target: host, composedPath: () => [field, host] });
  commandCallback("tool.rect", () => void runs++)(e, {} as never);
  assert.deepEqual([runs, e.prevented], [0, 0]);
});
