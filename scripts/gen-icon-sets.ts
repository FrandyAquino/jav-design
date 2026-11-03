// Genera src/core/render/iconsets/ (spec 033 · D4): trazados compactos de Lucide, Material Symbols Outlined 400
// y Phosphor Regular, en fragmentos alfabéticos ≤ 48 KB, catálogos de nombres y las licencias.
// Solo en desarrollo: lee node_modules, sin red, y escribe solo en src/core/render/iconsets/.
// Uso: npx tsx scripts/gen-icon-sets.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LUCIDE_ICONS } from "../src/core/render/lucideIcons.gen.ts";
import type { IconSetId } from "../src/core/model/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT_DIR = resolve(ROOT, "src/core/render/iconsets");
const NM = resolve(ROOT, "node_modules");

/** Copia de ICON_PATH_PATTERN de iconSets.ts (una prueba las compara): el generador no puede importar iconSets.ts, que importa lo que él genera. */
export const ICON_PATH_PATTERN = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\- ]{1,20000}$/;

/** Topes de D5 en bytes. */
export const CAPS = {
  shard: 48 * 1024,
  names: 96 * 1024,
  total: { lucide: 700 * 1024, material: 2200 * 1024, phosphor: 1200 * 1024 } as Record<IconSetId, number>,
};

/** Iconos de Phosphor que se quitan del catálogo si @phosphor-icons/react no los exporta (vacía: todo encaja). */
export const PHOSPHOR_SKIP: readonly string[] = [];

/** Reserva por familia (D2): el generador falla si falta. */
export const FALLBACKS: Record<IconSetId, string> = { lucide: "circle-question-mark", material: "help", phosphor: "question" };

export interface SourceInfo {
  set: IconSetId;
  package: string;
  version: string;
  author: string;
  license: string;
  licenseFile: string;
  licenseOut: string;
}

export type IconEntry = readonly [name: string, paths: readonly string[]];

// ---------- Compactación de trazados ----------

const ARC_PARAMS = 7;
const PARAMS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: ARC_PARAMS, z: 0 };

