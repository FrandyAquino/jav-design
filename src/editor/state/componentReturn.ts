import { useSyncExternalStore } from "react";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";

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

export type ReturnResolution = { ok: true; pageId: string; id: string } | { ok: false; reason: "document" | "missing" | "detached" };

/**
 * Revalida la vuelta contra el documento vigente: otro documento no navega; una instancia borrada o
 * desvinculada (mismo id, ya no `instance`) no lleva a ningún sitio; si se movió de página, se sigue a su página actual.
 */
export function resolveReturn(doc: JavDocument | null, docId: string | null, back: ComponentReturn): ReturnResolution {
  if (!doc || docId !== back.docId) return { ok: false, reason: "document" };
  const found = locate(doc, back.instanceId);
  if (!found) return { ok: false, reason: "missing" };
  if (found.node.type !== "instance") return { ok: false, reason: "detached" };
  return { ok: true, pageId: found.page.id, id: found.node.id };
}
