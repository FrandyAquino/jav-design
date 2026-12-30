import type { Page } from "./harness.ts";

interface Bucket {
  frame: number;
  world: number;
  revision: number;
  caller: string;
  reads: number;
  repeated: number;
  changedOver1px: number;
}

// Se serializa en la página aislada. Sin imports en el cuerpo ni ids, textos o pilas completas en el informe.
// Solo cuenta coincidencias observadas. CSSOM, animaciones y scroll antes del evento pueden cambiar el layout.
export function installGeometryProbe() {
  const original = Element.prototype.getBoundingClientRect;
  const previous = new WeakMap<Element, { group: string; first: DOMRect; rect: DOMRect }>();
  const worlds = new WeakMap<Element, number>();
  const buckets = new Map<string, Bucket>();
  const barriers = { mutation: 0, scroll: 0, fonts: 0, resize: 0, load: 0 };
  let frame = 0, revision = 0, worldCount = 0, reads = 0, attributed = 0, repeated = 0;
  let timestamp: CSSNumberish | null = null;
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  const observer = new MutationObserver(() => { barriers.mutation++; revision++; });
  observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  window.addEventListener("scroll", () => { barriers.scroll++; revision++; }, options);
  window.addEventListener("resize", () => { barriers.resize++; revision++; }, options);
  window.addEventListener("load", () => { barriers.load++; revision++; }, options);
  for (const type of ["loading", "loadingdone", "loadingerror"]) {
    document.fonts.addEventListener(type, () => { barriers.fonts++; revision++; }, options);
  }
  Element.prototype.getBoundingClientRect = function () {
    // El callback del observador llega después de la tarea. Detectar también escrituras síncronas.
    if (observer.takeRecords().length) { barriers.mutation++; revision++; }
    const now = document.timeline.currentTime;
    if (now === null || now !== timestamp) { timestamp = now; frame++; }
    const root = this.closest("[data-jav-world]");
    if (root && !worlds.has(root)) worlds.set(root, ++worldCount);
    const world = root ? worlds.get(root)! : 0;
    const rect = original.call(this);
    const stack = new Error().stack?.split("\n").slice(2, 4) ?? [];
    const sites = stack.map(line => line.match(/\/((?:src\/editor|features|lib|services|app|ui|state|assets)\/[\w./-]+\.[cm]?[jt]sx?)(?:\?[^)]*?)?:(\d+:\d+)\)?$/));
    const caller = sites[0] ? sites.filter(Boolean).map(m => m![1] + ":" + m![2]).join(" ← ") : "sin atribuir";
    reads++;
    if (sites[0]) attributed++;
    const group = frame + "/" + world + "/" + revision;
    const key = group + "/" + caller;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { frame, world, revision, caller, reads: 0, repeated: 0, changedOver1px: 0 };
      buckets.set(key, bucket);
    }
    bucket.reads++;
    const prior = previous.get(this);
    if (prior?.group === group) {
      const delta = Math.max(Math.abs(prior.rect.left - rect.left), Math.abs(prior.rect.top - rect.top),
        Math.abs(prior.rect.right - rect.right), Math.abs(prior.rect.bottom - rect.bottom));
      if (delta === 0) { bucket.repeated++; repeated++; }
      const first = prior.first;
      if (Math.max(Math.abs(first.left - rect.left), Math.abs(first.top - rect.top),
        Math.abs(first.right - rect.right), Math.abs(first.bottom - rect.bottom)) > 1) bucket.changedOver1px++;
    }
    previous.set(this, { group, first: prior?.group === group ? prior.first : rect, rect });
    return rect;
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
    observer.disconnect();
    controller.abort();
    return { reads, attributed, repeated, barriers, buckets: [...buckets.values()] };
  };
}

/** Corrida exclusiva de atribución. Capturar pilas cambia los tiempos y la cadencia de los gestos. */
export async function measureGeometry(page: Pick<Page, "evaluate">, act: () => Promise<unknown>) {
  await page.evaluate(`void (window.__stopGeometry = (${installGeometryProbe})())`);
  let result: ReturnType<ReturnType<typeof installGeometryProbe>>;
  try {
    await act();
  } finally {
    result = await page.evaluate("(() => { const stop = window.__stopGeometry; delete window.__stopGeometry; return stop() })()");
  }
  if (!result.reads) throw new Error("No se observaron lecturas de geometría");
  const coverage = result.attributed / result.reads;
  if (coverage < .9) throw new Error(`Atribución de geometría insuficiente (${result.attributed}/${result.reads}, mínimo 90 %)`);
  return { ...result, coverage };
}
