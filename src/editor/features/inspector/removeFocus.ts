import { useEffect, useRef, useState } from "react";

/** Destino del foco tras quitar una fila: la misma posición (la siguiente sube a ella), la anterior o «Añadir». */
export type RemoveFocus = { kind: "row"; index: number } | { kind: "add" };

/**
 * `removed` es el índice quitado y `length` el número de filas ANTES de quitar. Sin esto el botón enfocado se
 * desmonta, el foco cae en `<body>` y la tecla siguiente va a los atajos del lienzo (mover o borrar la capa).
 */
export function focusAfterRemove(removed: number, length: number): RemoveFocus {
  const left = length - 1;
  if (left <= 0) return { kind: "add" };
  return { kind: "row", index: Math.min(Math.max(removed, 0), left - 1) };
}

/** Atributos que localizan el destino dentro de la sección: fila (`data-focus-row`), su control y «Añadir». */
export const FOCUS_ROW = "data-focus-row";
export const FOCUS_REMOVE = "data-focus-remove";
export const FOCUS_ADD = "data-focus-add";

/**
 * Recupera el foco cuando llega el documento con la fila quitada (`dep` cambia). La sección se fija al armar,
 * desde el botón enfocado, porque «Añadir» vive en su cabecera y no dentro de la lista.
 */
export function useRemoveFocus(dep: unknown) {
  const pending = useRef<{ section: Element; target: RemoveFocus } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const el =
      p.target.kind === "row"
        ? p.section.querySelector<HTMLElement>(`[${FOCUS_ROW}="${p.target.index}"] [${FOCUS_REMOVE}]`)
        : p.section.querySelector<HTMLElement>(`[${FOCUS_ADD}]`);
    (el ?? p.section.querySelector<HTMLElement>(".jav-section-toggle"))?.focus();
  }, [dep]);
  const arm = (removed: number, length: number, message: string) => {
    const section = document.activeElement?.closest(".jav-panel-section");
    if (section) pending.current = { section, target: focusAfterRemove(removed, length) };
    setAnnouncement(message);
  };
  return { arm, announcement };
}
