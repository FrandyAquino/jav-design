// Llamadas CDP del extractor v2 (spec 066 · D2, D5, D6, C4, C5). Sin lógica de conversión: sondea, pide el snapshot
// por el transporte crudo (los bytes van al worker sin `JSON.parse` aquí), lleva un selector a `backendNodeId` y
// ejecuta el ayudante del mundo aislado con **una** `Runtime.callFunctionOn`. Todo fallo esperado sale como
// `SnapshotCaptureError` con un motivo del catálogo `V2FallbackReason` (el importador cae a v1); un canal roto
// (`CdpClosedError`, p. ej. un mensaje de más del tope de la sesión) y los errores del importador se propagan tal
// cual: no son reserva, matan la sesión como en 025.
//
// Verificado con Chrome 158 (headless, pipe, perfil temporal, `Page.setDocumentContent`, sin red; 2026-12-03):
// - `DOMSnapshot.captureSnapshot` responde sin `DOMSnapshot.enable`.
// - `DOM.resolveNode({ backendNodeId, executionContextId })` funciona sin `DOM.enable` y devuelve el nodo en el
//   mundo aislado (una global de la página no se ve desde la función a la que se pasa).
// - `DOM.describeNode({ objectId })` funciona sin `DOM.enable` y da el mismo `backendNodeId` que el snapshot.
import { SNAPSHOT_CAPTURE_PARAMS, SNAPSHOT_LIMITS, type SnapshotHelperPlan } from "../../core/web/snapshot/snapshotTypes.ts";
import type { V2FallbackReason } from "./captureSource.ts";
import { CdpClosedError, CdpError, type CdpParams, type RawCdpClient } from "./cdp.ts";
import { countExpression, helperDeclaration, selectorDeclaration, snapshotHelperOptions, TOP_LAYER_SCAN, topLayerDeclaration } from "./snapshotHelper.ts";

/** Lo que estas llamadas necesitan del cliente (el importador puede pasar uno envuelto con su reloj). */
export interface SnapshotChannel {
  send(method: string, params?: CdpParams, sessionId?: string): Promise<CdpParams>;
  sendRaw(method: string, params?: CdpParams, sessionId?: string): Promise<Uint8Array>;
  /**
   * Como `send`, pero fuera del presupuesto de v2 (solo con el aborto del importador): para cortar el ayudante
   * cuando ese presupuesto ya se agotó. Sin él, `send`.
   */
  sendCleanup?(method: string, params?: CdpParams, sessionId?: string): Promise<CdpParams>;
}

/** Pestaña y mundo aislado donde se trabaja. */
export interface SnapshotTarget {
  sessionId: string;
  /** `executionContextId` de `Page.createIsolatedWorld`. */
  contextId: number;
}

/** Fallo de v2 con reserva a v1 (D5). `message` es texto fijo, nunca de la página. */
export class SnapshotCaptureError extends Error {
  readonly reason: V2FallbackReason;
  constructor(reason: V2FallbackReason, message: string) {
    super(message);
    this.name = "SnapshotCaptureError";
    this.reason = reason;
  }
}

/** Grupo de objetos remotos del ayudante: se libera entero al terminar, pase lo que pase. */
export const HELPER_OBJECT_GROUP = "jav-snapshot";
/** Tiempo del sondeo dentro de la página (`Runtime.evaluate · timeout`). */
export const PROBE_TIMEOUT_MS = 1000;
/**
 * Tiempo del ayudante (`Runtime.callFunctionOn` no tiene `timeout`): el reloj es nuestro y, al pasarse, se corta la
 * ejecución en la pestaña (`interruptHelper`). El mismo que `IMPORTER_LIMITS.extractMs` de v1.
 */
export const HELPER_TIMEOUT_MS = 5000;
/** Espera de cada paso de `interruptHelper` (como mucho dos: corte y, si hace falta, evaluación vacía). */
export const INTERRUPT_STEP_MS = 400;

const wait = (ms: number) => new Promise<false>((r) => setTimeout(() => r(false), ms).unref?.());

