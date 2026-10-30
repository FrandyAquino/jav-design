import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 015 · D4: posición de los frames en el export React (`absolute` y `relative` nunca juntos). */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-30T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Posiciones",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

/** Clases de cada `className="…"` literal del TSX. */
const classLists = (tsx: string) => [...tsx.matchAll(/className="([^"]*)"/g)].map((m) => m[1].split(" "));

/** Clases del elemento con `data-name="name"`. */
function classesOf(tsx: string, name: string): string[] {
  const m = tsx.match(new RegExp(`className="([^"]*)"[^>]*data-name="${name}"`));
  assert.ok(m, `no aparece ${name} en\n${tsx}`);
  return m[1].split(" ");
}

function assertNoClash(tsx: string) {
  for (const list of classLists(tsx)) {
    assert.ok(!(list.includes("absolute") && list.includes("relative")), `absolute y relative a la vez: ${list.join(" ")}`);
  }
}

const illustration = (): JavNode => ({
  id: "ilu",
  type: "frame",
  name: "Ilustracion",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  fill: "#eeeeee",
  children: [
    {
      id: "a",
      type: "frame",
      name: "A",
      x: 40,
      y: 30,
      width: 200,
      height: 150,
      fill: "#ff0000",
      children: [{ id: "b", type: "frame", name: "B", x: 20, y: 10, width: 50, height: 40, fill: "#00ff00" }],
    },
  ],
});

test("015 · frame libre dentro de libre: absolute sin relative (ni en el nieto)", () => {
  const out = exportReact(docWith([illustration()]), "ilu");
  const a = classesOf(out.tsx, "A");
  assert.deepEqual(a.slice(0, 3), ["absolute", "left-[40px]", "top-[30px]"]);
  assert.ok(!a.includes("relative"), a.join(" "));
  const b = classesOf(out.tsx, "B");
  assert.ok(b.includes("absolute") && !b.includes("relative"), b.join(" "));
  // La raíz exportada sigue siendo bloque contenedor.
  assert.ok(classesOf(out.tsx, "Ilustracion").includes("relative"));
  assertNoClash(out.tsx);
  transformSync(out.tsx, { loader: "tsx" });
});

test("015 · frame libre dentro de flex: shrink-0 … relative, como tsx:f1", () => {
  const doc = docWith([
    {
      id: "col",
      type: "frame",
      name: "Col",
      width: 300,
      height: 300,
      layout: "vertical",
      children: [{ id: "free", type: "frame", name: "Libre", width: 100, height: 100, fill: "#00ff00" }],
    },
  ]);
  const out = exportReact(doc, "col");
  assert.deepEqual(classesOf(out.tsx, "Libre"), ["shrink-0", "w-[100px]", "h-[100px]", "relative", "bg-[#00ff00]"]);
});

const freeComponent = (): JavNode => ({
  id: "chip",
  type: "frame",
  name: "Chip",
  reusable: true,
  x: 6000,
  y: 0,
  width: 80,
  height: 24,
  fill: "#ffffff",
  children: [{ id: "chip-dot", type: "frame", name: "Punto", x: 4, y: 4, width: 8, height: 8, fill: "#ff0000" }],
});

