// Estado de la pestaña de Chrome con ventana. Solo la pestaña activa sondea el DOM.
import type { CdpParams, RawCdpClient } from "./cdp.ts";
import { createNavigationReadiness, decodeReadinessSample, READINESS_SAMPLE } from "./navigationReadiness.ts";

const record = (v: unknown): CdpParams => v && typeof v === "object" ? v as CdpParams : {};
const http = (url: unknown) => typeof url === "string" && /^https?:\/\//i.test(url);

export function trackHeadedNavigation(client: RawCdpClient, sid: string, initialUrl: string, changed: () => void, invalidate: () => void) {
  const model = createNavigationReadiness();
  let active = false, disposed = false, sampling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = "", documentRequest = "", documentLoader = "", context = 0;
  const pending = new Set<string>();
  let failures = 0;
  let waitingForCommit = false;
  let revision = 0;
  const send = (method: string, params: CdpParams = {}) => client.send(method, params, sid);
  const listen = (method: string, fn: (p: CdpParams) => void) => client.on(method, (p, session) => { if (!disposed && session === sid) fn(p); });
  const begin = () => {
    context = 0;
    pending.clear();
    failures = 0;
    documentRequest = "";
    documentLoader = "";
    waitingForCommit = true;
    revision = model.begin();
    invalidate();
    changed();
    schedule();
  };
  const commit = () => {
    if (!waitingForCommit) begin();
    waitingForCommit = false;
    model.commit(revision);
    changed();
    schedule();
  };
  function schedule() {
    clearTimeout(timer);
    if (disposed || !active) return;
    const phase = model.state().phase;
    if (!revision || phase === "failed" || phase === "stopped") return;
    timer = setTimeout(poll, phase === "ready" || phase === "partial" || phase === "empty" ? 1000 : 100);
    timer.unref?.();
  }
  async function sample(gen: number) {
    const current = () => !disposed && active && gen === revision;
    let id = context;
    if (!id) {
      const tree = await send("Page.getFrameTree");
      const main = record(record(tree.frameTree).frame);
      if (!current() || typeof main.id !== "string") return;
      frame = main.id;
      const world = await send("Page.createIsolatedWorld", { frameId: frame, worldName: "jav-readiness", grantUniveralAccess: false });
      if (!current() || typeof world.executionContextId !== "number") return;
      context = id = world.executionContextId;
    }
    const response = await send("Runtime.evaluate", { expression: READINESS_SAMPLE, contextId: id, silent: true, awaitPromise: true, returnByValue: true, timeout: 1000 });
    const result = decodeReadinessSample(record(response.result).value);
    if (!current() || !result || response.exceptionDetails) return false;
    model.sample(gen, { ...result, pending: Math.max(result.pending, pending.size), failed: Math.max(result.failed, failures) });
    return result.usable;
  }
  function poll() {
    if (disposed || !active) return;
    const previous = model.state().phase;
    model.tick();
    if (previous === "loading" && model.state().reason === "timeout") void send("Page.stopLoading").catch(() => {});
    changed();
    const phase = model.state().phase;
    if (!sampling && !waitingForCommit && phase !== "failed" && phase !== "stopped") {
      const gen = revision;
      sampling = true;
      void sample(gen).catch(() => { if (revision === gen) context = 0; }).finally(() => { sampling = false; if (!disposed) changed(); });
    }
    schedule();
  }
  // Una pestaña ya abierta puede adjuntarse después del commit principal.
  if (http(initialUrl)) { revision = model.begin(); model.commit(revision); }
  const offs = [
    listen("Page.frameStartedNavigating", p => {
      if (p.frameId === frame && !(waitingForCommit && documentLoader && documentLoader === p.loaderId)) begin();
    }),
    listen("Network.requestWillBeSent", p => {
      if (p.type !== "Document" || p.frameId !== frame) {
        if (typeof p.requestId === "string" && pending.size < 2048 && ["Stylesheet", "Font", "Image", "Script"].includes(String(p.type))) pending.add(p.requestId);
        return;
      }
      if (!waitingForCommit || (documentRequest && documentRequest !== p.requestId)) begin();
      documentRequest = String(p.requestId);
      documentLoader = String(p.loaderId);
    }),
    listen("Network.responseReceived", p => {
      const status = record(p.response).status;
      if (typeof p.requestId === "string" && typeof status === "number" && status >= 400 && pending.delete(p.requestId)) failures = Math.min(65535, failures + 1);
      if (documentRequest && p.requestId === documentRequest && typeof status === "number" && status >= 400 && status <= 599) {
        model.fail(revision, "http", status); changed();
      }
    }),
    listen("Network.loadingFinished", p => { if (typeof p.requestId === "string") pending.delete(p.requestId); }),
    listen("Network.loadingFailed", p => {
      if (typeof p.requestId === "string" && pending.delete(p.requestId) && !p.canceled) failures = Math.min(65535, failures + 1);
      if (!documentRequest || p.requestId !== documentRequest || p.canceled === true) return;
      const error = String(p.errorText);
      model.fail(revision, /CERT_|SSL_|TLS_/.test(error) ? "tls" : /NAME_NOT_RESOLVED|INTERNET_DISCONNECTED/.test(error) ? "offline" : "network");
      changed();
    }),
    listen("Page.frameNavigated", p => {
      const main = record(p.frame);
      if (main.parentId || typeof main.id !== "string") return;
      frame = main.id;
      if (model.state().phase === "failed" && waitingForCommit && (!documentLoader || main.loaderId === documentLoader || main.unreachableUrl)) return;
      commit();
    }),
    listen("Page.navigatedWithinDocument", p => { if (p.frameId === frame) { begin(); commit(); } }),
  ];
  void send("Page.enable").then(() => send("Page.getFrameTree")).then(tree => {
    const main = record(record(tree.frameTree).frame);
    if (!disposed && !frame && typeof main.id === "string") frame = main.id;
  }).catch(() => {});
  return {
    state: () => model.state(),
    async currentSample() {
      const ok = await sample(revision);
      changed();
      return ok;
    },
    setActive(value: boolean) { if (active !== value) { active = value; schedule(); } },
    dispose() { disposed = true; clearTimeout(timer); for (const off of offs) off(); },
  };
}
