/**
 * Tipos del registro de atajos de teclado (fase 1 de la centralización con TanStack Hotkeys).
 *
 * Datos puros y serializables: sin React, DOM, Node, stores ni funciones. Los comparten el editor (adaptador a
 * TanStack, textos y `aria-keyshortcuts`) y, más adelante, el proceso de Electron (aceleradores). La ejecución, la
 * elegibilidad real y el orden de Escape siguen en sus dueños: aquí solo se declara qué tecla es de qué comando.
 */

/** Plataformas con las que se resuelven las teclas (las mismas que TanStack). */
export type KeyPlatform = "mac" | "windows" | "linux";
export const KEY_PLATFORMS: readonly KeyPlatform[] = ["mac", "windows", "linux"];

/** Letras A–Z (siempre en mayúscula en el registro; el adaptador decide mayúsculas y minúsculas). */
export type Letter =
  | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "L" | "M"
  | "N" | "O" | "P" | "Q" | "R" | "S" | "T" | "U" | "V" | "W" | "X" | "Y" | "Z";
export type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

/**
 * Tecla LÓGICA: lo que la distribución escribe (`event.key`). Lista cerrada a propósito: solo las que hoy usa la app.
 * El adaptador comprueba en compilación que todas existen en `LogicalKey` de TanStack.
 */
export type LogicalKeyName =
  | Letter
  | Digit
  | "Enter" | "Escape" | "Space" | "Tab" | "Backspace" | "Delete"
  | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End" | "PageUp" | "PageDown"
  | "F2" | "F10" | "ContextMenu"
  | "?" | "+" | "=" | "-" | "_" | "'";

/**
 * Tecla FÍSICA: la posición en el teclado (`event.code`), igual en cualquier distribución. El adaptador comprueba en
 * compilación que todas existen en `PhysicalKeyCode` de TanStack.
 */
export type PhysicalCodeName =
  | `Key${Letter}`
  | `Digit${Digit}`
  | "Backslash" | "BracketLeft" | "BracketRight" | "Quote" | "Space" | "Period" | "Comma";

/**
 * Una combinación: UNA tecla (lógica o física, nunca las dos) y sus modificadores EXACTOS (lo que no se pone, no
 * puede estar pulsado).
 *
 * - `primary`: compatibilidad de hoy, «⌘ o Ctrl en cualquier sistema» (`metaKey || ctrlKey`). Se expande a dos
 *   alternativas exactas (Meta y Control). No es el `Mod` de TanStack, que elige uno solo por plataforma.
 * - `meta`/`control`: el modificador concreto, sin alternativa (p. ej. ⌃⌘M en Mac).
 */
export type Chord = (
  | { readonly key: LogicalKeyName; readonly code?: never }
  | { readonly code: PhysicalCodeName; readonly key?: never }
) & {
  readonly primary?: true;
  readonly meta?: true;
  readonly control?: true;
  readonly alt?: true;
  readonly shift?: true;
};

/**
 * Una forma de disparar el comando. Varias entradas en una lista son ALTERNATIVAS (cualquiera vale); una secuencia
 * (pulsaciones seguidas) se marca explícitamente con `kind: "sequence"` y nunca se confunde con una lista.
 */
export type Binding =
  | { readonly kind: "chord"; readonly chord: Chord }
  | { readonly kind: "sequence"; readonly steps: readonly Chord[]; readonly timeoutMs: number };

/** Teclas por plataforma. `default` vale donde la plataforma no tiene entrada propia; `[]` = sin tecla. */
export interface PlatformBindings {
  readonly default: readonly Binding[];
  readonly mac?: readonly Binding[];
  readonly windows?: readonly Binding[];
  readonly linux?: readonly Binding[];
}

