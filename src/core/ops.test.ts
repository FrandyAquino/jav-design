import assert from "node:assert/strict";
import { test } from "node:test";
import { describeBatch } from "./batchReport.ts";
import { applyOps, MAX_CREATED_PER_BATCH, MAX_REPEAT, type Op } from "./ops.ts";
import { starterDocument } from "./starter.ts";
import { locate, walk } from "./tree.ts";
import type { JavNode } from "./types.ts";

const card = (as = "t1"): Op => ({
  op: "insert",
  as,
  node: {
    type: "frame",
    name: "Tarjeta testimonio",
    x: 3000,
    layout: "vertical",
    children: [
      { type: "text", name: "Cita", text: "Original" },
      { type: "text", name: "Autor", text: "Alguien" },
      { type: "text", name: "Texto", text: "a" },
      { type: "text", name: "Texto", text: "b" },
      { type: "icon", icon: "star", as: `${as}-star` },
    ],
  },
});

const textOf = (root: JavNode, name: string) => root.children?.find((c) => c.name === name)?.text;

test("repeat crea tres tarjetas con textos distintos", () => {
  const { doc, bindings, entries } = applyOps(starterDocument(), [
    card(),
    {
      op: "repeat",
      id: "@t1",
      items: [
        { as: "t2", overrides: { Cita: { text: "Lo montamos en una tarde." }, Autor: { text: "Ana Ruiz" } } },
        { as: "t3", props: { fill: "#EEEEFF" }, overrides: { Cita: { text: "Por fin coinciden." } } },
      ],
    },
  ]);
  const t1 = locate(doc, bindings.t1)!;
  const t2 = locate(doc, bindings.t2)!;
  const t3 = locate(doc, bindings.t3)!;
  // Consecutivas tras el original, en orden.
  assert.equal(t2.index, t1.index + 1);
  assert.equal(t3.index, t1.index + 2);
  assert.equal(textOf(t1.node, "Cita"), "Original");
  assert.equal(textOf(t2.node, "Cita"), "Lo montamos en una tarde.");
  assert.equal(textOf(t2.node, "Autor"), "Ana Ruiz");
  assert.equal(textOf(t3.node, "Cita"), "Por fin coinciden.");
  assert.equal(textOf(t3.node, "Autor"), "Alguien");
  assert.equal(t3.node.fill, "#EEEEFF");
  assert.equal(t1.node.fill, undefined);
  // Alias por clave.
  assert.equal(locate(doc, bindings["t2.Cita"])!.node.text, "Lo montamos en una tarde.");
  assert.equal(locate(doc, bindings["t3.Cita"])!.node.text, "Por fin coinciden.");
  // Ids únicos en todo el documento.
  const seen = new Set<string>();
  walk(doc.children, (n) => {
    assert.ok(!seen.has(n.id), `id repetido ${n.id}`);
    seen.add(n.id);
  });
  assert.deepEqual(entries[1], {
    index: 1,
    op: "repeat",
    target: { id: bindings.t1, type: "frame", name: "Tarjeta testimonio" },
    parent: null,
    created: [bindings.t2, bindings.t3],
    nodes: 12,
    keys: ["Cita", "Autor"],
  });
  const { summary } = describeBatch(doc, entries, bindings);
  assert.match(summary[1], /^repitió frame «Tarjeta testimonio» \(\w+\) 2 veces \(12 nodos\)$/);
});

test("@t2.Cita se usa en un update posterior del mismo lote", () => {
  const { doc, bindings } = applyOps(starterDocument(), [
    card(),
    { op: "repeat", id: "@t1", items: [{ as: "t2", overrides: { Cita: { text: "x" } } }] },
    { op: "update", id: "@t2.Cita", props: { text: "Cambiado después" } },
  ]);
  assert.equal(locate(doc, bindings["t2.Cita"])!.node.text, "Cambiado después");
});

