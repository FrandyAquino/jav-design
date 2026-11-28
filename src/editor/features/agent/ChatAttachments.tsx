/** Imágenes del chat (spec 007 B1–B3, spec 009 D): clip, bandeja, capa de soltar, imágenes del historial y galería. */
import { ImageOff, Loader2, Maximize2, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { MAX_ATTACHMENTS, attachmentUrl, type ChatAttachment } from "../../../core/agents/chat.ts";
import { ACCEPT, MAX_MESSAGE, addFiles, describeAttachment, filesOf, focusAfterClose, removeFromTray, trayItemInfo, trayThumbSrc, useTray } from "../../services/attachments.ts";
import { ImageGallery, type GalleryItem } from "./ImageGallery.tsx";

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

/**
 * Miniatura ampliable (bandeja 56 px, mensajes 72 px): imagen entera con `object-contain` sobre `bg-canvas`
 * (sin recorte central) y, al pasar el puntero o con foco, un velo con el icono de ampliar.
 */
function Thumb({
  src,
  name,
  size,
  busy = false,
  badge,
  onOpen,
}: {
  src?: string;
  name: string;
  size: "tray" | "message";
  busy?: boolean;
  /** Insignia de esquina («Selección»): forma parte del nombre accesible. */
  badge?: string;
  onOpen: (el: HTMLButtonElement, keyboard: boolean) => void;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  // Por fuente: si la miniatura pasa del `blob:` local a la URL del servidor, se vuelve a intentar.
  const missing = !busy && (!src || failed === src);
  const box = size === "tray" ? "size-14" : "size-[72px]";
  return (
    <button
      data-thumb
      aria-label={`Ver «${name}»${badge ? `. ${badge}` : ""}${missing ? ". Imagen no disponible" : ""}`}
      data-tip={missing ? "Imagen no disponible" : busy ? `Subiendo «${name}»…` : name}
      aria-haspopup="dialog"
      onClick={(e) => onOpen(e.currentTarget, e.detail === 0)}
      className={`group/thumb relative block ${box} overflow-hidden rounded-lg border border-line bg-canvas transition-[border-color] duration-150 hover:border-muted/60 motion-reduce:transition-none`}
    >
      {missing ? (
        <span role="img" aria-label="Imagen no disponible" className="grid size-full place-items-center bg-field text-muted">
          <ImageOff size={16} aria-hidden />
        </span>
      ) : src ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(src)} className={`size-full object-contain ${busy ? "opacity-50" : ""}`} />
      ) : null}
      {busy && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center text-fg transition-opacity duration-150 group-hover/thumb:opacity-0 group-focus-visible/thumb:opacity-0 motion-reduce:transition-none">
          <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />
          <span className="sr-only">Subiendo</span>
        </span>
      )}
      {badge && (
        <span aria-hidden className="pointer-events-none absolute bottom-1 left-1 rounded bg-canvas/80 px-1 text-[11px] leading-4 text-fg">
          {badge}
        </span>
      )}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 grid place-items-center bg-canvas/50 text-fg opacity-0 transition-opacity duration-150 group-hover/thumb:opacity-100 group-focus-visible/thumb:opacity-100 motion-reduce:transition-none"
      >
        <Maximize2 size={14} />
      </span>
    </button>
  );
}

interface Opened {
  key: string;
  index: number;
  keyboard: boolean;
}

/** Devuelve el foco a la miniatura `key` de `list` o, si ya no está, a `fallback()`. */
function refocus(list: HTMLElement | null, key: string | null, fallback: () => HTMLElement | null | undefined) {
  // Tras el render que quita la miniatura (Quitar desde la galería).
  requestAnimationFrame(() => {
    const el = key ? list?.querySelector<HTMLElement>(`[data-thumb-key="${CSS.escape(key)}"] [data-thumb]`) : null;
    (el ?? fallback())?.focus();
  });
}

