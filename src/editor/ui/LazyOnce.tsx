import { Suspense, useRef, type ReactNode } from "react";

/**
 * Diálogos diferidos: `children` (un `lazy`) se descarga la primera vez que `open` es cierto y después sigue montado,
 * para conservar su cierre animado, su foco y sus borradores.
 */
export function LazyOnce({ open, children }: { open: boolean; children: ReactNode }) {
  const used = useRef(false);
  used.current ||= open;
  return used.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}
