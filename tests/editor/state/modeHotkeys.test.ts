import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommandId } from "../../../src/core/keyboard/commands.ts";
import { geometrySignature, isNudgeStale } from "../../../src/editor/features/canvas/pathEditModel.ts";
import { modeKeyBlocked } from "../../../src/editor/lib/editorKeyGates.ts";
import {
  MODE_PRECEDENCE,
  createKeyHold,
  dispatchModeKey,
  isCommandKey,
  type ModeLayer,
  type ModeScope,
  type PressOwners,
} from "../../../src/editor/state/modeHotkeys.ts";
import { keyEvent, usEvent, type Mods } from "../../helpers/keyEvents.ts";

/*
 * Teclas de los modos del lienzo (fase 3). La precedencia del Escape, las repeticiones al entrar y salir de un modo
 * con una tecla mantenida y el cierre de las teclas mantenidas, sin DOM.
 */

interface Probe { event: KeyboardEvent; prevented: () => boolean; stopped: () => boolean; immediate: () => boolean }
function probe(code: string, mods: Mods = {}, extra: { repeat?: boolean; target?: unknown; key?: string } = {}): Probe {
  let prevented = false, stopped = false, immediate = false;
  const base = extra.key ? keyEvent({ key: extra.key, code, repeat: !!extra.repeat }) : usEvent(code, mods, "mac", { repeat: !!extra.repeat });
  const event = Object.assign(base, {
    target: extra.target ?? null,
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; },
    stopImmediatePropagation: () => { stopped = true; immediate = true; },
  });
  return { event, prevented: () => prevented, stopped: () => stopped, immediate: () => immediate };
}

/** Capa de prueba: registra qué comandos ejecuta; `result` decide si los usa. */
function layer(scope: ModeScope, ids: CommandId[], log: string[], opts: Partial<Pick<ModeLayer, "enabled" | "guard" | "immediate">> & { result?: boolean | void } = {}): ModeLayer {
  const actions = Object.fromEntries(ids.map((id) => [id, () => { log.push(`${scope}:${id}`); return opts.result; }]));
  return { scope, actions: () => actions, enabled: opts.enabled, guard: opts.guard, immediate: opts.immediate };
}

test("precedencia fija: aviso → arrastre → recorte → trazado → pluma, sin depender del orden de montaje", () => {
  assert.deepEqual([...MODE_PRECEDENCE], ["toast", "gesture", "crop", "pathEdit", "pen"]);
  const log: string[] = [];
  // Montados al revés de la precedencia: la pluma la primera, el aviso el último… y al contrario.
  for (const order of [["pen", "gesture", "toast"], ["toast", "gesture", "pen"]] as const) {
    log.length = 0;
    const map = { pen: layer("pen", ["pen.escape"], log), gesture: layer("gesture", ["gesture.cancel"], log), toast: layer("toast", ["toast.dismiss"], log, { immediate: true }) };
    const p = probe("Escape");
    const hit = dispatchModeKey(order.map((s) => map[s]), p.event, "mac", new Map());
    assert.deepEqual(hit, { scope: "toast", id: "toast.dismiss" });
    assert.deepEqual(log, ["toast:toast.dismiss"]);
    assert.ok(p.prevented() && p.immediate(), "el aviso consume también ante los demás oyentes de la ventana");
  }
});

test("una acción que devuelve false deja la tecla al siguiente ámbito; si nadie la usa, sigue intacta hacia el editor", () => {
  const log: string[] = [];
  const layers = [layer("gesture", ["gesture.cancel"], log, { result: false }), layer("pen", ["pen.escape"], log)];
  const p = probe("Escape");
  assert.deepEqual(dispatchModeKey(layers, p.event, "mac", new Map()), { scope: "pen", id: "pen.escape" });
  assert.deepEqual(log, ["gesture:gesture.cancel", "pen:pen.escape"]);
  assert.ok(p.prevented() && p.stopped() && !p.immediate());

  const none = probe("Escape");
  assert.equal(dispatchModeKey([layer("gesture", ["gesture.cancel"], [], { result: false })], none.event, "mac", new Map()), null);
  assert.ok(!none.prevented() && !none.stopped());
});

