import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssetJobView } from "../../../../src/core/assets/assets.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import { buildMenu, type AssetMenuInput } from "../../../../src/editor/features/canvas/contextMenuModel.ts";
import { MODEL_REASON } from "../../../../src/editor/features/assets/assetsModel.ts";
import {
  agentTag,
  announceBucket,
  inView,
  isMinimal,
  jobsForView,
  LOADING_MODEL_TEXT,
  placeholderLabel,
  placeholderRect,
  placeholderText,
  progressLabel,
  revealCamera,
  statusText,
} from "../../../../src/editor/features/assets/placeholderModel.ts";

const job = (p: Partial<AssetJobView> = {}): AssetJobView => ({
  id: "a0123456789ab",
  kind: "image",
  docId: "d",
  pageId: "p",
  parentId: null,
  targetId: null,
  box: { x: 100, y: 50, width: 480, height: 320 },
  step: "running",
  progress: 0.4,
  by: "Tú",
  startedAt: 1000,
  ...p,
});
const m = (o: Partial<Parameters<typeof placeholderRect>[1]> = {}) => ({ zoom: 0.5, world: { x: 10, y: 20 }, parent: null, target: null, ...o });

test("solo los trabajos del documento y la página abiertos", () => {
  const jobs = [job(), job({ id: "a1", pageId: "q" }), job({ id: "a2", docId: "e" })];
  assert.deepEqual(jobsForView(jobs, "d", "p").map((j) => j.id), ["a0123456789ab"]);
});

test("caja en la raíz: esquina del mundo + caja × zoom", () => {
  assert.deepEqual(placeholderRect(job(), m()), { x: 60, y: 45, w: 240, h: 160 });
});

test("caja dentro de un padre: su origen menos el scroll", () => {
  const r = placeholderRect(job({ parentId: "f" }), m({ parent: { x: 200, y: 300, scrollX: 40, scrollY: 0 } }));
  assert.deepEqual(r, { x: 200 - 20 + 50, y: 300 + 25, w: 240, h: 160 });
  assert.equal(placeholderRect(job({ parentId: "f" }), m()), null, "padre aún no pintado: no se coloca mal");
});

test("con targetId se usa la caja medida de la imagen", () => {
  const target = { x: 5, y: 6, w: 70, h: 80 };
  assert.deepEqual(placeholderRect(job({ targetId: "img", box: null }), m({ target })), target);
  assert.equal(placeholderRect(job({ targetId: "img", box: null }), m()), null);
});

test("modo mínimo bajo 88 × 56 px y siempre con iconos", () => {
  assert.equal(isMinimal("image", { w: 88, h: 56 }), false);
  assert.equal(isMinimal("image", { w: 87, h: 200 }), true);
  assert.equal(isMinimal("image", { w: 200, h: 55 }), true);
  assert.equal(isMinimal("icon", { w: 500, h: 500 }), true);
});

test("textos de estado, «Cargando modelo…» y progreso o segundos", () => {
  assert.equal(placeholderText(job()), "Generando imagen…");
  assert.equal(placeholderText(job({ kind: "stock" })), "Descargando foto…");
  assert.equal(placeholderText(job({ kind: "removeBackground", step: "model" })), LOADING_MODEL_TEXT);
  assert.equal(placeholderText(job({ kind: "removeBackground" }), "model"), LOADING_MODEL_TEXT);
  assert.equal(placeholderText(job({ kind: "vectorize" }), "model"), "Vectorizando…");
  assert.equal(progressLabel(job(), 0), "40 %");
  assert.equal(progressLabel(job({ progress: null }), 13_900), "12 s");
  assert.equal(progressLabel(job({ progress: null, startedAt: 9e9 }), 0), "0 s");
});

