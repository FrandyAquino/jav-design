import type { Interaction } from "../../../core/model/interactiveStates.ts";
import { interactiveFrame } from "./interactiveRender.ts";
import { installInteractiveEvents } from "./interactiveEvents.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { activePrototypeFrame, prototypeHotspots, type PrototypeLink } from "../../../core/model/prototype.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import surface from "../../ui/toolSurface.module.css";
import { NodeView } from "../canvas/NodeView.tsx";
import { PrototypeSession } from "./prototypeSession.ts";
import { fitPrototypeFrame } from "./prototypeFit.ts";

export default function PrototypePlayer({ doc, start, close }: { doc: JavDocument; start: string; close: () => void }) {
  const events = useRef<ReturnType<typeof installInteractiveEvents> | null>(null);
  const [interactions, setInteractions] = useState<ReadonlyMap<string, Interaction>>(() => new Map());
  const [, refresh] = useState(0), [notice, setNotice] = useState("");
  const [session] = useState(() => new PrototypeSession(doc, start, () => { events.current?.reset(); setInteractions(new Map()); refresh((n) => n + 1); }));
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 800, height: 600 });
  const active = activePrototypeFrame(session.state);
  useEffect(() => { session.enter(); return () => session.cancel(); }, [session]);
  useEffect(() => {
    const el = stage.current!;
    const observer = new ResizeObserver(() => setView({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = root.current!;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        // Let the browser leave fullscreen first; the next Escape handles overlay/session.
        if (document.fullscreenElement === el) return;
        e.preventDefault();
        if (session.state.overlays.length) session.act({ trigger: "click", action: "back" }); else close();
      }
      if (e.key === "Tab") {
        const all = [...el.querySelectorAll<HTMLElement>('button,[data-prototype-click],[data-prototype-state]')].filter((n) => !n.closest('[inert]'));
        const i = all.indexOf(document.activeElement as HTMLElement);
        if (all.length && (i < 0 || (e.shiftKey && i <= 0) || (!e.shiftKey && i === all.length - 1))) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
      }
    };
    window.addEventListener("keydown", key, true);
    el.querySelector<HTMLElement>("button")?.focus();
    return () => {
      window.removeEventListener("keydown", key, true);
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
    };
  }, [session, close]);
  useEffect(() => {
    const el = stage.current!;
    const hotspots = prototypeHotspots(doc, active);
    for (const n of el.querySelectorAll<HTMLElement>('[data-prototype-click]')) { n.removeAttribute('data-prototype-click'); n.removeAttribute('role'); n.removeAttribute('tabindex'); }
    for (const h of hotspots) {
      if (!h.prototype?.some((l) => l.trigger === "click")) continue;
      const node = [...el.querySelectorAll<HTMLElement>('[data-active="true"] [data-jav-id]')].find((n) => (n.dataset.prototypeSource ?? n.dataset.javId) === h.id);
      if (node) { node.tabIndex = 0; node.setAttribute('role', 'button'); node.setAttribute('aria-label', h.name ?? "Activar enlace"); node.setAttribute('data-prototype-click', ''); node.style.cursor = 'pointer'; }
    }
    (el.querySelector<HTMLElement>('[data-active="true"] [data-prototype-click]') ?? root.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    const focused = el.ownerDocument.activeElement as HTMLElement | null;
    if (focused?.hasAttribute('data-prototype-state') && el.contains(focused)) {
      const id = focused.dataset.javId!;
      setInteractions(old => old.get(id)?.focus ? old : new Map(old).set(id, { ...old.get(id), focus: true }));
    }
  }, [doc, active, session.state]);
  const hit = (target: EventTarget | null, trigger: PrototypeLink["trigger"]) => {
    let el = target instanceof Element ? target : null;
    const links = new Map(prototypeHotspots(doc, activePrototypeFrame(session.state)).map((n) => [n.id, n.prototype]));
    while (el && stage.current?.contains(el)) {
      if (el.closest('[data-active="false"]')) return null;
      const link = links.get(el.getAttribute("data-prototype-source") ?? el.getAttribute("data-jav-id") ?? "")?.find((l) => l.trigger === trigger);
      if (link) return { el, link };
      el = el.parentElement;
    }
    return null;
  };
  useEffect(() => {
    const dispose = installInteractiveEvents(stage.current!, (id, patch) => {
    setInteractions(old => {
      const before = old.get(id) ?? {};
      if (Object.entries(patch).every(([k,v]) => before[k as keyof Interaction] === v)) return old;
      return new Map(old).set(id, { ...before, ...patch });
    });
    }, target => { const h = hit(target, "click"); if (h) session.act(h.link); });
    events.current = dispose;
    return () => { dispose(); events.current = null; };
  }, [doc, session]);
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch { setNotice("Pantalla completa no disponible. Puedes reintentar."); }
  };
  const ids = [session.state.base, ...session.state.overlays];
  return <div ref={root} role="dialog" aria-modal="true" aria-label="Reproducir prototipo" className="fixed inset-0 z-[100] flex flex-col bg-neutral-950 text-white">
    <style>{'[data-prototype-state]:focus{outline:3px solid #38bdf8!important;outline-offset:3px}'}</style>
    <nav aria-label="Controles de prototipo" className={`${surface.surface} flex flex-wrap items-center gap-2 bg-neutral-900 px-4 py-2.5 text-[12px]`}>
      <button onClick={() => session.act({ trigger: "click", action: "back" })}>Volver</button>
      <button onClick={() => session.restart()}>Reiniciar</button>
      <button onClick={fullscreen}>Pantalla completa</button><span role="status" className="min-w-0 flex-1 px-2 text-neutral-400">{notice}</span>
      <button onClick={close}>Salir</button>
    </nav>
    <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden" onClick={(e) => { e.preventDefault(); const h = hit(e.target, "click"); if (h) session.act(h.link); }}
      onPointerOver={(e) => { const h = hit(e.target, "hover"); if (h && !(e.relatedTarget instanceof Node && h.el.contains(e.relatedTarget))) session.act(h.link); }}>
      {ids.map((id, index) => <PrototypeLayer key={`${index}:${id}`} node={locate(doc, id)!.node} view={view} overlay={index > 0} active={index === ids.length - 1} doc={doc} interactions={interactions} />)}
    </div>
  </div>;
}


