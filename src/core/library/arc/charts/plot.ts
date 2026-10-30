import type { JavNode } from "../../../model/types.ts";
import { col, line, small, SHADOW_RESTING, t } from "../parts.ts";

/**
 * Piezas de dibujo de las gráficas Arc. Jav no tiene trazados vectoriales, así que:
 * - una línea es una cadena de segmentos: rectángulos finos girados alrededor de su centro (`rotation`);
 * - un anillo (donut, gauge, sunburst) es una elipse con degradado angular de paradas duras más un hueco;
 * - una curva de densidad (ridgeline) es la mitad superior de una elipse recortada.
 * Todo va en marcos con layout "none" y x/y en píxeles, salvo las barras, que usan layout con align "end".
 */

/** Entero con punto de miles (es-ES no agrupa los de cuatro cifras). */
export const miles = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Relleno de degradado (el tipo heredado de `fill` es string; en ejecución acepta el objeto). */
export const paint = (p: Record<string, unknown>): string => p as unknown as string;

/** Anillo de paradas duras: `[color, fracción]` acumulados en el sentido del reloj desde `from` grados. */
export const conic = (slices: [string, number][], from = 0): string => {
  const stops: { color: string; position: number }[] = [];
  let at = 0;
  for (const [color, share] of slices) {
    stops.push({ color, position: r1(at * 1000) / 1000 }, { color, position: Math.min(1, r1((at + share) * 1000) / 1000) });
    at += share;
  }
  return paint({ type: "angular", angle: from, stops });
};

export type Pt = [number, number];

/** Segmento recto de (x1,y1) a (x2,y2): rectángulo de `w` px de grosor girado sobre su centro. */
export const seg = (id: string, a: Pt, b: Pt, color: string, w = 2, extra: Partial<JavNode> = {}): JavNode => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) + w * 0.6;
  const cx = (a[0] + b[0]) / 2;
  const cy = (a[1] + b[1]) / 2;
  const deg = r1((Math.atan2(dy, dx) * 180) / Math.PI);
  return { id, type: "frame", name: "Tramo", x: r1(cx - len / 2), y: r1(cy - w / 2), width: r1(len), height: w, radius: w, fill: color, ...(deg ? { rotation: deg } : {}), ...extra };
};

/** Polilínea por segmentos. */
export const polyline = (id: string, pts: Pt[], color: string, w = 2, extra: Partial<JavNode> = {}): JavNode[] =>
  pts.slice(1).map((p, i) => seg(`${id}-${i}`, pts[i], p, color, w, extra));

/** Punto (marcador) centrado en `p`, con aro del color de la superficie. */
export const dot = (id: string, p: Pt, color: string, size = 8, ring = "$arc.surface"): JavNode => ({
  id, type: "ellipse", name: "Punto", x: r1(p[0] - size / 2), y: r1(p[1] - size / 2), width: size, height: size, fill: color, stroke: { color: ring, width: 2, align: "outside" },
});

/** Escala valores a puntos dentro de una caja `w`×`h` (y hacia abajo), con `pad` px arriba y abajo. */
export const scale = (values: number[], w: number, h: number, min = Math.min(...values), max = Math.max(...values), pad = 4): Pt[] =>
  values.map((v, i) => [r1((i / (values.length - 1)) * w), r1(pad + (1 - (v - min) / (max - min || 1)) * (h - pad * 2))]);

/** Marco de dibujo con posiciones absolutas. */
export const plot = (id: string, w: number, h: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name: "Gráfica", width: w, height: h, layout: "none", children, ...extra });

/** Línea horizontal de rejilla (1 px) a la altura `y`. */
export const hline = (id: string, y: number, w: number, color = "$arc.border", x = 0): JavNode => ({ id, type: "frame", name: "Rejilla", x, y: Math.round(y), width: w, height: 1, fill: color });
export const vline = (id: string, x: number, h: number, color = "$arc.border", y = 0): JavNode => ({ id, type: "frame", name: "Guía", x: Math.round(x), y, width: 1, height: h, fill: color });

/** Rectángulo absoluto. */
export const box = (id: string, x: number, y: number, w: number, h: number, fill: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name: "Marca", x: r1(x), y: r1(y), width: r1(w), height: r1(h), fill, ...extra });

/** Texto absoluto (etiquetas de ejes y anotaciones). */
export const at = (id: string, x: number, y: number, text: string, extra: Partial<JavNode> = {}): JavNode => small(id, text, { x: r1(x), y: r1(y), lineHeight: 1, ...extra });

