import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { isSafeHref } from "../../../core/model/safe.ts";
import { linkAt, rangeHas, remapRuns, setLink, toggleMark, type BaseMarks, type TextRun } from "../../../core/model/textRuns.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { boundEditOps } from "../../../core/operations/instanceOps.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { matchesCommand } from "../../state/appHotkeys.ts";
import { useEditor } from "../../state/store.ts";
import { editorText, paintRuns, readSelection, writeSelection } from "./richTextDom.ts";
import { nextGeneration, pinCurrent, planTextSave, type TextEditPin } from "./editableTextSave.ts";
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

  useEffect(() => {
    alive.current = pin.current!.generation;
    return () => { alive.current = 0; };
  }, []);

  useEffect(() => {
    const onSel = () => { if (ref.current && document.activeElement === ref.current) refreshMarks(); };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  });

  /** Lee el DOM, remapea los tramos y vuelve a pintar conservando la selección. */
  const sync = () => {
    const el = ref.current;
    if (!el || composing.current) return;
    const sel = readSelection(el);
    const text = editorText(el);
    draft.current = { text, runs: remapRuns(draft.current.text, draft.current.runs, text) };
    paintRuns(el, text, draft.current.runs);
    if (sel) writeSelection(el, Math.min(sel[0], text.length), Math.min(sel[1], text.length));
    refreshMarks();
  };

  const current = () => pinCurrent(pin.current!, alive.current, useEditor.getState());

  /** Guarda el borrador tal como está al ejecutarse, solo si el destino fijado sigue vigente antes y después. */
  const doSave = async (): Promise<boolean> => {
    if (!current()) return false;
    const target = pin.current!;
    const snapshot = { ...draft.current };
    const plan = planTextSave(useEditor.getState().doc, id, snapshot, saved.current);
    if (!plan) return true;
    try {
      await sendConfirmedOps({ docId: target.docId, page: target.pageId, intent: plan.intent, ops: plan.ops });
      if (alive.current !== target.generation) return false;
      saved.current = snapshot;
      setError(null);
      return true;
    } catch (err) {
      if (alive.current !== target.generation) return false;
      const message = err instanceof Error ? err.message.replace(/^op\[\d+\]: /, "") : "No se pudo guardar el texto.";
      setError(`${message} Tu borrador sigue abierto; pulsa Esc para descartarlo.`);
      return false;
    }
  };
  const save = () => (chain.current = chain.current.then(doSave, doSave));

  /** Cierra la edición solo tras confirmar y solo si sigue siendo esta (nunca otra edición abierta después). */
  const finish = () => {
    void save().then((ok) => { if (ok && current()) setEditing(null); });
  };

  const applyRuns = (runs: TextRun[] | undefined, sel: [number, number]) => {
    const el = ref.current;
    if (!el) return;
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
    if (bound || composing.current) return;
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
    if (bound || !s) {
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
    if (matchesCommand("textEdit.bold", native, platform)) {
      e.preventDefault();
      format("bold");
      return;
    }
    if (matchesCommand("textEdit.italic", native, platform)) {
      e.preventDefault();
      format("italic");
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
      if (error) setEditing(null);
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
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; sync(); }}
        onBlur={(e) => { if (!inBar(e.relatedTarget)) finish(); }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      />
      {rect && createPortal(
        <div ref={barRef} className={css.bar} style={{ top, left }} role="toolbar" aria-label="Formato del texto" onKeyDown={onBarKeyDown} onPointerDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}
          onBlur={(e) => { if (e.relatedTarget !== ref.current && !inBar(e.relatedTarget)) finish(); }}>
          {bound ? (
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
          {error && <span className={css.error} role="alert">{error}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}
