import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_PAGES,
  allRoots,
  copyPageName,
  migrateDocument,
  nextPageName,
  pageById,
  pageNameError,
  pageOf,
  resolvePage,
} from "../../../src/core/model/pages.ts";
import { isSafePageName } from "../../../src/core/model/safe.ts";
import { JavValidationError, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { collectIds, components, locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../../src/core/model/types.ts";

const meta = { createdWith: "Jav Design" as const, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };

function v1(children: JavNode[]) {
  return { format: "jav", version: 1, name: "Viejo", variables: {}, children, meta } as Record<string, unknown>;
}

function v2(pages: JavPage[]): JavDocument {
  return { format: "jav", version: 2, name: "Nuevo", variables: {}, pages, meta };
}

const twoPages = () =>
  v2([
    {
      id: "page-1",
      name: "Componentes",
      children: [
        {
          id: "btn",
          type: "frame",
          reusable: true,
          children: [{ id: "btn-label", type: "text", text: "Hola" }],
        },
      ],
    },
    {
      id: "pantallas",
      name: "Pantallas",
      children: [
        {
          id: "screen",
          type: "frame",
          children: [{ id: "cta", type: "instance", ref: "btn" }],
        },
      ],
    },
  ]);

test("migrateDocument: v1 → v2 con una página «Página 1» e id page-1", () => {
  const raw = v1([{ id: "a", type: "rect" }]);
  migrateDocument(raw);
  assert.equal(raw.version, 2);
  assert.equal(Object.hasOwn(raw, "children"), false);
  assert.deepEqual(raw.pages, [{ id: "page-1", name: "Página 1", children: [{ id: "a", type: "rect" }] }]);
  // Mismo orden de claves, con pages donde estaba children.
  assert.deepEqual(Object.keys(raw), ["format", "version", "name", "variables", "pages", "meta"]);
});

test("migrateDocument: si un nodo usa page-1 el id es page-2", () => {
  const raw = v1([{ id: "page-1", type: "frame", children: [{ id: "x", type: "rect" }] }]);
  migrateDocument(raw);
  assert.equal((raw.pages as JavPage[])[0].id, "page-2");
  const nested = v1([{ id: "f", type: "frame", children: [{ id: "page-1", type: "rect" }, { id: "page-2", type: "rect" }] }]);
  migrateDocument(nested);
  assert.equal((nested.pages as JavPage[])[0].id, "page-3");
});

test("migrateDocument es idempotente y no toca un v2 ni basura", () => {
  const raw = v1([{ id: "a", type: "rect" }]);
  migrateDocument(raw);
  const once = structuredClone(raw);
  migrateDocument(raw);
  assert.deepEqual(raw, once);
  const doc = twoPages();
  const before = structuredClone(doc);
  migrateDocument(doc);
  assert.deepEqual(doc, before);
  for (const junk of [null, 1, "x", [], {}]) assert.doesNotThrow(() => migrateDocument(junk));
});

test("validateDocument migra un v1 y deja un v2 con la misma forma", () => {
  const doc = validateDocument(v1([{ id: "a", type: "rect", fill: "#ff0000" }]));
  assert.equal(doc.version, 2);
  assert.equal(doc.pages[0].name, "Página 1");
  assert.equal(doc.pages[0].children[0].id, "a");

  const fresh = twoPages();
  const before = structuredClone(fresh);
  assert.equal(validateDocument(fresh), fresh);
  assert.deepEqual(fresh, before);
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), before);
});

