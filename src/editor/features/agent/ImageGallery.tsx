/** Galería de imágenes del chat (spec 009, D.3): lightbox modal con flechas, contador, ficha, Quitar y Colocar. */
import { MAX_CANVAS_IMAGE_BYTES } from "../../../core/agents/chat.ts";
import { ChevronLeft, ChevronRight, ImageOff, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatAttachment } from "../../../core/agents/chat.ts";
import { canPlace, galleryMove, placeAttachment } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";

export interface GalleryItem {
  /** Identidad estable (clave de bandeja o id del adjunto). */
  key: string;
  src?: string;
  name: string;
  /** Ficha: «captura.png · 1280 × 720 · PNG · 112 KB» o «… · Subiendo…». */
  info: string;
  /** Sin adjunto (aún sube) no se ofrece «Colocar en el canvas». */
  attachment?: ChatAttachment;
}

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]';

const ARROW =
  "absolute top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-panel-hi/90 text-fg shadow-md shadow-black/30 transition-[background-color,opacity] duration-150 hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-panel-hi/90 motion-reduce:transition-none";

const SECONDARY = "h-8 shrink-0 rounded-md px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none";

/**
 * Lightbox de un conjunto de imágenes (las de la bandeja o las de un mensaje). Esc o clic fuera cierran;
 * ←/→ e Inicio/Fin cambian de imagen; Tab queda dentro. `items` puede cambiar mientras está abierta
 * (Quitar): se queda en el mismo índice, que ahora es la siguiente, y cierra si no queda ninguna.
 */
