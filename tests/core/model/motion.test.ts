import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MotionSchema,
  insertedKeyframe,
  motionValue,
  evaluateMotion,
} from "../../../src/core/model/motion.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
const motion = {
  durationMs: 1000,
  fps: 10,
  tracks: [
    {
      nodeId: "child",
      property: "x",
      keyframes: [
        { timeMs: 0, value: 0, easing: "linear" },
        { timeMs: 1000, value: 100, easing: "linear" },
      ],
    },
  ],
} as const;
const timeline = () => MotionSchema.parse(motion);
test("motion: exact endpoints, clamp, easing, hold and solid interpolation", () => {
  const t = timeline().tracks[0]!;
  assert.equal(motionValue(t, -10), 0);
  assert.equal(motionValue(t, 500), 50);
  assert.equal(motionValue(t, 2000), 100);
  t.keyframes[0]!.easing = "hold";
  assert.equal(motionValue(t, 999), 0);
  assert.equal(motionValue(t, 1000), 100);
  t.keyframes[0]!.easing = "ease-in";
  assert.equal(motionValue(t, 500), 25);
  t.keyframes[0]!.easing = "ease-out";
  assert.equal(motionValue(t, 500), 75);
  t.keyframes[0]!.easing = "ease-in-out";
  assert.equal(motionValue(t, 500), 50);
  t.property = "fill";
  t.keyframes[0]!.value = "#000000";
  t.keyframes[1]!.value = "#ffffff";
  assert.equal(motionValue(t, 500), "#808080");
});
test("motion: strict finite domains, sorted unique times and limits", () => {
  for (const change of [
    { durationMs: 99 },
    { fps: 61 },
    { extra: 1 },
    { tracks: [{ ...motion.tracks[0], property: "text" }] },
    {
      tracks: [
        { ...motion.tracks[0], keyframes: [{ timeMs: 0, value: Infinity }] },
      ],
    },
    {
      tracks: [
        {
          ...motion.tracks[0],
          keyframes: [
            { timeMs: 0, value: 1 },
            { timeMs: 0, value: 2 },
          ],
        },
      ],
    },
  ])
    assert.equal(
      MotionSchema.safeParse({ ...motion, ...change }).success,
      false,
    );
  assert.equal(
    MotionSchema.safeParse({
      ...motion,
      tracks: Array(201).fill(motion.tracks[0]),
    }).success,
    false,
  );
});
test("motion: final atomic references, inert deleted targets, roundtrip and copy remap", () => {
  const d = starterDocument();
  d.pages[0]!.children = [];
  const doc = applyOps(d, [
    {
      op: "insert",
      node: {
        id: "root",
        type: "frame",
        width: 320,
        height: 200,
        motion: timeline(),
        children: [{ id: "child", type: "rect", width: 20, height: 20 }],
      },
    },
  ]).doc;
  validateDocument(JSON.parse(JSON.stringify(doc)));
  assert.equal(locate(evaluateMotion(doc, "root", 500), "child")!.node.x, 50);
  assert.equal(locate(doc, "child")!.node.x, undefined);
  assert.throws(
    () =>
      applyOps(doc, [
        {
          op: "update",
          id: "root",
          props: {
            motion: {
              ...motion,
              tracks: [{ ...motion.tracks[0], nodeId: "outside" }],
            },
          },
        },
      ]),
    /motion/,
  );
  const deleted = applyOps(doc, [{ op: "delete", id: "child" }]).doc;
  validateDocument(deleted);
  const copy = applyOps(doc, [{ op: "duplicate", id: "root" }]).doc.pages[0]!
    .children[1]!;
  assert.equal(copy.motion!.tracks[0]!.nodeId, copy.children![0]!.id);
  assert.throws(
    () =>
      applyOps(doc, [
        { op: "update", id: "child", props: { motion: timeline() } },
      ]),
    /motion/,
  );
});
test("motion: cross-document paste, library prefixes, instances and import repair", async () => {
  const { pasteOps, CLIPBOARD_MARK } = await import(
    "../../../src/core/operations/edit.ts"
  );
  const { prefixIds } = await import("../../../src/core/library/shared.ts");
  const { expandInstance } = await import(
    "../../../src/core/render/resolve.ts"
  );
  const { repairDocument } = await import("../../../src/core/model/schema.ts");
  const doc = starterDocument();
  doc.pages[0]!.children = [];
  const root = {
    id: "root",
    type: "frame" as const,
    width: 320,
    height: 200,
    reusable: true,
    motion: timeline(),
    children: [{ id: "child", type: "rect" as const, width: 20, height: 20 }],
  };
  doc.pages[0]!.children = [root];
  const dest = starterDocument();
  dest.pages[0]!.children = [{ id: "child", type: "rect" }];
  const pasted = applyOps(
    dest,
    pasteOps(
      dest,
      {
        kind: CLIPBOARD_MARK,
        nodes: [root],
        bounds: {},
        source: { docId: "source", name: "Source" },
      },
      null,
      0,
    ),
  ).doc.pages[0]!.children[1]!;
  assert.equal(pasted.motion!.tracks[0]!.nodeId, pasted.children![0]!.id);
  assert.notEqual(pasted.motion!.tracks[0]!.nodeId, "child");
  const prefixed = prefixIds(root, "lib-", new Set(["root", "child"]));
  assert.equal(prefixed.motion!.tracks[0]!.nodeId, "lib-child");
  assert.equal(
    expandInstance(doc, { id: "inst", type: "instance", ref: "root" })!.motion,
    undefined,
  );
  assert.throws(
    () =>
      applyOps(doc, [
        { op: "insert", node: { id: "inst", type: "instance", ref: "root" } },
        { op: "update", id: "inst/child", props: { motion: timeline() } },
      ]),
    /motion/,
  );
  const invalid = structuredClone(doc);
  invalid.pages[0]!.children.push({
    id: "outside",
    type: "rect",
    motion: timeline(),
  });
  assert.throws(() => validateDocument(invalid), /motion/);
  repairDocument(invalid);
  assert.equal(locate(invalid, "outside")!.node.motion, undefined);
});
test("motion: domain and total keyframe limits, before/after range and explicit layout", () => {
  const t = timeline().tracks[0]!;
  t.keyframes[0]!.timeMs = 200;
  assert.equal(motionValue(t, 100), 0);
  for (const [property, value] of [
    ["opacity", 1.1],
    ["width", -1],
    ["fill", "url(x)"],
    ["fill", "$variable"],
    ["x", NaN],
  ] as const)
    assert.equal(
      MotionSchema.safeParse({
        ...motion,
        tracks: [
          { nodeId: "child", property, keyframes: [{ timeMs: 0, value }] },
        ],
      }).success,
      false,
    );
  const keys = Array.from({ length: 200 }, (_, i) => ({ timeMs: i, value: i }));
  assert.equal(
    MotionSchema.safeParse({
      ...motion,
      tracks: Array.from({ length: 51 }, (_, i) => ({
        nodeId: `n${i}`,
        property: "x",
        keyframes: keys,
      })),
    }).success,
    false,
  );
  const d = starterDocument();
  d.pages[0]!.children = [];
  assert.throws(
    () =>
      applyOps(d, [
        {
          op: "insert",
          node: {
            id: "root",
            type: "frame",
            layout: "horizontal",
            motion: timeline(),
            children: [{ id: "child", type: "rect", width: 20, height: 20 }],
          },
        },
      ]),
    /posición libre/,
  );
});

