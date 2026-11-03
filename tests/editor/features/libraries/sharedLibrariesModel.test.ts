import assert from "node:assert/strict";
import { test } from "node:test";
import type { LinkStatus } from "../../../../src/core/library/sync.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument, JavNode, LibraryLink } from "../../../../src/core/model/types.ts";
import {
  availableRows,
  changesText,
  componentsText,
  folderEmpty,
  hasChanges,
  insertTarget,
  linkRows,
  linkUsage,
  MAX_LINKS_REASON,
  OFFLINE_REASON,
  OWN_LIBRARY_REASON,
  pageMoveIndex,
  publishedText,
  reconnectOptions,
  removeConfirmText,
  selfBlock,
  statusText,
  unitsNote,
  updatedToast,
  usingToast,
  visiblePages,
  ALREADY_HERE_REASON,
} from "../../../../src/editor/features/libraries/sharedLibrariesModel.ts";
import type { LibraryEntry } from "../../../../src/editor/state/libraries.ts";

const LIB = "lib-abcdefghij";
const link = (id: string, page: string, name = "Kit Marca"): LibraryLink => ({ id, docId: "kit-marca", name, prefix: "lab12_", page, variables: "keep", syncedAt: "2026-11-03T00:00:00Z" });
const comp = (id: string, name: string): JavNode => ({ id, type: "frame", name, reusable: true, libraryRef: { lib: LIB, id: id.replace("lab12_", ""), hash: "0123456789abcdef" } } as JavNode);

/** Documento con una librería vinculada: página oculta con dos copias y una instancia en la primera página. */
function consumer(): JavDocument {
  const doc = starterDocument("App");
  doc.pages.push({ id: "lp-1", name: "Librería · Kit Marca", library: LIB, children: [comp("lab12_btn", "Botón"), comp("lab12_card", "Tarjeta")] });
  doc.pages[0]!.children.push({ id: "use-1", type: "instance", ref: "lab12_btn", name: "Botón" } as JavNode);
  doc.libraries = [link(LIB, "lp-1")];
  return doc;
}
const status = (over: Partial<LinkStatus>): LinkStatus => ({ id: LIB, name: "Kit Marca", docId: "kit-marca", state: "ok", outdated: [], removed: [], units: 2, ...over });
const entry = (over: Partial<LibraryEntry>): LibraryEntry => ({ id: "lib-0000000001", docId: "otra", name: "Otra", units: 3, updatedAt: "", duplicate: false, ...over });

test("textos exactos con singular y plural", () => {
  assert.equal(componentsText(1), "1 componente");
  assert.equal(componentsText(12), "12 componentes");
  assert.equal(publishedText(1), "Librería publicada · 1 componente");
  assert.equal(publishedText(12), "Librería publicada · 12 componentes");
  assert.equal(changesText(1), "Hay cambios · 1 componente");
  assert.equal(updatedToast("Kit Marca", 3), "«Kit Marca» actualizada · 3 componentes");
  assert.equal(usingToast("Botón", "Kit Marca"), "Usando «Botón» de «Kit Marca»");
  assert.equal(unitsNote(200, 340), "Se muestran 200 de 340");
  assert.equal(unitsNote(12, 12), null);
});

test("nombres hostiles se recortan a una línea sin «»", () => {
  const long = `${"x".repeat(5000)}</script>`;
  const t = usingToast(long, "a«b»\nc");
  assert.ok(t.length < 140);
  assert.match(t, /de «a'b' c»$/);
});

