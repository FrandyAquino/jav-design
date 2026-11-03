import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentHash,
  findUnit,
  ID_FIELDS,
  isLibraryPage,
  libraryLockProblem,
  LibraryError,
  libraryPageOf,
  libraryPages,
  libraryUnits,
  linkOf,
  MAX_SYNC_NODES,
  prefixIds,
  referencedVariables,
  repairLibraries,
  unitClosure,
  unitHash,
  unitHasher,
} from "../../../src/core/library/shared.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const LIB = "lib-abcdefghij";

/** Origen: icono (swap), botón con slot y propiedad de intercambio, tarjeta con instancia y conjunto de variantes. */
function sourceDoc(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Kit Marca",
    themes: [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }],
    variables: {
      base: { type: "color", value: "#111111" },
      "color.primary": { type: "color", value: "$base", axis: "modo", values: { oscuro: "#ffffff" } },
      ajena: { type: "color", value: "#222222" },
      fuente: { type: "string", value: "Marca Sans" },
    },
    fonts: { "f-aaaaaaaaaaaa": { family: "Marca Sans", weight: 400, style: "normal", format: "woff2", data: "AAAA" } },
    pages: [
      {
        id: "p1",
        name: "Componentes",
        children: [
          { id: "ico", type: "frame", name: "Icono", reusable: true, width: 16, height: 16 },
          { id: "ico2", type: "frame", name: "Ícono B", reusable: true, width: 16, height: 16 },
          {
            id: "btn",
            type: "frame",
            name: "Botón",
            reusable: true,
            fill: "$color.primary",
            componentProps: [{ id: "icon", name: "Icono", type: "swap", default: "ico", preferred: ["ico2"] }],
            children: [
              { id: "btn-label", type: "text", text: "OK", fontFamily: "$fuente", bind: { text: "label" } },
              { id: "btn-slot", type: "frame", slot: { suggested: ["ico"] } },
            ],
          },
          {
            id: "wrap",
            type: "frame",
            name: "Contenedor",
            children: [
              {
                id: "card",
                type: "frame",
                name: "Tarjeta",
                reusable: true,
                theme: { modo: "oscuro" },
                children: [
                  {
                    id: "card-btn",
                    type: "instance",
                    ref: "btn",
                    propValues: { icon: "ico2" },
                    overrides: { "btn-label": { text: "Ver" } },
                    children: [{ id: "card-slot-content", type: "rect", slotOf: "btn-slot" }],
                  },
                ],
              },
            ],
          },
          {
            id: "set",
            type: "frame",
            name: "Chip",
            variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md"] }] },
            children: [
              { id: "chip-sm", type: "frame", name: "sm", reusable: true, variant: { size: "sm" } },
              { id: "chip-md", type: "frame", name: "md", reusable: true, variant: { size: "md" } },
            ],
          },
        ],
      },
    ],
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  } as JavDocument;
}

/** Consumidor con una página de librería (copia de «btn» prefijada) y una instancia en una página normal. */
function consumerDoc(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "App",
    variables: {},
    libraries: [{ id: LIB, docId: "kit-marca", name: "Kit Marca", prefix: "labcd_", page: "libpage", variables: "keep", syncedAt: "2026-01-01T00:00:00.000Z" }],
    pages: [
      {
        id: "home",
        name: "Inicio",
        children: [
          { id: "screen", type: "frame", name: "Pantalla", children: [{ id: "use-1", type: "instance", ref: "labcd_btn" }] },
          { id: "solo", type: "rect", name: "Suelto" },
        ],
      },
      {
        id: "libpage",
        name: "Librería · Kit Marca",
        library: LIB,
        children: [
          {
            id: "labcd_btn",
            type: "frame",
            name: "Botón",
            reusable: true,
            locked: true,
            libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" },
            children: [{ id: "labcd_btn-label", type: "text", text: "OK" }],
          },
        ],
      },
    ],
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  } as JavDocument;
}

test("libraryUnits: sueltos y conjuntos en orden, fuera de páginas de librería", () => {
  const units = libraryUnits(sourceDoc());
  assert.deepEqual(
    units.map((u) => [u.id, u.kind, u.name]),
    [
      ["ico", "component", "Icono"],
      ["ico2", "component", "Ícono B"],
      ["btn", "component", "Botón"],
      ["card", "component", "Tarjeta"],
      ["set", "set", "Chip"],
    ],
  );
  assert.equal(units.find((u) => u.id === "set")?.variants, 2);
  assert.equal(units.find((u) => u.id === "btn")?.nodes, 3);
  assert.equal(units[0].page, "p1");
  // Las copias de una página de librería no se publican.
  assert.deepEqual(libraryUnits(consumerDoc()), []);
});

