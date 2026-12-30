/**
 * Formato de Dev tras una confirmación asíncrona: el ticket se toma al enviar y solo se acepta si el destino de la
 * entrega sigue siendo el mismo y nadie eligió formato a mano desde entonces. Generación monótona: un cambio que
 * vuelve al valor anterior (ABA) también invalida. Cada ticket vale una vez.
 */
export function createFormatGate() {
  let gen = 0, target = '', used = 0;
  return {
    setTarget(key: string) { if (key !== target) { target = key; gen++; } },
    manual() { gen++; },
    ticket: () => ({ gen, target, id: ++used }),
    accept(t: { gen: number; target: string; id: number }) {
      if (t.gen !== gen || t.target !== target || t.id < 0) return false;
      gen++;
      (t as { id: number }).id = -1;
      return true;
    },
  };
}
export type FormatGate = ReturnType<typeof createFormatGate>;
export type FormatTicket = ReturnType<FormatGate['ticket']>;
