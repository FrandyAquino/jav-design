import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { MousePointerClick } from "lucide-react";
import type { Interaction } from "../../../core/model/interactiveStates.ts";
import { activePrototypeFrame, prototypeHotspots, type PrototypeLink } from "../../../core/model/prototype.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { layerName, pageRoots } from "../../lib/doc.ts";
import { nodeEl } from "../../lib/dom.ts";
import { stopLiveFrame, useCanvasLive } from "../../state/canvasLive.ts";
import { openCanvasLink } from "../../state/interactActions.ts";
import { loadCamera, saveCamera, useEditor } from "../../state/store.ts";
import { installInteractiveEvents } from "../prototype/interactiveEvents.ts";
import { interactiveFrame } from "../prototype/interactiveRender.ts";
import { PrototypeSession } from "../prototype/prototypeSession.ts";
import { linkAction } from "./interactModel.ts";
import { LIVE_INSETS, liveEntry, liveExitCamera, passesLiveKey, scrollOwner, type Rect } from "./liveFrameModel.ts";
import { NodeView } from "./NodeView.tsx";
import { normalizeDelta } from "./wheelModel.ts";

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Caja del frame en el mundo: la medida real (hug, auto layout) o, si está desmontado, la del documento. */
function frameRect(node: JavNode): Rect {
  const el = nodeEl(node.id);
  if (el) return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  return { x: num(node.x, 0), y: num(node.y, 0), w: num(node.width, 390), h: num(node.height, 844) };
}

/**
 * Frame vivo (Interactuar en el sitio): una copia interactiva del frame raíz encima del lienzo, con la misma cámara.
 * La rueda desplaza su contenido de verdad (un frame más alto que la pantalla se convierte en una ventana del alto
 * visible), las instancias con estados reaccionan a hover/pressed/foco y los enlaces de prototipo (clic, hover,
 * tras un tiempo) navegan dentro de la ventana. El frame original se oculta mientras tanto. ⌘ + rueda o pellizco
 * siguen haciendo zoom del lienzo; Esc o un clic fuera salen. Nunca escribe en el documento.
 */