test("statusText: los siete estados de D7", () => {
  assert.equal(statusText(status({ state: "ok" })), "Al día");
  assert.equal(statusText(status({ state: "moved" })), "Al día");
  assert.equal(statusText(status({ state: "outdated", outdated: [{ id: "btn", name: "Botón" }] })), "Hay cambios · 1 componente");
  assert.equal(statusText(status({ state: "moved", outdated: [{ id: "a", name: "A" }], removed: [{ id: "b", name: "B" }] })), "Hay cambios · 2 componentes");
  assert.equal(statusText(status({ state: "ambiguous" })), "Hay 2 documentos con esta librería: elige cuál");
  assert.equal(statusText(status({ state: "missing" })), "No se encuentra «Kit Marca»");
  assert.equal(statusText(status({ state: "unpublished" })), "«Kit Marca» dejó de compartirse");
  assert.equal(statusText(status({ state: "broken" })), "Faltan sus componentes");
});

test("linkRows: orden (cambios, problemas, al día), tono y acciones", () => {
  const doc = consumer();
  doc.pages.push({ id: "lp-2", name: "Librería · B", library: "lib-bbbbbbbbbb", children: [] }, { id: "lp-3", name: "Librería · C", library: "lib-cccccccccc", children: [] });
  doc.libraries!.unshift(link("lib-cccccccccc", "lp-3", "C"));
  doc.libraries!.push(link("lib-bbbbbbbbbb", "lp-2", "B"));
  const rows = linkRows(doc, [
    status({ id: "lib-cccccccccc", name: "C", state: "ok" }),
    status({ state: "missing" }),
    status({ id: "lib-bbbbbbbbbb", name: "B", state: "moved", outdated: [{ id: "x", name: "X" }], docId: "b-nuevo" }),
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.state]), [["B", "outdated"], ["Kit Marca", "missing"], ["C", "ok"]]);
  assert.equal(rows[0]!.primary, "update");
  assert.equal(rows[0]!.docId, "b-nuevo", "movido: el documento nuevo");
  assert.equal(rows[0]!.text, "Hay cambios · 1 componente");
  assert.deepEqual(rows[1]!.secondary, ["reconnect", "remove"]);
  assert.equal(rows[1]!.tone, "danger");
  assert.equal(rows[2]!.text, "Al día");
  assert.ok(hasChanges(rows));
  assert.ok(!hasChanges(rows.slice(1)));
});

test("linkRows: ambiguo y roto; sin estado aún, fila pendiente sin texto", () => {
  const doc = consumer();
  const amb = linkRows(doc, [status({ state: "ambiguous" })], [entry({ id: LIB, docId: "a" }), entry({ id: LIB, docId: "b" }), entry({ id: LIB, docId: "c" })]);
  assert.equal(amb[0]!.text, "Hay 3 documentos con esta librería: elige cuál");
  assert.deepEqual(amb[0]!.secondary, ["reconnect"]);
  const broken = linkRows(doc, [status({ state: "broken" })]);
  assert.equal(broken[0]!.text, "Faltan sus componentes");
  assert.equal(broken[0]!.primary, "update");
  const pending = linkRows(doc, []);
  assert.equal(pending[0]!.state, "pending");
  assert.equal(pending[0]!.text, "");
});

test("linkUsage y removeConfirmText", () => {
  const doc = consumer();
  assert.deepEqual(linkUsage(doc, { id: LIB, page: "lp-1" }), { components: 2, instances: 1 });
  assert.equal(removeConfirmText("Kit Marca", { components: 2, instances: 0 }), "¿Quitar?");
  assert.equal(removeConfirmText("Kit Marca", { components: 3, instances: 1 }), "¿Quitar? Sus 3 componentes quedan en «Componentes de «Kit Marca»»");
});

test("selfBlock: sin publicar y publicado", () => {
  const doc = starterDocument();
  assert.deepEqual(selfBlock(doc, 4), { published: false, units: 4, note: "Publica sus componentes para usarlos en otros documentos.", status: null });
  doc.library = { id: LIB, name: "Kit", publishedAt: "2026-11-03T00:00:00Z" };
  const s = selfBlock(doc, 12);
  assert.equal(s.status, "Librería publicada · 12 componentes");
  assert.equal(s.note, "Este documento es una librería: sus componentes se usan desde otros documentos.");
});