test("`enabled` apaga un comando sin efectos: ⌘Z sin punto pendiente y ⌫ sin borrador siguen hacia el editor", () => {
  const log: string[] = [];
  const pen = layer("pen", ["pen.undoPoint"], log, { enabled: () => false });
  for (const [code, mods] of [["KeyZ", { meta: true }], ["Backspace", {}], ["Delete", {}]] as const) {
    const p = probe(code, mods);
    assert.equal(dispatchModeKey([pen], p.event, "mac", new Map()), null);
    assert.ok(!p.prevented());
  }
  assert.deepEqual(log, []);
  const on = probe("KeyZ", { meta: true });
  assert.deepEqual(dispatchModeKey([layer("pen", ["pen.undoPoint"], log)], on.event, "mac", new Map()), { scope: "pen", id: "pen.undoPoint" });
  assert.ok(on.prevented() && on.stopped(), "el borrador gana al Deshacer del documento");
});

test("modificadores exactos del registro: ⇧↵ ya no termina el trazado ni sale de Editar trazado; ⌥⌘Z no quita el punto pendiente", () => {
  const log: string[] = [];
  const layers = [layer("pathEdit", ["pathEdit.exit", "pathEdit.undoPending"], log), layer("pen", ["pen.finish"], log)];
  for (const [code, mods] of [["Enter", { shift: true }], ["KeyZ", { meta: true, alt: true }], ["Enter", { alt: true }]] as const) {
    assert.equal(dispatchModeKey(layers, probe(code, mods).event, "mac", new Map()), null, `${code} ${JSON.stringify(mods)}`);
  }
  assert.deepEqual(log, []);
});

test("escribiendo en un campo, las teclas son del campo; la guarda del modo deja Enter y flechas a los controles y menús", () => {
  const log: string[] = [];
  const input = { nodeType: 1, tagName: "INPUT", isContentEditable: false, closest: () => null };
  assert.equal(dispatchModeKey([layer("pathEdit", ["pathEdit.deletePoints"], log)], probe("Backspace", {}, { target: input }).event, "mac", new Map()), null);
  const button = { nodeType: 1, tagName: "BUTTON", closest: (sel: string) => (sel.includes("button") ? {} : null) };
  const menu = { nodeType: 1, tagName: "DIV", closest: (sel: string) => (sel.includes("[role=menu]") ? {} : null) };
  const guarded = layer("crop", ["crop.apply", "crop.cancel", "crop.nudge"], log, { guard: modeKeyBlocked });
  assert.equal(dispatchModeKey([guarded], probe("Enter", {}, { target: button }).event, "mac", new Map()), null, "↵ sobre un botón es del botón");
  assert.equal(dispatchModeKey([guarded], probe("ArrowLeft", {}, { target: button }).event, "mac", new Map()), null, "← sobre un botón es del botón");
  assert.deepEqual(dispatchModeKey([guarded], probe("Escape", {}, { target: button }).event, "mac", new Map()), { scope: "crop", id: "crop.cancel" }, "Esc sobre un botón de la barra sigue cancelando");
  assert.equal(dispatchModeKey([guarded], probe("Escape", {}, { target: menu }).event, "mac", new Map()), null, "dentro de un menú, Esc es del menú");
  assert.equal(modeKeyBlocked({ key: "Backspace", target: button } as unknown as KeyboardEvent), false, "⌫ sobre un botón de la barra sigue borrando puntos");
  assert.deepEqual(log, ["crop:crop.cancel"]);
});

