/** Imágenes del chat (spec 007, B1–B3): clip, bandeja, capa de soltar, imágenes del historial y vista previa. */
import { ImageOff, Loader2, Paperclip, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MAX_ATTACHMENTS, attachmentUrl, type ChatAttachment } from "../../../core/agents/chat.ts";
import { ACCEPT, MAX_MESSAGE, addFiles, canPlace, describeAttachment, filesOf, placeAttachment, removeFromTray, useTray } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";

// ── Clip ─────────────────────────────────────────────────────────────────

export function AttachButton() {
  const count = useTray((s) => s.items.length);
  const full = count >= MAX_ATTACHMENTS;
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        aria-label={full ? `Adjuntar imagen. ${MAX_MESSAGE}` : "Adjuntar imagen"}
        data-tip={full ? MAX_MESSAGE : "Adjuntar imagen (PNG, JPG, WebP o GIF)"}
        aria-disabled={full || undefined}
        onClick={() => !full && input.current?.click()}
        className={`grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 motion-reduce:transition-none ${full ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi hover:text-fg"}`}
      >
        <Paperclip size={16} />
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          // Permite volver a elegir el mismo archivo.
          e.currentTarget.value = "";
          void addFiles(files);
        }}
      />
    </>
  );
}

// ── Bandeja ──────────────────────────────────────────────────────────────