/**
 * Corta el ayudante abandonado en la pestaña. `Runtime.terminateExecution` termina el script en curso «o el
 * siguiente» y responde cuando la terminación se consume: si el ayudante ya había terminado (carrera con el reloj),
 * la terminación quedaría pendiente para la próxima evaluación, que sería el extractor v1 de la reserva. Para que
 * no sea así, si no responde enseguida se consume con una evaluación vacía en el mundo aislado. Acotado y sin fallar.
 */
export async function interruptHelper(ch: SnapshotChannel, target: SnapshotTarget): Promise<void> {
  const send = (ch.sendCleanup ?? ch.send).bind(ch);
  const stop = send("Runtime.terminateExecution", {}, target.sessionId).then(
    () => true,
    () => true,
  );
  if (await Promise.race([stop, wait(INTERRUPT_STEP_MS)])) return;
  send("Runtime.evaluate", { expression: "0", contextId: target.contextId, returnByValue: true, silent: true }, target.sessionId).catch(() => {});
  await Promise.race([stop, wait(INTERRUPT_STEP_MS)]);
}

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const isBackendId = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 0x7fffffff;

/** Un `CdpError` es reserva (`cdpError`); lo demás (canal cerrado, reloj del importador…) se propaga. */
function cdpFailure(e: unknown, what: string): never {
  if (e instanceof CdpError) throw new SnapshotCaptureError("cdpError", `${what}: error de CDP`);
  throw e;
}

/** Sube el tope de mensaje de la sesión del snapshot a `SNAPSHOT_LIMITS.maxBytes` (D6). El resto, sin cambios. */
export function prepareSnapshotSession(client: Pick<RawCdpClient, "setSessionMaxMessage">, sessionId: string): void {
  client.setSessionMaxMessage(sessionId, SNAPSHOT_LIMITS.maxBytes);
}

/** Resultado del sondeo (`snapshotHelper.ts · countElements`). */
export interface ProbeCount {
  /** Elementos del documento (≤ `maxElements`): lo que pesa el snapshot. */
  elements: number;
  /** Elementos que recorrería v1 (desde `<body>`, sin `script`/`style`/… ni el interior de las hojas). */
  comparable: number;
}

/**
 * Sondeo (D2.1): cuenta los elementos en el mundo aislado. Más de `maxElements` en total → `tooManyElements` (no se
 * pide el snapshot). Devuelve las dos cuentas (≤ `maxElements`; `comparable` acotado a `elements`).
 */
export async function probeElements(ch: SnapshotChannel, target: SnapshotTarget, maxElements: number = SNAPSHOT_LIMITS.maxElements): Promise<ProbeCount> {
  let out: CdpParams;
  try {
    out = await ch.send(
      "Runtime.evaluate",
      { expression: countExpression(maxElements), contextId: target.contextId, returnByValue: true, awaitPromise: false, timeout: PROBE_TIMEOUT_MS, silent: true },
      target.sessionId,
    );
  } catch (e) {
    cdpFailure(e, "sondeo");
  }
  // Una excepción del sondeo (o su tiempo agotado) no deja saber el tamaño: se usa la reserva.
  if (out.exceptionDetails) throw new SnapshotCaptureError("cdpError", "sondeo: la evaluación falló");
  const v = rec(out.result).value;
  const isCount = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  if (!Array.isArray(v) || v.length !== 2 || !isCount(v[0]) || !isCount(v[1])) throw new SnapshotCaptureError("contract", "sondeo: respuesta inesperada");
  const [n, m] = v;
  if (n > maxElements) throw new SnapshotCaptureError("tooManyElements", "la página tiene demasiados elementos para v2");
  return { elements: n, comparable: Math.min(m, n) };
}

/**
 * `DOMSnapshot.captureSnapshot` con `SNAPSHOT_CAPTURE_PARAMS` tal cual (D2.2), por `sendRaw`: bytes UTF-8 del
 * `result`, sin parsear (dato hostil, para el worker). Más de `maxBytes` → `tooBig` (el canal ya corta antes con
 * su tope de sesión, que es fatal; esto cubre el camino normal de `rawFallback`).
 */
