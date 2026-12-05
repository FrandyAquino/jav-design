/**
 * Criterios de escalado del check de fidelidad (spec 066 · F3-T8, § Criterios › Fase 3). Puro: lo usa
 * `check-web-capture.ts` y lo prueba `tests/scripts/webCapture/scaleReport.test.ts` sin navegador.
 *
 * - Aplanar no baja la puntuación de píxeles más de `MAX_SCORE_LOSS` (0,5 puntos) frente a la misma corrida sin
 *   aplanar: **umbral**. Que falte una de las dos puntuaciones es **integridad** (no se aprueba sin medir).
 * - Componentizar no cambia lo que se pinta (`componentParity.ts`): una discrepancia es **umbral**; las diferencias de
 *   menos de 1 px (firma redondeada a 1 px) se informan aparte y no suspenden.
 *
 * Solo herramientas de desarrollo.
 */
import type { BudgetFailure } from "./report.ts";

/** Pérdida máxima de puntuación (puntos de 0–100) por aplanar o por componentizar (§ Criterios › Fase 3). */
export const MAX_SCORE_LOSS = 0.5;

export interface SimplifySide {
  fixture: string;
  score: number | null;
  /** Nodos del documento (importación del editor; si no hubo, los del runner). */
  nodes: number;
  /** Nodos del árbol web del runner (`null` si el runner falló). */
  treeNodes: number | null;
  regions: { name: string; score: number }[];
}

export interface SimplifyComparison {
  fixture: string;
  scoreOn: number | null;
  scoreOff: number | null;
  /** on − off (negativo = pérdida). */
  scoreDelta: number | null;
  /** Peor diferencia de región (on − off) y su nombre. */
  worstRegion: { name: string; delta: number } | null;
  nodesOn: number;
  nodesOff: number;
  /** (1 − on/off) × 100 de los nodos del documento. */
  nodesReductionPct: number | null;
  treeNodesOn: number | null;
  treeNodesOff: number | null;
  /** (1 − on/off) × 100 de los nodos del árbol web (lo que cuenta para `maxNodes`, D7). */
  treeReductionPct: number | null;
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const reduction = (off: number | null, on: number | null) => (off !== null && on !== null && off > 0 ? round((1 - on / off) * 100) : null);

/** Empareja cada fixture con aplanado con el mismo sin aplanar y devuelve comparación y fallos. */
export function compareSimplify(
  on: readonly SimplifySide[],
  off: readonly SimplifySide[],
  label: string,
  maxLoss: number = MAX_SCORE_LOSS,
): { rows: SimplifyComparison[]; failures: BudgetFailure[] } {
  const rows: SimplifyComparison[] = [];
  const failures: BudgetFailure[] = [];
  for (const a of on) {
    const b = off.find((x) => x.fixture === a.fixture);
    if (!b) {
      failures.push({ fixture: a.fixture, kind: "integrity", check: "simplify", message: `${a.fixture}: falta la corrida sin aplanar (${label})` });
      continue;
    }
    let worst: SimplifyComparison["worstRegion"] = null;
    for (const r of a.regions) {
      const o = b.regions.find((x) => x.name === r.name);
      if (!o) continue;
      const delta = round(r.score - o.score);
      if (!worst || delta < worst.delta) worst = { name: r.name, delta };
    }
    const delta = a.score !== null && b.score !== null ? round(a.score - b.score) : null;
    rows.push({
      fixture: a.fixture,
      scoreOn: a.score,
      scoreOff: b.score,
      scoreDelta: delta,
      worstRegion: worst,
      nodesOn: a.nodes,
      nodesOff: b.nodes,
      nodesReductionPct: reduction(b.nodes, a.nodes),
      treeNodesOn: a.treeNodes,
      treeNodesOff: b.treeNodes,
      treeReductionPct: reduction(b.treeNodes, a.treeNodes),
    });
    if (delta === null) {
      failures.push({ fixture: a.fixture, kind: "integrity", check: "simplify", message: `${a.fixture}: sin puntuación con o sin aplanar (${label}); no se puede comparar` });
    } else if (delta < -maxLoss) {
      failures.push({ fixture: a.fixture, kind: "threshold", check: "simplify", message: `${a.fixture}: aplanar baja la puntuación ${(-delta).toFixed(3)} puntos (máx. ${maxLoss}; ${label})` });
    }
  }
  return { rows, failures };
}

export interface ParitySide {
  fixture: string;
  /** `null` si la corrida no componentizó o el runner falló. */
  parity: { mismatches: number; checked: number; subpixel: number; maxSubpixel: number } | null;
}

/** Componentizar con discrepancias de ≥ 1 px o de propiedades = umbral; sin paridad medida = integridad. */
export function parityFailures(sides: readonly ParitySide[], label: string): BudgetFailure[] {
  const out: BudgetFailure[] = [];
  for (const s of sides) {
    if (!s.parity) {
      out.push({ fixture: s.fixture, kind: "integrity", check: "componentize", message: `${s.fixture}: sin paridad de componentizar medida (${label})` });
    } else if (s.parity.mismatches > 0) {
      out.push({ fixture: s.fixture, kind: "threshold", check: "componentize", message: `${s.fixture}: componentizar cambia ${s.parity.mismatches} de ${s.parity.checked} nodos pintados (${label})` });
    }
  }
  return out;
}