/** Número a ≤ 2 decimales sin ceros sobrantes: `0.50` → `.5`, `-0.25` → `-.25`, `-0` → `0`. */
export function formatNumber(value: number): string {
  let s = (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  if (s === "-0" || s === "") s = "0";
  return s.replace(/^(-?)0\./, "$1.");
}

type PathToken = { kind: "cmd"; value: string } | { kind: "num"; value: string } | { kind: "flag"; value: string };

/** Tokeniza un `d`; las banderas de arco se leen como un solo carácter (admite `a1 1 0 011 1`). */
function tokenizePath(d: string): PathToken[] {
  const tokens: PathToken[] = [];
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
  let i = 0;
  let cmd = "";
  let param = 0;
  while (i < d.length) {
    const ch = d[i];
    if (ch === " " || ch === "," || ch === "\n" || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (/[MmZzLlHhVvCcSsQqTtAa]/.test(ch)) {
      tokens.push({ kind: "cmd", value: ch });
      cmd = ch.toLowerCase();
      param = 0;
      i++;
      continue;
    }
    if (!cmd) throw new Error(`trazado sin comando inicial: ${d.slice(0, 40)}`);
    const count = PARAMS[cmd];
    if (count === 0) throw new Error(`número tras Z en el trazado: ${d.slice(0, 40)}`);
    const pos = param % count;
    if (cmd === "a" && (pos === 3 || pos === 4)) {
      if (ch !== "0" && ch !== "1") throw new Error(`bandera de arco inválida «${ch}»`);
      tokens.push({ kind: "flag", value: ch });
      i++;
      param++;
      continue;
    }
    const m = number.exec(d.slice(i));
    if (!m) throw new Error(`carácter inesperado «${ch}» en el trazado`);
    tokens.push({ kind: "num", value: m[0] });
    i += m[0].length;
    param++;
  }
  return tokens;
}

/** Compacta un `d`: números a ≤ 2 decimales y separadores mínimos; las banderas de arco no se tocan. */
export function compactPath(d: string): string {
  let out = "";
  let prev: PathToken | null = null;
  for (const t of tokenizePath(d)) {
    if (t.kind === "cmd") {
      out += t.value;
    } else {
      const text = t.kind === "flag" ? t.value : formatNumber(Number(t.value));
      // Separador solo si sin él cambiaría la lectura. Antes de una bandera siempre; tras ella, salvo un negativo.
      const glued = text.startsWith("-") || (text.startsWith(".") && out.slice(lastNumberStart(out)).includes("."));
      const needsSep = prev !== null && prev.kind !== "cmd" && (t.kind === "flag" || !glued);
      out += needsSep ? ` ${text}` : text;
    }
    prev = t;
  }
  if (!ICON_PATH_PATTERN.test(out)) throw new Error(`trazado fuera de ICON_PATH_PATTERN tras compactar: ${out.slice(0, 60)}`);
  return out;
}

/** Inicio del último número escrito en `out` (para saber si ya lleva punto decimal). */
function lastNumberStart(out: string): number {
  let i = out.length;
  while (i > 0 && /[0-9.]/.test(out[i - 1])) i--;
  return i;
}

// ---------- Lectura de SVG (Material y Phosphor) ----------

interface SvgElement {
  name: string;
  attrs: Record<string, string>;
}

/** Lee un SVG plano (sin anidar más que la raíz) en elementos con atributos; nada se ignora en silencio. */
function readFlatSvg(source: string): { root: SvgElement; children: SvgElement[] } {
  const text = source.trim();
  const tag = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[^\s=/>]+="[^"]*")*)\s*(\/?)>/y;
  const elements: { el: SvgElement; close: boolean; self: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    tag.lastIndex = i;
    const m = tag.exec(text);
    if (!m) throw new Error(`SVG con contenido no admitido cerca de «${text.slice(i, i + 30)}»`);
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([^\s=/>]+)="([^"]*)"/g)) {
      if (Object.hasOwn(attrs, a[1])) throw new Error(`atributo repetido «${a[1]}»`);
      attrs[a[1]] = a[2];
    }
    elements.push({ el: { name: m[2], attrs }, close: m[1] === "/", self: m[4] === "/" });
    i = tag.lastIndex;
  }
  const first = elements[0];
  const last = elements[elements.length - 1];
  if (!first || first.el.name !== "svg" || first.close || first.self) throw new Error("el SVG no empieza por <svg>");
  if (!last || last.el.name !== "svg" || !last.close) throw new Error("el SVG no termina en </svg>");
  const children = elements.slice(1, -1).map((e) => {
    if (e.close || !e.self) throw new Error(`elemento <${e.el.name}> no admitido (solo elementos vacíos dentro de <svg>)`);
    return e.el;
  });
  return { root: first.el, children };
}

function checkAttrs(el: SvgElement, allowed: Record<string, (v: string) => boolean>) {
  for (const [key, value] of Object.entries(el.attrs)) {
    const ok = allowed[key];
    if (!ok || !ok(value)) throw new Error(`atributo no admitido en <${el.name}>: ${key}="${value}"`);
  }
}

const any = () => true;

function pathD(el: SvgElement): string {
  if (el.name !== "path") throw new Error(`elemento <${el.name}> no admitido`);
  checkAttrs(el, { d: any });
  const d = el.attrs.d;
  if (!d) throw new Error("<path> sin d");
  return compactPath(d);
}

/** `<svg viewBox="0 -960 960 960"><path d/></svg>` de Material Outlined → un `d`. */
export function parseMaterialSvg(source: string): string[] {
  const { root, children } = readFlatSvg(source);
  checkAttrs(root, { xmlns: (v) => v === "http://www.w3.org/2000/svg", width: (v) => /^\d+$/.test(v), height: (v) => /^\d+$/.test(v), viewBox: (v) => v === "0 -960 960 960" });
  if (root.attrs.viewBox !== "0 -960 960 960") throw new Error("viewBox de Material distinto de 0 -960 960 960");
  if (children.length !== 1) throw new Error(`se esperaba un único <path> y hay ${children.length} elementos`);
  return [pathD(children[0])];
}

