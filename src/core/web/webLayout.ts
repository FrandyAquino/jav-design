/**
 * Auto layout inferido de un contenedor flex de la web. Puro.
 *
 * Jav pinta el auto layout con flexbox (`render/style.ts`: `box-sizing: border-box`, bordes que no ocupan sitio,
 * hijos sin encoger). La importación fija el tamaño medido de cada hijo, así que basta con reproducir la
 * colocación: se deducen hueco, relleno y alineación (de los valores de la página y, para el hueco y el
 * relleno del inicio, de las cajas medidas, que ya incluyen los márgenes) y se **simula** el flex de Jav con
 * esos valores. Solo si cada hijo cae en su sitio (± `WEB_LAYOUT_TOLERANCE`) se usa el auto layout; si no
 * (márgenes irregulares, `order`, `align-self`, varias líneas, `baseline`…), el contenedor queda libre como antes.
 */
import type { Align, Justify } from "../model/types.ts";
import type { WebBox, WebFlex } from "./webTree.ts";

export const WEB_LAYOUT_TOLERANCE = 1.5;

export interface WebLayout {
  layout: "horizontal" | "vertical";
  gap: number;
  padding: [top: number, right: number, bottom: number, left: number];
  align: Extract<Align, "start" | "center" | "end">;
  justify: Justify;
  wrap: boolean;
  fillMain?: readonly boolean[];
}

type MainJustify = Justify | null;

function justifyOf(v: string): MainJustify {
  switch (v) {
    case "normal":
    case "flex-start":
    case "start":
    case "left":
    case "stretch":
      return "start";
    case "center":
      return "center";
    case "flex-end":
    case "end":
    case "right":
      return "end";
    case "space-between":
      return "between";
    case "space-around":
      return "around";
    default:
      return null; // space-evenly, safe …, baseline: Jav no lo tiene
  }
}