test("claves de overrides: id, @alias, nombre ambiguo, inexistente y raíz", () => {
  const base = applyOps(starterDocument(), [card()]);
  const t1 = locate(base.doc, base.bindings.t1)!.node;
  const citaId = t1.children![0].id;
  // Por id y por @alias.
  const ok = applyOps(base.doc, [
    { op: "duplicate", id: t1.id, as: "c", overrides: { [citaId]: { text: "por id" } } },
    { op: "insert", node: { type: "text", text: "suelto" }, as: "loose" },
  ]);
  assert.equal(locate(ok.doc, ok.bindings.c)!.node.children![0].text, "por id");
  const viaAlias = applyOps(starterDocument(), [card(), { op: "duplicate", id: "@t1", as: "c", overrides: { "@t1-star": { icon: "heart" } } }]);
  assert.equal(locate(viaAlias.doc, viaAlias.bindings["c.t1-star"])!.node.icon, "heart");

  assert.throws(
    () => applyOps(base.doc, [{ op: "repeat", id: t1.id, items: [{ overrides: { Texto: { text: "?" } } }] }]),
    new RegExp(`^Error: op\\[0\\]: "Texto" aparece 2 veces dentro de "${t1.id}"; usa el id del hijo$`),
  );
  assert.throws(
    () => applyOps(base.doc, [{ op: "duplicate", id: t1.id, overrides: { Nada: { text: "?" } } }]),
    new RegExp(`op\\[0\\]: "Nada" no es un descendiente de "${t1.id}"; usa el id, el nombre o un @alias de un hijo`),
  );
  assert.throws(
    () => applyOps(starterDocument(), [card(), { op: "insert", node: { type: "text" }, as: "x" }, { op: "duplicate", id: "@t1", overrides: { "@x": { text: "?" } } }]),
    /op\[2\]: "@x" no es un descendiente/,
  );
  assert.throws(
    () => applyOps(base.doc, [{ op: "duplicate", id: t1.id, overrides: { [t1.id]: { text: "?" } } }]),
    /op\[0\]: overrides cambia descendientes; para la raíz usa props/,
  );
  assert.throws(
    () => applyOps(base.doc, [{ op: "duplicate", id: t1.id, overrides: { "Tarjeta testimonio": { fill: "#000" } } }]),
    /para la raíz usa props/,
  );
  assert.throws(() => applyOps(base.doc, [{ op: "duplicate", id: t1.id, overrides: { "a<b>": {} } }]), /clave de overrides "a<b>" inválida/);
});

test("repeat: validación de items y atomicidad", () => {
  const original = starterDocument();
  const before = JSON.stringify(original);
  assert.throws(
    () => applyOps(original, [card(), { op: "repeat", id: "@t1", items: [] }]),
    new RegExp(`op\\[1\\]: repeat necesita "items" con entre 1 y ${MAX_REPEAT} copias`),
  );
  assert.throws(
    () => applyOps(original, [card(), { op: "repeat", id: "@t1", items: Array.from({ length: MAX_REPEAT + 1 }, () => ({})) }]),
    /entre 1 y 20 copias/,
  );
  assert.throws(() => applyOps(original, [card(), { op: "repeat", id: "@t1", items: "x" }]), /entre 1 y 20 copias/);
  assert.throws(() => applyOps(original, [card(), { op: "repeat", id: "@t1", items: [{ text: "x" }] }]), /op\[1\]: items\[0\]: claves no permitidas "text"/);
  // Error de validación zod en items[2] → nada se aplica.
  assert.throws(
    () =>
      applyOps(original, [
        card(),
        {
          op: "repeat",
          id: "@t1",
          items: [{ overrides: { Cita: { text: "1" } } }, { overrides: { Cita: { text: "2" } } }, { overrides: { Cita: { fontSize: "grande" } } }],
        },
      ]),
    /^Error: op\[1\]: items\[2\]\.overrides\.Cita\.fontSize: /,
  );
  assert.throws(() => applyOps(original, [card(), { op: "duplicate", id: "@t1", overrides: { Cita: { type: "rect" } } }]), /overrides\.Cita: no se puede cambiar type/);
  assert.equal(JSON.stringify(original), before);
});

test("repeat con parent e index coloca las copias consecutivas", () => {
  const { doc, bindings } = applyOps(starterDocument(), [
    card(),
    { op: "insert", node: { type: "frame", name: "Lista", x: 4000, children: [{ type: "rect" }, { type: "rect" }] }, as: "list" },
    { op: "repeat", id: "@t1", parent: "@list", index: 1, items: [{ as: "a" }, { as: "b" }] },
  ]);
  const list = locate(doc, bindings.list)!.node;
  assert.deepEqual(
    list.children!.map((c) => c.id),
    [list.children![0].id, bindings.a, bindings.b, list.children![3].id],
  );
});

test("duplicate con overrides en un hijo de instancia", () => {
  const { doc, bindings } = applyOps(starterDocument(), [
    { op: "insert", as: "row", node: { type: "frame", x: 5000, children: [{ type: "instance", ref: "jav-button", name: "Botón", as: "btn" }] } },
    { op: "duplicate", id: "@row", as: "row2", overrides: { "Botón/btn-label": { text: "Enviar" } } },
  ]);
  const inst = locate(doc, bindings.row2)!.node.children![0];
  assert.equal(inst.overrides?.["btn-label"]?.text, "Enviar");
  assert.equal(locate(doc, bindings.btn)!.node.overrides, undefined, "el original no cambia");
  assert.equal(bindings["row2.Botón/btn-label"], `${inst.id}/btn-label`);
});

