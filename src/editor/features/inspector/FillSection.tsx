import { GripVertical, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { paintsOf } from "../../../core/model/paints.ts";
import { typedColor } from "../../../core/model/safe.ts";
import { isPaintableColor } from "../../lib/color.ts";
import { paintPreviewCss } from "../../../core/render/paint.ts";
import type { Fill, JavNode, NodeProps, Paint, PaintProps, SolidPaint, ThemeModes } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Section, useDraft } from "../../ui/fields.tsx";
import { parseNumberExpr } from "../../ui/numberDraft.ts";
import { EyeButton, IconButton } from "./InspectorControls.tsx";
import { PaintPopover } from "./PaintPopover.tsx";
import { FOCUS_ROW, useRemoveFocus } from "./removeFocus.ts";
import {
  addPaint,
  addPaintBlocker,
  fillRows,
  imageCount,
  moveAnnouncement,
  movePaint,
  moveTarget,
  removePaint,
  replacePaint,
  setPaintOpacity,
  togglePaint,
  type FillRow,
} from "./paintModel.ts";

const ROW = "grid h-7 grid-cols-[12px_28px_minmax(0,1fr)_52px_24px_24px] items-center gap-1.5";
const fieldClass =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-fg outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus motion-reduce:transition-none";
/** Tras enviar un cambio con vista previa, la vista previa se quita al llegar el documento (o a este plazo, si falla). */
const PREVIEW_TTL = 1500;

/**
 * Sección «Relleno» (spec 012 · A): una fila por capa, la de arriba primero, con asa para reordenar (o ⌥↑/⌥↓
 * sobre la muestra), muestra que abre el editor de pintura, valor, opacidad, ojo y quitar. Escribe siempre el
 * `fill` compacto en un lote «Relleno»; abrir un documento no escribe nada.
 */