/** `<svg viewBox="0 0 256 256" fill="currentColor"><path d/>…</svg>` de Phosphor Regular → los `d` (sin la caja). */
export function parsePhosphorSvg(source: string): string[] {
  const { root, children } = readFlatSvg(source);
  checkAttrs(root, { xmlns: (v) => v === "http://www.w3.org/2000/svg", viewBox: (v) => v === "0 0 256 256", fill: (v) => v === "currentColor", width: (v) => /^\d+$/.test(v), height: (v) => /^\d+$/.test(v) });
  if (root.attrs.viewBox !== "0 0 256 256") throw new Error("viewBox de Phosphor distinto de 0 0 256 256");
  const paths: string[] = [];
  for (const el of children) {
    // La caja transparente de 256×256 que traen algunos SVG de Phosphor no pinta nada.
    if (el.name === "rect" && el.attrs.fill === "none" && Object.keys(el.attrs).every((k) => ["width", "height", "fill"].includes(k)) && el.attrs.width === "256" && el.attrs.height === "256") continue;
    paths.push(pathD(el));
  }
  if (paths.length === 0) throw new Error("SVG sin <path>");
  return paths;
}

// ---------- Lucide ----------

export type LucideNode = readonly [tag: string, attrs: Readonly<Record<string, string | number>>];

function num(attrs: Readonly<Record<string, string | number>>, key: string, fallback?: number): number {
  const raw = attrs[key];
  if (raw === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`falta ${key}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${key} no es un número: ${String(raw)}`);
  return n;
}

