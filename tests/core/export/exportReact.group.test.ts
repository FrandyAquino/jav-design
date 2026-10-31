import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 016 · D3: grupos en el export React (div posicionado con rejilla de una celda, sin aplanar). */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-30T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Grupos",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

/** Clases del elemento con `data-name="name"`. */
function classesOf(tsx: string, name: string): string[] {
  const m = tsx.match(new RegExp(`className="([^"]*)"[^>]*data-name="${name}"`));
  assert.ok(m, `no aparece ${name} en\n${tsx}`);
  return m[1].split(" ");
}

/** Clases del primer elemento cuya lista contiene `marker`. */
function classesWith(tsx: string, marker: string): string[] {
  const list = [...tsx.matchAll(/className="([^"]*)"/g)].map((m) => m[1].split(" ")).find((l) => l.includes(marker));
  assert.ok(list, `ninguna clase ${marker} en\n${tsx}`);
  return list;
}

const logo = (extra: Partial<JavNode> = {}): JavNode => ({
  id: "logo",
  type: "group",
  name: "Logo",
  x: 24,
  y: 16,
  ...extra,
  children: [
    { id: "mark", type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#111111" },
    { id: "word", type: "text", x: 12, y: 4, text: "Jav", width: "fill" },
  ],
});

const screen = (children: JavNode[]): JavNode => ({ id: "screen", type: "frame", name: "Pantalla", width: 390, height: 300, fill: "#ffffff", children });

test("grupo libre: absolute left/top + grid w-max h-max, sin relative ni tamaño", () => {
  const { tsx } = exportReact(docWith([screen([logo()])]), "screen");
  assert.deepEqual(classesOf(tsx, "Logo"), ["absolute", "left-[24px]", "top-[16px]", "grid", "w-max", "h-max"]);
  transformSync(tsx, { loader: "tsx" });
});

test("hijo de grupo: misma celda con márgenes; fill como hug; sin absolute ni shrink-0", () => {
  const { tsx } = exportReact(docWith([screen([logo()])]), "screen");
  assert.deepEqual(classesWith(tsx, "bg-[#111111]").slice(0, 7), ["relative", "col-start-1", "row-start-1", "self-start", "justify-self-start", "w-[20px]", "h-[20px]"]);
  const word = classesWith(tsx, "ml-[12px]");
  assert.deepEqual(word.slice(0, 8), ["relative", "col-start-1", "row-start-1", "self-start", "justify-self-start", "ml-[12px]", "mt-[4px]", "w-max"]);
  for (const c of ["absolute", "shrink-0", "w-full", "left-[12px]"]) assert.ok(!word.includes(c), c);
});

test("grupo en flex: relative shrink-0 … grid", () => {
  const stack: JavNode = { id: "stack", type: "frame", name: "Stack", layout: "vertical", gap: 8, children: [logo(), { id: "after", type: "rect", width: 40, height: 10 }] };
  const { tsx } = exportReact(docWith([stack]), "stack");
  assert.deepEqual(classesOf(tsx, "Logo"), ["relative", "shrink-0", "grid", "w-max", "h-max"]);
});

test("grupo girado, opaco y con fusión: clases de transformación; nunca pintura aunque traiga fill", () => {
  const raw = logo({ rotation: 30, flipY: true, opacity: 0.5, blendMode: "multiply" });
  (raw as unknown as Record<string, unknown>).fill = "#ff0000";
  (raw as unknown as Record<string, unknown>).radius = 8;
  const { tsx } = exportReact(docWith([screen([raw])]), "screen");
  const classes = classesOf(tsx, "Logo");
  assert.deepEqual(classes, ["absolute", "left-[24px]", "top-[16px]", "grid", "w-max", "h-max", "opacity-[0.5]", "mix-blend-multiply", "rotate-30", "-scale-y-100"]);
});

test("grupo oculto: hidden sin grid", () => {
  const { tsx } = exportReact(docWith([screen([logo({ visible: false })])]), "screen");
  const classes = classesOf(tsx, "Logo");
  assert.ok(classes.includes("hidden") && !classes.includes("grid"));
});

test("grupo exportado como raíz y grupos anidados", () => {
  const nested: JavNode = { id: "outer", type: "group", name: "Fuera", x: 5, y: 5, children: [{ ...logo(), x: 8, y: 0 }] };
  const { tsx } = exportReact(docWith([nested]), "outer");
  assert.deepEqual(classesOf(tsx, "Fuera"), ["relative", "grid", "w-max", "h-max"]);
  assert.deepEqual(classesOf(tsx, "Logo"), ["relative", "col-start-1", "row-start-1", "self-start", "justify-self-start", "ml-[8px]", "grid", "w-max", "h-max"]);
  transformSync(tsx, { loader: "tsx" });
});
