/**
 * Comparación de imágenes RGBA sin navegador ni red.
 *
 * Reglas:
 * - Un píxel es **distinto** si algún canal R, G o B difiere en más de `tolerance` (16 por defecto) tras
 *   componer ambos sobre `background` (blanco). Se compone porque Chrome pinta el fondo de la página y la
 *   exportación puede dejar transparente lo que no tiene relleno: lo que cuenta es lo que se ve.
 * - Tamaños distintos: el lienzo de la comparación es la caja que cubre las dos (ancho y alto máximos). Se
 *   compara en la intersección y **todo píxel fuera de ella cuenta como distinto**, también las esquinas
 *   que no tiene ninguna. Así un render recortado o desbordado nunca puntúa mejor que uno completo.
 * - Puntuación = 100 × (1 − distintos / píxeles), en total y por región. Una región que no cae dentro del
 *   lienzo puntúa 0 y queda marcada `empty`: no se aprueba en silencio.
 *
 * Rendimiento: una pasada O(píxeles) sobre typed arrays sin asignar por píxel; las regiones se cuentan
 * sobre el mapa de diferencias (O(área de las regiones)) y los focos, por baldosas durante la pasada.
 */

/** Imagen en memoria: siempre RGBA de 8 bits, filas de arriba abajo, sin relleno entre filas. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Error de dato PNG inválido o fuera de topes: el mensaje dice qué falló, nunca devuelve una imagen a medias. */
export class PngError extends Error {
  override name = "PngError";
}

/** Valida que una imagen RGBA en memoria sea coherente (longitud = ancho × alto × 4). */
export function assertRgbaImage(image: RgbaImage, label = "imagen"): void {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new PngError(`${label}: dimensiones inválidas ${width} × ${height}`);
  }
  if (!(data instanceof Uint8Array) || data.length !== width * height * 4) {
    throw new PngError(`${label}: se esperaban ${width * height * 4} bytes RGBA y hay ${data?.length ?? 0}`);
  }
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Region {
  name: string;
  box: Box;
}

export interface DiffOptions {
  /** Diferencia máxima por canal que aún cuenta como igual (0–255). */
  tolerance?: number;
  /** Regiones con nombre (`data-capture-region`), en px de la referencia. */
  regions?: readonly Region[];
  /** Cuántas peores regiones y focos devolver. */
  worst?: number;
  /** Lado de las baldosas de los focos, en px. */
  tile?: number;
  /** Fondo sobre el que se componen ambos antes de comparar. */
  background?: readonly [number, number, number];
  /** Genera la máscara para `diff.png`. */
  mask?: boolean;
}

export interface RegionScore {
  name: string;
  /** Caja recortada al lienzo de la comparación, en px enteros. */
  box: Box;
  pixels: number;
  different: number;
  score: number;
  /** La región no tiene ningún píxel dentro del lienzo. */
  empty: boolean;
}

export interface Hotspot {
  box: Box;
  different: number;
  /** Fracción de la baldosa con píxeles distintos (0–1). */
  ratio: number;
}

export interface DiffResult {
  /** Lienzo de la comparación (máximos de ambos). */
  width: number;
  height: number;
  /** Zona comparada píxel a píxel (intersección). */
  compared: { width: number; height: number };
  sizeMismatch: boolean;
  pixels: number;
  different: number;
  /** De `different`, los que están fuera de la intersección. */
  outside: number;
  score: number;
  tolerance: number;
  regions: RegionScore[];
  /** Regiones con peor puntuación primero (solo las que tienen algún píxel distinto, o vacías). */
  worstRegions: RegionScore[];
  /** Baldosas con más píxeles distintos. */
  hotspots: Hotspot[];
  /** Máscara RGBA del tamaño del lienzo: distintos en rojo, fuera de la intersección en azul, iguales atenuados. */
  mask?: RgbaImage;
}

export const DEFAULT_TOLERANCE = 16;
const DIFF_SAME = 0;
const DIFF_CHANGED = 1;
const DIFF_OUTSIDE = 2;

function scoreOf(different: number, pixels: number): number {
  return pixels === 0 ? 0 : 100 * (1 - different / pixels);
}

function clampByte(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 255) throw new RangeError(`${label} fuera de 0–255: ${value}`);
  return Math.round(value);
}

