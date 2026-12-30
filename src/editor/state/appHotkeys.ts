import { matchesKeyboardEvent, useHotkeys, type UseHotkeyDefinition, type UseHotkeyTarget } from "@tanstack/react-hotkeys";
import type { HotkeyCallback, HotkeyChordOptions, LogicalKey, PhysicalKeyCode, RawHotkeyChord } from "@tanstack/react-hotkeys";
import { KEYBOARD_COMMANDS, keyboardCommand, type CommandId } from "../../core/keyboard/commands.ts";
import { commandChords, type ConcreteChord } from "../../core/keyboard/resolve.ts";
import type { CommandSpec, KeyPlatform, KeyScope, LogicalKeyName, PhysicalCodeName } from "../../core/keyboard/types.ts";
import { isTypingTarget } from "../lib/keyboardScope.ts";

/**
 * Adaptador del registro (`core/keyboard`) a TanStack Hotkeys 1.1.0. Desde la fase 2 escuchan por aquí los ámbitos
 * `editor`, `interact`, `ide` y `home` (`app/EditorHotkeys.tsx`, `features/home/Home.tsx`); los modos del lienzo, la
 * presentación, el prototipo, Capturar web, el compositor, las filas y los avisos siguen con sus oyentes hasta su
 * fase. Al migrar una familia se borra su manejador antiguo en el mismo cambio: nunca dos oyentes para un comando.
 *
 * Todo valor por defecto de TanStack que difiere de Jav se fija aquí de forma explícita:
 * - `ignoreInputs`: `false`, y la protección al escribir la aplica `isTypingTarget` (campos, contenteditable, solo
 *   lectura incluidos, `[data-text-region]` y `[data-jav-code-runtime]`) en el envoltorio de cada comando con
 *   `typing: "block"`. El filtro de TanStack no sirve tal cual: deja pasar campos de solo lectura y la región del
 *   chat, y en cambio se queda las letras de un `role=tree` (las herramientas valen hoy con una fila de Capas enfocada).
 * - `preventDefault`: `false`. Lo decide el envoltorio: el comando lo anula salvo que su acción devuelva `false`
 *   (Escape, Enter sobre un texto, flechas sin selección… como hasta ahora), y una tecla protegida nunca se anula.
 * - `ignoreDefaultPrevented`: `true`. Un componente que ya usó la tecla no la comparte.
 * - Fase (`capture`): la de hoy por ámbito. Los modos del lienzo, la presentación, el prototipo y los avisos escuchan
 *   en captura y paran la propagación; el editor escucha en burbuja y no la para.
 * - `requireReset`: `false`. `repeat: "once"` lo resuelve `commandCallback` mirando `event.repeat`: el
 *   `requireReset` de TanStack solo bloquea después de que ESE registro haya disparado (una tecla mantenida al
 *   activarse un ámbito, al volver de Inicio o de un modal disparaba en su primera repetición) y, al saltarse la
 *   repetición, dejaba de anularla (⌘D mantenido acababa en el atajo del navegador).
 * - `scope`: el ámbito del registro; el destino lo pone quien registra (documento, ventana del público o un elemento).
 * - `conflictBehavior: "error"`: un choque dentro del mismo destino es un error, no un aviso en consola.
 * - `platform`: siempre explícita (nunca la detección de TanStack), para que las pruebas sean deterministas.
 *
 * Las guardas del dueño que miran el evento (controles enfocados, capas en primer plano, diálogos) van en `guard`;
 * las que solo miran el estado (Interactuar), en `enabled`, para que el comando apagado no compita por la tecla.
 */

// Comprobación en compilación: cada tecla del registro existe en los tipos publicados de TanStack.
type Assert<T extends true> = T;
export type RegistryLogicalKeysExist = Assert<LogicalKeyName extends LogicalKey ? true : false>;
export type RegistryPhysicalCodesExist = Assert<PhysicalCodeName extends PhysicalKeyCode ? true : false>;

/** Ámbitos que hoy escuchan en captura y paran la propagación (se adelantan a los atajos del editor). */
const CAPTURE_SCOPES: ReadonlySet<KeyScope> = new Set(["pathEdit", "pen", "crop", "gesture", "presentation", "prototype", "toast"]);

/** Dónde escucha un comando: el documento, otra ventana (la del público) o un elemento concreto (un campo). */
export type HotkeyTargetKind = "document" | "element";

export interface CommandHotkeyDeclaration {
  readonly id: CommandId;
  readonly targetKind: HotkeyTargetKind;
  /** Una entrada por combinación exacta: las alternativas (y la compatibilidad ⌘/Ctrl) no son una secuencia. */
  readonly chords: readonly RawHotkeyChord[];
  readonly options: Readonly<HotkeyChordOptions> & { readonly platform: KeyPlatform; readonly scope: KeyScope };
}

/** Combinación exacta → acorde objeto de TanStack (sin cadenas que volver a analizar). */
export function rawChord(c: ConcreteChord): RawHotkeyChord {
  const mods = { ctrl: c.ctrl, meta: c.meta, alt: c.alt, shift: c.shift };
  return c.code !== undefined ? { code: c.code, ...mods } : { key: c.key!, ...mods };
}

/** Opciones de TanStack de un comando, sin ningún valor por defecto implícito. */
export function hotkeyOptions(cmd: CommandSpec, platform: KeyPlatform): CommandHotkeyDeclaration["options"] {
  const capture = CAPTURE_SCOPES.has(cmd.scope);
  return {
    platform,
    scope: cmd.scope,
    ignoreInputs: false,
    ignoreDefaultPrevented: true,
    capture,
    stopPropagation: capture,
    preventDefault: false,
    eventType: "keydown",
    requireReset: false,
    conflictBehavior: "error",
  };
}

