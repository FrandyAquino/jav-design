import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { attachCanvas, mountRequest, overviewEnabled, publishMeasuredBoxes, reportMounted, subscribeMount, virtualizationEnabled } from "../../lib/canvasMount.ts";
import { getAssets, subscribeAssets } from "../../state/assets.ts";
import { useResponsive } from "../../state/responsive.ts";
import { useEditor } from "../../state/store.ts";
import { createGroupZonesSelector } from "./agentColors.ts";
import { LIVE_MS } from "./AgentPresence.tsx";
import { OVERVIEW_ZOOM, largePage } from "./overviewModel.ts";
import { measureRoot } from "./cullMeasure.ts";
import {
  createInteractionPins,
  createMountCandidates,
  createValidity,
  cullGeometry,
  depsFor,
  depsValid,
  INNER_MARGIN,
  interactionPinIds,
  modelPaintBounds,
  mountedRoots,
  nodesById,
  OUTER_MARGIN,
  rootIdOf,
  rootIndex,
  viewBox,
  type CacheEntry,
  type NodeLookup,
  type PaintBounds,
} from "./cullModel.ts";

/** Caja exacta del modelo por objeto nodo: el mismo nodo da siempre la misma caja. */
const modelCache = new WeakMap<JavNode, PaintBounds | null>();
const modelBoundsOf = (n: JavNode) => {
  if (!modelCache.has(n)) modelCache.set(n, modelPaintBounds(n));
  return modelCache.get(n)!;
};

/** ¿Han cargado ya las fuentes pedidas? Mientras cargan, lo medido puede cambiar: no se desmonta nada medido. */
const fontsSettled = () => typeof document === "undefined" || !document.fonts || document.fonts.status === "loaded";

/**
 * Raíces de la página que se montan (Sprint 7 · requisito 8). `null` = todas (culling apagado). Las montadas sin
 * caja válida se miden tras pintar; las fijadas por una interacción, la presencia o una captura no se desmontan.
 */
