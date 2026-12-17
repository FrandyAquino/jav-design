import { mkdir, open, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  clipBox, compareFramePixels, DESIGN_THRESHOLDS, scaledBox, type DesignRegion, type RgbaImage,
} from "../../core/handoff/pixelDiff.ts";
import { isSafeThemeId } from "../../core/model/safe.ts";
import { MAX_AXES } from "../../core/model/themes.ts";
import type { ThemeModes } from "../../core/model/types.ts";
import { CliError } from "./errors.ts";
import { sha256 } from "./files.ts";
import { decodePng, encodePng, PngError } from "./png.ts";

export { DESIGN_THRESHOLDS };
export const DESIGN_PNG_LIMITS = Object.freeze({ maxDimension: 4000, maxPixels: 16_000_000, maxBytes: 16 * 1024 * 1024 });

const identifier = z.string().min(1).max(512);
const build = z.string().regex(/^[a-zA-Z0-9_.:@-]{1,128}$/);
const dimension = z.number().positive();
// Revisar las claves originales antes de que el lector de registros descarte claves reservadas.
const theme = z.custom<ThemeModes>((value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const axes = Object.keys(value);
  return axes.length <= MAX_AXES && axes.every((key) => isSafeThemeId(key) && isSafeThemeId(Reflect.get(value, key)));
});
const region = z.strictObject({
  name: identifier,
  box: z.strictObject({ x: z.number(), y: z.number(), width: dimension, height: dimension }),
  text: z.string().max(16_384).optional(),
});
const frame = {
  contextId: identifier,
  revision: identifier,
  frameId: identifier,
  viewportWidth: dimension,
  scale: dimension,
  theme,
  width: dimension,
  height: dimension,
  // Evitar validar millones de entradas inválidas antes de comprobar el tamaño de la lista.
  regions: z.custom<unknown[]>((value) => Array.isArray(value) && value.length <= 256)
    .pipe(z.array(region)).refine((items) => new Set(items.map(({ name }) => name)).size === items.length),
};
const referenceSchema = z.object({ ...frame, warnings: z.array(z.string()) });
const manifestSchema = z.strictObject({
  ...frame,
  crop: z.string().min(1).max(64),
  resourcesReady: z.boolean(),
  buildId: build,
  buildIdAfter: build,
  overflow: z.boolean(),
  clipped: z.boolean(),
});

export type DesignReference = Omit<z.infer<typeof referenceSchema>, "regions" | "warnings"> & {
  regions: readonly DesignRegion[];
  warnings: readonly string[];
};
export type DesignManifest = z.infer<typeof manifestSchema>;

type Size = Pick<RgbaImage, "width" | "height">;
type Metrics = Omit<ReturnType<typeof compareFramePixels>, "failed" | "mask">;
export interface DesignComparison extends Partial<Metrics> {
  status: "match" | "different" | "stale" | "unverified" | "incomparable";
  reason: string;
  contextId: string;
  revision: string;
  frameId: string;
  viewportWidth: number;
  scale: number;
  theme: ThemeModes;
  referenceSize: Size;
  thresholds: typeof DESIGN_THRESHOLDS;
  buildId?: string;
  actualSize?: Size;
  overflow?: boolean;
  clipped?: boolean;
  referenceSha256?: string;
  actualSha256?: string;
}

interface CompareOptions {
  signal?: AbortSignal;
  /** El cliente vuelve a consultar la identidad vigente sin enviar la imagen del proyecto. */
  revalidate?: () => Promise<boolean>;
}

function readPng(bytes: Uint8Array): RgbaImage {
  try {
    return decodePng(bytes, DESIGN_PNG_LIMITS);
  } catch (error) {
    if (error instanceof PngError) throw new CliError("input", `PNG no válido. ${error.message}`);
    throw error;
  }
}

function fits(image: Size, frame: Size & { scale: number }) {
  return image.width === Math.round(frame.width * frame.scale) && image.height === Math.round(frame.height * frame.scale);
}

function sameTheme(expected: ThemeModes, measured: ThemeModes) {
  return Object.keys(expected).length === Object.keys(measured).length
    && Object.entries(expected).every(([axis, value]) => measured[axis] === value);
}

function hasMeasurements(expected: DesignReference, measured: DesignManifest) {
  const actual = new Map(measured.regions.map((item) => [item.name, item]));
  const width = Math.round(expected.width * expected.scale);
  const height = Math.round(expected.height * expected.scale);
  let pixels = 0;
  for (const region of expected.regions) {
    const entry = actual.get(region.name);
    if (!entry || (region.text !== undefined && entry.text === undefined)) return false;
    const box = clipBox(scaledBox(region.box, expected.scale), width, height);
    if (!box.width || !box.height) return false;
    // Las regiones pueden estar anidadas. Acotar también el coste total de recorrerlas.
    pixels += box.width * box.height;
    if (pixels > 8 * DESIGN_PNG_LIMITS.maxPixels) return false;
  }
  return true;
}