/** Declaración de TanStack de un comando en una plataforma. */
export function hotkeyDeclaration(id: CommandId, platform: KeyPlatform): CommandHotkeyDeclaration {
  const cmd = keyboardCommand(id);
  return {
    id,
    targetKind: cmd.typing === "targetOnly" ? "element" : "document",
    chords: commandChords(cmd, platform).map(rawChord),
    options: hotkeyOptions(cmd, platform),
  };
}

/** Todas las declaraciones de un ámbito (las de `alsoIn` incluidas). */
export function scopeDeclarations(scope: KeyScope, platform: KeyPlatform): CommandHotkeyDeclaration[] {
  return KEYBOARD_COMMANDS.filter((c: CommandSpec) => c.scope === scope || c.alsoIn?.includes(scope)).map((c) => hotkeyDeclaration(c.id, platform));
}

/** ¿Este evento es una de las combinaciones del comando? (Para widgets que reaccionan a la misma tecla, como la paleta abierta.) */
export function matchesCommand(id: CommandId, event: KeyboardEvent, platform: KeyPlatform): boolean {
  return hotkeyDeclaration(id, platform).chords.some((c) => matchesKeyboardEvent(event, c, platform));
}

/** Acción de un comando. `false` = no la ha usado: la tecla sigue su camino sin `preventDefault`. */
export type CommandAction = (event: KeyboardEvent) => boolean | void;

export interface CommandHotkeyOptions {
  /** Elemento donde escuchar (por defecto, el documento). */
  readonly target?: UseHotkeyTarget;
  /** Estado del que depende que el comando compita por la tecla (sin evento). Se lee en cada pulsación. */
  readonly enabled?: (id: CommandId) => boolean;
  /** Guarda que mira el evento: `true` = la tecla no es del comando (sin `preventDefault`). */
  readonly guard?: (event: KeyboardEvent, id: CommandId) => boolean;
}

/** Destino real de la tecla: dentro de un shadow DOM, `event.target` es el anfitrión y no el campo. */
const realTarget = (event: KeyboardEvent): EventTarget | null => event.composedPath?.()[0] ?? event.target;

/**
 * Envoltorio común. Si la tecla no es del comando (se está escribiendo, la guarda del dueño la rechaza), no se toca.
 * Si es suya, ejecutar y consumir van por separado: la repetición de un comando `once` se anula SIN ejecutarse,
 * también la primera que llega (tecla mantenida al activarse el ámbito, tras un modal o un cambio de documento).
 */
export function commandCallback(id: CommandId, action: CommandAction, guard?: CommandHotkeyOptions["guard"]): HotkeyCallback {
  const cmd = keyboardCommand(id);
  const blockTyping = cmd.typing === "block";
  const once = cmd.repeat === "once";
  return (event) => {
    if (blockTyping && isTypingTarget(realTarget(event))) return;
    if (guard?.(event, id)) return;
    if (once && event.repeat) { event.preventDefault(); return; }
    if (action(event) !== false) event.preventDefault();
  };
}

/** Definiciones de `useHotkeys` para comandos y sus acciones: un callback por comando, una entrada por combinación. */
export function commandDefinitions(
  actions: Partial<Record<CommandId, CommandAction>>,
  platform: KeyPlatform,
  options: CommandHotkeyOptions = {},
): UseHotkeyDefinition[] {
  const { target, enabled, guard } = options;
  return (Object.keys(actions) as CommandId[]).flatMap((id) => {
    const callback = commandCallback(id, actions[id]!, guard);
    const d = hotkeyDeclaration(id, platform);
    const extra = { ...(target ? { target } : {}), ...(enabled ? { enabled: () => enabled(id) } : {}), meta: { name: keyboardCommand(id).label } };
    return d.chords.map((hotkey) => ({ hotkey, callback, options: { ...d.options, ...extra } }));
  });
}

/**
 * Despachador para un `onKeyDown` de React: mismos acordes, emparejador de TanStack, envoltorio y política de
 * repetición que `useCommandHotkeys`, pero dentro del árbol de React. Lo usa Inicio: vive detrás del
 * `stopPropagation` con el que `App` aísla al editor retenido y sus hijos tienen `onKeyDown` propios que deben ir
 * antes, así que un oyente de TanStack (que React registra en el documento, tras los manejadores delegados) nunca
 * recibiría la tecla. Devuelve si algún comando la reconoció (aunque su acción no la usara).
 */
export function commandKeyHandler(
  actions: Partial<Record<CommandId, CommandAction>>,
  platform: KeyPlatform,
  options: Pick<CommandHotkeyOptions, "guard"> = {},
): (event: KeyboardEvent) => boolean {
  return (event) => {
    for (const id of Object.keys(actions) as CommandId[]) {
      if (!matchesCommand(id, event, platform)) continue;
      commandCallback(id, actions[id]!, options.guard)(event, {} as Parameters<HotkeyCallback>[1]);
      return true;
    }
    return false;
  };
}

/**
 * Registra comandos del registro con sus acciones. El dueño conserva la elegibilidad real (en la acción, `enabled` o
 * `guard`); este gancho solo traduce las teclas.
 */
export function useCommandHotkeys(actions: Partial<Record<CommandId, CommandAction>>, platform: KeyPlatform, options?: CommandHotkeyOptions): void {
  useHotkeys(commandDefinitions(actions, platform, options));
}