test("availableRows: sin él mismo ni vinculadas; motivos de bloqueo", () => {
  const doc = consumer();
  const list = [entry({ docId: "app" }), entry({ id: LIB, docId: "kit-marca" }), entry({ id: "lib-0000000002", docId: "iconos", name: "Iconos" })];
  const rows = availableRows(doc, "app", list, true);
  assert.deepEqual(rows.map((r) => r.docId), ["iconos"]);
  assert.equal(rows[0]!.meta, "3 componentes");
  assert.equal(rows[0]!.blocker, null);
  assert.equal(availableRows(doc, "app", list, false)[0]!.blocker, OFFLINE_REASON);
  // Una copia del archivo de este documento (mismo id de librería).
  doc.library = { id: "lib-0000000002", name: "Iconos", publishedAt: "" };
  assert.equal(availableRows(doc, "app", list, true)[0]!.blocker, OWN_LIBRARY_REASON);
  delete doc.library;
  doc.libraries = Array.from({ length: 10 }, (_, i) => link(`lib-${String(i).padStart(10, "z")}`, `p${i}`));
  assert.equal(availableRows(doc, "app", list, true).find((r) => r.docId === "iconos")!.blocker, MAX_LINKS_REASON);
});

test("folderEmpty solo sin otras librerías ni vínculos", () => {
  const doc = starterDocument();
  assert.equal(folderEmpty(doc, "app", null), false, "cargando no es vacío");
  assert.equal(folderEmpty(doc, "app", { available: [entry({ docId: "app" })] }), true);
  assert.equal(folderEmpty(doc, "app", { available: [entry({})] }), false);
});

test("reconnectOptions: sin este documento; otro vínculo bloqueado", () => {
  const doc = consumer();
  doc.libraries!.push(link("lib-0000000002", "x"));
  const opts = reconnectOptions(doc, "app", LIB, [entry({ docId: "app" }), entry({ id: "lib-0000000002", docId: "iconos" }), entry({ id: LIB, docId: "marca-2026" })]);
  assert.deepEqual(opts.map((o) => [o.docId, o.disabled]), [["iconos", ALREADY_HERE_REASON], ["marca-2026", null]]);
});

test("insertTarget: componente o primera variante de un conjunto", () => {
  assert.deepEqual(insertTarget({ id: "b", type: "frame", name: "Botón", reusable: true } as JavNode), { ref: "b", name: "Botón" });
  const set = { id: "s", type: "frame", name: "Botón", children: [{ id: "v1", type: "frame", reusable: true }] } as JavNode;
  assert.deepEqual(insertTarget(set), { ref: "v1", name: "Botón" });
  assert.equal(insertTarget({ id: "x", type: "frame" } as JavNode), null);
});

test("páginas ocultas: no se ven ni cuentan; mover usa el índice real", () => {
  const doc = consumer();
  doc.pages.splice(1, 0, { id: "p2", name: "Dos", children: [] });
  // Orden real: [inicio, p2, lp-1]; con la oculta en medio:
  doc.pages.splice(1, 0, doc.pages.pop()!);
  assert.deepEqual(doc.pages.map((p) => p.id), [doc.pages[0]!.id, "lp-1", "p2"]);
  assert.deepEqual(visiblePages(doc).map((p) => p.id), [doc.pages[0]!.id, "p2"]);
  const first = doc.pages[0]!.id;
  assert.equal(pageMoveIndex(doc, first, 1), 2, "bajar la primera: tras «Dos», índice real 2");
  assert.equal(pageMoveIndex(doc, "p2", 0), 0);
  assert.equal(pageMoveIndex(doc, "p2", 1), null, "sin cambio");
  assert.equal(pageMoveIndex(doc, "lp-1", 0), null, "una oculta no se mueve");
  const plain = starterDocument();
  assert.equal(visiblePages(plain), plain.pages, "sin librerías: la misma lista");
});