/** Measure the real renderer, including hug/auto-layout, instead of approximating its geometry. */
function PrototypeLayer({ node, view, overlay, active, doc, interactions }: { node: JavNode; view: { width: number; height: number }; overlay: boolean; active: boolean; doc: JavDocument; interactions: ReadonlyMap<string, Interaction> }) {
  const box = useRef<HTMLDivElement>(null);
  const projection = interactiveFrame(doc, node, active ? interactions : new Map());
  useLayoutEffect(() => {
    for (const el of box.current?.querySelectorAll<HTMLElement>('[data-jav-id]') ?? []) {
      const sourceId = projection.sourceIds.get(el.dataset.javId!);
      if (sourceId) el.setAttribute('data-prototype-source',sourceId); else el.removeAttribute('data-prototype-source');
      if (active && projection.interactive.has(el.dataset.javId!)) {
        el.setAttribute('data-prototype-state', ''); el.tabIndex = 0; el.setAttribute('role', 'button');
        el.setAttribute('aria-label', el.textContent?.trim() || 'Componente interactivo');
      } else if (el.hasAttribute('data-prototype-state')) { el.removeAttribute('data-prototype-state'); el.removeAttribute('tabindex'); }
    }
    // Cambiar el tipo de renderer (frame/icono) sustituye el host DOM.
    // Solo se restaura un host enfocado perdido; el repintado habitual conserva su foco.
    if (active && document.activeElement === document.body) {
      const focused = [...interactions].find(([, state]) => state.focus)?.[0];
      if (focused) [...box.current?.querySelectorAll<HTMLElement>('[data-prototype-state]') ?? []].find(el => el.dataset.javId === focused)?.focus({ preventScroll: true });
    }
  });
  const [size, setSize] = useState({ width: typeof node.width === "number" ? node.width : 800, height: typeof node.height === "number" ? node.height : 600 });
  useLayoutEffect(() => {
    const child = box.current?.firstElementChild as HTMLElement | null;
    if (!child) return;
    const measure = () => {
      const width = Math.max(1, node.width === "fill" ? view.width : child.offsetWidth), height = Math.max(1, node.height === "fill" ? view.height : child.offsetHeight);
      setSize((old) => old.width === width && old.height === height ? old : { width, height });
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(child);
    return () => observer.disconnect();
  }, [node, view]);
  const fit = fitPrototypeFrame(size, view);
  // La pista ocupa la caja escalada; el frame sin escalar cuelga de su esquina.
  return <div data-active={String(active)} inert={!active} className={`absolute inset-0 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center ${overlay ? "bg-black/60" : ""}`}>
    <div data-prototype-fit="" style={{ position: "relative", width: fit.width, height: fit.height }}>
      <div ref={box} style={{ position: "absolute", left: 0, top: 0, width: size.width, height: size.height, transform: `scale(${fit.scale})`, transformOrigin: "0 0" }}>
        <NodeView node={{ ...projection.node, x: 0, y: 0 }} parentLayout="root" />
      </div>
    </div>
  </div>;
}
