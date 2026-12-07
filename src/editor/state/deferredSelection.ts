import { useSyncExternalStore } from "react";
import { useEditor } from "./store.ts";

/**
 * Selección para paneles (inspector, cabecera, árbol de capas): llega en el frame siguiente al del contorno (F6).
 * Seleccionar re-renderizaba el inspector entero dentro del mismo clic (9–12 ms síncronos); así el lienzo pinta el
 * contorno primero y los paneles se ponen al día justo después de pintarlo (rAF y luego una tarea): el contorno no
 * espera al inspector y el panel llega un frame después. Las acciones siguen leyendo la selección viva con
 * `useEditor.getState()`.
 */
let published: string[] = useEditor.getState().selection;
let pending = false;
let frame: number | null = null;
let fallback: ReturnType<typeof setTimeout> | null = null;
// La tarea que publica tras el frame: se cancela con el resto, o una vieja publicaría antes de tiempo la ráfaga siguiente.
let afterFrame: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function publish() {
  if (frame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
  if (fallback !== null) clearTimeout(fallback);
  if (afterFrame !== null) clearTimeout(afterFrame);
  frame = fallback = afterFrame = null;
  pending = false;
  const next = useEditor.getState().selection;
  if (next === published) return;
  published = next;
  for (const l of listeners) l();
}

/**
 * Un campo del panel (o cualquier texto fuera del lienzo) con el foco confirma al perderlo con el `id` de la selección
 * que pintó. Si la selección cambia mientras se edita, se publica al momento, como antes de F6: el campo recibe la
 * nueva selección en el mismo despacho y el borrador sigue el mismo camino que siempre.
 */
function editingOutsideCanvas(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body) return false;
  const editable = active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
  return editable && !active.closest("[data-jav-world]");
}

useEditor.subscribe((state) => {
  if (state.selection === published) return;
  // Sin frames (pruebas en Node) o editando un campo: al momento, como antes.
  if (typeof requestAnimationFrame !== "function" || editingOutsideCanvas()) return publish();
  if (pending) return;
  pending = true;
  // El rAF del clic es el del frame que pinta el contorno; la tarea siguiente corre después de pintarlo.
  frame = requestAnimationFrame(() => {
    frame = null;
    afterFrame = setTimeout(publish, 0);
  });
  // Ventana oculta: no hay frames; el panel no se queda con la selección vieja.
  fallback = setTimeout(publish, 100);
});

// El foco entra en un campo con la selección aún pendiente (p. ej. un atajo que selecciona y enfoca): se publica ya,
// para que el campo nunca edite la capa anterior.
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("focusin", () => { if (pending && editingOutsideCanvas()) publish(); }, true);
}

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
