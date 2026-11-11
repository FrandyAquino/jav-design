import { ChevronRight, WifiOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_SPEAKER_NOTES } from "../../../core/model/speakerNotes.ts";
import { sendOps } from "../../services/net.ts";
import { pushToast } from "../../state/toasts.ts";
import { NOTES_INTENT, notesCounter, notesOps } from "./slideNotesModel.ts";

const OPEN_KEY = "jav.slides.notesOpen";

function readOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Sección «Notas» al pie del panel Diapositivas (spec 036 · D4): salir del campo guarda un lote; Esc lo revierte. */
export function SlideNotesField({ slide, saved, connected }: { slide: { id: string; name: string } | null; saved: string; connected: boolean }) {
  const [open, setOpen] = useState(readOpen);
  const toggle = () => {
    setOpen(!open);
    try {
      globalThis.localStorage?.setItem(OPEN_KEY, open ? "0" : "1");
    } catch {
      /* sin almacenamiento: solo no se recuerda */
    }
  };
  return (
    <section aria-label="Notas del presentador" className="shrink-0 border-t border-line">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex h-8 w-full items-center gap-1.5 px-2 text-left text-[11px] text-muted outline-none transition-colors duration-150 hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none"
      >
        <ChevronRight size={12} aria-hidden="true" className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <span className="font-semibold">Notas</span>
        {slide && (
          <span className="min-w-0 flex-1 truncate" data-tip={slide.name}>
            · {slide.name}
          </span>
        )}
      </button>
      {open &&
        (slide ? (
          <NotesArea key={slide.id} slide={slide} saved={saved} connected={connected} />
        ) : (
          <p className="px-3 pb-3 text-[11px] leading-snug text-muted">Selecciona una diapositiva para escribir sus notas.</p>
        ))}
    </section>
  );
}

function NotesArea({ slide, saved, connected }: { slide: { id: string; name: string }; saved: string; connected: boolean }) {
  const [draft, setDraft] = useState(saved);
  const ref = useRef<HTMLTextAreaElement>(null);
  const focused = useRef(false);
  const escaped = useRef(false);

  // Con el campo enfocado manda el borrador; fuera de él sigue al documento (un agente puede cambiar las notas).
  useEffect(() => {
    if (!focused.current) setDraft(saved);
  }, [saved]);

  // Crece de 72 px hasta el tope de CSS (40 % de la ventana) y después hace scroll.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const commit = () => {
    const { ops, trimmed } = notesOps(slide.id, saved, draft);
    if (ops.length) sendOps(ops, NOTES_INTENT);
    if (trimmed) {
      pushToast({ message: `Las notas se recortaron a ${MAX_SPEAKER_NOTES.toLocaleString("es-ES")} caracteres`, tone: "info", actions: [], duration: 5000, group: "slide-notes" });
    }
  };

  const counter = notesCounter(draft.length);
  return (
    <div className="flex flex-col gap-1 px-2 pb-2">
      <textarea
        ref={ref}
        value={draft}
        readOnly={!connected}
        maxLength={MAX_SPEAKER_NOTES}
        rows={3}
        aria-label={`Notas del presentador de «${slide.name}»`}
        placeholder="Lo que quieres decir en esta diapositiva…"
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => {
          focused.current = true;
          escaped.current = false;
        }}
        onBlur={() => {
          focused.current = false;
          if (escaped.current) return;
          commit();
        }}
        onKeyDown={(e) => {
          // Los atajos de la lista y del canvas no deben actuar mientras se escribe.
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            escaped.current = true;
            setDraft(saved);
            e.currentTarget.blur();
          }
        }}
        className="max-h-[40vh] min-h-[72px] w-full resize-none overflow-y-auto rounded-md border border-transparent bg-field px-2.5 py-1.5 text-[12px] leading-snug text-fg outline-none transition-colors duration-150 placeholder:text-muted read-only:cursor-not-allowed read-only:opacity-60 hover:border-line focus-visible:border-accent motion-reduce:transition-none"
      />
      {!connected && (
        <p role="status" className="flex items-start gap-1.5 text-[11px] leading-snug text-muted">
          <WifiOff size={12} aria-hidden="true" className="mt-px shrink-0" />
          Sin conexión: podrás editar las notas al reconectar.
        </p>
      )}
      {counter && (
        <span aria-live="polite" className={`self-end text-[11px] tabular-nums ${counter.warn ? "text-role-critic" : "text-muted"}`}>
          {counter.label}
        </span>
      )}
    </div>
  );
}
