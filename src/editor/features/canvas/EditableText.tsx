import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { isSafeHref } from "../../../core/model/safe.ts";
import { linkAt, rangeHas, remapRuns, setLink, toggleMark, type BaseMarks, type TextRun } from "../../../core/model/textRuns.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { boundEditOps } from "../../../core/operations/instanceOps.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { confirmPendingEdits, sendConfirmedOps, UnknownSaveOutcome } from "../../services/net.ts";
import { matchesCommand } from "../../state/appHotkeys.ts";
import { useEditor } from "../../state/store.ts";
import { textStyleKey } from "../../state/transformActions.ts";
import { pushToast } from "../../state/toasts.ts";
import { editorText, paintRuns, readSelection, writeSelection } from "./richTextDom.ts";
import { acceptedBase, confirmedState, editKind, reconcileConfirmed, UNCERTAIN_SAVE, nextGeneration, pinCurrent, planTextSave, sameState, TextEditHistory, type EditKind, type HistoryEntry, type TextEditPin } from "./editableTextSave.ts";
import css from "./EditableText.module.css";

const platform = keyPlatform();

/**
 * Texto en edición en el lienzo (U9). React pinta el contenedor una vez; los hijos (trozos con marcas) los
 * construye `richTextDom` y se remapean con `remapRuns` en cada entrada fuera de una composición IME. Formatear
 * (⌘B, ⌘I o la barra) guarda texto + tramos en un único `update` ligado al documento y a lo leído
 * (`expectedTextRuns`); si el texto cambió mientras tanto, el borrador sigue abierto con el error y Esc lo descarta.
 */