test("findUnit: por id, por nombre sin tildes ni mayúsculas; ambiguo o desconocido → null", () => {
  const doc = sourceDoc();
  assert.equal(findUnit(doc, "card")?.id, "card");
  assert.equal(findUnit(doc, "boton")?.id, "btn");
  assert.equal(findUnit(doc, "  ICONO b ")?.id, "ico2");
  assert.equal(findUnit(doc, "nada"), null);
  assert.equal(findUnit(doc, ""), null);
  doc.pages[0].children[1].name = "Icono";
  assert.equal(findUnit(doc, "icono"), null);
});

test("unitClosure: ref, intercambio (default, preferred, propValues), slot, conjunto entero, variables, ejes y fuentes", () => {
  const doc = sourceDoc();
  const card = unitClosure(doc, ["card"]);
  assert.deepEqual(card.roots.map((r) => r.id), ["ico", "ico2", "btn", "card"]);
  assert.ok(card.ids.has("btn-label") && card.ids.has("card-slot-content"));
  assert.deepEqual(card.variables, ["base", "color.primary", "fuente"]);
  assert.deepEqual(card.axes, ["modo"]);
  assert.deepEqual(card.fonts, ["f-aaaaaaaaaaaa"]);
  assert.equal(card.nodes, 2 + 3 + 3);
  const set = unitClosure(doc, ["set"]);
  assert.deepEqual(set.roots.map((r) => r.id), ["set"]);
  assert.deepEqual([...set.ids].sort(), ["chip-md", "chip-sm", "set"]);
  assert.deepEqual(set.variables, []);
  // Una instancia de una variante arrastra el conjunto entero.
  doc.pages[0].children[0].children = [{ id: "ico-chip", type: "instance", ref: "chip-md" }];
  assert.deepEqual(unitClosure(doc, ["ico"]).roots.map((r) => r.id), ["ico", "set"]);
  assert.throws(() => unitClosure(doc, ["btn-label"]), (e: unknown) => e instanceof LibraryError && /«btn-label» no es un componente/.test(e.message));
});

test("unitClosure: topes con su texto", () => {
  const doc = sourceDoc();
  const many: JavNode[] = Array.from({ length: MAX_SYNC_NODES }, (_, i) => ({ id: `n${i}`, type: "rect" }));
  doc.pages[0].children.push({ id: "big", type: "frame", reusable: true, children: many });
  assert.throws(() => unitClosure(doc, ["big"]), (e: unknown) => e instanceof LibraryError && e.message === "Demasiadas capas para copiar: máximo 5000 por acción");
  const img = sourceDoc();
  const src = "data:image/png;base64," + "A".repeat(8_000_001);
  img.pages[0].children.push({ id: "pic", type: "frame", reusable: true, children: [{ id: "i1", type: "image", src }, { id: "i2", type: "image", src }] });
  assert.throws(() => unitClosure(img, ["pic"]), (e: unknown) => e instanceof LibraryError && /Demasiadas imágenes para copiar/.test(e.message));
  assert.equal(unitClosure(sourceDoc(), ["btn"]).imageChars, 0);
  const vars = sourceDoc();
  const children: JavNode[] = [];
  for (let i = 0; i < 501; i++) {
    vars.variables[`v${i}`] = { type: "color", value: "#000000" };
    children.push({ id: `r${i}`, type: "rect", fill: `$v${i}` });
  }
  vars.pages[0].children.push({ id: "many", type: "frame", reusable: true, children });
  assert.throws(() => unitClosure(vars, ["many"]), (e: unknown) => e instanceof LibraryError && e.message === "Demasiadas variables para copiar: 501 (máximo 500 por acción)");
});

test("referencedVariables: solo las que existen, alias en cadena, sin ajenas", () => {
  const doc = sourceDoc();
  const nodes: JavNode[] = [{ id: "a", type: "rect", fill: "$color.primary", stroke: { color: "$nope", width: 1 } }];
  assert.deepEqual(referencedVariables(nodes, doc.variables), ["base", "color.primary"]);
  assert.deepEqual(referencedVariables([{ id: "t", type: "text", text: "$ajena es texto" }], doc.variables), []);
});

