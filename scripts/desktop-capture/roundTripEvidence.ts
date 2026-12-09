import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { diffImages, type Box, type DiffResult, type Region } from "../web-capture/pixelDiff.ts";
import { decodePng, encodePng } from "../web-capture/png.ts";

export const ROUND_TRIP_STAGES = ["source", "capture", "canvas-before", "download", "canvas-edited", "undo", "offline"] as const;
export type RoundTripStage = typeof ROUND_TRIP_STAGES[number];
export const PIXEL_PAIRS = {
  sourceToCanvas: { a: "source.png", b: "canvas-before.png", min: 95 },
  editedToSite: { a: "canvas-edited.png", b: "offline.png", min: 97.7 },
} as const;
export type PixelPair = keyof typeof PIXEL_PAIRS;
export type RegionWitnesses = Record<string, Box>;

export async function fileEvidence(out: string, name: string) {
  const data = await readFile(join(out, name));
  return { file: name, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

export function pixelFailures(diff: Pick<DiffResult, "sizeMismatch" | "score" | "regions">, minimum: number, regions: Record<string, number>): string[] {
  const failures: string[] = [];
  if (diff.sizeMismatch) failures.push("Tamaños de PNG distintos");
  if (!(diff.score >= minimum)) failures.push(`Puntuación total ${diff.score} < ${minimum}`);
  for (const [name, floor] of Object.entries(regions)) {
    const matches = diff.regions.filter(region => region.name === name);
    const [region] = matches;
    if (matches.length !== 1 || !region || region.empty || !region.pixels) failures.push(`Región ausente, vacía o duplicada: ${name}`);
    else if (!(region.score >= floor)) failures.push(`Región ${name}: ${region.score} < ${floor}`);
  }
  return failures;
}

export async function compareRoundTrip(out: string, pair: PixelPair, regions: Region[], floors: Record<string, number>) {
  const { a, b, min } = PIXEL_PAIRS[pair];
  const reference = decodePng(await readFile(join(out, a)));
  const actual = decodePng(await readFile(join(out, b)));
  const { mask, ...diff } = diffImages(reference, actual, { regions });
  const diffFile = `${pair}-diff.png`;
  if (mask) await writeFile(join(out, diffFile), encodePng(mask));
  return {
    ...diff, minScore: min, minRegions: floors, reference: { file: a, width: reference.width, height: reference.height },
    actual: { file: b, width: actual.width, height: actual.height }, diffFile, failures: pixelFailures(diff, min, floors),
  };
}

// Medidas del catálogo M5 a 1× en macOS arm64, cinco muestras por alcance.
// Para las regiones nuevas se reserva hasta 0,5 pp frente al mínimo observado.
// Los límites previos del total y de la tarjeta en página permanecen en 95 / 97,7.
export function catalogRegions(fullPage: boolean, pair: PixelPair, width: number, height: number) {
  const before = pair === "sourceToCanvas";
  const x = fullPage ? 12 : 0;
  const y = fullPage ? 160 : 0;
  const regions: Region[] = [
    { name: "tarjeta", box: { x, y, width: width - x - (fullPage && before ? 12 : 0), height: fullPage ? 161 : 160 } },
    { name: "título", box: { x: x + 6, y: y + 34, width: 160, height: 28 } },
    { name: "icono", box: { x: x + 17, y: y + 66, width: 26, height: 26 } },
    { name: "imagen", box: { x: x + 8, y: y + 119, width: 36, height: 23 } },
  ];
  const floors: Record<string, number> = {
    tarjeta: PIXEL_PAIRS[pair].min,
    título: before ? 80.9 : 86.8,
    icono: before ? 95.7 : 99.5,
    imagen: before ? 88.7 : 99.5,
  };
  if (fullPage) {
    regions.push({ name: "cabecera", box: { x: 0, y: 0, width, height: 48 } });
    regions.push({ name: "pie", box: { x: 0, y: height - 42, width, height: 42 } });
    floors.cabecera = before ? 95.7 : 97.3;
    floors.pie = before ? 96.3 : 95.5;
  }
  return { regions, floors };
}

/** Demuestra que cada muestra del catálogo cubre la capa que dice medir. También valida la tarjeta recortada al editar. */
export function regionWitnessFailures(regions: readonly Region[], witnesses: RegionWitnesses, width: number, height: number): string[] {
  return regions.flatMap(({ name, box }) => {
    const witness = witnesses[name];
    if (!witness || !Object.values(witness).every(Number.isFinite) || witness.width <= 0 || witness.height <= 0)
      return [`Sin caja medida para la región ${name}`];
    const left = Math.max(0, witness.x), top = Math.max(0, witness.y);
    const right = Math.min(width, witness.x + witness.width), bottom = Math.min(height, witness.y + witness.height);
    const area = (right - left) * (bottom - top);
    const overlap = Math.max(0, Math.min(right, box.x + box.width) - Math.max(left, box.x)) *
      Math.max(0, Math.min(bottom, box.y + box.height) - Math.max(top, box.y));
    return right > left && bottom > top && overlap >= area * 0.7 ? [] : [`La región ${name} no cubre su caja medida`];
  });
}

export async function compareCatalogPair(out: string, pair: PixelPair, fullPage: boolean, fidelity: boolean, witnesses: RegionWitnesses) {
  const reference = decodePng(await readFile(join(out, PIXEL_PAIRS[pair].a)));
  const { regions, floors } = fidelity ? catalogRegions(fullPage, pair, reference.width, reference.height) : { regions: [], floors: {} };
  const result = await compareRoundTrip(out, pair, regions, floors);
  result.failures.push(...regionWitnessFailures(regions, witnesses, reference.width, reference.height));
  return { ...result, witnesses };
}
