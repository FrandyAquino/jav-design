import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  CAPS,
  compactPath,
  formatNumber,
  generate,
  ICON_PATH_PATTERN as GEN_PATTERN,
  lucideNodeToPaths,
  OUT_DIR,
  parseMaterialSvg,
  parsePhosphorSvg,
  renderIndex,
  renderNames,
  renderShard,
  splitShards,
  type IconEntry,
  type SourceInfo,
} from "../../scripts/gen-icon-sets.ts";
import { ICON_PATH_PATTERN } from "../../src/core/render/iconSets.ts";

const SVG = 'xmlns="http://www.w3.org/2000/svg"';

test("el patrón del generador es el de iconSets.ts", () => {
  assert.equal(GEN_PATTERN.source, ICON_PATH_PATTERN.source);
});

test("Material: un único <path d> → d compactado", () => {
  assert.deepEqual(parseMaterialSvg(`<svg ${SVG} width="48" height="48" viewBox="0 -960 960 960"><path d="M686-450H160v-60h526Z"/></svg>`), ["M686-450H160v-60h526Z"]);
  assert.throws(() => parseMaterialSvg(`<svg ${SVG} viewBox="0 0 24 24"><path d="M0 0Z"/></svg>`), /viewBox/);
  assert.throws(() => parseMaterialSvg(`<svg ${SVG} viewBox="0 -960 960 960"><path d="M0 0Z"/><path d="M1 1Z"/></svg>`), /único/);
});

test("Phosphor: los <path d> sin la caja transparente", () => {
  const src = `<svg ${SVG} viewBox="0 0 256 256" fill="currentColor"><rect width="256" height="256" fill="none"/><path d="M10,20.50L30,40Z"/><path d="M1 2h3"/></svg>`;
  assert.deepEqual(parsePhosphorSvg(src), ["M10 20.5L30 40Z", "M1 2h3"]);
});

test("rechaza otros elementos, style, href, on* y d fuera del patrón", () => {
  const wrap = (inner: string) => `<svg ${SVG} viewBox="0 0 256 256" fill="currentColor">${inner}</svg>`;
  assert.throws(() => parsePhosphorSvg(wrap('<circle cx="1" cy="1" r="1"/>')), /circle/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0Z" style="fill:red"/>')), /style/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0Z" href="x"/>')), /href/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0Z" onload="x()"/>')), /onload/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0Z" fill="#000"/>')), /fill/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0 url(x)"/>')), /inesperado|patrón/);
  assert.throws(() => parsePhosphorSvg(`<svg ${SVG} viewBox="0 0 256 256" style="x"><path d="M0 0Z"/></svg>`), /style/);
  assert.throws(() => parsePhosphorSvg(wrap('<g><path d="M0 0Z"/></g>')), /<g>/);
  assert.throws(() => parsePhosphorSvg(wrap('<path d="M0 0Z"/>texto')), /no admitido/);
});

test("lucideNodeToPaths: path, círculo, elipse, rect con rx, línea, polilínea y polígono", () => {
  const paths = lucideNodeToPaths([
    ["path", { d: "M5 12h14", key: "a" }],
    ["circle", { cx: "12", cy: "12", r: "10", key: "b" }],
    ["ellipse", { cx: "12", cy: "5", rx: "9", ry: "3", key: "c" }],
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2", key: "d" }],
    ["rect", { x: "1", y: "1", width: "4", height: "4", key: "e" }],
    ["line", { x1: "4", y1: "4", x2: "20", y2: "20", key: "f" }],
    ["polyline", { points: "22 12 18 12 15 21", key: "g" }],
    ["polygon", { points: "12 2 15 8 9 8", key: "h" }],
  ]);
  assert.deepEqual(paths, [
    "M5 12h14",
    "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0z",
    "M3 5a9 3 0 1 0 18 0a9 3 0 1 0-18 0z",
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-14a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2z",
    "M1 1h4v4h-4z",
    "M4 4L20 20",
    "M22 12L18 12 15 21",
    "M12 2L15 8 9 8z",
  ]);
  for (const d of paths) assert.match(d, ICON_PATH_PATTERN);
});

test("lucideNodeToPaths: solo admite fill currentColor en puntos que el trazo cubre", () => {
  assert.deepEqual(lucideNodeToPaths([["circle", { cx: "12", cy: "12", r: ".5", fill: "currentColor", key: "a" }]]).length, 1);
  assert.throws(() => lucideNodeToPaths([["circle", { cx: "12", cy: "12", r: "4", fill: "currentColor", key: "a" }]]), /fill/);
  assert.throws(() => lucideNodeToPaths([["path", { d: "M0 0", stroke: "red", key: "a" }]]), /stroke/);
  assert.throws(() => lucideNodeToPaths([["text", { key: "a" }]]), /<text>/);
});