function alignOf(v: string): WebLayout["align"] | null {
  switch (v) {
    case "normal":
    case "stretch": // con el tamaño medido fijo, estirar no cambia nada: los hijos quedan al inicio
    case "flex-start":
    case "start":
    case "self-start":
      return "start";
    case "center":
      return "center";
    case "flex-end":
    case "end":
    case "self-end":
      return "end";
    default:
      return null; // baseline: depende de las métricas de la fuente
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const near = (a: number, b: number) => Math.abs(a - b) <= WEB_LAYOUT_TOLERANCE;

interface Axis {
  pos: number;
  size: number;
}

/**
 * Auto layout que reproduce `children` (las cajas en flujo, en orden de documento) dentro de `box`, o `null`.
 * Cajas en px de página.
 */
export function inferWebLayout(box: WebBox, flex: WebFlex, children: readonly WebBox[], fillHints?: readonly boolean[]): WebLayout | null {
  if (flex.dir !== "row" && flex.dir !== "column") return null;
  if (children.length === 0) return null;
  const row = flex.dir === "row";
  const justify0 = justifyOf(flex.justify);
  const align = alignOf(flex.align);
  if (!justify0 || !align) return null;
  const [pt, pr, pb, pl] = flex.pad;
  const main = (b: WebBox): Axis => (row ? { pos: b.x, size: b.w } : { pos: b.y, size: b.h });
  const cross = (b: WebBox): Axis => (row ? { pos: b.y, size: b.h } : { pos: b.x, size: b.w });
  const P = main(box), C = cross(box);
  const kids = children.map(main), cKids = children.map(cross);
  const n = kids.length;

  // Orden de documento = orden en la pantalla, sin solapes (si no, hay `order`, reverse o posiciones raras).
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) {
    const g = kids[i]!.pos - (kids[i - 1]!.pos + kids[i - 1]!.size);
    if (g < -WEB_LAYOUT_TOLERANCE) return null;
    gaps.push(g);
  }
  const uniformGap = gaps.length === 0 ? null : gaps.every((g) => near(g, gaps[0]!)) ? gaps.reduce((a, b) => a + b, 0) / gaps.length : undefined;
  const cssGap = row ? flex.gap[1] : flex.gap[0];
  // Con una sola línea, varias filas no hay: `wrap` solo se conserva como intención.
  let justify: Justify = justify0;
  if (justify === "between" && n === 1) justify = "start";

  let padStart = row ? pl : pt, padEnd = row ? pr : pb;
  let padCStart = row ? pt : pl, padCEnd = row ? pb : pr;
  let gap = cssGap;
  if (justify === "start" || justify === "end" || justify === "center") {
    if (uniformGap === undefined) return null; // huecos distintos: márgenes por hijo
    if (uniformGap !== null) gap = Math.max(0, uniformGap);
    // Los márgenes del primer (o último) hijo pasan al relleno.
    if (justify === "start") padStart = kids[0]!.pos - P.pos;
    if (justify === "end") padEnd = P.pos + P.size - (kids[n - 1]!.pos + kids[n - 1]!.size);
  }
  if (align === "start") {
    const off = cKids[0]!.pos - C.pos;
    if (!cKids.every((k) => near(k.pos - C.pos, off))) return null;
    padCStart = off;
  } else if (align === "end") {
    const end = (k: Axis) => C.pos + C.size - (k.pos + k.size);
    const off = end(cKids[0]!);
    if (!cKids.every((k) => near(end(k), off))) return null;
    padCEnd = off;
  }
  if ([padStart, padEnd, padCStart, padCEnd, gap].some((v) => !Number.isFinite(v) || v < -WEB_LAYOUT_TOLERANCE)) return null;
  padStart = Math.max(0, padStart);
  padEnd = Math.max(0, padEnd);
  padCStart = Math.max(0, padCStart);
  padCEnd = Math.max(0, padCEnd);

  // Simulación del flex de Jav (una línea, tamaños fijos, sin encoger).
  const inner = P.size - padStart - padEnd;
  const total = kids.reduce((a, k) => a + k.size, 0) + gap * (n - 1);
  const free = inner - total;
  let offset = padStart, spacing = gap;
  if (justify === "end") offset = padStart + free;
  else if (justify === "center") offset = padStart + free / 2;
  else if (justify === "between" && free > 0) spacing = gap + free / (n - 1);
  else if (justify === "around") {
    if (free > 0) {
      offset = padStart + free / (2 * n);
      spacing = gap + free / n;
    } else offset = padStart + free / 2;
  }
  const innerC = C.size - padCStart - padCEnd;
  let at = P.pos + offset;
  for (let i = 0; i < n; i++) {
    if (!near(kids[i]!.pos, at)) return null;
    const c = C.pos + padCStart + (align === "center" ? (innerC - cKids[i]!.size) / 2 : align === "end" ? innerC - cKids[i]!.size : 0);
    if (!near(cKids[i]!.pos, c)) return null;
    at += kids[i]!.size + spacing;
  }

  const padding: WebLayout["padding"] = row
    ? [r2(padCStart), r2(padEnd), r2(padCEnd), r2(padStart)]
    : [r2(padStart), r2(padCEnd), r2(padEnd), r2(padCStart)];
  // Un hijo "fill" de Jav reparte el espacio sobrante en partes iguales con base cero. Certifica también su
  // tamaño antes de conservar esa intención. Una regla ambigua conserva sus dimensiones medidas.
  const fillCount = fillHints?.filter(Boolean).length ?? 0;
  const fillWidth = fillCount && fillHints
    ? (inner - gap * (n - 1) - kids.reduce((sum, kid, i) => sum + (fillHints[i] ? 0 : kid.size), 0)) / fillCount
    : 0;
  const fills = fillCount > 0 && fillWidth >= 0 && !flex.wrap && kids.every((k, i) => !fillHints?.[i] || near(k.size, fillWidth));
  return { layout: row ? "horizontal" : "vertical", gap: r2(gap), padding, align, justify, wrap: flex.wrap, ...(fills ? { fillMain: fillHints } : {}) };
}

/** Relleno en su forma más corta (número, [v, h] o 4 lados); `undefined` si es 0. */
export function compactPadding(p: WebLayout["padding"]): number | [number, number] | [number, number, number, number] | undefined {
  const [t, r, b, l] = p;
  if (t === r && r === b && b === l) return t === 0 ? undefined : t;
  if (t === b && r === l) return [t, r];
  return [t, r, b, l];
}