export async function captureSnapshotBytes(ch: SnapshotChannel, sessionId: string, maxBytes: number = SNAPSHOT_LIMITS.maxBytes): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await ch.sendRaw("DOMSnapshot.captureSnapshot", SNAPSHOT_CAPTURE_PARAMS, sessionId);
  } catch (e) {
    cdpFailure(e, "captureSnapshot");
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 2) throw new SnapshotCaptureError("contract", "captureSnapshot: respuesta vacía");
  if (bytes.byteLength > maxBytes) throw new SnapshotCaptureError("tooBig", "captureSnapshot: respuesta demasiado grande");
  return bytes;
}

/**
 * Selector → `backendNodeId` (raíz de la importación en el snapshot). Busca en el mundo aislado (el selector va
 * como argumento, nunca dentro del código) y pide el id con `DOM.describeNode({ objectId })`. Cualquier fallo
 * (selector inválido, sin coincidencia, error de CDP) → `selectorMap`: el importador ya comprobó el selector con
 * el sondeo de v1, así que esto solo pasa si la página cambió entre medias.
 */
export async function selectorBackendNodeId(ch: SnapshotChannel, target: SnapshotTarget, selector: string): Promise<number> {
  try {
    const found = await ch.send(
      "Runtime.callFunctionOn",
      {
        functionDeclaration: selectorDeclaration(),
        executionContextId: target.contextId,
        arguments: [{ value: selector }],
        returnByValue: false,
        awaitPromise: false,
        silent: true,
        objectGroup: HELPER_OBJECT_GROUP,
      },
      target.sessionId,
    );
    const result = rec(found.result);
    if (found.exceptionDetails || result.subtype !== "node" || typeof result.objectId !== "string") throw new SnapshotCaptureError("selectorMap", "el selector no tiene nodo");
    const described = await ch.send("DOM.describeNode", { objectId: result.objectId }, target.sessionId);
    const id = rec(described.node).backendNodeId;
    if (!isBackendId(id)) throw new SnapshotCaptureError("selectorMap", "el nodo del selector no tiene id");
    return id;
  } catch (e) {
    if (e instanceof CdpError) throw new SnapshotCaptureError("selectorMap", "el selector no se pudo resolver");
    throw e;
  } finally {
    // También libera la excepción que la página pudiera haber dejado retenida en el grupo.
    await ch.send("Runtime.releaseObjectGroup", { objectGroup: HELPER_OBJECT_GROUP }, target.sessionId).catch(() => {});
  }
}

export interface SnapshotHelperResult {
  /** JSON del ayudante (dato hostil, ≤ `SNAPSHOT_LIMITS.maxHelperChars`). */
  json: string;
  /** Objetivos que llegaron al ayudante como nodo. */
  resolved: number;
  /** Objetivos que `DOM.resolveNode` no encontró (la página los quitó tras el snapshot): van como hueco. */
  unresolved: number;
}

/** Objetivos del plan del worker (derivado de dato hostil): enteros positivos, sin repetir y con sus topes. */
export function sanitizePlan(plan: SnapshotHelperPlan): { svg: number[]; topLayer: number[]; select: number[] } {
  const clean = (list: unknown, max: number): number[] => {
    if (!Array.isArray(list)) return [];
    const seen = new Set<number>();
    for (const v of list) {
      if (seen.size >= max) break;
      if (isBackendId(v)) seen.add(v);
    }
    return [...seen];
  };
  return {
    svg: clean(plan.svg, SNAPSHOT_LIMITS.maxSvgTargets),
    topLayer: clean(plan.topLayer, SNAPSHOT_LIMITS.maxTopLayerTargets),
    select: clean(plan.select, SNAPSHOT_LIMITS.maxSelectTargets),
  };
}

/**
 * Capa superior real (`snapshotHelper.ts · findTopLayer`): **una** `Runtime.callFunctionOn` que devuelve un array por
 * referencia, `Runtime.getProperties` sobre él y `DOM.describeNode` por elemento (≤ `maxTopLayerTargets`) para su
 * `backendNodeId`, como `selectorBackendNodeId`. Los objetos quedan en `HELPER_OBJECT_GROUP` (los libera quien llama)
 * y se reutilizan como argumentos del ayudante, sin `DOM.resolveNode`.
 * - `null` si no se pudo saber (error de CDP, excepción, respuesta inesperada): el ayudante usa entonces los
 *   objetivos del plan y el decodificador su heurística (no es reserva).
 * - Un elemento sin id válido se omite (los demás siguen).
 * - El reloj, el canal roto y el aborto se propagan: los trata `runSnapshotHelper`.
 */
