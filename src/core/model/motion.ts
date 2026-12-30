import { z } from "zod";
import { cloneDocumentData } from "./clone.ts";
import { isNodeIdParam } from "./safe.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";
export const MOTION_PROPERTIES = [
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "opacity",
  "fill",
] as const;
export const MOTION_EASINGS = [
  "linear",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "hold",
] as const;
export const MotionKeyframeSchema = z
  .object({
    timeMs: z.number().finite().min(0).max(30000),
    value: z.union([
      z.number().finite(),
      z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .transform((v) => v.toLowerCase()),
    ]),
    easing: z.enum(MOTION_EASINGS).default("linear"),
  })
  .strict();
export const MotionTrackSchema = z
  .object({
    nodeId: z.string().refine(isNodeIdParam),
    property: z.enum(MOTION_PROPERTIES),
    keyframes: z.array(MotionKeyframeSchema).min(1).max(200),
  })
  .strict()
  .superRefine((v, ctx) => {
    for (let i = 0; i < v.keyframes.length; i++) {
      const k = v.keyframes[i]!;
      if (i && k.timeMs <= v.keyframes[i - 1]!.timeMs)
        ctx.addIssue({
          code: "custom",
          message: "motion: tiempos ordenados y únicos",
        });
      if (
        v.property === "fill"
          ? typeof k.value !== "string"
          : typeof k.value !== "number" ||
            Math.abs(k.value) > 1000000 ||
            (["width", "height", "opacity"].includes(v.property) &&
              k.value < 0) ||
            (v.property === "opacity" && k.value > 1)
      )
        ctx.addIssue({
          code: "custom",
          message: "motion: valor fuera del dominio de la propiedad",
        });
    }
  });
export const MotionSchema = z
  .object({
    durationMs: z.number().finite().min(100).max(30000),
    fps: z.number().int().min(1).max(60),
    tracks: z.array(MotionTrackSchema).max(200),
  })
  .strict()
  .superRefine((v, ctx) => {
    const keys = new Set<string>();
    let count = 0;
    for (const t of v.tracks) {
      const key = `${t.nodeId}:${t.property}`;
      if (keys.has(key))
        ctx.addIssue({
          code: "custom",
          message: "motion: una pista por nodo y propiedad",
        });
      keys.add(key);
      count += t.keyframes.length;
      if (t.keyframes.some((k) => k.timeMs > v.durationMs))
        ctx.addIssue({
          code: "custom",
          message: "motion: keyframe después de la duración",
        });
    }
    if (count > 10000)
      ctx.addIssue({
        code: "custom",
        message: "motion: máximo 10000 keyframes",
      });
  });
export type Motion = z.infer<typeof MotionSchema>;
export type MotionTrack = z.infer<typeof MotionTrackSchema>;
export function motionEase(
  t: number,
  easing: MotionTrack["keyframes"][number]["easing"],
): number {
  switch (easing) {
    case "hold":
      return 0;
    case "ease-in":
      return t * t;
    case "ease-out":
      return 1 - (1 - t) ** 2;
    case "ease-in-out":
      return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    default:
      return t;
  }
}
/** Keyframe nuevo en medio de una pista: el valor que se ve en ese instante, y un tramo en `hold` sigue parado hasta el siguiente. */
export function insertedKeyframe(track: MotionTrack, timeMs: number): MotionTrack["keyframes"][number] {
  const before = track.keyframes.findLast((k) => k.timeMs <= timeMs);
  return { timeMs, value: motionValue(track, timeMs), easing: before?.easing === "hold" ? "hold" : "linear" };
}