test('motion: removing the last timeline does not bypass validation when motion is added again', () => {
  const base = starterDocument();
  base.pages[0]!.children = [{ id: 'root', type: 'frame', children: [{ id: 'child', type: 'rect', width: 20, height: 20 }] }];
  const animated = applyOps(base, [{ op: 'update', id: 'root', props: { motion: timeline() } }]).doc;
  const cleared = applyOps(animated, [{ op: 'update', id: 'root', props: { motion: null } }]).doc;
  assert.equal(locate(cleared, 'root')!.node.motion, undefined);
  assert.deepEqual(locate(applyOps(cleared, [{ op: 'update', id: 'root', props: { motion: timeline() } }]).doc, 'root')!.node.motion, timeline());
  assert.throws(() => applyOps(cleared, [{ op: 'update', id: 'child', props: { motion: timeline() } }]), /motion: timeline/);
  assert.throws(() => applyOps(cleared, [{ op: 'update', id: 'root', props: { motion: { ...timeline(), tracks: [{ ...timeline().tracks[0], nodeId: 'missing' }] } } }]), /motion: destino/);
});

test("un keyframe en medio de un tramo parado lo deja parado hasta el siguiente", () => {
  const track = { nodeId: "a", property: "x" as const, keyframes: [{ timeMs: 0, value: 0, easing: "hold" as const }, { timeMs: 1000, value: 100, easing: "linear" as const }] };
  const k = insertedKeyframe(track, 500);
  assert.deepEqual(k, { timeMs: 500, value: 0, easing: "hold" });
  const next = { ...track, keyframes: [track.keyframes[0]!, k, track.keyframes[1]!] };
  for (const t of [250, 500, 750, 999, 1000]) assert.equal(motionValue(next, t), motionValue(track, t));
});
