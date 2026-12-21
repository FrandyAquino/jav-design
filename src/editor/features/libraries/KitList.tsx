import { Check, LoaderCircle, Plus } from "lucide-react";
import type { CSSProperties } from "react";
import { kitSections, type Kit } from "../../../core/library/kits.ts";
import { walk } from "../../../core/model/tree.ts";

const OFFLINE_TITLE = "Sin conexión con Jav";

/** Kits que se ven sin desplegar (Pen ha4WG · «Kits Section»), en este orden; el resto sale con «Ver los N kits». */
export const FEATURED_KITS = ["jav", "shadcn", "arc", "folio", "pulso", "brote"] as const;

/**
 * Miniatura de cada kit: un botón en miniatura con los colores del propio kit (Pen · «Kit Thumb»). Son colores de
 * marca de cada kit, no del chrome: por eso no salen de `--shell-*` y valen igual en claro y en oscuro.
 */
const THUMBS: Record<string, { bg: string; chip: CSSProperties; label: string; dot?: string }> = {
  jav: { bg: "#faf4ec", chip: { background: "#6d4aff", color: "#fff", borderRadius: 4 }, label: "Botón" },
  shadcn: { bg: "#fff", chip: { background: "#18181b", color: "#fff", borderRadius: 3 }, label: "Botón" },
  folio: { bg: "#f3eee4", chip: { background: "#b4532a", color: "#fff", borderRadius: 0 }, label: "Leer" },
  pulso: { bg: "#1e2024", chip: { background: "#c6f43226", color: "#c6f432", borderRadius: 3 }, label: "OK", dot: "#c6f432" },
  brote: { bg: "#fff6ea", chip: { background: "#1f5e3a", color: "#fff", borderRadius: 7 }, label: "Hecho" },
};

function KitThumb({ kit }: { kit: Kit }) {
  const thumb = THUMBS[kit.id];
  return (
    <span aria-hidden className="grid h-[34px] w-[52px] shrink-0 place-items-center overflow-hidden rounded-lg border border-[var(--shell-border)]" style={{ background: thumb?.bg ?? (kit.id.startsWith("arc") ? "#f2f2f4" : "var(--shell-pressed)") }}>
      {thumb ? (
        <span className="flex h-3.5 items-center gap-[3px] px-[5px] text-[8px] leading-[10px] font-semibold" style={thumb.chip}>
          {thumb.dot && <span className="size-1 rounded-full" style={{ background: thumb.dot }} />}
          {thumb.label}
        </span>
      ) : kit.id.startsWith("arc") ? (
        // Arc: el segmentado claro/oscuro de su tema.
        <span className="flex h-3.5 overflow-hidden rounded border border-[#dadbe0] bg-white text-[8px] leading-[10px] font-semibold">
          <span className="grid w-3.5 place-items-center text-[#161924]">D</span>
          <span className="grid w-[13px] place-items-center bg-[#161924] text-white">S</span>
        </span>
      ) : (
        <span className="text-[10px] font-semibold text-[var(--shell-muted)]">{kit.name.slice(0, 2)}</span>
      )}
    </span>
  );
}

const counts = new Map<string, number>();
/** Componentes reutilizables del kit: se cuentan una vez por sesión (los kits son datos fijos del bundle). */
export function kitComponentCount(kit: Kit): number {
  let n = counts.get(kit.id);
  if (n === undefined) {
    n = 0;
    walk(kitSections(kit).map(section => section.kit), (node) => {
      if (node.reusable) n!++;
    });
    counts.set(kit.id, n);
  }
  return n;
}

function KitRow({ kit, disabled, pending, busy, inDoc, onAdd }: { kit: Kit; disabled: boolean; pending: boolean; busy: boolean; inDoc: boolean; onAdd: () => void }) {
  const n = kitComponentCount(kit);
  const label = pending ? `Añadiendo «${kit.name}»…` : inDoc ? `«${kit.name}» ya está en el documento` : `Añadir «${kit.name}» al documento`;
  const title = disabled ? OFFLINE_TITLE : inDoc ? "Este kit ya está en el documento" : pending ? "Añadiendo…" : busy ? "Espera a que termine la importación actual" : "Trae sus componentes y variables, sin la pantalla de ejemplo";
  return (
    <li className="flex h-[46px] min-w-0 items-center gap-2.5 rounded-[10px] px-1.5 transition-colors duration-150 hover:bg-[var(--shell-active)] motion-reduce:transition-none">
      <KitThumb kit={kit} />
      <div className="flex min-w-0 flex-1 flex-col gap-px" data-tip={kit.description}>
        <p className="m-0 truncate text-[13px] leading-4 font-medium text-[var(--shell-ink)]">{kit.name}</p>
        <p className="m-0 truncate text-[12px] leading-[15px] text-[var(--shell-faint)] tabular-nums">
          {n} {n === 1 ? "componente" : "componentes"}
        </p>
      </div>
      <button
        type="button"
        disabled={disabled || busy || inDoc}
        aria-busy={pending || undefined}
        aria-label={label}
        data-tip={title}
        onClick={onAdd}
        className="jav-btn jav-btn-square size-7 rounded-[10px] disabled:opacity-100 [&:disabled:not([aria-busy])>svg]:opacity-45"
      >
        {pending ? <LoaderCircle size={15} aria-hidden className="animate-spin motion-reduce:animate-none" /> : inDoc ? <Check size={15} aria-hidden className="text-[var(--shell-accent)]" /> : <Plus size={15} aria-hidden />}
      </button>
    </li>
  );
}

export function KitList({ id, kits, disabled, inDoc, pending, onAdd }: { id: string; kits: Kit[]; disabled: boolean; inDoc: Record<string, boolean>; pending: string | null; onAdd: (id: string) => void }) {
  if (kits.length === 0) return <p id={id} className="m-0 px-1 text-[12px] text-[var(--shell-muted)]">Sin coincidencias</p>;
  return (
    <ul id={id} aria-label="Kits" className="m-0 flex list-none flex-col gap-1 p-0">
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
