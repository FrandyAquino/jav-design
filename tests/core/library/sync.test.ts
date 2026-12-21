import assert from "node:assert/strict";
import { test } from "node:test";
import { LibraryError, MAX_SYNC_NODES, unitClosure, unitHash } from "../../../src/core/library/shared.ts";
import { isOriginalArcUnit } from "../../../src/core/library/arc/units.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import { libraryStatus, planPublish, planRelink, planUnlink, planUpdate, planUse, validateSynced, type LibrarySource } from "../../../src/core/library/sync.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode, LibraryLink } from "../../../src/core/model/types.ts";

const LIB = "lib-abcdefghij";
const NOW = "2026-11-03T10:00:00.000Z";
const OPTS = { prefix: "lab12_", pageId: "libpage1", now: NOW };

function base(name: string, children: JavNode[]): JavDocument {
  return {
    format: "jav",
    version: 2,
    name,
    variables: {},
    pages: [{ id: "p1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: NOW, updatedAt: NOW },
  };
}

function kit(): JavDocument {
  const doc = base("Kit Marca", [
    { id: "btn", type: "frame", name: "Botón", reusable: true, width: 120, height: 40, fill: "$color.primary", children: [{ id: "btn-label", type: "text", text: "OK", color: "$color.fg" }] },
    { id: "card", type: "frame", name: "Tarjeta", reusable: true, width: 300, height: 200, children: [{ id: "card-btn", type: "instance", ref: "btn" }] },
    {
      id: "badge",
      type: "frame",
      name: "Insignia",
      variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "lg"] }] },
      children: [
        { id: "badge-sm", type: "frame", name: "sm", reusable: true, variant: { size: "sm" }, width: 40, height: 20 },
        { id: "badge-lg", type: "frame", name: "lg", reusable: true, variant: { size: "lg" }, width: 60, height: 30 },
      ],
    },
  ]);
  doc.variables = { "color.primary": { type: "color", value: "#0000ff", axis: "modo", values: { oscuro: "#000088" } }, "color.fg": { type: "color", value: "#ffffff" } };
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }];
  doc.library = { id: LIB, name: "Kit Marca", publishedAt: NOW };
  return doc;
}

const app = () => {
  const doc = base("App", [{ id: "hero", type: "frame", width: 800, height: 600 }]);
  doc.variables = { "color.primary": { type: "color", value: "#ff0000" } };
  return doc;
};
const src = (doc = kit(), docId = "kit-marca"): LibrarySource => ({ docId, doc });
const libPage = (doc: JavDocument) => doc.pages.find((p) => p.library !== undefined);
const valid = (doc: JavDocument) => validateDocument(cloneDocumentData(doc));

test("el presupuesto de sincronización admite un original de Arc reubicado y cuenta una copia modificada", () => {
  const original = kitDocument("arc", "Arc");
  const button = locate(original, "arc-button")!.node;
  button.x = 320;
  button.y = 50;
  const custom: JavNode = { id: "custom", type: "frame", reusable: true,
    children: Array.from({ length: MAX_SYNC_NODES - 1 }, (_, i) => ({ id: "custom-" + i, type: "rect" })),
  };
  const doc = base("Mis componentes", [custom, button]);
  doc.library = { id: LIB, name: "Componentes", publishedAt: NOW };
  const ids = [custom.id, button.id];
  assert.ok(unitClosure(doc, ids, isOriginalArcUnit).nodes > MAX_SYNC_NODES);
  locate(doc, "arc-button-label")!.node.text = "Texto personalizado";
  assert.throws(() => planUse(app(), src(doc), "all", OPTS), /máximo 5000 por acción/);
});

test("planPublish pone y quita library", () => {
  const doc = base("Kit", []);
  const info = { id: LIB, name: "Kit", publishedAt: NOW };
  const pub = planPublish(doc, info);
  assert.deepEqual(pub.library, info);
  assert.equal(doc.library, undefined, "no muta la entrada");
  assert.equal(planPublish(pub, null).library, undefined);
});

