/** Pasos pendientes de un arrastre de etiqueta: los lee `useDraft` al recibir la tecla que se le envía. */
let active: { steps: number; gesture: string } | null = null;

export const activeScrub = () => active;

/** Aplica `steps` pasos (negativos bajan) a un campo con ↑/↓ como una sola confirmación. */
export function scrubField(input: HTMLInputElement, steps: number, shift: boolean, gesture: string): void {
  active = { steps: Math.abs(steps), gesture };
  try {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: steps > 0 ? "ArrowUp" : "ArrowDown", shiftKey: shift, bubbles: true, cancelable: true }));
  } finally {
    active = null;
  }
}