export function motionValue(
  track: MotionTrack,
  timeMs: number,
): number | string {
  const frames = track.keyframes;
  if (timeMs <= frames[0]!.timeMs) return frames[0]!.value;
  const next = frames.findIndex((k) => k.timeMs > timeMs);
  if (next < 0) return frames.at(-1)!.value;
  const a = frames[next - 1]!,
    b = frames[next]!,
    t = motionEase((timeMs - a.timeMs) / (b.timeMs - a.timeMs), a.easing);
  if (typeof a.value === "number" && typeof b.value === "number")
    return a.value + (b.value - a.value) * t;
  const ca = String(a.value),
    cb = String(b.value);
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(ca.slice(i, i + 2), 16) * (1 - t) +
            parseInt(cb.slice(i, i + 2), 16) * t,
        )
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export function motionRoots(doc: JavDocument): JavNode[] {
  return doc.pages.flatMap((p) =>
    p.children.filter((n) => n.type === "frame" && !n.note),
  );
}
/** Properties with implicit layout or nonliteral source values require an explicit design edit first. */
export function motionPropertyProblem(
  root: JavNode,
  nodeId: string,
  property: MotionTrack["property"],
): string | null {
  let node: JavNode | undefined, parent: JavNode | undefined;
  const visit = (n: JavNode, p?: JavNode) => {
    if (n.id === nodeId) {
      node = n;
      parent = p;
    }
    for (const c of n.children ?? []) visit(c, n);
  };
  visit(root);
  if (!node) return null;
  if (
    ["width", "height"].includes(property) &&
    typeof node[property] !== "number"
  )
    return "motion: dimensiones animadas requieren píxeles numéricos";
  if (
    ["x", "y"].includes(property) &&
    parent?.layout &&
    parent.layout !== "none" &&
    !node.absolute
  )
    return "motion: x/y requieren posición libre, sin convertir auto layout";
  if (
    property === "fill" &&
    (["text", "icon"].includes(node.type) ||
      (node.fill !== undefined &&
        (typeof node.fill !== "string" || !/^#[0-9a-f]{6}$/i.test(node.fill))))
  )
    return "motion: fill requiere capa con relleno sólido #rrggbb, sin variables";
  return null;
}
/** Existing deleted references are inert; new writes may only refer to concrete descendants. */
export function motionProblem(
  doc: JavDocument,
  before?: JavDocument,
): string | null {
  const animated: JavNode[] = [];
  for (const p of doc.pages)
    walk(p.children, (n) => { if (n.motion) animated.push(n); });
  // Keep reference validation global when motion exists, without constructing
  // global indexes for every ordinary edit of a document without timelines.
  if (!animated.length) return null;
  const roots = new Set(motionRoots(doc).map((n) => n.id)),
    all = new Set<string>(),
    old = new Map<string, Motion>();
  for (const p of doc.pages)
    walk(p.children, (n) => {
      all.add(n.id);
    });
  for (const p of before?.pages ?? [])
    walk(p.children, (n) => {
      if (n.motion) old.set(n.id, n.motion);
    });
  let problem: string | null = null;
  for (const n of animated) {
    if (!roots.has(n.id)) {
      problem ??= "motion: timeline solo en frame raíz sin nota";
      continue;
    }
    const local = new Map<string, JavNode>();
    walk([n], (c) => {
      local.set(c.id, c);
    });
    for (const t of n.motion!.tracks) {
      problem ??= motionPropertyProblem(n, t.nodeId, t.property);
      if (!local.has(t.nodeId)) {
        const unchanged = old
          .get(n.id)
          ?.tracks.some((o) => JSON.stringify(o) === JSON.stringify(t));
        if (all.has(t.nodeId) || (before && !unchanged))
          problem ??= `motion: destino ${t.nodeId} fuera del subárbol`;
      }
    }
  }
  return problem;
}
export function remapMotion(
  nodes: JavNode[],
  ids: ReadonlyMap<string, string>,
): void {
  walk(nodes, (n) => {
    if (n.motion)
      n.motion = {
        ...n.motion,
        tracks: n.motion.tracks
          .filter((t) => ids.has(t.nodeId))
          .map((t) => ({ ...t, nodeId: ids.get(t.nodeId)! })),
      };
  });
}
/** Snapshot only: never changes the source or dispatches operations. */
export function evaluateMotion(
  doc: JavDocument,
  frameId: string,
  timeMs: number,
  timeline?: Motion,
): JavDocument {
  const copy = cloneDocumentData(doc),
    root = motionRoots(copy).find((n) => n.id === frameId);
  const m = timeline ?? root?.motion;
  if (!root || !m) return copy;
  const nodes = new Map<string, JavNode>();
  walk([root], (n) => {
    nodes.set(n.id, n);
  });
  for (const track of m.tracks) {
    const node = nodes.get(track.nodeId);
    if (!node) continue;
    Object.assign(node, {
      [track.property]: motionValue(
        track,
        Math.max(0, Math.min(m.durationMs, timeMs)),
      ),
    });
  }
  return copy;
}
export const MOTION_EXPORT_LIMITS = {
  side: 1920,
  pixels: 2073600,
  frames: 1800,
  bytes: 16 * 1024 * 1024,
  workPixels: 600000000,
  timeoutMs: 180000,
} as const;
export function motionExportPlan(root: JavNode, timeline: Motion) {
  const m = MotionSchema.parse(timeline),
    width = root.width,
    height = root.height,
    frames = Math.ceil((m.durationMs * m.fps) / 1000);
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MOTION_EXPORT_LIMITS.side ||
    height > MOTION_EXPORT_LIMITS.side ||
    width * height > MOTION_EXPORT_LIMITS.pixels ||
    frames > MOTION_EXPORT_LIMITS.frames ||
    width * height * frames > MOTION_EXPORT_LIMITS.workPixels
  )
    throw new Error(
      "motion: exportación requiere dimensiones enteras 1–1920, ≤2073600 píxeles, ≤1800 frames y ≤600 millones de píxeles procesados",
    );
  return { width, height, frames, durationMs: m.durationMs, fps: m.fps };
}
