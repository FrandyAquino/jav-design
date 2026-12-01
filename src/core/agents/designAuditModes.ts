import type { JavDocument, ThemeModes } from "../model/types.ts";
import { oneLine } from "../model/text.ts";
import { defaultModes } from "../render/theme.ts";
import type { AuditFinding, DesignAudit } from "./designAudit.ts";

/** Pasadas extra como mucho: un documento con muchos ejes no debe multiplicar sin tope el coste de la auditoría. */
export const MAX_ALTERNATE_MODES = 6;

export interface AlternateMode { label: string; modes: ThemeModes }

/**
 * Cada modo que no es el predeterminado, de un eje a la vez (los demás ejes en su primer modo). El modo oscuro es
 * donde más contraste se rompe y la pasada base solo mide el primero de cada eje.
 */
export function alternateModes(doc: Pick<JavDocument, "themes">): { modes: AlternateMode[]; omitted: number; combined: boolean } {
  const base = defaultModes(doc);
  const all: AlternateMode[] = [];
  for (const axis of doc.themes ?? []) for (const mode of axis.modes.slice(1)) {
    all.push({ label: `${oneLine(axis.name, 30)} · ${oneLine(mode.name, 30)}`, modes: { ...base, [axis.id]: mode.id } });
  }
  return { modes: all.slice(0, MAX_ALTERNATE_MODES), omitted: Math.max(0, all.length - MAX_ALTERNATE_MODES), combined: (doc.themes?.length ?? 0) > 1 };
}

const contrastKey = (f: Pick<AuditFinding, "nodeIds" | "ratio">) => `${f.nodeIds.join(",")}|${f.ratio?.toFixed(2) ?? ""}`;

/**
 * Añade a la auditoría base los fallos de contraste que solo aparecen en otro modo. Lo demás (tokens, espaciado,
 * radios…) no depende del modo y ya lo cubre la pasada base. Puro: no muta `base`.
 */
export function withAlternateModes(doc: JavDocument, base: DesignAudit, run: (modes: ThemeModes) => DesignAudit, maxFindings: number): DesignAudit {
  const { modes, omitted, combined } = alternateModes(doc);
  if (modes.length === 0) return base;
  const seen = new Set(base.findings.filter((f) => f.kind === "contrast").map(contrastKey));
  const extra: AuditFinding[] = [];
  for (const alt of modes) {
    for (const f of run(alt.modes).findings) {
      if (f.kind !== "contrast") continue;
      const key = contrastKey(f);
      if (seen.has(key)) continue;
      seen.add(key);
      extra.push({ ...f, mode: alt.label, message: `En ${alt.label}: ${f.message}` });
    }
  }
  const limitations = [...base.limitations, `El contraste también se mide en ${modes.map((m) => `«${m.label}»`).join(", ")}${combined ? " (un eje a la vez; las combinaciones entre ejes no)" : ""}.`];
  if (omitted > 0) limitations.push(`Se omitieron ${omitted} modos más allá de los ${MAX_ALTERNATE_MODES} primeros.`);
  if (extra.length === 0) return { ...base, limitations };
  // Errores primero: los de otros modos van tras los errores de la pasada base y antes de avisos e info.
  const firstNonError = base.findings.findIndex((f) => f.severity !== "error");
  const at = firstNonError === -1 ? base.findings.length : firstNonError;
  const merged = [...base.findings.slice(0, at), ...extra, ...base.findings.slice(at)];
  const byKind = { ...base.summary.byKind, contrast: (base.summary.byKind.contrast ?? 0) + extra.length };
  const truncated = base.truncated || merged.length > maxFindings;
  return {
    ...base,
    findings: merged.slice(0, maxFindings).map((f, i) => ({ ...f, id: `audit-${i + 1}` })),
    summary: { ...base.summary, errors: base.summary.errors + extra.length, byKind },
    limitations,
    truncated,
  };
}
