import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import type { LinkStatus } from "../../../../src/core/library/sync.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { buildMenu, openSourceBlocker, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";

const LIB = "lib-abcdefghij";
const noParent = () => null;
const item = (sections: MenuItem[][], action: MenuItem["action"]) => sections.flat().find((i) => i.action === action);

function consumer(): JavDocument {
  const doc = starterDocument("App");
  doc.pages.push({ id: "lp-1", name: "Librería · Kit Marca", library: LIB, children: [{ id: "lab12_btn", type: "frame", name: "Botón", reusable: true, locked: true, libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } } as JavNode] });
  doc.pages[0]!.children.push({ id: "use-1", type: "instance", ref: "lab12_btn", name: "Botón" } as JavNode);
  doc.libraries = [{ id: LIB, docId: "kit-marca", name: "Kit Marca", prefix: "lab12_", page: "lp-1", variables: "keep", syncedAt: "2026-11-03T00:00:00Z" }];
  return doc;
}
const status = (state: LinkStatus["state"]): LinkStatus => ({ id: LIB, name: "Kit Marca", docId: "kit-marca", state, outdated: [], removed: [], units: 1 });
const menu = (doc: JavDocument, s: LinkStatus | null) => buildMenu(doc, ["use-1"], noParent, true, {}, "app", () => s);

test("instancia de una copia: «Ir al componente principal» bloqueado con el motivo", () => {
  const m = menu(consumer(), status("ok"));
  assert.equal(item(m, "goToComponent")!.disabled, "Es de la librería «Kit Marca»: edítalo en su documento");
  assert.equal(item(m, "detach")!.disabled, undefined, "desvincular sigue valiendo");
});

test("«Abrir librería de origen» según el estado del vínculo", () => {
  const doc = consumer();
  for (const s of ["ok", "outdated", "moved"] as const) assert.equal(item(menu(doc, status(s)), "openLibrarySource")!.disabled, undefined, s);
  assert.equal(item(menu(doc, null), "openLibrarySource")!.disabled, undefined, "sin estado aún: se intenta con la pista");
  assert.equal(item(menu(doc, status("missing")), "openLibrarySource")!.disabled, "No se encuentra «Kit Marca»");
  assert.equal(item(menu(doc, status("unpublished")), "openLibrarySource")!.disabled, "«Kit Marca» dejó de compartirse");
  assert.equal(item(menu(doc, status("ambiguous")), "openLibrarySource")!.disabled, "Hay 2 documentos con esta librería: elige cuál");
  assert.equal(openSourceBlocker("Kit", status("broken")), "Faltan sus componentes");
  assert.equal(item(menu(doc, status("ok")), "openLibrarySource")!.label, "Abrir librería de origen");
});

test("instancia de un componente normal: sin opción de librería", () => {
  const doc = starterDocument();
  const m = buildMenu(doc, ["cta"], noParent, true, {}, "app", () => null);
  assert.equal(item(m, "openLibrarySource"), undefined);
  assert.equal(item(m, "goToComponent")!.disabled, undefined);
});
