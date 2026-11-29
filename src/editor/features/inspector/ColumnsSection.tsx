import type { JavNode } from "../../../core/model/types.ts";
import { useLayoutEffect, useState } from "react";
import { columnWidth } from "../../../core/model/precision.ts";
import { nodeEl } from "../../lib/dom.ts";
import { updateNode } from "../../services/net.ts";
import { Grid, NumberInput, Section, Switch } from "../../ui/fields.tsx";

export function ColumnsSection({ id, node }: { id: string; node: JavNode }) {
  const grid = node.columns;
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = nodeEl(id);
    if (!el) { setWidth(null); return; }
    const measure = () => setWidth(el.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [id]);
  const change = (key: "count" | "margin" | "gap", value: number) => {
    if (!grid) return;
    updateNode(id, { columns: { ...grid, [key]: key === "count" ? Math.max(1, Math.min(64, Math.round(value))) : Math.max(0, Math.min(100000, value)) } });
  };
  return <Section title="Rejilla de columnas">
    <Switch label="Mostrar rejilla" checked={!!grid} onChange={(value) => updateNode(id, { columns: value ? { count: 12, margin: 24, gap: 16 } : null })} />
    {grid && <><Grid>{([["count", "Columnas"], ["margin", "Margen"], ["gap", "Separación"]] as const).map(([key, label]) => <NumberInput key={key} label={label} value={grid[key]} onCommit={(v) => { if (typeof v === "number") change(key, v); }} />)}</Grid>
      <p className="text-[11px] text-muted">Solo visual. No ajusta las capas ni se exporta.</p>
      {width !== null && columnWidth(width, grid) === null && <p role="status" className="text-[11px] text-muted">No cabe: reduce el margen o la separación.</p>}
    </>}
  </Section>;
}
