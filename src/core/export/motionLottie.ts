import {
  motionValue,
  motionExportPlan,
  type Motion,
  type MotionTrack,
} from "../model/motion.ts";
import { walk } from "../model/tree.ts";
import type { JavNode } from "../model/types.ts";
const fixed = (k: unknown) => ({ a: 0, k });
const transform = () => ({
  o: fixed(100),
  r: fixed(0),
  p: fixed([0, 0, 0]),
  a: fixed([0, 0, 0]),
  s: fixed([100, 100, 100]),
});
export function lottieComposition(root: JavNode, motion: Motion) {
  const plan = motionExportPlan(root, motion);
  return {
    v: "5.12.2",
    fr: plan.fps,
    ip: 0,
    op: (plan.durationMs * plan.fps) / 1000,
    w: plan.width,
    h: plan.height,
    nm: "Jav Motion",
    ddd: 0,
    assets: [] as Record<string, unknown>[],
    layers: [] as Record<string, unknown>[],
  };
}
/** Deliberately conservative: anything not proven representable uses the real renderer. */
export function nativeLottiePossible(root: JavNode): boolean {
  let ok = root.opacity === undefined || root.opacity === 1;
  if (
    root.motion?.tracks.some(
      (t) => t.nodeId === root.id && t.property === "opacity",
    )
  )
    ok = false;
  const allowed = new Set([
    "id",
    "type",
    "name",
    "x",
    "y",
    "width",
    "height",
    "rotation",
    "opacity",
    "fill",
    "children",
    "motion",
    "prototype",
    "speakerNotes",
    "slideTransition",
    "visible",
    "locked",
    "reusable",
  ]);
  walk([root], (n) => {
    for (const props of [
      ["width", "height"],
      ["x", "width"],
      ["y", "height"],
    ]) {
      const tracks =
        root.motion?.tracks.filter(
          (t) => t.nodeId === n.id && props.includes(t.property),
        ) ?? [];
      const timing = tracks.map((t) =>
        JSON.stringify(t.keyframes.map((k) => [k.timeMs, k.easing])),
      );
      if (new Set(timing).size > 1) ok = false;
    }
    if (
      (n !== root && !!n.children?.length) ||
      (n.visible === false && !!n.children?.length) ||
      !["frame", "rect", "ellipse"].includes(n.type) ||
      Object.keys(n).some((k) => !allowed.has(k)) ||
      typeof n.width !== "number" ||
      typeof n.height !== "number" ||
      (n.fill !== undefined && !/^#[0-9a-f]{6}$/i.test(n.fill))
    )
      ok = false;
  });
  return ok;
}
/** Exact quadratic easing is cubic Bezier with linear time; ease-in-out splits at its midpoint. */
function animatedProperty(
  motion: Motion,
  node: JavNode,
  property: MotionTrack["property"],
  base: number | string,
  convert: (value: number | string) => number | number[],
) {
  const track = motion.tracks.find(
    (t) => t.nodeId === node.id && t.property === property,
  );
  if (!track) return fixed(convert(base));
  return animatedFromTrack(motion, track, (time) =>
    convert(motionValue(track, time)),
  );
}
function animatedFromTrack(
  motion: Motion,
  track: MotionTrack,
  sample: (time: number) => number | number[],
) {
  const frames = track.keyframes.flatMap((k, i) => {
    const next = track.keyframes[i + 1];
    return k.easing === "ease-in-out" && next
      ? [
          { ...k, easing: "ease-in" as const },
          {
            timeMs: (k.timeMs + next.timeMs) / 2,
            value: motionValue(track, (k.timeMs + next.timeMs) / 2),
            easing: "ease-out" as const,
          },
        ]
      : [{ ...k }];
  });
  if (frames[0]!.timeMs > 0)
    frames.unshift({ ...frames[0]!, timeMs: 0, easing: "hold" });
  const array = (v: number | number[]) => (typeof v === "number" ? [v] : v);
  return {
    a: 1,
    k: frames.map((k, i) => {
      const next = frames[i + 1],
        s = array(sample(k.timeMs));
      const y =
        k.easing === "ease-in"
          ? [0, 1 / 3]
          : k.easing === "ease-out"
            ? [2 / 3, 1]
            : [1 / 3, 2 / 3];
      return {
        t: (k.timeMs * motion.fps) / 1000,
        s,
        ...(next
          ? k.easing === "hold"
            ? { h: 1 }
            : {
                h: 0,
                e: array(sample(next.timeMs)),
                o: { x: 1 / 3, y: y[0] },
                i: { x: 2 / 3, y: y[1] },
              }
          : {}),
      };
    }),
  };
}
function derivedProperty(
  motion: Motion,
  node: JavNode,
  properties: MotionTrack["property"][],
  sample: (node: JavNode) => number | number[],
) {
  const tracks = motion.tracks.filter(
    (t) => t.nodeId === node.id && properties.includes(t.property),
  );
  if (!tracks.length) return fixed(sample(node));
  return animatedFromTrack(motion, tracks[0]!, (time) => {
    const value = { ...node };
    for (const track of tracks)
      Object.assign(value, { [track.property]: motionValue(track, time) });
    return sample(value);
  });
}
export function nativeMotionLottie(root: JavNode, motion: Motion) {
  const out = lottieComposition(root, motion),
    nodes: { n: JavNode; parent?: number }[] = [];
  const visit = (n: JavNode, parent?: number) => {
    const index = nodes.push({ n, parent });
    for (const c of n.children ?? []) visit(c, index);
  };
  visit(root);
  nodes.forEach(({ n, parent }, i) => {
    const dimensions = (get: (width: number, height: number) => number[]) =>
      derivedProperty(motion, n, ["width", "height"], (v) =>
        get(Number(v.width), Number(v.height)),
      );
    const prop = (
      property: MotionTrack["property"],
      base: number | string,
      convert: (v: number | string) => number | number[] = Number,
    ) => animatedProperty(motion, n, property, base, convert);
    const color = (v: number | string) =>
      [1, 3, 5]
        .map((k) => parseInt(String(v).slice(k, k + 2), 16) / 255)
        .concat(1);
    out.layers.unshift({
      ddd: 0,
      ind: i + 1,
      ty: 4,
      nm: `Layer ${i + 1}`,
      ...(parent ? { parent } : {}),
      sr: 1,
      ip: 0,
      op: out.op,
      st: 0,
      bm: 0,
      ks: {
        ...transform(),
        p: {
          s: true,
          x: derivedProperty(
            motion,
            n,
            ["x", "width"],
            (v) =>
              (v.x ?? 0) -
              (n === root ? (root.x ?? 0) : 0) +
              Number(v.width) / 2,
          ),
          y: derivedProperty(
            motion,
            n,
            ["y", "height"],
            (v) =>
              (v.y ?? 0) -
              (n === root ? (root.y ?? 0) : 0) +
              Number(v.height) / 2,
          ),
          z: fixed(0),
        },
        a: dimensions((w, h) => [w / 2, h / 2, 0]),
        r: prop("rotation", n.rotation ?? 0),
        o:
          n.visible === false
            ? fixed(0)
            : prop("opacity", n.opacity ?? 1, (v) => Number(v) * 100),
      },
      shapes: [
        {
          ty: n.type === "ellipse" ? "el" : "rc",
          d: 1,
          p: dimensions((w, h) => [w / 2, h / 2]),
          s: dimensions((w, h) => [w, h]),
          ...(n.type !== "ellipse" ? { r: fixed(0) } : {}),
          nm: "Shape",
        },
        {
          ty: "fl",
          c: prop("fill", n.fill ?? "#000000", color),
          o: fixed(
            n.fill ||
              motion.tracks.some(
                (t) => t.nodeId === n.id && t.property === "fill",
              )
              ? 100
              : 0,
          ),
          r: 1,
          bm: 0,
          nm: "Fill",
        },
      ],
    });
  });
  return out;
}
export function rasterLottieFrame(
  out: ReturnType<typeof lottieComposition>,
  data: string,
  index: number,
  end: number,
): void {
  const id = `image_${index}`;
  out.assets.push({ id, w: out.w, h: out.h, u: "", p: data, e: 1 });
  out.layers.unshift({
    ddd: 0,
    ind: index + 1,
    ty: 2,
    nm: `Raster ${index + 1}`,
    refId: id,
    sr: 1,
    ks: transform(),
    ip: index,
    op: end,
    st: 0,
    bm: 0,
  });
}
