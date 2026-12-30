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
