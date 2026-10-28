import assert from "node:assert/strict";
import { test } from "node:test";
import { clip, describeBatch, labelOf, MAX_CREATED_LINES, type OpEntry } from "./batchReport.ts";
import type { JavDocument, JavNode } from "./types.ts";
import { applyOps } from "./ops.ts";
import { starterDocument } from "./starter.ts";

function makeDoc(children: JavNode[]): JavDocument {
  return {
    format: "jav",
    version: 1,
    name: "Prueba",
    variables: {},
    children,
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  };
}

function card(id: string, quote: string): JavNode {
  return {
    id,
    type: "frame",
    name: "Tarjeta testimonio",
    layout: "vertical",
    children: [
      { id: `${id}-q`, type: "text", name: "Cita", text: quote },
      { id: `${id}-a`, type: "text", text: "Ana Ruiz" },
    ],
  };
}

function landing(): JavDocument {
  return makeDoc([
    {
      id: "kit",
      type: "frame",
      name: "Kit",
      children: [
        {
          id: "jav-section-heading",
          type: "frame",
          name: "Jav/Encabezado de sección",
          reusable: true,
          children: [{ id: "jav-sechead-title", type: "text", name: "Título", text: "Título de la sección" }],
        },
      ],
    },
    {
      id: "lp-root",
      type: "frame",
      name: "Landing",
      children: [
        {
          id: "sec",
          type: "frame",
          name: "Testimonios",
          children: [
            { id: "head", type: "instance", ref: "jav-section-heading" },
            card("t1", "Lo montamos en una tarde."),
            card("t2", "Por fin el diseño y el código coinciden."),
            card("t3", "Rápido."),
          ],
        },
        { id: "ico", type: "icon", icon: "arrow-right" },
        { id: "box", type: "rect" },
      ],
    },
  ]);
}

const landingLabel = { id: "lp-root", type: "frame", name: "Landing" } as const;

test("labelOf: nombre, texto, icono e instancia con nombre del componente", () => {
  const doc = landing();
  assert.deepEqual(labelOf({ id: "x", type: "text", text: "Hola" }), { id: "x", type: "text", text: "Hola" });
  assert.deepEqual(labelOf({ id: "r", type: "rect" }), { id: "r", type: "rect" });
  assert.equal(labelOf({ id: "i", type: "icon", icon: "star" }).name, "star");
  assert.equal(labelOf({ id: "head", type: "instance", ref: "jav-section-heading" }, doc).name, "Encabezado de sección");
  assert.equal(labelOf({ id: "head", type: "instance", ref: "jav-section-heading" }).name, undefined);
});

test("clip recorta a 40 caracteres y quita saltos de línea", () => {
  assert.equal(clip("uno\ndos\r\ntres"), "uno dos tres");
  const long = "a".repeat(60);
  assert.equal(clip(long), `${"a".repeat(40)}…`);
  assert.equal(clip("b".repeat(40)), "b".repeat(40));
});

test("insert: frase con nodos y padre, y árbol created con alias", () => {
  const doc = landing();
  const entries: OpEntry[] = [{ index: 0, op: "insert", parent: landingLabel, created: ["sec"] }];
  const out = describeBatch(doc, entries, { sec: "sec", head: "head", t1: "t1", "t2.Cita": "t2-q" });
  assert.deepEqual(out.summary, ["insertó frame «Testimonios» (sec) con 11 nodos en frame «Landing» (lp-root)"]);
  assert.equal(
    out.created,
    [
      "sec · frame «Testimonios» @sec",
      "  head · instancia «Encabezado de sección» @head",
      "  t1 · frame «Tarjeta testimonio» @t1",
      "    t1-q · texto «Cita»",
      "    t1-a · texto «Ana Ruiz»",
      "  t2 · frame «Tarjeta testimonio»",
      "    t2-q · texto «Cita» @t2.Cita",
      "    t2-a · texto «Ana Ruiz»",
      "  t3 · frame «Tarjeta testimonio»",
      "    t3-q · texto «Cita»",
      "    t3-a · texto «Ana Ruiz»",
    ].join("\n"),
  );
});

test("insert de un solo nodo en el canvas, y padre deducido del documento", () => {
  const doc = landing();
  const out = describeBatch(
    doc,
    [
      { index: 0, op: "insert", parent: null, created: ["kit"] },
      { index: 1, op: "insert", created: ["box"] },
    ],
    {},
  );
  assert.equal(out.summary[0], "insertó frame «Kit» (kit) con 3 nodos en el canvas");
  assert.equal(out.summary[1], "insertó rectángulo (box) en frame «Landing» (lp-root)");
  assert.match(out.created, /^kit · frame «Kit»\n {2}jav-section-heading · frame «Jav\/Encabezado de sección»/);
  assert.match(out.created, /\nbox · rectángulo$/);
});

test("update: claves, y sobre instancia/hijo", () => {
  const doc = landing();
  const out = describeBatch(
    doc,
    [
      { index: 0, op: "update", target: { id: "t1-q", type: "text", name: "Título" }, keys: ["text", "color"] },
      {
        index: 1,
        op: "update",
        target: { id: "head", type: "instance", name: "Encabezado de sección" },
        child: "jav-sechead-title",
        keys: ["text"],
      },
    ],
    {},
  );
  assert.deepEqual(out.summary, [
    "cambió text, color de texto «Título» (t1-q)",
    "cambió text de texto «Título» (jav-sechead-title) en la instancia instancia «Encabezado de sección» (head)",
  ]);
  assert.equal(out.created, "");
});

