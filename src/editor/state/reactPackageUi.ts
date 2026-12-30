/**
 * Paquete React (U1): qué raíz revisa el diálogo. Estado externo mínimo (`useSyncExternalStore`) para que el menú
 * Exportar lo abra y se cierre sin destruirlo; el diálogo se carga bajo demanda. La identidad (documento + capa) se
 * fija al abrir: el diálogo nunca sigue a la selección viva.
 */
export interface ReactPackageTarget { docId: string; nodeId: string; nodeName: string }
export interface ReactPackageUi { open: boolean; target: ReactPackageTarget | null }

let state: ReactPackageUi = { open: false, target: null };
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const getReactPackageUi = () => state;
export function subscribeReactPackageUi(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function openReactPackage(target: ReactPackageTarget) {
  state = { open: true, target };
  emit();
}
export function closeReactPackage() {
  if (!state.open) return;
  state = { open: false, target: state.target };
  emit();
}
