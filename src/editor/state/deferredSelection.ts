import { useSyncExternalStore } from "react";
import { useEditor } from "./store.ts";

/**
 * Selección para paneles (inspector): llega en el frame siguiente al del contorno (F6). Seleccionar re-renderizaba
 * el inspector entero dentro del mismo clic (9–12 ms síncronos); así el lienzo pinta el contorno primero y el panel
 * se pone al día en el próximo `requestAnimationFrame`, como mucho un frame después. Las acciones siguen leyendo
 * la selección viva con `useEditor.getState()`.
 */
let published: string[] = useEditor.getState().selection;
let frame: ReturnType<typeof setTimeout> | number | null = null;
let fallback: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function publish() {
  if (frame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame as number);
  if (fallback !== null) clearTimeout(fallback);
  frame = fallback = null;
  const next = useEditor.getState().selection;
  if (next === published) return;
  published = next;
  for (const l of listeners) l();
}

useEditor.subscribe((state) => {
  if (state.selection === published || frame !== null) return;
  // Sin frames (pruebas en Node): al momento, como antes.
  if (typeof requestAnimationFrame !== "function") return publish();
  frame = requestAnimationFrame(publish);
  // Ventana oculta: no hay frames; el panel no se queda con la selección vieja.
  fallback = setTimeout(publish, 100);
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** La selección que ven los paneles ahora mismo (para pruebas y lecturas fuera de React). */
export const deferredSelectionSnapshot = () => published;
const snapshot = deferredSelectionSnapshot;

export function useDeferredSelection(): string[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