test(`un lote que crea más de ${MAX_CREATED_PER_BATCH} nodos falla`, () => {
  const children = Array.from({ length: 99 }, () => ({ type: "rect" }));
  const big = { op: "insert", as: "big", node: { type: "frame", children } } as const; // 100 nodos
  const items = Array.from({ length: 19 }, () => ({}));
  // 100 + 19 × 100 = 2000: justo en el límite.
  applyOps(starterDocument(), [big, { op: "repeat", id: "@big", items }]);
  const children100 = Array.from({ length: 100 }, () => ({ type: "rect" }));
  assert.throws(
    () => applyOps(starterDocument(), [{ op: "insert", as: "big", node: { type: "frame", children: children100 } }, { op: "repeat", id: "@big", items }]),
    { message: "el lote crea más de 2000 nodos; divídelo en varios" },
  );
});

test("icono inexistente avisa una vez por nombre y el lote se aplica", () => {
  const { doc, bindings, warnings } = applyOps(starterDocument(), [
    { op: "insert", as: "i", node: { type: "icon", icon: "chrome" } },
    { op: "insert", node: { type: "frame", children: [{ type: "icon", icon: "chrome" }, { type: "icon", icon: "ArrowRight" }, { type: "icon", icon: "circle-help" }] } },
    { op: "update", id: "cta", props: { overrides: { "btn-label": { icon: "github" } } } },
    { op: "duplicate", id: "@i", props: { icon: "nope-nope-nope-icon" } },
    { op: "insert", node: { type: "icon", icon: "  " } },
    { op: "insert", node: { type: "icon", icon: "$jav.icon" } },
  ]);
  assert.equal(locate(doc, bindings.i)!.node.icon, "chrome", "no se reescribe el valor");
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /^op\[0\] · icono "chrome" no existe en Lucide [\d.]+; se verá como circle-question-mark\. Parecidos: /);
  assert.match(warnings[1], /^op\[2\] · icono "github" no existe .*logotipos de marcas/);
  assert.match(warnings[2], /^op\[3\] · icono "nope-nope-nope-icon"/);
  assert.match(warnings[3], /^op\[4\] · icono vacío; se verá como circle-question-mark/);
  // replace y repeat también avisan.
  const r = applyOps(starterDocument(), [
    { op: "replace", id: "stat-1", node: { type: "icon", icon: "chrome" } },
    card(),
    { op: "repeat", id: "@t1", items: [{ overrides: { "@t1-star": { icon: "estrella" } } }] },
  ]);
  assert.match(r.warnings[0], /^op\[0\] · icono "chrome"/);
  assert.match(r.warnings[1], /^op\[2\] · icono "estrella"/);
});

test("entries describen cada op", () => {
  const doc0 = starterDocument();
  const stat = locate(doc0, "stat-1")!;
  const statSize = (() => {
    let n = 0;
    walk([stat.node], () => {
      n++;
    });
    return n;
  })();
  const { doc, bindings, entries } = applyOps(doc0, [
    { op: "insert", parent: "stats", node: { type: "text", text: "Hola" }, as: "h" },
    { op: "update", id: "@h", props: { text: "Adiós", color: "#111111" } },
    { op: "update", id: "cta/btn-label", props: { text: "Publicar" } },
    { op: "duplicate", id: "@h", as: "h2", overrides: undefined },
    { op: "move", id: "@h2", parent: null },
    { op: "replace", id: "@h2", node: { type: "rect", name: "Caja" }, as: "box" },
    { op: "delete", id: "stat-1" },
  ]);
  const stats = { id: "stats", type: locate(doc, "stats")!.node.type, ...(locate(doc, "stats")!.node.name ? { name: locate(doc, "stats")!.node.name } : {}) };
  assert.deepEqual(entries[0], { index: 0, op: "insert", parent: stats, created: [bindings.h], nodes: 1 });
  assert.deepEqual(entries[1], { index: 1, op: "update", target: { id: bindings.h, type: "text", text: "Adiós" }, keys: ["text", "color"] });
  assert.equal(entries[2].op, "update");
  assert.equal(entries[2].target?.id, "cta");
  assert.equal(entries[2].child, "btn-label");
  assert.deepEqual(entries[3], { index: 3, op: "duplicate", target: { id: bindings.h, type: "text", text: "Adiós" }, parent: stats, created: [bindings.h2], nodes: 1 });
  assert.deepEqual(entries[4], { index: 4, op: "move", target: { id: bindings.h2, type: "text", text: "Adiós" }, parent: null });
  assert.deepEqual(entries[5], {
    index: 5,
    op: "replace",
    target: { id: bindings.h2, type: "text", text: "Adiós" },
    parent: null,
    created: [bindings.box],
    nodes: 1,
  });
  assert.equal(bindings.box, bindings.h2, "replace conserva el id");
  assert.equal(entries[6].op, "delete");
  assert.equal(entries[6].target?.id, "stat-1");
  assert.equal(entries[6].removed, statSize);
  const { summary } = describeBatch(doc, entries, bindings);
  assert.equal(summary.length, 7);
  assert.match(summary[6], /^borró /);
});

