import { MAX_SLIDES } from "../../../src/core/model/slides.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { DEFAULT_EXPORT } from "../../../src/core/model/types.ts";
import {
  captureFormat,
  exportLabel,
  exportPatch,
  exportPlan,
  exportSettingOf,
  pdfPageSize,
  presentationBlocked,
  presentationDetail,
  presentationFileName,
  presentationProgress,
  SLIDE_SCALE,
  slideLimitError,
  reducedMessage,
  scaleReduced,
  selectionExportDetail,
} from "../../../src/editor/state/exportImageModel.ts";

test("ajuste efectivo: el guardado o PNG 1×", () => {
  assert.deepEqual(exportSettingOf(undefined), DEFAULT_EXPORT);
  assert.deepEqual(exportSettingOf({}), DEFAULT_EXPORT);
  assert.deepEqual(exportSettingOf({ export: { format: "webp", scale: 3 } }), { format: "webp", scale: 3 });
  // Un valor raro (documento antiguo o a mano) no rompe la descarga.
  assert.deepEqual(exportSettingOf({ export: { format: "gif", scale: 2 } as never }), DEFAULT_EXPORT);
  assert.deepEqual(exportSettingOf({ export: { format: "png", scale: 4 } as never }), DEFAULT_EXPORT);
});

test("cambiar formato o escala: el ajuste nuevo, o null si vuelve al de por defecto", () => {
  assert.deepEqual(exportPatch(DEFAULT_EXPORT, { format: "jpeg" }), { format: "jpeg", scale: 1 });
  assert.deepEqual(exportPatch({ format: "jpeg", scale: 1 }, { scale: 2 }), { format: "jpeg", scale: 2 });
  assert.equal(exportPatch({ format: "jpeg", scale: 1 }, { format: "png" }), null);
  assert.equal(exportPatch({ format: "png", scale: 2 }, { scale: 1 }), null);
});

test("PDF se captura en JPEG; el resto, tal cual", () => {
  assert.equal(captureFormat("pdf"), "jpeg");
  assert.equal(captureFormat("png"), "png");
  assert.equal(captureFormat("jpeg"), "jpeg");
  assert.equal(captureFormat("webp"), "webp");
  assert.equal(exportLabel({ format: "webp", scale: 2 }), "WebP 2×");
});

test("página PDF en px CSS desde la captura (la imagen va a escala)", () => {
  assert.deepEqual(pdfPageSize({ width: 800, height: 600, scale: 2 }), { width: 400, height: 300 });
  assert.deepEqual(pdfPageSize({ width: 4000, height: 2000, scale: 1.6 }), { width: 2500, height: 1250 });
  assert.deepEqual(pdfPageSize({ width: 10, height: 10, scale: 0 }), { width: 10, height: 10 });
});

test("escala reducida por el tope de 4000 px", () => {
  assert.equal(scaleReduced(3, 3), false);
  assert.equal(scaleReduced(3, 1.6), true);
  assert.match(reducedMessage("hero@3x.png", 1.6), /1,6×/);
});

test("plan de una capa: ajuste y nombre de archivo", () => {
  const base = starterDocument();
  const doc = applyOps(base, [{ op: "update", id: "cta", props: { name: "Botón / CTA", export: { format: "pdf", scale: 2 } } }]).doc;
  assert.deepEqual(exportPlan(doc, "cta"), { setting: { format: "pdf", scale: 2 }, fileName: "Botón - CTA@2x.pdf" });
  // Hijo de instancia: sin ajuste propio, PNG 1× y el id del hijo como nombre.
  assert.deepEqual(exportPlan(doc, "cta/btn-label"), { setting: DEFAULT_EXPORT, fileName: "btn-label.png" });
  assert.equal(exportPlan(null, "x").fileName, "x.png");
});

test("detalle del item Imagen del menú Exportar", () => {
  const base = starterDocument();
  const doc = applyOps(base, [{ op: "update", id: "cta", props: { export: { format: "png", scale: 2 } } }]).doc;
  assert.equal(selectionExportDetail(doc, []), null);
  assert.equal(selectionExportDetail(doc, ["cta"]), "PNG 2× · formato guardado en la capa");
  assert.equal(selectionExportDetail(doc, ["stat-1"]), "PNG 1× · formato guardado en la capa");
  assert.equal(selectionExportDetail(doc, ["cta", "stat-1"]), "2 capas · cada una con su formato guardado");
  assert.equal(selectionExportDetail(base, ["cta", "stat-1"]), "2 capas · PNG 1× · una descarga por capa");
});

test("el detalle de exportación indexado conserva formatos e internos de instancia", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { export: { format: "pdf", scale: 2 } } }]).doc;
  const index = new Map(["cta", "stat-1", "missing"].map(id => [id, locate(doc, id)]));
  const guarded = new Proxy(doc, { get(target, key, receiver) {
    if (key === "pages") throw new Error("La selección ya está indexada");
    return Reflect.get(target, key, receiver);
  } });
  const lookup: typeof locate = (_doc, id) => index.get(id) ?? null;
  for (const ids of [[], ["cta"], ["cta", "stat-1"], ["cta/btn-label", "missing"], ["stat-1", "missing"]]) {
    assert.equal(selectionExportDetail(guarded, ids, lookup), selectionExportDetail(doc, ids));
  }
});

test("presentación: tope de 200 diapositivas", () => {
  assert.equal(MAX_SLIDES, 200);
  assert.equal(SLIDE_SCALE, 2);
  assert.equal(slideLimitError(1), null);
  assert.equal(slideLimitError(200), null);
  assert.match(slideLimitError(201) ?? "", /201 diapositivas.*como mucho 200/);
});

test("presentación: nombre «documento · página» en PDF sin sufijo de escala", () => {
  assert.equal(presentationFileName("Landing", "Página 1"), "Landing - Página 1.pdf");
  assert.equal(presentationFileName("Q4 / Ventas", "Deck"), "Q4 - Ventas - Deck.pdf");
});

test("presentación: texto de progreso y página PDF a 2×", () => {
  assert.equal(presentationProgress(3, 12), "Exportando 3/12…");
  // La captura a 2× de un frame 1280×720 da una página de 1280×720 px CSS.
  assert.deepEqual(pdfPageSize({ width: 2560, height: 1440, scale: SLIDE_SCALE }), { width: 1280, height: 720 });
});

test("presentación: detalle del menú o motivo de deshabilitarlo", () => {
  assert.equal(presentationDetail(0), null);
  assert.equal(presentationDetail(1), "1 diapositiva de la página");
  assert.equal(presentationDetail(12), "12 diapositivas de la página");
  assert.match(presentationBlocked(0) ?? "", /no tiene diapositivas/);
  assert.equal(presentationBlocked(12), null);
  assert.match(presentationBlocked(201) ?? "", /como mucho 200/);
});
