import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { PATH_D_SAFE } from "../../../src/core/model/path.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 020 · D4: vectores en el export React (relleno recortado con `clip-path` y bordes en un `<svg>`). */

function docWith(children: JavNode[], frame: Partial<JavNode> = {}): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Vectores",
    variables: {
      "jav.ink": { type: "color", value: "#1f2937" },
      "jav.accent": { type: "color", value: "#0362F3" },
    },
    pages: [{ id: "p1", name: "Página", children: [{ id: "screen", type: "frame", name: "Pantalla", width: 360, height: 240, children, ...frame }] }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

const blob = (extra: Partial<JavNode> = {}): JavNode => ({
  id: "blob",
  type: "path",
  name: "Mancha",
  x: 20,
  y: 10,
  width: 120,
  height: 80,
  viewBox: [0, 0, 60, 40],
  paths: [{ closed: true, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 30, y: 40 }] }],
  ...extra,
});

const tsxOf = (children: JavNode[], frame?: Partial<JavNode>) => exportReact(docWith(children, frame), "screen").tsx;

/** Bloque JSX del vector: desde su `<div` de caja hasta su cierre (o la línea, si no tiene hijos). */
function vectorBlock(tsx: string, marker = "left-[20px]"): string {
  const lines = tsx.split("\n");
  const start = lines.findIndex((l) => l.includes(marker));
  assert.ok(start >= 0, `no aparece ${marker} en\n${tsx}`);
  if (lines[start].trimEnd().endsWith("/>")) return lines[start];
  const indent = lines[start].match(/^\s*/)![0];
  const end = lines.findIndex((l, i) => i > start && l === `${indent}</div>`);
  return lines.slice(start, end + 1).join("\n");
}

const classesOfLine = (line: string) => (line.match(/className="([^"]*)"/)?.[1] ?? "").split(" ");

test("caja del vector: posición, tamaño y overflow-visible; sin pintura de caja", () => {
  const tsx = tsxOf([blob({ fill: "$jav.accent", stroke: { color: "$jav.ink", width: 2 }, radius: undefined })]);
  const box = classesOfLine(vectorBlock(tsx).split("\n")[0]);
  for (const c of ["absolute", "left-[20px]", "top-[10px]", "w-[120px]", "h-[80px]", "overflow-visible"]) assert.ok(box.includes(c), `${c} en ${box}`);
  for (const c of box) assert.ok(!/^(bg-|rounded|inset-ring|shadow-|border)/.test(c), `clase de caja inesperada ${c}`);
});

test("relleno: div recortado con clip-path en línea y la clase de token de siempre", () => {
  const block = vectorBlock(tsxOf([blob({ fill: "$jav.accent" })]));
  assert.match(block, /<div aria-hidden className="pointer-events-none absolute inset-0 bg-jav-accent" style=\{\{"clipPath":"path\(\\"M0 0 L120 0 L60 80 Z\\"\)"\}\} \/>/);
  // Sin bordes no hay `<svg>`.
  assert.doesNotMatch(block, /<svg/);
});

