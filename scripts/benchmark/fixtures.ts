/**
 * Cargas deterministas del benchmark del renderer (Sprint 7 · requisito 8). Puro: mismo tamaño y semilla dan el
 * mismo documento byte a byte (`fixtureHash`). Mezcla lo que el culling del canvas debe respetar: frames fijos,
 * auto layout con hug, grupos, rotados y volteados, sombras y trazos, contenido que sobresale, instancias.
 * Fechas fijas: el hash no depende del reloj.
 */
import { createHash } from "node:crypto";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";

export const DEFAULT_SEED = 0x5eed7;
/** Nodos por raíz (la raíz incluida): 1 raíz + 9 descendientes. */
export const NODES_PER_ROOT = 10;
export const ROOT_SIZE = 200;
export const ROOT_GAP = 40;

/** PRNG mulberry32: reproducible sin dependencias. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLORS = ["#202030", "#2B3A55", "#3D2C5C", "#1F4D3A", "#5C2B2B", "#44403C"];
const KINDS = ["plain", "auto", "group", "rotated", "overflow", "instance"] as const;
export type RootKind = (typeof KINDS)[number];

/** Componente compartido por las raíces `instance`: 1 + 2 nodos (cuentan en el total). */
function component(): JavNode {
  return {
    id: "bench-card", type: "frame", name: "Tarjeta", reusable: true, x: -400, y: -400, width: 160, height: 60,
    fill: "#334155", layout: "vertical", gap: 4, padding: 8, radius: 8,
    children: [
      { id: "bench-card-title", type: "text", name: "Título", text: "Tarjeta", fontSize: 14, color: "#FFFFFF" },
      { id: "bench-card-body", type: "rect", name: "Barra", width: "fill", height: 8, fill: "#94A3B8", radius: 4 },
    ],
  };
}

/** Los 9 descendientes de una raíz según su tipo; ids únicos `r{i}-…`. */
function descendants(i: number, kind: RootKind, rand: () => number): JavNode[] {
  const p = `r${i}`;
  const text = (j: number, extra: Partial<JavNode> = {}): JavNode => ({
    id: `${p}-t${j}`, type: "text", name: `Texto ${i}-${j}`, text: `Node ${i}-${j}`, fontSize: 12, color: "#E5E7EB", ...extra,
  });
  switch (kind) {
    case "auto":
      // Auto layout vertical con hijos hug/fill: su geometría solo la sabe el navegador.
      return [
        { id: `${p}-col`, type: "frame", name: `Columna ${i}`, layout: "vertical", gap: 6, padding: 8, width: "fill", height: "hug", fill: "#0F172A",
          children: [text(0), text(1), text(2), { id: `${p}-bar`, type: "rect", name: "Barra", width: "fill", height: 10, fill: "#6366F1" }] },
        text(3), text(4), text(5), text(6), { id: `${p}-dot`, type: "ellipse", name: "Punto", width: 12, height: 12, fill: "#F59E0B" },
      ];
    case "group":
      return [
        { id: `${p}-g`, type: "group", name: `Grupo ${i}`, x: 20, y: 20, children: [
          { id: `${p}-g0`, type: "rect", name: "A", x: 0, y: 0, width: 60, height: 40, fill: "#10B981" },
          { id: `${p}-g1`, type: "rect", name: "B", x: 70, y: 10, width: 60, height: 40, fill: "#3B82F6" },
          { id: `${p}-g2`, type: "ellipse", name: "C", x: 30, y: 60, width: 40, height: 40, fill: "#EF4444" },
          text(0, { x: 0, y: 110 }),
        ] },
        text(1, { x: 10, y: 160 }), text(2, { x: 110, y: 160 }), text(3, { x: 10, y: 180 }), text(4, { x: 110, y: 180 }),
      ];
    case "rotated":
      return [
        { id: `${p}-rot`, type: "rect", name: "Girado", x: 50, y: 50, width: 100, height: 60, rotation: Math.round(rand() * 90), fill: "#8B5CF6",
          stroke: { color: "#FFFFFF", width: 4, align: "outside" } },
        { id: `${p}-flip`, type: "polygon", name: "Volteado", x: 20, y: 120, width: 50, height: 50, flipX: true, fill: "#F472B6" } as JavNode,
        text(0, { x: 10, y: 10 }), text(1, { x: 10, y: 180 }), text(2, { x: 100, y: 180 }), text(3, { x: 100, y: 10 }),
        { id: `${p}-s0`, type: "rect", name: "S0", x: 140, y: 120, width: 40, height: 40, fill: "#22D3EE", shadow: { x: 0, y: 12, blur: 24, color: "#00000080" } },
        { id: `${p}-s1`, type: "ellipse", name: "S1", x: 80, y: 130, width: 30, height: 30, fill: "#FACC15" },
        { id: `${p}-s2`, type: "rect", name: "S2", x: 10, y: 60, width: 20, height: 20, fill: "#A3E635" },
      ];
    case "overflow":
      // Frame sin recorte con un hijo que sale 120 px por la derecha: la caja del modelo no basta.
      return [
        { id: `${p}-out`, type: "rect", name: "Sobresale", x: 150, y: 40, width: 170, height: 40, fill: "#F97316" },
        { id: `${p}-in`, type: "frame", name: "Recorta", x: 10, y: 100, width: 80, height: 80, clip: true, fill: "#1E293B", children: [
          { id: `${p}-in0`, type: "rect", name: "Dentro", x: 40, y: 40, width: 120, height: 120, fill: "#38BDF8" },
        ] },
        text(0, { x: 10, y: 10 }), text(1, { x: 100, y: 100 }), text(2, { x: 100, y: 120 }), text(3, { x: 100, y: 140 }),
        text(4, { x: 100, y: 160 }), text(5, { x: 100, y: 180 }),
      ];
    case "instance":
      return [
        { id: `${p}-inst`, type: "instance", name: `Instancia ${i}`, ref: "bench-card", x: 20, y: 20 } as JavNode,
        { id: `${p}-inst2`, type: "instance", name: `Instancia ${i}b`, ref: "bench-card", x: 20, y: 100 } as JavNode,
        text(0, { x: 10, y: 170 }), text(1, { x: 100, y: 170 }), text(2, { x: 10, y: 185 }), text(3, { x: 100, y: 185 }),
        text(4, { x: 10, y: 5 }), text(5, { x: 100, y: 5 }), text(6, { x: 190, y: 5 }),
      ];
    default:
      return Array.from({ length: 9 }, (_, j) => text(j, { x: 10, y: j * 20, width: 180 }));
  }
}

