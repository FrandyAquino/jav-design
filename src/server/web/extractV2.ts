// Secuencia del extractor v2 dentro del importador por URL (spec 066 · D2, D4, D5, D6; F1-T9). La llama
// `importer.ts` en el paso `extract`, con la página ya cargada, asentada y congelada (`frozen`), en la misma pestaña
// y el mismo mundo aislado que usaría v1:
//
//   sondeo (≤ 50 000 elementos) → [selector → backendNodeId] → sendRaw(captureSnapshot) → worker.plan
//   → DOM.resolveNode × objetivos + 1 callFunctionOn (ayudante) → worker.tree → parseWebTree (comprobación)
//
// Todo fallo esperado sale como `SnapshotCaptureError`/`DecoderError` con un motivo del catálogo `V2FallbackReason`
// (`fallbackReasonOf`): el importador cae a v1 en la misma pestaña. El canal roto (`CdpClosedError`), la cancelación
// (`signal.reason` del pool) y los errores del importador (reloj de 45 s, aborto) se propagan tal cual: no son reserva.
// Nada de lo que pasa por aquí (snapshot, ayudante, árbol) se escribe en disco ni en el registro (C2).
import type { PageProjection } from "../../core/web/snapshot/pageProjection.ts";
import { snapshotTreeChars } from "../../core/web/snapshot/snapshotTypes.ts";
import { parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, type WebTree, WebTreeError } from "../../core/web/webTree.ts";
import type { V2FallbackReason } from "./captureSource.ts";
import type { CdpParams, RawCdpClient } from "./cdp.ts";
import { DecoderError, type SnapshotDecoderJob } from "./decoderPool.ts";
import {
  captureSnapshotBytes,
  prepareSnapshotSession,
  probeElements,
  runSnapshotHelper,
  selectorBackendNodeId,
  SnapshotCaptureError,
  type SnapshotChannel,
  type SnapshotTarget,
} from "./snapshot.ts";

/**
 * Elementos **comparables** del sondeo (los que recorrería v1: desde `<body>`, sin `script`/`style`/… ni el
 * interior de SVG, imágenes y campos; `countElements`) por encima de los cuales `auto` usa v1 sin pedir el snapshot
 * (`preferV1`, F1-T10). La cuenta total (con `head` y lo de dentro de los SVG) solo decide `tooManyElements`.
 *
 * `DOMSnapshot.captureSnapshot` no se puede acotar a una región ni a una altura: Chrome calcula y serializa los 55
 * estilos y los rectángulos de **todos** los elementos (≈ 13 µs por elemento, 10,6 MB con 20 000) y el hilo los
 * decodifica (≈ 3 µs por elemento), mientras v1 deja de recorrer a los `WEB_LIMITS.maxVisited` (6000) elementos y
 * v2 tampoco compone más que esos. Medido en local (Chrome 158, Apple M5, `bench/web-capture.ts --fixture tabla`,
 * p50 de 10 corridas, con el hilo ya calentado): 6024 elementos → total v2 +6,9 % sobre v1; 8024 → +10,8 %;
 * 10 024 → +18 %; 20 024 → +22 %. El criterio de la fase 1 es total v2 ≤ v1 + 10 %, así que el corte se pone en
 * los mismos 6000 de `maxVisited` (con margen frente al ruido de ±5 % entre corridas). `v2` forzado (bancos) no lo
 * aplica. Si cambia el coste del snapshot, se vuelve a medir con el banco antes de mover esta cifra.
 */
export const V2_AUTO_MAX_ELEMENTS = WEB_LIMITS.maxVisited;

/**
 * Árboles validados con `WEB_LIMITS_LANE` (F3-T6). Solo los marca este servidor (`markLaneTree`) justo después de
 * `parseWebTree` con los topes del carril: `webCommit` solo abre la página nueva «Captura · {host}» cuando el árbol
 * salió de aquí **y** se cortó por nodos (`webTreeCutByNodes`). Un árbol cortado con los topes de siempre nunca la abre.
 */
const LANE_TREES = new WeakSet<WebTree>();
export function markLaneTree(tree: WebTree): WebTree {
  LANE_TREES.add(tree);
  return tree;
}
export function isLaneTree(tree: unknown): boolean {
  return typeof tree === "object" && tree !== null && LANE_TREES.has(tree as WebTree);
}

/** Etapas medidas de v2 (ms, reloj monotónico). Solo números: van a los informes de `bench`/`check`. */
export type V2Stage = "probe" | "selector" | "snapshot" | "plan" | "helper" | "tree" | "parse";

