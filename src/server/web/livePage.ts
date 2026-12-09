// Mediciones del DOM vivo. El mundo aislado conserva las referencias durante la toma y solo devuelve cifras.
import { PAGE_PREPARE, readPageCoverage, readPagePreparation, type PageCoverage, type PagePreparationProgress } from "../../core/web/pageCoverage.ts";
import { MAX_PAGE_PANES, MAX_STICKY_ANCHORS, readPageProjection, type PageProjection } from "../../core/web/snapshot/pageProjection.ts";
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";
import { WEB_LIMITS, WEB_MAX_COORD } from "../../core/web/webTree.ts";
import { CaptureError } from "./captureSource.ts";
import type { CdpParams } from "./cdp.ts";

type Send = (method: string, params: CdpParams, ms?: number) => Promise<CdpParams>;
interface PageMeasurement {
  coverage: PageCoverage;
  viewportScroll: PageProjection["viewportScroll"];
  owner?: Omit<NonNullable<PageProjection["owner"]>, "id">;
  sticky: Omit<PageProjection["sticky"][number], "id">[];
}

export interface LivePageInfo {
  coverage: PageCoverage;
  paneIds: number[];
}

export interface LivePage {
  measure(paneId: number | undefined, prepare: boolean, wait: number, onProgress?: (progress: PagePreparationProgress) => void): Promise<{
    projection?: PageProjection;
    info: LivePageInfo;
    forced: number;
  }>;
  verify(afterSnapshot: boolean): Promise<void>;
  restore(): Promise<void>;
}

const SLOT = "__javLivePage";
const GROUP = "jav-live-page";
const rec = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" ? v as Record<string, unknown> : {};

/**
 * Se ejecuta en el mundo aislado. No devuelve texto, propiedades de formularios, selectores ni URLs. El contador
 * de filas utiliza solo referencias locales y posiciones. Ante reciclaje conservamos la ventana observada.
 */
