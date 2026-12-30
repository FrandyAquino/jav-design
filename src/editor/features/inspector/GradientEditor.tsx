import { ArrowLeftRight, Minus, Plus, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { stopsOf } from "../../../core/model/paints.ts";
import { MISSING_COLOR, resolveColor } from "../../../core/render/resolve.ts";
import { paintPreviewCss } from "../../../core/render/paint.ts";
import type { GradientPaint, GradientStop, NumValue, ThemeModes } from "../../../core/model/types.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, Grid, NumberInput } from "../../ui/fields.tsx";
import { IconButton } from "./InspectorControls.tsx";
import { focusAfterRemove } from "./removeFocus.ts";
import {
  addStopAt,
  addStopBlocker,
  defaultAngle,
  dragPosition,
  largestGapMidpoint,
  moveStop,
  removeStop,
  removeStopBlocker,
  reverseStops,
  rotate90,
  setStopColor,
  stepFor,
  stopBinding,
  stopValueText,
} from "./gradientModel.ts";

export type GradientChange = (p: GradientPaint, opts?: { preview?: boolean }) => void;

const pctOf = (n: number) => Math.round(n * 10_000) / 100;
const num = (v: NumValue | null) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Editor de degradado (spec 012 · C): barra con una asa `slider` por parada (ratón y teclado), la parada
 * seleccionada (color, posición, quitar) y la geometría del tipo (ángulo, centro, tamaño). Escribe siempre las
 * paradas como objetos (D9). Arrastrar envía vistas previas (`preview: true`) y un solo cambio al soltar.
 */
export function GradientEditor({ paint, modes, onChange }: { paint: GradientPaint; modes?: ThemeModes; onChange: GradientChange }) {
  const doc = useEditor((s) => s.doc)!;
  const stored = stopsOf(paint);
  // Paradas durante un arrastre (vista previa local); fuera de él manda el documento.
  const [dragStops, setDragStops] = useState<GradientStop[] | null>(null);
  const stops = dragStops ?? stored;
  const [selected, setSelected] = useState(0);
  const sel = Math.min(selected, stops.length - 1);
  const stop = stops[sel];
  // Las asas solo se animan al moverlas con teclado; al arrastrar siguen al puntero sin retraso.
  const bar = useRef<HTMLDivElement>(null);
  const handles = useRef<(HTMLButtonElement | null)[]>([]);
  const refocus = useRef(false);
  const drag = useRef<{ index: number; moved: boolean; stops: GradientStop[] } | null>(null);

  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const paintKey = JSON.stringify(paint);
  useEffect(() => {
    if (drag.current) return;
    clearTimeout(settle.current);
    setDragStops(null);
  }, [paintKey]);
  useEffect(() => () => clearTimeout(settle.current), []);

  // Tras reordenar con teclado (o quitar), el foco sigue a la parada en su índice nuevo.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    handles.current[sel]?.focus();
  });

  const commit = (next: Partial<GradientPaint>, preview = false) => onChange({ ...paint, ...next }, preview ? { preview } : undefined);
  const commitStops = (next: GradientStop[], preview = false) => commit({ stops: next }, preview);

  const fraction = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r && r.width > 0 ? (clientX - r.left) / r.width : 0;
  };

  const addBlocker = addStopBlocker(stops);
  const removeBlocker = removeStopBlocker(stops);

  const onBarPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.target !== e.currentTarget || addBlocker) return;
    const added = addStopAt(stops, dragPosition(fraction(e.clientX), e.shiftKey));
    if (!added) return;
    setSelected(added.index);
    commitStops(added.stops);
  };

  const onHandlePointerDown = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(index);
    drag.current = { index, moved: false, stops };
  };

  const onHandlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const pos = dragPosition(fraction(e.clientX), e.shiftKey);
    if (pos === d.stops[d.index]?.position) return;
    const next = moveStop(d.stops, d.index, pos);
    drag.current = { index: next.index, moved: true, stops: next.stops };
    setDragStops(next.stops);
    setSelected(next.index);
    commitStops(next.stops, true);
  };

  const onHandlePointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) return setDragStops(null);
    // Las paradas arrastradas se quedan a la vista hasta que llegue el documento (sin saltar atrás un instante).
    settle.current = setTimeout(() => setDragStops(null), 1500);
    // Al cruzar otra parada cambia de índice: el foco va con ella.
    refocus.current = true;
    commitStops(d.stops);
  };

  // `pointercancel` o captura perdida a mitad de arrastre: se descarta. La vista previa vuelve a la capa guardada
  // (quien la recibe la quita en vez de fijarla). Tras un `pointerup` normal también llega `lostpointercapture`,
  // pero entonces `drag.current` ya es null y no hay nada que revertir.
  const onHandleCancel = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    clearTimeout(settle.current);
    setDragStops(null);
    if (d.moved) onChange(paint, { preview: true });
  };

  const onHandleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      const next = removeStop(stops, index);
      if (!next) return;
      refocus.current = true;
      setSelected(Math.min(index, next.length - 1));
      commitStops(next);
      return;
    }
    const pos = stepFor(e.key, e.shiftKey, stops[index].position);
    if (pos === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = moveStop(stops, index, pos);
    setSelected(next.index);
    refocus.current = next.index !== index;
    commitStops(next.stops);
  };

  const removeSelected = () => {
    const next = removeStop(stops, sel);
    if (!next) return;
    // El botón sigue montado (y enfocado); la parada elegida pasa a la siguiente, o a la anterior si era la última.
    const target = focusAfterRemove(sel, stops.length);
    setSelected(target.kind === "row" ? target.index : 0);
    commitStops(next);
  };

  const addInLargestGap = () => {
    const added = addStopAt(stops, largestGapMidpoint(stops));
    if (!added) return;
    setSelected(added.index);
    commitStops(added.stops);
  };

  const onStopColor = (v: string | null) => {
    if (!v) return;
    const next = setStopColor(stops, sel, v.trim());
    if (next) commitStops(next);
    else showError(`«${v}» no vale como color de una parada: usa un hex, rgb() o una $variable de color (un degradado no puede ir dentro de otro).`);
  };

  const onPosition = (v: NumValue | null) => {
    const n = num(v);
    if (n === null) return;
    const next = moveStop(stops, sel, n / 100);
    setSelected(next.index);
    commitStops(next.stops);
  };

  const isRadial = paint.type === "radial";
  const hasAngle = paint.type === "linear" || paint.type === "angular";
  const angle = paint.angle ?? defaultAngle(paint.type);
  const center = paint.center ?? [0.5, 0.5];
  const size = paint.size ?? [0.5, 0.5];
  const setPair = (key: "center" | "size", i: 0 | 1, v: NumValue | null, max: number) => {
    const n = num(v);
    if (n === null) return;
    const pair: [number, number] = [...(key === "center" ? center : size)] as [number, number];
    // Tamaño: (0, 4]; un 0 haría desaparecer la elipse.
    pair[i] = Math.round(Math.min(max, Math.max(key === "size" ? 0.01 : 0, n / 100)) * 10_000) / 10_000;
    commit({ [key]: pair });
  };

  // La barra muestra las paradas de izquierda a derecha, sea cual sea el tipo.
  const barCss = paintPreviewCss(doc, { type: "linear", angle: 90, stops }, modes);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-6 rounded-md bg-checker">
        <div
          ref={bar}
          data-tip={addBlocker ?? undefined}
          onPointerDown={onBarPointerDown}
          className={`absolute inset-0 rounded-md border border-line ${addBlocker ? "cursor-not-allowed" : "cursor-copy"}`}
          style={{ background: barCss }}
        />
        {stops.map((s, i) => {
          const color = resolveColor(doc, s.color, modes) ?? MISSING_COLOR;
          return (
            <button
              key={i}
              ref={(el) => {
                handles.current[i] = el;
              }}
              type="button"
              role="slider"
              aria-label={`Parada ${i + 1} de ${stops.length}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pctOf(s.position)}
              aria-valuetext={stopValueText(s)}
              aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End Delete"
              data-tip-off
              onPointerDown={(e) => onHandlePointerDown(e, i)}
              onPointerMove={onHandlePointerMove}
              onPointerUp={onHandlePointerUp}
              onPointerCancel={onHandleCancel}
              onLostPointerCapture={onHandleCancel}
              onKeyDown={(e) => onHandleKeyDown(e, i)}
              onFocus={() => setSelected(i)}
              className={`absolute top-1/2 size-3.5 -translate-x-1/2 before:absolute before:-inset-[5px] before:content-[''] -translate-y-1/2 cursor-grab touch-none rounded-full border-2 border-fg shadow active:cursor-grabbing ${
                i === sel ? "z-[1] ring-2 ring-accent" : ""
              }`}
              style={{ left: `${pctOf(s.position)}%`, background: color }}
            />
          );
        })}
      </div>

      {stop && (
        <div className="flex min-w-0 flex-col gap-2">
          <ColorInput value={stop.color} allowEmpty={false} modes={modes} onCommit={onStopColor} binding={stopBinding(paint.type, stops, sel)} bindingLostNotice="La parada cambió mientras se elegía el color: no se pintó nada." />
          <div className="grid grid-cols-[minmax(0,1fr)_24px_24px] items-center gap-1.5">
            <NumberInput label="Posición" title="Posición de la parada en %" percent value={pctOf(stop.position)} onCommit={onPosition} />
            <IconButton title="Añadir parada" disabled={addBlocker} onClick={addInLargestGap}>
              <Plus size={12} aria-hidden />
            </IconButton>
            <IconButton title="Quitar parada" disabled={removeBlocker} onClick={removeSelected}>
              <Minus size={12} aria-hidden />
            </IconButton>
          </div>
        </div>
      )}

      <div className="flex min-w-0 items-center gap-1">
        {hasAngle && (
          <div className="min-w-0 flex-1">
            <NumberInput
              label="Ángulo"
              title={paint.type === "linear" ? "Dirección en grados (0 = hacia arriba)" : "Inicio en grados (0 = arriba)"}
              value={angle}
              onCommit={(v) => {
                const n = num(v);
                if (n !== null) commit({ angle: n });
              }}
            />
          </div>
        )}
        {isRadial && <span aria-hidden className="flex-1" />}
        {hasAngle && (
          <IconButton title="Girar 90°" onClick={() => commit({ angle: rotate90(paint) })}>
            <RotateCw size={12} aria-hidden />
          </IconButton>
        )}
        <IconButton
          title="Invertir paradas"
          onClick={() => {
            setSelected(stops.length - 1 - sel);
            commitStops(reverseStops(stops));
          }}
        >
          <ArrowLeftRight size={12} aria-hidden />
        </IconButton>
      </div>

      {paint.type !== "linear" && (
        <Grid>
          <NumberInput label="X" title="Centro horizontal en % de la caja" percent value={pctOf(center[0])} onCommit={(v) => setPair("center", 0, v, 1)} />
          <NumberInput label="Y" title="Centro vertical en % de la caja" percent value={pctOf(center[1])} onCommit={(v) => setPair("center", 1, v, 1)} />
        </Grid>
      )}
      {isRadial && (
        <Grid>
          <NumberInput label="Ancho" title="Radio horizontal en % de la caja" percent value={pctOf(size[0])} onCommit={(v) => setPair("size", 0, v, 4)} />
          <NumberInput label="Alto" title="Radio vertical en % de la caja" percent value={pctOf(size[1])} onCommit={(v) => setPair("size", 1, v, 4)} />
        </Grid>
      )}
    </div>
  );
}