async function discoverTopLayer(ch: SnapshotChannel, target: SnapshotTarget, deadline: Promise<never>): Promise<{ ids: number[]; objectIds: string[] } | null> {
  const race = <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => {});
    return Promise.race([p, deadline]);
  };
  let found: CdpParams;
  try {
    found = await race(
      ch.send(
        "Runtime.callFunctionOn",
        {
          functionDeclaration: topLayerDeclaration(),
          executionContextId: target.contextId,
          arguments: [{ value: SNAPSHOT_LIMITS.maxTopLayerTargets }, { value: TOP_LAYER_SCAN }],
          returnByValue: false,
          awaitPromise: false,
          silent: true,
          objectGroup: HELPER_OBJECT_GROUP,
        },
        target.sessionId,
      ),
    );
  } catch (e) {
    if (e instanceof CdpError) return null;
    throw e;
  }
  const arr = rec(found.result);
  if (found.exceptionDetails || arr.subtype !== "array" || typeof arr.objectId !== "string") return null;
  let props: CdpParams;
  try {
    props = await race(ch.send("Runtime.getProperties", { objectId: arr.objectId, ownProperties: true }, target.sessionId));
  } catch (e) {
    if (e instanceof CdpError) return null;
    throw e;
  }
  if (!Array.isArray(props.result)) return null;
  const objectIds: string[] = [];
  for (const d of props.result.slice(0, 64)) {
    const name = rec(d).name;
    const value = rec(rec(d).value);
    if (typeof name !== "string" || !/^\d{1,2}$/.test(name) || Number(name) >= SNAPSHOT_LIMITS.maxTopLayerTargets) continue;
    if (value.subtype === "node" && typeof value.objectId === "string" && value.objectId && objectIds.length < SNAPSHOT_LIMITS.maxTopLayerTargets) objectIds.push(value.objectId);
  }
  const ids: number[] = [];
  const objs: string[] = [];
  const described = await race(
    Promise.all(
      objectIds.map((objectId) =>
        ch.send("DOM.describeNode", { objectId }, target.sessionId).then(
          (r) => rec(r.node).backendNodeId,
          (e: unknown) => {
            if (e instanceof CdpError) return null;
            throw e;
          },
        ),
      ),
    ),
  );
  described.forEach((id, k) => {
    if (isBackendId(id) && !ids.includes(id)) {
      ids.push(id);
      objs.push(objectIds[k]!);
    }
  });
  return { ids, objectIds: objs };
}

/**
 * Ayudante (D2.3): primero la capa superior real (`discoverTopLayer`), después `DOM.resolveNode` por objetivo SVG en el
 * mundo aislado y **una** `Runtime.callFunctionOn` del ayudante con todos ellos como argumentos. Se llama siempre
 * (aunque el plan venga vacío) porque también lee los `@font-face`.
 * - Con la capa superior enumerada, sus elementos son los objetivos `top` (y `topKnown` en la salida); si no se pudo
 *   saber, los del plan, como antes.
 * - Un objetivo que ya no existe (`DOM.resolveNode` con error) va como hueco: el ayudante lo cuenta en `missing` y
 *   el decodificador no recibe su entrada (no es reserva: el resto de la captura sigue siendo válido).
 * - Error de CDP en la llamada → `cdpError`; excepción del ayudante o respuesta que no es cadena → `contract`;
 *   más de `maxHelperChars` → `tooBig`.
 * - Más de `timeoutMs` sin respuesta (las llamadas y las resoluciones `DOM.resolveNode` comparten el reloj; si vence
 *   durante la resolución, la llamada final ya no se envía) → `cdpError`. Si una llamada se abandona
 *   (su reloj, el presupuesto de v2 o el aborto del importador), se corta en la pestaña con `interruptHelper` para que
 *   la reserva v1, que va después en la misma pestaña, no quede en cola detrás de un ayudante colgado.
 * - El grupo de objetos se libera siempre.
 */
