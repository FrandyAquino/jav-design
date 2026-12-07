import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { JavNode } from "../../../../core/model/types.ts";
import type { WorldBox } from "../../../lib/canvasMount.ts";
import { releaseCanvas } from "../../../services/rasterize.ts";
import { rasterWorldRegion } from "../../../services/screenshot.ts";
import { useResponsive } from "../../../state/responsive.ts";
import { useEditor } from "../../../state/store.ts";
import { measureRoot } from "../cullMeasure.ts";
import { nodesById, rootIdOf, rootIndex } from "../cullModel.ts";
import { batches, LOD_SCALE, LOD_ZOOM, pixelDeps, pixelsValid, rootAt, unionBox, type PixelDeps } from "./lodModel.ts";

export interface Slice {
  deps: PixelDeps;
  /** Caja de pintura de la raíz en el mundo (incluye sombras y desbordes). */
  box: WorldBox;
  canvas: HTMLCanvasElement;
}

export interface LodState {
  /** LOD encendido (interruptor de comparación). */
  enabled: boolean;
  /** Zoom por debajo de `LOD_ZOOM`: lo cubierto se desmonta; por encima solo tapa lo que aún no se montó. */
  low: boolean;
  active: boolean;
  /** Raíces que se pintan desde su mapa de bits (su DOM puede desmontarse). */
  covered: ReadonlySet<string>;
  slices: ReadonlyMap<string, Slice>;
  /** Raíz bajo el puntero en el mapa de bits: se monta para que el hit-test del DOM funcione como siempre. */
  hover: string | null;
  /** Sube cuando cambia algún mapa de bits. */
  version: number;
}

/** Interruptor de comparación: `localStorage["jav.lod"] = "off"` apaga el LOD (mismo build, A/B y fidelidad). */
function lodEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem("jav.lod") !== "off";
  } catch {
    return true;
  }
}

declare global {
  interface Window { __javLod?: { ready: boolean; covered: number; slices: number; batches: number; rasterMs: number; lastBatchAt: number } }
}

