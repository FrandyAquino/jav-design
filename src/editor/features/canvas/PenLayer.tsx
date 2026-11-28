import { hasForegroundLayer } from "../../lib/keyboardScope.ts";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { newId } from "../../../core/model/id.ts";
import type { Vec } from "../../../core/model/path.ts";
import { collectIds, locate } from "../../../core/model/tree.ts";
import { idPath, nodeEl } from "../../lib/dom.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import { PenBar } from "./PenBar.tsx";
import {
  EMPTY_DRAFT,
  addPoint,
  canFinish,
  dragHandle,
  draftD,
  finishPaths,
  hitsFirst,
  penNode,
  placeAt,
  undoPoint,
  type DrawTarget,
  type PenDraft,
} from "./penModel.ts";

/** Gesto en curso: punto que se arrastra (el nuevo, o el primero al cerrar) y borrador en el momento de pulsar. */
type Gesture = { index: number; closing: boolean; base: PenDraft };
type Target = DrawTarget & { page: string };

const TYPING = (t: HTMLElement) => t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
/** Con foco en un control o dentro de un menú/diálogo, Enter y Esc son suyos. */
const CONTROL = "button, a[href], summary, [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch]";
const LAYERED = "[role=menu], [role=dialog], [role=listbox], [aria-modal=true]";

/**
 * Pluma (spec 020 · D10): capa a toda la superficie del canvas con el borrador local. Nada va al servidor
 * hasta terminar: un solo `insert` «Trazado» (un ⌘Z). La rueda, el botón central y Espacio + arrastrar siguen
 * llegando al lienzo (con Espacio pulsado la capa deja pasar el puntero). Sin transiciones: sigue al puntero 1:1.
 */