test("compactPath: redondeo, ceros sobrantes y arcos intactos", () => {
  assert.equal(formatNumber(0.5), ".5");
  assert.equal(formatNumber(-0.25), "-.25");
  assert.equal(formatNumber(-0.001), "0");
  assert.equal(formatNumber(2.536), "2.54");
  assert.equal(formatNumber(10), "10");
  assert.equal(compactPath("M 0.50 1.00 L 2.000, -3.10"), "M.5 1L2-3.1");
  assert.equal(compactPath("M1.5 .5 L.25 .75"), "M1.5.5L.25.75");
  assert.equal(compactPath("m15 16 2.536-7.328a1.02 1.02 1 0 1 1.928 0"), "m15 16 2.54-7.33a1.02 1.02 1 0 1 1.93 0");
  // Banderas compactas («011») se leen de una en una y salen separadas.
  assert.equal(compactPath("a1 1 0 011 1"), "a1 1 0 0 1 1 1");
  assert.equal(compactPath("A16,16,0,0,0,-22.62,0"), "A16 16 0 0 0-22.62 0");
  assert.throws(() => compactPath("a1 1 0 2 1 1 1"), /bandera/);
});

test("splitShards respeta el tope y el orden", () => {
  const entries: IconEntry[] = Array.from({ length: 50 }, (_, i) => [`icon-${String(i).padStart(2, "0")}`, ["M0 0h" + "1".repeat(40)]]);
  const shards = splitShards(entries, 400);
  assert.ok(shards.length > 1);
  assert.deepEqual(shards.flat(), entries);
  for (const s of shards) {
    const literal = JSON.stringify(s.map(([n, p]) => [n, ...p].join("\t")).join("\n"));
    assert.ok(literal.length - 2 <= 400, `fragmento de ${literal.length} B`);
  }
  assert.throws(() => splitShards([["x", ["M" + "1".repeat(500)]]], 100), /no cabe/);
});

const INFO: SourceInfo = { set: "material", package: "pkg", version: "1.0.0", author: "Autor", license: "MIT", licenseFile: "", licenseOut: "LICENSE-x.txt" };

test("renderShard, renderNames y renderIndex: un literal por archivo, cabecera con paquete, versión, autor y licencia", () => {
  const shard = renderShard(INFO, [["a", ["M0 0", "M1 1"]], ["b", ["M2 2"]]]);
  assert.match(shard, /^\/\/ Generado por scripts\/gen-icon-sets\.ts desde pkg 1\.0\.0 \(Autor, MIT\)/);
  assert.match(shard, /export const DATA = "a\\tM0 0\\tM1 1\\nb\\tM2 2";\n$/);
  assert.match(renderNames(INFO, ["a", "b"]), /export const NAMES = "a\\nb";/);
  const index = renderIndex([{ info: INFO, shards: [[["a", ["M0 0"]]], [["m", ["M0 0"]]]], names: true }]);
  assert.match(index, /first: \["a", "m"\]/);
  assert.match(index, /\(\) => import\("\.\/material\.01\.gen\.ts"\)/);
  assert.match(index, /material: \(\) => import\("\.\/material\.names\.gen\.ts"\)/);
});

test("el generador es reproducible: lo escrito coincide con node_modules (regenera con scripts/gen-icon-sets.ts)", async () => {
  const { files } = await generate();
  const onDisk = readdirSync(OUT_DIR).filter((f) => f.endsWith(".gen.ts") || f.startsWith("LICENSE-")).sort();
  assert.deepEqual(onDisk, files.map((f) => f.file).sort());
  for (const { file, content } of files) assert.equal(readFileSync(join(OUT_DIR, file), "utf8"), content, file);
  for (const { file, content } of files) if (/\.\d\d\.gen\.ts$/.test(file)) assert.ok(Buffer.byteLength(content) <= CAPS.shard, file);
});

test("licencias copiadas de los paquetes instalados", () => {
  const cases: [string, RegExp][] = [
    ["LICENSE-lucide.txt", /ISC License/],
    ["LICENSE-material-symbols.txt", /Apache License\s+Version 2\.0/],
    ["LICENSE-phosphor.txt", /MIT License/],
  ];
  for (const [file, re] of cases) assert.match(readFileSync(join(OUT_DIR, file), "utf8"), re, file);
});