test("contentHash: FNV-1a 64 estable; unitHash cambia con el nodo y con una variable usada, no con una ajena", () => {
  assert.equal(contentHash(""), "cbf29ce484222325");
  assert.equal(contentHash("a"), "af63dc4c8601ec8c");
  assert.equal(contentHash("foobar"), "85944171f73967e8");
  assert.match(contentHash("ñ€😀"), /^[0-9a-f]{16}$/);
  const doc = sourceDoc();
  const h = unitHash(doc, "btn");
  assert.equal(unitHash(sourceDoc(), "btn"), h);
  doc.variables.ajena.value = "#333333";
  assert.equal(unitHash(doc, "btn"), h);
  doc.variables.base.value = "#444444";
  assert.notEqual(unitHash(doc, "btn"), h);
  const doc2 = sourceDoc();
  doc2.pages[0].children[2].children![0].text = "Otro";
  assert.notEqual(unitHash(doc2, "btn"), h);
});

test("unitHash cambia con la fuente y con la definición de los ejes del cierre, no con una fuente ajena", () => {
  const h = unitHash(sourceDoc(), "btn");
  const font = sourceDoc();
  font.fonts!["f-aaaaaaaaaaaa"]!.data = "BBBB";
  assert.notEqual(unitHash(font, "btn"), h, "contenido de la fuente");
  const weight = sourceDoc();
  weight.fonts!["f-aaaaaaaaaaaa"]!.weight = 700;
  assert.notEqual(unitHash(weight, "btn"), h, "metadatos de la fuente");
  const modes = sourceDoc();
  modes.themes![0]!.modes.push({ id: "alto", name: "Alto contraste" });
  assert.notEqual(unitHash(modes, "btn"), h, "modos del eje");
  const other = sourceDoc();
  other.fonts!["f-bbbbbbbbbbbb"] = { family: "Otra", weight: 400, style: "normal", format: "woff2", data: "CCCC" };
  other.themes!.push({ id: "densidad", name: "Densidad", modes: [{ id: "c", name: "Compacta" }] });
  assert.equal(unitHash(other, "btn"), h, "fuente y eje ajenos");
  assert.equal(unitHasher(sourceDoc())("btn"), h);
});

test("prefixIds: cada campo de ID_FIELDS y nada más", () => {
  assert.ok(ID_FIELDS.includes("id") && ID_FIELDS.includes("ref") && ID_FIELDS.includes("slotOf"));
  const doc = sourceDoc();
  const closure = unitClosure(doc, ["card"]);
  const btn = prefixIds(closure.roots.find((r) => r.id === "btn")!, "lzzzz_", closure.ids);
  assert.equal(btn.id, "lzzzz_btn");
  assert.deepEqual(btn.componentProps, [{ id: "icon", name: "Icono", type: "swap", default: "lzzzz_ico", preferred: ["lzzzz_ico2"] }]);
  assert.deepEqual(btn.children![0].bind, { text: "label" });
  assert.equal(btn.children![0].fontFamily, "$fuente");
  assert.deepEqual(btn.children![1].slot, { suggested: ["lzzzz_ico"] });
  const card = prefixIds(closure.roots.find((r) => r.id === "card")!, "lzzzz_", closure.ids);
  const inst = card.children![0];
  assert.equal(inst.id, "lzzzz_card-btn");
  assert.equal(inst.ref, "lzzzz_btn");
  assert.deepEqual(inst.propValues, { icon: "lzzzz_ico2" });
  assert.deepEqual(inst.overrides, { "lzzzz_btn-label": { text: "Ver" } });
  assert.equal(inst.children![0].slotOf, "lzzzz_btn-slot");
  assert.deepEqual(card.theme, { modo: "oscuro" });
  // Segmentos a/b y ref en override; ids fuera del cierre no cambian.
  const nested = prefixIds({ id: "x", type: "instance", ref: "out", overrides: { "a/b": { ref: "a" }, "zz": { visible: false } } }, "lq_", new Set(["x", "a", "b"]));
  assert.deepEqual(nested, { id: "lq_x", type: "instance", ref: "out", overrides: { "lq_a/lq_b": { ref: "lq_a" }, zz: { visible: false } } });
  const set = prefixIds(unitClosure(doc, ["set"]).roots[0], "lzzzz_", unitClosure(doc, ["set"]).ids);
  assert.deepEqual(set.children!.map((c) => [c.id, c.variant]), [["lzzzz_chip-sm", { size: "sm" }], ["lzzzz_chip-md", { size: "md" }]]);
  // El original queda intacto.
  assert.equal(doc.pages[0].children[2].id, "btn");
  assert.throws(() => prefixIds({ id: "y".repeat(125), type: "rect" }, "labcd_", new Set(["y".repeat(125)])), (e: unknown) => e instanceof LibraryError && /demasiado largo/.test(e.message));
});

