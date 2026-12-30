import { ChevronDown, WifiOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_SPEAKER_NOTES } from "../../../core/model/speakerNotes.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import { NOTES_INTENT, normalizeNotes, notesCounter, notesOps, notesWords } from "./slideNotesModel.ts";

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
    // Pen ha4WG · «Notes Block»: cabecera de 28 px con el recuento de palabras y el campo hundido.
    <section aria-label="Notas del presentador" className="flex shrink-0 flex-col gap-1.5">
      <button type="button" onClick={toggle} aria-expanded={open} className="jav-block-head w-full" data-tip={slide?.name}>
        <ChevronDown size={13} aria-hidden="true" className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
        <span className="jav-block-title">Notas del orador</span>
        <span className="jav-block-meta">{notesWords(saved)}</span>
      </button>
      {open &&
        (slide ? (
          <NotesArea key={slide.id} slide={slide} saved={saved} connected={connected} />
        ) : (
          <p className="text-[11px] leading-snug text-[var(--shell-muted)]">Selecciona una diapositiva para escribir sus notas.</p>
        ))}
    </section>
  );
}

/**
 * Notas que no llegaron a guardarse, por documento y diapositiva: siguen ahí al volver a ella. `base` es lo que había al
 * empezar a escribirlas, o `null` si ya se avisó de que otra persona las cambió (confirmarlas otra vez las guarda).
 */
const unsaved = new Map<string, { text: string; base: string | null }>();

function NotesArea({ slide, saved, connected }: { slide: { id: string; name: string }; saved: string; connected: boolean }) {
  const docId = useEditor((s) => s.docId);
  const key = `${docId}/${slide.id}`;
  const [draft, setDraft] = useState(() => unsaved.get(key)?.text ?? saved);
  const ref = useRef<HTMLTextAreaElement>(null);
  const focused = useRef(false);
  const escaped = useRef(false);
  /** Lo que había al entrar en el campo: sin escribir no se guarda nada. */
  const entered = useRef(saved);

  // Con el campo enfocado manda el borrador; fuera de él sigue al documento (un agente puede cambiar las notas).
  useEffect(() => {
    if (!focused.current) setDraft(unsaved.get(key)?.text ?? saved);
  }, [saved, key]);

  // Crece de 64 px hasta el tope de CSS (40 % de la ventana) y después hace scroll.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const commit = () => {
    if (draft === entered.current) {
      unsaved.delete(key);
      return setDraft(saved);
    }
    if (saved !== entered.current && saved !== draft) {
      unsaved.set(key, { text: draft, base: null });
      return void pushToast({ message: "Otra persona cambió estas notas mientras escribías", hint: "Lo tuyo sigue en el campo: vuelve a entrar y salir para guardarlo, o pulsa Esc para ver lo suyo.", tone: "info", actions: [], duration: 8000, group: "slide-notes" });
    }
    const { ops, trimmed } = notesOps(slide.id, saved, draft);
    if (ops.length) {
      const text = normalizeNotes(draft).text;
      if (trimmed) setDraft(text);
      unsaved.set(key, { text, base: entered.current });
      void sendConfirmedOps({ docId, page: useEditor.getState().pageId, ops, intent: NOTES_INTENT }).then(
        () => { if (unsaved.get(key)?.text === text) unsaved.delete(key); },
        (error: unknown) => {
          if (unsaved.get(key)?.text === text) unsaved.set(key, { text, base: null });
          pushToast({ message: error instanceof Error ? error.message : String(error), hint: "Lo tuyo sigue en el campo: vuelve a entrar y salir para guardarlo, o pulsa Esc para ver lo guardado.", tone: "info", actions: [], duration: 8000, group: "slide-notes" });
        },
      );
    } else unsaved.delete(key);
    if (trimmed) {
      pushToast({ message: `Las notas se recortaron a ${MAX_SPEAKER_NOTES.toLocaleString("es-ES")} caracteres`, tone: "info", actions: [], duration: 5000, group: "slide-notes" });
    }
  };

  const counter = notesCounter(draft.length);
  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={ref}
        value={draft}
        readOnly={!connected}
        maxLength={MAX_SPEAKER_NOTES}
        rows={3}
        aria-label={`Notas del presentador de «${slide.name}»`}
        // El diseño dice «Lo que dirás en la diapositiva N. Solo tú lo ves al presentar.»; `present-notes-field`
        // (scripts/shots/sprint8Present.ts) fija este texto, así que se conserva hasta actualizar esa comprobación.
        placeholder="Lo que quieres decir en esta diapositiva…"
        onChange={(e) => {
          setDraft(e.target.value);
          // Desde la primera tecla: si el campo desaparece con el foco dentro, al volver sigue lo escrito.
          unsaved.set(key, { text: e.target.value, base: entered.current });
        }}
        onFocus={() => {
          focused.current = true;
          entered.current = unsaved.get(key)?.base ?? saved;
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
            unsaved.delete(key);
            setDraft(saved);
            e.currentTarget.blur();
          }
        }}
        className="jav-well max-h-[40vh] min-h-16 overflow-y-auto read-only:cursor-not-allowed read-only:opacity-60"
      />
      {!connected && (
        <p role="status" className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--shell-muted)]">
          <WifiOff size={12} aria-hidden="true" className="mt-px shrink-0" />
          Sin conexión: podrás editar las notas al reconectar.
        </p>
      )}
      {counter && (
        <span aria-live="polite" className={`self-end text-[11px] tabular-nums ${counter.warn ? "text-role-critic" : "text-[var(--shell-faint)]"}`}>
          {counter.label}
        </span>
      )}
    </div>
  );
}