export interface V2Input {
  client: RawCdpClient;
  target: SnapshotTarget;
  /** Hilo del decodificador ya arrancado en `launch`; `null` si no se pudo arrancar (→ `workerUnavailable`). */
  job: SnapshotDecoderJob | null;
  /** Selector ya comprobado por el sondeo de v1 (`probeExpression`); `null` = página entera. */
  selector: string | null;
  viewport: { w: number; h: number };
  /**
   * Región en px CSS de documento (captura en vivo «Lo visible», F2-T4): el worker compone solo lo que cae dentro,
   * relativo a su esquina. Sin ella, la página entera como en la fase 1.
   */
  crop?: { x: number; y: number; w: number; h: number; layoutX?: number; layoutY?: number };
  /** Proyección de página en vivo, exclusiva del editor. */
  pageProjection?: PageProjection;
  /**
   * Píxeles físicos por px CSS de la geometría del snapshot (captura en vivo: `Page.getLayoutMetrics`). Sin él, 1:
   * el importador lanza Chrome sin escala de dispositivo y la emulación de móvil no la cambia.
   */
  deviceScale?: number;
  /**
   * `backendNodeId` ya conocido de la raíz (fase 4, «Elegir elemento»): sustituye a `selector` sin resolverlo. Entero
   * positivo; lo fija quien llama, nunca la página.
   */
  rootBackendId?: number;
  /**
   * Con un número, más elementos comparables en el sondeo → `preferV1` sin pedir el snapshot (el importador pasa
   * `V2_AUTO_MAX_ELEMENTS` en `auto`). Sin él (modo `v2`), solo el tope de seguridad `SNAPSHOT_LIMITS.maxElements`.
   */
  preferV1Above?: number;
  /**
   * Carril de importación (spec 066 · D7, F3-T6): el worker decodifica con `WEB_LIMITS_LANE` (hasta 10 000 nodos,
   * 30 000 elementos recorridos), su salida admite 16 MiB y `parseWebTree` valida con los mismos topes. Solo lo pide
   * el llamador (`importer.ts` con `lane`); no cambia `preferV1Above` ni ningún otro tope.
   */
  lane?: boolean;
  /** Tiempo máximo de toda la secuencia; al pasarse, `cdpError` (Chrome no respondió a tiempo) y reserva. */
  budgetMs: number;
  /** Carrera con el aborto del importador (cancelación, reloj de 45 s, Chrome caído). */
  guard: <T>(p: Promise<T>) => Promise<T>;
  /** Se rellena por etapas según avanza (también si falla a mitad). */
  ms: Partial<Record<V2Stage, number>>;
}

export interface V2Output {
  /** JSON del `WebTree v2` (≤ 4 MB; ≤ 16 MB con `lane`) que ya pasó `parseWebTree`. */
  json: string;
  /** El mismo árbol ya validado por `parseWebTree` (el importador lo reutiliza: una sola validación por importación). */
  tree: WebTree;
  /**
   * `images` y `faces` del mismo JSON, tal cual salieron del decodificador (dato hostil: el importador solo empareja
   * índices con lo que cargó y valida cada regla). Salen del único `JSON.parse` del árbol: el importador no lo repite.
   */
  extras: { images: unknown; faces: unknown };
  /** Elementos que contó el sondeo (todo el documento). */
  elements: number;
  /** Elementos comparables con v1 que contó el sondeo (los del corte `preferV1`). */
  comparable: number;
  /** Bytes de la respuesta de `captureSnapshot`. */
  snapshotBytes: number;
}

/** Motivo de reserva de un error de v2, o `null` si el error no es reserva (se propaga). */
export function fallbackReasonOf(e: unknown): V2FallbackReason | null {
  if (e instanceof SnapshotCaptureError) return e.reason;
  if (e instanceof DecoderError) return e.reason;
  return null;
}

/** Tiempo agotado de la secuencia: Chrome (o el ayudante) no respondió dentro de su presupuesto. */
const budgetExceeded = () => new SnapshotCaptureError("cdpError", "v2: tiempo agotado");

