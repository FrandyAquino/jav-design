import { Suspense, lazy, useRef } from "react";
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx";
import { useCapturePresentation } from "./useCapturePresentation.ts";

// Los controles del navegador pesan y casi ninguna sesión los abre: se piden la primera vez que hacen falta.
const FloatingBar = lazy(() => import("./CaptureBar.tsx").then((m) => ({ default: m.CaptureFloatingBar })));
const ViewSlot = lazy(() => import("./CaptureViewSlot.tsx").then((m) => ({ default: m.CaptureViewSlot })));

/**
 * Barra flotante de captura. Con la vista integrada, o mientras el escritorio la prepara, los controles viven en el
 * panel lateral: la flotante solo se pinta con Chrome externo confirmado, navegador cerrado o error.
 */
export function CaptureBar() {
  return useCapturePresentation() === "floating" ? <ErrorBoundary part="el navegador de captura" resetKey="floating" toast><Suspense fallback={null}><FloatingBar /></Suspense></ErrorBoundary> : null;
}

/** Zona de la vista integrada. Tras la primera apertura queda montada: ella misma repone su tamaño al cerrarse. */
export function CaptureView() {
  const presentation = useCapturePresentation();
  const used = useRef(false);
  if (presentation === "docked" || presentation === "preparing") used.current = true;
  return used.current ? <ErrorBoundary part="el navegador de captura" resetKey={presentation} toast><Suspense fallback={null}><ViewSlot /></Suspense></ErrorBoundary> : null;
}
