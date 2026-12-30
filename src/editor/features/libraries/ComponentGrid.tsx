import { Component } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { insertLibraryItem, setLibraryDrag, type LibraryItem } from "./insert.ts";
import { NodeView } from "../canvas/NodeView.tsx";

const OFFLINE_TITLE = "Sin conexión con Jav";
const THUMB_W = 88;
const THUMB_H = 72;
const MIN_SCALE = 0.15;

/** Una sola observación por rejilla. Anticipa una fila sin montar el resto de la biblioteca. */
function previewWindow(scroll: RefObject<HTMLDivElement | null>) {
  const listeners = new Map<Element, (visible: boolean) => void>();
  let observer: IntersectionObserver | undefined;
  return (element: Element, change: (visible: boolean) => void) => {
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
    }, { root: scroll.current, rootMargin: "120px 0px" });
    listeners.set(element, change);
    observer.observe(element);
    return () => {
      observer?.unobserve(element);
      listeners.delete(element);
      if (!listeners.size) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  };
}

/** La opción, el tamaño y el foco siguen disponibles aun sin el árbol de previsualización. */
const Thumb = memo(function Thumb({ node, observe }: { node: JavNode; observe: ReturnType<typeof previewWindow> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => observe(ref.current!, setVisible), [observe]);
  return (
    <div ref={ref} inert aria-hidden data-jav-thumb className="pointer-events-none grid h-[72px] place-items-center overflow-hidden rounded-t-[7px] bg-white">
      {visible && <Preview node={node} />}
    </div>
  );
});

function Preview({ node }: { node: JavNode }) {
  // El snapshot es inmutable. Solo cambia la posición de la raíz dentro de la miniatura.
  const view = useMemo(() => <NodeView node={{ ...node, x: 0, y: 0 }} parentLayout="root" />, [node]);
  // Ancho de referencia: los nodos fill_container miden esto, no el lienzo entero.
  const refW = typeof node.width === "number" ? node.width : 320;
  const refH = typeof node.height === "number" ? node.height : 240;
  const innerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = innerRef.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    const measure = () => {
      // Una sección plegada mide cero; conservar la última medida hasta reabrirla.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) setSize((prev) => prev?.w === w && prev.h === h ? prev : { w, h });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [node]);
  const s = size && size.w > 0 && size.h > 0 ? Math.max(MIN_SCALE, Math.min(1, THUMB_W / size.w, THUMB_H / size.h)) : 1;
  return (
    <div style={size ? { width: size.w * s, height: size.h * s } : { width: 0, height: 0 }} className="relative">
      <div
        ref={innerRef}
        className="absolute top-0 left-0"
        style={{ width: refW, height: refH, transform: `scale(${s})`, transformOrigin: "top left", visibility: size ? "visible" : "hidden" }}
      >
        {view}
      </div>
    </div>
  );
}

/** Tamaño declarado para la etiqueta; «auto» si depende del contenido o del padre. */
export function sizeLabel(node: JavNode): string {
  const dim = (v: unknown) => (typeof v === "number" ? String(Math.round(v)) : "auto");
  return `${dim(node.width)}×${dim(node.height)}`;
}

function itemOf(node: JavNode): LibraryItem {
  return { kind: "component", ref: node.id, name: node.name ?? node.id };
}

function EmptyState({ disabled, hasJav, pending, onAddJav }: { disabled: boolean; hasJav: boolean; pending: boolean; onAddJav: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 px-3 pt-1">
      <p className="text-[12px] text-muted">Este documento aún no tiene componentes.</p>
      {!hasJav && (
        <button
          disabled={disabled || pending}
          title={disabled ? OFFLINE_TITLE : "Trae Button, Badge, StatCard y Encabezado sin la pantalla de ejemplo"}
          onClick={onAddJav}
          className="h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-field"
        >
          {pending ? "Añadiendo…" : "Añadir el kit Jav"}
        </button>
      )}
    </div>
  );
}

export function ComponentGrid({ items, total, disabled, hasJav, searching, pending, onAddJav, scrollRef, label = "Componentes", categoryOf, describedBy, onActive }: { items: JavNode[]; total: number; disabled: boolean; hasJav: boolean; searching: boolean; pending: boolean; onAddJav: () => void; scrollRef: RefObject<HTMLDivElement | null>; label?: string; categoryOf?: (id: string) => string | undefined; describedBy?: string; onActive?: (ref: string | null) => void }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const observe = useMemo(() => previewWindow(scrollRef), [scrollRef]);
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(0, items.length - 1));

  if (total === 0 && !searching) return <EmptyState disabled={disabled} hasJav={hasJav} pending={pending} onAddJav={onAddJav} />;
  if (items.length === 0) return <p className="px-3 pt-1 text-[11px] text-muted">Sin coincidencias</p>;

  const insert = (node: JavNode) => {
    if (!disabled) void insertLibraryItem(itemOf(node));
  };

  const focusAt = (i: number) => {
    const options = gridRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    const el = options?.[i];
    if (!el) return;
    setActive(i);
    el.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, i: number) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const grid = gridRef.current;
    const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length) : 1;
    const last = items.length - 1;
    switch (e.key) {
      case "ArrowRight":
        focusAt(Math.min(last, i + 1));
        break;
      case "ArrowLeft":
        focusAt(Math.max(0, i - 1));
        break;
      case "ArrowDown":
        focusAt(Math.min(last, i + cols));
        break;
      case "ArrowUp":
        focusAt(Math.max(0, i - cols));
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(last);
        break;
      case "Enter":
      case " ":
        insert(items[i]!);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={gridRef} role="listbox" data-jav-inline-list="" aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2 px-3 pt-1">
      {items.map((node, i) => {
        const name = node.name ?? node.id;
        const category = categoryOf?.(node.id);
        const size = sizeLabel(node);
        return (
          <div
            key={node.id}
            role="option"
            aria-selected={i === current}
            aria-label={`Insertar «${name}»${category ? ` · ${category}` : ""} · ${size}`}
            aria-describedby={describedBy}
            aria-disabled={disabled || undefined}
            title={disabled ? OFFLINE_TITLE : `${name} · ${size}`}
            tabIndex={i === current ? 0 : -1}
            draggable={!disabled}
            onFocus={() => {
              setActive(i);
              onActive?.(node.id);
            }}
            onBlur={() => onActive?.(null)}
            onMouseEnter={() => onActive?.(node.id)}
            onMouseLeave={() => onActive?.(null)}
            onClick={() => insert(node)}
            onKeyDown={(e) => onKeyDown(e, i)}
            onDragStart={(e) => {
              setLibraryDrag(e, itemOf(node));
              const r = e.currentTarget.getBoundingClientRect();
              e.dataTransfer.setDragImage(e.currentTarget, e.clientX - r.left, e.clientY - r.top);
            }}
            className={`flex min-w-0 flex-col rounded-lg border border-line bg-canvas transition-colors duration-150 focus-visible:outline-offset-[-1px] focus-visible:outline-focus ${
              disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer hover:border-panel-hi hover:bg-panel-hi/40"
            }`}
          >
            <Thumb node={node} observe={observe} />
            <div className="flex min-w-0 items-start gap-1.5 border-t border-line px-2 py-1.5">
              <Component size={12} aria-hidden className="mt-px shrink-0 text-component" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[11px] leading-[14px] text-muted">{name}</span>
                <span aria-hidden className="truncate text-[10px] leading-[13px] text-[var(--shell-muted)] tabular-nums">{size}</span>
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
