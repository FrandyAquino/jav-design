// Extracción de la captura en vivo (spec 066 · D2, D7, D9; F2-T4). La llama la sesión del navegador de captura
// (`headedSource.ts`, F2-T7; escritorio en la fase 4) con la pestaña objetivo y su mundo aislado ya preparados:
//
//   Animation.enable + setPlaybackRate 0 (siempre; se restaura en `finally`)
//   → Page.getLayoutMetrics (región visible y `dpr`)
//   → Page.captureScreenshot JPEG de la región visible → `onGhost` (antes que el snapshot: D9, «fantasma»)
//   → [«Página entera»: sondeo ≤ `maxElements` (si no, `pageTooBig`) · `loading="lazy"` → `eager` y espera acotada]
//   → extractV2 (sondeo, snapshot, worker con `crop` en «Lo visible», ayudante) **sin reserva a v1**
//
// En vivo la página es de la persona y la está mirando: aquí nunca se mueve el scroll ni el foco (`scrollTo`,
// `scrollIntoView`, `focus()`, `blur()`); `Emulation.setFocusEmulationEnabled` lo pone la sesión al adjuntar cada
// pestaña (F2-T7), no aquí. Por eso tampoco hay reserva a v1: `extract.ts` llama a `window.scrollTo`. Un motivo de
// reserva de v2 se traduce con `liveErrorOf` a un `CaptureError` de texto fijo y el código va a `log` (nunca texto
// de la página, C2). La única petición nueva que puede provocar esta captura es la de las imágenes diferidas de
// «Página entera» (excepción explícita a C5, acotada a `eagerWaitMs`, con el aviso `lazyForced`).
import { type CaptureRegionKind, LIVE_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";
import type { CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";
import { WEB_MAX_COORD } from "../../core/web/webTree.ts";
import { CaptureError, type LiveCaptureHooks, type LiveCaptureRequest, liveErrorOf } from "./captureSource.ts";
import type { CdpParams, RawCdpClient } from "./cdp.ts";
import type { SnapshotDecoderJob } from "./decoderPool.ts";
import { extractV2, fallbackReasonOf, type V2Output, type V2Stage } from "./extractV2.ts";
import { probeElements, type SnapshotChannel, type SnapshotTarget } from "./snapshot.ts";

/** Tiempo de toda la secuencia de v2 en vivo (sondeo, snapshot, worker, ayudante). */
export const LIVE_V2_BUDGET_MS = 20_000;
/** Tiempo de cada llamada corta de CDP (animaciones, métricas, captura de pantalla). */
export const LIVE_STEP_MS = 3000;

/** Región capturada en px CSS de documento (el `crop` del worker en «Lo visible»). */
export interface LiveRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LiveExtractHooks extends Pick<LiveCaptureHooks, "signal" | "onGhost"> {
  onStep?: LiveCaptureHooks["onStep"];
  /** Solo códigos del catálogo (`V2FallbackReason`, `ghostSkipped`…), nunca texto de la página ni de Chrome. */
  log(code: string): void;
  /** Por defecto `LIVE_V2_BUDGET_MS`. */
  budgetMs?: number;
  /** Por defecto `LIVE_CAPTURE_LIMITS.eagerWaitMs` (solo pruebas lo bajan). */
  eagerWaitMs?: number;
}

export interface LiveExtractOutput {
  v2: V2Output;
  /** Viewport visible en px CSS y relación de píxeles del dispositivo. */
  viewport: { w: number; h: number; dpr: number };
  /** Región visible en px CSS de documento (la del fantasma; en «Lo visible», también la del árbol). */
  region: LiveRegion;
  notes: CaptureWarningCode[];
  ms: Partial<Record<V2Stage | "metrics" | "ghost" | "eager", number>>;
}

function rec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
const finite = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

/**
 * `Page.getLayoutMetrics` → región visible (px CSS de documento) y `dpr`. `cssVisualViewport` da la región; el
 * `visualViewport` antiguo va en píxeles de dispositivo, así que su cociente es el `dpr` (1 si falta o no cuadra).
 * Respuesta inservible → `convert` (no hay nada fiable que recortar).
 */
export function readLayoutMetrics(out: CdpParams): { region: LiveRegion; dpr: number } {
  const css = rec(out.cssVisualViewport);
  const x = finite(css.pageX, -WEB_MAX_COORD, WEB_MAX_COORD);
  const y = finite(css.pageY, -WEB_MAX_COORD, WEB_MAX_COORD);
  const w = finite(css.clientWidth, 1, WEB_MAX_COORD);
  const h = finite(css.clientHeight, 1, WEB_MAX_COORD);
  if (x === null || y === null || w === null || h === null) throw new CaptureError("convert");
  const device = finite(rec(out.visualViewport).clientWidth, 1, WEB_MAX_COORD * 8);
  const ratio = device !== null ? device / w : 1;
  const dpr = ratio >= 0.5 && ratio <= 8 ? Math.round(ratio * 100) / 100 : 1;
  return { region: { x, y, w, h }, dpr };
}

/**
 * Imágenes diferidas de «Página entera» (mundo aislado: comparte el DOM, no las globales de la página). Solo cambia
 * `loading="lazy"` → `"eager"` y espera, como mucho `ms`, a que esas imágenes terminen. Ni scroll ni foco.
 */
export function eagerLiveExpression(ms: number): string {
  const wait = Math.max(0, Math.min(LIVE_CAPTURE_LIMITS.eagerWaitMs, Math.round(ms)));
  return `(function () {
  var list = document.querySelectorAll("img"), forced = [];
  for (var i = 0; i < list.length; i++) { var img = list[i]; if (img.loading === "lazy") { img.loading = "eager"; forced.push(img); } }
  if (forced.length === 0) return 0;
  var t0 = Date.now();
  return new Promise(function (done) {
    (function tick() {
      var all = true;
      for (var k = 0; k < forced.length; k++) if (!forced[k].complete) { all = false; break; }
      if (all || Date.now() - t0 >= ${wait}) done(forced.length); else setTimeout(tick, 50);
    })();
  });
})()`;
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Secuencia de la captura en vivo (orden fijo, ver cabecera). `job` es el hilo del decodificador ya arrancado por
 * quien llama (`null` → `convert`). Errores: `CaptureError` con su código; la cancelación (`hooks.signal`) y el canal
 * roto se propagan tal cual para que la sesión los traduzca (`canceled`, `closedDuring`).
 */
export async function captureLive(
  client: RawCdpClient,
  target: SnapshotTarget,
  job: SnapshotDecoderJob | null,
  req: LiveCaptureRequest,
  hooks: LiveExtractHooks,
): Promise<LiveExtractOutput> {
  const { signal } = hooks;
  const region: CaptureRegionKind = req.region;
  const sid = target.sessionId;
  const ms: LiveExtractOutput["ms"] = {};
  const notes: CaptureWarningCode[] = [];

  /** Toda espera compite con la cancelación; las cortas, también con su propio reloj. */
  const guard = <T>(p: Promise<T>): Promise<T> => {
    if (signal.aborted) {
      p.catch(() => {});
      return Promise.reject(signal.reason ?? new CaptureError("canceled"));
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason ?? new CaptureError("canceled"));
      signal.addEventListener("abort", onAbort, { once: true });
      p.then(
        (v) => {
          signal.removeEventListener("abort", onAbort);
          resolve(v);
        },
        (e: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      );
    });
  };
  const within = <T>(p: Promise<T>, limitMs: number, onTimeout: () => Error): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const t = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(onTimeout()), Math.max(0, limitMs));
    });
    t.catch(() => {});
    p.catch(() => {});
    return guard(Promise.race([p, t])).finally(() => clearTimeout(timer));
  };
  const send = (method: string, params: CdpParams, limitMs = LIVE_STEP_MS) => within(client.send(method, params, sid), limitMs, () => new CaptureError("convert"));
  const timed = async <T>(stage: keyof LiveExtractOutput["ms"], run: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    try {
      return await run();
    } finally {
      ms[stage] = Math.round((performance.now() - t0) * 10) / 10;
    }
  };

  let frozen = false;
  try {
    // Animaciones congeladas siempre (también en «Lo visible»): la captura y el snapshot ven el mismo fotograma.
    await send("Animation.enable", {});
    // Antes de enviarlo: si la respuesta no llega a tiempo, el `finally` lo restaura igualmente.
    frozen = true;
    await send("Animation.setPlaybackRate", { playbackRate: 0 });

    const { region: visible, dpr } = await timed("metrics", async () => readLayoutMetrics(await send("Page.getLayoutMetrics", {})));

    // Fantasma (D9): la región visible tal cual se ve, sin `captureBeyondViewport` (no relayout ni scroll).
    await timed("ghost", async () => {
      const scale = Math.min(1, LIVE_CAPTURE_LIMITS.ghostMaxPx / Math.max(visible.w, visible.h));
      let shot: CdpParams;
      try {
        shot = await send("Page.captureScreenshot", {
          format: "jpeg",
          quality: LIVE_CAPTURE_LIMITS.ghostQuality,
          clip: { x: visible.x, y: visible.y, width: visible.w, height: visible.h, scale },
        });
      } catch (e) {
        if (signal.aborted || client.closed()) throw e;
        // Sin fantasma la captura sigue: solo es la vista previa.
        hooks.log("ghostFailed");
        return;
      }
      const data = shot.data;
      if (typeof data !== "string" || data.length === 0 || data.length > LIVE_CAPTURE_LIMITS.ghostChars || !B64.test(data)) {
        hooks.log("ghostSkipped");
        return;
      }
      const jpeg = new Uint8Array(Buffer.from(data, "base64"));
      hooks.onGhost({ jpeg, w: Math.max(1, Math.round(visible.w * scale)), h: Math.max(1, Math.round(visible.h * scale)), cssW: visible.w, cssH: visible.h });
    });

    const channel: SnapshotChannel = {
      send: (method, params, sessionId) => within(client.send(method, params, sessionId), LIVE_STEP_MS, () => new CaptureError("convert")),
      sendRaw: (method, params, sessionId) => guard(client.sendRaw(method, params, sessionId)),
    };

    if (region === "page") {
      // Antes de forzar nada: una página enorme no se captura entera (y no se le piden imágenes).
      try {
        await probeElements(channel, target, SNAPSHOT_LIMITS.maxElements);
      } catch (e) {
        throw translate(e, region, hooks.log);
      }
      await timed("eager", async () => {
        const waitMs = Math.max(0, Math.min(LIVE_CAPTURE_LIMITS.eagerWaitMs, hooks.eagerWaitMs ?? LIVE_CAPTURE_LIMITS.eagerWaitMs));
        let forced: unknown;
        try {
          const out = await within(
            client.send("Runtime.evaluate", { expression: eagerLiveExpression(waitMs), contextId: target.contextId, returnByValue: true, awaitPromise: true, silent: true }, sid),
            waitMs + 250,
            () => new EagerTimeout(),
          );
          forced = out.exceptionDetails ? 0 : rec(out.result).value;
        } catch (e) {
          if (!(e instanceof EagerTimeout)) {
            if (signal.aborted || client.closed()) throw e;
            hooks.log("eagerFailed");
            return;
          }
          // Se cortó la espera: las imágenes que no llegaron quedan como estén (`lazy` en el árbol).
          notes.push("lazyForced");
          return;
        }
        if (typeof forced === "number" && forced > 0) notes.push("lazyForced");
      });
    }

    hooks.onStep?.("snapshot");
    let v2: V2Output;
    try {
      v2 = await extractV2({
        client,
        target,
        job,
        selector: null,
        viewport: { w: visible.w, h: visible.h },
        ...(region === "viewport" ? { crop: visible } : {}),
        // Fase 4 · «Elemento» (F4-T4): la raíz es el elemento elegido, sin selector.
        ...(region === "element" && req.backendNodeId !== undefined ? { rootBackendId: req.backendNodeId } : {}),
        // Sin `preferV1Above` y sin reserva: en vivo siempre v2.
        budgetMs: hooks.budgetMs ?? LIVE_V2_BUDGET_MS,
        guard,
        ms,
      });
    } catch (e) {
      throw translate(e, region, hooks.log);
    }
    return { v2, viewport: { w: visible.w, h: visible.h, dpr }, region: visible, notes, ms };
  } finally {
    if (frozen && !client.closed()) {
      // Pase lo que pase (también con el snapshot fallido o cancelado), la página vuelve a moverse.
      await client.send("Animation.setPlaybackRate", { playbackRate: 1 }, sid).catch(() => {});
    }
    if (!client.closed()) await client.send("Animation.disable", {}, sid).catch(() => {});
  }
}

class EagerTimeout extends Error {
  constructor() {
    super("espera de imágenes diferidas agotada");
    this.name = "EagerTimeout";
  }
}

/** Motivo de reserva → `CaptureError` (código a `log`); lo demás (cancelación, canal roto) se propaga tal cual. */
function translate(e: unknown, region: CaptureRegionKind, log: (code: string) => void): unknown {
  const reason = fallbackReasonOf(e);
  if (reason === null) return e;
  log(`v2:${reason}`);
  return new CaptureError(liveErrorOf(reason, region));
}