/** Recorta una caja al lienzo con bordes enteros que la cubren (floor del origen, ceil del final). */
export function clipBox(box: Box, width: number, height: number): Box {
  const values = [box.x, box.y, box.width, box.height];
  if (values.some((v) => typeof v !== "number" || !Number.isFinite(v))) return { x: 0, y: 0, width: 0, height: 0 };
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(width, Math.ceil(box.x + Math.max(0, box.width)));
  const y1 = Math.min(height, Math.ceil(box.y + Math.max(0, box.height)));
  if (x1 <= x0 || y1 <= y0) return { x: Math.min(x0, width), y: Math.min(y0, height), width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Compara la referencia y la captura a la misma escala, sin redimensionar ninguna. */
export function diffImages(reference: RgbaImage, actual: RgbaImage, options: DiffOptions = {}): DiffResult {
  assertRgbaImage(reference, "referencia");
  assertRgbaImage(actual, "render");
  const tolerance = clampByte(options.tolerance ?? DEFAULT_TOLERANCE, "tolerancia");
  const [bgR, bgG, bgB] = (options.background ?? [255, 255, 255]).map((v, i) => clampByte(v, `fondo[${i}]`));
  const tile = Math.max(1, Math.floor(options.tile ?? 64));
  const worst = Math.max(0, Math.floor(options.worst ?? 5));

  const W = Math.max(reference.width, actual.width);
  const H = Math.max(reference.height, actual.height);
  const cw = Math.min(reference.width, actual.width);
  const ch = Math.min(reference.height, actual.height);
  const total = W * H;
  const map = new Uint8Array(total);
  const tilesX = Math.ceil(W / tile);
  const tilesY = Math.ceil(H / tile);
  const tileCounts = new Uint32Array(tilesX * tilesY);

  const a = reference.data;
  const b = actual.data;
  const aw = reference.width;
  const bw = actual.width;
  let changed = 0;

  for (let y = 0; y < ch; y++) {
    let ia = y * aw * 4;
    let ib = y * bw * 4;
    let m = y * W;
    const tileRow = ((y / tile) | 0) * tilesX;
    for (let x = 0; x < cw; x++, ia += 4, ib += 4, m++) {
      let ar = a[ia], ag = a[ia + 1], ab = a[ia + 2];
      let br = b[ib], bg = b[ib + 1], bb = b[ib + 2];
      const aa = a[ia + 3];
      const ba = b[ib + 3];
      // Camino rápido: casi todo es opaco y no hace falta componer.
      if (aa !== 255) {
        const inv = 255 - aa;
        ar = ((ar * aa + bgR * inv + 127) / 255) | 0;
        ag = ((ag * aa + bgG * inv + 127) / 255) | 0;
        ab = ((ab * aa + bgB * inv + 127) / 255) | 0;
      }
      if (ba !== 255) {
        const inv = 255 - ba;
        br = ((br * ba + bgR * inv + 127) / 255) | 0;
        bg = ((bg * ba + bgG * inv + 127) / 255) | 0;
        bb = ((bb * ba + bgB * inv + 127) / 255) | 0;
      }
      const dr = ar > br ? ar - br : br - ar;
      const dg = ag > bg ? ag - bg : bg - ag;
      const db = ab > bb ? ab - bb : bb - ab;
      if (dr > tolerance || dg > tolerance || db > tolerance) {
        map[m] = DIFF_CHANGED;
        changed++;
        tileCounts[tileRow + ((x / tile) | 0)]++;
      }
    }
  }

  // Fuera de la intersección: todo distinto. Se rellena por tramos y las baldosas se suman por área.
  const outside = total - cw * ch;
  if (cw < W) for (let y = 0; y < ch; y++) map.fill(DIFF_OUTSIDE, y * W + cw, (y + 1) * W);
  if (ch < H) map.fill(DIFF_OUTSIDE, ch * W, total);
  if (outside > 0) {
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tile;
      const y1 = Math.min(H, y0 + tile);
      for (let tx = 0; tx < tilesX; tx++) {
        const x0 = tx * tile;
        const x1 = Math.min(W, x0 + tile);
        const area = (x1 - x0) * (y1 - y0);
        const inside = Math.max(0, Math.min(x1, cw) - x0) * Math.max(0, Math.min(y1, ch) - y0);
        tileCounts[ty * tilesX + tx] += area - inside;
      }
    }
  }
  const different = changed + outside;

  const regions = (options.regions ?? []).map((region): RegionScore => {
    const box = clipBox(region.box, W, H);
    const pixels = box.width * box.height;
    let count = 0;
    for (let y = box.y; y < box.y + box.height; y++) {
      const row = y * W;
      for (let i = row + box.x, end = row + box.x + box.width; i < end; i++) if (map[i] !== DIFF_SAME) count++;
    }
    return { name: region.name, box, pixels, different: count, score: scoreOf(count, pixels), empty: pixels === 0 };
  });

  const worstRegions = regions
    .filter((r) => r.empty || r.different > 0)
    .sort((r1, r2) => r1.score - r2.score || r2.different - r1.different || r1.name.localeCompare(r2.name))
    .slice(0, worst);

  const hotspots = topTiles(tileCounts, tilesX, tile, W, H, worst);

  const result: DiffResult = {
    width: W,
    height: H,
    compared: { width: cw, height: ch },
    sizeMismatch: reference.width !== actual.width || reference.height !== actual.height,
    pixels: total,
    different,
    outside,
    score: scoreOf(different, total),
    tolerance,
    regions,
    worstRegions,
    hotspots,
  };
  if (options.mask !== false) result.mask = buildMask(map, reference, W, H);
  return result;
}

/** Las `n` baldosas con más distintos sin ordenar todas: selección parcial con una lista corta. */
function topTiles(counts: Uint32Array, tilesX: number, tile: number, W: number, H: number, n: number): Hotspot[] {
  if (n === 0) return [];
  const best: number[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] === 0) continue;
    if (best.length < n || counts[i] > counts[best[best.length - 1]]) {
      let at = best.length;
      while (at > 0 && counts[best[at - 1]] < counts[i]) at--;
      best.splice(at, 0, i);
      if (best.length > n) best.pop();
    }
  }
  return best.map((i) => {
    const x = (i % tilesX) * tile;
    const y = Math.floor(i / tilesX) * tile;
    const box = { x, y, width: Math.min(tile, W - x), height: Math.min(tile, H - y) };
    return { box, different: counts[i], ratio: counts[i] / (box.width * box.height) };
  });
}