test("replace, delete y move", () => {
  const doc = landing();
  const out = describeBatch(
    doc,
    [
      { index: 0, op: "replace", target: { id: "old", type: "rect", name: "Hueco" }, parent: landingLabel, created: ["t1"] },
      { index: 1, op: "delete", target: { id: "solo", type: "ellipse" }, removed: 1 },
      { index: 2, op: "delete", target: { id: "grupo", type: "frame", name: "Grupo" }, removed: 5 },
      { index: 3, op: "delete", target: { id: "par", type: "frame" }, removed: 2 },
      { index: 4, op: "move", target: { id: "box", type: "rect" }, parent: { id: "sec", type: "frame", name: "Testimonios" } },
      { index: 5, op: "move", target: { id: "ico", type: "icon" }, parent: null },
    ],
    {},
  );
  assert.deepEqual(out.summary, [
    "reemplazó rectángulo «Hueco» (old) por frame «Tarjeta testimonio» (t1) (3 nodos)",
    "borró elipse (solo)",
    "borró frame «Grupo» (grupo) y sus 4 descendientes",
    "borró frame (par) y su descendiente",
    "movió rectángulo (box) a frame «Testimonios» (sec)",
    "movió icono (ico) a el canvas",
  ]);
  assert.equal(out.created.split("\n")[0], "t1 · frame «Tarjeta testimonio»");
});

test("duplicate con y sin overrides, y repeat", () => {
  const doc = landing();
  const source = { id: "t1", type: "frame", name: "Tarjeta testimonio" } as const;
  const out = describeBatch(
    doc,
    [
      { index: 0, op: "duplicate", target: source, created: ["t2"] },
      { index: 1, op: "duplicate", target: source, created: ["t3"], keys: ["Cita", "Autor"] },
      { index: 2, op: "repeat", target: source, created: ["t2", "t3"], keys: ["Cita"] },
      { index: 3, op: "repeat", target: source, created: ["t3"] },
    ],
    { t2: "t2", t3: "t3", "t3.Cita": "t3-q" },
  );
  assert.deepEqual(out.summary, [
    "duplicó frame «Tarjeta testimonio» (t1) → frame «Tarjeta testimonio» (t2)",
    "duplicó frame «Tarjeta testimonio» (t1) → frame «Tarjeta testimonio» (t3) cambiando Cita, Autor",
    "repitió frame «Tarjeta testimonio» (t1) 2 veces (6 nodos)",
    "repitió frame «Tarjeta testimonio» (t1) 1 vez (3 nodos)",
  ]);
  // Cada nodo creado aparece una sola vez aunque varias ops lo citen.
  assert.equal(
    out.created,
    [
      "t2 · frame «Tarjeta testimonio» @t2",
      "  t2-q · texto «Cita»",
      "  t2-a · texto «Ana Ruiz»",
      "t3 · frame «Tarjeta testimonio» @t3",
      "  t3-q · texto «Cita» @t3.Cita",
      "  t3-a · texto «Ana Ruiz»",
    ].join("\n"),
  );
});

test("nombres largos y con saltos se recortan en summary y created", () => {
  const long = `Una cita muy larga\ncon salto de línea que sigue y sigue sin parar`;
  const doc = makeDoc([{ id: "q", type: "text", text: long }]);
  const out = describeBatch(doc, [{ index: 0, op: "insert", parent: null, created: ["q"] }], {});
  assert.equal(out.summary[0], "insertó texto «Una cita muy larga con salto de línea qu…» (q) en el canvas");
  assert.equal(out.created, "q · texto «Una cita muy larga con salto de línea qu…»");
});

test("created se corta a 150 líneas y cuenta el resto", () => {
  const children: JavNode[] = Array.from({ length: 199 }, (_, i) => ({ id: `n${i}`, type: "rect" }));
  const doc = makeDoc([{ id: "big", type: "frame", name: "Grande", children }]);
  const out = describeBatch(doc, [{ index: 0, op: "insert", parent: null, created: ["big"] }], {});
  assert.equal(out.summary[0], "insertó frame «Grande» (big) con 200 nodos en el canvas");
  const lines = out.created.split("\n");
  assert.equal(lines.length, MAX_CREATED_LINES + 1);
  assert.equal(lines[149], "  n148 · rectángulo");
  assert.equal(lines[150], "… y 50 nodos más; léelos con jav_get_nodes");
});

test("nodos creados que ya no existen se omiten sin romper", () => {
  const doc = makeDoc([]);
  const out = describeBatch(doc, [{ index: 0, op: "insert", parent: null, created: ["ido"] }], { a: "ido" });
  assert.equal(out.summary[0], "insertó nodo (ido) en el canvas");
  assert.equal(out.created, "");
});

test("sin ids, el resumen se lee como texto para personas", () => {
  const { doc, entries, bindings } = applyOps(starterDocument(), [
    { op: "insert", parent: null, as: "s", node: { type: "frame", name: "Sección", children: [{ type: "text", text: "Hola" }] } },
    { op: "update", id: "@s", props: { fill: "#ffffff" } },
  ]);
  const { summary } = describeBatch(doc, entries, bindings, { ids: false });
  assert.equal(summary[0], "insertó frame «Sección» con 2 nodos en el canvas");
  assert.equal(summary[1], "cambió fill de frame «Sección»");
  assert.ok(summary.every((l) => !/\([a-z0-9]{6}\)/.test(l)));
});