export async function runSnapshotHelper(ch: SnapshotChannel, target: SnapshotTarget, plan: SnapshotHelperPlan, timeoutMs: number = HELPER_TIMEOUT_MS, selectedRoot?: number): Promise<SnapshotHelperResult> {
  const clean = sanitizePlan(plan);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const timeout = () => new SnapshotCaptureError("cdpError", "ayudante: tiempo agotado");
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(timeout());
    }, Math.max(0, timeoutMs));
  });
  deadline.catch(() => {});
  // Cualquier abandono que no sea una respuesta de CDP deja una llamada en vuelo: se corta en la pestaña.
  const abandon = async (e: unknown): Promise<never> => {
    if (!(e instanceof CdpError) && !(e instanceof CdpClosedError)) await interruptHelper(ch, target);
    cdpFailure(e, "ayudante");
  };
  try {
    let top: { ids: number[]; objectIds: (string | null)[] } | null;
    try {
      top = await discoverTopLayer(ch, target, deadline);
    } catch (e) {
      return await abandon(e);
    }
    const topKnown = top !== null;
    // La resolución comparte el reloj del ayudante: una pestaña lenta no lo alarga.
    const resolveAll = (list: readonly number[]) =>
      Promise.all(
        list.map((backendNodeId) =>
          ch
            .send("DOM.resolveNode", { backendNodeId, executionContextId: target.contextId, objectGroup: HELPER_OBJECT_GROUP }, target.sessionId)
            .then((r) => {
              const objectId = rec(r.object).objectId;
              return typeof objectId === "string" && objectId ? objectId : null;
            })
            .catch((e: unknown) => {
              if (e instanceof CdpError) return null;
              throw e;
            }),
        ),
      );
    const resolve = (list: readonly number[]) => {
      if (list.length === 0) return Promise.resolve([] as (string | null)[]);
      const p = resolveAll(list);
      p.catch(() => {});
      return Promise.race([p, deadline]);
    };
    let svgObjects: (string | null)[];
    let selectObjects: (string | null)[];
    try {
      svgObjects = await resolve(clean.svg);
      if (!top) top = { ids: clean.topLayer, objectIds: await resolve(clean.topLayer) };
      // Desplegables (C2): por identidad; uno que ya no existe va como hueco y el decodificador lo enmascara.
      selectObjects = await resolve(clean.select);
      // El reloj pudo vencer justo cuando llegaba la última resolución: la llamada final ya no sale.
      if (expired) throw timeout();
    } catch (e) {
      // Aquí no corre JavaScript en la pestaña (solo `DOM.resolveNode`): no hay nada que cortar.
      return cdpFailure(e, "ayudante");
    }
    const objects = [...svgObjects, ...top.objectIds, ...selectObjects];
    const ids = [...clean.svg, ...top.ids, ...clean.select];
    const resolved = objects.filter((o) => o !== null).length;
    let out: CdpParams;
    try {
      const call = ch.send(
        "Runtime.callFunctionOn",
        {
          functionDeclaration: helperDeclaration(),
          executionContextId: target.contextId,
          arguments: [{ value: { ...snapshotHelperOptions({ svg: clean.svg, topLayer: top.ids, select: clean.select }, topKnown), selectedRoot } }, ...objects.map((objectId) => (objectId ? { objectId } : { value: null }))],
          returnByValue: true,
          awaitPromise: false,
          silent: true,
        },
        target.sessionId,
      );
      // La respuesta tardía de una llamada abandonada se descarta.
      call.catch(() => {});
      out = await Promise.race([call, deadline]);
    } catch (e) {
      return await abandon(e);
    }
    if (out.exceptionDetails) throw new SnapshotCaptureError("contract", "ayudante: excepción");
    const json = rec(out.result).value;
    if (typeof json !== "string") throw new SnapshotCaptureError("contract", "ayudante: respuesta inesperada");
    if (json.length > SNAPSHOT_LIMITS.maxHelperChars) throw new SnapshotCaptureError("tooBig", "ayudante: respuesta demasiado grande");
    return { json, resolved, unresolved: ids.length - resolved };
  } finally {
    clearTimeout(timer);
    // La búsqueda de la capa superior siempre deja objetos en el grupo (al menos el array).
    await ch.send("Runtime.releaseObjectGroup", { objectGroup: HELPER_OBJECT_GROUP }, target.sessionId).catch(() => {});
  }
}