test("planUse: página oculta, prefijo, locked, libraryRef con hash, added y vínculo", () => {
  const plan = planUse(app(), src(), ["Tarjeta"], OPTS);
  const page = libPage(plan.doc)!;
  assert.equal(page.id, "libpage1");
  assert.equal(page.name, "Librería · Kit Marca");
  assert.equal(page.library, LIB);
  const ids = page.children.map((n) => n.id);
  assert.deepEqual(ids.sort(), ["lab12_btn", "lab12_card"], "trae su dependencia");
  const card = page.children.find((n) => n.id === "lab12_card")!;
  assert.equal(card.locked, true);
  assert.deepEqual(card.libraryRef, { lib: LIB, id: "card", hash: unitHash(kit(), "card") });
  assert.equal(card.children?.[0].id, "lab12_card-btn");
  assert.equal(card.children?.[0].ref, "lab12_btn");
  assert.deepEqual(plan.added, [{ original: "card", id: "lab12_card", name: "Tarjeta" }]);
  assert.equal(plan.summary, "Usar «Tarjeta» de «Kit Marca»");
  const link = plan.doc.libraries![0];
  assert.equal(link.id, LIB);
  assert.equal(link.prefix, "lab12_");
  assert.equal(link.page, "libpage1");
  assert.equal(link.variables, "keep");
  // color.primary choca (keep: se queda la de aquí); color.fg es nueva y pasa a owned.
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].name, "color.primary");
  assert.equal(plan.doc.variables["color.primary"].value, "#ff0000");
  assert.deepEqual(plan.doc.variables["color.fg"], { type: "color", value: "#ffffff" });
  assert.ok(link.owned?.includes("color.fg"));
  valid(plan.doc);
});

test("planUse: conjunto da el id de su primera variante; rename trae $color.primary-2", () => {
  const plan = planUse(app(), src(), ["badge", "btn"], { ...OPTS, mode: "rename" });
  assert.deepEqual(plan.added.map((a) => a.id), ["lab12_badge-sm", "lab12_btn"]);
  assert.equal(plan.summary, "Usar 2 componentes de «Kit Marca»");
  const btn = locate(plan.doc, "lab12_btn")!.node;
  assert.equal(btn.fill, "$color.primary-2");
  assert.equal(plan.doc.variables["color.primary-2"].value, "#0000ff");
  assert.equal(plan.doc.themes?.[0].id, "modo");
  assert.deepEqual(plan.doc.libraries![0].renamed, { "color.primary": "color.primary-2" });
  valid(plan.doc);
});

test("planUse: propia librería, tope de 10, unidad desconocida y colisión de ids", () => {
  const own = app();
  own.library = { id: LIB, name: "App", publishedAt: NOW };
  assert.throws(() => planUse(own, src(), ["btn"], OPTS), (e: Error) => e instanceof LibraryError && e.message === "Un documento no puede usar su propia librería");

  const full = app();
  full.libraries = Array.from({ length: 10 }, (_, i): LibraryLink => ({ id: `lib-${String(i).padStart(10, "0")}`, docId: `d${i}`, name: `L${i}`, prefix: `lp${String(i).padStart(3, "0")}_`, page: `pg${i}`, variables: "keep", syncedAt: NOW }));
  assert.throws(() => planUse(full, src(), ["btn"], OPTS), /Máximo 10 librerías por documento/);

  assert.throws(() => planUse(app(), src(), ["Nada"], OPTS), /«Nada» no está en «Kit Marca»/);

  const first = planUse(app(), src(), ["btn"], OPTS).doc;
  first.pages[0].children.push({ id: "lab12_card", type: "rect" });
  assert.throws(() => planUse(first, src(), ["card"], OPTS), (e: Error) => e.message === "el id \"lab12_card\" ya existe en este documento; renómbralo para actualizar «Kit Marca»");
});

/** Consumidor con «Tarjeta» y una instancia suya con override. */
function consumer() {
  const doc = planUse(app(), src(), ["card"], OPTS).doc;
  doc.pages[0].children.push({ id: "use1", type: "instance", ref: "lab12_card", overrides: { "lab12_card-btn": { opacity: 0.5 } } });
  return doc;
}

