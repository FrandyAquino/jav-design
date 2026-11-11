import assert from "node:assert/strict";
import { test } from "node:test";
import {
  spotlightBackground,
  stageBox,
  stageCursor,
  stageFit,
  toScreen,
  tourRoots,
  trailSegments,
  visibleInk,
  worldTransform,
  zoomAvailability,
} from "../../../../src/editor/features/slides/presentStageModel.ts";
import { toWorld, tourRect, zoomRect } from "../../../../src/editor/lib/presentCamera.ts";
import type { InkStroke } from "../../../../src/editor/lib/presentInk.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";

const doc = (children: object[]) => ({ version: 2, pages: [{ id: "p", name: "P", children }] }) as unknown as JavDocument;
const frame = (id: string, x: number, y: number, w: number, h: number, extra: object = {}) => ({ id, type: "frame", x, y, width: w, height: h, ...extra });
const d = doc([frame("a", 0, 0, 1600, 900), frame("b", 2000, 0, 1600, 900), frame("n", 0, 1000, 100, 100, { note: true }), frame("h", 0, 2000, 10, 10, { visible: false })]);

test("stageBox: diapositiva = su caja; tour = caja con margen y límites de página", () => {
  const s = stageBox(d, "p", "a", "slides")!;
  assert.deepEqual(s.base, { x: 0, y: 0, w: 1600, h: 900 });
  assert.equal(s.limits.maxW, 1600);
  const t = stageBox(d, "p", "a", "tour")!;
  assert.deepEqual(t.base, tourRect(s.slide));
  assert.ok(t.limits.maxW > 1600);
  assert.equal(stageBox(null, "p", "a", "slides"), null);
  assert.equal(stageBox(d, "p", "zz", "slides"), null);
});

test("tourRoots salta notas y ocultas", () => {
  assert.deepEqual(tourRoots(d, "p").map((r) => r.id), ["a", "b"]);
  assert.deepEqual(tourRoots(d, "otra"), []);
});

test("zoomAvailability: encajada no aleja en diapositivas; a 8× no acerca", () => {
  const box = stageBox(d, "p", "a", "slides")!;
  assert.deepEqual(zoomAvailability(null, box), { canIn: true, canOut: false });
  const max = { x: 0, y: 0, w: 200, h: 112.5 };
  assert.deepEqual(zoomAvailability(max, box), { canIn: false, canOut: true });
  const mid = zoomRect(box.base, { x: 800, y: 450 }, 2, box.limits);
  assert.deepEqual(zoomAvailability(mid, box), { canIn: true, canOut: true });
});

test("stageFit, toScreen y toWorld son inversas; worldTransform es la misma matriz", () => {
  const box = stageBox(d, "p", "a", "slides")!;
  const fit = stageFit(null, box, { w: 800, h: 800 });
  const p = { x: 123, y: 456 };
  const back = toWorld(fit, toScreen(fit, p));
  assert.ok(Math.abs(back.x - p.x) < 1e-9 && Math.abs(back.y - p.y) < 1e-9);
  assert.equal(worldTransform(fit), `matrix(${fit.scale}, 0, 0, ${fit.scale}, ${fit.tx}, ${fit.ty})`);
  assert.deepEqual(stageFit(null, null, { w: 10, h: 10 }), { scale: 1, tx: 0, ty: 0 });
});

test("stageCursor por herramienta y zoom", () => {
  assert.equal(stageCursor("laser", false, false), "cursor-none");
  assert.equal(stageCursor("spotlight", true, true), "cursor-none");
  assert.equal(stageCursor("draw", true, false), "cursor-crosshair");
  assert.equal(stageCursor("none", true, false), "cursor-grab");
  assert.equal(stageCursor("none", true, true), "cursor-grabbing");
  assert.equal(stageCursor("none", false, false), "");
});

test("visibleInk: solo la diapositiva actual salvo en el tour", () => {
  const ink: InkStroke[] = [
    { id: 1, slideId: "a", width: 2, points: [0, 0] },
    { id: 2, slideId: "b", width: 2, points: [0, 0] },
  ];
  assert.deepEqual(visibleInk(ink, "slides", "a").map((s) => s.id), [1]);
  assert.equal(visibleInk(ink, "tour", "a").length, 2);
});

test("spotlightBackground: círculo transparente y velo con el token", () => {
  assert.equal(
    spotlightBackground({ x: 10.04, y: 20 }, 50),
    "radial-gradient(circle at 10px 20px, transparent 50px, var(--color-present-dim) 51px)",
  );
  assert.match(spotlightBackground({ x: 0, y: 0 }, -5), /transparent 0px/);
});

test("trailSegments: más viejo, más transparente; sin estela con un punto", () => {
  const fit = { scale: 2, tx: 10, ty: 0 };
  assert.deepEqual(trailSegments([{ x: 0, y: 0, t: 0 }], fit, 250), []);
  const segs = trailSegments(
    [
      { x: 0, y: 0, t: 0 },
      { x: 1, y: 0, t: 100 },
      { x: 2, y: 0, t: 250 },
    ],
    fit,
    250,
  );
  assert.equal(segs.length, 2);
  assert.ok(segs[0]!.opacity < segs[1]!.opacity);
  assert.deepEqual([segs[1]!.x2, segs[1]!.y2], [14, 0]);
});

test("Smart interpola el encaje de tamaños diferentes; tour/fundido no añaden otra cámara", async () => {
  const { transitionStageBox } = await import("../../../../src/editor/features/slides/presentStageModel.ts");
  const box = { slide: { x: 1000, y: 0, w: 800, h: 400 }, base: { x: 1000, y: 0, w: 800, h: 400 }, limits: { minW: 100, maxW: 800, bounds: { x: 1000, y: 0, w: 800, h: 400 } } };
  const from = { id: "a", type: "frame" as const, width: 400, height: 200 };
  const to = { id: "b", type: "frame" as const, width: 800, height: 400 };
  assert.deepEqual(transitionStageBox(box, { from, to, config: { kind: "smart" }, progress: .5 })?.slide, { x: 1000, y: 0, w: 600, h: 300 });
  assert.equal(transitionStageBox(box, { from, to, config: { kind: "fade" }, progress: .5 }), box);
  assert.equal(transitionStageBox(box, null), box);
});
