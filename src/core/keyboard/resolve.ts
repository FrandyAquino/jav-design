import type { Binding, Chord, CommandSpec, KeyPlatform, KeyScope, LogicalKeyName, PhysicalCodeName } from "./types.ts";

/**
 * Funciones puras sobre el registro: teclas por plataforma, expansión de `primary`, colisiones, texto visible,
 * `aria-keyshortcuts` y aceleradores de Electron. Sin TanStack: lo usan el adaptador del editor y, más adelante,
 * `desktop/` (que no puede importar el editor).
 */

/** Una combinación concreta: modificadores exactos ya resueltos (sin `primary`). */
export interface ConcreteChord {
  readonly key?: LogicalKeyName;
  readonly code?: PhysicalCodeName;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

/** Teclas del comando en una plataforma (su entrada propia o `default`). */
export function bindingsFor(cmd: Pick<CommandSpec, "keys">, platform: KeyPlatform): readonly Binding[] {
  return cmd.keys[platform] ?? cmd.keys.default;
}

/**
 * Combinaciones exactas de un acorde. `primary` («⌘ o Ctrl», como hoy) da dos: primero la del sistema (⌘ en Mac,
 * Ctrl fuera) y después la otra, que se conserva por compatibilidad.
 */
export function concreteChords(chord: Chord, platform: KeyPlatform): ConcreteChord[] {
  const target = chord.key !== undefined ? { key: chord.key } : { code: chord.code };
  const make = (ctrl: boolean, meta: boolean): ConcreteChord => ({ ...target, ctrl, meta, alt: !!chord.alt, shift: !!chord.shift });
  if (!chord.primary) return [make(!!chord.control, !!chord.meta)];
  const native = platform === "mac" ? make(!!chord.control, true) : make(true, !!chord.meta);
  const other = platform === "mac" ? make(true, !!chord.meta) : make(!!chord.control, true);
  return [native, other];
}

/** Todas las combinaciones exactas de un comando en una plataforma (las secuencias quedan fuera). */
export function commandChords(cmd: Pick<CommandSpec, "keys">, platform: KeyPlatform): ConcreteChord[] {
  return bindingsFor(cmd, platform).flatMap((b) => (b.kind === "chord" ? concreteChords(b.chord, platform) : []));
}

/** Posición física de las teclas lógicas que la tienen en un teclado US (para detectar choques lógico ↔ físico). */
const US_POSITION: Partial<Record<LogicalKeyName, PhysicalCodeName>> = { "'": "Quote", Space: "Space" };
const positionOf = (c: ConcreteChord): string => {
  if (c.code) return c.code;
  const k = c.key!;
  if (/^[A-Z]$/.test(k)) return `Key${k}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  return US_POSITION[k] ?? k;
};

/** Firma para comparar: misma firma = la misma pulsación en un teclado US. */
export function chordSignature(c: ConcreteChord): string {
  return [c.ctrl && "Control", c.alt && "Alt", c.shift && "Shift", c.meta && "Meta", positionOf(c)].filter(Boolean).join("+");
}

/** Ámbitos donde vale el comando (el propio y `alsoIn`). */
export const scopesOf = (cmd: Pick<CommandSpec, "scope" | "alsoIn">): readonly KeyScope[] => [cmd.scope, ...(cmd.alsoIn ?? [])];

export interface Collision {
  readonly scope: KeyScope;
  readonly platform: KeyPlatform;
  readonly signature: string;
  readonly ids: readonly string[];
}

/** Combinaciones que dos comandos distintos comparten dentro del mismo ámbito. */
export function findCollisions(commands: readonly CommandSpec[], platform: KeyPlatform): Collision[] {
  const seen = new Map<string, Set<string>>();
  for (const cmd of commands) {
    for (const scope of scopesOf(cmd)) {
      for (const c of commandChords(cmd, platform)) {
        const slot = `${scope}\u0000${chordSignature(c)}`;
        const ids = seen.get(slot) ?? new Set<string>();
        ids.add(cmd.id);
        seen.set(slot, ids);
      }
    }
  }
  return [...seen].filter(([, ids]) => ids.size > 1).map(([slot, ids]) => {
    const [scope, signature] = slot.split("\u0000") as [KeyScope, string];
    return { scope, platform, signature, ids: [...ids] };
  });
}

// ── Texto visible ───────────────────────────────────────────────────────────────────────────────────────

const KEY_LABEL: Partial<Record<string, string>> = {
  Space: "Espacio", Enter: "↵", Escape: "Esc", Tab: "Tab", Backspace: "⌫", Delete: "Supr",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "RePág", PageDown: "AvPág",
  Home: "Inicio", End: "Fin", ContextMenu: "Menú",
};
/** Etiqueta de una tecla física en un teclado US: no se deduce la tecla real de otra distribución. */
const CODE_LABEL: Partial<Record<PhysicalCodeName, string>> = { Backslash: "\\", BracketLeft: "[", BracketRight: "]", Quote: "'", Space: "Espacio", Period: ".", Comma: "," };
const keyLabel = (c: ConcreteChord): string => {
  if (c.code) return CODE_LABEL[c.code] ?? c.code.replace(/^(Key|Digit)/, "");
  return KEY_LABEL[c.key!] ?? c.key!;
};

/**
 * Lo que se ve, con las mismas convenciones que `tooltipModel.formatShortcut`: en Mac símbolos en el orden del
 * sistema (⌃⌥⇧⌘ y la tecla: «⇧⌘Z»); fuera de Mac «Ctrl+Alt+Mayús+Z». En Windows y Linux Meta se llama «Win»/«Super».
 */
export function formatChord(c: ConcreteChord, platform: KeyPlatform): string {
  const key = keyLabel(c);
  if (platform === "mac") return [c.ctrl && "⌃", c.alt && "⌥", c.shift && "⇧", c.meta && "⌘", key].filter(Boolean).join("");
  const meta = platform === "windows" ? "Win" : "Super";
  return [c.ctrl && "Ctrl", c.meta && meta, c.alt && "Alt", c.shift && "Mayús", key].filter(Boolean).join("+");
}

/** Texto principal de un comando (la primera combinación de la plataforma), o "" si no tiene tecla. */
export function displayText(cmd: Pick<CommandSpec, "keys">, platform: KeyPlatform): string {
  const first = commandChords(cmd, platform)[0];
  return first ? formatChord(first, platform) : "";
}

// ── aria-keyshortcuts ───────────────────────────────────────────────────────────────────────────────────

/** Valores de tecla de `aria-keyshortcuts` (`+` es el separador, así que se escribe «Plus»). */
const ARIA_KEY: Partial<Record<string, string>> = { "+": "Plus", Space: "Space" };
const ariaKey = (c: ConcreteChord): string => {
  if (c.code) return CODE_LABEL[c.code] === "Espacio" ? "Space" : (CODE_LABEL[c.code] ?? c.code.replace(/^(Key|Digit)/, ""));
  return ARIA_KEY[c.key!] ?? c.key!;
};

/** Una combinación en formato `aria-keyshortcuts` («Control+Alt+Shift+Meta+K»). */
export function ariaChord(c: ConcreteChord): string {
  return [c.ctrl && "Control", c.alt && "Alt", c.shift && "Shift", c.meta && "Meta", ariaKey(c)].filter(Boolean).join("+");
}

/**
 * `aria-keyshortcuts` del comando en la plataforma: TODAS las alternativas, separadas por espacios, con la del
 * sistema primero. A diferencia de hoy (literal «Meta» en cualquier sistema), un lector de pantalla oye en Windows y
 * Linux el mismo Ctrl que ve quien mira la pantalla; la alternativa ⌘/Win sigue al final.
 */
export function ariaKeyshortcuts(cmd: Pick<CommandSpec, "keys">, platform: KeyPlatform): string {
  return [...new Set(commandChords(cmd, platform).map(ariaChord))].join(" ");
}

// ── Aceleradores de Electron ────────────────────────────────────────────────────────────────────────────

export type AcceleratorResult =
  | { readonly ok: true; readonly accelerator: string }
  | { readonly ok: false; readonly reason: "physical" | "sequence" | "primary" | "unsupportedKey" | "none" };

const ELECTRON_KEY: Partial<Record<LogicalKeyName, string>> = {
  Enter: "Enter", Escape: "Esc", Space: "Space", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home", End: "End",
  PageUp: "PageUp", PageDown: "PageDown", F2: "F2", F10: "F10", "+": "Plus", "=": "=", "-": "-", "'": "'",
};

/**
 * Acelerador de Electron para una combinación, o el motivo por el que no se puede expresar sin mentir:
 * - `physical`: Electron no distingue posición física de tecla lógica.
 * - `primary`: «⌘ o Ctrl a la vez» no existe en Electron (`CmdOrCtrl` es uno solo por sistema).
 * - `sequence`: un acelerador es una sola pulsación.
 */
export function electronAccelerator(binding: Binding, platform: KeyPlatform): AcceleratorResult {
  if (binding.kind === "sequence") return { ok: false, reason: "sequence" };
  const chord = binding.chord;
  if (chord.code !== undefined) return { ok: false, reason: "physical" };
  if (chord.primary) return { ok: false, reason: "primary" };
  const key = /^[A-Z0-9]$/.test(chord.key) || /^F\d+$/.test(chord.key) ? chord.key : ELECTRON_KEY[chord.key];
  if (!key) return { ok: false, reason: "unsupportedKey" };
  const meta = platform === "mac" ? "Cmd" : "Super";
  const parts = [chord.control && "Ctrl", chord.meta && meta, chord.alt && "Alt", chord.shift && "Shift", key].filter(Boolean);
  return { ok: true, accelerator: parts.join("+") };
}

/** Acelerador del comando en la plataforma (su primera combinación), o el motivo por el que no lo tiene. */
export function commandAccelerator(cmd: Pick<CommandSpec, "keys">, platform: KeyPlatform): AcceleratorResult {
  const first = bindingsFor(cmd, platform)[0];
  return first ? electronAccelerator(first, platform) : { ok: false, reason: "none" };
}