export function FillSection({ id, node, modes }: { id: string; node: JavNode; modes?: ThemeModes }) {
  const doc = useEditor((s) => s.doc)!;
  const fill = (node as unknown as PaintProps).fill;
  const rows = fillRows({ fill }, doc, modes);
  const [announce, setAnnounce] = useState("");
  const removal = useRemoveFocus(fill);
  const refocus = useRef<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; slot: number } | null>(null);
  const rowEls = useRef<(HTMLDivElement | null)[]>([]);
  // Popover pone su propia `ref` en el disparador: la muestra se busca dentro de su fila.
  const swatch = (i: number) => rowEls.current[i]?.querySelector<HTMLButtonElement>("button[aria-haspopup]") ?? null;
  const clearAt = useRef<number | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const send = (next: Fill | null) => sendOps([{ op: "update", id, props: { fill: next } }], "Relleno");

  // Vista previa local (arrastres del degradado): `patches` del canvas, sin lote.
  const setPreview = (next: Fill | null) => {
    const s = useEditor.getState();
    s.setPatches({ ...s.patches, [id]: { ...s.patches[id], fill: next ?? undefined } as Partial<NodeProps> });
  };
  const dropPreview = () => {
    const s = useEditor.getState();
    if (!(id in s.patches)) return;
    const { [id]: _, ...rest } = s.patches;
    s.setPatches(rest);
  };
  const disarm = () => {
    clearTimeout(clearTimer.current);
    clearAt.current = null;
  };
  // El documento nuevo ya trae el cambio: la vista previa sobra (quitarla antes haría parpadear el canvas).
  useEffect(() => {
    if (clearAt.current === null) return;
    disarm();
    dropPreview();
  }, [doc]);
  useEffect(
    () => () => {
      disarm();
      dropPreview();
    },
    [id],
  );

  const onPaint = (index: number) => (p: Paint, opts?: { preview?: boolean }) => {
    if (opts?.preview) {
      disarm();
      // Una vista previa igual a la capa guardada es un arrastre cancelado: se quita en vez de fijarla.
      if (JSON.stringify(p) === JSON.stringify(rows[index]?.paint)) return dropPreview();
      return setPreview(replacePaint(fill, index, p));
    }
    if (id in useEditor.getState().patches) {
      // Si el documento no llega (error de red), la vista previa se quita igualmente a este plazo.
      disarm();
      clearAt.current = Date.now() + PREVIEW_TTL;
      clearTimer.current = setTimeout(() => {
        clearAt.current = null;
        dropPreview();
      }, PREVIEW_TTL);
    }
    send(replacePaint(fill, index, p));
  };

  // Tras mover con teclado, el foco sigue a la muestra en su sitio nuevo.
  useEffect(() => {
    if (refocus.current === null) return;
    swatch(refocus.current)?.focus();
    refocus.current = null;
  });

  const move = (from: number, to: number) => {
    if (to === from) return;
    send(movePaint(fill, from, to - from));
    setAnnounce(moveAnnouncement(to, rows.length));
  };

  const onSwatchKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    // Sin esto, ⌥↑/⌥↓ llegarían al canvas (mover la capa seleccionada).
    e.preventDefault();
    e.stopPropagation();
    const to = moveTarget(rows.length, index, e.key === "ArrowUp" ? -1 : 1);
    if (to === null) return;
    refocus.current = to;
    move(index, to);
  };

  // Arrastre del asa: `slot` es el hueco (0…n) donde caería la fila; el índice final descuenta la propia fila.
  const slotAt = (clientY: number) => {
    const els = rowEls.current.slice(0, rows.length);
    const k = els.findIndex((el) => {
      const r = el?.getBoundingClientRect();
      return !!r && clientY < r.top + r.height / 2;
    });
    return k < 0 ? rows.length : k;
  };
  const onGripDown = (e: PointerEvent<HTMLSpanElement>, index: number) => {
    if (e.button !== 0 || rows.length < 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from: index, slot: index });
  };
  const onGripMove = (e: PointerEvent<HTMLSpanElement>) => {
    if (!drag) return;
    const slot = slotAt(e.clientY);
    if (slot !== drag.slot) setDrag({ ...drag, slot });
  };
  const onGripUp = () => {
    if (!drag) return;
    const to = drag.slot > drag.from ? drag.slot - 1 : drag.slot;
    setDrag(null);
    move(drag.from, to);
  };

  const blocker = addPaintBlocker(fill);
  if (node.type === "text" || node.type === "icon") return null;

  return (
    <Section
      title="Relleno"
      summary={rows.length === 0 ? "Ninguno" : rows.length === 1 ? "1 relleno" : `${rows.length} rellenos`}
      action={
        <>
          <span role="status" aria-live="polite" className="sr-only">
            {announce}
          </span>
          <span role="status" aria-live="polite" className="sr-only">
            {removal.announcement}
          </span>
          <IconButton title="Añadir relleno" focusRole="add" disabled={blocker} onClick={() => send(addPaint(fill, doc))}>
            <Plus size={12} aria-hidden />
          </IconButton>
        </>
      }
    >
      {rows.length > 0 && (
        <div className="flex flex-col gap-1">
          {rows.map((row) => {
            const i = row.index;
            const dropBefore = drag && drag.slot === i && drag.slot !== drag.from && drag.slot !== drag.from + 1;
            const dropAfter = drag && i === rows.length - 1 && drag.slot === rows.length && drag.from !== rows.length - 1;
            return (
              <div
                key={i}
                role="group"
                aria-label={`Relleno ${i + 1}`}
                {...{ [FOCUS_ROW]: i }}
                ref={(el) => {
                  rowEls.current[i] = el;
                }}
                className={`group relative ${ROW} ${drag?.from === i ? "opacity-60" : ""}`}
              >
                {(dropBefore || dropAfter) && (
                  <span aria-hidden className={`pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-accent ${dropBefore ? "-top-[3px]" : "-bottom-[3px]"}`} />
                )}
                <span
                  aria-hidden
                  onPointerDown={(e) => onGripDown(e, i)}
                  onPointerMove={onGripMove}
                  onPointerUp={onGripUp}
                  // Cancelar (o perder la captura) no mueve nada: el orden no ha cambiado hasta soltar. Tras un
                  // `pointerup` normal también llega `lostpointercapture`; para entonces el movimiento ya se envió.
                  onPointerCancel={() => setDrag(null)}
                  onLostPointerCapture={() => setDrag(null)}
                  className={`grid h-7 cursor-grab touch-none place-items-center text-muted transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 active:cursor-grabbing motion-reduce:transition-none ${
                    drag?.from === i ? "opacity-100" : "opacity-0"
                  } ${rows.length < 2 ? "invisible" : ""}`}
                >
                  <GripVertical size={12} />
                </span>
                <PaintPopover
                  paint={row.paint}
                  index={i}
                  modes={modes}
                  otherImages={imageCount(fill, i)}
                  onChange={onPaint(i)}
                  trigger={() => (
                    <button
                      type="button"
                      aria-label={row.ariaLabel}
                      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                      data-tip={rows.length > 1 ? `${row.ariaLabel}. ⌥↑/⌥↓ para reordenar` : row.ariaLabel}
                      onKeyDown={(e) => onSwatchKeyDown(e, i)}
                      className={`relative block size-7 overflow-hidden rounded-md border border-line bg-checker aria-expanded:border-focus ${row.hidden ? "opacity-50" : ""}`}
                    >
                      <span aria-hidden className="absolute inset-0" style={{ background: paintPreviewCss(doc, row.paint, modes) }} />
                    </button>
                  )}
                />
                <div className={`min-w-0 ${row.hidden ? "opacity-50" : ""}`}>
                  <RowValue row={row} onColor={(color) => send(replacePaint(fill, i, { ...(row.paint as SolidPaint), color }))} open={() => swatch(i)?.click()} />
                </div>
                <OpacityInput value={row.opacity} onCommit={(n) => send(setPaintOpacity(fill, i, n))} />
                <EyeButton hidden={row.hidden} noun="relleno" onClick={() => send(togglePaint(fill, i))} />
                <IconButton
                  title="Quitar relleno"
                  focusRole="remove"
                  onClick={() => {
                    removal.arm(i, rows.length, "Relleno quitado");
                    send(removePaint(fill, i));
                  }}
                >
                  <Minus size={12} aria-hidden />
                </IconButton>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

/** Columna de valor: color editable (sólida) o el nombre del tipo, que abre el editor de pintura. */
function RowValue({ row, onColor, open }: { row: FillRow; onColor: (c: string) => void; open: () => void }) {
  if (row.kind === "solid") return <SolidValue value={(row.paint as SolidPaint).color} label={row.label} onCommit={onColor} />;
  const css = row.kind === "css";
  return (
    // El teclado abre el editor desde la muestra (que ya lleva este texto en su nombre): esto es un atajo de ratón.
    <div
      aria-hidden
      data-tip={row.tip ?? row.label}
      onClick={open}
      className={`flex h-7 min-w-0 cursor-pointer items-center rounded-md px-2 transition-colors duration-150 hover:bg-field motion-reduce:transition-none ${
        css ? "font-mono text-[11.5px] text-muted-hi" : "text-[12px] text-fg"
      }`}
    >
      <span className="min-w-0 truncate">{row.label}</span>
    </div>
  );
}

/** Color de una sólida en la fila: Enter o salir guardan; un valor inválido no se envía y queda en rojo. */
function SolidValue({ value, label, onCommit }: { value: string; label: string; onCommit: (c: string) => void }) {
  const [invalid, setInvalid] = useState(false);
  const draft = useDraft(label, (v) => {
    const c = typedColor(v);
    if (!c || c === value || c === label) return setInvalid(false);
    if (!isPaintableColor(c)) return setInvalid(true);
    setInvalid(false);
    onCommit(c);
  });
  return (
    <input
      aria-label="Color del relleno"
      aria-invalid={invalid || undefined}
      spellCheck={false}
      data-tip={invalid ? "Color no válido: usa un hex (#FF7A45), rgb() o una $variable" : undefined}
      className={`${fieldClass} font-mono text-[11.5px] ${invalid ? "ring-2 ring-danger/60" : ""}`}
      {...draft}
      onChange={(e) => {
        setInvalid(false);
        draft.onChange(e);
      }}
    />
  );
}

/** Opacidad de la capa en % (0–100; se ajusta al rango). Enter o salir guardan; Esc deshace. */
function OpacityInput({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  // Lo que no cambia el valor guardado (vacío, texto, «12abc», 150 con 100 ya puesto) vuelve a mostrar el guardado.
  const draft = useDraft(String(value), (raw) => {
    const n = parseNumberExpr(raw, value, { percentField: true });
    if (n === null) return false;
    const clamped = Math.round(Math.min(100, Math.max(0, n)));
    if (clamped === value) return false;
    onCommit(clamped);
  });
  return (
    <div className="relative min-w-0">
      <input
        aria-label="Opacidad del relleno"
        inputMode="numeric"
        className={`${fieldClass} pr-4 text-right text-[12px] tabular-nums`}
        {...draft}
      />
      <span aria-hidden className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-[11px] text-muted">
        %
      </span>
    </div>
  );
}