/** Máscara al estilo de pixelmatch: la referencia en gris muy atenuado para orientarse y el error encima. */
function buildMask(map: Uint8Array, reference: RgbaImage, W: number, H: number): RgbaImage {
  const out = new Uint8Array(W * H * 4);
  const a = reference.data;
  const aw = reference.width;
  const ah = reference.height;
  for (let y = 0, m = 0; y < H; y++) {
    for (let x = 0; x < W; x++, m++) {
      const o = m * 4;
      const kind = map[m];
      if (kind === DIFF_CHANGED) {
        out[o] = 255; out[o + 1] = 0; out[o + 2] = 0;
      } else if (kind === DIFF_OUTSIDE) {
        out[o] = 0; out[o + 1] = 96; out[o + 2] = 255;
      } else {
        let gray = 255;
        if (x < aw && y < ah) {
          const i = (y * aw + x) * 4;
          const luma = (a[i] * 77 + a[i + 1] * 150 + a[i + 2] * 29) >> 8;
          const alpha = a[i + 3];
          const composed = (luma * alpha + 255 * (255 - alpha)) / 255;
          gray = (255 - ((255 - composed) * 0.15)) | 0;
        }
        out[o] = gray; out[o + 1] = gray; out[o + 2] = gray;
      }
      out[o + 3] = 255;
    }
  }
  return { width: W, height: H, data: out };
}

/** La aplicación y Jav miden las regiones respecto al elemento capturado, en píxeles CSS. */
export interface DesignRegion extends Region {
  text?: string;
}

interface MeasuredFrame {
  image: RgbaImage;
  regions: readonly DesignRegion[];
}

interface Thresholds {
  tolerance: number;
  minScore: number;
  minRegionScore: number;
  geometryTolerance: number;
}

/** Presupuesto conservador. Un manifiesto de la aplicación no puede relajar estos umbrales. */
export const DESIGN_THRESHOLDS: Readonly<Thresholds> = Object.freeze({
  tolerance: DEFAULT_TOLERANCE,
  minScore: 100,
  minRegionScore: 100,
  geometryTolerance: 0,
});

export function scaledBox(box: Box, scale: number): Box {
  return { x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale };
}

/** Entradas ya verificadas. El mapa se ancla a la referencia para no desplazar la zona con el defecto. */
export function compareFramePixels(reference: MeasuredFrame, actual: MeasuredFrame, scale: number, limits = DESIGN_THRESHOLDS) {
  const measurements = new Map(actual.regions.map((region) => [region.name, region]));
  const diff = diffImages(reference.image, actual.image, {
    tolerance: limits.tolerance,
    regions: reference.regions.map(({ name, box }) => ({ name, box: scaledBox(box, scale) })),
  });
  const regions = diff.regions.map((score, index) => {
    const expected = reference.regions[index];
    const measured = measurements.get(expected.name);
    if (!measured) throw new RangeError("Falta una región de la aplicación.");
    const geometryMismatch = (["x", "y", "width", "height"] as const).some(
      (key) => Math.abs(measured.box[key] - expected.box[key]) > limits.geometryTolerance,
    );
    const textMismatch = expected.text !== undefined && expected.text !== measured.text;
    return {
      ...score, referenceBox: expected.box, actualBox: measured.box, geometryMismatch, textMismatch,
      failed: score.empty || score.score < limits.minRegionScore || geometryMismatch || textMismatch,
    };
  });
  return {
    failed: diff.sizeMismatch || diff.score < limits.minScore || regions.some((region) => region.failed),
    pixels: diff.pixels, different: diff.different, outside: diff.outside, score: diff.score,
    regions, hotspots: diff.hotspots, mask: diff.mask!,
  };
}