test("015 · componente de raíz libre en padre libre: la llamada lleva absolute y la raíz no lleva relative", () => {
  const doc = docWith([
    freeComponent(),
    { id: "scene", type: "frame", name: "Escena", x: 0, y: 0, width: 400, height: 300, children: [{ id: "i1", type: "instance", ref: "chip", x: 10, y: 20 }] },
  ]);
  const out = exportReact(doc, "scene");
  const call = out.tsx.match(/<Chip className="([^"]*)" \/>/)?.[1].split(" ");
  assert.ok(call, out.tsx);
  assert.deepEqual(call.slice(0, 3), ["absolute", "left-[10px]", "top-[20px]"]);
  assert.ok(!call.includes("relative"));
  // Raíz del componente: sin relative; su valor por defecto (uso suelto) sí lo trae.
  const root = out.tsx.match(/<div className=\{`([^`$]*) \$\{className\}`\}/)?.[1].split(" ");
  assert.ok(root, out.tsx);
  assert.ok(!root.includes("relative") && !root.includes("absolute"), root.join(" "));
  assert.match(out.tsx, /className = "relative w-\[80px\] h-\[24px\]"/);
  assertNoClash(out.tsx);
  transformSync(out.tsx, { loader: "tsx" });
});

test("015 · componente de raíz libre en padre flex: la llamada lleva relative", () => {
  const doc = docWith([
    freeComponent(),
    { id: "row", type: "frame", name: "Fila", width: 400, height: 40, layout: "horizontal", children: [{ id: "i1", type: "instance", ref: "chip" }] },
  ]);
  const out = exportReact(doc, "row");
  const call = out.tsx.match(/<Chip className="([^"]*)" \/>/)?.[1].split(" ");
  assert.deepEqual(call, ["shrink-0", "w-[80px]", "h-[24px]", "relative"]);
  transformSync(out.tsx, { loader: "tsx" });
});

test("015 · componente con auto layout y sin capas: la llamada no gana relative", () => {
  const comp: JavNode = { id: "btn", type: "frame", name: "Btn", reusable: true, x: 6000, y: 0, width: 80, height: 24, layout: "horizontal", fill: "#fff" };
  const doc = docWith([
    comp,
    { id: "row", type: "frame", name: "Fila", width: 400, height: 40, layout: "horizontal", children: [{ id: "i1", type: "instance", ref: "btn" }] },
  ]);
  const out = exportReact(doc, "row");
  assert.match(out.tsx, /<Btn className="shrink-0 w-\[80px\] h-\[24px\]" \/>/);
});

// ── T6 · lo nuevo de la spec 015 ─────────────────────────────────────────

const card = (children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({
  id: "card",
  type: "frame",
  name: "Tarjeta",
  width: 300,
  height: 200,
  layout: "vertical",
  gap: 8,
  children,
  ...extra,
});

/** Exporta un nodo hijo de una escena libre (así no es la raíz `standalone`). */
function exportIn(node: JavNode, extra: JavNode[] = [], layout: JavNode["layout"] = "none"): string {
  const doc = docWith([...extra, { id: "scene", type: "frame", name: "Escena", x: 0, y: 0, width: 800, height: 600, layout, children: [node] }]);
  const out = exportReact(doc, "scene");
  assertNoClash(out.tsx);
  transformSync(out.tsx, { loader: "tsx" });
  return out.tsx;
}

test("015 · hijo absolute en flex: absolute left/top sin shrink-0 y el padre relative antes de flex", () => {
  const tsx = exportIn(
    card([
      { id: "t", type: "frame", name: "Titulo", width: 100, height: 20 },
      { id: "badge", type: "frame", name: "Insignia", absolute: true, x: 220, y: -8, width: 40, height: 16, fill: "#ff0000" },
    ]),
    [],
    "vertical",
  );
  assert.deepEqual(classesOf(tsx, "Insignia"), ["absolute", "left-[220px]", "top-[-8px]", "w-[40px]", "h-[16px]", "bg-[#ff0000]"]);
  const parent = classesOf(tsx, "Tarjeta");
  const rel = parent.indexOf("relative");
  assert.ok(rel >= 0 && rel === parent.indexOf("flex") - 1, parent.join(" "));
  assert.deepEqual(classesOf(tsx, "Titulo"), ["shrink-0", "w-[100px]", "h-[20px]", "relative"]);
  // Colocado con absolute (padre libre) ya es bloque contenedor: sin relative.
  const free = classesOf(exportIn(card([{ id: "b", type: "frame", name: "B", absolute: true, x: 1, y: 2, width: 10, height: 10 }])), "Tarjeta");
  assert.deepEqual(free.slice(0, 6), ["absolute", "left-[0px]", "top-[0px]", "w-[300px]", "h-[200px]", "flex"]);
});

test("015 · sin hijos absolute el auto layout no cambia; en la raíz exportada no repite relative", () => {
  const tsx = exportIn(card([{ id: "t", type: "frame", name: "Titulo", width: 100, height: 20 }]), [], "vertical");
  assert.ok(!classesOf(tsx, "Tarjeta").includes("relative"));
  const doc = docWith([card([{ id: "b", type: "frame", name: "B", absolute: true, x: 1, y: 2, width: 10, height: 10 }])]);
  const root = classesOf(exportReact(doc, "card").tsx, "Tarjeta");
  assert.equal(root.filter((c) => c === "relative").length, 1, root.join(" "));
});

test("015 · fill absoluto → w-full/h-full", () => {
  const tsx = exportIn(card([{ id: "bg", type: "frame", name: "Fondo", absolute: true, x: 0, y: 0, width: "fill", height: "fill" }]));
  assert.deepEqual(classesOf(tsx, "Fondo"), ["absolute", "left-[0px]", "top-[0px]", "w-full", "h-full"]);
});

test("015 · justify-around e items-baseline", () => {
  const tsx = exportIn(card([], { layout: "horizontal", justify: "around", align: "baseline" }));
  const cls = classesOf(tsx, "Tarjeta");
  assert.ok(cls.includes("justify-around") && cls.includes("items-baseline"), cls.join(" "));
});

test("015 · límites min/max tras w/h; fill + minWidth sustituye min-w-0", () => {
  const tsx = exportIn(
    card(
      [
        { id: "c1", type: "frame", name: "Uno", width: "fill", height: 20, minWidth: 120, maxWidth: 640 },
        { id: "c2", type: "frame", name: "Dos", width: "fill", height: 20, maxWidth: 300 },
        { id: "c3", type: "frame", name: "Tres", width: 50, height: "fill", minHeight: 10, maxHeight: 90 },
      ],
      { layout: "horizontal" },
    ),
  );
  assert.deepEqual(classesOf(tsx, "Uno").slice(0, 3), ["flex-1", "min-w-[120px]", "h-[20px]"]);
  assert.ok(classesOf(tsx, "Uno").includes("max-w-[640px]"));
  assert.ok(!classesOf(tsx, "Uno").includes("min-w-0"));
  assert.deepEqual(classesOf(tsx, "Dos").slice(0, 4), ["flex-1", "min-w-0", "h-[20px]", "max-w-[300px]"]);
  assert.deepEqual(classesOf(tsx, "Tres").slice(0, 5), ["shrink-0", "w-[50px]", "self-stretch", "min-h-[10px]", "max-h-[90px]"]);
});

test("015 · texto hug con maxWidth → whitespace-pre-wrap; sin máximo, whitespace-pre", () => {
  const tsx = exportIn(
    card([
      { id: "t1", type: "text", text: "Uno largo", maxWidth: 120 },
      { id: "t2", type: "text", text: "Dos" },
    ]),
  );
  const ps = [...tsx.matchAll(/<p className="([^"]*)">(\w+)/g)].map((m) => [m[2], m[1].split(" ")] as const);
  const uno = ps.find(([t]) => t === "Uno")![1];
  const dos = ps.find(([t]) => t === "Dos")![1];
  assert.ok(uno.includes("w-max") && uno.includes("max-w-[120px]") && uno.includes("whitespace-pre-wrap"), uno.join(" "));
  assert.ok(dos.includes("whitespace-pre") && !dos.includes("whitespace-pre-wrap"), dos.join(" "));
});

test("015 · instancia absolute en flex → llamada absolute; el componente con hijo absolute pide relative en la llamada", () => {
  const comp: JavNode = {
    id: "pill",
    type: "frame",
    name: "Pill",
    reusable: true,
    x: 6000,
    y: 0,
    width: 80,
    height: 24,
    layout: "horizontal",
    maxWidth: 200,
    children: [{ id: "pill-dot", type: "frame", name: "Punto", absolute: true, x: -4, y: -4, width: 8, height: 8 }],
  };
  const tsx = exportIn(
    card([
      { id: "i1", type: "instance", ref: "pill", absolute: true, x: 12, y: 30 },
      { id: "i2", type: "instance", ref: "pill", minWidth: 60 },
    ]),
    [comp],
  );
  const calls = [...tsx.matchAll(/<Pill className="([^"]*)" \/>/g)].map((m) => m[1].split(" "));
  assert.deepEqual(calls[0], ["absolute", "left-[12px]", "top-[30px]", "w-[80px]", "h-[24px]", "max-w-[200px]"]);
  assert.deepEqual(calls[1], ["shrink-0", "w-[80px]", "h-[24px]", "min-w-[60px]", "max-w-[200px]", "relative"]);
  // La raíz del componente: flex sin relative (la posición la pone la llamada).
  const root = tsx.match(/<div className=\{`([^`$]*) \$\{className\}`\}/)?.[1].split(" ");
  assert.ok(root && root.includes("flex") && !root.includes("relative"), root?.join(" ") ?? tsx);
  assert.match(tsx, /className = "relative w-\[80px\] h-\[24px\] max-w-\[200px\]"/);
});

test("015 · absolute del componente no se hereda en la llamada", () => {
  const comp: JavNode = { id: "tag", type: "frame", name: "Tag", reusable: true, absolute: true, x: 6000, y: 0, width: 40, height: 20, layout: "horizontal" };
  const tsx = exportIn(card([{ id: "i1", type: "instance", ref: "tag" }]), [comp]);
  assert.match(tsx, /<Tag className="shrink-0 w-\[40px\] h-\[20px\]" \/>/);
});