test("validateDocument: reglas de páginas", () => {
  const bad = (mutate: (d: JavDocument) => void, re: RegExp) => {
    const d = twoPages();
    mutate(d);
    assert.throws(() => validateDocument(d, "x.jav"), (e: unknown) => e instanceof JavValidationError && re.test(e.message));
  };
  bad((d) => (d.pages = []), /al menos una página/);
  bad((d) => (d.pages = Array.from({ length: MAX_PAGES + 1 }, (_, i) => ({ id: `p${i}`, name: `P ${i}`, children: [] }))), /máximo 50 páginas/);
  bad((d) => (d.pages[1].id = "mal id"), /x\.jav\.pages\[1\]: id de página inválido/);
  bad((d) => (d.pages[1].id = "__proto__"), /reservado/);
  bad((d) => (d.pages[1].id = "page-1"), /se repite/);
  bad((d) => (d.pages[1].id = "btn"), /ya lo usa un nodo/);
  bad((d) => (d.pages[1].name = "componentes"), /x\.jav\.pages\[1\]\.name: ya existe una página «componentes»/);
  bad((d) => (d.pages[1].name = "  "), /nombre de página inválido/);
  bad((d) => (d.pages[1].name = "</title><script>"), /nombre de página inválido/);
  bad((d) => (d.pages[1].name = "@alias"), /nombre de página inválido/);
  bad((d) => (d.pages[1].name = "*"), /nombre de página inválido/);
  bad((d) => (d.pages[1].name = "a\nb"), /nombre de página inválido/);
  bad((d) => (d.pages[1].name = "x".repeat(61)), /nombre de página inválido/);
  bad((d) => ((d.pages[1] as unknown as Record<string, unknown>).children = "no"), /pages\[1\]\.children: debe ser una lista/);
  bad((d) => ((d as unknown as Record<string, unknown>).children = []), /no puede tener "children"/);
  bad((d) => (d.pages[1].children[0].fill = "url(x)"), /x\.jav\.pages\[1\]\.children\[0\]\.fill/);
});

test("repairDocument migra y arregla nombres inválidos o repetidos", () => {
  const legacy = v1([{ id: "a", type: "rect", fill: "url(x)" }]);
  const droppedLegacy = repairDocument(legacy as never);
  assert.deepEqual(droppedLegacy, ["a.fill"]);
  validateDocument(legacy);

  const d = twoPages();
  d.pages.push(
    { id: "p3", name: "<b>mal</b>", children: [] },
    { id: "p4", name: "PANTALLAS", children: [] },
    { id: "p5", name: "", children: [] },
    { id: "page-1", name: "Otra", children: [] },
  );
  const dropped = repairDocument(d);
  assert.deepEqual(
    d.pages.map((p) => [p.id, p.name]),
    [
      ["page-1", "Componentes"],
      ["pantallas", "Pantallas"],
      ["p3", "Página 1"],
      ["p4", "PANTALLAS 2"],
      ["p5", "Página 2"],
      ["page-2", "Otra"],
    ],
  );
  assert.deepEqual(dropped, ["página page-1.id", "página p3.name", "página p4.name", "página p5.name"]);
  validateDocument(d);
});

test("isSafePageName y pageNameError", () => {
  for (const ok of ["Componentes", "  Pantallas  ", "Flujo 2 · móvil", "x".repeat(60), "a@b", "**"]) assert.ok(isSafePageName(ok), ok);
  for (const bad of ["", "   ", "x".repeat(61), "@a", "*", " * ", "a\nb", "a\tb", "a\u2028b", "<", ">", "{", "}", "`", "\\"]) {
    assert.ok(!isSafePageName(bad), JSON.stringify(bad));
  }
  const d = twoPages();
  assert.equal(pageNameError("Nueva", d), null);
  assert.equal(pageNameError("  ", d), "el nombre de la página no puede estar vacío");
  assert.equal(pageNameError("x".repeat(61), d), "el nombre de la página admite como máximo 60 caracteres");
  assert.equal(pageNameError("@x", d), "el nombre de la página no puede empezar por @ ni ser *");
  assert.equal(pageNameError("*", d), "el nombre de la página no puede empezar por @ ni ser *");
  assert.equal(pageNameError("a{b}", d), "el nombre de la página no admite saltos de línea ni los caracteres < > { } ` \\");
  assert.equal(pageNameError(" pantallas ", d), "ya existe una página «pantallas»; usa otro nombre");
  // Renombrar una página a su propio nombre (con otras mayúsculas) es válido.
  assert.equal(pageNameError("PANTALLAS", d, "pantallas"), null);
});

