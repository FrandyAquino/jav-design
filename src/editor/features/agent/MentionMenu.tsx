import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { setDraft } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { applyMention, mentionOptions, mentionToken, type MentionOption } from "./mentionModel.ts";
import { rememberMention } from "./mentions.ts";
import { slashComboboxProps } from "./SlashMenu.tsx";

const LIST_ID = "composer-mentions";
const optionId = (id: string) => `mention-${id.replace(/[^\w-]/g, "_")}`;

/** Menú `@` de capas de la página, con el foco siempre en el área de texto (mismo teclado que el de skills). */
export function useMentionMenu(o: { text: string; input: RefObject<HTMLTextAreaElement | null>; blocked: boolean }) {
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const token = caret === null || o.blocked || dismissed === o.text ? null : mentionToken(o.text, caret);
  // El documento solo importa con el menú abierto: si no, el compositor no se rehace con cada cambio del lienzo.
  const doc = useEditor((s) => (token ? s.doc : null));
  const pageId = useEditor((s) => s.pageId);
  const query = token?.query ?? "";
  const asking = !!token;
  const options = useMemo(() => (asking ? mentionOptions(doc, pageId, query) : []), [asking, doc, pageId, query]);
  useEffect(() => setActive(0), [query, pageId]);
  const open = options.length > 0;
  const at = Math.min(active, options.length - 1);

  const pick = (option: MentionOption) => {
    if (!token) return;
    const next = applyMention(o.text, token, option.name);
    setDraft(next.text);
    rememberMention({ start: token.start, name: option.name, id: option.id, docId: useEditor.getState().docId });
    setCaret(null);
    requestAnimationFrame(() => {
      o.input.current?.focus();
      o.input.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((at + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (e.key === "Escape") { e.stopPropagation(); setDismissed(o.text); }
    else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) pick(options[at]!);
    else return false;
    e.preventDefault();
    return true;
  };

  return {
    open, options, active: at, setActive, pick, onKeyDown,
    listId: LIST_ID,
    close: () => setCaret(null),
    trackCaret: (el: HTMLTextAreaElement) => setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null),
    combobox: slashComboboxProps(open, LIST_ID, open ? optionId(options[at]!.id) : null),
  };
}

export function MentionMenu({ id, options, active, onActiveChange, onPick }: { id: string; options: readonly MentionOption[]; active: number; onActiveChange: (i: number) => void; onPick: (o: MentionOption) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.children[active + 1]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      className="absolute right-0 bottom-full left-0 z-20 mb-2 animate-pop-in rounded-xl border border-line bg-panel p-1 shadow-lg shadow-black/40 origin-bottom-left motion-reduce:animate-none"
    >
      <div ref={list} id={id} role="listbox" aria-label="Capas" className="max-h-[min(320px,50vh)] min-w-0 overflow-y-auto">
        <p role="presentation" className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted">Capas de esta página</p>
        {options.map((option, i) => (
          <div
            key={option.id}
            id={optionId(option.id)}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => i !== active && onActiveChange(i)}
            onClick={() => onPick(option)}
            className={`flex h-8 min-w-0 cursor-default items-center gap-2 rounded-lg px-2.5 ${i === active ? "bg-panel-hi" : ""}`}
          >
            <span className="min-w-0 flex-1 truncate text-[12px] text-fg">{option.name}</span>
            <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted">{option.hint}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