test("planUpdate: solo lo cambiado, ids conservados, overrides intactos", () => {
  const before = consumer();
  const changed = kit();
  locate(changed, "btn")!.node.width = 160;
  assert.equal(libraryStatus(before, LIB, { kind: "one", source: src(changed) }).state, "outdated");
  const plan = planUpdate(before, src(changed), LIB, { now: "2026-11-04T00:00:00.000Z" });
  assert.deepEqual(plan.updated, ["lab12_btn"]);
  assert.equal(plan.summary, "Actualizar «Kit Marca»");
  assert.equal(locate(plan.doc, "lab12_btn")!.node.width, 160);
  assert.deepEqual(locate(plan.doc, "use1")!.node.overrides, { "lab12_card-btn": { opacity: 0.5 } });
  assert.equal(plan.doc.libraries![0].syncedAt, "2026-11-04T00:00:00.000Z");
  assert.equal(libraryStatus(plan.doc, LIB, { kind: "one", source: src(changed) }).state, "ok");
  valid(plan.doc);
});

test("planUpdate: unidad borrada se conserva con aviso; dependencia nueva se trae", () => {
  const gone = kit();
  gone.pages[0].children = gone.pages[0].children.filter((n) => n.id !== "card");
  const kept = planUpdate(consumer(), src(gone), LIB, { now: NOW });
  assert.deepEqual(kept.kept, ["lab12_card"]);
  assert.ok(kept.warnings.includes("«Tarjeta» ya no está en «Kit Marca»: se conserva la última versión"));
  assert.ok(locate(kept.doc, "lab12_card"));

  const grown = kit();
  locate(grown, "btn")!.node.children!.push({ id: "btn-badge", type: "instance", ref: "badge-sm" });
  const plan = planUpdate(consumer(), src(grown), LIB, { now: NOW });
  assert.ok(locate(plan.doc, "lab12_badge-lg"), "el conjunto entero de la dependencia nueva");
  assert.equal(locate(plan.doc, "lab12_btn-badge")!.node.ref, "lab12_badge-sm");
  valid(plan.doc);
});

test("planUpdate recrea la página que falta (broken)", () => {
  const doc = consumer();
  doc.pages = doc.pages.filter((p) => p.library === undefined);
  assert.equal(libraryStatus(doc, LIB, { kind: "one", source: src() }).state, "broken");
  const plan = planUpdate(doc, src(), LIB, { now: NOW });
  assert.ok(locate(plan.doc, "lab12_card"));
  valid(plan.doc);
});

test("planRelink: por id original y por nombre + tipo, con avisos", () => {
  const other = kit();
  other.library = { id: "lib-zzzzzzzzzz", name: "Marca 2026", publishedAt: NOW };
  const btn = locate(other, "btn")!.node;
  btn.id = "button";
  locate(other, "card-btn")!.node.ref = "button";
  const doc = planUse(app(), src(), ["btn", "card"], OPTS).doc;
  doc.pages[0].children.push({ id: "use2", type: "instance", ref: "lab12_btn" });
  const plan = planRelink(doc, LIB, src(other, "marca-2026"), { now: NOW });
  assert.equal(plan.summary, "Reconectar «Kit Marca»");
  const link = plan.doc.libraries![0];
  assert.deepEqual([link.id, link.docId, link.name], ["lib-zzzzzzzzzz", "marca-2026", "Marca 2026"]);
  assert.equal(libPage(plan.doc)!.library, "lib-zzzzzzzzzz");
  assert.equal(locate(plan.doc, "use2")!.node.ref, "lab12_button", "la instancia sigue a la copia emparejada por nombre");
  assert.equal(locate(plan.doc, "lab12_card")!.node.libraryRef?.id, "card");
  assert.equal(libraryStatus(plan.doc, "lib-zzzzzzzzzz", { kind: "one", source: src(other, "marca-2026") }).state, "ok");
  valid(plan.doc);

  const empty = base("Vacía", [{ id: "x", type: "frame", name: "Otra", reusable: true }]);
  empty.library = { id: "lib-yyyyyyyyyy", name: "Vacía", publishedAt: NOW };
  const lost = planRelink(doc, LIB, src(empty, "vacia"), { now: NOW });
  assert.ok(lost.warnings.includes("«Tarjeta» no está en «Vacía»: se conserva la última versión"));
  assert.ok(locate(lost.doc, "lab12_card"));
});