/**
 * Ámbito donde vive el comando. Dos comandos del mismo ámbito no pueden compartir combinación (hay prueba).
 * - `editor`: atajos globales del lienzo (`app/EditorHotkeys.tsx`).
 * - `interact`: los del editor que siguen valiendo con la herramienta Interactuar, más el desplazamiento.
 * - `ide`: guardar en el IDE (el único que vale también escribiendo en un campo).
 * - `home`: Inicio montado (`features/home/Home.tsx`).
 * - `canvas`: teclas MANTENIDAS del lienzo (Espacio = mano temporal); no son comandos por pulsación.
 * - `pathEdit`, `pen`, `crop`: modos del lienzo con teclas propias (capturan antes que el editor).
 * - `gesture`: arrastres en curso (transformación, recuadro de zoom, guía, dibujo).
 * - `presentation`: dentro de la presentación (`lib/presentKeys.ts`).
 * - `prototype`: reproductor de prototipos.
 * - `capture`: barra de «Capturar web»; `captureAddress`: su campo de dirección (Enter = ir, no capturar).
 * - `composer`: área de texto del chat.
 * - `layerRow`, `pageRow`: fila enfocada de Capas o de Páginas (objetivo concreto, no todo el lienzo).
 * - `codeRuntime`: superficie del código en el canvas.
 * - `toast`: aviso de confirmación abierto.
 * - `native`: menú nativo de Electron (`desktop/menu.ts`).
 */
export type KeyScope =
  | "editor" | "interact" | "ide" | "home" | "canvas"
  | "pathEdit" | "pen" | "crop" | "gesture"
  | "presentation" | "prototype" | "capture" | "captureAddress" | "composer"
  | "layerRow" | "pageRow" | "codeRuntime" | "toast" | "native" | "textEdit";

/** Coincidencia: `logical` usa `event.key`, `physical` usa `event.code`, `mixed` acepta las dos formas (alternativas). */
export type KeyMatching = "logical" | "physical" | "mixed";

/**
 * Condición común que evalúa el dueño del comando antes de ejecutarlo. Solo es la puerta común: cada comando conserva
 * sus motivos de desactivado propios en su modelo (`commandModel`, `contextMenuModel`…).
 */
export type Eligibility =
  | "always"
  | "documentOpen"
  | "selection"
  | "editableSelection"
  | "singleSelection"
  | "paletteAllowed"
  | "slidesAvailable"
  | "noteToolAllowed"
  | "boardTool"
  | "pathPointsSelected"
  | "pathPendingPoint"
  | "penDraftPoints"
  | "cropReady"
  | "gestureActive"
  | "canvasHold"
  | "gotoPending"
  | "composerGroup"
  | "composerPlanAvailable"
  | "confirmToast"
  | "notFullscreen";

/** Repetición automática de la tecla mantenida: `allow` la ejecuta en cada repetición, `once` solo en la primera. */
export type RepeatPolicy = "allow" | "once";

/**
 * Con el foco en un campo de texto:
 * - `block`: el comando no se ejecuta (la tecla es del campo).
 * - `targetOnly`: solo cuando el campo ES el objetivo del comando (el compositor del chat).
 * - `allow`: se ejecuta igualmente (guardar en el IDE, los de Inicio: ⌘K/⌘N con el foco en su buscador).
 */
export type TypingPolicy = "block" | "targetOnly" | "allow";

/** Quién escucha hoy la tecla. `electron` = acelerador del menú nativo; `renderer` = el editor. */
export type NativeOwner = "renderer" | "electron";

/** Grupos en español (los mismos títulos que la ayuda y la paleta cuando existen). */
export type CommandGroup =
  | "Herramientas" | "Selección" | "Edición" | "Organizar" | "Componentes" | "Vista" | "Páginas" | "Ayuda"
  | "Documento" | "Editar trazado" | "Pluma" | "Recortar" | "Arrastre" | "Presentación" | "Prototipo"
  | "Capturar web" | "Agente" | "Capas" | "Código" | "Avisos" | "Texto";

export interface CommandSpec {
  /** Id estable `ámbito.acción`. */
  readonly id: string;
  /** Etiqueta en español (la de la ayuda o la paleta cuando existe). */
  readonly label: string;
  readonly group: CommandGroup;
  readonly scope: KeyScope;
  /** Otros ámbitos donde el mismo comando sigue valiendo (p. ej. los del editor permitidos en Interactuar). */
  readonly alsoIn?: readonly KeyScope[];
  readonly keys: PlatformBindings;
  readonly matching: KeyMatching;
  readonly when: Eligibility;
  readonly repeat: RepeatPolicy;
  readonly typing: TypingPolicy;
  readonly nativeOwner: NativeOwner;
  /** Funciona hoy pero no aparece en la ayuda, la paleta ni el menú contextual. */
  readonly undocumented?: true;
  /** Por qué la declaración es como es (alias heredados, límites conocidos). */
  readonly note?: string;
}