test("repeticiones: solo repite lo de repetición libre cuya pulsación usó el mismo ámbito", () => {
  const log: string[] = [];
  const owners: PressOwners = new Map();
  const path = layer("pathEdit", ["pathEdit.nudge", "pathEdit.exit", "pathEdit.escape"], log);
  // Pulsación propia y repeticiones: la flecha mantenida acumula.
  dispatchModeKey([path], probe("ArrowRight").event, "mac", owners);
  for (let i = 0; i < 3; i++) dispatchModeKey([path], probe("ArrowRight", {}, { repeat: true }).event, "mac", owners);
  assert.equal(log.filter((l) => l.endsWith("nudge")).length, 4);
  // Escape es de una vez en los modos: mantenerlo no baja la escalera.
  log.length = 0;
  dispatchModeKey([path], probe("Escape").event, "mac", owners);
  const rep = probe("Escape", {}, { repeat: true });
  assert.deepEqual(dispatchModeKey([path], rep.event, "mac", owners), { scope: "pathEdit", id: null });
  assert.ok(rep.prevented() && rep.stopped(), "la repetición es del modo: se consume sin ejecutar nada");
  assert.deepEqual(log, ["pathEdit:pathEdit.escape"]);
});

test("tecla mantenida al ENTRAR en un modo: su repetición se consume sin ejecutar (↵ que entró en el trazado no sale de él)", () => {
  const log: string[] = [];
  const owners: PressOwners = new Map();
  // La pulsación de ↵ la usó el editor (entrar en Editar trazado): el modo no la vio empezar.
  const layers = [layer("pathEdit", ["pathEdit.exit", "pathEdit.nudge"], log), layer("crop", ["crop.nudge", "crop.apply"], log)];
  for (const code of ["Enter", "ArrowRight"]) {
    const p = probe(code, {}, { repeat: true });
    assert.notEqual(dispatchModeKey(layers, p.event, "mac", owners), null);
    assert.ok(p.prevented() && p.stopped(), `${code}: consumida`);
  }
  assert.deepEqual(log, [], "ni sale, ni empuja puntos, ni mueve la imagen");
});

test("tecla mantenida al SALIR de un modo: la repetición de su pulsación no baja al editor; soltar la libera", () => {
  const log: string[] = [];
  const owners: PressOwners = new Map();
  dispatchModeKey([layer("pen", ["pen.escape"], log)], probe("Escape").event, "mac", owners);
  // La pluma ya no está (volvió a Seleccionar): sin capas que la reconozcan.
  const rep = probe("Escape", {}, { repeat: true });
  assert.deepEqual(dispatchModeKey([], rep.event, "mac", owners), { scope: "pen", id: null });
  assert.ok(rep.prevented() && rep.stopped(), "no sube al contenedor ni cambia nada en el editor");
  // Un control que reclamó la tecla (menú contextual, campo de nombre) funciona igual.
  owners.set("Escape", { by: "widget", doc: null });
  assert.deepEqual(dispatchModeKey([], probe("Escape", {}, { repeat: true }).event, "mac", owners), { scope: "widget", id: null });
  owners.delete("Escape");
  assert.equal(dispatchModeKey([], probe("Escape", {}, { repeat: true }).event, "mac", owners), null, "sin dueño ni modo: sigue su camino");
});

test("Espacio mantenido: lo acepta el keydown elegible y lo suelta su keyup (con cualquier modificador), ⌘, el foco, la pestaña o el documento", () => {
  const changes: string[] = [];
  let eligible = true;
  const hold = createKeyHold({
    isKey: (e) => isCommandKey("canvas.panHold", e, "mac"),
    accept: (e) => isCommandKey("canvas.panHold", e, "mac") && eligible,
    onChange: (held, cause) => changes.push(held ? "down" : `up:${cause}`),
    preventDefault: true,
  });
  const down = probe("Space");
  hold.keydown(down.event);
  assert.ok(hold.held && down.prevented());
  const rep = probe("Space", {}, { repeat: true });
  hold.keydown(rep.event);
  assert.ok(rep.prevented(), "las repeticiones no desplazan la página");
  eligible = false; // p. ej. se abrió un menú o el foco pasó a un campo: soltar sigue soltando.
  hold.keyup(probe("Space", { shift: true }).event);
  assert.ok(!hold.held);
  eligible = true;
  for (const cause of ["blur", "hidden", "document", "unmount"] as const) {
    hold.keydown(probe("Space").event);
    hold.release(cause);
    assert.ok(!hold.held, cause);
  }
  hold.keydown(probe("Space").event);
  hold.keyup(probe("MetaLeft", {}, { key: "Meta" }).event);
  assert.ok(!hold.held, "macOS no envía el keyup de Espacio soltado con ⌘ pulsado");
  assert.deepEqual(changes, ["down", "up:keyup", "down", "up:blur", "down", "up:hidden", "down", "up:document", "down", "up:unmount", "down", "up:keyup"]);

  // No elegible al pulsar: no se mantiene, y una repetición no lo activa a medias.
  eligible = false;
  hold.keydown(probe("Space").event);
  eligible = true;
  hold.keydown(probe("Space", {}, { repeat: true }).event);
  assert.ok(!hold.held);
});