export function PenLayer({ viewportRef, space }: { viewportRef: RefObject<HTMLDivElement | null>; space: boolean }) {
  const camera = useEditor((s) => s.camera);
  const connected = useEditor((s) => s.connected);
  const layerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraftState] = useState<PenDraft>(EMPTY_DRAFT);
  const draftRef = useRef<PenDraft>(EMPTY_DRAFT);
  const target = useRef<Target | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [hover, setHover] = useState<{ world: Vec; closing: boolean } | null>(null);

  const setDraft = (d: PenDraft) => {
    draftRef.current = d;
    setDraftState(d);
  };

  const toWorld = (clientX: number, clientY: number): Vec => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = useEditor.getState().camera;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  };

  /** Frame bajo el primer clic (como el resto de herramientas de dibujo) y origen de su contenido en mundo. */
  const targetAt = (clientX: number, clientY: number): Target => {
    const s = useEditor.getState();
    const under = document.elementsFromPoint(clientX, clientY).find((el) => !layerRef.current?.contains(el)) ?? null;
    const path = idPath(under);
    const parent = [...path].reverse().find((id) => !id.includes("/") && locate(s.doc!, id)?.node.type === "frame") ?? null;
    const el = parent ? nodeEl(parent) : null;
    if (!parent || !el) return { parent: null, origin: { x: 0, y: 0 }, flow: false, page: s.pageId };
    const r = el.getBoundingClientRect();
    const o = toWorld(r.left, r.top);
    const flow = (locate(s.doc!, parent)!.node.layout ?? "none") !== "none";
    // Coordenadas del contenido: en un frame desplazado se descuenta su scroll (spec 017 · D9).
    return { parent, origin: { x: o.x - el.scrollLeft, y: o.y - el.scrollTop }, flow, page: s.pageId };
  };

  const discard = () => {
    gesture.current = null;
    setDraft(EMPTY_DRAFT);
  };

  /** Envía el trazado (≥ 2 puntos). Sin conexión no termina: el lote se perdería y el borrador sigue en pantalla. */
  const finish = (closed: boolean, keepTool = false): boolean => {
    const s = useEditor.getState();
    const paths = finishPaths(draftRef.current, closed);
    const t = target.current;
    if (!paths || !t || !s.doc || !s.connected) return false;
    discard();
    const id = newId(collectIds(s.doc));
    sendOps([{ op: "insert", parent: t.parent, page: t.page, node: { ...penNode(s.doc, paths, t), id } }], "Trazado");
    if (t.page !== s.pageId) return true;
    if (!keepTool) s.setTool("select");
    s.setSelection([id]);
    return true;
  };

  /** Termina el borrador o, si no se puede, lo descarta; un trazado de ≥ 2 puntos perdido sin conexión se avisa. */
  const finishOrDiscard = (keepTool: boolean) => {
    if (finish(false, keepTool)) return;
    const lost = canFinish(draftRef.current) && !useEditor.getState().connected;
    discard();
    if (lost) pushToast({ message: "Sin conexión: se descartó el trazado", tone: "info", actions: [], duration: 4000, group: "pen" });
  };

  // Cambiar de herramienta (desmontar) o de página termina el borrador de ≥ 2 puntos; con menos, se descarta.
  const latest = useRef({ finish, discard, finishOrDiscard });
  latest.current = { finish, discard, finishOrDiscard };
  useEffect(() => {
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.docId !== prev.docId) latest.current.discard();
      else if (s.pageId !== prev.pageId) latest.current.finishOrDiscard(true);
    });
    return () => {
      unsubscribe();
      latest.current.finishOrDiscard(true);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hasForegroundLayer()) return;
      const t = e.target as HTMLElement;
      if (e.defaultPrevented || TYPING(t) || t.closest?.(LAYERED)) return;
      const s = useEditor.getState();
      if (s.contextMenu || s.shortcutsOpen) return;
      const n = draftRef.current.points.length;
      const mod = e.metaKey || e.ctrlKey;
      const consume = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === "Enter" && !mod && !e.altKey) {
        if (t.closest?.(CONTROL)) return;
        consume();
        if (!e.repeat) latest.current.finish(false);
      } else if (e.key === "Escape") {
        consume();
        if (n >= 2) {
          // Sin conexión no se puede terminar: Esc no se queda sin efecto, descarta (con aviso) y sale.
          if (!latest.current.finish(false)) {
            latest.current.finishOrDiscard(true);
            s.setTool("select");
          }
        } else if (n === 1) latest.current.discard();
        else s.setTool("select");
      } else if (n > 0 && !mod && !e.altKey && (e.key === "Backspace" || e.key === "Delete")) {
        consume();
        setDraft(undoPoint(draftRef.current));
      } else if (n > 0 && mod && !e.shiftKey && !e.altKey && e.code === "KeyZ") {
        consume();
        setDraft(undoPoint(draftRef.current));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Botón central y derecho: los resuelve el lienzo (pan, menú contextual). La barra tiene sus botones.
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-jav-ignore]")) return;
    const s = useEditor.getState();
    if (!s.doc) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (s.editingText) s.setEditingText(null);
    const world = toWorld(e.clientX, e.clientY);
    const d = draftRef.current;
    if (hitsFirst(d, world, s.camera.zoom)) {
      gesture.current = { index: 0, closing: true, base: d };
      return;
    }
    if (!d.points.length) target.current = targetAt(e.clientX, e.clientY);
    const next = addPoint(d, world, e.shiftKey);
    gesture.current = { index: next.points.length - 1, closing: false, base: next };
    setDraft(next);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const world = toWorld(e.clientX, e.clientY);
    const zoom = useEditor.getState().camera.zoom;
    const g = gesture.current;
    if (g) {
      e.stopPropagation();
      setDraft(dragHandle(g.base, g.index, world, { shift: e.shiftKey, alt: e.altKey }, zoom, g.closing));
      setHover(null);
      return;
    }
    const closing = hitsFirst(draftRef.current, world, zoom);
    setHover({ world: closing ? { ...draftRef.current.points[0]! } : placeAt(draftRef.current, world, e.shiftKey), closing });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    e.stopPropagation();
    gesture.current = null;
    if (g.closing && !latest.current.finish(true)) setDraft(g.base);
  };

  const toScreen = (p: Vec): Vec => ({ x: p.x * camera.zoom + camera.x, y: p.y * camera.zoom + camera.y });
  const { drawn, elastic } = draftD(draft, hover?.world ?? null, toScreen);
  const pts = draft.points;
  const last = pts[pts.length - 1];
  // Manejadores del punto que se curva (el último, o el primero mientras se cierra).
  const g = gesture.current;
  const active = g?.closing ? pts[0] : last;
  const handles = active ? (["in", "out"] as const).flatMap((k) => (active[k] ? [{ k, a: toScreen(active), b: toScreen({ x: active.x + active[k]![0], y: active.y + active[k]![1] }) }] : [])) : [];
  const blocked = !connected ? "Sin conexión: vuelve a conectar para terminar" : !canFinish(draft) ? "Añade al menos dos puntos" : null;

  return (
    <div
      ref={layerRef}
      className="absolute inset-0"
      style={{ cursor: "crosshair", pointerEvents: space ? "none" : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (gesture.current = null)}
      onPointerLeave={() => setHover(null)}
    >
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none">
        {drawn && <path d={drawn} stroke="var(--color-accent)" strokeWidth={1.5} />}
        {elastic && !g && <path d={elastic} stroke="var(--color-accent)" strokeOpacity={0.6} strokeWidth={1} />}
        {handles.map((h) => (
          <g key={h.k}>
            <line x1={h.a.x} y1={h.a.y} x2={h.b.x} y2={h.b.y} stroke="var(--color-accent)" strokeWidth={1} />
            <circle cx={h.b.x} cy={h.b.y} r={2.5} fill="white" stroke="var(--color-accent)" strokeWidth={1} />
          </g>
        ))}
        {pts.map((p, i) => {
          const s = toScreen(p);
          const closeTarget = i === 0 && hover?.closing;
          return (
            <circle
              key={i}
              cx={s.x}
              cy={s.y}
              r={closeTarget ? 4.5 : 3.5}
              fill={p === last && !closeTarget ? "var(--color-accent)" : "white"}
              stroke="var(--color-accent)"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
      <PenBar blocked={blocked} onFinish={() => latest.current.finish(false)} onCancel={() => {
        latest.current.discard();
        useEditor.getState().setTool("select");
      }} />
    </div>
  );
}

/** Vista previa de una línea o flecha mientras se arrastra (D9): 1 px `accent`, no la caja. En px del viewport. */
export function LinePreview({ a, b }: { a: Vec; b: Vec }) {
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--color-accent)" strokeWidth={1} strokeLinecap="round" />
    </svg>
  );
}
