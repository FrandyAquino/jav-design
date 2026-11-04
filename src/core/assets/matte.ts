// Spec 034 · D9: preparar la entrada de U²-Netp y aplicar su máscara como alfa. Puro (sin ORT ni DOM): lo usa el
// worker del editor alrededor de la inferencia, y se prueba en Node con tamaños dispares.

export const MATTE_SIZE = 320 as const;

/** Modelo fijado por hash (release v0.0.0 de rembg, MIT; pesos de U-2-Net, Apache-2.0). No va en el repo. */
export const U2NETP = {
  file: "u2netp.onnx",
  bytes: 4_574_861,
  sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
  url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
} as const;

const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

function checkImage(rgba: Uint8ClampedArray, w: number, h: number): void {
  if (!(rgba instanceof Uint8ClampedArray) || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || rgba.length !== w * h * 4) {
    throw new RangeError("imagen RGBA inválida");
  }
}

/** Muestra bilineal de un canal en una rejilla `sw×sh` (paso `stride`, desplazamiento `off`) en (x, y) continuos. */
function bilinear(src: ArrayLike<number>, sw: number, sh: number, x: number, y: number, stride: number, off: number): number {
  const fx = Math.min(sw - 1, Math.max(0, x)), fy = Math.min(sh - 1, Math.max(0, y));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const at = (xx: number, yy: number) => src[(yy * sw + xx) * stride + off];
  const top = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
  const bottom = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * RGBA `w×h` → tensor 1×3×320×320 (NCHW) para U²-Netp: reescalado bilineal (centros de píxel), [0, 1] y
 * media/desviación de ImageNet. El alfa se ignora (la máscara la decide el modelo).
 */
export function matteInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  checkImage(rgba, w, h);
  const S = MATTE_SIZE;
  const out = new Float32Array(3 * S * S);
  const sx = w / S, sy = h / S;
  for (let y = 0; y < S; y++) {
    const srcY = (y + 0.5) * sy - 0.5;
    for (let x = 0; x < S; x++) {
      const srcX = (x + 0.5) * sx - 0.5;
      const o = y * S + x;
      for (let c = 0; c < 3; c++) {
        const v = bilinear(rgba, w, h, srcX, srcY, 4, c) / 255;
        out[c * S * S + o] = (v - MEAN[c]) / STD[c];
      }
    }
  }
  return out;
}

/**
 * Máscara `mw×mh` (salida del modelo, cualquier rango) → copia de `rgba` con alfa = alfa original × máscara
 * normalizada min-max y reescalada bilineal a `w×h`. Una máscara plana (sin contraste) deja la imagen opaca.
 */
export function applyMatte(rgba: Uint8ClampedArray, w: number, h: number, mask: Float32Array, mw: number, mh: number): Uint8ClampedArray {
  checkImage(rgba, w, h);
  if (!(mask instanceof Float32Array) || !Number.isInteger(mw) || !Number.isInteger(mh) || mw < 1 || mh < 1 || mask.length < mw * mh) {
    throw new RangeError("máscara inválida");
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < mw * mh; i++) {
    const v = mask[i];
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const range = hi - lo;
  const norm = new Float32Array(mw * mh);
  for (let i = 0; i < norm.length; i++) {
    const v = mask[i];
    norm[i] = range > 1e-6 && Number.isFinite(v) ? (v - lo) / range : 1;
  }
  const out = new Uint8ClampedArray(rgba);
  const sx = mw / w, sy = mh / h;
  for (let y = 0; y < h; y++) {
    const my = (y + 0.5) * sy - 0.5;
    for (let x = 0; x < w; x++) {
      const m = bilinear(norm, mw, mh, (x + 0.5) * sx - 0.5, my, 1, 0);
      const k = (y * w + x) * 4 + 3;
      out[k] = Math.round(rgba[k] * m);
    }
  }
  return out;
}
