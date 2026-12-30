import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { ImportReceipt } from "../../../../src/core/model/importReceipt.ts";
import { paintsOf } from "../../../../src/core/model/paints.ts";
import type { Fill, JavDocument } from "../../../../src/core/model/types.ts";
import { IMAGE_ERRORS } from "../../../../src/editor/features/inspector/paintModel.ts";
import { locateTarget, planReplace, RECEIPT_COPY, receiptCounts, receiptHeadline, receiptIssues, unlinkedMissing } from "../../../../src/editor/features/import/importReceiptModel.ts";

const receipt: ImportReceipt = {
  v: 1, kind: "web", origin: "https://shop.example", scope: "element", device: "mobile", width: 390,
  counts: { nodes: 1200, texts: 3, images: 0, svgs: 1, placeholders: 0, blocked: 2 },
  issues: [{ code: "images", count: 3 }, { code: "blocked", count: 2 }],
  missing: { ids: ["ph1", "ph2"], total: 3 },
};
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4+vw1AAVsArjSAflTAAAAAElFTkSuQmCC"), (c) => c.charCodeAt(0));

function doc(): JavDocument {
  const d = blankDocument("Recibo");
  d.pages[0]!.children.push(
    { id: "web", type: "frame", width: 390, height: 800, importReceipt: receipt, children: [
      { id: "ph1", type: "rect", width: 40, height: 40, fill: "#e5e7eb" },
      { id: "ph2", type: "rect", width: 40, height: 40, fill: "#e5e7eb" },
    ] },
    { id: "otro", type: "frame", width: 10, height: 10, children: [] },
  );
  return d;
}
const scope = { docId: "d1", rootId: "web" };

test("resumen: solo cifras y etiquetas fijas", () => {
  assert.equal(receiptHeadline(receipt), "Elemento · Móvil 390 px");
  assert.equal(receiptCounts(receipt), "1 200 capas · 3 textos · 0 imágenes · 1 SVG");
  assert.deepEqual(receiptIssues(receipt), ["Imágenes no disponibles: 3", "Peticiones bloqueadas por la política de red: 2"]);
  assert.equal(unlinkedMissing(receipt), 1);
});

test("localizar revalida documento, frame y capa", () => {
  const d = doc();
  assert.deepEqual(locateTarget(d, "d1", scope, "ph1"), { page: d.pages[0]!.id });
  assert.deepEqual(locateTarget(d, "otro-doc", scope, "ph1"), { error: RECEIPT_COPY.stale });
  assert.deepEqual(locateTarget(null, "d1", scope, "ph1"), { error: RECEIPT_COPY.stale });
  d.pages[0]!.children[0]!.children!.splice(0, 1);
  assert.deepEqual(locateTarget(d, "d1", scope, "ph1"), { error: RECEIPT_COPY.gone });
  // Capa movida fuera del frame del recibo: ya no se enlaza.
  const moved = doc();
  moved.pages[0]!.children[1]!.children!.push(moved.pages[0]!.children[0]!.children!.shift()!);
  assert.deepEqual(locateTarget(moved, "d1", scope, "ph1"), { error: RECEIPT_COPY.gone });
});

test("reemplazar: un update del relleno de esa capa; archivos no válidos se rechazan en español", () => {
  const plan = planReplace(doc(), "d1", scope, "ph2", PNG);
  assert.ok(!("error" in plan));
  assert.equal(plan.ops.length, 1);
  const op = plan.ops[0] as { op: string; id: string; props: { fill: Fill } };
  assert.equal(op.op, "update");
  assert.equal(op.id, "ph2");
  assert.deepEqual(Object.keys(op.props), ["fill"]);
  const [paint, ...rest] = paintsOf(op.props.fill);
  assert.equal(rest.length, 0, "sustituye el gris del marcador");
  assert.equal(paint?.type, "image");
  assert.match(paint?.type === "image" ? paint.src : "", /^data:image\/png;base64,/);
  assert.deepEqual(planReplace(doc(), "d1", scope, "ph2", new TextEncoder().encode("<script>")), { error: IMAGE_ERRORS.notImage });
  assert.deepEqual(planReplace(doc(), "d2", scope, "ph2", PNG), { error: RECEIPT_COPY.stale });
});

test("reemplazo completo: lectura rechazada, documento cambiado durante el selector y fallo del servidor", async () => {
  const { performReplace } = await import("../../../../src/editor/features/import/importReceiptModel.ts");
  const job = { scope, target: "ph1" };
  const sent: unknown[] = [];
  const send = async (input: unknown) => { sent.push(input); };
  const unreadable = await performReplace(job, () => Promise.reject(new DOMException("NotReadableError")), () => ({ doc: doc(), docId: "d1" }), send);
  assert.deepEqual(unreadable, { error: RECEIPT_COPY.unreadable });
  const changed = doc();
  changed.pages[0]!.children[0]!.children!.splice(0, 1);
  assert.deepEqual(await performReplace(job, async () => PNG.buffer, () => ({ doc: changed, docId: "d1" }), send), { error: RECEIPT_COPY.gone });
  assert.deepEqual(await performReplace(job, async () => PNG.buffer, () => ({ doc: doc(), docId: "otro" }), send), { error: RECEIPT_COPY.stale });
  assert.equal(sent.length, 0, "nada se envía si la lectura o la revalidación fallan");
  assert.deepEqual(await performReplace(job, async () => PNG.buffer, () => ({ doc: doc(), docId: "d1" }), async () => { throw new Error("Se perdió la conexión antes de confirmar el guardado."); }), { error: "Se perdió la conexión antes de confirmar el guardado." });
  assert.deepEqual(await performReplace(job, async () => PNG.buffer, () => ({ doc: doc(), docId: "d1" }), send), { ok: true });
  assert.equal(sent.length, 1);
});