export default function EditableText({ id, node, style }: { id: string; node: JavNode; style: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const setEditing = useEditor((s) => s.setEditingText);
  const initialText = node.text ?? "";
  const draft = useRef<{ text: string; runs: TextRun[] | undefined }>({ text: initialText, runs: node.textRuns });
  // Lo último confirmado: base del remapeo del servidor y de la guarda de concurrencia.
  const saved = useRef<{ text: string; runs: TextRun[] | undefined }>({ text: initialText, runs: node.textRuns });
  const composing = useRef(false);
  const lastSel = useRef<[number, number] | null>(null);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  // Destino fijado al montar; `alive` deja de coincidir al desmontar (cambio de documento, página o capa).
  const pin = useRef<TextEditPin | null>(null);
  const alive = useRef(0);
  if (!pin.current) {
    const { docId, pageId } = useEditor.getState();
    pin.current = { docId, pageId, id, generation: nextGeneration() };
    alive.current = pin.current.generation;
  }
  const [error, setError] = useState<string | null>(null);
  const [link, setLinkState] = useState<{ value: string; error: string | null } | null>(null);
  const [marks, setMarks] = useState({ bold: false, italic: false });
  const [rect, setRect] = useState<DOMRect | null>(null);
  const base: BaseMarks = useMemo(() => ({ bold: Number(style.fontWeight ?? 400) >= 600, italic: style.fontStyle === "italic" }), [style.fontWeight, style.fontStyle]);
  // Texto vinculado a una propiedad del componente: el valor es una cadena, el formato se edita en el componente.
  const bound = useMemo(() => {
    const doc = useEditor.getState().doc;
    return !!doc && boundEditOps(doc, id, { text: initialText }) !== null;
  }, [id, initialText]);

  const refreshMarks = () => {
    const el = ref.current;
    const sel = el ? readSelection(el) : null;
    if (sel) lastSel.current = sel;
    const s = sel ?? lastSel.current;
    const { text, runs } = draft.current;
    setMarks(s && s[0] < s[1] ? { bold: rangeHas(text, runs, s[0], s[1], "bold", base), italic: rangeHas(text, runs, s[0], s[1], "italic", base) } : { bold: false, italic: false });
    if (el) setRect(el.getBoundingClientRect());
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    paintRuns(el, draft.current.text, draft.current.runs);
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    refreshMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Al desmontar (clic en el lienzo, otra página, otra capa…) lo que falte por guardar se envía igualmente: sin esto,
  // el guardado en cola encontraba la edición ya cerrada y el borrador se perdía. Solo Esc descarta.
  const discarded = useRef(false);
  const discard = () => { discarded.current = true; setEditing(null); };
  useLayoutEffect(() => {
    alive.current = pin.current!.generation;
    const el = ref.current;
    return () => {
      alive.current = 0;
      if (discarded.current) return;
      // Una composición IME a medias aún no pasó por `sync`: se lee del DOM, que en este punto sigue montado.
      const text = el ? editorText(el) : draft.current.text;
      if (text !== draft.current.text) draft.current = { text, runs: remapRuns(draft.current.text, draft.current.runs, text) };
      // Siempre tras los guardados en curso: solo entonces se sabe si falta algo (p. ej. un formato enviado y ya deshecho).
      void chain.current.then(saveDetached, saveDetached);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `beforeinput` nativo (el `onBeforeInput` de React no informa de borrados ni de `inputType`).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onBefore = (e: InputEvent) => {
      // Deshacer/rehacer desde el menú del sistema: también el historial local.
      if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
        e.preventDefault();
        if (e.inputType === "historyUndo") undoLocal();
        else redoLocal();
        return;
      }
      if (!composing.current) before.current = { entry: entryNow(), kind: editKind(e.inputType) };
    };
    el.addEventListener("beforeinput", onBefore);
    return () => el.removeEventListener("beforeinput", onBefore);
  });

  useEffect(() => {
    const onSel = () => { if (ref.current && document.activeElement === ref.current) refreshMarks(); };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  });

  // Historial local (⌘Z/⇧⌘Z mientras se edita): repintar el DOM borra el deshacer nativo del navegador.
  const history = useRef(new TextEditHistory());
  const before = useRef<{ entry: HistoryEntry; kind: EditKind } | null>(null);
  const entryNow = (): HistoryEntry => ({ ...draft.current, sel: (ref.current && readSelection(ref.current)) ?? lastSel.current });

  /** Lee el DOM, remapea los tramos y vuelve a pintar conservando la selección. */
  const sync = () => {
    const el = ref.current;
    if (!el || composing.current) return;
    const sel = readSelection(el);
    const text = editorText(el);
    const step = before.current;
    before.current = null;
    if (text !== draft.current.text) history.current.record(step?.entry ?? { ...draft.current, sel: lastSel.current }, step?.kind ?? "other", Date.now());
    draft.current = { text, runs: remapRuns(draft.current.text, draft.current.runs, text) };
    paintRuns(el, text, draft.current.runs);
    if (sel) writeSelection(el, Math.min(sel[0], text.length), Math.min(sel[1], text.length));
    refreshMarks();
  };

  const current = () => pinCurrent(pin.current!, alive.current, useEditor.getState());

  /** Guarda el borrador tal como está al ejecutarse, solo si el destino fijado sigue vigente antes y después. */
  // Un resultado sin comprobar bloquea esta edición: ni lo que ya estaba en cola ni nada posterior se envía (aunque la
  // guarda lo rechazaría). Solo se sale con Esc, sin reenviar.
  const uncertain = useRef(false);
  /** Lote aceptado al cerrar sin poder leer su resultado: solo impide enviar lo que quede (ver `acceptedBase`). */
  const unreliable = useRef(false);
  const [latched, setLatched] = useState(false);
  const latch = () => { uncertain.current = true; setLatched(true); };
  const doSave = async (closing: boolean): Promise<boolean> => {
    if (uncertain.current || !current()) return false;
    const target = pin.current!;
    const snapshot = { ...draft.current };
    const plan = planTextSave(useEditor.getState().doc, id, snapshot, saved.current, closing);
    if (!plan) return true;
    try {
      await sendConfirmedOps({ docId: target.docId, page: target.pageId, intent: plan.intent, ops: plan.ops });
      if (plan.deletes) {
        // La capa ya no existe: no hay texto que confirmar ni borrador que guardar al desmontar.
        discarded.current = true;
        if (current()) setEditing(null);
        return true;
      }
      // La confirmación del lote puede llegar antes que su delta: hay que alcanzar la revisión confirmada y leer de
      // ella el estado RESUELTO. Si no se alcanza, o el destino ya no es este, nada se da por confirmado ni se reenvía.
      // `doc:confirm` informa una sola vez de un lote rechazado antes en este socket (p. ej. un conflicto ya avisado)
      // y limpia la marca; este lote ya fue aceptado, así que un segundo intento da la revisión de verdad.
      const confirm = () => confirmPendingEdits(target.docId).then(() => true, () => false);
      const here = () => useEditor.getState().docId === target.docId;
      const reached = (await confirm()) || (here() && (await confirm()));
      if (!current()) {
        // Aceptado con la edición ya cerrada: es la base de lo que quede por guardar (`saveDetached`).
        const base = acceptedBase(reached && here() ? confirmedState(useEditor.getState().doc, id) : null, snapshot, bound);
        saved.current = base.saved;
        unreliable.current = !base.reliable;
        return false;
      }
      const outcome = reconcileConfirmed(reached ? confirmedState(useEditor.getState().doc, id) : null, snapshot);
      if (outcome.kind === "uncertain") {
        latch();
        return false;
      }
      const next = outcome.state;
      // Invariante: `saved` es la base de la siguiente guarda. El borrador solo se sustituye si nadie lo tocó.
      saved.current = next;
      if (bound && !sameState(draft.current, snapshot)) {
        // Texto vinculado: las marcas no son de la persona (son del componente). Lo escrito después se conserva y
        // sus marcas se normalizan contra lo confirmado, para que nunca quede una diferencia que no se puede guardar.
        const runs = remapRuns(next.text, next.runs, draft.current.text);
        if (!sameState({ text: draft.current.text, runs }, draft.current)) {
          draft.current = { text: draft.current.text, runs };
          const el = ref.current;
          if (el) {
            const sel = readSelection(el);
            paintRuns(el, draft.current.text, runs);
            if (sel && document.activeElement === el) writeSelection(el, sel[0], sel[1]);
          }
        }
      } else if (sameState(draft.current, snapshot) && !sameState(next, snapshot)) {
        draft.current = next;
        const el = ref.current;
        if (el) {
          const sel = readSelection(el);
          paintRuns(el, next.text, next.runs);
          if (sel && document.activeElement === el) writeSelection(el, Math.min(sel[0], next.text.length), Math.min(sel[1], next.text.length));
        }
      }
      setError(null);
      return true;
    } catch (err) {
      if (!current()) {
        if (err instanceof UnknownSaveOutcome) uncertain.current = true;
        return false;
      }
      // Enviado sin respuesta (plazo o conexión perdida): resultado desconocido, igual que una revisión inalcanzable.
      if (err instanceof UnknownSaveOutcome) {
        latch();
        return false;
      }
      const message = err instanceof Error ? err.message.replace(/^op\[\d+\]: /, "") : "No se pudo guardar el texto.";
      setError(`${message} Tu borrador sigue abierto; pulsa Esc para descartarlo.`);
      return false;
    }
  };
  const save = (closing = false) => {
    const run = () => doSave(closing);
    return (chain.current = chain.current.then(run, run));
  };

  /**
   * Último guardado de una edición ya cerrada, tras los que estuvieran en curso. Misma guarda de concurrencia y un solo
   * intento; si no se puede guardar, el texto se ofrece para copiarlo en vez de perderse en silencio.
   */
  const saveDetached = async (): Promise<void> => {
    if (discarded.current) return;
    const { docId, pageId } = pin.current!;
    const { text } = draft.current;
    const keep = (message: string) => pushToast({
      message, tone: "info", duration: 0,
      actions: [{ label: "Copiar texto", run: () => void navigator.clipboard.writeText(text).catch(() => keep("No se pudo copiar el texto. Vuelve a intentarlo.")) }],
    });
    if (uncertain.current) {
      keep("No se pudo confirmar si el último cambio del texto se guardó. Revisa la capa.");
      return;
    }
    const state = useEditor.getState();
    const plan = planTextSave(state.docId === docId ? state.doc : null, id, draft.current, saved.current, true);
    if (!plan) return;
    if (unreliable.current) {
      keep("No se guardó lo último que escribiste: no se pudo comprobar el cambio anterior.");
      return;
    }
    try {
      await sendConfirmedOps({ docId, page: pageId, intent: plan.intent, ops: plan.ops });
    } catch (err) {
      // Otro escribió en la capa que se iba a borrar vacía: lo suyo se queda y no hay texto que copiar.
      if (plan.deletes && !(err instanceof UnknownSaveOutcome)) return;
      const reason = err instanceof Error ? err.message.replace(/^op\[\d+\]: /, "") : "";
      keep(err instanceof UnknownSaveOutcome ? "No se pudo confirmar si el texto se guardó. Revisa la capa." : `No se guardó el texto. ${reason}`.trim());
    }
  };

  /** Cierra la edición solo tras confirmar y solo si sigue siendo esta (nunca otra edición abierta después). */
  const finish = () => {
    void save(true).then((ok) => {
      if (!ok || !current()) return;
      // Si se siguió editando mientras llegaba la confirmación, no se cierra: con el foco dentro la edición sigue;
      // sin él, se guarda también lo nuevo antes de cerrar.
      const focused = ref.current === document.activeElement || !!barRef.current?.contains(document.activeElement);
      if (focused) return;
      // Progreso garantizado: solo se repite si hay algo que el planificador enviaría de verdad.
      if (planTextSave(useEditor.getState().doc, id, draft.current, saved.current, true)) finish();
      else setEditing(null);
    });
  };

  /** Restaura un paso del historial local (texto, tramos y selección) sin guardar: se guarda al formatear o salir. */
  const restore = (entry: HistoryEntry | null) => {
    const el = ref.current;
    if (!el || !entry) return;
    draft.current = { text: entry.text, runs: entry.runs };
    paintRuns(el, entry.text, entry.runs);
    el.focus();
    if (entry.sel) writeSelection(el, Math.min(entry.sel[0], entry.text.length), Math.min(entry.sel[1], entry.text.length));
    refreshMarks();
  };
  const undoLocal = () => restore(history.current.undo(entryNow()));
  const redoLocal = () => restore(history.current.redo(entryNow()));

  const applyRuns = (runs: TextRun[] | undefined, sel: [number, number]) => {
    const el = ref.current;
    if (!el) return;
    history.current.record({ ...draft.current, sel }, "format", Date.now());
    draft.current = { text: draft.current.text, runs };
    paintRuns(el, draft.current.text, runs);
    el.focus();
    writeSelection(el, sel[0], sel[1]);
    refreshMarks();
    void save();
  };

  const selection = (): [number, number] | null => {
    const el = ref.current;
    const s = (el && readSelection(el)) ?? lastSel.current;
    return s && s[0] < s[1] ? s : null;
  };

  const format = (mark: "bold" | "italic") => {
    // Bloqueada por un resultado sin comprobar: el formato no se aplica y el aviso permanece.
    if (bound || composing.current || uncertain.current) return;
    const s = selection();
    if (!s) {
      setError("Selecciona parte del texto para darle formato.");
      return;
    }
    setError(null);
    applyRuns(toggleMark(draft.current.text, draft.current.runs, s[0], s[1], mark, base), s);
  };

  const openLink = () => {
    const s = selection();
    if (bound || uncertain.current || !s) {
      if (!s) setError("Selecciona parte del texto para enlazarla.");
      return;
    }
    lastSel.current = s;
    setLinkState({ value: linkAt(draft.current.text, draft.current.runs, s[0], s[1]) ?? "https://", error: null });
  };

  const applyLink = (href: string | null) => {
    const s = lastSel.current;
    if (!s || s[0] >= s[1]) return;
    if (href !== null && !isSafeHref(href.trim())) {
      setLinkState((l) => l && { ...l, error: "Enlace no válido: usa https://, mailto:, tel:, #ancla o una ruta que empiece por /." });
      return;
    }
    setLinkState(null);
    applyRuns(setLink(draft.current.text, draft.current.runs, s[0], s[1], href === null ? null : href.trim()), s);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const native = e.nativeEvent;
    if (native.isComposing) return;
    // ⌘Z/⇧⌘Z (los mismos atajos del editor) recorren el historial local mientras se edita.
    if (matchesCommand("editor.undo", native, platform)) {
      e.preventDefault();
      undoLocal();
      return;
    }
    if (matchesCommand("editor.redo", native, platform)) {
      e.preventDefault();
      redoLocal();
      return;
    }
    if (matchesCommand("textEdit.bold", native, platform)) {
      e.preventDefault();
      // `repeat: "once"` del registro: mantener la tecla no alterna el formato una y otra vez.
      if (!native.repeat) format("bold");
      return;
    }
    if (matchesCommand("textEdit.italic", native, platform)) {
      e.preventDefault();
      if (!native.repeat) format("italic");
      return;
    }
    // Subrayado y tamaño valen para la capa entera (los tramos solo llevan negrita, cursiva y enlace).
    if (textStyleKey(native)) {
      e.preventDefault();
      return;
    }
    // Tab lleva a la barra del texto (formato y enlace por teclado); Mayús+Tab desde ella vuelve aquí.
    if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const first = barRef.current?.querySelector<HTMLElement>("button:not(:disabled), input");
      if (first) {
        e.preventDefault();
        lastSel.current = (ref.current && readSelection(ref.current)) ?? lastSel.current;
        first.focus();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // Con un error o con la edición bloqueada, Esc cierra sin guardar ni reenviar.
      if (error || uncertain.current) discard();
      else ref.current?.blur();
      return;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      ref.current?.blur();
    }
  };

  const backToText = () => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const s = lastSel.current;
    if (s) writeSelection(el, s[0], s[1]);
  };

  const onBarKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (uncertain.current) {
        discard();
        return;
      }
      if (link) setLinkState(null);
      backToText();
      return;
    }
    if (e.key === "Tab" && e.shiftKey && e.target === barRef.current?.querySelector("button:not(:disabled), input")) {
      e.preventDefault();
      backToText();
    }
  };

  const inBar = (target: EventTarget | null) => target instanceof Node && !!barRef.current?.contains(target);
  const hasSelection = !!lastSel.current && lastSel.current[0] < lastSel.current[1];
  const top = rect ? Math.max(8, rect.top - 44) : 0;
  const left = rect ? Math.max(8, Math.min(rect.left, window.innerWidth - 340)) : 0;

  return (
    <>
      <div
        ref={ref}
        data-jav-id={id}
        data-jav-type="text"
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck={false}
        role="textbox"
        aria-multiline="true"
        aria-label="Texto de la capa"
        style={{ ...style, outline: "none", cursor: "text", minWidth: 4 }}
        onInput={sync}
        onCompositionStart={() => { composing.current = true; before.current = { entry: entryNow(), kind: "ime" }; }}
        onCompositionEnd={() => { composing.current = false; sync(); }}
        onBlur={(e) => { if (!inBar(e.relatedTarget)) finish(); }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      />
      {rect && createPortal(
        <div ref={barRef} className={css.bar} style={{ top, left }} role="toolbar" aria-label="Formato del texto" onKeyDown={onBarKeyDown} onPointerDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}
          onBlur={(e) => { if (e.relatedTarget !== ref.current && !inBar(e.relatedTarget)) finish(); }}>
          {latched ? (
            <span className={css.error} role="alert">{UNCERTAIN_SAVE} El formato queda desactivado; tu texto sigue en el borrador.</span>
          ) : bound ? (
            <span className={css.note}>Texto vinculado a una propiedad: el formato se edita en el componente.</span>
          ) : link ? (
            <>
              <input className={css.input} aria-label="Dirección del enlace" aria-invalid={!!link.error} aria-describedby={link.error ? `${id}-link-error` : undefined} value={link.value} autoFocus
                onChange={(e) => setLinkState({ value: e.target.value, error: null })}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyLink(link.value); } }} />
              <button type="button" className="jav-btn" onClick={() => applyLink(link.value)}>Aplicar</button>
              {linkAt(draft.current.text, draft.current.runs, lastSel.current?.[0] ?? 0, lastSel.current?.[1] ?? 0) && (
                <button type="button" className="jav-btn" onClick={() => applyLink(null)}>Quitar enlace</button>
              )}
              {link.error && <span id={`${id}-link-error`} className={css.error} role="alert">{link.error}</span>}
            </>
          ) : (
            <>
              <button type="button" className="jav-btn" aria-pressed={marks.bold} disabled={!hasSelection} title="Negrita (⌘B)" onClick={() => format("bold")}><b>N</b><span className="sr-only">Negrita</span></button>
              <button type="button" className="jav-btn" aria-pressed={marks.italic} disabled={!hasSelection} title="Cursiva (⌘I)" onClick={() => format("italic")}><i>K</i><span className="sr-only">Cursiva</span></button>
              <button type="button" className="jav-btn" disabled={!hasSelection} onClick={openLink}>Enlace…</button>
            </>
          )}
          {error && !latched && <span className={css.error} role="alert">{error}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}