export function AttachmentTray() {
  const items = useTray((s) => s.items);
  const [open, setOpen] = useState<Opened | null>(null);
  const remembered = useRef<Opened | null>(null);
  if (open) remembered.current = open;
  const list = useRef<HTMLUListElement>(null);
  // Se recuerda el elemento del compositor para cuando la bandeja se vacía y la lista desaparece.
  const zone = useRef<HTMLElement | null>(null);
  if (!items.length && !open) return null;
  const gallery: GalleryItem[] = items.map((i) => ({ key: i.key, src: trayThumbSrc(i), name: i.name, info: trayItemInfo(i), attachment: i.attachment }));
  return (
    <>
      {items.length > 0 && (
        <ul ref={list} aria-label="Imágenes adjuntas" className="flex flex-wrap gap-2 px-2.5 pt-2.5 pb-0.5">
          {items.map((item, index) => {
            const uploading = !item.attachment;
            return (
              <li key={item.key} data-thumb-key={item.key} aria-busy={uploading || undefined} className="group relative size-14 shrink-0 animate-pop-in motion-reduce:animate-none">
                <Thumb
                  src={trayThumbSrc(item)}
                  name={item.name}
                  size="tray"
                  busy={uploading}
                  onOpen={(el, keyboard) => {
                    zone.current = el.closest<HTMLElement>("[data-attach-zone]");
                    setOpen({ key: item.key, index, keyboard });
                  }}
                />
                <button
                  aria-label={`Quitar «${item.name}»`}
                  data-tip="Quitar"
                  onClick={() => removeFromTray(item.key)}
                  className="absolute top-0 right-0 grid size-6 place-items-center rounded-full bg-canvas/80 text-fg opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-canvas focus-visible:opacity-100 motion-reduce:transition-none"
                >
                  <X size={11} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {remembered.current && (
        <ImageGallery
          open={!!open}
          items={gallery}
          index={remembered.current.index}
          keyboard={remembered.current.keyboard}
          onRemove={removeFromTray}
          onClose={() => setOpen(null)}
          returnFocus={() => {
            const last = remembered.current;
            if (!last) return;
            const keys = useTray.getState().items.map((i) => i.key);
            refocus(list.current, focusAfterClose(keys, last.key, last.index), () => zone.current?.querySelector("textarea"));
          }}
        />
      )}
    </>
  );
}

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
      data-attach-zone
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

/** Insignia de la captura automática de la selección (spec 022 · D6): la imagen es el estado antes del turno. */
export const SELECTION_BADGE = "Selección";

/** Rejilla de miniaturas de 72 px sobre el texto del mensaje del usuario; abren la galería del mensaje. */
export function MessageImages({ attachments }: { attachments: ChatAttachment[] }) {
  const [open, setOpen] = useState<Opened | null>(null);
  const remembered = useRef<Opened | null>(null);
  if (open) remembered.current = open;
  const list = useRef<HTMLUListElement>(null);
  const gallery: GalleryItem[] = attachments.map((a) => ({ key: a.id, src: attachmentUrl(a), name: a.name, info: describeAttachment(a), attachment: a }));
  return (
    <>
      <ul ref={list} aria-label="Imágenes del mensaje" className="flex flex-wrap justify-end gap-1.5">
        {attachments.map((a, index) => (
          <li key={a.id} data-thumb-key={a.id}>
            <Thumb src={attachmentUrl(a)} name={a.name} size="message" badge={a.source === "selection" ? SELECTION_BADGE : undefined} onOpen={(_, keyboard) => setOpen({ key: a.id, index, keyboard })} />
          </li>
        ))}
      </ul>
      {remembered.current && (
        <ImageGallery
          open={!!open}
          items={gallery}
          index={remembered.current.index}
          keyboard={remembered.current.keyboard}
          onClose={() => setOpen(null)}
          returnFocus={() => refocus(list.current, remembered.current?.key ?? null, () => null)}
        />
      )}
    </>
  );
}