export function useRootCulling(viewportRef: RefObject<HTMLDivElement | null>, roots: readonly JavNode[], allowOverview: boolean, marqueeScope?: string | null) {
  const enabled = useMemo(virtualizationEnabled, []);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  const camera = useEditor((s) => s.camera);
  const editingText = useEditor((s) => s.editingText);
  const cropId = useEditor((s) => s.crop?.id ?? null);
  const pathEditId = useEditor((s) => s.pathEdit?.id ?? null);
  const patches = useEditor((s) => s.patches);
  const presence = useEditor((s) => s.presence);
  // La vista previa responsive pinta otro árbol para esa raíz: ni se desmonta ni se mide como si fuera el documento.
  const previewRoot = useResponsive((s) => (s.preview && s.preview.docId === docId ? s.preview.rootId : null));
  const selectZones = useMemo(createGroupZonesSelector, []);
  const zones = useEditor(selectZones);
  const request = useSyncExternalStore(subscribeMount, mountRequest);
  const assets = useSyncExternalStore(subscribeAssets, getAssets);
  const [size, setSize] = useState<{ w: number; h: number; docId: string; pageId: string } | null>(null);
  const [settled, setSettled] = useState(fontsSettled);
  // Cambia cuando se mide algo o caduca una caja: vuelve a decidir.
  const [tick, setTick] = useState(0);
  // La presencia de un agente fija su raíz mientras se pinta (LIVE_MS desde su última llamada); luego caduca.
  const [presenceClock, setPresenceClock] = useState(() => Date.now());
  const cache = useRef(new Map<string, CacheEntry>());
  // Sube con cada `set`/`delete` de la caché: invalida el cálculo memoizado de raíces sin medida vigente.
  const cacheVersion = useRef(0);
  const invalidRoots = useMemo(createValidity, []);
  const previous = useRef<ReadonlySet<string>>(new Set());

  useLayoutEffect(() => attachCanvas(), []);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const read = () => {
      const w = vp.clientWidth, h = vp.clientHeight;
      setSize(s => s?.docId === docId && s.pageId === pageId && s.w === w && s.h === h ? s : { w, h, docId, pageId });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [viewportRef, docId, pageId]);

  // Una fuente que carga cambia el ancho de los textos que la usan: sus cajas caducan (y se vuelven a medir).
  useLayoutEffect(() => {
    if (typeof document === "undefined" || !document.fonts) return;
    const onDone = (e: Event) => {
      const loaded = new Set(((e as FontFaceSetLoadEvent).fontfaces ?? []).map((f) => f.family.replace(/^["']|["']$/g, "").toLowerCase()));
      let changed = false;
      for (const [id, entry] of cache.current) {
        if ([...entry.families].some((f) => loaded.has(f))) {
          cache.current.delete(id);
          changed = true;
        }
      }
      if (changed) {
        cacheVersion.current++;
        setTick((t) => t + 1);
      }
      setSettled(fontsSettled());
    };
    const onState = () => setSettled(fontsSettled());
    document.fonts.addEventListener("loadingdone", onDone);
    document.fonts.addEventListener("loadingerror", onState);
    document.fonts.addEventListener("loading", onState);
    void document.fonts.ready.then(onState);
    return () => {
      document.fonts.removeEventListener("loadingdone", onDone);
      document.fonts.removeEventListener("loadingerror", onState);
      document.fonts.removeEventListener("loading", onState);
    };
  }, []);

  const byId = useMemo((): NodeLookup => (doc ? nodesById(doc) : new Map()), [doc]);
  const rootOf = useMemo(() => rootIndex(roots), [roots]);

  // Raíces que una edición, la presencia, un trabajo de assets o una medida puntual necesitan en el DOM. La selección
  // y el hover van aparte (`interactionKey`, abajo): solo cuentan las que no se montarían solas.
  const basePinned = useMemo(() => {
    const out = new Set<string>();
    const add = (id: string | null | undefined) => {
      const r = id ? rootIdOf(rootOf, id) : undefined;
      if (r) out.add(r);
    };
    // Al retraer el recuadro la selección puede quedar vacía mientras el gesto sigue midiendo hermanos.
    add(marqueeScope);
    add(editingText);
    add(cropId);
    add(pathEditId);
    Object.keys(patches).forEach(add);
    for (const p of Object.values(presence)) if (p.docId === docId && presenceClock - p.at < LIVE_MS) p.nodeIds.forEach(add);
    for (const z of zones) add(z.zoneId);
    for (const j of assets.jobs) {
      if (j.docId !== docId) continue;
      add(j.targetId);
      add(j.parentId);
    }
    request.ids.forEach(add);
    return out;
  }, [rootOf, marqueeScope, editingText, cropId, pathEditId, patches, presence, presenceClock, zones, docId, assets, request]);

  // Reloj de la presencia: avanza cuando caduca la próxima viva (una nueva llega con `at` posterior: ya está viva).
  useLayoutEffect(() => {
    const due = Object.values(presence).map((p) => p.at + LIVE_MS).filter((t) => t > presenceClock);
    if (!due.length) return;
    const timer = setTimeout(() => setPresenceClock(Date.now()), Math.max(0, Math.min(...due) - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [presence, presenceClock]);

  // Las dependencias geométricas no cambian con la cámara ni el hover. Validarlas una vez por revisión/medida.
  const geometry = useMemo(() => {
    if (!enabled || !doc) return { bounds: new Map<string, PaintBounds>(), keep: new Set<string>(), boxes: new Map() };
    return cullGeometry({
      roots, doc, byId, cache: cache.current, settled, modelBounds: modelBoundsOf,
      live: previewRoot ? new Set([previewRoot]) : undefined,
    });
    // `tick` invalida el resultado cuando cambia la caché (es un ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, doc, roots, byId, settled, tick, previewRoot]);

  const inner = useMemo(() => viewBox(camera, size?.w ?? 0, size?.h ?? 0, INNER_MARGIN), [camera, size]);
  const detailEnabled = useMemo(overviewEnabled, []);
  const overview = enabled && detailEnabled && allowOverview && camera.zoom <= OVERVIEW_ZOOM &&
    !request.full && request.regions.length === 0;
  // Con detalle normal ni hover ni selección de una raíz ya visible cambian el montaje (F6).
  const interactionPins = useMemo(() => createInteractionPins(overview), [overview]);
  const interactionKey = useEditor((s) => (enabled && doc ? interactionPins(s.selection, s.hover, rootOf, geometry.bounds, geometry.keep, inner) : ""));
  const pinned = useMemo(() => {
    const ids = interactionPinIds(interactionKey);
    return ids.length ? new Set([...basePinned, ...ids]) : basePinned;
  }, [basePinned, interactionKey]);

  const candidatesFor = useMemo(createMountCandidates, [roots]);
  const { mounted, candidates } = useMemo(() => {
    if (!enabled || !doc || request.full) return { mounted: null, candidates: roots };
    // El layout effect mide antes de la primera pintura. No montar miles de raíces de paso
    // cuando todavía no hay tamaño. Una solicitud explícita sí debe resolverse en este commit.
    const first = !size || size.docId !== docId || size.pageId !== pageId;
    if (first && detailEnabled && typeof window !== "undefined" && largePage(roots) && !request.ids.size && !request.regions.length) return { mounted: pinned, candidates: roots };
    if (!size || !size.w || !size.h) return { mounted: null, candidates: roots };
    const input = {
      roots, bounds: geometry.bounds, keep: geometry.keep, pinned, inner,
      outer: viewBox(camera, size.w, size.h, OUTER_MARGIN),
      regions: request.regions,
      previous: previous.current,
    };
    const candidates = candidatesFor(input);
    return { mounted: mountedRoots({ ...input, roots: candidates }), candidates };
  }, [enabled, detailEnabled, doc, docId, pageId, roots, geometry, pinned, inner, camera, size, request, candidatesFor]);

  // Lo último pintado: la medida diferida lee esto, nunca el estado de un render todavía sin confirmar.
  const latest = useRef({ doc, roots, byId, rootOf, patches, previewRoot });
  const pendingMeasure = useRef<(() => void) | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => () => {
    pendingMeasure.current?.();
    if (retry.current) clearTimeout(retry.current);
  }, []);

  /*
   * Medir una raíz lee la caja de cada elemento (~2.000 `getBoundingClientRect` en una página real) y fuerza layout.
   * Dentro del commit, eso alargaba el frame de cada lote de un agente (plan de rendimiento 2026-11-28 · C5).
   * Se mide en un hueco libre tras pintar; mientras tanto la raíz sin caja válida sigue montada (no se pierde nada).
   */
  const measureLater = () => {
    if (pendingMeasure.current) return;
    const run = () => {
      pendingMeasure.current = null;
      const vp = viewportRef.current;
      const world = vp?.querySelector<HTMLElement>("[data-jav-world]");
      const { doc, roots, byId, rootOf, patches, previewRoot } = latest.current;
      if (!doc || !world) return;
      const zoom = useEditor.getState().camera.zoom || 1;
      let worldRect: DOMRect | null = null;
      let measured = false;
      let pending = false;
      const byRoot = new Map(roots.map((r) => [r.id, r]));
      for (const el of world.children) {
        const id = (el as HTMLElement).getAttribute?.("data-jav-id");
        const root = id ? byRoot.get(id) : undefined;
        if (!root || !(el instanceof HTMLElement) || root.id === previewRoot) continue;
        const entry = cache.current.get(root.id);
        if (entry && depsValid(entry.deps, doc, root, byId)) continue;
        // Con patches (arrastre en curso) la caja no es la del documento: se mide al soltar.
        if (useEditor.getState().patches !== patches || Object.keys(patches).some((p) => rootIdOf(rootOf, p) === root.id)) continue;
        worldRect ??= world.getBoundingClientRect();
        const m = measureRoot(el, worldRect, zoom);
        // Con imágenes cargando, la caja puede crecer todavía: no se guarda y se vuelve a intentar.
        if (m.pending) {
          pending = true;
          continue;
        }
        cache.current.set(root.id, { deps: depsFor(doc, root, byId), bounds: m.bounds, box: m.box, families: m.families, keep: m.keep });
        cacheVersion.current++;
        measured = true;
      }
      // Raíces que ya no están en la página: fuera de la caché.
      if (cache.current.size > roots.length * 2) {
        for (const id of cache.current.keys()) if (!byRoot.has(id)) cache.current.delete(id);
        cacheVersion.current++;
      }
      if (measured) setTick((t) => t + 1);
      if (pending) retry.current ??= setTimeout(() => {
        retry.current = null;
        setTick((t) => t + 1);
      }, 500);
    };
    if (typeof requestIdleCallback === "function") {
      const handle = requestIdleCallback(run, { timeout: 250 });
      pendingMeasure.current = () => cancelIdleCallback(handle);
    } else {
      const handle = setTimeout(run, 50);
      pendingMeasure.current = () => clearTimeout(handle);
    }
  };

  // Tras pintar: se programan las medidas de las montadas sin caja válida y se confirma la petición de montaje.
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const world = vp?.querySelector<HTMLElement>("[data-jav-world]");
    // Antes de confirmar materialización: capturas y medidas necesitan layout completo, incluso fuera de pantalla.
    world?.toggleAttribute('data-jav-containment', enabled && !request.full && !request.ids.size && !request.regions.length && !Object.keys(patches).length && !editingText && !cropId && !pathEditId);
    previous.current = mounted ?? new Set(roots.map((r) => r.id));
    latest.current = { doc, roots, byId, rootOf, patches, previewRoot };
    publishMeasuredBoxes(geometry.boxes);
    if (enabled && doc && world) {
      // Mismo criterio que antes (montada, sin medida vigente, no es la vista previa), sin revalidar en cada frame.
      const invalid = invalidRoots(doc, roots, byId, cache.current, cacheVersion.current);
      const candidates = mounted === null || invalid.size < mounted.size ? invalid : mounted;
      let stale = false;
      for (const id of candidates) {
        if (id !== previewRoot && invalid.has(id) && (mounted === null || mounted.has(id))) {
          stale = true;
          break;
        }
      }
      if (stale) measureLater();
    }
    reportMounted(request.version);
  });

  return { mounted, candidates, overview, pinned };
}
