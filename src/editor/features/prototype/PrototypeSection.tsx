import { locate } from "../../../core/model/tree.ts";
import { lazy, Suspense, useState } from "react";
import { prototypeFrames, prototypeSource, type PrototypeLink } from "../../../core/model/prototype.ts";
import { useEditor } from "../../state/store.ts";
import { showError, updateNode } from "../../services/net.ts";
import { Pencil, Play, Trash2 } from "lucide-react";
import surface from "../../ui/toolSurface.module.css";
import { panelField } from "../../ui/panelControls.ts";
import { playPrototype } from "./launcher.tsx";
import { downloadPrototype } from "./download.ts";

const PrototypeOverview = lazy(() => import("./PrototypeOverview.tsx"));

export default function PrototypeSection({ id }: { id: string }) {
  const docId = useEditor((s) => s.docId);
  return <PrototypeNodeSection key={`${docId}:${id}`} id={id} />;
}

function PrototypeNodeSection({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc)!;
  const node = locate(doc, id)?.node;
  const links = node?.prototype ?? [];
  const frames = prototypeFrames(doc);
  const [draft, setDraft] = useState<PrototypeLink | null>(null), [editing, setEditing] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const control = `${panelField} mt-1`;
  const write = (next: PrototypeLink[], expected = JSON.stringify(links)) => {
    const latest = useEditor.getState().doc;
    if (!latest || JSON.stringify(locate(latest, id)?.node.prototype ?? []) !== expected) {
      showError("Los enlaces cambiaron mientras editabas. Cancela el borrador y vuelve a abrir el enlace actualizado.");
      return;
    }
    updateNode(id, { prototype: next.length ? next : null }); setDraft(null); setEditing(null); setBaseline(null);
  };
  return <div className={`${surface.surface} flex min-w-0 flex-col gap-2 text-[12px]`}>
    <div className="flex flex-wrap gap-2"><button aria-label="Reproducir prototipo" onClick={(e) => playPrototype(e.currentTarget)}><Play size={12} aria-hidden />Reproducir</button><button data-tip="Descargar un HTML interactivo que funciona sin Jav" onClick={() => void downloadPrototype().catch((e: unknown) => showError(String(e)))}>Descargar HTML</button></div>
    {!prototypeSource(doc, id) ? <p className="text-muted">Elige una capa real dentro de un frame raíz visible.</p> : <>
      {links.map((l, i) => <div key={l.trigger} className="flex h-[30px] min-w-0 items-center gap-1 rounded-lg bg-field pl-2">
        <button className="group flex min-w-0 flex-1 items-center gap-1.5 truncate text-left" data-tip="Editar enlace" onClick={() => { setBaseline(JSON.stringify(links)); setDraft({ ...l }); setEditing(i); }}>{l.trigger === "click" ? "Clic" : l.trigger === "hover" ? "Entrada" : `Tras ${l.delayMs} ms`} → {l.action === "back" ? "Volver" : frames.find((n) => n.id === l.targetId)?.name ?? (frames.some((n) => n.id === l.targetId) ? l.targetId : "Enlace roto")}<Pencil size={11} aria-hidden className="shrink-0 text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" /></button>
        <button data-icon="" aria-label={`Quitar enlace ${l.trigger === "click" ? "clic" : l.trigger === "hover" ? "entrada" : "tras tiempo"}`} data-tip="Quitar enlace" onClick={() => write(links.filter((_, at) => at !== i))}><Trash2 size={12} aria-hidden /></button>
      </div>)}
      {!draft && links.length < 3 && <button onClick={() => { setBaseline(JSON.stringify(links)); setEditing(null); setDraft({ trigger: (["click", "hover", "afterDelay"] as const).find((t) => !links.some((l) => l.trigger === t))!, action: "back", ...(links.some((l) => l.trigger === "click") && links.some((l) => l.trigger === "hover") ? { delayMs: 1000 } : {}) }); }}>Añadir enlace</button>}
      {draft && <div className="flex min-w-0 flex-col gap-2">
        <label className="text-muted">Evento<select aria-label="Evento del prototipo" className={control} value={draft.trigger} onChange={(e) => { const trigger = e.target.value as PrototypeLink["trigger"]; const { delayMs: _, ...rest } = draft; setDraft({ ...rest, trigger, ...(trigger === "afterDelay" ? { delayMs: 1000 } : {}) }); }}>
          {(["click", "hover", "afterDelay"] as const).map((t) => <option key={t} value={t} disabled={links.some((l, i) => i !== editing && l.trigger === t)}>{t === "click" ? "Clic" : t === "hover" ? "Entrada del puntero" : "Tras tiempo"}</option>)}
        </select></label>
        <label className="text-muted">Acción<select aria-label="Acción del prototipo" className={control} value={draft.action} onChange={(e) => { const action = e.target.value as PrototypeLink["action"]; const { targetId: _, ...rest } = draft; setDraft({ ...rest, action, ...(action === "back" ? {} : { targetId: frames[0]?.id }) }); }}>
          <option value="navigate">Navegar</option><option value="overlay">Abrir encima</option><option value="back">Volver</option>
        </select></label>
        {draft.action !== "back" && <label className="text-muted">Destino<select aria-label="Destino del prototipo" className={control} value={draft.targetId ?? ""} onChange={(e) => setDraft({ ...draft, targetId: e.target.value })}>
          {!frames.some((n) => n.id === draft.targetId) && <option value={draft.targetId ?? ""}>Enlace roto: elige un destino</option>}{frames.map((n) => <option key={n.id} value={n.id}>{n.name ?? n.id}</option>)}
        </select></label>}
        {draft.trigger === "afterDelay" && <label className="text-muted">Tiempo (ms)<input aria-label="Tiempo del prototipo" className={control} type="number" min={100} max={60000} step={100} value={draft.delayMs ?? 1000} onChange={(e) => setDraft({ ...draft, delayMs: Number(e.target.value) })} /></label>}
        <div className="flex gap-2"><button data-primary="" disabled={draft.trigger === "afterDelay" && (!Number.isInteger(draft.delayMs) || draft.delayMs! < 100 || draft.delayMs! > 60000) || draft.action !== "back" && !frames.some((n) => n.id === draft.targetId)} onClick={() => write(editing === null ? [...links, draft] : links.map((l, i) => i === editing ? draft : l), baseline!)}>Guardar enlace</button><button onClick={() => setDraft(null)}>Cancelar</button></div>
      </div>}
    </>}
    <Suspense fallback={<p className="text-xs text-muted">Cargando el flujo…</p>}><PrototypeOverview /></Suspense>
  </div>;
}