export default function LiveFrame({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const live = useCanvasLive((s) => s.live);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  const root = useMemo(() => (doc && live ? pageRoots(doc, pageId).find((n) => n.id === live.rootId) : undefined), [doc, live, pageId]);
  const valid = !!live && !!doc && !!root && docId === live.docId && pageId === live.pageId && root.type === "frame" && root.visible !== false;

  useEffect(() => {
    if (live && !valid) stopLiveFrame();
  }, [live, valid]);

  if (!live || !valid || !doc || !root) return null;
  return <LiveWindow key={`${live.docId}:${live.rootId}`} doc={doc} root={root} viewportRef={viewportRef} />;
}

function LiveWindow({ doc, root, viewportRef }: { doc: JavDocument; root: JavNode; viewportRef: RefObject<HTMLDivElement | null> }) {
  const camera = useEditor((s) => s.camera);
  const wrap = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const scrolled = useRef({ top: 0, left: 0 });
  const [entry] = useState(() => {
    const rect = frameRect(root);
    const vp = viewportRef.current?.clientHeight ?? 800;
    const cam = useEditor.getState().camera;
    const e = liveEntry(rect, cam, vp);
    return { rect, ...e, avail: Math.max(1, (vp - LIVE_INSETS.top - LIVE_INSETS.bottom) / (cam.zoom || 1)) };
  });

  // Sesión de prototipo con el documento vigente: si cambia (un agente edita), sigue en el mismo frame si existe.
  const events = useRef<ReturnType<typeof installInteractiveEvents> | null>(null);
  const [interactions, setInteractions] = useState<ReadonlyMap<string, Interaction>>(() => new Map());
  const [, refresh] = useState(0);
  const lastBase = useRef(root.id);
  const session = useMemo(() => {
    const changed = () => { events.current?.reset(); setInteractions(new Map()); refresh((n) => n + 1); };
    const start = lastBase.current !== root.id && locate(doc, lastBase.current) ? lastBase.current : root.id;
    return new PrototypeSession(doc, start, changed);
    // Solo el documento y el frame raíz: el estado de navegación vive en la sesión.
  }, [doc, root.id]);
  lastBase.current = session.state.base;
  useEffect(() => { session.enter(); return () => session.cancel(); }, [session]);
  const base = locate(doc, session.state.base)?.node ?? root;
  const overlays = session.state.overlays.map((id) => locate(doc, id)?.node).filter((n): n is JavNode => !!n);
  const active = activePrototypeFrame(session.state);
  const projection = useMemo(() => interactiveFrame(doc, base, overlays.length ? new Map() : interactions), [doc, base, overlays.length, interactions]);

  // Tamaño real del contenido (hug, auto layout): manda la ventana.
  const content = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: entry.rect.w, h: entry.rect.h });
  useLayoutEffect(() => {
    const child = content.current?.firstElementChild as HTMLElement | null;
    if (!child) return;
    const measure = () => setSize((s) => (s.w === child.offsetWidth && s.h === child.offsetHeight ? s : { w: Math.max(1, child.offsetWidth), h: Math.max(1, child.offsetHeight) }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(child);
    return () => ro.disconnect();
  }, [base.id]);
  const windowH = Math.min(entry.avail, size.h);

  // Entrar: la cámara compensa el desplazamiento inicial (el contenido no salta). Salir: lo contrario.
  useLayoutEffect(() => {
    const s = useEditor.getState();
    if (entry.camera !== s.camera) s.setCamera(entry.camera);
    const el = scroller.current;
    if (el) {
      el.scrollTop = entry.scrollTop;
      scrolled.current = { top: el.scrollTop, left: el.scrollLeft };
      el.focus({ preventScroll: true });
    }
    return () => {
      const st = useEditor.getState();
      const { top, left } = scrolled.current;
      if (st.docId === s.docId && st.pageId === s.pageId) return st.setCamera(liveExitCamera(st.camera, top, left));
      // Ya se ve otra página: la cámara activa es la suya; se corrige la guardada de la página que se dejó.
      const kept = s.docId && s.pageId ? loadCamera(s.docId, s.pageId) : null;
      if (kept) saveCamera(s.docId!, s.pageId!, liveExitCamera(kept, top, left));
    };
  }, [entry]);
  // Otro frame del prototipo empieza arriba, como una página nueva.
  useEffect(() => {
    const el = scroller.current;
    if (el && base.id !== root.id) el.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [base.id, root.id]);

  // Rueda: desplaza el contenedor con scroll más interior que pueda moverse, 1:1 en pantalla. Si ninguno puede (o ya
  // está en su borde, pasado el impulso del trackpad), la rueda vuelve al lienzo. ⌘/pellizco siempre es zoom.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let lastScroll = -Infinity;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const { dx, dy } = normalizeDelta(e, e.shiftKey);
      const chain: HTMLElement[] = [];
      for (let n = e.target instanceof Element ? e.target : null; n && el.contains(n); n = n.parentElement) {
        if (n instanceof HTMLElement && (n === scroller.current || n.hasAttribute("data-jav-scroll"))) chain.push(n);
      }
      const i = scrollOwner(chain.map((n) => ({ left: n.scrollLeft, top: n.scrollTop, maxLeft: n.scrollWidth - n.clientWidth, maxTop: n.scrollHeight - n.clientHeight })), dx, dy);
      if (i < 0) {
        if (e.timeStamp - lastScroll < 250) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      lastScroll = e.timeStamp;
      const z = useEditor.getState().camera.zoom || 1;
      chain[i]!.scrollBy({ left: dx / z, top: dy / z, behavior: "instant" });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Teclas: Esc sale (o cierra un overlay del prototipo); el resto se queda en el frame salvo zoom y navegación.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Con el foco en un panel (escribir en el chat, el inspector…) las teclas son suyas.
      const at = e.target instanceof Element ? e.target : null;
      if (at && at !== document.body && !viewportRef.current?.contains(at) && !at.closest("[data-jav-live-bar]")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (session.state.overlays.length) session.act({ trigger: "click", action: "back" });
        else stopLiveFrame();
        return;
      }
      if (!passesLiveKey(e)) e.stopPropagation();
    };
    // Un clic en el lienzo fuera del frame vivo sale (y sigue su camino: elige lo que haya debajo).
    const vp = viewportRef.current;
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && (wrap.current?.contains(t) || t.closest("[data-jav-live-bar], [data-jav-frame-actions]"))) return;
      stopLiveFrame();
    };
    window.addEventListener("keydown", onKey, true);
    vp?.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      vp?.removeEventListener("pointerdown", onDown, true);
    };
  }, [session, viewportRef]);

  // Enlaces de prototipo del frame activo; estados interactivos de las instancias.
  const hit = (target: EventTarget | null, trigger: PrototypeLink["trigger"]) => {
    const links = new Map(prototypeHotspots(doc, activePrototypeFrame(session.state)).map((n) => [n.id, n.prototype]));
    for (let n = target instanceof Element ? target : null; n && wrap.current?.contains(n); n = n.parentElement) {
      if (n.closest('[data-active="false"]')) return null;
      const link = links.get(n.getAttribute("data-prototype-source") ?? n.getAttribute("data-jav-id") ?? "")?.find((l) => l.trigger === trigger);
      if (link) return { el: n, link };
    }
    return null;
  };
  const hitRef = useRef(hit);
  hitRef.current = hit;
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const dispose = installInteractiveEvents(el, (id, patch) => {
      setInteractions((old) => {
        const before = old.get(id) ?? {};
        if (Object.entries(patch).every(([k, v]) => before[k as keyof Interaction] === v)) return old;
        return new Map(old).set(id, { ...before, ...patch });
      });
    }, (target) => { const h = hitRef.current(target, "click"); if (h) session.act(h.link); });
    events.current = dispose;
    return () => { dispose(); events.current = null; };
    // `hit` lee la sesión y el documento vigentes en cada evento.
  }, [doc, session]);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    for (const n of el.querySelectorAll<HTMLElement>("[data-prototype-click]")) { n.removeAttribute("data-prototype-click"); n.style.cursor = ""; }
    const hot = new Set(prototypeHotspots(doc, active).filter((h) => h.prototype?.some((l) => l.trigger === "click")).map((h) => h.id));
    for (const n of el.querySelectorAll<HTMLElement>('[data-active="true"] [data-jav-id]')) {
      const id = n.dataset.prototypeSource ?? n.dataset.javId ?? "";
      if (hot.has(id)) { n.setAttribute("data-prototype-click", ""); n.style.cursor = "pointer"; }
      else if (n.hasAttribute("data-jav-href")) n.style.cursor = "pointer";
    }
    for (const n of el.querySelectorAll<HTMLElement>("[data-jav-id]")) {
      const source = projection.sourceIds.get(n.dataset.javId!);
      if (source) n.setAttribute("data-prototype-source", source);
      if (projection.interactive.has(n.dataset.javId!)) n.setAttribute("data-prototype-state", "");
      else n.removeAttribute("data-prototype-state");
    }
  });

  const zoom = camera.zoom || 1;
  const name = layerName(root);
  const hide = `[data-jav-world] > [data-jav-id="${CSS.escape(root.id)}"] { visibility: hidden !important; }`;
  return (
    <>
      <style>{hide}</style>
      <div
        data-jav-ignore=""
        data-jav-live=""
        className="absolute top-0 left-0"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${zoom})`, transformOrigin: "0 0" }}
      >
        <div
          ref={wrap}
          data-jav-live-window={root.id}
          className="absolute"
          style={{ left: entry.rect.x, top: entry.rect.y, width: size.w, height: windowH, boxShadow: `0 0 0 ${2 / zoom}px var(--color-accent)` }}
          onClick={(e) => {
            const h = hit(e.target, "click");
            if (h) { e.preventDefault(); session.act(h.link); return; }
            const href = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-jav-href]")?.dataset.javHref : undefined;
            if (href) openCanvasLink(linkAction(href));
          }}
          onPointerOver={(e) => {
            const h = hit(e.target, "hover");
            if (h && !(e.relatedTarget instanceof Node && h.el.contains(e.relatedTarget))) session.act(h.link);
          }}
        >
          <div
            ref={scroller}
            tabIndex={0}
            role="region"
            aria-label={`Frame vivo: ${name}`}
            data-active={String(!overlays.length)}
            inert={overlays.length > 0}
            onScroll={(e) => { scrolled.current = { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft }; }}
            className="absolute inset-0 overflow-auto overscroll-contain outline-none [scrollbar-width:thin]"
          >
            <div ref={content} className="relative" style={{ width: size.w, height: size.h }}>
              <NodeView node={{ ...projection.node, x: 0, y: 0 }} parentLayout="root" />
            </div>
          </div>
          {overlays.map((n, i) => (
            <OverlayLayer key={`${i}:${n.id}`} doc={doc} node={n} active={i === overlays.length - 1} interactions={interactions} />
          ))}
        </div>
      </div>
      <LiveBar name={name} />
    </>
  );
}

/** Overlay del prototipo: centrado en la ventana, sobre un velo; solo el de encima recibe eventos. */
function OverlayLayer({ doc, node, active, interactions }: { doc: JavDocument; node: JavNode; active: boolean; interactions: ReadonlyMap<string, Interaction> }) {
  const projection = interactiveFrame(doc, node, active ? interactions : new Map());
  return (
    <div data-active={String(active)} inert={!active} className="absolute inset-0 grid place-items-center overflow-hidden bg-black/50">
      <div className="relative" style={{ width: num(node.width, 320), height: num(node.height, 240) }}>
        <NodeView node={{ ...projection.node, x: 0, y: 0 }} parentLayout="root" />
      </div>
    </div>
  );
}

const ANNOUNCE = "Frame vivo. La rueda desplaza su contenido; Esc o un clic fuera para salir.";

/** Barra del frame vivo: dice qué frame está activo y cómo salir (como la de Interactuar). */
function LiveBar({ name }: { name: string }) {
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnnounce(ANNOUNCE));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    // Abajo: arriba están las etiquetas fijadas al borde del lienzo (y el aviso sin conexión).
    <div className="@container pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
      <div
        data-jav-ignore=""
        data-jav-live-bar=""
        role="group"
        aria-label="Frame vivo"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <MousePointerClick size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="max-w-[220px] shrink truncate text-[12px] font-medium text-fg">{name}</span>
        <span className="hidden min-w-0 truncate text-[11px] text-muted @[420px]:inline">Esc para salir</span>
        <button
          type="button"
          onClick={stopLiveFrame}
          aria-keyshortcuts="Escape"
          data-tip="Volver a editar"
          className="h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi active:bg-panel-hi motion-reduce:transition-none"
        >
          Salir
        </button>
        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}