test("el role=status solo cambia cada 25 %", () => {
  assert.deepEqual([0, 0.24, 0.25, 0.5, 0.99, 1].map(announceBucket), [0, 0, 1, 2, 3, 4]);
  assert.equal(announceBucket(null), null);
  const a = statusText(job({ progress: 0.4 }), null);
  assert.equal(a.text, "Generando imagen, 40 %");
  assert.equal(statusText(job({ progress: 0.45 }), a), a, "mismo tramo: igual");
  assert.equal(statusText(job({ progress: 0.5 }), a).text, "Generando imagen, 50 %");
  assert.equal(statusText(job({ progress: null }), null).text, "Generando imagen");
  assert.equal(statusText(job({ kind: "removeBackground", progress: null }), null, "model").text, "Cargando modelo");
});

test("etiqueta del agente y nombre accesible", () => {
  assert.equal(agentTag("Tú"), null);
  assert.equal(agentTag("Nova · Diseñador"), "Nova · Diseñador");
  assert.equal(placeholderLabel(job({ by: "Nova · Diseñador" })), "Generando imagen · Nova · Diseñador");
  assert.equal(placeholderLabel(job()), "Generando imagen");
});

test("revelar: centra sin cambiar el zoom solo si no asoma", () => {
  const view = { w: 1000, h: 800 };
  const cam = { x: 0, y: 0, zoom: 0.5 };
  assert.equal(inView({ x: 990, y: 10, w: 50, h: 50 }, view), true);
  assert.equal(revealCamera(cam, { x: 10, y: 10, w: 50, h: 50 }, view), null);
  assert.deepEqual(revealCamera(cam, { x: 2000, y: -500, w: 200, h: 100 }, view), { x: -1600, y: 850, zoom: 0.5 });
});

// ── Menú contextual de assets (T6: `contextMenuModel.ts` con los motivos de `assetsModel`) ─────────────


const assetsInput = (o: Partial<AssetMenuInput> = {}): AssetMenuInput => ({
  insert: { image: { blocked: null, hint: "Configura un proveedor para generar imágenes" }, stock: { blocked: null, hint: null }, icon: { blocked: "Sin conexión", hint: null } },
  process: () => ({ removeBackground: MODEL_REASON, vectorize: null }),
  ...o,
});

test("lienzo vacío: grupo de assets tras «Pegar», con motivo o pista", () => {
  const menu = buildMenu(starterDocument(), [], () => null, true, {}, undefined, undefined, assetsInput());
  assert.deepEqual(menu[1]!.map((i) => i.action), ["generateImage", "stockPhotos", "generateIcon"]);
  assert.deepEqual(menu[1]!.map((i) => i.label), ["Generar imagen…", "Fotos de Unsplash…", "Generar icono…"]);
  assert.equal(menu[1]![0]!.disabled, undefined);
  assert.equal(menu[1]![0]!.tip, "Configura un proveedor para generar imágenes");
  assert.equal(menu[1]![2]!.disabled, "Sin conexión");
  assert.equal(buildMenu(starterDocument(), [], () => null, true).flat().some((i) => i.action === "generateImage"), false, "sin estado de assets, nada");
});

test("sobre una imagen: «Quitar fondo» y «Vectorizar…» tras «Recortar imagen»", () => {
  const doc = applyOps(starterDocument(), [{ op: "insert", node: { id: "img-t6", type: "image", src: "data:image/png;base64,AAAA", width: 40, height: 40 } }]).doc;
  const flat = buildMenu(doc, ["img-t6"], () => null, true, {}, undefined, undefined, assetsInput()).flat();
  const i = flat.findIndex((x) => x.action === "crop");
  assert.deepEqual(flat.slice(i + 1, i + 3).map((x) => x.action), ["removeBackground", "vectorize"]);
  assert.equal(flat[i + 1]!.disabled, MODEL_REASON);
  assert.equal(flat[i + 2]!.disabled, undefined);
  assert.equal(buildMenu(doc, ["cta"], () => null, true, {}, undefined, undefined, assetsInput()).flat().some((x) => x.action === "vectorize"), false);
});
