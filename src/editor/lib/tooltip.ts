/** Lógica pura de los tooltips del chrome (sin DOM): formato de atajos y colocación. La capa vive en components/Tooltip.tsx. */

export type TipSide = "top" | "bottom";
type Rect = { left: number; top: number; width: number; height: number };

const MAC_ORDER = ["Control", "Alt", "Shift", "Meta"];
const MAC_GLYPH: Record<string, string> = { Control: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
const PC_LABEL: Record<string, string> = { Control: "Ctrl", Alt: "Alt", Shift: "Mayús", Meta: "Ctrl" };
const KEY_LABEL: Record<string, string> = {
  Plus: "+",
  Minus: "-",
  Equal: "=",
  Space: "Espacio",
  Enter: "↵",
  Escape: "Esc",
  Tab: "Tab",
  Backspace: "⌫",
  Delete: "Supr",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/**
 * Convierte el primer atajo de `aria-keyshortcuts` ("Shift+Meta+Z", "V", "Meta+Alt+K") en lo que se ve:
 * en Mac símbolos en el orden del sistema (⌃⌥⇧⌘ y la tecla: "⇧⌘Z"); fuera de Mac "Ctrl+Mayús+Z".
 * En la app ⌘ y Ctrl hacen lo mismo, así que Meta se muestra como Ctrl fuera de Mac.
 */
export function formatShortcut(aria: string | null | undefined, mac: boolean): string {
  const first = aria?.trim().split(/\s+/)[0];
  if (!first) return "";
  const parts = first.split("+").filter(Boolean);
  const mods = parts.filter((p) => MAC_ORDER.includes(p));
  const keys = parts.filter((p) => !MAC_ORDER.includes(p)).map((k) => KEY_LABEL[k] ?? (k.length === 1 ? k.toUpperCase() : k));
  if (mac) return [...MAC_ORDER.filter((m) => mods.includes(m)).map((m) => MAC_GLYPH[m]), ...keys].join("");
  const pc = [...new Set(["Meta", "Control", "Alt", "Shift"].filter((m) => mods.includes(m)).map((m) => PC_LABEL[m]))];
  return [...pc, ...keys].join("+");
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Coloca el tooltip respecto al elemento: arriba por defecto, abajo si no cabe (o al revés si se prefiere abajo),
 * centrado en horizontal y siempre dentro del viewport con `margin` px de margen.
 */
export function placeTooltip(
  anchor: Rect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  prefer: TipSide = "top",
  gap = 8,
  margin = 8,
): { x: number; y: number; side: TipSide } {
  const above = anchor.top - gap - size.height;
  const below = anchor.top + anchor.height + gap;
  const fitsTop = above >= margin;
  const fitsBottom = below + size.height <= viewport.height - margin;
  const side: TipSide = prefer === "top" ? (fitsTop || !fitsBottom ? "top" : "bottom") : fitsBottom || !fitsTop ? "bottom" : "top";
  const rawY = side === "top" ? above : below;
  const y = Math.min(Math.max(rawY, margin), Math.max(margin, viewport.height - margin - size.height));
  const rawX = anchor.left + anchor.width / 2 - size.width / 2;
  const x = Math.min(Math.max(rawX, margin), Math.max(margin, viewport.width - margin - size.width));
  return { x: Math.round(x), y: Math.round(y), side };
}

/** Normaliza para comparar: sin puntuación (·, …, :, «» …), sin espacios repetidos y en minúsculas. */
const norm = (s: string) =>
  s
    .replace(/[.…·:;,!?¡¿«»"'()[\]\-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** ¿Dicen lo mismo? Ignora puntuación, espacios y mayúsculas («Ana trabajando… · Abrir chat» = «Ana trabajando… Abrir chat»). */
export const sameText = (a: string, b: string) => {
  const x = norm(a);
  return x !== "" && x === norm(b);
};

/** Lo que la capa necesita saber de un elemento para decidir (sin DOM: así se prueba). */
export interface TipAttrs {
  tip?: string | null; // data-tip
  title?: string | null; // title (nativo, no migrado)
  ariaLabel?: string | null;
  /** Botón, enlace, pestaña, opción de menú… */
  interactive?: boolean;
  /** Texto visible del elemento (textContent, o value/placeholder en campos). */
  visible?: string;
  /** data-tip-off en el propio elemento. */
  off?: boolean;
  /** Nodo del lienzo (data-jav-id): nunca lleva tooltip. */
  canvas?: boolean;
}

/**
 * Qué hace la capa con un elemento al subir desde el nodo bajo el puntero o con foco:
 * - "tip": lo muestra con `data-tip`.
 * - "label": botón de solo icono sin data-tip: muestra su aria-label.
 * - "stop": no hay tooltip propio y no se sigue subiendo (lienzo, data-tip-off, o un `title` nativo que manda:
 *   la capa no lo toca y deja el del navegador para no duplicar).
 * - null: este elemento no dice nada; se mira el padre.
 */
export function tipSource(a: TipAttrs): "tip" | "label" | "stop" | null {
  if (a.off || a.canvas) return "stop";
  if (a.tip?.trim()) return "tip";
  if (a.title?.trim()) return "stop";
  if (a.ariaLabel?.trim() && a.interactive && !a.visible?.trim()) return "label";
  return null;
}

/** Texto del tooltip según su fuente. */
export const tipText = (a: TipAttrs) => {
  const source = tipSource(a);
  return (source === "tip" ? a.tip : source === "label" ? a.ariaLabel : "")?.trim() ?? "";
};

/** Atajo que se muestra: `data-tip-key` literal (contextual: «↵» en un campo) o `aria-keyshortcuts` formateado. */
export const tipKey = (dataKey: string | null | undefined, ariaKeys: string | null | undefined, mac: boolean) => dataKey?.trim() || formatShortcut(ariaKeys, mac);

/**
 * ¿Merece la pena mostrarlo? Siempre que haya atajo; si no, solo si el texto añade algo al texto visible
 * o el visible está cortado (puntos suspensivos).
 */
export const tipWorthShowing = (text: string, kbd: string, visible: string, truncated: boolean) => !!text && (!!kbd || truncated || !sameText(text, visible));

/** ¿Se enlaza como descripción accesible? Solo si añade algo al nombre (aria-label) y al texto visible del destino. */
export const tipDescribes = (text: string, name: string, visible: string) => !!text && !sameText(text, name) && !sameText(text, visible);

/**
 * Supresión: tras un clic, una tecla o abrir un popover, el elemento no vuelve a mostrar su tooltip hasta que el
 * puntero o el foco lo dejan. `next` es el destino de tooltip al que se llega (null si no hay); un campo de texto
 * cuenta como dejarlo. Devuelve el nuevo elemento suprimido.
 */
export function keepSuppressed<T>(suppressed: T | null, next: T | null, typing = false): T | null {
  if (suppressed === null || typing || next === null || next !== suppressed) return null;
  return suppressed;
}

/** Al perder el foco el elemento suprimido, la supresión se acaba (Tab → campo → Mayús+Tab vuelve a mostrarlo). */
export const suppressedAfterBlur = <T,>(suppressed: T | null, blurred: T | null) => (suppressed !== null && blurred === suppressed ? null : suppressed);
