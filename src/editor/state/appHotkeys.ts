import { useHotkeys, type UseHotkeyDefinition, type UseHotkeyTarget } from "@tanstack/react-hotkeys";
import type { HotkeyCallback, HotkeyChordOptions, LogicalKey, PhysicalKeyCode, RawHotkeyChord } from "@tanstack/react-hotkeys";
import { KEYBOARD_COMMANDS, keyboardCommand, type CommandId } from "../../core/keyboard/commands.ts";
import { commandChords, type ConcreteChord } from "../../core/keyboard/resolve.ts";
import type { CommandSpec, KeyPlatform, KeyScope, LogicalKeyName, PhysicalCodeName } from "../../core/keyboard/types.ts";

/**
 * Adaptador del registro (`core/keyboard`) a TanStack Hotkeys 1.1.0. Fase 1: nadie lo monta todavía; los manejadores
 * de siempre (`useShortcuts`, modos del lienzo…) siguen siendo los únicos que escuchan. Al migrar una familia se
 * borra su manejador antiguo en el mismo cambio: nunca dos oyentes para un comando.
 *
 * Todo valor por defecto de TanStack que difiere de Jav se fija aquí de forma explícita:
 * - `ignoreInputs`: `true` (TanStack usa `'auto'`, que deja pasar Ctrl/Meta, Escape y F1–F24 en los campos). Solo
 *   `typing: "allow"` (guardar en el IDE) y los comandos de un campo concreto (`targetOnly`) lo apagan.
 * - `ignoreDefaultPrevented`: `true`. Un componente que ya usó la tecla no la comparte (como hoy en `useShortcuts`).
 * - Fase (`capture`): la de hoy por ámbito. Los modos del lienzo, la presentación, el prototipo y los avisos escuchan
 *   en captura y paran la propagación; el editor escucha en burbuja y no la para.
 * - `requireReset`: `true` para `repeat: "once"` (la tecla mantenida no repite).
 * - `scope`: el ámbito del registro; el destino lo pone quien registra (documento, ventana del público o el campo).
 * - `conflictBehavior: "error"`: un choque dentro del mismo destino es un error, no un aviso en consola.
 * - `platform`: siempre explícita (nunca la detección de TanStack), para que las pruebas sean deterministas.
 *
 * Las guardas propias de Jav más estrictas que TanStack (`[data-text-region]`, `[data-jav-code-runtime]`, capas en
 * primer plano, controles enfocados, diálogos modales) siguen en el dueño del comando como `enabled`.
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
    ignoreInputs: cmd.typing === "block",
    ignoreDefaultPrevented: true,
    capture,
    stopPropagation: capture,
    preventDefault: true,
    eventType: "keydown",
    requireReset: cmd.repeat === "once",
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

/** Definiciones de `useHotkeys` para comandos y sus acciones: un callback por comando, una entrada por combinación. */
export function commandDefinitions(
  handlers: Partial<Record<CommandId, HotkeyCallback>>,
  platform: KeyPlatform,
  target?: UseHotkeyTarget,
): UseHotkeyDefinition[] {
  return (Object.keys(handlers) as CommandId[]).flatMap((id) => {
    const callback = handlers[id]!;
    const d = hotkeyDeclaration(id, platform);
    return d.chords.map((hotkey) => ({ hotkey, callback, options: { ...d.options, ...(target ? { target } : {}), meta: { name: keyboardCommand(id).label } } }));
  });
}

/**
 * Registra comandos del registro con sus acciones. El dueño conserva la elegibilidad real dentro del callback (o con
 * `enabled`); este gancho solo traduce las teclas. Todavía sin uso en la app (fase 1).
 */
export function useCommandHotkeys(handlers: Partial<Record<CommandId, HotkeyCallback>>, platform: KeyPlatform, target?: UseHotkeyTarget): void {
  useHotkeys(commandDefinitions(handlers, platform, target));
}
