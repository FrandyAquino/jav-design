import { LEGACY_TRANSITION, type SlideTransition } from "../../../core/model/slideTransition.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

/** Ajustes del frame seleccionado, en un único lote por edición. Carga con el panel diferido. */
export function SlideTransitionField({ slideId, connected }: { slideId: string | null; connected: boolean }) {
  const doc = useEditor((s) => s.doc);
  const node = doc?.pages.flatMap((p) => p.children).find((n) => n.id === slideId);
  const saved = node?.slideTransition;
  const config = saved ?? LEGACY_TRANSITION;
  const save = (value: SlideTransition | null) => {
    const current = useEditor.getState();
    if (!connected || current.doc !== doc || !node) return;
    sendOps([{ op: "update", id: node.id, props: { slideTransition: value } }], "Transición de diapositiva");
  };
  return <section aria-label="Transición de diapositiva" className="shrink-0 border-t border-line p-2 text-[11px] text-muted">
    <label className="flex items-center justify-between gap-2">Transición
      <select aria-label="Tipo de transición" disabled={!node || !connected} value={saved?.kind ?? "legacy"} className="min-w-0 rounded bg-field px-2 py-1 text-fg" onChange={(e) => save(e.target.value === "legacy" ? null : { ...config, kind: e.target.value as SlideTransition["kind"] })}>
        <option value="legacy">Heredada (140 ms)</option><option value="none">Ninguna</option><option value="fade">Fundido</option><option value="slide">Deslizar</option><option value="smart">Smart Animate</option>
      </select>
    </label>
    {saved && saved.kind !== "none" && <label className="mt-2 flex items-center justify-between gap-2">Duración (ms)
      <input key={`${node?.id}:${config.durationMs}`} aria-label="Duración de transición" type="number" min={80} max={2000} step={10} defaultValue={config.durationMs} disabled={!connected} className="w-20 rounded bg-field px-2 py-1 text-fg" onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => {
        const raw = Number(e.currentTarget.value);
        const durationMs = Number.isFinite(raw) ? Math.round(Math.min(2000, Math.max(80, raw))) : config.durationMs;
        e.currentTarget.value = String(durationMs);
        if (durationMs !== config.durationMs) save({ ...config, durationMs });
      }} />
    </label>}
  </section>;
}
