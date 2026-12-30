import { useEffect, type RefObject } from "react";
import { useEditor } from "../../state/store.ts";
import { useTeams } from "../../state/teams.ts";
import { draftCamera } from "./followDraftModel.ts";

/** Tras tocar el lienzo, la cámara es tuya durante este rato. */
const GRACE_MS = 4000;
const EVERY_MS = 700;

/**
 * Seguir lo que se está dibujando: encuadra el ancho de la pieza y baja con la sección que crece. Con varios agentes a
 * la vez no persigue a ninguno: encuadra la pieza una vez. Nunca mientras usas el lienzo ni con «Seguir» apagado.
 */
export function useFollowDraft(viewportRef: RefObject<HTMLDivElement | null>, lastUser: RefObject<number>) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let anim = 0;
    let framed = "";
    const run = () => {
      timer = undefined;
      const s = useEditor.getState();
      const vp = viewportRef.current;
      if (!vp || !s.draftView || !s.follow || useTeams.getState().following || Date.now() - lastUser.current < GRACE_MS) return;
      const { ghosts } = s.draftView;
      let tip: HTMLElement | undefined;
      for (const el of vp.querySelectorAll<HTMLElement>("[data-jav-world] [data-jav-id]")) if (ghosts.has(el.dataset.javId!)) tip = el;
      if (!tip) return;
      const path: HTMLElement[] = [];
      for (let el: HTMLElement | null = tip; el; el = el.parentElement?.closest<HTMLElement>("[data-jav-id]") ?? null) path.unshift(el);
      const root = path[0]!;
      const several = new Set(ghosts.values()).size > 1;
      if (several && framed === root.dataset.javId) return;
      framed = root.dataset.javId!;
      const box = vp.getBoundingClientRect();
      const rect = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return { x: r.x - box.x, y: r.y - box.y, w: r.width, h: r.height };
      };
      // La sección que crece: el hijo de la raíz (o la propia raíz mientras no tenga).
      const from = s.camera;
      const target = draftCamera(from, { w: box.width, h: box.height }, rect(root), rect(several ? root : path[1] ?? root));
      if (!target) return;
      cancelAnimationFrame(anim);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return s.setCamera(target);
      const start = performance.now();
      const step = (now: number) => {
        if (Date.now() - lastUser.current < 60) return;
        const p = Math.min(1, (now - start) / 520);
        const e = 1 - (1 - p) ** 3;
        useEditor.getState().setCamera({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, zoom: from.zoom + (target.zoom - from.zoom) * e });
        if (p < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    };
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.draftView === prev.draftView) return;
      if (s.draftView) timer ??= setTimeout(run, EVERY_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
      cancelAnimationFrame(anim);
    };
  }, [viewportRef, lastUser]);
}