export async function extractV2(input: V2Input): Promise<V2Output> {
  const { client, target, job, guard, ms } = input;
  const lane = input.lane === true;
  if (!job) throw new DecoderError("workerUnavailable");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(budgetExceeded()), Math.max(0, input.budgetMs));
  });
  deadline.catch(() => {});
  /** Toda espera de v2 compite con el aborto del importador y con el presupuesto de la secuencia. */
  const within = <T>(p: Promise<T>): Promise<T> => guard(Promise.race([p, deadline]));
  /** Al salir (éxito o fallo), toda petición cruda aún en vuelo queda abandonada: su respuesta tardía se descarta. */
  const abandon = new AbortController();
  const channel: SnapshotChannel = {
    send: (method: string, params?: CdpParams, sessionId?: string) => within(client.send(method, params, sessionId)),
    // Cortar el ayudante cuando el presupuesto ya se agotó: solo compite con el aborto del importador.
    sendCleanup: (method: string, params?: CdpParams, sessionId?: string) => guard(client.send(method, params, sessionId)),
    sendRaw: (method: string, params?: CdpParams, sessionId?: string) => within(client.sendRaw(method, params, sessionId, { signal: abandon.signal })),
  };
  const timed = async <T>(stage: V2Stage, run: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    try {
      return await run();
    } finally {
      ms[stage] = Math.round((performance.now() - t0) * 10) / 10;
    }
  };

  try {
    const { elements, comparable } = await timed("probe", () => probeElements(channel, target));
    // El corte se compara con lo que recorrería v1 (`maxVisited`), no con `head`/`script`/el interior de un SVG.
    if (input.preferV1Above !== undefined && comparable > input.preferV1Above) {
      throw new SnapshotCaptureError("preferV1", "v2: página grande, v1 es más rápido");
    }
    const selectorBackendId =
      input.rootBackendId !== undefined
        ? input.rootBackendId
        : input.selector
          ? await timed("selector", () => selectorBackendNodeId(channel, target, input.selector!))
          : undefined;

    // D6: solo la petición del snapshot usa 32 MB. El tope de la sesión vuelve a 16 MB en el `finally` pase lo
    // que pase (también con `cdpError`/`contract`/`tooBig`), así que la reserva v1 nunca hereda el tope alto. Si se
    // agota el tiempo con la petición en vuelo, esa petición conserva su propio tope de 32 MB (lo fija `cdp.ts` al
    // enviarla) y queda abandonada: la respuesta tardía no mata el canal y se descarta sin copiarla.
    prepareSnapshotSession(client, target.sessionId);
    const bytes = await timed("snapshot", () => captureSnapshotBytes(channel, target.sessionId));
    client.setSessionMaxMessage(target.sessionId, null);
    const snapshotBytes = bytes.byteLength;

    // Los bytes se transfieren al hilo: a partir de aquí `bytes` queda desprendido y nadie lo vuelve a leer.
    const plan = await timed("plan", () =>
      within(
        job.plan(bytes, {
          viewport: input.viewport,
          maxPageHeight: WEB_LIMITS.maxPageHeight,
          ...(selectorBackendId !== undefined ? { selectorBackendId } : {}),
          ...(input.crop ? { crop: input.crop } : {}),
          ...(input.pageProjection ? { pageProjection: input.pageProjection } : {}),
          ...(input.deviceScale !== undefined && input.deviceScale !== 1 ? { deviceScale: input.deviceScale } : {}),
          ...(lane ? { lane: true as const } : {}),
        }),
      ),
    );
    const helper = await timed("helper", () => runSnapshotHelper(channel, target, plan, undefined, selectorBackendId));
    const json = await timed("tree", () => within(job.tree(helper.json)));

    // El árbol sale de código nuestro, pero derivado de dato hostil: si no pasa el validador que usará `webRpc`,
    // aquí todavía hay reserva; allí ya no. El resultado viaja en `tree` y el importador no lo vuelve a validar.
    // Un solo `JSON.parse` del árbol (≤ 4 MB; 16 MB con el carril) en el hilo principal: de él salen el árbol validado
    // y los `extras`. Con el carril, `parseWebTree` usa `WEB_LIMITS_LANE` (y deja dicho si cortó por nodos).
    const { tree, extras } = await timed("parse", async () => {
      if (json.length > snapshotTreeChars(lane)) throw new SnapshotCaptureError("tooBig", "v2: árbol demasiado grande");
      let data: unknown;
      try {
        data = JSON.parse(json);
      } catch {
        throw new SnapshotCaptureError("treeInvalid", "v2: el árbol no es JSON");
      }
      try {
        const parsed = parseWebTree(data, lane ? { limits: WEB_LIMITS_LANE } : {});
        if (parsed.v !== 2) throw new SnapshotCaptureError("treeInvalid", "v2: versión inesperada");
        if (lane) markLaneTree(parsed);
        const top = data as Record<string, unknown>;
        return { tree: parsed, extras: { images: Object.hasOwn(top, "images") ? top.images : undefined, faces: Object.hasOwn(top, "faces") ? top.faces : undefined } };
      } catch (e) {
        if (e instanceof WebTreeError) throw new SnapshotCaptureError("treeInvalid", "v2: el árbol no es válido");
        throw e;
      }
    });
    return { json, tree, extras, elements, comparable, snapshotBytes };
  } finally {
    clearTimeout(timer);
    abandon.abort(new SnapshotCaptureError("cdpError", "v2: petición abandonada"));
    if (!client.closed()) client.setSessionMaxMessage(target.sessionId, null);
    // Éxito o fallo: el hilo muere ya (con éxito, `tree` ya lo terminó; esto es idempotente).
    await job.close().catch(() => {});
  }
}