test("resolvePage: @alias → id → nombre sin mayúsculas", () => {
  const d = twoPages();
  d.pages.push({ id: "Componentes", name: "Raro", children: [] });
  assert.equal(resolvePage(d, "@p", { p: "pantallas" })?.name, "Pantallas");
  assert.equal(resolvePage(d, "@nada", { p: "pantallas" }), undefined);
  assert.equal(resolvePage(d, "@btn", { btn: "btn" }), undefined, "un alias de nodo no es una página");
  assert.equal(resolvePage(d, "@toString", {}), undefined);
  assert.equal(resolvePage(d, "pantallas")?.id, "pantallas");
  // El id gana al nombre.
  assert.equal(resolvePage(d, "Componentes")?.name, "Raro");
  assert.equal(resolvePage(d, "  componentes ")?.id, "page-1");
  assert.equal(resolvePage(d, "PANTALLAS")?.id, "pantallas");
  assert.equal(resolvePage(d, "no existe"), undefined);
  assert.equal(pageById(d, "page-1")?.name, "Componentes");
});

test("pageOf admite instancia/hijo y allRoots junta todas las páginas", () => {
  const d = twoPages();
  assert.equal(pageOf(d, "btn-label")?.id, "page-1");
  assert.equal(pageOf(d, "cta")?.id, "pantallas");
  assert.equal(pageOf(d, "cta/btn-label")?.id, "pantallas");
  assert.equal(pageOf(d, "nada"), undefined);
  assert.equal(pageOf(d, ""), undefined);
  assert.deepEqual(allRoots(d).map((n) => n.id), ["btn", "screen"]);
});

test("locate encuentra nodos de la página 2 y devuelve su página", () => {
  const d = twoPages();
  const hit = locate(d, "cta")!;
  assert.equal(hit.page.id, "pantallas");
  assert.equal(hit.parent?.id, "screen");
  assert.equal(hit.index, 0);
  const root = locate(d, "screen")!;
  assert.equal(root.parent, null);
  assert.equal(root.siblings, d.pages[1].children);
  assert.equal(locate(d, "page-1"), null, "una página no es un nodo");
});

test("collectIds incluye los ids de página y components recorre todas", () => {
  const d = twoPages();
  d.pages[1].children.push({ id: "card", type: "frame", reusable: true });
  assert.deepEqual([...collectIds(d)].sort(), ["btn", "btn-label", "card", "cta", "page-1", "pantallas", "screen"]);
  assert.deepEqual(components(d).map((c) => c.id), ["btn", "card"]);
});

test("nextPageName y copyPageName", () => {
  const d = twoPages();
  assert.equal(nextPageName(d), "Página 1");
  d.pages.push({ id: "p3", name: "página 1", children: [] }, { id: "p4", name: "Página 3", children: [] });
  assert.equal(nextPageName(d), "Página 2");

  assert.equal(copyPageName(d, "Pantallas"), "Pantallas (copia)");
  d.pages.push({ id: "p5", name: "Pantallas (copia)", children: [] });
  assert.equal(copyPageName(d, "Pantallas"), "Pantallas (copia 2)");
  d.pages.push({ id: "p6", name: "PANTALLAS (COPIA 2)", children: [] });
  assert.equal(copyPageName(d, "Pantallas"), "Pantallas (copia 3)");
  const long = copyPageName(d, "x".repeat(60));
  assert.equal(long.length, 60);
  assert.ok(long.endsWith(" (copia)"));
  assert.ok(isSafePageName(long));
});

test("background de página: validateDocument rechaza uno inválido y repairDocument lo descarta", () => {
  const doc = validateDocument(v1([{ id: "a", type: "rect" }]));
  doc.pages[0]!.background = "#101014";
  assert.equal(validateDocument(doc).pages[0]!.background, "#101014");
  (doc.pages[0] as { background?: unknown }).background = "url(javascript:x)";
  assert.throws(() => validateDocument(doc), /background/);
  const dropped = repairDocument(doc);
  assert.equal(doc.pages[0]!.background, undefined);
  assert.ok(dropped.some((d) => d.endsWith(".background")));
});