const count = (nodes: readonly JavNode[]): number => nodes.reduce((n, c) => n + 1 + count(c.children ?? []), 0);

/**
 * Documento de `nodes` nodos (componente incluido; múltiplos de 10 + 3). Raíces en rejilla cuadrada de
 * 200×200 con 40 px de hueco; el tipo de cada raíz sale del PRNG.
 */
export function benchmarkDocument(nodes: number, seed = DEFAULT_SEED): JavDocument {
  const rand = rng(seed ^ nodes);
  const roots = Math.max(1, Math.round(nodes / NODES_PER_ROOT));
  const cols = Math.ceil(Math.sqrt(roots));
  const doc = blankDocument(`Benchmark ${nodes} nodos`);
  doc.meta = { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
  const children: JavNode[] = [component()];
  for (let i = 0; i < roots; i++) {
    const kind = KINDS[Math.floor(rand() * KINDS.length)]!;
    const frame: JavNode = {
      id: `frame-${i}`, type: "frame", name: `Frame ${i}`, x: (i % cols) * (ROOT_SIZE + ROOT_GAP), y: Math.floor(i / cols) * (ROOT_SIZE + ROOT_GAP),
      width: ROOT_SIZE, height: ROOT_SIZE, fill: COLORS[i % COLORS.length], children: descendants(i, kind, rand),
    };
    if (kind === "auto") Object.assign(frame, { layout: "vertical", gap: 4, padding: 6, height: "hug" });
    if (kind === "rotated" && rand() < 0.5) frame.rotation = 8;
    if (i % 7 === 0) frame.shadow = { x: 0, y: 30, blur: 60, spread: 10, color: "#00000099" };
    children.push(frame);
  }
  doc.pages[0]!.children = children;
  return doc;
}

export const nodeCount = (doc: JavDocument): number => doc.pages.reduce((n, p) => n + count(p.children), 0);

export function fixtureHash(doc: JavDocument): string {
  return createHash("sha256").update(JSON.stringify(doc)).digest("hex");
}