function beginPage(maxElements: number, maxPanes: number, maxSticky: number, maxHeight: number, maxCoord: number, maxImages: number) {
  const doc = document;
  const route = location.href;
  const root = doc.scrollingElement;
  const html = doc.documentElement;
  const body = doc.body;
  if (!root || !body) return false;
  const state = {
    owner: null as Element | null,
    panes: [] as Element[],
    anchors: [] as Element[],
    shifts: [] as { dx: number; dy: number }[],
    forced: [] as { img: HTMLImageElement; old: string | null; decoded: boolean; failed: boolean }[],
    scroll: null as { el: Element; x: number; y: number; last: number; inline: string | null; applied: string | null; styles: [string, string, string][] } | null,
    progress: { steps: 0, end: 0, extent: 0 },
    interrupted: false,
    active: true,
  };
  const sameDocument = () => state.active && document === doc;
  const current = () => sameDocument() && doc.documentElement === html && doc.body === body && doc.scrollingElement === root && route === location.href;
  const interaction = (event: Event) => { if (event.isTrusted) state.interrupted = true; };
  // focus() y las selecciones del sitio también generan eventos de confianza. La toma no escribe ese estado.
  const events = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
  function* scan() {
    const walkers = [doc.createTreeWalker(doc, NodeFilter.SHOW_ELEMENT)];
    let count = 0;
    while (walkers.length && count < maxElements) {
      const el = walkers[walkers.length - 1]!.nextNode() as Element | null;
      if (!el) { walkers.pop(); continue; }
      count++;
      yield el;
      if (el.shadowRoot) walkers.push(doc.createTreeWalker(el.shadowRoot, NodeFilter.SHOW_ELEMENT));
    }
  }
  const composedParent = (el: Element): Element | null => el.assignedSlot ?? el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
  const within = (el: Element, parent: Element) => {
    for (let e: Element | null = el; e; e = composedParent(e)) if (e === parent) return true;
    return false;
  };
  const vw = root.clientWidth;
  const vh = root.clientHeight;
  const htmlStyle = getComputedStyle(html);
  const bodyStyle = getComputedStyle(body);
  const bodyOverflowPropagates = htmlStyle.overflowX === "visible" && htmlStyle.overflowY === "visible" &&
    bodyStyle.display !== "none" && htmlStyle.contain === "none" && bodyStyle.contain === "none";
  const viewportOverflow = bodyOverflowPropagates ? bodyStyle.overflowY : htmlStyle.overflowY;
  const documentScroll = root.scrollHeight > vh + 2 && !/^(hidden|clip)$/.test(viewportOverflow);
  const overlap = (r: DOMRect) => Math.max(0, Math.min(vw, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(vh, r.bottom) - Math.max(0, r.top));
  const clientBox = (el: Element) => {
    const r = el.getBoundingClientRect();
    const left = r.left + el.clientLeft, top = r.top + el.clientTop;
    return { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
  };
  const paneClips = (el: Element): Set<Element> | null => {
    const clips = new Set<Element>();
    const pane = clientBox(el);
    for (let p: Element | null = el; p && p !== root; p = composedParent(p)) {
      const css = getComputedStyle(p);
      if (p === el && (!/^(auto|scroll|overlay)$/.test(css.overflowY) || css.visibility !== "visible")) return null;
      if ([css.transform, css.translate, css.rotate, css.scale, css.perspective, css.clipPath, css.maskImage].some(value => value !== "none") ||
          css.contentVisibility === "hidden" || css.opacity === "0" || /\b(?:paint|strict|content)\b/.test(css.contain) ||
          css.getPropertyValue("clip") !== "auto" && /^(absolute|fixed)$/.test(css.position)) return null;
      if (p === el || p === body && bodyOverflowPropagates) continue;
      const clipsX = css.overflowX !== "visible", clipsY = css.overflowY !== "visible";
      if (!clipsX && !clipsY) continue;
      // La carcasa puede crecer si encierra el scrollport completo y no tiene otro desbordamiento vertical.
      // Al alargarla no se debe descubrir contenido que la propia carcasa mantiene debajo de su borde.
      if (clipsY && (p.scrollTop !== 0 || p.scrollHeight > p.clientHeight) ||
          [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius]
            .some(radius => radius.split(" ").some(value => parseFloat(value) !== 0)) ||
          (css.overflowX === "clip" || css.overflowY === "clip") && css.overflowClipMargin !== "0px") return null;
      const clip = clientBox(p);
      // clientWidth/Height son enteros CSS. Compáralos con la misma precisión que el snapshot.
      if (clipsX && (pane.left < clip.left - 1 || pane.right > clip.right + 1) ||
          clipsY && (pane.top < clip.top - 1 || pane.bottom > clip.bottom + 1)) return null;
      if (clipsY) clips.add(p);
    }
    const visual = window.visualViewport;
    if (clips.size && visual && (pane.left < visual.offsetLeft - 1 || pane.right > visual.offsetLeft + visual.width + 1 ||
        pane.top < visual.offsetTop - 1 || pane.bottom > visual.offsetTop + visual.height + 1)) return null;
    return clips;
  };
  let unsupportedPane = false;
  let unsupportedMain = false;
  const scrollers: { el: Element; area: number; main: boolean }[] = [];
  // El viewport tiene prioridad. En una carcasa que lo bloquea, body puede ser un panel real.
  for (const el of documentScroll ? [] : scan()) {
    if (el === root || el === html || el === body && bodyOverflowPropagates ||
        el.clientHeight < vh * 0.3 || el.clientWidth < vw * 0.23 || el.scrollHeight <= el.clientHeight + 2) continue;
    const css = getComputedStyle(el);
    if (!/^(auto|scroll|overlay)$/.test(css.overflowY) || css.visibility !== "visible") continue;
    const rect = el.getBoundingClientRect();
    const area = overlap(rect);
    if (area < vw * vh * 0.18) continue;
    const main = el.localName === "main" || el.getAttribute("role") === "main" || !!el.querySelector("main,[role=main]");
    const usable = paneClips(el) !== null;
    if (!usable) {
      if (main || area >= vw * vh * 0.4) unsupportedPane = true;
      if (main) unsupportedMain = true;
    } else scrollers.push({ el, area, main });
  }
  scrollers.sort((a, b) => Number(b.main) - Number(a.main) || b.area - a.area || b.el.scrollHeight - a.el.scrollHeight);
  const scrollElements = new Set(scrollers.map(c => c.el));
  const candidates = scrollers.filter(c => {
    for (let p = composedParent(c.el); p; p = composedParent(p)) if (scrollElements.has(p)) return false;
    return true;
  });
  if (!candidates.length && scrollers.length) candidates.push(scrollers[0]!);
  const first = candidates[0];
  const rivals = first ? candidates.slice(1).filter(c => c.area >= first.area * 0.55) : [];
  const ambiguous = !!first && rivals.length > 0 && (!first.main || rivals.some(c => c.main));
  if (!documentScroll && ambiguous) state.panes = [first!, ...rivals].slice(0, maxPanes).map(c => c.el);
  else if (!documentScroll && first && (first.main || !unsupportedMain && first.area >= vw * vh * 0.45)) state.owner = first.el;
  const extraPanes = !documentScroll && !state.owner && !state.panes.length && first ? [first.el] : [];
  if (extraPanes.length) state.panes = extraPanes;
  if (documentScroll) state.owner = root;

  const restoreScroll = () => {
    const s = state.scroll;
    state.scroll = null;
    if (!s || !sameDocument() || !s.el.isConnected || s.el.ownerDocument !== doc) return;
    const el = s.el as HTMLElement;
    // Si la persona ya colocó el scroll en otra posición, esa posición prevalece.
    if (Math.abs(el.scrollTop - s.last) <= 1 && Math.abs(el.scrollLeft - s.x) <= 1) el.scrollTo({ top: s.y, left: s.x, behavior: "instant" });
    if (el.getAttribute("style") === s.applied) {
      if (s.inline === null) el.removeAttribute("style");
      else el.setAttribute("style", s.inline);
      return;
    }
    for (const [prop, value, priority] of s.styles) {
      if (el.style.getPropertyValue(prop) !== (prop === "scroll-behavior" ? "auto" : "none") || el.style.getPropertyPriority(prop) !== "important") continue;
      if (value) el.style.setProperty(prop, value, priority);
      else el.style.removeProperty(prop);
    }
  };
  const clear = () => {
    for (const event of events) doc.removeEventListener(event, interaction, true);
    if (sameDocument()) {
      restoreScroll();
      for (const item of state.forced) {
        if (!item.img.isConnected || item.img.ownerDocument !== doc || item.img.getAttribute("loading") !== "eager") continue;
        if (item.old === null) item.img.removeAttribute("loading");
        else item.img.setAttribute("loading", item.old);
      }
    }
    state.active = false;
  };
  for (const event of events) doc.addEventListener(event, interaction, true);
  const box = (n: number) => Math.max(0, Math.min(maxCoord, Math.round(n)));
  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  // Un mismo elemento que cambia de posición lógica o de texto mientras pasa la ventana no prueba una fila adicional.
  const rows = (el: Element, samplePositions: boolean) => {
    const declared = el.querySelector("[aria-rowcount],[aria-setsize]") ?? el;
    const expected = Number(declared.getAttribute("aria-rowcount") ?? declared.getAttribute("aria-setsize"));
    const semantic = el.querySelectorAll("[aria-rowindex],[aria-posinset],[role=row],[role=listitem]");
    const signatures = new Map<Element, string>();
    if (samplePositions) {
      const items = semantic.length ? semantic : el.children;
      const origin = el === root ? -window.scrollY : el.getBoundingClientRect().top - el.scrollTop;
      for (let i = 0; i < Math.min(160, items.length); i++) {
        const item = items[i]!;
        if (getComputedStyle(item).position === "sticky") continue;
        const y = Math.round((item.getBoundingClientRect().top - origin) / 8);
        const key = item.getAttribute("aria-rowindex") ?? item.getAttribute("aria-posinset") ?? "";
        signatures.set(item, [y, key, item.firstChild?.nodeValue?.slice(0, 48)].join(":"));
      }
    }
    // Un espaciador sobredimensionado con un puñado de hijos posicionados es habitual en ventanas recicladas.
    let sparse = false;
    if (el.scrollHeight > el.clientHeight * 2) {
      const wrapper = Array.from(el.children).find(child => child.getBoundingClientRect().height > el.clientHeight * 2);
      if (wrapper && wrapper.children.length >= 2 && wrapper.children.length <= 80) {
        const kids = Array.from(wrapper.children);
        const boxes = kids.map(child => child.getBoundingClientRect());
        const span = Math.max(...boxes.map(r => r.bottom)) - Math.min(...boxes.map(r => r.top));
        sparse = span < wrapper.getBoundingClientRect().height * 0.6 &&
          kids.filter(child => ["absolute", "fixed"].includes(getComputedStyle(child).position) || getComputedStyle(child).transform !== "none").length >= kids.length / 2;
      }
    }
    return { virtual: sparse || expected > 0 && expected > semantic.length, signatures };
  };
  const scrollStillOwned = () => {
    const s = state.scroll;
    return !!s && s.el.isConnected && Math.abs(s.el.scrollTop - s.last) <= 1 && Math.abs(s.el.scrollLeft - s.x) <= 1;
  };
  // overflow:clip recorta sin crear un contenedor de scroll. overflow:hidden sí retiene a sus sticky.
  const stickyScrollOwner = (el: Element, cache: Map<Element, Element>) => {
    const path: Element[] = [];
    let result = root;
    for (let p = composedParent(el); p && p !== root; p = composedParent(p)) {
      const cached = cache.get(p);
      if (cached) { result = cached; break; }
      path.push(p);
      if (p === html || p === body && bodyOverflowPropagates) continue;
      if (/^(auto|scroll|overlay|hidden)$/.test(getComputedStyle(p).overflowY)) { result = p; break; }
    }
    for (const ancestor of path) cache.set(ancestor, result);
    return result;
  };
  const stickyShifts = (kept: HTMLElement[]) => {
    const before = kept.map(el => el.getBoundingClientRect().y);
    const saved = kept.map(el => el.getAttribute("style"));
    const deltas = new Map<Element, number>();
    try {
      for (const el of kept) {
        el.style.setProperty("transition", "none", "important");
        // El eje horizontal y el bloque de contención sticky quedan tal como los pintó Chrome.
        el.style.setProperty("top", "auto", "important");
        el.style.setProperty("bottom", "auto", "important");
      }
      kept.forEach((el, i) => deltas.set(el, el.getBoundingClientRect().y - before[i]!));
    } finally {
      kept.forEach((el, i) => {
        const old = saved[i];
        if (old == null) el.removeAttribute("style");
        else el.setAttribute("style", old);
      });
    }
    return kept.map(el => {
      let parent = composedParent(el);
      while (parent && !deltas.has(parent)) parent = composedParent(parent);
      return deltas.get(el)! - (parent ? deltas.get(parent)! : 0);
    });
  };
  let verify = (_afterSnapshot: boolean) => false;
  const measure = async (paneIndex: number, prepare: boolean, waitMs: number, budget: { maxSteps: number; maxMs: number }) => {
    if (!current() || state.interrupted || root.clientWidth !== vw || root.clientHeight !== vh) return null;
    if (paneIndex >= 0) {
      const pane = state.panes[paneIndex];
      if (!pane?.isConnected || pane.scrollHeight <= pane.clientHeight + 2) return null;
      state.owner = pane;
    }
    const owner = state.owner;
    const otherPanes = state.panes.length > 0 && !owner;
    let steps = 0;
    let endEstablished = !prepare || !owner;
    const initialExtent = owner?.scrollHeight ?? vh;
    let grew = false;
    let observedStart = owner?.scrollTop ?? 0;
    let observedEnd = observedStart + (owner?.clientHeight ?? vh);
    let virtual = false;
    const unsupportedScroll = !!owner && (owner.scrollTop < 0 || getComputedStyle(owner).flexDirection === "column-reverse" ||
      owner !== root && paneClips(owner) === null);
    const isFeed = () => !!owner && (owner.matches('[role="feed"],[aria-busy="true"]') || !!owner.querySelector('[role="feed"]'));
    if (owner) {
      const canPrepare = prepare && !unsupportedScroll && observedStart < maxHeight && owner instanceof HTMLElement;
      const before = rows(owner, canPrepare);
      virtual = before.virtual;
      if (canPrepare && !virtual) {
        const prepareDeadline = performance.now() + budget.maxMs;
        const settleMs = 185;
        const styles: [string, string, string][] = ["scroll-behavior", "scroll-snap-type", "overflow-anchor"].map(prop =>
          [prop, owner.style.getPropertyValue(prop), owner.style.getPropertyPriority(prop)]);
        const scroll: NonNullable<typeof state.scroll> = { el: owner, x: owner.scrollLeft, y: owner.scrollTop, last: owner.scrollTop, inline: owner.getAttribute("style"), applied: null, styles };
        state.scroll = scroll;
        let previous = before.signatures;
        let stable = 0;
        let sampleHeight = -1;
        for (const [prop] of styles) owner.style.setProperty(prop, prop === "scroll-behavior" ? "auto" : "none", "important");
        scroll.applied = owner.getAttribute("style");
        scroll.last = owner.scrollTop;
        try {
          let returningToTop = owner.scrollTop > 0;
          let next = Math.max(0, owner.scrollTop - owner.clientHeight);
          while (steps < budget.maxSteps && performance.now() + settleMs <= prepareDeadline && current() && !state.interrupted) {
            if (!scrollStillOwned()) return null;
            owner.scrollTo({ top: next, left: scroll.x, behavior: "instant" });
            scroll.last = owner.scrollTop;
            steps++;
            await sleep(settleMs);
            if (!current() || state.interrupted || !scrollStillOwned()) return null;
            const extent = owner.scrollHeight;
            grew ||= extent > initialExtent + 2;
            const start = owner.scrollTop;
            const end = start + owner.clientHeight;
            if (start <= observedEnd + 1 && end >= observedStart - 1) {
              observedStart = Math.min(observedStart, start);
              observedEnd = Math.max(observedEnd, end);
            }
            const prefix = observedStart <= 1 ? Math.min(maxHeight, observedEnd, extent) : 0;
            state.progress = { steps, end: box(prefix), extent: box(extent) };
            const sample = rows(owner, true);
            virtual = sample.virtual || [...sample.signatures].some(([el, signature]) => {
              const old = previous.get(el);
              // Cambios de contenido con salto de posición: evita tratar un reloj o un anuncio como una fila.
              return old !== undefined && old !== signature && old.split(":", 1)[0] !== signature.split(":", 1)[0] && old.slice(old.indexOf(":")) !== signature.slice(signature.indexOf(":"));
            });
            if (virtual || prefix >= maxHeight && prefix + 2 < extent || doc.getElementsByTagName("*").length >= maxElements) break;
            previous = sample.signatures;
            if (returningToTop && start > 0) {
              next = Math.max(0, start - owner.clientHeight);
              continue;
            }
            returningToTop = false;
            const atEnd = end >= extent - 2;
            stable = atEnd && extent === sampleHeight ? stable + 1 : 0;
            if (stable >= 2) { endEstablished = true; break; }
            sampleHeight = extent;
            next = Math.min(maxHeight - owner.clientHeight, end, Math.max(0, extent - owner.clientHeight));
            if (!atEnd && next <= start) break;
          }
        } finally {
          restoreScroll();
        }
      }
    }
    if (!current() || !state.active || state.interrupted) return null;

    const reasons: string[] = [];
    const prefix = observedStart <= 1 ? Math.min(maxHeight, observedEnd) : 0;
    const bounded = (feed: boolean) => prepare && (feed || grew && !endEstablished);
    const expandedClips = owner && owner !== root ? paneClips(owner) : undefined;
    let geometryIncomplete = unsupportedScroll || expandedClips === null || unsupportedPane && !owner;
    const needsFallback = (bounded: boolean) => virtual || otherPanes || geometryIncomplete || !!owner && bounded && prefix < owner.clientHeight;
    const imageBounded = bounded(isFeed());
    const imageFallback = needsFallback(imageBounded);
    const capacity = owner && owner !== root ? maxHeight - Math.max(0, vh - owner.clientHeight) : maxHeight;
    const visible = owner?.getBoundingClientRect();
    const eligible = (el: Element) => {
      if (!(el instanceof HTMLImageElement) || el.loading !== "lazy" || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (!el.getClientRects().length) return false;
      const inExpandedPane = !!owner && owner !== root && !imageFallback && within(el, owner);
      for (let p = composedParent(el); p && p !== html; p = composedParent(p)) {
        const css = getComputedStyle(p);
        if (css.visibility === "hidden" || css.contentVisibility === "hidden" || css.opacity === "0") return false;
        if (css.overflowY === "visible" && css.overflowX === "visible") continue;
        const clip = p.getBoundingClientRect();
        if (css.overflowX !== "visible" && (r.right <= clip.left || r.left >= clip.right)) return false;
        if (!(p === root || p === body && bodyOverflowPropagates || inExpandedPane && (p === owner || expandedClips?.has(p))) &&
            css.overflowY !== "visible" && (r.bottom <= clip.top || r.top >= clip.bottom)) return false;
      }
      if (imageFallback) return overlap(r) > 0;
      const projected = imageBounded ? Math.min(capacity, prefix) : capacity;
      if (owner && owner !== root && within(el, owner)) return r.bottom >= (visible?.top ?? 0) - owner.scrollTop && r.top < (visible?.top ?? 0) - owner.scrollTop + projected;
      return r.bottom + window.scrollY >= 0 && r.top + window.scrollY < projected;
    };
    let overflowImages = 0;
    for (const el of scan()) {
      if (!(el instanceof HTMLImageElement) || !eligible(el)) continue;
      if (state.forced.length >= maxImages) { overflowImages++; continue; }
      const item = { img: el, old: el.getAttribute("loading"), decoded: false, failed: false };
      state.forced.push(item);
      el.loading = "eager";
      void el.decode().then(() => { item.decoded = true; }, () => { item.failed = true; });
    }
    const deadline = performance.now() + waitMs;
    while (current() && !state.interrupted && performance.now() < deadline && state.forced.some(i => !i.decoded && !i.failed)) await sleep(40);
    if (!current() || state.interrupted || root.clientWidth !== vw || root.clientHeight !== vh || owner && !owner.isConnected) return null;
    if (owner && owner !== root && paneClips(owner) === null) geometryIncomplete = true;

    const feed = isFeed();
    const restrictToPrefix = bounded(feed);
    const fallback = needsFallback(restrictToPrefix);
    const extent = owner?.scrollHeight ?? vh;
    if (otherPanes) reasons.push("panes");
    if (virtual) reasons.push("virtual");
    if (!endEstablished || feed) reasons.push("end");
    if (Math.max(extent, root.scrollHeight) > capacity) reasons.push("limit");
    if (geometryIncomplete) reasons.push("geometry");
    const pendingImages = overflowImages + state.forced.filter(item => !item.decoded && !item.failed).length;
    const missingImages = state.forced.filter(item => item.failed || item.decoded && !item.img.naturalWidth).length;
    if (pendingImages + missingImages > 0) reasons.push("images");
    const kept: HTMLElement[] = [];
    if (owner && !fallback) {
      const cache = new Map<Element, Element>();
      for (const el of scan()) {
        if (!(el instanceof HTMLElement)) continue;
        const css = getComputedStyle(el);
        if (css.position !== "sticky" || css.top === "auto" && css.bottom === "auto" || stickyScrollOwner(el, cache) !== owner) continue;
        if (kept.length === maxSticky) { reasons.push("geometry"); break; }
        kept.push(el);
      }
    }
    const shifts = stickyShifts(kept);
    kept.forEach((el, i) => {
      const dy = shifts[i]!;
      if (Math.abs(dy) >= 0.01) {
        state.anchors.push(el);
        state.shifts.push({ dx: 0, dy });
      }
    });

    const geometry = () => {
      const vv = window.visualViewport;
      const signature: (Element | number | string | null | undefined)[] = [
        window.scrollX, window.scrollY, window.devicePixelRatio, vv?.pageLeft, vv?.pageTop, vv?.width, vv?.height, vv?.scale,
      ];
      const seen = new Set<Element>();
      for (const start of [html, body, owner, ...(otherPanes ? state.panes : []), ...kept]) {
        for (let el = start; el && !seen.has(el); el = composedParent(el)) {
          seen.add(el);
          const r = el.getBoundingClientRect(), css = getComputedStyle(el);
          signature.push(el, composedParent(el), r.x, r.y, r.width, r.height, el.clientWidth, el.clientHeight,
            el.clientLeft, el.clientTop, el.scrollLeft, el.scrollTop, el.scrollWidth, el.scrollHeight, css.overflowX, css.overflowY,
            css.position, css.top, css.bottom, css.transform, css.translate, css.rotate, css.scale, css.perspective,
            css.clipPath, css.maskImage, css.getPropertyValue("clip"), css.display, css.contain, css.contentVisibility, css.opacity,
            css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius, css.overflowClipMargin);
        }
      }
      return signature;
    };
    const measured = geometry();
    verify = afterSnapshot => {
      if (!current() || state.interrupted || owner && !owner.isConnected || kept.some(el => !el.isConnected)) return false;
      const matches = () => {
        const values = geometry();
        return values.length === measured.length && values.every((value, i) => value === measured[i]);
      };
      if (!matches()) return false;
      if (!afterSnapshot || !kept.length) return true;
      // Un sticky puede seguir en el mismo píxel aunque haya cambiado su posición en el flujo.
      const after = stickyShifts(kept);
      return after.every((dy, i) => Math.abs(dy - shifts[i]!) < 0.01) && matches();
    };
    const visual = window.visualViewport;
    const intervalStart = owner && owner !== root ? owner.scrollTop : visual?.pageTop ?? root.scrollTop;
    const intervalHeight = owner && owner !== root ? Math.min(owner.clientHeight, visual?.height ?? vh) : visual?.height ?? vh;
    const start = fallback ? Math.min(box(extent), box(intervalStart)) : 0;
    const limit = restrictToPrefix && !fallback ? Math.min(extent, prefix) : extent;
    // Un recorrido incompleto no invalida el contenido finito que ya está montado.
    const end = fallback ? Math.min(box(extent), box(intervalStart + intervalHeight)) : box(Math.min(limit, capacity));
    const growth = owner && owner !== root && !fallback ? Math.max(0, end - owner.clientHeight) : 0;
    return {
      coverage: { reasons, start, end, extent: box(extent), steps, pendingImages, missingImages,
        panes: otherPanes ? state.panes.map(el => ({ w: box(el.clientWidth), h: box(el.clientHeight), extent: box(el.scrollHeight) })) : [] },
      viewportScroll: { x: window.scrollX, y: window.scrollY },
      owner: owner && owner !== root && !fallback ? {
        scroll: owner.scrollTop, growth,
        scrollRect: { x: owner.scrollLeft, y: owner.scrollTop, w: box(owner.scrollWidth), h: box(owner.scrollHeight) },
      } : undefined,
      extent: box(fallback ? vh : owner === root ? limit : vh + growth),
      sticky: state.shifts,
      forced: state.forced.length,
      fallback,
    };
  };
  Object.defineProperty(globalThis, "__javLivePage", { configurable: true, value: { state, measure, verify: (after: boolean) => verify(after), clear } });
  return true;
}

export function createLivePage(send: Send, cleanup: Send, contextId: number): LivePage {
  const evaluate = (expression: string, options: { awaitPromise?: boolean; returnByValue?: boolean } = {}, cd = send, ms?: number) =>
    cd("Runtime.evaluate", { expression, contextId, silent: true, returnByValue: true, ...options, objectGroup: GROUP }, ms);
  const backendId = async (expression: string): Promise<number> => {
    const obj = await evaluate(expression, { returnByValue: false });
    const objectId = rec(obj.result).objectId;
    if (typeof objectId !== "string") throw new CaptureError("convert");
    const node = rec((await send("DOM.describeNode", { objectId, depth: 0 })).node);
    if (!Number.isSafeInteger(node.backendNodeId) || (node.backendNodeId as number) <= 0) throw new CaptureError("convert");
    return node.backendNodeId as number;
  };
  return {
    async measure(paneId, prepare, wait, onProgress) {
      const ready = await evaluate(`(() => { const __name = (fn) => fn; return (${beginPage.toString()})(${SNAPSHOT_LIMITS.maxElements},${MAX_PAGE_PANES},${MAX_STICKY_ANCHORS},${PAGE_PREPARE.maxHeight},${WEB_MAX_COORD},${WEB_LIMITS.maxImages}); })()`);
      if (rec(ready.result).value !== true) throw new CaptureError("convert");
      const paneCount = rec((await evaluate(`${SLOT}.state.panes.length`)).result).value;
      const candidates = Number.isInteger(paneCount) && Number(paneCount) <= MAX_PAGE_PANES && Number(paneCount) > 0
        ? await Promise.all(Array.from({ length: Number(paneCount) }, (_, i) => backendId(`${SLOT}.state.panes[${i}]`))) : [];
      const pane = paneId === undefined ? -1 : candidates.indexOf(paneId);
      if (paneId !== undefined && pane < 0) throw new CaptureError("canceled");
      const evaluating = evaluate(`${SLOT}.measure(${pane},${prepare},${Math.round(wait)},${JSON.stringify(PAGE_PREPARE)})`, { awaitPromise: true }, send, (prepare ? PAGE_PREPARE.maxMs + 250 : 250) + wait + 2000);
      let ticking = false;
      let last = -1;
      let done = false;
      const timer = prepare && onProgress ? setInterval(() => {
        if (ticking) return;
        ticking = true;
        void evaluate(`${SLOT}.state.progress`).then(sample => {
          const progress = readPagePreparation(rec(sample.result).value);
          if (!done && progress && progress.steps !== last) {
            last = progress.steps;
            onProgress(progress);
          }
        }).catch(() => {}).finally(() => { ticking = false; });
      }, 350) : undefined;
      const out = await evaluating.finally(() => { done = true; clearInterval(timer); });
      const m = rec(rec(out.result).value) as unknown as PageMeasurement & { extent: number; forced: number; fallback: boolean };
      if (rec(out.result).value === null) throw new CaptureError("canceled");
      const coverage = readPageCoverage(m.coverage);
      if (!coverage || !Array.isArray(m.sticky) || m.sticky.length > MAX_STICKY_ANCHORS) throw new CaptureError("convert");
      const sticky = await Promise.all(m.sticky.map(async (delta, i) => ({ ...delta, id: await backendId(`${SLOT}.state.anchors[${i}]`) })));
      const projection = m.fallback ? undefined : readPageProjection({
        extent: m.extent, viewportScroll: m.viewportScroll, sticky,
        ...(m.owner ? { owner: { ...m.owner, id: await backendId(`${SLOT}.state.owner`) } } : {}),
      });
      if (!m.fallback && !projection?.viewportScroll) throw new CaptureError("convert");
      return { projection: projection ?? undefined, info: { coverage, paneIds: coverage.panes.length ? candidates : [] }, forced: m.forced };
    },
    async verify(afterSnapshot) {
      const verified = await evaluate(`${SLOT}.verify(${afterSnapshot})`);
      if (rec(verified.result).value !== true) throw new CaptureError("canceled");
    },
    async restore() {
      await evaluate(`if (globalThis.${SLOT}) { ${SLOT}.clear(); delete globalThis.${SLOT}; }`, {}, cleanup).catch(() => {});
      await cleanup("Runtime.releaseObjectGroup", { objectGroup: GROUP }).catch(() => {});
    },
  };
}
