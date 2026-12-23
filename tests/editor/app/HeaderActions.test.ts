import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { NO_DOC, OFFLINE } from "../../../src/editor/features/commands/commandCatalog.ts";
import { buildCommands, type CommandContext } from "../../../src/editor/features/commands/commandModel.ts";

// `HeaderActions` importa hojas `.module.css` (Button, TopBar) que Node no carga en pruebas: se sustituyen por un objeto vacío.
const CSS_STUB = `export async function load(url, context, nextLoad) {
  if (url.endsWith(".css")) return { format: "module", source: "export default {};", shortCircuit: true };
  return nextLoad(url, context);
}`;
register(`data:text/javascript,${encodeURIComponent(CSS_STUB)}`);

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

test("Vista y edición: deshacer, rehacer y ajustar se deshabilitan sin documento o sin conexión con el motivo de la paleta", async () => {
  const { viewActionReasons } = await import("../../../src/editor/app/HeaderActions.tsx");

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

  // Los motivos coinciden con los de la paleta ⌘K para los mismos estados.
  const palette = (over: Partial<CommandContext>) => buildCommands(ctx(over));
  const byId = (list: ReturnType<typeof palette>, id: string) => list.find((c) => c.id === id)?.disabled;
  for (const [over, reasons] of [
    [{ doc: null }, noDoc],
    [{ connected: false }, offline],
  ] as const) {
    const list = palette(over);
    assert.equal(byId(list, "app:undo"), reasons.undo);
    assert.equal(byId(list, "app:redo"), reasons.redo);
    assert.equal(byId(list, "app:fit"), reasons.fit);
  }
});
