import { useSyncExternalStore } from "react";

/**
 * Vuelta a la instancia tras «Ir al componente principal». Es solo navegación local: se valida contra el
 * documento vigente al usarla y nunca concede permisos ni cambia el documento.
 */
export type ComponentReturn = { docId: string; pageId: string; instanceId: string; mainId: string };

let current: ComponentReturn | null = null;
const listeners = new Set<() => void>();

export function setComponentReturn(next: ComponentReturn | null): void {
  if (current === next) return;
  current = next;
  for (const l of listeners) l();
}

export function getComponentReturn(): ComponentReturn | null {
  return current;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useComponentReturn(): ComponentReturn | null {
  return useSyncExternalStore(subscribe, getComponentReturn, getComponentReturn);
}
