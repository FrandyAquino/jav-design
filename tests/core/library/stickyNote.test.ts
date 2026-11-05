import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { blankDocument, starterDocument } from "../../../src/core/library/starter.ts";
import { NOTE_COLORS, NOTE_INK, NOTE_MIN, NOTE_SIZE, NOTE_TEXT, noteBox, noteFill, noteIds, stickyNoteNode, stickyNoteOp } from "../../../src/core/library/stickyNote.ts";
import { collectIds, locate } from "../../../src/core/model/tree.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { contrastRatio } from "../../../src/core/render/contrast.ts";

const ID = /^[\w-]+$/;

test("noteIds: prefijados, válidos, distintos de lo ocupado y añadidos a `taken`", () => {
  const taken = new Set(["note-a", "x"]);
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const ids = noteIds(taken);
    assert.match(ids.frame, /^note-[a-z][a-z0-9]{5}$/);
    assert.equal(ids.text, `${ids.frame}-text`);
    assert.match(ids.frame, ID);
    assert.match(ids.text, ID);
    assert.ok(!seen.has(ids.frame) && !seen.has(ids.text));
    seen.add(ids.frame);
    seen.add(ids.text);
    assert.ok(taken.has(ids.frame) && taken.has(ids.text));
  }
});

test("noteBox: clic = tamaño por defecto con la esquina en el puntero; arrastre normalizado con mínimo", () => {
  assert.deepEqual(noteBox({ x: 10.4, y: 20.6 }, { x: 12, y: 21 }), { x: 10, y: 21, width: NOTE_SIZE, height: NOTE_SIZE });
  // Arrastre hacia arriba a la izquierda y más pequeño que el mínimo en un eje.
  assert.deepEqual(noteBox({ x: 300, y: 300 }, { x: 100, y: 260 }), { x: 100, y: 260, width: 200, height: NOTE_MIN });
  // Redondeo a centésimas (sin ajuste a píxeles).
  const hundredths = (v: number) => Math.round(v * 100) / 100;
  assert.deepEqual(noteBox({ x: 0.123, y: 0 }, { x: 150.456, y: 120 }, hundredths), { x: 0.12, y: 0, width: 150.33, height: 120 });
});

test("colores de nota legibles con la tinta fija (≥ 7:1), hex sin variables ni temas", () => {
  for (const c of NOTE_COLORS) {
    assert.match(c.fill, /^#[0-9A-F]{6}$/);
    assert.ok(contrastRatio(c.fill, NOTE_INK) >= 7, `${c.id}: ${contrastRatio(c.fill, NOTE_INK)}`);
  }
  assert.equal(noteFill("pink"), "#FFD6E2");
  assert.equal(noteFill("nope"), NOTE_COLORS[0]!.fill);
  assert.equal(noteFill(), NOTE_COLORS[0]!.fill);
});

test("stickyNoteOp: un único insert atómico en la raíz con frame + texto enlazados", () => {
  const doc = starterDocument();
  const before = doc.pages[0]!.children.length;
  const { op, ids } = stickyNoteOp(collectIds(doc), { x: 40, y: 60, width: 200, height: 200 });
  assert.equal(op.op, "insert");
  const r = applyOps(doc, [op]);
  assert.equal(r.entries.length, 1);
  assert.deepEqual(r.entries[0]!.created, [ids.frame]);
  const page = r.doc.pages[0]!;
  assert.equal(page.children.length, before + 1);
  const frame = locate(r.doc, ids.frame)!;
  assert.equal(frame.parent, null, "en la raíz de la página");
  assert.equal(frame.node.type, "frame");
  assert.equal(frame.node.layout, "vertical");
  assert.equal(frame.node.note, true, "marca validada por el esquema");
  assert.equal(frame.node.x, 40);
  assert.equal(frame.node.children?.length, 1);
  const text = locate(r.doc, ids.text)!;
  assert.equal(text.parent?.id, ids.frame);
  assert.equal(text.node.type, "text");
  assert.equal(text.node.text, NOTE_TEXT);
  assert.equal(text.node.color, NOTE_INK);
  assert.equal(text.node.width, "fill");
  // Sin marcas inventadas: solo props del esquema (el lote ya pasó por zod).
  assert.deepEqual(Object.keys(text.node).sort(), ["color", "fontSize", "id", "lineHeight", "name", "text", "type", "width"]);
});

test("ids ocupados: un segundo lote con los mismos ids se rechaza entero (atómico)", () => {
  const doc = blankDocument("Pizarra");
  const taken = collectIds(doc);
  const { op } = stickyNoteOp(taken, { x: 0, y: 0, width: 200, height: 200 });
  const once = applyOps(doc, [op]).doc;
  assert.throws(() => applyOps(once, [op]), /ya existe/);
  // Y con ids nuevos sobre el documento ya cambiado, entra sin chocar.
  const again = stickyNoteOp(collectIds(once), { x: 220, y: 0, width: 200, height: 200 });
  assert.equal(applyOps(once, [again.op]).doc.pages[0]!.children.length, 2);
});

test("texto Unicode y multilínea: se guarda y se edita con un update normal", () => {
  const doc = blankDocument("Pizarra");
  const text = "Idea 🚀 — ñandú\nSegunda línea\n\n“Citas” y 中文";
  const { op, ids } = stickyNoteOp(collectIds(doc), { x: 0, y: 0, width: 200, height: 200 }, { text, color: "blue" });
  const r = applyOps(doc, [op]);
  assert.equal(locate(r.doc, ids.text)!.node.text, text);
  assert.equal(locate(r.doc, ids.frame)!.node.fill, noteFill("blue"));
  const edited = applyOps(r.doc, [{ op: "update", id: ids.text, props: { text: "Otra\nidea" } }, { op: "update", id: ids.frame, props: { fill: noteFill("green"), width: 320 } }]).doc;
  assert.equal(locate(edited, ids.text)!.node.text, "Otra\nidea");
  assert.equal(locate(edited, ids.frame)!.node.width, 320);
});

test("exportación: la nota sale como un frame normal (HTML y React compilable) con su texto y color", () => {
  const doc = blankDocument("Pizarra");
  const { op, ids } = stickyNoteOp(collectIds(doc), { x: 0, y: 0, width: 200, height: 160 }, { text: "Planificar <onboarding> & pagos" });
  const r = applyOps(doc, [op]).doc;
  const html = exportHtml(r, ids.frame);
  assert.match(html, /Planificar &lt;onboarding&gt; &amp; pagos/);
  assert.match(html, /#FFF1A8/i);
  const react = exportReact(r, ids.frame);
  assert.match(react.tsx, /Planificar/);
  transformSync(react.tsx, { loader: "tsx" });
  // Equivalente a escribir el mismo frame a mano: la exportación no sabe de notas.
  const manual = applyOps(doc, [{ op: "insert", parent: null, node: stickyNoteNode(ids, { x: 0, y: 0, width: 200, height: 160 }, { text: "Planificar <onboarding> & pagos" }) }]).doc;
  assert.equal(exportHtml(manual, ids.frame), html);
});
