/**
 * Eventos de teclado sintéticos para probar el emparejado de TanStack Hotkeys sin DOM. Llevan lo que lee el
 * emparejador publicado: `key`, `code`, `keyCode`, modificadores, `isComposing`, `repeat` y `getModifierState`
 * (AltGr). No certifican una distribución nativa: reproducen lo que el navegador envía en ella.
 */
export interface KeySpec {
  key: string;
  code: string;
  keyCode?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  altGraph?: boolean;
}

/** `keyCode` de Windows de una posición (letras y dígitos): lo usan las reservas de TanStack. */
export function legacyKeyCode(code: string): number {
  const m = /^Key([A-Z])$/.exec(code) ?? /^Digit([0-9])$/.exec(code);
  return m ? m[1]!.charCodeAt(0) : 0;
}

export function keyEvent(spec: KeySpec): KeyboardEvent {
  const { altGraph, ...rest } = spec;
  return {
    type: "keydown",
    keyCode: legacyKeyCode(spec.code),
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    repeat: false,
    location: 0,
    ...rest,
    getModifierState: (k: string) => k === "AltGraph" && !!altGraph,
  } as unknown as KeyboardEvent;
}

/** Teclado US: tecla escrita por posición, sin y con Mayús. */
const US: Record<string, [string, string]> = {
  Digit0: ["0", ")"], Digit1: ["1", "!"], Digit2: ["2", "@"], Digit3: ["3", "#"], Digit4: ["4", "$"], Digit5: ["5", "%"],
  Digit6: ["6", "^"], Digit7: ["7", "&"], Digit8: ["8", "*"], Digit9: ["9", "("],
  Minus: ["-", "_"], Equal: ["=", "+"], BracketLeft: ["[", "{"], BracketRight: ["]", "}"], Backslash: ["\\", "|"],
  Semicolon: [";", ":"], Quote: ["'", "\""], Comma: [",", "<"], Period: [".", ">"], Slash: ["/", "?"], Backquote: ["`", "~"],
  Space: [" ", " "],
};
/** Mac US con ⌥ (sin y con Mayús): ⌥ cambia lo que se escribe; `Dead` = tecla muerta. Aproximación del Mac US. */
const MAC_OPTION: Record<string, [string, string]> = {
  KeyA: ["å", "Å"], KeyB: ["∫", "ı"], KeyC: ["ç", "Ç"], KeyD: ["∂", "Î"], KeyE: ["Dead", "´"], KeyF: ["ƒ", "Ï"], KeyG: ["©", "˝"],
  KeyH: ["˙", "Ó"], KeyI: ["Dead", "ˆ"], KeyK: ["˚", ""], KeyL: ["¬", "Ò"], KeyM: ["µ", "Â"], KeyN: ["Dead", "˜"],
  KeyO: ["ø", "Ø"], KeyP: ["π", "∏"], KeyR: ["®", "‰"], KeyS: ["ß", "Í"], KeyT: ["†", "ˇ"], KeyU: ["Dead", "¨"], KeyV: ["√", "◊"],
  KeyX: ["≈", "˛"], KeyY: ["¥", "Á"], KeyZ: ["Ω", "¸"], Digit0: ["º", "‚"], Digit1: ["¡", "⁄"], Digit2: ["™", "€"],
  BracketLeft: ["“", "”"], BracketRight: ["‘", "’"], Backslash: ["«", "»"], Quote: ["æ", "Æ"], Equal: ["≠", "±"], Minus: ["–", "—"],
  Enter: ["Enter", "Enter"],
};
const NAMED = new Set(["Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "F2", "F10", "ContextMenu"]);

export interface Mods {
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

/** Lo que un teclado US envía al pulsar `code` con esos modificadores, en Mac o en PC. */
export function usEvent(code: string, mods: Mods, platform: "mac" | "windows" | "linux", extra: Partial<KeySpec> = {}): KeyboardEvent {
  const shift = !!mods.shift;
  let key: string;
  if (NAMED.has(code)) key = code;
  else if (platform === "mac" && mods.alt && MAC_OPTION[code]) key = MAC_OPTION[code]![shift ? 1 : 0] || code;
  else if (/^Key[A-Z]$/.test(code)) key = shift ? code.slice(3) : code.slice(3).toLowerCase();
  else key = US[code]![shift ? 1 : 0];
  return keyEvent({ key, code, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: shift, ...extra });
}

/** Las 16 combinaciones de ⌘/Ctrl/⌥/⇧. */
export const ALL_MODS: Mods[] = Array.from({ length: 16 }, (_, i) => ({ meta: !!(i & 1), ctrl: !!(i & 2), alt: !!(i & 4), shift: !!(i & 8) }));
export const modsLabel = (m: Mods) => [m.ctrl && "Control", m.alt && "Alt", m.shift && "Shift", m.meta && "Meta"].filter(Boolean).join("+") || "∅";
