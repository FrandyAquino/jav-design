import { create } from "zustand";

/**
 * Avisos (toasts) del editor: store propio y genérico; no sabe de borrados. `ui/Toast.tsx` los pinta.
 * El error del servidor (`showError`) sigue siendo el aviso rojo de arriba, aparte de esto.
 */
export interface ToastAction {
  label: string;
  /** El aviso se cierra solo después de ejecutarla (no hace falta llamar a `dismissToast`). */
  run: () => void;
  /** Formato ARIA («Meta+Z»): el botón lleva `aria-keyshortcuts` y la capa de tooltips pone el chip. */
  keyshortcuts?: string;
  tone?: "default" | "danger";
}

export interface Toast {
  id: string;
  message: string;
  /** Línea secundaria (11 px). Las teclas entre acentos graves (`⌫`) se pintan como `<kbd>`. */
  hint?: string;
  /** Lo que lee el lector de pantalla si difiere de `message` (p. ej. nombres sin recortar). */
  announce?: string;
  /** Tooltip del texto (p. ej. los nombres completos cuando `message` va recortado). */
  tip?: string;
  /** `confirm`: borde de peligro, sin botón de cerrar y Esc lo cancela. */
  tone: "info" | "confirm";
  actions: ToastAction[];
  /** Milisegundos hasta cerrarse solo (en pausa con el puntero encima o el foco dentro). 0 = no caduca. */
  duration: number;
  /** Un aviso nuevo del mismo grupo sustituye al anterior. */
  group?: string;
  /** Se llama una sola vez cuando el aviso sale de la pila por cualquier motivo (cerrar, caducar, acción, sustitución). */
  onClose?: () => void;
}

/** Avisos visibles a la vez; al pasarse sale el más antiguo. */
export const MAX_TOASTS = 3;

/** `toasts` en orden de llegada: el más nuevo, el último (se pinta abajo). */
export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

let seq = 0;

function close(toasts: Toast[]) {
  for (const t of toasts) {
    try {
      t.onClose?.();
    } catch (err) {
      console.error(err);
    }
  }
}

/** Muestra un aviso y devuelve su id. Mismo `id` o mismo `group` sustituye; más de `MAX_TOASTS` saca el más antiguo. */
export function pushToast(input: Omit<Toast, "id"> & { id?: string }): string {
  const toast: Toast = { ...input, id: input.id ?? `toast-${++seq}` };
  const current = useToasts.getState().toasts;
  const replaced = current.filter((t) => t.id === toast.id || (toast.group !== undefined && t.group === toast.group));
  const kept = current.filter((t) => !replaced.includes(t));
  const next = [...kept, toast];
  const evicted = next.length > MAX_TOASTS ? next.splice(0, next.length - MAX_TOASTS) : [];
  useToasts.setState({ toasts: next });
  close([...replaced, ...evicted]);
  return toast.id;
}

/** Cierra un aviso (si sigue abierto) y llama a su `onClose`. */
export function dismissToast(id: string): void {
  const current = useToasts.getState().toasts;
  const gone = current.filter((t) => t.id === id);
  if (!gone.length) return;
  useToasts.setState({ toasts: current.filter((t) => t.id !== id) });
  close(gone);
}

/** El aviso de un grupo, si hay uno abierto. */
export function toastInGroup(group: string): Toast | undefined {
  return useToasts.getState().toasts.find((t) => t.group === group);
}