test("relleno evenodd y degradado con token como var(--color-…)", () => {
  const block = vectorBlock(
    tsxOf([
      blob({
        fillRule: "evenodd",
        fill: [{ type: "linear", angle: 90, stops: [{ color: "$jav.accent", position: 0 }, { color: "#ff7a45", position: 1 }] }],
      } as unknown as Partial<JavNode>),
    ]),
  );
  assert.match(block, /bg-\[linear-gradient\(90deg,var\(--color-jav-accent\)_0%,#ff7a45_100%\)\]/);
  assert.match(block, /"clipPath":"path\(evenodd, \\"M0 0 L120 0 L60 80 Z\\"\)"/);
});

test("bordes: svg con un path por borde visible, de abajo arriba, con tokens y atributos de trazo", () => {
  const block = vectorBlock(
    tsxOf([
      blob({
        strokeCap: "round",
        strokeJoin: "bevel",
        stroke: [
          { color: "#ffffff", width: 4 },
          { color: "$jav.ink", width: 8, align: "inside", sides: ["top"] },
          { color: "#ff0000", width: 3, visible: false },
        ],
      } as unknown as Partial<JavNode>),
    ]),
  );
  assert.match(block, /<svg className="pointer-events-none absolute inset-0 overflow-visible" width=\{120\} height=\{80\} viewBox="0 0 120 80" fill="none" aria-hidden="true">/);
  const paths = [...block.matchAll(/<path d="([^"]*)" className="([^"]*)"([^/]*)\/>/g)];
  assert.equal(paths.length, 2, "el borde oculto no se pinta");
  // El de ARRIBA en el documento es el último en pintarse; `align` y `sides` se ignoran (siempre centrado).
  assert.equal(paths[0][2], "stroke-jav-ink");
  assert.match(paths[0][3], /strokeWidth=\{8\} strokeLinecap="round" strokeLinejoin="bevel"/);
  assert.equal(paths[1][2], "stroke-[#ffffff]");
  assert.match(paths[1][3], /strokeWidth=\{4\}/);
  for (const p of paths) assert.equal(p[1], "M0 0 L120 0 L60 80 Z");
});

test("discontinuo y punteado: strokeDasharray; los valores por defecto no se escriben", () => {
  const dashed = vectorBlock(tsxOf([blob({ stroke: { color: "$jav.ink", width: 2, style: "dashed" } } as Partial<JavNode>)]));
  assert.match(dashed, /className="stroke-jav-ink" strokeWidth=\{2\} strokeDasharray="6 4" \/>/);
  const dotted = vectorBlock(tsxOf([blob({ stroke: { color: "$jav.ink", width: 2, style: "dotted" } } as Partial<JavNode>)]));
  assert.match(dotted, /strokeWidth=\{2\} strokeLinecap="round" strokeDasharray="0 4" \/>/);
  assert.doesNotMatch(dashed, /strokeLinecap|strokeLinejoin/);
});

test("remates: el relleno con fill-<token> y el de línea con stroke-<token>, color del borde de arriba", () => {
  const line: JavNode = {
    id: "arrow",
    type: "path",
    x: 20,
    y: 60,
    width: 160,
    height: 0,
    viewBox: [0, 0, 160, 0],
    stroke: [{ color: "$jav.ink", width: 2 }, { color: "#cccccc", width: 6 }],
    startArrow: "line",
    endArrow: "triangle",
    paths: [{ points: [{ x: 0, y: 0 }, { x: 160, y: 0 }] }],
  } as unknown as JavNode;
  const block = vectorBlock(tsxOf([line]));
  assert.match(block, /<path d="M160 0 L152 -3\.5 L152 3\.5 Z" className="fill-jav-ink" \/>/);
  assert.match(block, /<path d="M6\.93 -4 L0 0 L6\.93 4" className="stroke-jav-ink" strokeWidth=\{2\} \/>/);
  // Una línea horizontal (alto 0) necesita un `<svg>` de al menos 1 px para pintarse.
  assert.match(block, /width=\{160\} height=\{1\} viewBox="0 0 160 1"/);
});

test("sombras exteriores como drop-shadow y desenfoque detrás, en un solo filter; sin box-shadow", () => {
  const block = vectorBlock(
    tsxOf([
      blob({
        fill: "#1fb98a",
        blur: 2,
        shadow: [
          { x: 0, y: 4, blur: 8, spread: 6, color: "$jav.ink" },
          { x: 1, y: 1, blur: 0, color: "#000000", inset: true },
        ],
      } as unknown as Partial<JavNode>),
    ]),
  );
  const box = classesOfLine(block.split("\n")[0]);
  assert.ok(box.includes("[filter:drop-shadow(0px_4px_8px_var(--color-jav-ink))_blur(2px)]"), box.join(" "));
  assert.ok(!box.some((c) => c.startsWith("shadow-") || c.startsWith("blur-")), box.join(" "));
  const alone = classesOfLine(vectorBlock(tsxOf([blob({ fill: "#1fb98a", blur: 3 })])).split("\n")[0]);
  assert.ok(alone.includes("blur-[3px]"), alone.join(" "));
});

test("desenfoque de fondo en el div del relleno (recortado), no en la caja", () => {
  const block = vectorBlock(tsxOf([blob({ fill: "#ffffff80", backdropBlur: 12 })]));
  const [boxLine, fillLine] = block.split("\n");
  assert.ok(!classesOfLine(boxLine).some((c) => c.startsWith("backdrop-")));
  assert.ok(classesOfLine(fillLine).includes("backdrop-blur-[12px]"), fillLine);
  assert.match(fillLine, /"clipPath":"path\(/);
});

test("polígono y estrella; opacidad, fusión, rotación y volteo en la caja", () => {
  const tsx = tsxOf([
    { id: "poly", type: "polygon", x: 20, y: 20, width: 90, height: 90, pointCount: 6, fill: "$jav.accent", opacity: 0.5, blendMode: "multiply", rotation: 30, flipX: true } as JavNode,
    { id: "star", type: "star", x: 200, y: 20, width: 80, height: 80, fill: "#ff0000" } as JavNode,
  ]);
  const poly = classesOfLine(vectorBlock(tsx).split("\n")[0]);
  for (const c of ["opacity-[0.5]", "mix-blend-multiply", "rotate-30", "-scale-x-100", "overflow-visible"]) assert.ok(poly.includes(c), `${c} en ${poly}`);
  assert.match(vectorBlock(tsx), /"clipPath":"path\(\\"M45 0 L90 22\.5 L90 67\.5 L45 90 L0 67\.5 L0 22\.5 Z\\"\)"/);
  assert.match(vectorBlock(tsx, "left-[200px]"), /bg-\[#ff0000\]" style=\{\{"clipPath":"path\(\\"M/);
});

test("en un auto layout el vector es su propio bloque contenedor (relative)", () => {
  const tsx = tsxOf([blob({ fill: "#000000", x: undefined, y: undefined })], { layout: "vertical" });
  const line = tsx.split("\n").find((l) => l.includes("w-[120px]"))!;
  const c = classesOfLine(line);
  assert.ok(c.includes("relative") && c.includes("shrink-0") && !c.includes("absolute"), c.join(" "));
});

test("sin relleno ni borde: solo la caja; oculto: hidden", () => {
  const block = vectorBlock(tsxOf([blob({ visible: false })]));
  assert.equal(block.split("\n").length, 1);
  assert.ok(classesOfLine(block).includes("hidden"));
});

test("dentro de un componente: el vector va en la función del componente", () => {
  const card: JavNode = {
    id: "card",
    type: "frame",
    name: "Tarjeta",
    reusable: true,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    children: [blob({ id: "card-blob", fill: "$jav.accent", stroke: { color: "$jav.ink", width: 1 } })],
  };
  const doc = docWith([{ id: "use", type: "instance", ref: "card", x: 10, y: 10 } as JavNode]);
  doc.pages[0].children.push(card);
  const { tsx } = exportReact(doc, "screen");
  assert.match(tsx, /export function Tarjeta\(/);
  assert.match(tsx, /bg-jav-accent" style=\{\{"clipPath"/);
  assert.match(tsx, /className="stroke-jav-ink" strokeWidth=\{1\}/);
});

test("la salida es TSX válido y todo d y clip-path sale de pathD", () => {
  const tsx = tsxOf([
    blob({ fill: "$jav.accent", stroke: { color: "$jav.ink", width: 2 }, startArrow: "circle", endArrow: "diamond" } as unknown as Partial<JavNode>),
    { id: "star", type: "star", x: 200, y: 20, width: 80, height: 80, radius: 4, fill: "#ff0000", stroke: { color: "#000000", width: 1 } } as JavNode,
  ]);
  assert.doesNotThrow(() => transformSync(tsx, { loader: "tsx", jsx: "automatic" }));
  const ds = [...tsx.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(ds.length >= 2);
  for (const d of ds) assert.match(d, PATH_D_SAFE);
  const clips = [...tsx.matchAll(/path\((?:evenodd, )?\\"([^\\]*)\\"\)/g)].map((m) => m[1]);
  assert.ok(clips.length >= 2);
  for (const d of clips) assert.match(d, PATH_D_SAFE);
});

test("el tema incluye los tokens de color que usan los vectores", () => {
  const { css } = exportReact(docWith([blob({ fill: "$jav.accent", stroke: { color: "$jav.ink", width: 1 } })]), "screen");
  assert.match(css, /--color-jav-accent: #0362F3;/);
  assert.match(css, /--color-jav-ink: #1f2937;/);
});