test("op desconocida menciona repeat", () => {
  assert.throws(() => applyOps(starterDocument(), [{ op: "clone", id: "x" } as unknown as Op]), /duplicate o repeat/);
});

test("el resumen cuenta los nodos insertados, no los que añaden ops posteriores", () => {
  const { doc, bindings, entries } = applyOps(starterDocument(), [
    { op: "insert", parent: null, as: "s", node: { type: "frame", name: "Sección", layout: "vertical" } },
    { op: "insert", parent: "@s", node: { type: "frame", name: "Tarjeta", children: [{ type: "text", text: "a" }] } },
  ]);
  const { summary } = describeBatch(doc, entries, bindings);
  assert.match(summary[0], /^insertó frame «Sección» \([a-z0-9]+\) en el canvas$/);
  assert.match(summary[1], /con 2 nodos/);
});

test("claves reservadas (__proto__, constructor, prototype) no contaminan Object.prototype", () => {
  const row: Op = {
    op: "insert",
    as: "p",
    node: { type: "frame", x: 5000, children: [{ type: "instance", ref: "jav-button", id: "i1" }] },
  };
  const attempts: Op[][] = [];
  for (const key of ["__proto__", "constructor", "prototype"]) {
    attempts.push(
      [row, { op: "duplicate", id: "@p", overrides: { [`i1/${key}`]: { text: "HACK", fill: "#ff0000" } } }],
      [row, { op: "repeat", id: "@p", items: [{ overrides: { [`i1/${key}`]: { text: "HACK", fill: "#ff0000" } } }] }],
      [row, { op: "duplicate", id: "@p", overrides: { [key]: { text: "HACK" } } }],
      [row, { op: "update", id: `i1/${key}`, props: { text: "HACK", fill: "#ff0000" } }],
      [row, { op: "update", id: "i1", props: { overrides: { [key]: { text: "HACK" } } } }],
      [{ ...row, node: { type: "frame", children: [{ type: "instance", ref: "jav-button", overrides: { [key]: { text: "HACK" } } }] } }],
      [{ op: "insert", node: { type: "rect", id: key } }],
      [{ op: "insert", as: key, node: { type: "rect" } }],
      [row, { op: "duplicate", id: "@p", as: key }],
    );
  }
  // JSON.parse crea `__proto__` como propiedad propia, igual que una petición real.
  attempts.push(JSON.parse('[{"op":"insert","as":"p","node":{"type":"frame","children":[{"type":"instance","ref":"jav-button","id":"i1"}]}},{"op":"duplicate","id":"@p","overrides":{"i1/__proto__":{"text":"HACK"}}}]'));
  attempts.push(JSON.parse('[{"op":"update","id":"cta","props":{"overrides":{"__proto__":{"text":"HACK"}}}}]'));
  for (const ops of attempts) {
    assert.throws(() => applyOps(starterDocument(), ops), /es un nombre reservado/, JSON.stringify(ops));
    assert.equal(({} as Record<string, unknown>).text, undefined, JSON.stringify(ops));
    assert.equal(({} as Record<string, unknown>).fill, undefined, JSON.stringify(ops));
  }
  assert.throws(
    () => applyOps(starterDocument(), [row, { op: "update", id: "i1/__proto__", props: { text: "HACK" } }]),
    { message: 'op[1]: "__proto__" es un nombre reservado: no se puede usar como id, alias, variable ni clave de overrides' },
  );
});

test("repeat y duplicate con destino dentro del original no anidan las copias", () => {
  const ops: Op[] = [
    { op: "insert", as: "box", node: { type: "frame", x: 5000, children: [{ type: "frame", as: "inner", children: [{ type: "text", text: "a" }] }] } },
  ];
  const rep = applyOps(starterDocument(), [...ops, { op: "repeat", id: "@box", parent: "@inner", items: [{}, {}, {}] }]);
  const inner = locate(rep.doc, rep.bindings.inner)!.node;
  assert.equal(inner.children!.length, 4, "texto original + 3 copias");
  for (const copy of inner.children!.slice(1)) {
    // Cada copia es la caja original (caja → inner → texto), sin copias previas dentro.
    assert.equal(copy.children![0].children!.length, 1);
  }
  const dup = applyOps(starterDocument(), [...ops, { op: "duplicate", id: "@box", parent: "@inner" }]);
  const dupInner = locate(dup.doc, dup.bindings.inner)!.node;
  assert.equal(dupInner.children!.length, 2);
  assert.equal(dupInner.children![1].children![0].children!.length, 1);
});