test("páginas y vínculos: isLibraryPage, libraryPages, libraryPageOf, linkOf", () => {
  const doc = consumerDoc();
  assert.equal(isLibraryPage(doc.pages[0]), false);
  assert.equal(isLibraryPage(undefined), false);
  assert.deepEqual(libraryPages(doc).map((p) => p.id), ["libpage"]);
  assert.equal(libraryPageOf(doc, "labcd_btn-label")?.id, "libpage");
  assert.equal(libraryPageOf(doc, "use-1"), null);
  assert.equal(libraryPageOf(sourceDoc(), "btn"), null);
  assert.equal(linkOf(doc, LIB)?.prefix, "labcd_");
  assert.equal(linkOf(doc, "lib-zzzzzzzzzz"), null);
  assert.equal(linkOf(sourceDoc(), LIB), null);
});

const LOCK = "«Botón» es de la librería «Kit Marca»: edítalo en su documento de origen";
const PAGE_LOCK = "la página «Librería · Kit Marca» guarda la librería «Kit Marca»: no se puede cambiar a mano";
const lockOf = (doc: JavDocument, ops: unknown[]) => {
  const r = applyOpsUnchecked(doc, ops);
  return libraryLockProblem(doc, r.doc, r.marked, r.entries);
};

/** Aplica sin la comprobación de bloqueo para probar libraryLockProblem aislado: quita la marca y la repone. */
function applyOpsUnchecked(doc: JavDocument, ops: unknown[]) {
  const plain = structuredClone(doc);
  const page = plain.pages.find((p) => p.library);
  const lib = page?.library;
  if (page) delete page.library;
  const result = applyOps(plain, ops as Parameters<typeof applyOps>[1]);
  const marked = new Map<string, number>();
  for (const e of result.entries) {
    // Como `applyOps`: duplicar marca la copia, no el original.
    const source = e.op === "duplicate" || e.op === "repeat" ? undefined : e.target?.id;
    for (const id of [source, e.parent?.id, ...(e.created ?? [])]) if (id && !marked.has(id)) marked.set(id, e.index);
  }
  const after = result.doc.pages.find((p) => p.id === page?.id);
  if (after && lib) after.library = lib;
  return { doc: result.doc, marked, entries: result.entries };
}

test("libraryLockProblem: update, delete, move, insertar dentro y ops de página", () => {
  const doc = consumerDoc();
  assert.deepEqual(lockOf(doc, [{ op: "update", id: "labcd_btn", props: { name: "X" } }]), { opIndex: 0, message: "«X» es de la librería «Kit Marca»: edítalo en su documento de origen" });
  assert.deepEqual(lockOf(doc, [{ op: "update", id: "solo", props: { x: 1 } }, { op: "delete", id: "labcd_btn" }]), { opIndex: 1, message: LOCK });
  assert.equal(lockOf(doc, [{ op: "move", id: "solo", parent: "labcd_btn" }])?.opIndex, 0);
  assert.equal(lockOf(doc, [{ op: "move", id: "labcd_btn", page: "home" }])?.message, LOCK);
  assert.equal(lockOf(doc, [{ op: "insert", parent: "labcd_btn", node: { type: "rect" } }])?.opIndex, 0);
  assert.deepEqual(lockOf(doc, [{ op: "renamePage", page: "libpage", name: "Otra" }]), { opIndex: 0, message: PAGE_LOCK });
  assert.equal(lockOf(doc, [{ op: "deletePage", page: "libpage" }])?.message, PAGE_LOCK);
  assert.equal(lockOf(doc, [{ op: "updatePage", page: "libpage", props: { background: "#fff" } }])?.message, PAGE_LOCK);
  assert.equal(lockOf(doc, [{ op: "duplicatePage", page: "libpage" }])?.message, PAGE_LOCK);
  // Lo de las páginas normales no choca, ni editar instancias de copias.
  assert.equal(lockOf(doc, [{ op: "update", id: "use-1", props: { x: 3 } }]), null);
  assert.equal(lockOf(doc, [{ op: "duplicate", id: "labcd_btn", page: "home" }]), null);
});

