import { useEffect, useRef, useState } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { Field, Grid, useDraft } from "../../ui/fields.tsx";
import { limitsPatch, type LimitKey } from "./layoutChildModel.ts";

const FIELDS: readonly { key: LimitKey; label: string }[] = [
  { key: "minWidth", label: "Mín. W" },
  { key: "maxWidth", label: "Máx. W" },
  { key: "minHeight", label: "Mín. H" },
  { key: "maxHeight", label: "Máx. H" },
];

// Mismo aspecto que `NumberInput`; propio porque «abc» y «$x» no deben borrar el límite (NumberInput los manda como vacío).
const limitClass =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] text-fg tabular-nums outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus motion-reduce:transition-none";

/** Mín./máx. de ancho y alto bajo W/H (spec 015 · D5): plegado en «+ Mín./máx.» mientras no haya ninguno. */
export function SizeLimitsRow({ id, node }: { id: string; node: JavNode }) {
  const [open, setOpen] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const any = FIELDS.some((f) => node[f.key] !== undefined);
  // El botón desaparece al pulsarlo: el foco pasa a «Mín. W» (solo al abrir con el botón, no al seleccionar otra capa).
  useEffect(() => {
    if (open) grid.current?.querySelector("input")?.focus();
  }, [open]);
  if (!open && !any) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Añadir mínimo y máximo"
        className="jav-link-add"
      >
        {/* «+» como texto (no icono): el textContent sigue siendo «+ Mín./máx.», que es como lo buscan las pruebas de capturas. */}
        <span aria-hidden className="jav-link-add-plus">+</span>{" Mín./máx."}
      </button>
    );
  }
  // Fundido solo al abrirla con «+ Mín./máx.» (causa → efecto); al seleccionar una capa con límites aparece sin animar, como el resto del Inspector.
  return (
    <div ref={grid} className={open ? "animate-fade-in motion-reduce:animate-none" : undefined}>
      <Grid>
        {FIELDS.map((f) => (
          <LimitInput key={f.key} id={id} node={node} field={f} />
        ))}
      </Grid>
    </div>
  );
}

/** Un campo de límite. Si lo escrito no vale, vuelve a mostrar el valor guardado (remonta con otra `key`). */
function LimitInput({ id, node, field }: { id: string; node: JavNode; field: (typeof FIELDS)[number] }) {
  const [nonce, setNonce] = useState(0);
  return (
    <LimitDraft
      key={nonce}
      label={field.label}
      value={node[field.key]}
      onCommit={(raw) => {
        const patch = limitsPatch(node, field.key, raw);
        if (patch) updateNode(id, patch);
        else setNonce((n) => n + 1);
      }}
    />
  );
}

function LimitDraft({ label, value, onCommit }: { label: string; value: number | undefined; onCommit: (raw: string) => void }) {
  const draft = useDraft(value === undefined ? "" : String(value), onCommit);
  return (
    <Field label={label} title="Vacío = sin límite">
      <input className={limitClass} placeholder="—" inputMode="decimal" {...draft} />
    </Field>
  );
}