function points(raw: string | number | undefined): number[] {
  const list = String(raw ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
  if (list.length < 4 || list.length % 2 !== 0 || list.some((n) => !Number.isFinite(n))) throw new Error(`points inválido: ${String(raw)}`);
  return list;
}

const LUCIDE_ATTRS: Record<string, readonly string[]> = {
  path: ["d"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  polyline: ["points"],
  polygon: ["points"],
};

/**
 * Nodos de `__iconData.node` de lucide-react → `d` (uno por elemento). `key` se ignora. Única pintura admitida:
 * `fill="currentColor"` en un círculo de r ≤ 1, que el trazo de 2 ya cubre entero (los puntos de `palette`,
 * `tag`…); cualquier otro atributo o elemento lanza.
 */
export function lucideNodeToPaths(nodes: readonly LucideNode[]): string[] {
  const out: string[] = [];
  for (const [tag, attrs] of nodes) {
    const allowed = LUCIDE_ATTRS[tag];
    if (!allowed) throw new Error(`elemento <${tag}> no admitido`);
    for (const key of Object.keys(attrs)) {
      if (key === "key" || allowed.includes(key)) continue;
      if (key === "fill" && tag === "circle" && attrs.fill === "currentColor" && num(attrs, "r") <= 1) continue;
      throw new Error(`atributo no admitido en <${tag}>: ${key}`);
    }
    let d: string;
    switch (tag) {
      case "path":
        d = String(attrs.d ?? "");
        break;
      case "circle":
      case "ellipse": {
        const cx = num(attrs, "cx", 0);
        const cy = num(attrs, "cy", 0);
        const rx = tag === "circle" ? num(attrs, "r") : num(attrs, "rx");
        const ry = tag === "circle" ? rx : num(attrs, "ry");
        d = `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
        break;
      }
      case "rect": {
        const x = num(attrs, "x", 0);
        const y = num(attrs, "y", 0);
        const w = num(attrs, "width");
        const h = num(attrs, "height");
        // Reglas de SVG: si falta uno de rx/ry vale el otro; se recortan a la mitad del lado.
        let rx = attrs.rx !== undefined ? num(attrs, "rx") : attrs.ry !== undefined ? num(attrs, "ry") : 0;
        let ry = attrs.ry !== undefined ? num(attrs, "ry") : rx;
        rx = Math.min(Math.max(rx, 0), w / 2);
        ry = Math.min(Math.max(ry, 0), h / 2);
        if (rx === 0 || ry === 0) {
          d = `M${x} ${y}h${w}v${h}h${-w}z`;
        } else {
          const iw = w - 2 * rx;
          const ih = h - 2 * ry;
          d =
            `M${x + rx} ${y}h${iw}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${ih}a${rx} ${ry} 0 0 1 ${-rx} ${ry}` +
            `h${-iw}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${-ih}a${rx} ${ry} 0 0 1 ${rx} ${-ry}z`;
        }
        break;
      }
      case "line":
        d = `M${num(attrs, "x1", 0)} ${num(attrs, "y1", 0)}L${num(attrs, "x2", 0)} ${num(attrs, "y2", 0)}`;
        break;
      default: {
        const p = points(attrs.points);
        d = `M${p[0]} ${p[1]}L${p.slice(2).join(" ")}${tag === "polygon" ? "z" : ""}`;
      }
    }
    out.push(compactPath(d));
  }
  if (out.length === 0) throw new Error("icono sin elementos");
  return out;
}

// ---------- Fragmentos y módulos ----------

/** Coste en bytes de una línea dentro del literal (JSON escapa `\t` y `\n` a dos caracteres). */
function lineCost(entry: IconEntry): number {
  return JSON.stringify([entry[0], ...entry[1]].join("\t")).length - 2 + 2;
}

/** Parte `entries` (ya ordenadas) en fragmentos contiguos cuyo literal ocupa ≤ `maxBytes`. */
export function splitShards(entries: readonly IconEntry[], maxBytes: number): IconEntry[][] {
  const shards: IconEntry[][] = [];
  let current: IconEntry[] = [];
  let size = 0;
  for (const entry of entries) {
    const cost = lineCost(entry);
    if (cost > maxBytes) throw new Error(`el icono "${entry[0]}" no cabe en un fragmento (${cost} B)`);
    if (current.length > 0 && size + cost > maxBytes) {
      shards.push(current);
      current = [];
      size = 0;
    }
    current.push(entry);
    size += cost;
  }
  if (current.length > 0) shards.push(current);
  return shards;
}

function header(info: SourceInfo): string {
  return `// Generado por scripts/gen-icon-sets.ts desde ${info.package} ${info.version} (${info.author}, ${info.license}). No editar a mano.\n// Licencia: ${info.licenseOut}.\n`;
}

export function shardFile(set: IconSetId, index: number): string {
  return `${set}.${String(index).padStart(2, "0")}.gen.ts`;
}

export function renderShard(info: SourceInfo, entries: readonly IconEntry[]): string {
  const data = entries.map(([name, paths]) => [name, ...paths].join("\t")).join("\n");
  return `${header(info)}\nexport const DATA = ${JSON.stringify(data)};\n`;
}

export function renderNames(info: SourceInfo, names: readonly string[]): string {
  return `${header(info)}\nexport const NAMES = ${JSON.stringify(names.join("\n"))};\n`;
}

export function renderIndex(sets: readonly { info: SourceInfo; shards: readonly IconEntry[][]; names: boolean }[]): string {
  const lines = [
    "// Generado por scripts/gen-icon-sets.ts. No editar a mano.",
    ...sets.map(({ info }) => `// ${info.set}: ${info.package} ${info.version} (${info.author}, ${info.license}) · ${info.licenseOut}`),
    "// Único módulo de iconsets/ que importan los demás; los fragmentos y catálogos solo con import().",
    'import type { IconSetId } from "../../model/types.ts";',
    "",
    "export const ICON_SHARDS: Readonly<Record<IconSetId, { version: string; first: readonly string[]; load: readonly (() => Promise<{ DATA: string }>)[] }>> = {",
  ];
  for (const { info, shards } of sets) {
    lines.push(`  ${info.set}: {`);
    lines.push(`    version: ${JSON.stringify(info.version)},`);
    lines.push(`    first: [${shards.map((s) => JSON.stringify(s[0][0])).join(", ")}],`);
    lines.push("    load: [");
    shards.forEach((_, i) => lines.push(`      () => import("./${shardFile(info.set, i)}"),`));
    lines.push("    ],");
    lines.push("  },");
  }
  lines.push("};", "");
  lines.push('export const ICON_NAMES: Readonly<Record<"material" | "phosphor", () => Promise<{ NAMES: string }>>> = {');
  for (const { info, names } of sets) if (names) lines.push(`  ${info.set}: () => import("./${info.set}.names.gen.ts"),`);
  lines.push("};", "");
  return lines.join("\n");
}

// ---------- Lectura de los paquetes instalados ----------

interface PackageJson {
  version: string;
  license?: string;
  author?: string | { name?: string };
}

function readPackage(name: string): PackageJson {
  return JSON.parse(readFileSync(join(NM, name, "package.json"), "utf8")) as PackageJson;
}

function sourceInfo(set: IconSetId, pkg: string, license: string, licenseOut: string, defaultAuthor: string): SourceInfo {
  const json = readPackage(pkg);
  if (json.license !== license) throw new Error(`${pkg}: licencia "${json.license}", se esperaba "${license}"`);
  const author = typeof json.author === "string" ? json.author : (json.author?.name ?? defaultAuthor);
  return { set, package: pkg, version: json.version, author, license, licenseFile: join(NM, pkg, "LICENSE"), licenseOut };
}

/** Lanza con la lista de iconos que fallan: nada se descarta en silencio. */
function collect<T>(names: readonly string[], read: (name: string) => T): Map<string, T> {
  const out = new Map<string, T>();
  const failed: string[] = [];
  for (const name of names) {
    try {
      out.set(name, read(name));
    } catch (err) {
      failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failed.length) throw new Error(`${failed.length} iconos no se pudieron convertir:\n  ${failed.slice(0, 50).join("\n  ")}`);
  return out;
}

async function readLucide(): Promise<Map<string, string[]>> {
  const nodes = new Map<string, readonly LucideNode[]>();
  const missing: string[] = [];
  for (const name of LUCIDE_ICONS) {
    const file = join(NM, "lucide-react/dist/esm/icons", `${name}.mjs`);
    if (!existsSync(file)) {
      missing.push(name);
      continue;
    }
    const mod = (await import(pathToFileURL(file).href)) as { __iconData?: { node?: readonly LucideNode[] } };
    if (!mod.__iconData?.node) missing.push(name);
    else nodes.set(name, mod.__iconData.node);
  }
  if (missing.length) throw new Error(`lucide-react sin __iconData para: ${missing.join(", ")}`);
  return collect(LUCIDE_ICONS, (n) => lucideNodeToPaths(nodes.get(n)!));
}

function svgNames(dir: string, keep: (file: string) => boolean): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".svg") && keep(f))
    .map((f) => f.slice(0, -4))
    .sort();
}

function readMaterial(): Map<string, string[]> {
  const dir = join(NM, "@material-symbols/svg-400/outlined");
  const names = svgNames(dir, (f) => !f.endsWith("-fill.svg"));
  const bad = names.filter((n) => !/^[a-z0-9_]{1,64}$/.test(n));
  if (bad.length) throw new Error(`nombres de Material no admitidos: ${bad.join(", ")}`);
  return collect(names, (n) => parseMaterialSvg(readFileSync(join(dir, `${n}.svg`), "utf8")));
}

function readPhosphor(): Map<string, string[]> {
  const dir = join(NM, "@phosphor-icons/core/assets/regular");
  const names = svgNames(dir, () => true).filter((n) => !PHOSPHOR_SKIP.includes(n));
  const bad = names.filter((n) => !/^[a-z0-9-]{1,64}$/.test(n));
  if (bad.length) throw new Error(`nombres de Phosphor no admitidos: ${bad.join(", ")}`);
  return collect(names, (n) => parsePhosphorSvg(readFileSync(join(dir, `${n}.svg`), "utf8")));
}

// ---------- Escritura ----------

export interface GeneratedFile {
  file: string;
  content: string;
}

export interface GenerateResult {
  files: GeneratedFile[];
  summary: string[];
}

/** Calcula todos los archivos (sin escribir) y comprueba topes y reservas. */
export async function generate(): Promise<GenerateResult> {
  const lucide = sourceInfo("lucide", "lucide-react", "ISC", "LICENSE-lucide.txt", "Lucide Contributors");
  const material = sourceInfo("material", "@material-symbols/svg-400", "Apache-2.0", "LICENSE-material-symbols.txt", "Google LLC");
  const phosphor = sourceInfo("phosphor", "@phosphor-icons/core", "MIT", "LICENSE-phosphor.txt", "Phosphor Icons");
  const react = readPackage("@phosphor-icons/react");
  if (react.license !== "MIT") throw new Error(`@phosphor-icons/react: licencia "${react.license}", se esperaba "MIT"`);

  const sources: { info: SourceInfo; glyphs: Map<string, string[]>; names: boolean }[] = [
    { info: lucide, glyphs: await readLucide(), names: false },
    { info: material, glyphs: readMaterial(), names: true },
    { info: phosphor, glyphs: readPhosphor(), names: true },
  ];

  const files: GeneratedFile[] = [];
  const summary: string[] = [];
  const problems: string[] = [];
  const indexSets: { info: SourceInfo; shards: IconEntry[][]; names: boolean }[] = [];
  // Margen para la cabecera y `export const DATA = …;` dentro de los 48 KB.
  const budget = CAPS.shard - 1024;
  for (const { info, glyphs, names } of sources) {
    const sorted = [...glyphs.keys()].sort();
    if (!glyphs.has(FALLBACKS[info.set])) problems.push(`${info.set}: falta el icono de reserva "${FALLBACKS[info.set]}"`);
    const entries: IconEntry[] = sorted.map((n) => [n, glyphs.get(n)!]);
    const shards = splitShards(entries, budget);
    indexSets.push({ info, shards, names });
    let total = 0;
    shards.forEach((shard, i) => {
      const content = renderShard(info, shard);
      const bytes = Buffer.byteLength(content);
      if (bytes > CAPS.shard) problems.push(`${shardFile(info.set, i)}: ${bytes} B > ${CAPS.shard} B`);
      total += bytes;
      files.push({ file: shardFile(info.set, i), content });
    });
    if (names) {
      const content = renderNames(info, sorted);
      const bytes = Buffer.byteLength(content);
      if (bytes > CAPS.names) problems.push(`${info.set}.names.gen.ts: ${bytes} B > ${CAPS.names} B`);
      total += bytes;
      files.push({ file: `${info.set}.names.gen.ts`, content });
    }
    if (total > CAPS.total[info.set]) problems.push(`${info.set}: total diferido ${total} B > ${CAPS.total[info.set]} B`);
    summary.push(`${info.set}: ${sorted.length} iconos en ${shards.length} fragmentos, ${(total / 1024).toFixed(1)} KB diferidos (${info.package} ${info.version}, ${info.license})`);
    const licenseText = readFileSync(info.licenseFile, "utf8");
    const preface = `Trazados de iconos de ${info.package} ${info.version} (${info.author}), redistribuidos en src/core/render/iconsets/ bajo la licencia ${info.license}.\n${
      info.set === "material" ? "Diseños de Material Symbols © Google LLC (repositorio de origen: marella/material-symbols).\n" : ""
    }Texto de la licencia, copiado de node_modules/${info.package}/LICENSE:\n\n`;
    files.push({ file: info.licenseOut, content: preface + licenseText });
  }
  if (problems.length) throw new Error(`Topes o reservas de la spec 033 incumplidos:\n  ${problems.join("\n  ")}`);
  files.push({ file: "index.gen.ts", content: renderIndex(indexSets) });
  return { files, summary };
}

/** Escribe en OUT_DIR, borrando antes los `.gen.ts` y `LICENSE-*.txt` anteriores (nada más). */
export function writeGenerated(files: readonly GeneratedFile[]) {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const f of readdirSync(OUT_DIR)) {
    if (f.endsWith(".gen.ts") || /^LICENSE-.*\.txt$/.test(f)) rmSync(join(OUT_DIR, f));
  }
  for (const { file, content } of files) {
    if (!/^[a-z0-9.-]+\.(gen\.ts|txt)$/i.test(file)) throw new Error(`nombre de archivo generado no admitido: ${file}`);
    writeFileSync(join(OUT_DIR, file), content);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { files, summary } = await generate();
  writeGenerated(files);
  for (const line of summary) console.log(line);
  console.log(`${files.length} archivos en src/core/render/iconsets/.`);
}
