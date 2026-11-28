import { hasForegroundLayer } from "../../lib/keyboardScope.ts";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { locate } from "../../../core/model/tree.ts";
import { idPath, nodeEl, orientedRect } from "../../lib/dom.ts";
import { applyBlocker, applyCrop, cancelCrop, enterCrop, onCropNotice, resetCropBoxes, watchCrop } from "../../state/cropActions.ts";
import { useEditor, type CropState } from "../../state/store.ts";
import { CropBar } from "./CropBar.tsx";
import {
  cropHandleOf,
  inBox,
  moveImage,
  nudgeImage,
  resetBoxes,
  resizeWindow,
  screenAabb,
  screenToLocal,
  screenToLocalDelta,
  windowInset,
  type CropBoxes,
  type CropFrame,
  type CropMods,
} from "./cropModel.ts";
import { handlePosition, resizeCursor, sideHandleRect, HANDLES, type Corner, type Handle, type Side } from "./handleModel.ts";
import { observeCanvas } from "./observeCanvas.ts";

const SIDES: readonly Side[] = ["n", "e", "s", "w"];
const isCorner = (h: Handle): h is Corner => h.length === 2;

/**
 * Doble clic sobre la imagen ya seleccionada entra en el modo recorte (D7), y mantiene la suscripción que
 * aplica el recorte al cambiar de selección, herramienta o página. En captura sobre el viewport y solo si
 * entra: así el doble clic del Canvas no cambia la selección.
 */
export function useCropEntry(viewportRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => watchCrop(), []);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onDbl = (e: MouseEvent) => {
      const s = useEditor.getState();
      if (!s.doc || s.crop || s.pathEdit || s.tool !== "select" || s.selection.length !== 1) return;
      if (locate(s.doc, s.selection[0])?.node.type !== "image") return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (!under || under.closest("[data-jav-ignore]")) return;
      const path = idPath(under);
      if (path[path.length - 1] !== s.selection[0]) return;
      if (enterCrop(s.selection[0])) e.stopPropagation();
    };
    vp.addEventListener("dblclick", onDbl, true);
    return () => vp.removeEventListener("dblclick", onDbl, true);
  }, [viewportRef]);
}

/** Capa del modo recorte: solo existe mientras hay `crop` (la monta `Overlay`). La región `status` queda siempre montada. */
export function CropLayer({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const id = useEditor((s) => s.crop?.id ?? null);
  const [announce, setAnnounce] = useState("");
  const raf = useRef(0);
  useEffect(
    () =>
      onCropNotice((message) => {
        // Vaciar y volver a escribir: el mismo texto dos veces seguidas también se lee.
        setAnnounce("");
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => setAnnounce(message));
      }),
    [],
  );
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {announce}
      </span>
      {id && <CropSession key={id} viewportRef={viewportRef} />}
    </>
  );
}

type Drag =
  | { kind: "resize"; handle: Handle; start: CropBoxes; from: { x: number; y: number }; frame: CropFrame; mods: CropMods; last: { x: number; y: number } }
  | { kind: "move"; start: CropBoxes; from: { x: number; y: number }; frame: CropFrame; mods: CropMods; last: { x: number; y: number } };

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
const inPopup = (t: EventTarget | null) => t instanceof Element && !!t.closest("[role=menu], [role=dialog], [role=listbox], [aria-modal=true]");
const CONTROL = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=slider]";
const isControl = (t: EventTarget | null) => t instanceof Element && !!t.closest(CONTROL);

const isIdentity = (m: CropFrame["m"]) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

