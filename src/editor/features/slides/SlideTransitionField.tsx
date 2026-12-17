import { Blend, MoveRight, SlidersHorizontal, Square } from "lucide-react";
import type { ReactNode } from "react";
import { LEGACY_TRANSITION, type SlideTransition } from "../../../core/model/slideTransition.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented } from "../../ui/fields.tsx";

type Basic = "none" | "fade" | "slide";
// Pen ha4WG · «Transition Block»: las tres transiciones del diseño en un segmentado con icono.
const BASIC: { value: Basic; label: ReactNode }[] = [
  { value: "none", label: <><Square size={12} aria-hidden />Ninguna</> },
  { value: "fade", label: <><Blend size={12} aria-hidden />Disolver</> },
  { value: "slide", label: <><MoveRight size={12} aria-hidden />Deslizar</> },
];

/** Ajustes del frame seleccionado, en un único lote por edición. Carga con el panel diferido. */
export function SlideTransitionField({ slideId, connected }: { slideId: string | null; connected: boolean }) {
  const doc = useEditor((s) => s.doc);
  const node = doc?.pages.flatMap((p) => p.children).find((n) => n.id === slideId);
  const saved = node?.slideTransition;
  const config = saved ?? LEGACY_TRANSITION;
  const disabled = !node || !connected;
  const save = (value: SlideTransition | null) => {
    const current = useEditor.getState();
    if (!connected || current.doc !== doc || !node) return;
    sendOps([{ op: "update", id: node.id, props: { slideTransition: value } }], "Transición de diapositiva");
  };
  // «Heredada» y «Smart Animate» siguen a mano en el desplegable pequeño: el segmentado solo pinta las del diseño.
  const extra = !saved ? "legacy" : saved.kind === "smart" ? "smart" : "";
  return <section aria-label="Transición de diapositiva" className="flex shrink-0 flex-col gap-1.5">
    <div className="flex min-w-0 items-center gap-2 text-[11px] leading-[13px] text-[var(--shell-muted)]">
      <span className="min-w-0 flex-1">Transición</span>
      {saved && saved.kind !== "none" && <label className="flex items-center gap-1 text-[var(--shell-faint)]">
        <input key={`${node?.id}:${config.durationMs}`} aria-label="Duración de transición" type="number" min={80} max={2000} step={10} defaultValue={config.durationMs} disabled={!connected}
          className="w-12 rounded border-0 bg-transparent p-0 text-right text-[11px] text-[var(--shell-ink)] tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-[var(--shell-accent)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => {
            const raw = Number(e.currentTarget.value);
            const durationMs = Number.isFinite(raw) ? Math.round(Math.min(2000, Math.max(80, raw))) : config.durationMs;
            e.currentTarget.value = String(durationMs);
            if (durationMs !== config.durationMs) save({ ...config, durationMs });
          }} />ms
      </label>}
      {/* Icono con el desplegable nativo encima (invisible): el diseño no reserva sitio para estas dos opciones. */}
      <span className="relative grid size-4 place-items-center text-[var(--shell-faint)] hover:text-[var(--shell-ink)] has-[select:focus-visible]:outline-1 has-[select:focus-visible]:outline-[var(--shell-accent)]"
        data-tip={extra === "legacy" ? "Heredada (140 ms)" : extra === "smart" ? "Smart Animate" : "Más transiciones"}>
        <SlidersHorizontal size={12} aria-hidden />
        <select aria-label="Tipo de transición" disabled={disabled} value={extra} className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
          onChange={(e) => save(e.target.value === "legacy" ? null : { ...config, kind: "smart" })}>
          <option value="" disabled hidden>Más…</option>
          <option value="legacy">Heredada (140 ms)</option>
          <option value="smart">Smart Animate</option>
        </select>
      </span>
    </div>
    <div className="jav-seg" aria-disabled={disabled || undefined}>
      <Segmented label="Transición" value={config.kind === "smart" ? null : config.kind} options={BASIC} onChange={(kind) => { if (!disabled) save({ ...config, kind }); }} />
    </div>
  </section>;
}
