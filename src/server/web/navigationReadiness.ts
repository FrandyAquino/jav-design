// Datos observados en el mundo aislado. Solo salen medidas y contadores, nunca texto o direcciones de la página.
import type { CaptureReadiness, CaptureReadinessReason } from "../../core/editorProtocol.ts";

export interface ReadinessSample {
  usable: boolean;
  signature: string;
  pending: number;
  failed: number;
}
export const READINESS_SAMPLE = String.raw`/* javReadinessSample */ new Promise(resolve => {
  const deadline = setTimeout(() => { cancelAnimationFrame(frame); resolve(null); }, 750);
  const frame = requestAnimationFrame(() => {
    clearTimeout(deadline);
    const body = document.body, root = document.documentElement;
    const decoded = globalThis.__javReadinessImages ??= new WeakMap();
    let decodeBudget = 24;
    let usable = false, pending = document.fonts?.status === 'loading' ? 1 : 0, failed = 0, shape = 0;
    if (body) {
      const walk = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let i = 0, node; i < 512 && (node = walk.nextNode()); i++) {
        const element = node.nodeType === 1 ? node : node.parentElement;
        if (!element) continue;
        const tag = element.localName;
        if (/^(script|style|noscript|template)$/.test(tag)) continue;
        const text = node.nodeType === 3 && /\S/.test(node.data.slice(0, 512));
        let rect = element.getBoundingClientRect();
        // El padre con display:contents no tiene caja, pero sus glifos sí.
        if (text && !rect.width && getComputedStyle(element).display === 'contents') {
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, Math.min(node.length, 512));
          rect = range.getBoundingClientRect();
        }
        if (!(rect.width > 0 && rect.height > 0 && Number.isFinite(rect.width) && Number.isFinite(rect.height))) continue;
        const css = getComputedStyle(element);
        if (css.visibility !== 'visible' || css.opacity === '0') continue;
        const image = tag === 'img';
        if (image && rect.top < innerHeight && rect.bottom >= 0) {
          if (!element.complete) pending++;
          else if (element.currentSrc) {
            if (!element.naturalWidth) failed++;
            else {
              let entry = decoded.get(element);
              if ((!entry || entry.src !== element.currentSrc) && decodeBudget > 0) {
                decodeBudget--;
                entry = { src: element.currentSrc, state: 0 };
                decoded.set(element, entry);
                const attempt = entry;
                element.decode().then(() => { attempt.state = 1; }, () => { attempt.state = -1; });
              }
              if (!entry || entry.src !== element.currentSrc || entry.state === 0) pending++;
              else if (entry.state < 0) failed++;
            }
          }
        }
        if (text ||
            /^(img|svg|canvas|input|button|video|iframe|select|textarea)$/.test(tag) ||
            css.backgroundImage !== 'none' || css.backgroundColor !== 'rgba(0, 0, 0, 0)') usable = true;
        shape = (Math.imul(shape, 31) + Math.round(rect.width) + Math.round(rect.height) + element.childElementCount) >>> 0;
      }
    }
    resolve({usable, pending, failed, signature: [root?.scrollWidth || 0, root?.scrollHeight || 0, shape].join('-')});
  });
})`;

export function decodeReadinessSample(value: unknown): ReadinessSample | null {
  if (!value || typeof value !== "object") return null;
  const s = value as Partial<ReadinessSample>;
  const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 65535;
  if (typeof s.usable !== "boolean" || typeof s.signature !== "string" || !/^[0-9-]{1,80}$/.test(s.signature) || !count(s.pending) || !count(s.failed)) return null;
  return { usable: s.usable, signature: s.signature, pending: s.pending, failed: s.failed };
}

export function createNavigationReadiness(now = Date.now) {
  let state: CaptureReadiness = { phase: "empty", generation: 0, pending: 0, failed: 0, usable: false };
  let deadline = 0, stableSince = 0, samples = 0, signature = "";
  let committed = false;
  let available = false;
  let resourceDeadline = 0;
  function evaluate() {
    if (!committed || state.phase === "stopped" || state.phase === "failed") return;
    const expired = now() >= deadline;
    const resourcesExpired = state.pending > 0 && now() >= resourceDeadline;
    const stable = samples >= 2 && now() - stableSince >= 300;
    const phase = !state.usable ? (expired ? "empty" : "settling")
      : available ? (state.pending || state.failed ? "partial" : "ready")
      : stable && !state.pending ? (state.failed ? "partial" : "ready")
      : expired || (stable && resourcesExpired) ? "partial" : "settling";
    if (phase === "ready" || phase === "partial") available = true;
    const { reason: _old, ...rest } = state;
    state = { ...rest, phase, ...(phase === "partial" ? { reason: "resources" } : {}) };
  }
  return {
    state: (): CaptureReadiness => ({ ...state }),
    reset() {
      committed = false;
      available = false;
      state = { phase: "empty", generation: state.generation, pending: 0, failed: 0, usable: false };
    },
    begin() {
      committed = false;
      available = false;
      deadline = now() + 15_000;
      signature = "";
      samples = 0;
      state = { phase: "loading", generation: state.generation + 1, pending: 0, failed: 0, usable: false };
      return state.generation;
    },
    commit(generation: number) {
      if (generation !== state.generation || state.phase !== "loading") return;
      committed = true;
      deadline = now() + 3000;
      resourceDeadline = now() + 1500;
      stableSince = now();
      state = { ...state, phase: "settling" };
    },
    sample(generation: number, s: ReadinessSample) {
      if (generation !== state.generation || !committed || state.phase === "failed" || state.phase === "stopped") return;
      if (s.signature !== signature || state.usable !== s.usable) {
        if (state.phase === "ready" || state.phase === "partial" || state.phase === "empty") deadline = now() + 3000;
        signature = s.signature;
        stableSince = now();
        samples = 0;
      }
      if (s.pending && !state.pending) resourceDeadline = now() + 1500;
      samples++;
      state = { ...state, usable: s.usable, pending: s.pending, failed: s.failed };
      evaluate();
    },
    tick() {
      if (state.phase === "loading" && now() >= deadline) state = { ...state, phase: "failed", reason: "timeout" };
      else evaluate();
    },
    stop() {
      if (state.phase === "loading" || state.phase === "settling") state = { ...state, phase: "stopped" };
    },
    fail(generation: number, reason: CaptureReadinessReason, status?: number) {
      if (generation !== state.generation || state.phase === "stopped") return;
      state = { ...state, phase: "failed", usable: false, reason, ...(reason === "http" && status !== undefined ? { status } : {}) };
    },
  };
}