export function AttachmentTray() {
  const items = useTray((s) => s.items);
  if (!items.length) return null;
  return (
    <ul aria-label="Imágenes adjuntas" className="flex flex-wrap gap-2 px-2.5 pt-2.5 pb-0.5">
      {items.map((item) => {
        const uploading = !item.attachment;
        return (
          <li
            key={item.key}
            data-tip={uploading ? `Subiendo «${item.name}»…` : item.name}
            aria-busy={uploading || undefined}
            className="group relative size-14 shrink-0 animate-pop-in motion-reduce:animate-none"
          >
            {item.preview ? (
              <img
                src={item.preview}
                alt={item.name}
                draggable={false}
                className={`size-14 rounded-lg border border-line object-cover ${uploading ? "opacity-50" : ""}`}
              />
            ) : (
              <span className="block size-14 rounded-lg border border-line bg-panel-hi" />
            )}
            {uploading && (
              <span className="pointer-events-none absolute inset-0 grid place-items-center text-fg">
                <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />
                <span className="sr-only">Subiendo</span>
              </span>
            )}
            <button
              aria-label={`Quitar «${item.name}»`}
              data-tip="Quitar"
              onClick={() => removeFromTray(item.key)}
              className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-canvas/80 text-fg opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:bg-canvas focus-visible:opacity-100 motion-reduce:transition-none"
            >
              <X size={11} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── Soltar ───────────────────────────────────────────────────────────────

const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");

/** Envuelve el compositor: al arrastrar archivos encima muestra «Suelta para adjuntar» y al soltar los adjunta. */
export function DropZone({ className, children }: { className: string; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  // Si el arrastre termina fuera (Esc, soltar en otro sitio) sin dragleave, la capa no se queda puesta.
  useEffect(() => {
    if (!over) return;
    const reset = () => {
      depth.current = 0;
      setOver(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [over]);
  return (
    <div
      className={className}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        depth.current = 0;
        setOver(false);
        void addFiles(filesOf(e.dataTransfer));
      }}
    >
      {children}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 z-10 rounded-[22px] bg-field transition-opacity duration-[120ms] ease-jav-out motion-reduce:transition-none ${over ? "opacity-100" : "opacity-0"}`}
      >
        {/* Fondo de campo debajo para que el texto del compositor no se cruce con el aviso. */}
        <div className="grid size-full place-items-center rounded-[22px] border border-dashed border-accent bg-accent/10 text-[12px] font-medium text-fg">Suelta para adjuntar</div>
      </div>
    </div>
  );
}

// ── Historial ────────────────────────────────────────────────────────────

/** Rejilla de miniaturas de 72 px sobre el texto del mensaje del usuario. */
export function MessageImages({ attachments }: { attachments: ChatAttachment[] }) {
  const [open, setOpen] = useState<{ attachment: ChatAttachment; keyboard: boolean } | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <ul aria-label="Imágenes del mensaje" className="flex flex-wrap justify-end gap-1.5">
        {attachments.map((a) => (
          <li key={a.id}>
            <Thumb
              attachment={a}
              onOpen={(el, keyboard) => {
                opener.current = el;
                setOpen({ attachment: a, keyboard });
              }}
            />
          </li>
        ))}
      </ul>
      {open && (
        <ImagePreview
          attachment={open.attachment}
          keyboard={open.keyboard}
          onClose={() => {
            setOpen(null);
            opener.current?.focus();
          }}
        />
      )}
    </>
  );
}

function Thumb({ attachment: a, onOpen }: { attachment: ChatAttachment; onOpen: (el: HTMLButtonElement, keyboard: boolean) => void }) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return (
      <span role="img" aria-label={`${a.name}: imagen no disponible`} data-tip="Imagen no disponible" className="grid size-[72px] place-items-center rounded-lg border border-line bg-field text-muted">
        <ImageOff size={16} />
      </span>
    );
  }
  return (
    <button
      aria-label={`Ver «${a.name}»`}
      data-tip={a.name}
      aria-haspopup="dialog"
      onClick={(e) => onOpen(e.currentTarget, e.detail === 0)}
      className="block size-[72px] overflow-hidden rounded-lg border border-line bg-field transition-[border-color] duration-150 hover:border-muted/60 motion-reduce:transition-none"
    >
      <img src={attachmentUrl(a)} alt={a.name} loading="lazy" draggable={false} onError={() => setMissing(true)} className="size-full object-cover" />
    </button>
  );
}

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]';

/** Vista previa centrada (diálogo modal): imagen, ficha y «Colocar en el canvas». Esc o clic fuera cierran. */
export function ImagePreview({ attachment: a, keyboard = false, onClose }: { attachment: ChatAttachment; keyboard?: boolean; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const hasDoc = useEditor((s) => !!s.doc);
  const connected = useEditor((s) => s.connected);
  const heavy = !canPlace(a);
  const blocked = heavy || !hasDoc || !connected;
  const reason = heavy
    ? "Pesa más de 3 MB: no se puede colocar en el canvas"
    : !connected
      ? "Sin conexión con el servidor Jav: no se puede colocar en el canvas"
      : !hasDoc
        ? "No hay ningún documento abierto: no se puede colocar en el canvas"
        : undefined;
  const reasonId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    // Con teclado, el foco va a la acción principal; con ratón (o si está bloqueada), al diálogo: sin anillo inesperado.
    ((keyboard && !blocked ? primary.current : null) ?? box.current)?.focus();
    // Esc en captura: cierra solo la vista previa y no llega a los atajos del canvas.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      // Foco atrapado dentro del diálogo.
      const list = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!list.length) return;
      const first = list[0]!;
      const last = list.at(-1)!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[70] grid place-items-center bg-canvas/70 p-4 animate-fade-in motion-reduce:animate-none" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`Vista previa de ${a.name}`}
        tabIndex={-1}
        className="flex max-w-[calc(80vw+24px)] animate-pop-in flex-col gap-3 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/50 outline-none motion-reduce:animate-none"
      >
        <img src={attachmentUrl(a)} alt={a.name} draggable={false} className="max-h-[80vh] max-w-[80vw] min-w-0 self-center rounded-lg bg-canvas object-contain" />
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[12px] text-muted tabular-nums" data-tip={describeAttachment(a)}>
            {describeAttachment(a)}
          </p>
          <button onClick={onClose} className="h-8 shrink-0 rounded-md px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none">
            Cerrar
          </button>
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
