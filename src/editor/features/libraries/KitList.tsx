import { Check } from "lucide-react";
import type { Kit } from "../../../core/library/kits.ts";

const OFFLINE_TITLE = "Sin conexión con Jav";

function KitRow({ kit, disabled, pending, busy, inDoc, onAdd }: { kit: Kit; disabled: boolean; pending: boolean; busy: boolean; inDoc: boolean; onAdd: () => void }) {
  const label = pending ? "Añadiendo…" : inDoc ? "En el documento" : "Añadir al documento";
  const title = disabled ? OFFLINE_TITLE : inDoc ? "Este kit ya está en el documento" : pending ? undefined : busy ? "Espera a que termine la importación actual" : "Trae sus componentes y variables, sin la pantalla de ejemplo";
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-line px-3 py-2.5 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate text-[12px] font-medium text-fg" title={kit.name}>
          {kit.name}
        </p>
        <p className="mt-0.5 line-clamp-2 text-[11px] text-muted" title={kit.description}>
          {kit.description}
        </p>
      </div>
      <button
        disabled={disabled || busy || inDoc}
        aria-busy={pending || undefined}
        title={title}
        onClick={onAdd}
        className="flex h-7 w-full min-w-0 items-center justify-center gap-1.5 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-field"
      >
        {inDoc && !pending && <Check size={12} aria-hidden className="shrink-0 text-accent-soft" />}
        <span className="truncate">{label}</span>
      </button>
    </li>
  );
}

export function KitList({ kits, disabled, inDoc, pending, onAdd }: { kits: Kit[]; disabled: boolean; inDoc: Record<string, boolean>; pending: string | null; onAdd: (id: string) => void }) {
  if (kits.length === 0) return <p className="px-3 pt-1 text-[11px] text-muted">Sin coincidencias</p>;
  return (
    <ul aria-label="Kits" className="flex flex-col">
      {kits.map((kit) => (
        <KitRow
          key={kit.id}
          kit={kit}
          disabled={disabled}
          busy={pending !== null}
          pending={pending === kit.id && !inDoc[kit.id]}
          inDoc={inDoc[kit.id] === true}
          onAdd={() => onAdd(kit.id)}
        />
      ))}
    </ul>
  );
}
