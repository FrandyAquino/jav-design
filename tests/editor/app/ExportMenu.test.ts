import assert from "node:assert/strict";
import { test } from "node:test";
import { exportTargets } from "../../../src/editor/app/ExportMenu.tsx";
import { useEditor } from "../../../src/editor/state/store.ts";
import { deferredSelectionSnapshot } from "../../../src/editor/state/deferredSelection.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavNode } from "../../../src/core/model/types.ts";

test("F6: las URL de exportar salen de la selección viva, aunque los paneles aún no la hayan recibido", () => {
  const saved = useEditor.getState();
  const g = globalThis as Record<string, unknown>;
  const frames: (() => void)[] = [];
  g.requestAnimationFrame = (cb: () => void) => frames.push(cb);
  g.cancelAnimationFrame = () => {};
  try {
    const doc = blankDocument("Exportar");
    const page = doc.pages[0]!;
    page.children = [
      { id: "viejo", type: "frame", name: "Viejo", x: 0, y: 0, width: 10, height: 10, children: [] },
      { id: "nuevo", type: "frame", name: "Nuevo", x: 20, y: 0, width: 10, height: 10, children: [] },
    ] as JavNode[];
    useEditor.setState({ doc, docId: "doc", pageId: page.id, selection: ["viejo"] });
    frames.splice(0).forEach((f) => f());
    useEditor.setState({ selection: ["nuevo"] });
    assert.notDeepEqual(deferredSelectionSnapshot(), ["nuevo"], "los paneles todavía no la tienen");
    const { doc: live, selection, pageId } = useEditor.getState();
    const targets = exportTargets(live, selection, pageId);
    assert.equal(targets.selected, "nuevo");
    assert.equal(targets.selectedName, "Nuevo");
    assert.equal(targets.href("react"), "/api/export?format=react&node=nuevo");
    // Sin una sola capa de primer nivel: la página entera.
    assert.equal(exportTargets(live, ["a", "b"], page.id).href("html"), `/api/export?format=html&page=${encodeURIComponent(page.id)}`);
    assert.equal(exportTargets(live, ["inst/hijo"], page.id).selected, null);
  } finally {
    useEditor.setState(saved, true);
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
  }
});
