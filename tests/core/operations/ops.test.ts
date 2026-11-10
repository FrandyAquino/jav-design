import assert from "node:assert/strict";
import { test } from "node:test";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { applyOps, MAX_CREATED_PER_BATCH, MAX_REPEAT, type Op } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const PAGE1 = { id: "page-1", name: "Página 1" };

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
  walk(doc.pages[0].children, (n) => {
    assert.ok(!seen.has(n.id), `id repetido ${n.id}`);
    seen.add(n.id);
  });
  assert.deepEqual(entries[1], {
    index: 1,
    op: "repeat",
    target: { id: bindings.t1, type: "frame", name: "Tarjeta testimonio" },
    parent: null,
    page: PAGE1,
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
  assert.deepEqual(entries[0], { index: 0, op: "insert", parent: stats, page: PAGE1, created: [bindings.h], nodes: 1 });
  assert.deepEqual(entries[1], { index: 1, op: "update", target: { id: bindings.h, type: "text", text: "Adiós" }, page: PAGE1, keys: ["text", "color"] });
  assert.equal(entries[2].op, "update");
  assert.equal(entries[2].target?.id, "cta");
  assert.equal(entries[2].child, "btn-label");
  assert.deepEqual(entries[3], { index: 3, op: "duplicate", target: { id: bindings.h, type: "text", text: "Adiós" }, parent: stats, page: PAGE1, created: [bindings.h2], nodes: 1 });
  assert.deepEqual(entries[4], { index: 4, op: "move", target: { id: bindings.h2, type: "text", text: "Adiós" }, parent: null, page: PAGE1 });
  assert.deepEqual(entries[5], {
    index: 5,
    op: "replace",
    target: { id: bindings.h2, type: "text", text: "Adiós" },
    parent: null,
    page: PAGE1,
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
  assert.throws(() => applyOps(starterDocument(), [{ op: "clone", id: "x" } as unknown as Op]), /operación desconocida "clone".*\brepeat\b.*\bsetInstance\b/);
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

// ---------- Páginas ----------

/** Documento de dos páginas: «Componentes» (un componente) y «Pantallas» (una instancia suya). */
function twoPages(): JavDocument {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Páginas",
    variables: {},
    pages: [
      {
        id: "p-comp",
        name: "Componentes",
        children: [
          { id: "btn", type: "frame", name: "Botón", reusable: true, children: [{ id: "btn-label", type: "text", text: "OK" }] },
          { id: "tag", type: "frame", name: "Etiqueta", reusable: true, children: [] },
          { id: "box", type: "frame", name: "Caja", children: [] },
        ],
      },
      {
        id: "p-screens",
        name: "Pantallas",
        children: [
          {
            id: "home",
            type: "frame",
            name: "Inicio",
            children: [
              { id: "home-btn", type: "instance", ref: "btn" },
              { id: "card-1", type: "frame", name: "Tarjeta", children: [{ id: "card-1-t", type: "text", text: "Hola" }] },
            ],
          },
        ],
      },
    ],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  };
}

const ids = (nodes: JavNode[]) => nodes.map((n) => n.id);

test("componente en «Componentes» e instancia en «Pantallas» en el mismo lote", () => {
  const { doc, bindings, entries } = applyOps(
    twoPages(),
    [
      { op: "insert", page: "Componentes", as: "card", node: { id: "card-comp", type: "frame", name: "Card", reusable: true, children: [{ type: "text", text: "x" }] } },
      { op: "insert", node: { type: "instance", ref: "card-comp" }, as: "i" },
    ],
    { page: "pantallas" },
  );
  assert.equal(locate(doc, bindings.card)!.page.id, "p-comp");
  const inst = locate(doc, bindings.i)!;
  assert.equal(inst.page.id, "p-screens", "opts.page (por nombre, sin mayúsculas) es la página por defecto");
  assert.equal(inst.node.ref, bindings.card);
  assert.deepEqual(entries[0].page, { id: "p-comp", name: "Componentes" });
  assert.deepEqual(entries[1].page, { id: "p-screens", name: "Pantallas" });
  // Sin opts.page, la primera.
  const first = applyOps(twoPages(), [{ op: "insert", node: { type: "rect" }, as: "r" }]);
  assert.equal(locate(first.doc, first.bindings.r)!.page.id, "p-comp");
  // Por id.
  const byId = applyOps(twoPages(), [{ op: "insert", node: { type: "rect" }, as: "r" }], { page: "p-screens" });
  assert.equal(locate(byId.doc, byId.bindings.r)!.page.id, "p-screens");
  assert.deepEqual(first.pages, [], "las ops de nodo no tocan BatchResult.pages");
});

test("opts.page inexistente: error sin prefijo op[n]", () => {
  assert.throws(() => applyOps(twoPages(), [{ op: "insert", node: { type: "rect" } }], { page: "Nada" }), {
    message: 'página "Nada" no existe; usa el id o el nombre que da jav_get_state',
  });
});

test("addPage, renamePage, movePage y @alias de página", () => {
  const { doc, bindings, entries, pages } = applyOps(twoPages(), [
    { op: "addPage", name: "  Flujos  ", index: 0, as: "f" },
    { op: "renamePage", page: "@f", name: "Sistema" },
    { op: "insert", page: "@f", node: { type: "rect" }, as: "r" },
    { op: "movePage", page: "PANTALLAS", index: 0 },
    { op: "addPage", name: "Borrador" },
  ]);
  const f = bindings.f;
  assert.deepEqual(
    doc.pages.map((p) => p.name),
    ["Pantallas", "Sistema", "Componentes", "Borrador"],
  );
  assert.equal(locate(doc, bindings.r)!.page.id, f);
  assert.ok(!["p-comp", "p-screens"].includes(f));
  const borrador = doc.pages[3].id;
  assert.deepEqual(pages, [f, "p-screens", borrador]);
  assert.deepEqual(entries[0], { index: 0, op: "addPage", page: { id: f, name: "Flujos" } });
  assert.deepEqual(entries[1], { index: 1, op: "renamePage", page: { id: f, name: "Flujos" }, name: "Sistema" });
  assert.deepEqual(entries[3], { index: 3, op: "movePage", page: { id: "p-screens", name: "Pantallas" }, position: 0 });
  // movePage fuera de rango va al final.
  const end = applyOps(twoPages(), [{ op: "movePage", page: "p-comp", index: 99 }]);
  assert.deepEqual(ids(end.doc.pages as unknown as JavNode[]), ["p-screens", "p-comp"]);
  assert.equal(end.entries[0].position, 1);
  assert.throws(() => applyOps(twoPages(), [{ op: "movePage", page: "p-comp" } as unknown as Op]), /op\[0\]: movePage necesita "index"/);
  // Renombrar a su propio nombre con otras mayúsculas vale.
  const self = applyOps(twoPages(), [{ op: "renamePage", page: "Pantallas", name: "pantallas" }]);
  assert.equal(self.doc.pages[1].name, "pantallas");
  // Un id de página no se puede reutilizar como id de nodo.
  assert.throws(() => applyOps(twoPages(), [{ op: "insert", node: { type: "rect", id: "p-comp" } }]), /el id "p-comp" ya existe/);
});

test("errores de página con el texto exacto de A2", () => {
  const cases: [Op[], string][] = [
    [[{ op: "renamePage", page: "Nada", name: "X" }], 'op[0]: página "Nada" no existe; usa el id o el nombre que da jav_get_state'],
    [[{ op: "insert", page: "@nope", node: { type: "rect" } }], 'op[0]: página "@nope" no existe; usa el id o el nombre que da jav_get_state'],
    [[{ op: "addPage", name: "componentes" }], "op[0]: ya existe una página «componentes»; usa otro nombre"],
    [[{ op: "addPage", name: "   " }], "op[0]: el nombre de la página no puede estar vacío"],
    [[{ op: "addPage", name: "x".repeat(61) }], "op[0]: el nombre de la página admite como máximo 60 caracteres"],
    [[{ op: "addPage", name: "@a" }], "op[0]: el nombre de la página no puede empezar por @ ni ser *"],
    [[{ op: "addPage", name: "*" }], "op[0]: el nombre de la página no puede empezar por @ ni ser *"],
    [[{ op: "addPage", name: "a<b>" }], "op[0]: el nombre de la página no admite saltos de línea ni los caracteres < > { } ` \\"],
    [[{ op: "renamePage", page: "Pantallas", name: "a\nb" }], "op[0]: el nombre de la página no admite saltos de línea ni los caracteres < > { } ` \\"],
    [[{ op: "duplicatePage", page: "Pantallas", name: "Componentes" }], "op[0]: ya existe una página «Componentes»; usa otro nombre"],
    [[{ op: "deletePage", page: "Componentes" }, { op: "deletePage", page: "Pantallas" }], "op[1]: un documento necesita al menos una página"],
    [[{ op: "insert", parent: "home", page: "Componentes", node: { type: "rect" } }], 'op[0]: "home" está en la página «Pantallas», no en «Componentes»'],
    [[{ op: "move", id: "box", parent: "home", page: "p-comp" }], 'op[0]: "home" está en la página «Pantallas», no en «Componentes»'],
    [[{ op: "duplicate", id: "box", parent: "home", page: "Componentes" }], 'op[0]: "home" está en la página «Pantallas», no en «Componentes»'],
    [[{ op: "repeat", id: "box", parent: "home", page: "Componentes", items: [{}] }], 'op[0]: "home" está en la página «Pantallas», no en «Componentes»'],
  ];
  for (const [ops, message] of cases) assert.throws(() => applyOps(twoPages(), ops), { message }, JSON.stringify(ops));
  // Borrar la única página.
  const single = applyOps(twoPages(), [{ op: "deletePage", page: "Pantallas" }]).doc;
  assert.throws(() => applyOps(single, [{ op: "deletePage", page: "Componentes" }]), { message: "op[0]: un documento necesita al menos una página" });
  // Un insert a la página por defecto borrada en el mismo lote falla.
  assert.throws(
    () => applyOps(twoPages(), [{ op: "deletePage", page: "Componentes" }, { op: "insert", node: { type: "rect" } }]),
    { message: 'op[1]: página "p-comp" no existe; usa el id o el nombre que da jav_get_state' },
  );
});

test("la página 51 es error", () => {
  const ops: Op[] = Array.from({ length: 38 }, (_, i) => ({ op: "addPage", name: `P${i}` }));
  const at40 = applyOps(twoPages(), ops).doc; // 40 páginas
  const ten = applyOps(at40, Array.from({ length: 10 }, (_, i) => ({ op: "addPage", name: `Q${i}` }) as Op)).doc;
  assert.equal(ten.pages.length, 50);
  assert.throws(() => applyOps(ten, [{ op: "addPage", name: "Otra" }]), { message: "op[0]: máximo 50 páginas por documento" });
  assert.throws(() => applyOps(ten, [{ op: "duplicatePage", page: "Pantallas" }]), { message: "op[0]: máximo 50 páginas por documento" });
});

test("move entre páginas y move sin page ni parent se queda en su página", () => {
  const { doc, entries } = applyOps(twoPages(), [
    { op: "move", id: "card-1", page: "Componentes", index: 0 },
    { op: "move", id: "home-btn" },
    { op: "move", id: "btn", parent: "root", index: 0 },
  ]);
  assert.deepEqual(ids(doc.pages[0].children), ["btn", "card-1", "tag", "box"]);
  assert.equal(locate(doc, "card-1")!.page.id, "p-comp");
  const hb = locate(doc, "home-btn")!;
  assert.equal(hb.page.id, "p-screens", "sin page ni parent: raíz de su página");
  assert.equal(hb.parent, null);
  assert.equal(locate(doc, "btn")!.page.id, "p-comp");
  assert.deepEqual(entries[0].page, { id: "p-comp", name: "Componentes" });
  assert.deepEqual(entries[1].page, { id: "p-screens", name: "Pantallas" });
  // Mover a un padre de otra página sin `page` sí vale.
  const across = applyOps(twoPages(), [{ op: "move", id: "box", parent: "home" }]);
  assert.equal(locate(across.doc, "box")!.page.id, "p-screens");
  // Con parent y page de la misma página vale.
  const same = applyOps(twoPages(), [{ op: "move", id: "box", parent: "home", page: "Pantallas" }]);
  assert.equal(locate(same.doc, "box")!.parent!.id, "home");
});

test("duplicate y repeat con page van a la raíz de esa página; sin page junto al original", () => {
  const { doc, bindings } = applyOps(twoPages(), [
    { op: "duplicate", id: "card-1", page: "Componentes", as: "d" },
    { op: "repeat", id: "card-1", page: "Componentes", index: 0, items: [{ as: "r" }] },
    { op: "duplicate", id: "card-1", as: "near" },
  ]);
  assert.equal(locate(doc, bindings.d)!.page.id, "p-comp");
  assert.equal(locate(doc, bindings.d)!.parent, null);
  assert.equal(doc.pages[0].children[0].id, bindings.r);
  const near = locate(doc, bindings.near)!;
  assert.equal(near.page.id, "p-screens");
  assert.equal(near.parent!.id, "home");
});

test("borrar una página con componentes usados en otras avisa y el lote se aplica", () => {
  const { doc, warnings, entries, pages } = applyOps(twoPages(), [{ op: "deletePage", page: "Componentes" }]);
  assert.deepEqual(ids(doc.pages as unknown as JavNode[]), ["p-screens"]);
  assert.deepEqual(warnings, ["op[0] · se borró la página «Componentes» con 1 componente usado en otras páginas; sus instancias quedan vacías"]);
  assert.deepEqual(entries[0], { index: 0, op: "deletePage", page: { id: "p-comp", name: "Componentes" }, removed: 4 });
  assert.deepEqual(pages, ["p-comp"]);
  // Dos componentes usados → plural; una página sin componentes usados no avisa.
  const withTag = applyOps(twoPages(), [{ op: "insert", page: "Pantallas", node: { type: "instance", ref: "tag" } }]).doc;
  const two = applyOps(withTag, [{ op: "deletePage", page: "Componentes" }]);
  assert.match(two.warnings[0], /^op\[0\] · se borró la página «Componentes» con 2 componentes usados en otras páginas; sus instancias quedan vacías$/);
  assert.deepEqual(applyOps(twoPages(), [{ op: "deletePage", page: "Pantallas" }]).warnings, []);
  // Una instancia creada en el lote que apunta a un componente borrado sí es error.
  assert.throws(
    () => applyOps(twoPages(), [{ op: "insert", page: "Pantallas", node: { type: "instance", ref: "tag" } }, { op: "deletePage", page: "Componentes" }]),
    { message: 'op[0]: componente "tag" no existe' },
  );
});

test("duplicatePage: ids nuevos, reusable fuera, instancias a los originales", () => {
  const source = twoPages();
  const { doc, bindings, warnings, entries, pages, changed } = applyOps(source, [
    { op: "duplicatePage", page: "Componentes", as: "c2" },
    { op: "duplicatePage", page: "Pantallas", name: "Pantallas v2", as: "v2" },
    { op: "duplicatePage", page: "Componentes" },
    { op: "insert", page: "@v2", node: { type: "rect" }, as: "r" },
  ]);
  assert.deepEqual(
    doc.pages.map((p) => p.name),
    ["Componentes", "Componentes (copia 2)", "Componentes (copia)", "Pantallas", "Pantallas v2"],
  );
  const copy = doc.pages.find((p) => p.id === bindings.c2)!;
  assert.equal(copy.name, "Componentes (copia)");
  const original = new Set<string>();
  for (const p of source.pages) {
    original.add(p.id);
    walk(p.children, (n) => {
      original.add(n.id);
    });
  }
  walk(copy.children, (n) => {
    assert.ok(!original.has(n.id), `id copiado ${n.id}`);
    assert.equal(n.reusable, undefined, "los componentes copiados pierden reusable");
  });
  assert.equal(copy.children.length, 3);
  // Los originales siguen siendo componentes.
  assert.equal(locate(doc, "btn")!.node.reusable, true);
  // La instancia copiada apunta al original.
  const v2 = doc.pages.find((p) => p.id === bindings.v2)!;
  assert.equal(v2.children[0].children![0].type, "instance");
  assert.equal(v2.children[0].children![0].ref, "btn");
  assert.notEqual(v2.children[0].id, "home");
  assert.equal(locate(doc, bindings.r)!.page.id, bindings.v2, "@alias de la página duplicada");
  // Ids únicos en todo el documento.
  const seen = new Set<string>();
  for (const p of doc.pages) {
    assert.ok(!seen.has(p.id));
    seen.add(p.id);
    walk(p.children, (n) => {
      assert.ok(!seen.has(n.id), `id repetido ${n.id}`);
      seen.add(n.id);
    });
  }
  assert.deepEqual(warnings, [
    "op[0] · los componentes de «Componentes» se copiaron como frames normales; las instancias siguen apuntando a los originales",
    "op[2] · los componentes de «Componentes» se copiaron como frames normales; las instancias siguen apuntando a los originales",
  ]);
  assert.deepEqual(entries[0], { index: 0, op: "duplicatePage", page: { id: "p-comp", name: "Componentes" }, copy: { id: bindings.c2, name: "Componentes (copia)" }, nodes: 4 });
  assert.equal(entries[1].nodes, 4);
  assert.deepEqual(pages.slice(0, 2), [bindings.c2, bindings.v2]);
  assert.ok(changed.includes(v2.children[0].id));
  assert.deepEqual(source, twoPages(), "el original no cambia");
});

test("atomicidad: un error tras ops de página no aplica nada", () => {
  const original = twoPages();
  const before = JSON.stringify(original);
  assert.throws(
    () =>
      applyOps(original, [
        { op: "addPage", name: "Nueva", as: "n" },
        { op: "renamePage", page: "Componentes", name: "Sistema" },
        { op: "movePage", page: "Pantallas", index: 0 },
        { op: "duplicatePage", page: "Pantallas" },
        { op: "deletePage", page: "@n" },
        { op: "move", id: "card-1", page: "Sistema" },
        { op: "update", id: "nada", props: { fill: "#000" } },
      ]),
    /^Error: op\[6\]: nodo "nada" no existe$/,
  );
  assert.equal(JSON.stringify(original), before);
});

test("claves reservadas como alias de página", () => {
  assert.throws(() => applyOps(twoPages(), [{ op: "addPage", name: "X", as: "__proto__" }]), /es un nombre reservado/);
  assert.throws(() => applyOps(twoPages(), [{ op: "insert", page: "@constructor", node: { type: "rect" } }]), /es un nombre reservado/);
  assert.throws(() => applyOps(twoPages(), [{ op: "addPage", name: "__proto__" }, { op: "insert", page: "@__proto__", node: { type: "rect" } }]), /es un nombre reservado/);
});

test("op desconocida menciona las ops de página", () => {
  assert.throws(() => applyOps(twoPages(), [{ op: "clonePage", page: "x" } as unknown as Op]), /addPage, renamePage, updatePage, movePage, duplicatePage, deletePage/);
});

test("updatePage cambia y quita el fondo, valida el color y lo copia al duplicar", () => {
  const start = starterDocument();
  const page = start.pages[0]!.id;
  const { doc, entries, bindings } = applyOps(start, [{ op: "updatePage", page, props: { background: "$jav.surface" } }]);
  assert.equal(doc.pages[0]!.background, "$jav.surface");
  assert.match(describeBatch(doc, entries, bindings).summary[0]!, /fondo de la página/);
  const copy = applyOps(doc, [{ op: "duplicatePage", page }]).doc;
  assert.equal(copy.pages[1]!.background, "$jav.surface");
  assert.equal(applyOps(doc, [{ op: "updatePage", page, props: { background: null } }]).doc.pages[0]!.background, undefined);
  assert.throws(() => applyOps(start, [{ op: "updatePage", page, props: { background: "url(x)" } }]), /background/);
  assert.throws(() => applyOps(start, [{ op: "updatePage", page, props: { name: "Otra" } }]), /renamePage/);
});

const MODO_AXIS = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };
const themedDoc = (): JavDocument => ({ ...starterDocument(), themes: [structuredClone(MODO_AXIS)] });

test("theme: update válido, null lo quita y vale en overrides de instancias", () => {
  const first = applyOps(themedDoc(), [
    { op: "update", id: "jav-dashboard", props: { theme: { modo: "oscuro" } } },
    { op: "insert", parent: "jav-dashboard", node: { id: "tema-inst", type: "instance", ref: "jav-button", theme: { modo: "claro" } } },
    { op: "update", id: "tema-inst/btn-label", props: { theme: { modo: "oscuro" } } },
  ]).doc;
  assert.deepEqual(locate(first, "jav-dashboard")?.node.theme, { modo: "oscuro" });
  assert.deepEqual(locate(first, "tema-inst")?.node.overrides, { "btn-label": { theme: { modo: "oscuro" } } });
  const cleared = applyOps(first, [{ op: "update", id: "jav-dashboard", props: { theme: null } }]).doc;
  assert.equal(locate(cleared, "jav-dashboard")?.node.theme, undefined);
});

test("theme: eje o modo inexistente y documento sin temas fallan con su mensaje", () => {
  assert.throws(
    () => applyOps(themedDoc(), [{ op: "update", id: "jav-dashboard", props: { theme: { modo: "sepia" } } }]),
    /^Error: op\[0\]: theme\.modo: el modo "sepia" no existe en «Modo» \(modos: claro, oscuro\)$/,
  );
  assert.throws(
    () => applyOps(themedDoc(), [{ op: "insert", node: { type: "frame", theme: { tam: "movil" } } }]),
    /op\[0\]: theme: el eje "tam" no existe; ejes: modo/,
  );
  const plain = starterDocument();
  delete plain.themes;
  assert.throws(
    () => applyOps(plain, [
      { op: "insert", node: { type: "frame", name: "ok" } },
      { op: "duplicate", id: "jav-dashboard", props: { theme: { modo: "oscuro" } } },
    ]),
    /op\[1\]: theme: el documento no tiene temas; créalos con jav_set_variables \(themes\)/,
  );
  assert.throws(
    () => applyOps(themedDoc(), [{ op: "update", id: "jav-dashboard", props: { theme: { Modo: "oscuro" } } }]),
    /op\[0\]/,
  );
});

test("no avisa de iconos que se borraron en el mismo lote", () => {
  const result = applyOps(starterDocument(), [
    { op: "insert", as: "gone", node: { type: "icon", icon: "no-existe", iconSet: "material" } },
    { op: "delete", id: "@gone" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("update sobre instancia/hijo: lo que no va en un override se rechaza y el documento sigue siendo válido", () => {
  const base = applyOps(starterDocument(), [
    { op: "insert", node: { type: "frame", id: "cmp", reusable: true, children: [{ type: "text", id: "lbl", text: "Hola" }] } },
    { op: "insert", node: { type: "instance", id: "ins", ref: "cmp" } },
  ]).doc;
  for (const [key, value] of [["export", { format: "png", scale: 1 }], ["variant", { talla: "s" }], ["note", true], ["layoutGrid", { count: 12, gutter: 20, margin: 24 }], ["bind", { text: "x" }], ["slotOf", "s"]] as const) {
    assert.throws(() => applyOps(base, [{ op: "update", id: "ins/lbl", props: { [key]: value } }]), new RegExp(`"${key}" no se cambia dentro de una instancia`), key);
  }
  const wrapped = applyOps(base, [{ op: "insert", node: { type: "frame", id: "wrap", children: [{ type: "instance", id: "ins2", ref: "cmp" }] } }]).doc;
  assert.throws(() => applyOps(wrapped, [{ op: "duplicate", id: "wrap", overrides: { "ins2/lbl": { bind: { text: "x" } } } }]), /"bind" no se cambia dentro de una instancia/);
  assert.doesNotThrow(() => applyOps(base, [{ op: "update", id: "ins/lbl", props: { export: null } }]), "quitar sigue valiendo");
  const ok = applyOps(base, [{ op: "update", id: "ins/lbl", props: { text: "Adiós" } }]).doc;
  assert.doesNotThrow(() => validateDocument(structuredClone(ok)));
});
