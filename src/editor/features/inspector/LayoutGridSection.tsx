import { Eye, EyeOff, Minus, Plus } from "lucide-react";
import type { LayoutGrid } from "../../../core/model/types.ts";
import { showError, updateNode } from "../../services/net.ts";
import { Grid, NumberInput, Section } from "../../ui/fields.tsx";
import { LAYOUT_GRID_FIELDS, editLayoutGrid, newLayoutGrid, toggleLayoutGrid } from "./layoutGridModel.ts";

const ICON_BTN =
  "-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors duration-150 hover:bg-panel-hi hover:text-fg focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none";

/**
 * «Rejilla de columnas» de un frame (Sprint 6 · B): añadir, ajustar columnas, medianil y margen, ocultar o quitar.
 * Es una ayuda de edición guardada en el frame (`layoutGrid`): no se pinta en capturas ni en el código exportado.
 */
export function LayoutGridSection({ id, grid, readOnly }: { id: string; grid: LayoutGrid | undefined; readOnly: boolean }) {
  const commit = (next: LayoutGrid | null) => updateNode(id, { layoutGrid: next });
  if (!grid) {
    return (
      <Section
        title="Rejilla de columnas"
        action={
          readOnly ? undefined : (
            <button type="button" aria-label="Añadir rejilla de columnas" data-tip="Añadir rejilla de columnas (12 columnas)" onClick={() => commit(newLayoutGrid())} className={ICON_BTN}>
              <Plus size={13} aria-hidden />
            </button>
          )
        }
      />
    );
  }
  const visible = grid.visible !== false;
  return (
    <Section
      title="Rejilla de columnas"
      action={
        readOnly ? undefined : (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label={visible ? "Ocultar rejilla" : "Mostrar rejilla"}
              aria-pressed={!visible}
              data-tip={visible ? "Ocultar rejilla (se conserva)" : "Mostrar rejilla"}
              onClick={() => commit(toggleLayoutGrid(grid))}
              className={ICON_BTN}
            >
              {visible ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}
            </button>
            <button type="button" aria-label="Quitar rejilla de columnas" data-tip="Quitar rejilla" onClick={() => commit(null)} className={ICON_BTN}>
              <Minus size={13} aria-hidden />
            </button>
          </div>
        )
      }
    >
      <Grid>
        {LAYOUT_GRID_FIELDS.map(({ field, label, tip }) => (
          <NumberInput
            key={field}
            label={label}
            title={tip}
            value={grid[field]}
            onCommit={(v) => {
              if (readOnly || v === null) return;
              const r = editLayoutGrid(grid, field, v);
              if ("error" in r) showError(r.error);
              else if (r.grid[field] !== grid[field]) commit(r.grid);
            }}
          />
        ))}
      </Grid>
      <p className="text-[11px] leading-snug text-muted">Ayuda para maquetar: no sale en capturas ni en el código exportado.</p>
    </Section>
  );
}
