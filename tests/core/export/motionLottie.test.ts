import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import {
  nativeLottiePossible,
  nativeMotionLottie,
} from "../../../src/core/export/motionLottie.ts";
import {
  MotionSchema,
  motionExportPlan,
} from "../../../src/core/model/motion.ts";
test("Motion export: budgets, native composition excludes metadata and complex content requires raster", () => {
  const doc = starterDocument(),
    motion = MotionSchema.parse({
      durationMs: 1000,
      fps: 10,
      tracks: [
        {
          nodeId: "a",
          property: "x",
          keyframes: [
            { timeMs: 0, value: 0 },
            { timeMs: 1000, value: 100 },
          ],
        },
      ],
    });
  const root = {
    id: "root",
    type: "frame" as const,
    width: 320,
    height: 200,
    fill: "#ffffff",
    speakerNotes: "SECRET_NOTES",
    motion,
    children: [
      {
        id: "a",
        type: "rect" as const,
        width: 20,
        height: 20,
        fill: "#ff0000",
      },
    ],
  };
  doc.pages[0]!.children = [root];
  assert.ok(nativeLottiePossible(root));
  const out = nativeMotionLottie(root, motion);
  assert.equal(out.op, 10);
  assert.equal(out.layers.length, 2);
  assert.ok(!JSON.stringify(out).includes("SECRET_NOTES"));
  assert.equal(
    nativeLottiePossible({
      ...root,
      shadow: { x: 0, y: 0, blur: 3, color: "#000000" },
    }),
    false,
  );
  assert.throws(
    () => motionExportPlan({ ...root, width: 4000 }, motion),
    /dimensiones/,
  );
  assert.throws(
    () =>
      motionExportPlan(
        { ...root, width: 1920, height: 1080 },
        { ...motion, durationMs: 30000, fps: 60 },
      ),
    /dimensiones/,
  );
});
test("Lottie: native dimensions retain geometry; incompatible coupled timing uses explicit raster path", () => {
  const motion = MotionSchema.parse({
    durationMs: 1000,
    fps: 10,
    tracks: [
      {
        nodeId: "child",
        property: "width",
        keyframes: [
          { timeMs: 0, value: 20 },
          { timeMs: 1000, value: 100 },
        ],
      },
      {
        nodeId: "child",
        property: "height",
        keyframes: [
          { timeMs: 0, value: 20 },
          { timeMs: 1000, value: 60 },
        ],
      },
    ],
  });
  const root = {
    id: "root",
    type: "frame" as const,
    width: 320,
    height: 200,
    fill: "#ffffff",
    motion,
    children: [
      {
        id: "child",
        type: "rect" as const,
        x: 20,
        y: 20,
        width: 20,
        height: 20,
        fill: "#ff0000",
      },
    ],
  };
  assert.ok(nativeLottiePossible(root));
  const out = nativeMotionLottie(root, motion);
  const shape = out.layers[0] as { shapes: { s: { a: number; k: unknown } }[] };
  assert.equal(shape.shapes[0]!.s.a, 1);
  motion.tracks[1]!.keyframes[0]!.easing = "hold";
  assert.equal(nativeLottiePossible(root), false);
});