export function useLod(viewportRef: RefObject<HTMLDivElement | null>, roots: readonly JavNode[]): LodState {
  const enabled = useMemo(lodEnabled, []);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const low = useEditor((s) => s.camera.zoom < LOD_ZOOM);
  const patches = useEditor((s) => s.patches);
  const editingText = useEditor((s) => s.editingText);
  const cropId = useEditor((s) => s.crop?.id ?? null);
  const pathEditId = useEditor((s) => s.pathEdit?.id ?? null);
  const previewRoot = useResponsive((s) => (s.preview && s.preview.docId === docId ? s.preview.rootId : null));
  const slices = useRef(new Map<string, Slice>());
  const [version, setVersion] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const active = enabled && low;

  const byId = useMemo(() => (doc ? nodesById(doc) : new Map<string, JavNode>()), [doc]);
  const rootOf = useMemo(() => rootIndex(roots), [roots]);

  // Raíces cuyo DOM pinta distinto del documento (gesto, edición, recorte, vista previa): nunca desde el mapa de bits.
  const dirty = useMemo(() => {
    const out = new Set<string>();
    const add = (id: string | null | undefined) => {
      const r = id ? rootIdOf(rootOf, id) : undefined;
      if (r) out.add(r);
    };
    Object.keys(patches).forEach(add);
    add(editingText);
    add(cropId);
    add(pathEditId);
    if (previewRoot) out.add(previewRoot);
    return out;
  }, [rootOf, patches, editingText, cropId, pathEditId, previewRoot]);

  const covered = useMemo((): ReadonlySet<string> => {
    const out = new Set<string>();
    if (!enabled || !doc || !slices.current.size) return out;
    for (const r of roots) {
      const s = slices.current.get(r.id);
      if (s && !dirty.has(r.id) && pixelsValid(s.deps, doc, r, byId)) out.add(r.id);
    }
    return out;
    // `version` invalida cuando cambia la caché (es un ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, doc, roots, byId, dirty, version]);

  const latest = useRef({ doc, roots, byId, dirty, covered, active });
  latest.current = { doc, roots, byId, dirty, covered, active };

  // Una fuente que termina de cargar cambia los textos: todo se vuelve a rasterizar.
  useEffect(() => {
    if (typeof document === "undefined" || !document.fonts) return;
    const onDone = () => {
      for (const s of slices.current.values()) releaseCanvas(s.canvas);
      slices.current.clear();
      setVersion((v) => v + 1);
    };
    document.fonts.addEventListener("loadingdone", onDone);
    return () => document.fonts.removeEventListener("loadingdone", onDone);
  }, []);

  // Fuera del documento (otra página, borradas): se sueltan.
  useEffect(() => {
    if (slices.current.size <= roots.length) return;
    const ids = new Set(roots.map((r) => r.id));
    for (const [id, s] of slices.current) if (!ids.has(id)) { releaseCanvas(s.canvas); slices.current.delete(id); }
  }, [roots]);

  // Constructor: en huecos libres, rasteriza por lotes lo montado sin mapa de bits vigente.
  const busy = useRef(false);
  useEffect(() => {
    if (!active || busy.current) return;
    let cancelled = false;
    const controller = new AbortController();
    const run = async () => {
      const vp = viewportRef.current;
      const world = vp?.querySelector<HTMLElement>("[data-jav-world]");
      const { doc, roots, byId, dirty, covered } = latest.current;
      if (!world || !doc || cancelled || !latest.current.active) return;
      if (typeof document !== "undefined" && document.fonts && document.fonts.status !== "loaded") return void setTimeout(() => !cancelled && setVersion((v) => v + 1), 200);
      const zoom = useEditor.getState().camera.zoom || 1;
      const worldRect = world.getBoundingClientRect();
      const byRoot = new Map(roots.map((r) => [r.id, r]));
      const todo: { root: JavNode; box: WorldBox }[] = [];
      for (const el of world.children) {
        const id = (el as HTMLElement).getAttribute?.("data-jav-id");
        const root = id ? byRoot.get(id) : undefined;
        if (!root || !(el instanceof HTMLElement) || covered.has(root.id) || dirty.has(root.id)) continue;
        const m = measureRoot(el, worldRect, zoom);
        if (m.pending || m.keep || m.bounds === "empty" || !Number.isFinite(m.bounds.w) || !Number.isFinite(m.bounds.h)) continue;
        todo.push({ root, box: m.bounds });
      }
      if (!todo.length) {
        window.__javLod = { ...(window.__javLod ?? { batches: 0, rasterMs: 0, lastBatchAt: 0, slices: 0, covered: 0 }), ready: true, covered: covered.size, slices: slices.current.size };
        return;
      }
      const batch = batches(todo)[0]!;
      const region = unionBox(batch.map((b) => b.box))!;
      busy.current = true;
      const t0 = performance.now();
      try {
        const { canvas, scale } = await rasterWorldRegion(region, LOD_SCALE, controller.signal);
        const nowById = new Map(latest.current.roots.map((r) => [r.id, r]));
        for (const { root, box } of batch) {
          // Cambió durante el rasterizado: estos píxeles ya no valen.
          if (nowById.get(root.id) !== root) continue;
          const w = Math.max(1, Math.round(box.w * scale)), h = Math.max(1, Math.round(box.h * scale));
          const slice = document.createElement("canvas");
          slice.width = w;
          slice.height = h;
          slice.getContext("2d")!.drawImage(canvas, (box.x - region.x) * scale, (box.y - region.y) * scale, box.w * scale, box.h * scale, 0, 0, w, h);
          const prev = slices.current.get(root.id);
          if (prev) releaseCanvas(prev.canvas);
          slices.current.set(root.id, { deps: pixelDeps(doc, root, byId), box, canvas: slice });
        }
        releaseCanvas(canvas);
        const stats = window.__javLod ?? { ready: false, covered: 0, slices: 0, batches: 0, rasterMs: 0, lastBatchAt: 0 };
        window.__javLod = { ...stats, ready: false, slices: slices.current.size, batches: stats.batches + 1, rasterMs: stats.rasterMs + performance.now() - t0, lastBatchAt: performance.now() };
      } catch (error) {
        if (!controller.signal.aborted) console.warn("[lod] rasterizado fallido", error);
      } finally {
        busy.current = false;
      }
      // También si el efecto ya se limpió: el siguiente lote lo programa la nueva ejecución.
      setVersion((v) => v + 1);
    };
    const handle = typeof requestIdleCallback === "function" ? requestIdleCallback(() => void run(), { timeout: 100 }) : setTimeout(() => void run(), 16);
    return () => {
      cancelled = true;
      if (typeof requestIdleCallback === "function") cancelIdleCallback(handle as number);
      else clearTimeout(handle as ReturnType<typeof setTimeout>);
      if (!busy.current) controller.abort();
    };
  }, [active, version, doc, roots, dirty, viewportRef]);

  // Puntero sobre una raíz del mapa de bits: se monta (hover, clic y menú siguen yendo por el DOM).
  const hit = useMemo(() => {
    const order = roots.map((n) => n.id).filter((id) => covered.has(id));
    const boxes = new Map(order.map((id) => [id, slices.current.get(id)!.box] as const));
    return { order, boxes };
  }, [roots, covered]);
  const hitRef = useRef(hit);
  hitRef.current = hit;
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !active) {
      setHover(null);
      return;
    }
    const onMove = (e: PointerEvent) => {
      const c = useEditor.getState().camera;
      const r = vp.getBoundingClientRect();
      const x = (e.clientX - r.left - c.x) / c.zoom, y = (e.clientY - r.top - c.y) / c.zoom;
      const id = rootAt(hitRef.current.order, hitRef.current.boxes, x, y);
      setHover((h) => (h === id ? h : id));
    };
    vp.addEventListener("pointermove", onMove, { passive: true });
    return () => vp.removeEventListener("pointermove", onMove);
  }, [active, viewportRef]);

  return { enabled, low, active, covered, slices: slices.current, hover, version };
}