/** Columnas alineadas abajo: `values` 0–`max` sobre `h` px. `colorAt` da el color de cada barra. */
export const columns = (id: string, values: number[], h: number, colorAt: (i: number) => string, opts: { gap?: number; max?: number; radius?: number | [number, number, number, number]; width?: number | "fill"; barWidth?: number | "fill" } = {}): JavNode => {
  const max = opts.max ?? Math.max(...values);
  return {
    id, type: "frame", name: "Columnas", width: opts.width ?? "fill", height: h, layout: "horizontal", align: "end", gap: opts.gap ?? 4,
    children: values.map((v, i) => ({ id: `${id}-${i}`, type: "frame" as const, name: "Barra", width: opts.barWidth ?? "fill", height: Math.max(2, Math.round((v / max) * h)), radius: opts.radius ?? [3, 3, 0, 0], fill: colorAt(i) })),
  };
};

/** Anillo: elipse con degradado angular y hueco del color de la superficie. Los hijos (lectura) van centrados. */
export const ring = (id: string, size: number, thickness: number, fill: string, center: JavNode[] = [], hole = "$arc.surface"): JavNode => ({
  id, type: "frame", name: "Anillo", width: size, height: size, layout: "none", children: [
    { id: `${id}-arc`, type: "ellipse", name: "Arco", x: 0, y: 0, width: size, height: size, fill },
    { id: `${id}-hole`, type: "ellipse", name: "Hueco", x: thickness, y: thickness, width: size - thickness * 2, height: size - thickness * 2, fill: hole },
    ...(center.length ? [col(`${id}-center`, 2, center, { name: "Lectura", x: thickness, y: thickness, width: size - thickness * 2, height: size - thickness * 2, align: "center", justify: "center" })] : []),
  ],
});

/** Muestra de leyenda: punto o raya del color de la serie y su nombre. */
export const swatch = (id: string, color: string, text: string, value?: string, shape: "dot" | "dash" | "square" = "dot"): JavNode =>
  line(id, 6, [
    { id: `${id}-mark`, type: "frame", name: "Color", width: shape === "dash" ? 14 : 10, height: shape === "dash" ? 3 : 10, radius: shape === "square" ? 3 : 99, fill: color },
    small(`${id}-label`, text, { color: "$arc.text-secondary" }),
    ...(value ? [small(`${id}-value`, value, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })] : []),
  ], { name: text });

/** Cifra de titular (Geist, 3xl). */
export const figure = (id: string, text: string, size = "$arc.text.size.3xl", extra: Partial<JavNode> = {}): JavNode =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: size, fontWeight: "$arc.text.weight.medium", letterSpacing: "$arc.text.tracking.display", lineHeight: "$arc.text.leading.display", ...extra });

/** Cabecera de gráfica: etiqueta, cifra con unidad y contexto (como `.header` de Bar Chart). */
export const readout = (id: string, kind: string, value: string, when: string, unit?: string, right: JavNode[] = []): JavNode =>
  line(id, "$arc.space.3", [
    col(`${id}-copy`, 2, [
      t(`${id}-kind`, kind, { color: "$arc.text-secondary" }),
      line(`${id}-value-row`, 6, [figure(`${id}-value`, value), ...(unit ? [t(`${id}-unit`, unit, { fontSize: "$arc.text.size.base", color: "$arc.text-secondary" })] : [])], { align: "end" }),
      t(`${id}-when`, when, { color: "$arc.text-muted" }),
    ], { width: "fill" }),
    ...right,
  ], { width: "fill", align: "start" });

/** Tarjeta de gráfica: superficie, borde y radio de panel. */
export const card = (id: string, name: string, width: number | "fill", children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.5", children, { name, reusable: true, width, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING, ...extra });

/** Pastilla de variación (+12,4 %) en verde o rojo. */
export const delta = (id: string, text: string, tone: "success" | "danger" | "neutral" = "success"): JavNode => ({
  id, type: "frame", name: "Variación", layout: "horizontal", align: "center", height: 22, padding: [0, 8], radius: "$arc.radius.pill",
  fill: tone === "neutral" ? "$arc.surface-muted" : `$arc.${tone}-subtle`,
  children: [small(`${id}-text`, text, { fontWeight: "$arc.text.weight.medium", color: tone === "neutral" ? "$arc.text-secondary" : `$arc.${tone}` })],
});

/** Eje de etiquetas repartidas a lo ancho (fechas bajo una gráfica). */
export const axis = (id: string, labels: string[], extra: Partial<JavNode> = {}): JavNode =>
  line(id, 0, labels.map((l, i) => small(`${id}-${i}`, l, { width: "fill", textAlign: i === 0 ? "left" : i === labels.length - 1 ? "right" : "center" })), { width: "fill", justify: "between", ...extra });

/** Hueco flexible. */
export const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
