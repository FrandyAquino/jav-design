import {
  MotionSchema,
  motionExportPlan,
  motionRoots,
  MOTION_EXPORT_LIMITS,
  type Motion,
} from "../../core/model/motion.ts";
import {
  lottieComposition,
  nativeLottiePossible,
  nativeMotionLottie,
  rasterLottieFrame,
} from "../../core/export/motionLottie.ts";
import { walk } from "../../core/model/tree.ts";
import { useEditor } from "../state/store.ts";
import { createMotionRenderer } from "./motionRenderer.ts";
import { waitForFonts } from "./fonts.ts";
import { waitForIcons } from "../lib/canvasIcons.ts";
import { rasterCanvas } from "./rasterize.ts";
export type MotionFormat = "mp4" | "webm" | "gif" | "lottie";
export interface MotionExportResult {
  data: string;
  mimeType: string;
  format: MotionFormat;
  width: number;
  height: number;
  durationMs: number;
  frames: number;
  warnings: string[];
}
let busy = false;
export function abortable<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new Error("Motion cancelado"));
    };
    signal.addEventListener("abort", abort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener("abort", abort);
        signal.aborted ? abort() : resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", abort);
        reject(e);
      },
    );
  });
}
const mime = {
  mp4: "video/mp4",
  webm: "video/webm",
  gif: "image/gif",
  lottie: "application/json",
};
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
/** One bounded job. Every wait races abort; cleanup releases the slot even if a browser API stalls. */
export async function exportMotion(
  frameId: string,
  format: MotionFormat,
  signal: AbortSignal,
  progress: (value: number) => void = () => {},
  override?: Motion,
): Promise<MotionExportResult> {
  if (busy) throw new Error("Ya hay una exportación Motion en curso");
  if (!(format in mime)) throw new Error("Formato Motion inválido");
  signal.throwIfAborted();
  const initial = useEditor.getState(),
    doc = initial.doc,
    docId = initial.docId;
  const source = doc && motionRoots(doc).find((n) => n.id === frameId);
  if (
    !doc ||
    !source ||
    Object.keys(initial.patches).length ||
    initial.editingText
  )
    throw new Error(
      "Motion: selecciona un frame raíz y termina la edición actual",
    );
  const motion = MotionSchema.parse(override ?? source.motion),
    plan = motionExportPlan(source, motion);
  let nodes = 0;
  walk([source], () => {
    nodes++;
  });
  if (nodes > 2000 || nodes * plan.frames > 200000)
    throw new Error(
      "Motion: máximo 2000 capas y 200000 capas por frames procesados",
    );
  if (format === "mp4" && (plan.width % 2 || plan.height % 2))
    throw new Error("MP4 AVC requiere dimensiones pares");
  busy = true;
  const controller = new AbortController(),
    abort = () =>
      controller.abort(
        new Error("Motion cancelado o documento/revisión cambiado"),
      );
  const unsubscribe = useEditor.subscribe((s) => {
    if (
      s.doc !== doc ||
      s.docId !== docId ||
      Object.keys(s.patches).length ||
      s.editingText
    )
      abort();
  });
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, MOTION_EXPORT_LIMITS.timeoutMs),
    own = controller.signal;
  const check = () => {
    if (signal.aborted) abort();
    own.throwIfAborted();
  };
  const host = document.createElement("div");
  host.dataset.motionCapture = "";
  host.style.cssText =
    "position:fixed;left:-100000px;top:0;pointer-events:none";
  document.body.append(host);
  let renderer: Awaited<ReturnType<typeof createMotionRenderer>> | undefined;
  let cancelEncoder: (() => void) | undefined;
  const cleanupStage = () => {
    renderer?.close();
    host.remove();
  };
  const stopEncoder = () => {
    cancelEncoder?.();
  };
  own.addEventListener("abort", stopEncoder, { once: true });
  const warnings: string[] = [];
  try {
    check();
    renderer = await abortable(createMotionRenderer(host, own), own);
    check();
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const ctx = canvas.getContext("2d", {
      willReadFrequently: format === "gif",
    })!;
    let video:
      | {
          add: (t: number, d: number) => Promise<void>;
          finish: () => Promise<Uint8Array>;
        }
      | undefined;
    let gif: ReturnType<(typeof import("gifenc"))["GIFEncoder"]> | undefined,
      gifLib: typeof import("gifenc") | undefined;
    if (format === "mp4" || format === "webm") {
      const m = await abortable(import("mediabunny"), own);
      check();
      const codec = format === "mp4" ? "avc" : "vp9";
      if (
        !(await abortable(
          m.canEncodeVideo(codec, {
            width: plan.width,
            height: plan.height,
            frameRate: plan.fps,
          }),
          own,
        ))
      )
        throw new Error(
          `${format.toUpperCase()}: este navegador no puede codificar ${codec}`,
        );
      check();
      const chunks: { data: Uint8Array<ArrayBuffer>; position: number }[] = [];
      let length = 0;
      const target = new m.StreamTarget(
        new WritableStream({
          write(chunk) {
            check();
            length = Math.max(length, chunk.position + chunk.data.byteLength);
            if (length > MOTION_EXPORT_LIMITS.bytes)
              throw new Error("Motion: salida supera 16 MiB");
            chunks.push({ data: chunk.data.slice(), position: chunk.position });
          },
        }),
        { chunked: false },
      );
      const output = new m.Output({
        target,
        format:
          format === "mp4"
            ? new m.Mp4OutputFormat({ fastStart: false })
            : new m.WebMOutputFormat(),
      });
      const source = new m.CanvasSource(canvas, { codec, bitrate: 2000000 });
      output.addVideoTrack(source, { frameRate: plan.fps });
      cancelEncoder = () => {
        void output.cancel().catch(() => {});
      };
      await abortable(output.start(), own);
      check();
      video = {
        add: (t, d) => source.add(t, d),
        finish: async () => {
          source.close();
          await abortable(output.finalize(), own);
          check();
          const bytes = new Uint8Array(length);
          for (const chunk of chunks) bytes.set(chunk.data, chunk.position);
          return bytes;
        },
      };
    } else if (format === "gif") {
      gifLib = await abortable(import("gifenc"), own);
      check();
      gif = gifLib.GIFEncoder();
      cancelEncoder = () => gif?.reset();
      warnings.push(
        "GIF: cuantización RGB de 256 colores, sin transparencia; fondo blanco. Delays redondeados a centésimas.",
      );
    }
    const native =
        format === "lottie" && nativeLottiePossible({ ...source, motion }),
      lottie = lottieComposition(source, motion);
    let bytes: Uint8Array;
    if (native) {
      bytes = new TextEncoder().encode(
        JSON.stringify(nativeMotionLottie(source, motion)),
      );
      warnings.push(
        "Lottie: formas editables con easing cuadrático exacto, hold y tiempos del timeline.",
      );
      progress(1);
    } else {
      if (format === "lottie") {
        const ids: string[] = [];
        walk([source], (n) => {
          ids.push(n.id);
        });
        warnings.push(
          `Lottie: secuencia rasterizada por contenido/layout/efectos no representables. Pierde editabilidad. Capas: ${ids.join(", ").slice(0, 2000)}`,
        );
      }
      let total = 0;
      for (let i = 0; i < plan.frames; i++) {
        check();
        const timeMs = (i * 1000) / plan.fps,
          endMs = Math.min(motion.durationMs, ((i + 1) * 1000) / plan.fps);
        renderer.render(doc, frameId, timeMs, motion);
        const stage = host.firstElementChild as HTMLElement;
        const rendered = stage.querySelectorAll("[data-jav-id]").length;
        if (rendered > 2000 || rendered * plan.frames > 200000)
          throw new Error(
            "Motion: instancias exceden el presupuesto de capas renderizadas",
          );
        if (i === 0) {
          await abortable(waitForFonts(stage), own);
          check();
          if (!(await abortable(waitForIcons(stage), own)))
            throw new Error("Motion: iconos sin resolver");
        }
        check();
        const shot = await abortable(
          rasterCanvas(stage, {
            width: plan.width,
            height: plan.height,
            pixelRatio: 1,
          }),
          own,
        );
        check();
        ctx.clearRect(0, 0, plan.width, plan.height);
        if (format !== "lottie") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, plan.width, plan.height);
        }
        ctx.drawImage(shot, 0, 0);
        shot.width = shot.height = 0;
        if (video)
          await abortable(
            video.add(timeMs / 1000, (endMs - timeMs) / 1000),
            own,
          );
        if (gif && gifLib) {
          const rgba = ctx.getImageData(0, 0, plan.width, plan.height).data,
            palette = gifLib.quantize(rgba, 256);
          gif.writeFrame(
            gifLib.applyPalette(rgba, palette),
            plan.width,
            plan.height,
            {
              palette,
              delay: (Math.round(endMs / 10) - Math.round(timeMs / 10)) * 10,
              repeat: 0,
            },
          );
          if (gif.bytesView().byteLength > MOTION_EXPORT_LIMITS.bytes)
            throw new Error("Motion: GIF supera 16 MiB");
        }
        if (format === "lottie") {
          const data = canvas.toDataURL("image/png");
          total += data.length + 600;
          if (total > MOTION_EXPORT_LIMITS.bytes)
            throw new Error("Motion: Lottie supera 16 MiB");
          rasterLottieFrame(lottie, data, i, (endMs * plan.fps) / 1000);
        }
        check();
        progress((i + 1) / plan.frames);
        await abortable(
          new Promise<void>((resolve) => setTimeout(resolve, 0)),
          own,
        );
      }
      if (video) bytes = await video.finish();
      else if (gif) {
        gif.finish();
        bytes = gif.bytes();
      } else bytes = new TextEncoder().encode(JSON.stringify(lottie));
    }
    check();
    if (bytes.byteLength > MOTION_EXPORT_LIMITS.bytes)
      throw new Error("Motion: salida supera 16 MiB");
    return {
      data: base64(bytes),
      mimeType: mime[format],
      format,
      ...plan,
      warnings,
    };
  } finally {
    clearTimeout(timer);
    unsubscribe();
    signal.removeEventListener("abort", abort);
    own.removeEventListener("abort", stopEncoder);
    try {
      cancelEncoder?.();
      cleanupStage();
    } finally {
      busy = false;
    }
  }
}