test("libraryLockProblem: addPage que acaba con library", () => {
  const doc = consumerDoc();
  const r = applyOps(doc, [{ op: "addPage", name: "Nueva" }]);
  r.doc.pages.find((p) => p.name === "Nueva")!.library = LIB;
  assert.deepEqual(libraryLockProblem(doc, r.doc, new Map(), r.entries), { opIndex: 0, message: "la página «Nueva» guarda la librería «Kit Marca»: no se puede cambiar a mano" });
});

test("libraryLockProblem: 10 000 nodos < 50 ms", () => {
  const doc = consumerDoc();
  const lib = doc.pages[1].children[0];
  lib.children = Array.from({ length: 5000 }, (_, i) => ({ id: `labcd_n${i}`, type: "rect" as const }));
  doc.pages[0].children.push({ id: "big", type: "frame", children: Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, type: "rect" as const })) });
  const touched = new Map(Array.from({ length: 5000 }, (_, i) => [`m${i}`, 0]));
  const t = performance.now();
  assert.equal(libraryLockProblem(doc, doc, touched, []), null);
  assert.ok(performance.now() - t < 50, `tardó ${performance.now() - t} ms`);
  // Sin páginas de librería, coste cero.
  const plain = sourceDoc();
  assert.equal(libraryLockProblem(plain, plain, new Map([["btn", 0]]), []), null);
});

test("repairLibraries: descarta lo inválido y conserva lo estructural", () => {
  const doc = consumerDoc() as JavDocument & Record<string, unknown>;
  const good = doc.libraries![0];
  doc.library = { id: "malo", name: "X", publishedAt: "2026-01-01T00:00:00.000Z" };
  doc.libraries = [good, { ...good }, { ...good, id: "lib-zzzzzzzzzz", prefix: "BAD" }, { ...good, id: "lib-yyyyyyyyyy", prefix: "lyyyy_", page: "otra" }];
  doc.pages[0].library = "../etc";
  doc.pages[0].children[1].libraryRef = { lib: LIB, id: "x", hash: "0123456789abcdef" };
  doc.pages[0].children[0].children![0].overrides = { a: { libraryRef: { lib: LIB, id: "x", hash: "0123456789abcdef" } } as Record<string, unknown> };
  doc.pages[1].children[0].children![0].libraryRef = { lib: LIB, id: "x", hash: "0123456789abcdef" };
  const dropped: string[] = [];
  repairLibraries(doc, dropped);
  assert.equal(doc.library, undefined);
  assert.deepEqual(doc.libraries!.map((l) => l.id), [LIB, "lib-yyyyyyyyyy"]);
  assert.equal(doc.pages[0].library, undefined);
  assert.equal(doc.pages[0].children[1].libraryRef, undefined);
  assert.equal(doc.pages[0].children[0].children![0].overrides, undefined);
  assert.equal(doc.pages[1].children[0].children![0].libraryRef, undefined);
  // La raíz de la página de librería conserva su libraryRef; el vínculo sin página («otra») se conserva.
  assert.deepEqual(doc.pages[1].children[0].libraryRef, { lib: LIB, id: "btn", hash: "0123456789abcdef" });
  assert.deepEqual(dropped, [
    "library",
    `librería ${LIB}`,
    "librería lib-zzzzzzzzzz",
    "página home.library",
    "solo.libraryRef",
    "use-1/a.libraryRef",
    "labcd_btn-label.libraryRef",
  ].sort((a, b) => dropped.indexOf(a) - dropped.indexOf(b)));
  assert.equal(dropped.length, 7);
  // Tolerante con datos crudos.
  const raw = { pages: [null, { id: "p", children: [null, 3] }], libraries: "x" } as unknown as JavDocument;
  const d2: string[] = [];
  repairLibraries(raw, d2);
  assert.deepEqual(d2, ["libraries"]);
});
