import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { ImportReceiptSchema, MAX_RECEIPT_TARGETS, receiptOrigin, type ImportReceipt } from "../../../src/core/model/importReceipt.ts";
import { receiptRootOf } from "../../../src/core/model/importReceiptTree.ts";
import { NOT_OVERRIDABLE, parseNodeInput, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const receipt = (patch: Partial<ImportReceipt> = {}): ImportReceipt => ({
  v: 1,
  kind: "web",
  origin: "https://shop.example",
  scope: "page",
  device: "desktop",
  width: 1440,
  counts: { nodes: 4, texts: 1, images: 0, svgs: 0, placeholders: 0, blocked: 0 },
  issues: [{ code: "images", count: 1 }],
  missing: { ids: ["ph"], total: 1 },
  ...patch,
});

function doc(r: unknown = receipt()): JavDocument {
  const d = blankDocument("Recibo");
  d.pages[0]!.children.push({ id: "web", type: "frame", width: 1440, height: 900, importReceipt: r as ImportReceipt, children: [{ id: "ph", type: "rect", name: "Imagen no disponible", width: 40, height: 40 }] });
  return d;
}

test("receiptOrigin: solo esquema y host; nunca usuario, ruta, query ni fragmento", () => {
  assert.equal(receiptOrigin("https://ana:clave@Shop.Example:8443/a/b?token=1#x"), "https://shop.example:8443");
  assert.equal(receiptOrigin("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(receiptOrigin("https://shop.example:443/x"), "https://shop.example");
  for (const bad of ["file:///Users/ana/a.html", "javascript:alert(1)", "data:text/html,hola", "no es url", 42, "https://" + "a".repeat(3000)]) assert.equal(receiptOrigin(bad), null, String(bad).slice(0, 30));
});

test("esquema: rechaza origen con ruta o credenciales, códigos desconocidos o repetidos y listas incoherentes", () => {
  assert.ok(ImportReceiptSchema.safeParse(receipt()).success);
  const bad: unknown[] = [
    receipt({ origin: "https://shop.example/cuenta" }),
    receipt({ origin: "https://ana@shop.example" }),
    receipt({ origin: "https://shop.example?token=1" }),
    { ...receipt(), issues: [{ code: "texto libre", count: 1 }] },
    receipt({ issues: [{ code: "images", count: 1 }, { code: "images", count: 2 }] }),
    receipt({ missing: { ids: ["a", "a"], total: 2 } }),
    receipt({ missing: { ids: ["a", "b"], total: 1 } }),
    receipt({ missing: { ids: Array.from({ length: MAX_RECEIPT_TARGETS + 1 }, (_, i) => `n${i}`), total: 99 } }),
    receipt({ missing: { ids: ["__proto__"], total: 1 } }),
    { ...receipt(), message: "Error de la página: CANARIO" },
  ];
  for (const r of bad) assert.equal(ImportReceiptSchema.safeParse(r).success, false, JSON.stringify(r).slice(0, 80));
});

test("solo en frames y nunca en overrides", () => {
  assert.throws(() => parseNodeInput({ type: "rect", width: 1, height: 1, importReceipt: receipt() }), /solo un frame/);
  assert.ok((NOT_OVERRIDABLE as readonly string[]).includes("importReceipt"));
});

test("documentos: con recibo validan y vuelven igual; sin recibo no cambian", () => {
  const withReceipt = doc();
  assert.deepEqual(validateDocument(JSON.parse(JSON.stringify(withReceipt))), withReceipt);
  const old = blankDocument("Antiguo");
  old.pages[0]!.children.push({ id: "f", type: "frame", width: 10, height: 10, children: [] });
  const text = JSON.stringify(old);
  const parsed = validateDocument(JSON.parse(text));
  assert.equal(JSON.stringify(parsed), text);
  assert.deepEqual(repairDocument(JSON.parse(text)), []);
});

test("un recibo inválido se descarta al reparar sin impedir abrir el documento", () => {
  const broken = JSON.parse(JSON.stringify(doc({ ...receipt(), origin: "https://shop.example/secreto" })));
  const dropped = repairDocument(broken);
  assert.deepEqual(dropped, ["web.importReceipt"]);
  assert.equal(broken.pages[0].children[0].importReceipt, undefined);
  assert.equal(broken.pages[0].children[0].children.length, 1);
});

test("receiptRootOf: el frame con recibo más cercano", () => {
  const d = doc();
  assert.equal(receiptRootOf(d, "ph")?.root.id, "web");
  assert.equal(receiptRootOf(d, "web")?.root.id, "web");
  assert.equal(receiptRootOf(d, "nada"), null);
});

test("pegar (mismo documento o entre documentos) remapea las capas pegadas y descarta las ajenas", async () => {
  const { pasteOps, CLIPBOARD_MARK } = await import("../../../src/core/operations/edit.ts");
  const { applyOps } = await import("../../../src/core/operations/ops.ts");
  const { receiptTargets } = await import("../../../src/core/model/importReceiptTree.ts");
  const source = doc(receipt({ missing: { ids: ["ph", "fuera"], total: 3 } }));
  const nodes = [JSON.parse(JSON.stringify(source.pages[0]!.children.at(-1)))];
  for (const target of [source, doc()]) {
    const ops = pasteOps(target, { kind: CLIPBOARD_MARK, nodes, bounds: {} }, null);
    const { doc: after, changed } = applyOps(target, ops);
    const pasted = after.pages[0]!.children.at(-1)!;
    assert.notEqual(pasted.id, "web");
    assert.ok(changed.length > 0);
    const r = pasted.importReceipt!;
    assert.equal(r.missing.ids.length, 1, "la capa ajena no se enlaza");
    assert.equal(r.missing.total, 3, "el total sigue siendo honesto");
    assert.deepEqual(receiptTargets(pasted).map((t) => t.state), ["missing"]);
  }
});

test("exportar ignora el recibo: mismo HTML y mismo código con y sin él", async () => {
  const { exportHtml } = await import("../../../src/core/export/exportHtml.ts");
  const { exportCode } = await import("../../../src/core/export/code.ts");
  const withR = doc();
  const without = doc();
  delete without.pages[0]!.children.at(-1)!.importReceipt;
  assert.equal(exportHtml(withR), exportHtml(without));
  for (const format of ["react-tailwind", "html-tailwind", "html-css"] as const) {
    assert.equal(exportCode(withR, { ids: ["web"] }, format).code, exportCode(without, { ids: ["web"] }, format).code);
  }
  assert.ok(!exportHtml(withR).includes("shop.example"));
});

test("update: el recibo solo se escribe en frames; null lo limpia", async () => {
  const { applyOps } = await import("../../../src/core/operations/ops.ts");
  const d = doc();
  assert.throws(() => applyOps(d, [{ op: "update", id: "ph", props: { importReceipt: receipt({ missing: { ids: [], total: 0 } }) } }]), /solo un frame lleva recibo/);
  assert.equal(d.pages[0]!.children.at(-1)!.children![0]!.importReceipt, undefined);
  const cleared = applyOps(d, [{ op: "update", id: "ph", props: { importReceipt: null } }]).doc;
  assert.equal(cleared.pages[0]!.children.at(-1)!.children![0]!.importReceipt, undefined);
  const framed = applyOps(d, [{ op: "update", id: "web", props: { importReceipt: receipt({ origin: "https://otra.example" }) } }]).doc;
  assert.equal(framed.pages[0]!.children.at(-1)!.importReceipt?.origin, "https://otra.example");
  const removed = applyOps(d, [{ op: "update", id: "web", props: { importReceipt: null } }]).doc;
  assert.equal(removed.pages[0]!.children.at(-1)!.importReceipt, undefined);
});
