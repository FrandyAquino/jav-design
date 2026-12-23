import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { NO_DOC, OFFLINE, viewActionReasons } from "../../../src/editor/features/commands/commandCatalog.ts";
import { buildCommands, type CommandContext } from "../../../src/editor/features/commands/commandModel.ts";

function ctx(over: Partial<CommandContext> = {}): CommandContext {
  const doc = "doc" in over ? over.doc! : starterDocument();
  return {
    doc,
    docId: "d1",
    documents: [{ id: "d1", name: "Proyecto Jav" }],
    pageId: doc?.pages[0]?.id ?? "",
    selection: [],
    parentOf: () => null,
    panels: true,
    rightPanel: true,
    showGrid: true,
    snap: true,
    follow: false,
    tool: "select",
    tab: "design",
    connected: true,
    threads: {},
    slideCount: 2,
    rootCount: 3,
    importBlocked: null,
    webBlocked: null,
    captureBlocked: null,
    ...over,
  };
}

test("Vista y edición comparte con la paleta los motivos de disponibilidad", () => {
  // Con documento y conexión, nada se deshabilita.
  assert.deepEqual(viewActionReasons({ hasDoc: true, connected: true }), { undo: undefined, redo: undefined, fit: undefined, board: undefined });

  // Sin documento: el mismo motivo que la paleta, también para Deshacer/Rehacer y Ajustar.
  const noDoc = viewActionReasons({ hasDoc: false, connected: true });
  assert.equal(noDoc.undo, NO_DOC);
  assert.equal(noDoc.redo, NO_DOC);
  assert.equal(noDoc.fit, NO_DOC);
  assert.equal(noDoc.board, NO_DOC);

  // Sin conexión con documento: solo Deshacer y Rehacer dependen del servidor; Ajustar sigue igual que en la paleta.
  const offline = viewActionReasons({ hasDoc: true, connected: false });
  assert.equal(offline.undo, OFFLINE);
  assert.equal(offline.redo, OFFLINE);
  assert.equal(offline.fit, undefined);
  assert.equal(offline.board, undefined);
  const neither = viewActionReasons({ hasDoc: false, connected: false });
  assert.deepEqual(neither, noDoc);

  // Los motivos coinciden con los de la paleta ⌘K para los mismos estados.
  const palette = (over: Partial<CommandContext>) => buildCommands(ctx(over));
  const byId = (list: ReturnType<typeof palette>, id: string) => list.find((c) => c.id === id)?.disabled;
  for (const [over, reasons] of [
    [{ doc: null }, noDoc],
    [{ connected: false }, offline],
    [{ doc: null, connected: false }, neither],
  ] as const) {
    const list = palette(over);
    assert.equal(byId(list, "app:undo"), reasons.undo);
    assert.equal(byId(list, "app:redo"), reasons.redo);
    assert.equal(byId(list, "app:fit"), reasons.fit);
    assert.equal(byId(list, "app:toggleWhiteboard"), reasons.board);
  }
});