test("⌥ mantenida no se suelta con ⌘ (es un modificador que convive con otros)", () => {
  const hold = createKeyHold({ isKey: (e) => e.key === "Alt", accept: (e) => e.key === "Alt", onChange: () => {}, releaseOnSystemKey: false });
  hold.keydown(probe("AltLeft", {}, { key: "Alt" }).event);
  hold.keyup(probe("MetaLeft", {}, { key: "Meta" }).event);
  assert.ok(hold.held);
  hold.keyup(probe("AltLeft", {}, { key: "Alt" }).event);
  assert.ok(!hold.held);
});

test("keyup perdido (⌘ pulsado en macOS): una pulsación NUEVA de la misma tecla no hereda el dueño viejo", () => {
  const log: string[] = [];
  const owners: PressOwners = new Map();
  const path = layer("pathEdit", ["pathEdit.nudge"], log);
  dispatchModeKey([path], probe("ArrowRight").event, "mac", owners, "d1");
  // Sin keyup de → ; se sale del modo (Escape ×2) y se pulsa → otra vez en el editor: la pulsación nueva no es del modo…
  assert.equal(dispatchModeKey([], probe("ArrowRight").event, "mac", owners, "d1"), null);
  // …y sus repeticiones siguen hacia el editor (antes las tragaba el dueño perdido: 1 lote en vez de 4).
  for (let i = 0; i < 3; i++) {
    const rep = probe("ArrowRight", {}, { repeat: true });
    assert.equal(dispatchModeKey([], rep.event, "mac", owners, "d1"), null);
    assert.ok(!rep.prevented() && !rep.stopped());
  }
});

test("la repetición solo ejecuta en la MISMA sesión del modo y en el mismo documento", () => {
  const log: string[] = [];
  const owners: PressOwners = new Map();
  const first = layer("pathEdit", ["pathEdit.nudge"], log);
  dispatchModeKey([first], probe("ArrowRight").event, "mac", owners, "d1");
  log.length = 0;
  // Otra sesión de Editar trazado (otra capa u otro documento): mismo ámbito, distinto registro.
  const second = layer("pathEdit", ["pathEdit.nudge"], log);
  const rep = probe("ArrowRight", {}, { repeat: true });
  assert.deepEqual(dispatchModeKey([second], rep.event, "mac", owners, "d2"), { scope: "pathEdit", id: null });
  assert.ok(rep.prevented(), "se consume (es del modo) sin empujar nada");
  // Misma sesión pero el documento cambió por debajo: tampoco.
  assert.deepEqual(dispatchModeKey([first], probe("ArrowRight", {}, { repeat: true }).event, "mac", owners, "d2"), { scope: "pathEdit", id: null });
  assert.deepEqual(log, []);
});

test("empujón de puntos obsoleto: solo vale sobre la geometría de partida o la nuestra pendiente de eco", () => {
  const keys = ["paths", "viewBox"];
  const start = geometrySignature({ paths: [[0, 0]], viewBox: [0, 0, 1, 1] }, keys);
  const own = geometrySignature({ paths: [[1, 0]], viewBox: [0, 0, 1, 1] }, keys);
  const remote = geometrySignature({ paths: [[0, 42]], viewBox: [0, 0, 1, 1] }, keys);
  assert.equal(isNudgeStale(start, start, own), false);
  assert.equal(isNudgeStale(own, start, own), false, "el eco de nuestro lote anterior no lo invalida");
  assert.equal(isNudgeStale(remote, start, own), true, "otro participante cambió el trazado: no se pisa");
  assert.equal(isNudgeStale(null, start, own), true, "la capa ya no existe");
});