export function ImageGallery({
  items,
  index: initial,
  keyboard = false,
  onClose,
  onRemove,
}: {
  items: GalleryItem[];
  index: number;
  keyboard?: boolean;
  onClose: () => void;
  onRemove?: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [rawIndex, setIndex] = useState(initial);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const hasDoc = useEditor((s) => !!s.doc);
  const connected = useEditor((s) => s.connected);
  const reasonId = useId();
  const infoId = useId();

  const count = items.length;
  const index = Math.min(Math.max(0, rawIndex), Math.max(0, count - 1));
  const item = items[index];
  const multi = count > 1;

  const close = useRef(onClose);
  close.current = onClose;
  const nav = useRef({ index, count });
  nav.current = { index, count };

  // Se quitó la última imagen: no queda nada que mostrar.
  useEffect(() => {
    if (!count) close.current();
  }, [count]);

  useEffect(() => {
    // Con teclado, el foco va a la acción principal; con ratón (o si está bloqueada), al diálogo: sin anillo inesperado.
    const target = keyboard && primary.current && primary.current.getAttribute("aria-disabled") !== "true" ? primary.current : box.current;
    target?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Esc en captura: cierra solo la galería y no llega a los atajos del canvas.
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        e.preventDefault();
        close.current();
        return;
      }
      const next = galleryMove(nav.current.index, nav.current.count, e.key);
      if (next !== null && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.stopPropagation();
        e.preventDefault();
        setIndex(next);
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const list = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!list.length) {
        e.preventDefault();
        return;
      }
      const first = list[0]!;
      const last = list.at(-1)!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === box.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Si la flecha con foco queda deshabilitada en un extremo, el foco no se pierde en <body>.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled && box.current?.contains(active)) box.current.focus();
  }, [index]);

  if (!item) return null;

  const a = item.attachment;
  // Captura en curso: aún no hay imagen ni adjunto; no es un error de carga.
  const pending = !item.src && !a;
  const missing = !pending && (!item.src || failed.has(item.src));
  const heavy = !!a && !canPlace(a);
  const blocked = pending || missing || heavy || !hasDoc || !connected;
  const reason = !a
    ? undefined
    : missing
      ? "La imagen no está disponible: no se puede colocar en el canvas"
      : heavy
      ? `Pesa más de ${MAX_CANVAS_IMAGE_BYTES / (1024 * 1024)} MB: no se puede colocar en el canvas`
      : !connected
        ? "Sin conexión con el servidor Jav: no se puede colocar en el canvas"
        : !hasDoc
          ? "No hay ningún documento abierto: no se puede colocar en el canvas"
          : undefined;
  const first = index === 0;
  const last = index === count - 1;

  return createPortal(
    <div className="fixed inset-0 z-[70] grid place-items-center bg-canvas/70 p-4 animate-fade-in motion-reduce:animate-none" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`Vista previa de «${item.name}»`}
        aria-describedby={infoId}
        tabIndex={-1}
        className="flex max-w-[calc(80vw+24px)] min-w-[280px] animate-pop-in flex-col gap-3 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/50 outline-none motion-reduce:animate-none"
      >
        <div className="relative grid min-w-0 place-items-center">
          {pending ? (
            <span role="img" aria-label={`${item.name}: capturando`} className="grid h-[160px] w-[240px] max-w-full place-items-center rounded-lg border border-line bg-field text-muted">
              <span className="flex flex-col items-center gap-2 text-[12px]">
                <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />
                Capturando…
              </span>
            </span>
          ) : missing ? (
            <span role="img" aria-label={`${item.name}: imagen no disponible`} className="grid h-[160px] w-[240px] max-w-full place-items-center rounded-lg border border-line bg-field text-muted">
              <span className="flex flex-col items-center gap-2 text-[12px]">
                <ImageOff size={16} aria-hidden />
                Imagen no disponible
              </span>
            </span>
          ) : (
            <img
              key={item.key}
              src={item.src}
              alt={item.name}
              draggable={false}
              onError={() => setFailed((prev) => new Set(prev).add(item.src!))}
              className="max-h-[80vh] max-w-[80vw] min-w-0 animate-fade-in rounded-lg bg-canvas object-contain motion-reduce:animate-none"
            />
          )}
          {multi && (
            <>
              <button
                aria-label="Anterior"
                data-tip={first ? "Es la primera" : "Anterior"}
                aria-keyshortcuts="ArrowLeft"
                disabled={first}
                onClick={() => setIndex(index - 1)}
                className={`${ARROW} left-2`}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                aria-label="Siguiente"
                data-tip={last ? "Es la última" : "Siguiente"}
                aria-keyshortcuts="ArrowRight"
                disabled={last}
                onClick={() => setIndex(index + 1)}
                className={`${ARROW} right-2`}
              >
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p id={infoId} className="flex min-w-0 flex-[1_1_160px] items-center gap-2 text-[12px] text-muted tabular-nums">
            {multi && (
              <span className="shrink-0 text-fg" aria-live="polite">
                {index + 1} de {count}
              </span>
            )}
            <span className="min-w-0 truncate" data-tip={item.info}>
              {item.info}
            </span>
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {onRemove && (
              <button onClick={() => onRemove(item.key)} className={SECONDARY}>
                Quitar
              </button>
            )}
            <button onClick={onClose} className={SECONDARY}>
              Cerrar
            </button>
            {a && (
              <button
                ref={primary}
                aria-disabled={blocked || undefined}
                aria-describedby={reason ? reasonId : undefined}
                data-tip={reason}
                onClick={() => {
                  if (blocked) return;
                  if (placeAttachment(a)) onClose();
                }}
                className={`h-8 shrink-0 rounded-md px-3 text-[12px] font-medium transition-[background-color,transform] duration-100 motion-reduce:transition-none ${blocked ? "cursor-not-allowed border border-line bg-field text-muted" : "bg-accent text-white hover:bg-accent-hi active:scale-[0.97] motion-reduce:active:scale-100"}`}
              >
                Colocar en el canvas
              </button>
            )}
          </div>
        </div>
        {reason && (
          // Sin token de aviso con contraste AA para texto pequeño: muted (5,5:1 sobre panel) + icono.
          <p id={reasonId} className="-mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
            <TriangleAlert size={12} className="shrink-0" aria-hidden />
            <span className="min-w-0">{reason}</span>
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
