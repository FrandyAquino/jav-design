import { useEffect, useRef, useState, type RefObject } from "react";
import { MAX_COORD } from "../../../core/model/vector.ts";
import type { PageGuide } from "../../../core/model/types.ts";
import { editGuide } from "./guideActions.ts";
import type { GuideContext } from "./rulerModel.ts";

/** El borrador conserva la lista inicial: un cambio ajeno nunca mueve otra guía por reutilizar su índice. */
export function GuidePosition({ guide, index, context, escape }: {
  guide: PageGuide; index: number; context: GuideContext; escape: RefObject<(() => boolean) | null>;
}) {
  const [draft, setDraft] = useState(String(guide.at));
  const input = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const origin = useRef(context);
  useEffect(() => { if (!dirty.current) setDraft(String(guide.at)); }, [guide.at]);
  useEffect(() => {
    const cancel = () => {
      if (document.activeElement !== input.current || !dirty.current) return false;
      dirty.current = false;
      setDraft(String(guide.at));
      origin.current = context;
      return true;
    };
    const element = input.current;
    const focus = () => { escape.current = cancel; if (!dirty.current) origin.current = context; };
    element?.addEventListener("focus", focus);
    if (document.activeElement === element) focus();
    return () => { element?.removeEventListener("focus", focus); if (escape.current === cancel) escape.current = null; };
  }, [guide.at, context, escape]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    if (draft.trim() === "" || !input.current?.validity.valid || !editGuide(origin.current, { action: "set", index, at: Number(draft) })) setDraft(String(guide.at));
  };
  return <input ref={input} type="number" min={-MAX_COORD} max={MAX_COORD} step="any" value={draft}
    aria-label={`Posición de guía ${index + 1}`} className="h-7 min-w-0 flex-1 rounded bg-field px-2 text-fg"
    onChange={event => { if (!dirty.current) origin.current = context; dirty.current = true; setDraft(event.target.value); }}
    onBlur={commit} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commit(); event.currentTarget.blur(); } }} />;
}
