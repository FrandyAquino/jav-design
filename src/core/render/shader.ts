import { svgUrl } from "./svgUrl.ts";
import { SHADER_DEFAULTS, SHADER_SIDE as SIDE } from "../model/shaders.ts";
import type { ShaderPaint } from "../model/types.ts";

/**
 * Sombreadores como relleno: superficies generadas con filtros SVG dentro de un `data:` (sin red, sin scripts y sin
 * WebGL), así que se ven igual en el lienzo, en las capturas y en lo exportado. El mismo `seed` da siempre la misma
 * imagen. Todo lo que entra en el SVG son números acotados y colores `#rrggbb`: nunca texto del documento.
 */

const HEX6 = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Las frecuencias son diminutas: con tres decimales se perderían. */
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Azar repetible (mulberry32). */
function randomOf(seed: number): () => number {
  let a = (seed + 1) * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lleva el canal rojo del ruido a una luminosidad con más contraste (el ruido fractal se amontona en el centro). */
const spread = (gain: number, offset: number, row = `${gain} 0 0 0 ${offset}`) => `<feColorMatrix values="${row} ${row} ${row} 0 0 0 0 1"/>`;

/** Cambia luminosidad por color: el negro es el primero y el blanco, el último. */
function gradientMap(colors: readonly string[], type: "table" | "discrete" = "table"): string {
  const channel = (i: number) => colors.map((c) => r3(parseInt(c.slice(i, i + 2), 16) / 255)).join(" ");
  return `<feComponentTransfer><feFuncR type="${type}" tableValues="${channel(1)}"/><feFuncG type="${type}" tableValues="${channel(3)}"/><feFuncB type="${type}" tableValues="${channel(5)}"/></feComponentTransfer>`;
}

const noise = (fx: number, fy: number, octaves: number, seed: number, type = "fractalNoise") =>
  `<feTurbulence type="${type}" baseFrequency="${r6(fx)} ${r6(fy)}" numOctaves="${octaves}" seed="${seed}"/>`;
/** El ruido tiene 256 niveles: sin suavizar antes y después de mapearlo, el contraste deja rizos y escalones. */
const soft = (deviation: number) => `<feGaussianBlur stdDeviation="${r3(deviation)}"/>`;
const filter = (body: string, id = "s") => `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${body}</filter>`;
const FULL = `<rect width="100%" height="100%"`;
const filled = (body: string) => `${filter(body)}${FULL} filter="url(#s)"/>`;
/** Zona del dibujo con margen: un desenfoque recortado justo en el borde lo dejaría translúcido. */
const REGION = `x="-300" y="-300" width="${SIDE + 600}" height="${SIDE + 600}"`;

/**
 * Relieve suave en grises que usa todo el rango: manchas al azar, torcidas y desenfocadas. El ruido del filtro ocupa
 * menos de la mitad de los 256 niveles y, al ampliarlo, se le ven los escalones.
 */
function relief(random: () => number, seed: number, count: number, rx: number, ry: number, blur: string, bend: number, tail: string): string {
  const shades = Array.from({ length: count }, (_, i) => {
    const x = Math.round(random() * (SIDE + 400) - 200), y = Math.round(random() * (SIDE + 400) - 200), size = 0.55 + random() * 0.9;
    return `<ellipse cx="${x}" cy="${y}" rx="${Math.round(rx * size)}" ry="${Math.round(ry * size)}" fill="${i % 2 ? "#fff" : "#000"}"/>`;
  }).join("");
  const bent = bend > 0 ? `${noise(0.003, 0.003, 2, seed)}<feDisplacementMap in="SourceGraphic" scale="${Math.round(bend)}" xChannelSelector="R" yChannelSelector="G"/>` : "";
  return `<filter id="s" filterUnits="userSpaceOnUse" ${REGION} color-interpolation-filters="sRGB">${bent}<feGaussianBlur stdDeviation="${blur}"/>${tail}</filter>` +
    `<g filter="url(#s)"><rect ${REGION} fill="#808080"/>${shades}</g>`;
}
/** Colores en ida y vuelta: bandas que se repiten sin salto. */
const mirrored = (colors: readonly string[], times: number) => {
  const cycle = [...colors, ...colors.slice(1, -1).reverse()];
  return [...Array.from({ length: times }, () => cycle).flat(), colors[0]!];
};

/** Cintas onduladas en curvas vectoriales: cada una tapa la anterior, así que basta con su borde de arriba. */
function waves(random: () => number, colors: readonly string[], scale: number, warp: number): string {
  const bands = Math.min(64, Math.round(30 / scale) + 8);
  const height = (SIDE + 320) / bands;
  const dx = 80, points = SIDE / dx + 3;
  const swell = Array.from({ length: 3 }, (_, i) => ({ f: (i + 1) * (0.7 + random() * 0.6), drift: (random() - 0.5) * 5, phase: random() * 6.283, size: (18 + warp * 95) / (i + 1) }));
  const y = (x: number, top: number) => Math.round((top + swell.reduce((sum, w) => sum + w.size * Math.sin((x / SIDE) * 6.283 * w.f + (top / SIDE) * w.drift + w.phase), 0)) * 10) / 10;
  return Array.from({ length: bands }, (_, b) => {
    const top = b * height - 160;
    const at = Array.from({ length: points + 1 }, (_, i) => y((i - 1) * dx, top));
    // Curvas cuadráticas por los puntos medios: continuas también en la tangente.
    const curve = at.slice(1, -1).map((v, i) => `Q${i * dx} ${v} ${i * dx + dx / 2} ${r3((v + at[i + 2]!) / 2)}`).join("");
    return `<path d="M${-dx / 2} ${r3((at[0]! + at[1]!) / 2)}${curve}V1400H-40Z" fill="${colors[b % colors.length]}"/>`;
  }).join("");
}

function body(p: ShaderPaint, colors: readonly string[], seed: number): string {
  const scale = num(p.scale, 0.25, 4, 1);
  const warp = num(p.intensity, 0, 1, 0.5);
  const f = 0.0022 / scale;
  const random = randomOf(seed);
  switch (p.shader) {
    case "mesh": {
      // Manchas de color muy desenfocadas sobre el primer color; el margen evita que el borde se aclare.
      const spots = Array.from({ length: colors.length * 2 + 1 }, (_, i) => {
        const c = colors[(i + 1) % colors.length]!;
        const x = Math.round(random() * SIDE), y = Math.round(random() * SIDE), r = Math.round((150 + random() * 170) * scale);
        return `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${Math.round(r * (0.6 + random() * 0.7))}" fill="${c}"/>`;
      }).join("");
      const bend = warp > 0 ? `${noise(0.0028, 0.0028, 2, seed)}<feDisplacementMap in="b" scale="${Math.round(warp * 480)}" xChannelSelector="R" yChannelSelector="G"/>` : "";
      return `<filter id="s" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${Math.round(70 * Math.min(2, scale))}" result="b"/>${bend}</filter>` +
        `${FULL} fill="${colors[0]}"/><g filter="url(#s)"><rect x="-400" y="-400" width="1600" height="1600" fill="${colors[0]}"/>${spots}</g>`;
    }
    case "aurora":
      return relief(random, seed, Math.round(26 / scale), 46 * scale, 420 * scale, `${r3(44 * scale)} ${r3(170 * scale)}`, 260 * warp, spread(0.9 + warp * 0.7, 0.05 - warp * 0.4) + gradientMap(colors));
    case "smoke":
      return filled(noise(f, f, 6, seed) + spread(2 + warp * 2, -0.5 - warp) + gradientMap(colors));
    case "marble":
      return filled(noise(f * 0.8, f * 1.7, 5, seed) + soft(0.8) + spread(1.6 + warp * 1.4, -0.3 - warp * 0.7) + gradientMap(mirrored(colors, 3)) + soft(0.5));
    case "liquid":
      return relief(random, seed, Math.round(18 / scale), 190 * scale, 90 * scale, String(r3(46 * scale)), 200 + warp * 700, gradientMap(mirrored(colors, Math.round(1 + warp * 3))) + soft(1.5));
    case "silk":
      return relief(random, seed, Math.round(30 / scale), 420 * scale, 44 * scale, `${r3(90 * scale)} ${r3(17 * scale)}`, 200 + warp * 400, gradientMap(mirrored(colors, warp > 0.6 ? 2 : 1)) + soft(1.5));
    case "waves":
      return waves(random, colors, scale, warp);
    case "contour": {
      // Curvas de nivel: líneas del segundo color sobre el primero. El desenfoque con umbral deja el trazo limpio.
      const steps = Array.from({ length: Math.round(5 + warp * 9) }, () => ["#000000", "#000000", "#000000", "#ffffff"]).flat().concat("#000000");
      return relief(random, seed, Math.round(20 / scale), 170 * scale, 130 * scale, String(r3(44 * scale)), 420, gradientMap(steps, "discrete") + soft(2) + spread(4, -1.3) + gradientMap([colors[0]!, colors[1]!]));
    }
    case "caustics":
      return filled(noise(f * 2.4, f * 2.4, 2, seed, "turbulence") + soft(3) + spread(-(3.5 + warp * 3.5), 1.02) + gradientMap(colors) + soft(1.6));
    case "ink":
      return filled(noise(f * 1.3, f * 1.3, 3, seed) + spread(3.4, -1.2) + `<feGaussianBlur stdDeviation="${r3(2 + (1 - warp) * 5)}"/>` + gradientMap(colors, "discrete") + soft(0.5));
    case "halftone": {
      // Puntos cuyo tamaño sigue a un ruido suave: trama + ruido, con un umbral que deja el borde nítido.
      const step = r3(14 * scale);
      return `<radialGradient id="d"><stop stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient><pattern id="p" width="${step}" height="${step}" patternUnits="userSpaceOnUse" patternTransform="rotate(${Math.round(num(p.angle, -360, 360, 45))})"><rect width="${step}" height="${step}" fill="#000"/><circle cx="${r3(step / 2)}" cy="${r3(step / 2)}" r="${r3(step * 0.7)}" fill="url(#d)"/></pattern>` +
        filter(`${noise(0.0026, 0.0026, 1, seed)}${spread(2 + warp * 2.4, -0.5 - warp * 1.2)}<feComposite in2="SourceGraphic" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.5"/>${spread(9, -4)}${gradientMap([colors[0]!, colors.at(-1)!])}`) +
        `${FULL} fill="url(#p)" filter="url(#s)"/>`;
    }
    case "holo":
      return filled(noise(f * 0.6, f * 1.1, 2, seed) + soft(8) + spread(3, -1) + gradientMap(mirrored(colors, 2)) + `<feGaussianBlur stdDeviation="4" result="c"/>` +
        noise(f * 2, f * 0.4, 1, seed + 7) + soft(6) + spread(2.4, -0.9) + `<feBlend in2="c" mode="soft-light"/>`);
  }
}

/** Capa de `background` de un sombreador, o `null` si no se reconoce. Cubre la caja sin deformarse. */
export function shaderCss(p: ShaderPaint, opacity = 1): string | null {
  if (!Object.hasOwn(SHADER_DEFAULTS, p.shader)) return null;
  const given = Array.isArray(p.colors) ? p.colors.filter((c) => typeof c === "string" && HEX6.test(c)).slice(0, 6) : [];
  const colors = given.length >= 2 ? given : SHADER_DEFAULTS[p.shader];
  const seed = Math.round(num(p.seed, 0, 9999, 1));
  // El giro va en el dibujo, ampliado para que las esquinas no queden vacías.
  const angle = p.shader === "halftone" ? 0 : r3(num(p.angle, -360, 360, 0));
  const drawn = body(p, colors, seed);
  const art = angle ? `<g transform="rotate(${angle} ${SIDE / 2} ${SIDE / 2}) translate(${SIDE / 2} ${SIDE / 2}) scale(1.42) translate(${-SIDE / 2} ${-SIDE / 2})">${drawn}</g>` : drawn;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIDE}" height="${SIDE}" viewBox="0 0 ${SIDE} ${SIDE}">${opacity < 1 ? `<g opacity="${r3(opacity)}">${art}</g>` : art}</svg>`;
  return `${svgUrl(svg)} center / cover no-repeat border-box`;
}