/** El nombre final se reserva con mkdir exclusivo. El informe es el último archivo visible. */
async function publish(outDir: string, report: DesignComparison, mask: Uint8Array, signal?: AbortSignal) {
  const target = resolve(outDir);
  const parent = dirname(target);
  const dir = await realpath(parent).catch(() => null);
  // En macOS las rutas del sistema /tmp y /var apuntan a /private.
  const systemAlias = process.platform === "darwin" && /^\/(tmp|var)(\/|$)/.test(parent) && dir === "/private" + parent;
  if (!dir || (dir !== parent && !systemAlias) || !basename(target)) {
    throw new CliError("output", "Elige una carpeta nueva dentro de una carpeta existente sin enlaces simbólicos.");
  }
  const output = join(dir, basename(target));
  signal?.throwIfAborted();
  await mkdir(output, { mode: 0o700 }).catch(() => {
    throw new CliError("output", "La carpeta de comparación ya existe o no se puede crear.");
  });
  const created: string[] = [];
  async function write(name: string, bytes: Uint8Array | string) {
    signal?.throwIfAborted();
    const path = join(output, name);
    const file = await open(path, "wx", 0o600);
    created.push(path);
    try {
      await file.writeFile(bytes, { signal });
    } finally {
      await file.close();
    }
  }
  try {
    await write("diff.png", mask);
    await write("report.json", JSON.stringify(report, null, 2) + "\n");
    signal?.throwIfAborted();
  } catch {
    for (const path of created) await unlink(path).catch(() => {});
    await rmdir(output).catch(() => {});
    signal?.throwIfAborted();
    throw new CliError("output", "No se pudo guardar la comparación.");
  }
}

/** Compara una sola anchura. Solo publica una máscara y cifras, nunca el PNG original ni el texto medido. */
export async function compareDesign(
  referencePng: Uint8Array,
  actualPng: Uint8Array,
  reference: DesignReference,
  actual: unknown,
  outDir: string,
  { signal, revalidate }: CompareOptions = {},
): Promise<DesignComparison> {
  signal?.throwIfAborted();
  const { contextId, revision, frameId, viewportWidth, scale, theme, width, height } = reference;
  const identity = {
    contextId, revision, frameId, viewportWidth, scale, theme, referenceSize: { width, height }, thresholds: DESIGN_THRESHOLDS,
  };
  const parsed = manifestSchema.safeParse(actual);
  if (!parsed.success || !referenceSchema.safeParse(reference).success) {
    return { ...identity, status: "unverified", reason: "Faltan datos de captura o el manifiesto no es válido." };
  }
  const measured = parsed.data;
  const { overflow, clipped } = measured;
  const details = {
    ...identity, buildId: measured.buildId, actualSize: { width: measured.width, height: measured.height },
    clipped, overflow,
  };
  if (measured.contextId !== contextId || measured.revision !== revision || measured.frameId !== frameId ||
      measured.buildId !== measured.buildIdAfter) {
    return { ...details, status: "stale", reason: "Cambió el diseño o la compilación. Repite la captura." };
  }
  if (measured.viewportWidth !== viewportWidth || measured.scale !== scale || measured.crop !== "element" || !sameTheme(theme, measured.theme)) {
    return { ...details, status: "incomparable", reason: "Las capturas requieren el mismo ancho de vista, escala, tema y recorte del elemento." };
  }
  if (reference.warnings.length || !measured.resourcesReady || !referencePng.length) {
    return { ...details, status: "unverified", reason: "La referencia o los recursos están incompletos." };
  }
  if (!hasMeasurements(reference, measured)) {
    return { ...details, status: "unverified", reason: "Faltan medidas de una región o sus límites impiden comprobarla." };
  }
  const ref = readPng(referencePng);
  const rendered = readPng(actualPng);
  if (!fits(ref, reference) || !fits(rendered, measured)) {
    return { ...details, status: "unverified", reason: "Las dimensiones del PNG no corresponden a las medidas y la escala declaradas." };
  }
  const { mask, failed, ...metrics } = compareFramePixels(
    { image: ref, regions: reference.regions }, { image: rendered, regions: measured.regions }, scale,
  );
  const different = failed || overflow || clipped || measured.width !== width || measured.height !== height;
  const report: DesignComparison = {
    ...details, ...metrics,
    status: different ? "different" : "match",
    reason: different ? "Se detectaron diferencias en la pantalla." : "Coincide dentro de la tolerancia.",
    referenceSha256: sha256(referencePng), actualSha256: sha256(actualPng),
  };
  const diffPng = encodePng(mask);
  const current = !revalidate || await revalidate();
  signal?.throwIfAborted();
  if (!current) return { ...details, status: "stale", reason: "La comparación caducó. Vuelve a consultar el diseño." };
  await publish(outDir, report, diffPng, signal);
  return report;
}
