import { rotatedAabb } from "../../core/model/transform.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { pageRoots } from "./doc.ts";
/**
 * Contrato entre el culling del lienzo y quien necesita el DOM real de capas que pueden estar desmontadas
 * (Sprint 7 · requisito 8): capturas, exportaciones y medidas puntuales piden `materialize(…)`, esperan a que el
 * Canvas lo confirme y lo sueltan al terminar (también si fallan). Sin React ni DOM del lienzo: un almacén mínimo
 * que el Canvas lee con `useSyncExternalStore`.
 */

/** Rectángulo en unidades del mundo (px de canvas, sin zoom). */
export interface WorldBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Qué hay que montar: ids de nodos (se monta su raíz), regiones del mundo o la página entera. */
export interface MountRequest {
  full: boolean;
  ids: ReadonlySet<string>;
  regions: readonly WorldBox[];
  /** Hay una captura o una medida en curso (`materialize`), no solo una reserva visual. */
  capturing: boolean;
  /** Versión de la petición: el Canvas la confirma con `reportMounted` cuando ya está en el DOM. */
  version: number;
}

export type MaterializeTarget = { full: true } | { ids: readonly string[] } | { region: WorldBox };

const active = new Map<number, MaterializeTarget>();
const captures = new Set<number>();
const listeners = new Set<() => void>();
let seq = 0;
let version = 0;
let committed = 0;
let attached = 0;
let snapshot: MountRequest = { full: false, ids: new Set(), regions: [], capturing: false, version: 0 };
const waiters: { version: number; resolve: () => void }[] = [];

function rebuild() {
  const ids = new Set<string>();
  const regions: WorldBox[] = [];
  let full = false;
  for (const t of active.values()) {
    if ("full" in t) full = true;
    else if ("ids" in t) for (const id of t.ids) ids.add(id);
    else regions.push(t.region);
  }
  version++;
  snapshot = { full, ids, regions, capturing: captures.size > 0, version };
  for (const l of listeners) l();
}

export const subscribeMount = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const mountRequest = (): MountRequest => snapshot;

/** Reserva visual continua. Sustituye los destinos en una publicación, sin soltar los comunes.
 * No confirma que exista DOM. Las capturas siguen esperando a materialize y reportMounted. */
export function retainCanvasIds() {
  const token = ++seq;
  let previous = new Set<string>();
  return (ids: readonly string[]) => {
    const next = new Set(ids);
    if (previous.size === next.size && ids.every(id => previous.has(id))) return;
    previous = next;
    if (next.size) active.set(token, { ids: [...next] });
    else active.delete(token);
    rebuild();
  };
}

/** El Canvas avisa de que pintó con la petición `v` (en un layout effect, ya en el DOM). */
export function reportMounted(v: number) {
  committed = Math.max(committed, v);
  for (let i = waiters.length - 1; i >= 0; i--) {
    if (waiters[i]!.version <= committed) waiters.splice(i, 1)[0]!.resolve();
  }
}

/** El Canvas se registra al montarse; sin Canvas (o sin culling) materializar no tiene que esperar a nadie. */
export function attachCanvas(): () => void {
  attached++;
  return () => {
    attached--;
    if (attached === 0) for (const w of waiters.splice(0)) w.resolve();
  };
}

/**
 * Monta lo pedido y resuelve cuando el Canvas confirma que ya está en el DOM (en su layout effect: leer geometría
 * fuerza el layout; fuentes e iconos los espera quien captura). Devuelve la función que lo suelta;
 * llamarla dos veces no hace nada. Siempre en un `try/finally`.
 */
export async function materialize(target: MaterializeTarget, signal?: AbortSignal): Promise<() => void> {
  signal?.throwIfAborted();
  const token = ++seq;
  active.set(token, target);
  captures.add(token);
  rebuild();
  const wanted = version;
  const release = () => {
    signal?.removeEventListener("abort", release);
    captures.delete(token);
    if (active.delete(token)) rebuild();
  };
  signal?.addEventListener("abort", release, { once: true });
  try {
    if (attached > 0 && committed < wanted) {
      await new Promise<void>((resolve, reject) => {
        const waiter = { version: wanted, resolve: () => { clearTimeout(timer); resolve(); } };
        const timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error("El lienzo no pudo preparar todas las capas a tiempo. Vuelve a intentarlo."));
        }, 10_000);
        waiters.push(waiter);
      });
    }
  } catch (err) {
    release();
    throw err;
  }
  signal?.throwIfAborted();
  return release;
}

/** Ejecuta `fn` con lo pedido montado y lo suelta después, también si `fn` falla. */
export async function withMaterialized<T>(target: MaterializeTarget, fn: () => Promise<T> | T, signal?: AbortSignal): Promise<T> {
  const release = await materialize(target, signal);
  try {
    return await fn();
  } finally {
    release();
  }
}

/** Interruptor independiente para comparar la vista lejana sin desactivar el culling de raíces. */
export function overviewEnabled(): boolean {
  try { return globalThis.localStorage?.getItem("jav.overviewDetail") !== "off"; }
  catch { return true; }
}

/** Interruptor de depuración y de comparación: `localStorage["jav.virtualize"] = "off"` desactiva el culling. */
export function virtualizationEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem("jav.virtualize") !== "off";
  } catch {
    return true;
  }
}

/**
 * Cajas de layout medidas de raíces sin caja exacta en el modelo (hug, auto layout, texto, grupos, instancias), las
 * que el culling puede desmontar (plan de rendimiento 2026-11-28 · fase 2). Las publica el Canvas tras decidir;
 * cada una va atada al objeto nodo que se midió: si el nodo cambió, no hay caja y quien pregunta mide el DOM
 * (con `materialize`) o prescinde de ella. Es la caja del elemento raíz, la que daría `getBoundingClientRect`.
 */
let measured: ReadonlyMap<string, { node: object; box: WorldBox }> = new Map();

export function publishMeasuredBoxes(boxes: ReadonlyMap<string, { node: object; box: WorldBox }>) {
  measured = boxes;
}

/** Caja medida y vigente de una raíz de la página activa, o `null` si no se conoce para ese mismo nodo. */
export function measuredRootBox(node: { id: string }): WorldBox | null {
  const entry = measured.get(node.id);
  return entry && entry.node === node ? { ...entry.box } : null;
}

/** Caja visual de cada raíz visible de la página: la medida o, sin ella, la que dicen sus propiedades. */
export function rootBoxes(doc: JavDocument, pageId: string): Map<string, WorldBox> {
  return new Map(pageRoots(doc, pageId).filter((n) => n.visible !== false).map((n) => {
    // La medida del lienzo ya es la caja visual, con el giro.
    const measured = measuredRootBox(n);
    if (measured) return [n.id, measured];
    const box = { x: n.x ?? 0, y: n.y ?? 0, w: typeof n.width === "number" ? n.width : 400, h: typeof n.height === "number" ? n.height : 400 };
    if (!n.rotation) return [n.id, box];
    // Girada ocupa otra caja, con el mismo centro.
    const { w, h } = rotatedAabb(box.w, box.h, n.rotation);
    return [n.id, { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }];
  }));
}
