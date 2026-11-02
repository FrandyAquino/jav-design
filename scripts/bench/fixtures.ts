/** Documentos sintéticos y deterministas para los benchmarks. Nunca leen `documents/`. */
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { starterDocument } from "../../src/core/library/starter.ts";

/** PRNG con semilla (mulberry32): mismas fixtures en cada corrida. */
export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Documento con el kit de Jav (componentes, variables con modos) y `cards` tarjetas de 10 nodos:
 * frame con auto layout, rect y textos con variables, una instancia con override, un grupo con elipse
 * y estrella, y un frame anidado con `theme` oscuro. Total ≈ cards × 10 nodos (+ kit).
 */
export function makeDoc(cards: number, seed = 1): JavDocument {
  const rand = rng(seed);
  const doc = starterDocument(`Bench ${cards * 10}`);
  // Cadena de alias de 6 saltos: lo peor razonable antes del tope de 8.
  for (let i = 0; i < 6; i++) doc.variables[`bench.alias.${i}`] = { type: "color", value: i === 5 ? "$jav.violet" : `$bench.alias.${i + 1}` };
  const kit = doc.pages[0]!.children;
  const roots: JavNode[] = [];
  const perRow = 20;
  for (let i = 0; i < cards; i++) {
    const p = `c${i}`;
    roots.push({
      id: `${p}-card`, type: "frame", name: `Tarjeta ${i}`,
      x: (i % perRow) * 340, y: Math.floor(i / perRow) * 260, width: 320, height: "hug",
      layout: "vertical", gap: 8, padding: 16, fill: "$jav.surface", radius: "$jav.radius.md",
      stroke: { color: "$jav.line", width: 1 },
      children: [
        { id: `${p}-cover`, type: "rect", width: "fill", height: 80, fill: rand() > 0.5 ? "$bench.alias.0" : "$jav.violet.soft", radius: 8 },
        { id: `${p}-title`, type: "text", text: `Título ${i}`, fontSize: 18, fontWeight: 600, color: "$jav.ink", width: "fill" },
        { id: `${p}-body`, type: "text", text: "Texto de ejemplo para medir el render de párrafos largos.", fontSize: 14, color: "$jav.muted", width: "fill" },
        { id: `${p}-cta`, type: "instance", ref: "jav-button", overrides: { "btn-label": { text: `Acción ${i}` } } },
        {
          id: `${p}-deco`, type: "group", children: [
            { id: `${p}-dot`, type: "ellipse", x: 0, y: 0, width: 24, height: 24, fill: "$jav.coral" },
            { id: `${p}-star`, type: "star", x: 30, y: 0, width: 24, height: 24, fill: "$jav.mint", rotation: Math.round(rand() * 90) },
          ],
        },
        {
          id: `${p}-dark`, type: "frame", theme: { modo: "oscuro" }, width: "fill", height: 32, layout: "horizontal", padding: 6, fill: "$jav.paper",
          children: [{ id: `${p}-dark-text`, type: "text", text: "Oscuro", color: "$jav.ink", fontSize: 12 }],
        },
      ],
    } as JavNode);
  }
  // Tarjetas en el origen (donde abre la cámara) y el kit a la derecha, fuera de su rejilla.
  for (const node of kit) node.x = (typeof node.x === "number" ? node.x : 0) + perRow * 340 + 400;
  doc.pages[0]!.children = [...kit, ...roots];
  return doc;
}

export function countNodes(doc: JavDocument): number {
  let n = 0;
  const visit = (nodes: readonly JavNode[] | undefined) => {
    for (const node of nodes ?? []) {
      n++;
      visit(node.children);
    }
  };
  for (const page of doc.pages) visit(page.children);
  return n;
}

/** SVG con `paths` trazados (curvas y polígonos) y algunos grupos con transform. */
export function makeSvg(paths: number, seed = 7): string {
  const rand = rng(seed);
  const parts: string[] = [];
  for (let i = 0; i < paths; i++) {
    const x = Math.round(rand() * 900), y = Math.round(rand() * 900);
    const d = `M${x} ${y} C${x + 20} ${y - 30} ${x + 60} ${y + 30} ${x + 80} ${y} L${x + 80} ${y + 40} Q${x + 40} ${y + 70} ${x} ${y + 40} Z`;
    const el = `<path d="${d}" fill="#${Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0")}" stroke="#000" stroke-width="1"/>`;
    parts.push(i % 10 === 0 ? `<g transform="rotate(${i % 45} ${x} ${y})">${el}</g>` : el);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">${parts.join("")}</svg>`;
}
