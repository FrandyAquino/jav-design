import { Ruler } from "lucide-react";
import { useRef } from "react";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { changeGuide } from "./guideActions.ts";
import { GuidePosition } from "./GuidePosition.tsx";
import { Switch } from "../../ui/fields.tsx";
import { isMac } from "../../ui/tooltipModel.ts";

export function PrecisionControls() {
  const escape = useRef<(() => boolean) | null>(null);
  const pixelShortcut = isMac() ? "Meta+'" : "Control+'";
  const docId = useEditor((s) => s.docId), pageId = useEditor((s) => s.pageId);
  const showRulers = useEditor((s) => s.showRulers), pixelSnap = useEditor((s) => s.pixelSnap), showColumns = useEditor((s) => s.showColumns);
  const setPrecision = useEditor((s) => s.setPrecision);
  const s = { docId, pageId, showRulers, pixelSnap, showColumns, setPrecision };
  const guides = useEditor((s) => s.doc?.pages.find((p) => p.id === s.pageId)?.guides) ?? [];
  return <Popover onEscape={() => escape.current?.() ?? false} role="dialog" label="Precisión del canvas" side="top" align="left" className="w-[260px] max-w-[calc(100vw-24px)]" trigger={() => <button aria-label="Precisión del canvas" data-tip="Reglas, guías y píxeles" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-field"><Ruler size={16} /></button>}>
    {() => <section aria-label="Precisión del canvas" className="max-h-[min(440px,70vh)] overflow-y-auto p-2 text-[12px]">
      <div className="flex flex-col gap-1">
        {([["showRulers", "Reglas y guías"], ["pixelSnap", "Ajustar a píxeles"], ["showColumns", "Mostrar columnas"]] as const).map(([key, label]) => <Switch key={key} label={label} checked={s[key]} onChange={(value) => s.setPrecision(key, value)} shortcut={key === "pixelSnap" ? pixelShortcut : undefined} tip={key === "pixelSnap" ? `Ajustar a píxeles (${isMac() ? "⌘" : "Ctrl+"}')` : undefined} />)}
      </div>
      <p className="mt-2 text-[11px] text-muted">Arrastra desde las reglas. Devuelve una guía a la regla para borrarla. Alt muestra distancias de cajas visuales.</p>
      <div className="my-2 flex gap-2">{(["x", "y"] as const).map((axis) => <button key={axis} disabled={guides.length >= 200} data-tip={guides.length >= 200 ? "Máximo 200 guías por página" : undefined} className="min-h-8 rounded bg-field px-2 disabled:opacity-40 disabled:cursor-not-allowed" onClick={() => changeGuide(s.docId, s.pageId, { axis, position: 0 })}>{axis === "x" ? "+ Vertical" : "+ Horizontal"}</button>)}</div>
      {!guides.length && <p className="text-muted">Sin guías en esta página</p>}
      {guides.map((g) => <div key={JSON.stringify([docId, pageId, g.id])} className="flex min-h-8 items-center gap-1">
        <span className="w-4">{g.axis.toUpperCase()}</span>
        <GuidePosition guide={g} docId={docId} pageId={pageId} escape={escape} />
        <button aria-label={`Eliminar guía ${g.id}`} className="h-7 px-2 text-muted hover:text-fg" onClick={() => changeGuide(s.docId, s.pageId, g, true)}>×</button>
      </div>)}
    </section>}
  </Popover>;
}