test("planUnlink sin y con instancias", () => {
  const unused = planUse(app(), src(), ["card"], OPTS).doc;
  const gone = planUnlink(unused, LIB);
  assert.equal(libPage(gone.doc), undefined);
  assert.equal(gone.doc.libraries, undefined);
  assert.equal(gone.summary, "Quitar «Kit Marca»");
  assert.deepEqual(gone.removed.sort(), ["lab12_btn", "lab12_card"]);

  const used = planUnlink(consumer(), LIB);
  const page = used.doc.pages.find((p) => p.id === "libpage1")!;
  assert.equal(page.library, undefined);
  assert.equal(page.name, "Componentes de «Kit Marca»");
  walk(page.children, (n) => {
    assert.equal(n.libraryRef, undefined);
    assert.equal(n.locked, undefined);
  });
  assert.equal(used.doc.libraries, undefined);
  valid(used.doc);
});

test("libraryStatus en los siete estados", () => {
  const doc = consumer();
  assert.equal(libraryStatus(doc, LIB, { kind: "one", source: src() }).state, "ok");
  const changed = kit();
  locate(changed, "card")!.node.width = 10;
  const out = libraryStatus(doc, LIB, { kind: "one", source: src(changed) });
  assert.equal(out.state, "outdated");
  assert.deepEqual(out.outdated, [{ id: "lab12_card", name: "Tarjeta" }]);
  const moved = libraryStatus(doc, LIB, { kind: "one", source: src(kit(), "marca-2026") });
  assert.deepEqual([moved.state, moved.docId], ["moved", "marca-2026"]);
  assert.equal(libraryStatus(doc, LIB, { kind: "many" }).state, "ambiguous");
  assert.equal(libraryStatus(doc, LIB, { kind: "none" }).state, "missing");
  assert.equal(libraryStatus(doc, LIB, { kind: "unpublished" }).state, "unpublished");
  const broken = cloneDocumentData(doc);
  broken.pages = broken.pages.filter((p) => !p.library);
  assert.equal(libraryStatus(broken, LIB, { kind: "one", source: src() }).state, "broken");
  const removed = kit();
  removed.pages[0].children = removed.pages[0].children.filter((n) => n.id !== "card");
  const st = libraryStatus(doc, LIB, { kind: "one", source: src(removed) });
  assert.equal(st.state, "outdated");
  assert.deepEqual(st.removed, [{ id: "lab12_card", name: "Tarjeta" }]);
  assert.equal(st.units, 2);
});

test("validateSynced rechaza ref rota y ciclo", () => {
  const doc = consumer();
  locate(doc, "lab12_card-btn")!.node.ref = "lab12_nada";
  assert.throws(() => validateSynced(doc), (e: Error) => e instanceof LibraryError && /no existe/.test(e.message));
  const cyc = consumer();
  locate(cyc, "lab12_btn")!.node.children!.push({ id: "lab12_loop", type: "instance", ref: "lab12_card" });
  assert.throws(() => validateSynced(cyc), (e: Error) => e instanceof LibraryError && /ciclo/.test(e.message));
});

test("D8: una librería que usa otra viaja con sus copias, sin recursión", () => {
  // B usa «Botón» de A y publica «Panel», que tiene una instancia de esa copia.
  const b = planUse(base("Kit B", []), src(), ["btn"], { prefix: "lbbb1_", pageId: "pgb", now: NOW }).doc;
  b.pages[0].children.push({ id: "panel", type: "frame", name: "Panel", reusable: true, children: [{ id: "panel-btn", type: "instance", ref: "lbbb1_btn" }] });
  b.library = { id: "lib-bbbbbbbbbb", name: "Kit B", publishedAt: NOW };
  const plan = planUse(app(), src(b, "kit-b"), ["Panel"], OPTS);
  assert.ok(locate(plan.doc, "lab12_lbbb1_btn"), "doble prefijo");
  assert.equal(locate(plan.doc, "lab12_panel-btn")!.node.ref, "lab12_lbbb1_btn");
  assert.equal(plan.doc.libraries!.length, 1, "solo depende del origen elegido");
  valid(plan.doc);
});

test("rendimiento: 2000 nodos < 1 s", () => {
  const big = kit();
  const children: JavNode[] = Array.from({ length: 1999 }, (_, i) => ({ id: `n${i}`, type: "rect", width: 4, height: 4, fill: "$color.fg" }));
  big.pages[0].children.push({ id: "huge", type: "frame", name: "Grande", reusable: true, children });
  const t = performance.now();
  const plan = planUse(app(), src(big), ["huge"], OPTS);
  libraryStatus(plan.doc, LIB, { kind: "one", source: src(big) });
  assert.ok(performance.now() - t < 1000);
});