function CropSession({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const crop = useEditor((s) => s.crop);
  const connected = useEditor((s) => s.connected);
  const [frame, setFrame] = useState<CropFrame | null>(null);
  const drag = useRef<Drag | null>(null);
  const paint = useRef(0);
  const surface = useRef<HTMLDivElement>(null);
  const id = crop?.id ?? "";

  // Mide la caja orientada del nodo cuando cambia el canvas (cámara, documento, parches).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    return observeCanvas(vp, () => {
      const el = nodeEl(id);
      if (!el) return;
      const zoom = useEditor.getState().camera.zoom || 1;
      const o = orientedRect(el, vp.getBoundingClientRect(), zoom);
      const f: CropFrame = { cx: o.cx, cy: o.cy, w: o.w, h: o.h, zoom, m: o.m };
      const key = JSON.stringify(f);
      if (key !== last) {
        last = key;
        setFrame(f);
      }
    });
  }, [id, viewportRef]);

  const write = useCallback((boxes: CropBoxes) => {
    const c = useEditor.getState().crop;
    if (c) useEditor.getState().setCrop({ ...c, image: boxes.image, window: boxes.window });
  }, []);

  useEffect(() => () => cancelAnimationFrame(paint.current), []);

  const boxesOf = (c: CropState): CropBoxes => ({ image: c.image, window: c.window });

  const compute = (d: Drag): CropBoxes => {
    const delta = screenToLocalDelta(d.frame, { x: d.last.x - d.from.x, y: d.last.y - d.from.y });
    return d.kind === "resize" ? resizeWindow(d.start, d.handle, delta, d.mods, d.frame.zoom) : moveImage(d.start, delta);
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = viewportRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const blocked = crop ? applyBlocker(crop, connected) : null;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Botón central: pan del Canvas. El derecho no hace nada aquí.
    if (e.button !== 0 || !crop || !frame) return;
    e.stopPropagation();
    const p = screenToLocal(frame, local(e));
    const inside = inBox(crop.status === "ready" ? crop.image : { x: 0, y: 0, w: crop.box.w, h: crop.box.h }, p);
    if (crop.status !== "ready") {
      // Cargando o con error no hay nada que aplicar: fuera de la imagen se sale.
      if (!inside) cancelCrop();
      return;
    }
    const handle = cropHandleOf((e.target as Element).closest("[data-jav-handle]")?.getAttribute("data-jav-handle"));
    const base = { start: boxesOf(crop), from: { x: e.clientX, y: e.clientY }, last: { x: e.clientX, y: e.clientY }, frame, mods: { shift: e.shiftKey, alt: e.altKey } };
    if (handle) drag.current = { kind: "resize", handle, ...base };
    else if (inside) drag.current = { kind: "move", ...base };
    else {
      // Clic fuera de la imagen: aplica (sin conexión no puede y se queda).
      if (!blocked) applyCrop();
      return;
    }
    surface.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    d.last = { x: e.clientX, y: e.clientY };
    d.mods = { shift: e.shiftKey, alt: e.altKey };
    // Agrupa los eventos del puntero: como mucho una actualización de la capa por frame.
    if (!paint.current) paint.current = requestAnimationFrame(() => {
      paint.current = 0;
      if (drag.current) write(compute(drag.current));
    });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    e.stopPropagation();
    cancelAnimationFrame(paint.current);
    paint.current = 0;
    write(compute(drag.current));
    drag.current = null;
  };

  /** Esc con un tirador arrastrándose: cancela el gesto (vuelve a lo de antes), no el modo. */
  const cancelDrag = () => {
    const d = drag.current;
    if (!d) return false;
    cancelAnimationFrame(paint.current);
    paint.current = 0;
    drag.current = null;
    write(d.start);
    return true;
  };

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (e.type === "keydown" && hasForegroundLayer()) return;
    // Mayús y ⌥ se actualizan en vivo aunque el puntero no se mueva.
    if ((e.key === "Shift" || e.key === "Alt") && drag.current) {
      drag.current.mods = { shift: e.shiftKey, alt: e.altKey };
      write(compute(drag.current));
      return;
    }
    if (e.type !== "keydown" || isTyping(e.target) || inPopup(e.target)) return;
    const control = isControl(e.target);
    const mod = e.metaKey || e.ctrlKey;
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Escape") {
      consume();
      if (!cancelDrag()) cancelCrop();
      return;
    }
    if (e.key === "Enter" && !mod && !control) {
      consume();
      if (!e.repeat && !drag.current && !blocked) applyCrop();
      return;
    }
    if (e.key.startsWith("Arrow") && !mod && !e.altKey && !control) {
      const c = useEditor.getState().crop;
      consume();
      if (!c || c.status !== "ready" || drag.current) return;
      write(nudgeImage(boxesOf(c), e.key as "ArrowLeft", e.shiftKey));
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h, true);
    window.addEventListener("keyup", h, true);
    return () => {
      window.removeEventListener("keydown", h, true);
      window.removeEventListener("keyup", h, true);
    };
  }, []);

  if (!crop) return null;
  const z = frame?.zoom ?? 1;
  const ready = crop.status === "ready";
  const win = crop.window;
  const img = crop.image;
  const aabb = frame ? screenAabb(frame, win) : null;

  return (
    <>
      <div
        ref={surface}
        data-jav-crop-surface=""
        className="pointer-events-auto absolute inset-0"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => void cancelDrag()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {frame && (
          <div
            className="absolute"
            style={{
              left: frame.cx - frame.w / 2,
              top: frame.cy - frame.h / 2,
              width: frame.w,
              height: frame.h,
              ...(isIdentity(frame.m) ? {} : { transform: `matrix(${frame.m.join(", ")}, 0, 0)` }),
            }}
          >
            {ready && (
              <div className="pointer-events-auto absolute cursor-move" style={{ left: img.x * z, top: img.y * z, width: img.w * z, height: img.h * z }}>
                <img src={crop.src} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full max-w-none opacity-40 select-none" />
                <img
                  src={crop.src}
                  alt=""
                  aria-hidden
                  draggable={false}
                  className="pointer-events-none absolute inset-0 size-full max-w-none select-none"
                  style={{ clipPath: windowInset({ image: img, window: win }, z) }}
                />
              </div>
            )}
            <div className="pointer-events-none absolute" style={{ left: win.x * z, top: win.y * z, width: win.w * z, height: win.h * z }}>
              <div className="pointer-events-none absolute inset-0 border-[1.5px] border-accent" />
              {ready && <CropHandles w={win.w * z} h={win.h * z} m={frame.m} />}
            </div>
          </div>
        )}
        {frame && aabb && ready && (
          <div
            className="pointer-events-none absolute rounded bg-accent px-1.5 py-1 text-[11px] leading-none font-medium text-white tabular-nums"
            style={{ left: aabb.x + aabb.w / 2, top: aabb.y + aabb.h + 6, transform: "translateX(-50%)" }}
          >
            {Math.round(win.w)} × {Math.round(win.h)}
          </div>
        )}
      </div>
      <CropBar
        status={crop.status}
        flow={!crop.free}
        blocked={blocked}
        onReset={() => resetCropBoxes(resetBoxes(crop.window, crop.natural))}
        onCancel={cancelCrop}
        onApply={() => void applyCrop()}
      />
    </>
  );
}

/** Tiradores de la ventana: franjas de lado (debajo) y cuadrados de esquina (encima), como la caja de selección. */
function CropHandles({ w, h, m }: { w: number; h: number; m: CropFrame["m"] }) {
  return (
    <>
      {SIDES.map((side) => {
        const r = sideHandleRect(side, w, h);
        return r ? <div key={side} data-jav-handle={`crop-${side}`} aria-hidden className="pointer-events-auto absolute" style={{ ...r, cursor: resizeCursor(side, m) }} /> : null;
      })}
      {HANDLES.filter(isCorner).map((c) => (
        <div
          key={c}
          data-jav-handle={`crop-${c}`}
          className="pointer-events-auto absolute size-2 rounded-[2px] border-[1.5px] border-accent bg-white"
          style={{ ...handlePosition(c, w, h), cursor: resizeCursor(c, m) }}
        />
      ))}
    </>
  );
}
