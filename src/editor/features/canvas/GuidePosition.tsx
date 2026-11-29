import { useEffect, useRef, useState, type RefObject } from "react";
import type { ManualGuide } from "../../../core/model/precision.ts";
import { changeGuide } from "./guideActions.ts";

export function GuidePosition({ guide, docId, pageId, escape }: { guide: ManualGuide; docId: string; pageId: string; escape: RefObject<(() => boolean) | null> }) {
  const [draft, setDraft] = useState(String(guide.position));
  const dirty = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!dirty.current) setDraft(String(guide.position)); }, [guide.position]);
  // Popover escucha Escape en captura: le ofrece primero cancelar el campo enfocado.
  useEffect(() => {
    const cancel = () => {
      if (document.activeElement !== input.current || !dirty.current) return false;
      dirty.current = false;
      setDraft(String(guide.position));
      return true;
    };
    const el = input.current;
    const focus = () => { escape.current = cancel; };
    el?.addEventListener("focus", focus);
    if (document.activeElement === el) focus();
    return () => { el?.removeEventListener("focus", focus); if (escape.current === cancel) escape.current = null; };
  }, [guide.position, escape]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    if (draft !== "" && input.current?.validity.valid) changeGuide(docId, pageId, { ...guide, position: Number(draft) });
    else setDraft(String(guide.position));
  };
  return <input ref={input} type="number" min={-1000000} max={1000000} step="any" value={draft}
    aria-label={`Posición de guía ${guide.id}`} className="h-7 min-w-0 flex-1 rounded bg-field px-2"
    onChange={(e) => { dirty.current = true; setDraft(e.target.value); }} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); e.currentTarget.blur(); } }} />;
}
