import { PluginError, PLUGIN_LIMITS } from "../../core/plugins/plugin.ts";
import { createCdp, isDirectIframeTarget, type CdpClient, type CdpParams } from "../web/cdp.ts";
import { findChrome, launchChrome, type ChromeProcess } from "../web/chrome.ts";
const record = (v: unknown): CdpParams => v && typeof v === "object" && !Array.isArray(v) ? v as CdpParams : {};
const frameId = (tree: CdpParams) => String(record(record(tree.frameTree).frame).id ?? "");
const attr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
export interface PluginRuntime { run(source: string, input: unknown, signal: AbortSignal): Promise<unknown>; dispose(): Promise<void> }

/** No plugin code is evaluated in Node; each run owns a disposable, opaque browser context. */
export function createPluginRuntime(options: { chromePath?: string; tmpRoot?: string } = {}): PluginRuntime {
  let active: (() => Promise<void>) | undefined;
  return {
    async dispose() { await active?.(); },
    async run(source, input, signal) {
      if (active) throw new PluginError("Ya hay un plugin ejecutándose.");
      signal.throwIfAborted();
      const inputJson = JSON.stringify(input);
      if (Buffer.byteLength(source) > PLUGIN_LIMITS.source || Buffer.byteLength(inputJson) > PLUGIN_LIMITS.data) throw new PluginError("El plugin o documento supera el límite de tamaño.");
      let launching: Promise<ChromeProcess> | undefined, chrome: ChromeProcess | undefined, cdp: CdpClient | undefined;
      let closing: Promise<void> | undefined, timer: ReturnType<typeof setTimeout>;
      let rejectStopped!: (error: Error) => void;
      const interrupted = new Promise<never>((_, reject) => { rejectStopped = reject; });
      void interrupted.catch(() => {});
      const stop = () => {
        if (closing) return closing;
        rejectStopped(new PluginError("Plugin cancelado o tiempo de ejecución agotado."));
        clearTimeout(timer); signal.removeEventListener("abort", abort); cdp?.close();
        closing = (async () => {
          try { await (chrome ?? await launching?.catch(() => undefined))?.kill(); }
          finally { if (active === stop) active = undefined; }
        })();
        return closing;
      };
      const abort = () => { void stop().catch(() => {}); };
      active = stop; signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(abort, PLUGIN_LIMITS.launchMs);
      try {
        return await Promise.race([interrupted, (async () => {
          const chromePath = options.chromePath ?? findChrome(process.env, process.platform);
          if (!chromePath) throw new PluginError("Instala Google Chrome para ejecutar plugins.");
          launching = launchChrome({ chromePath, size: { width: 100, height: 100 }, tmpRoot: options.tmpRoot });
          chrome = await launching;
          if (closing) throw new PluginError("Plugin cancelado.");
          cdp = createCdp(chrome.input, chrome.output, { maxMessage: 4 * PLUGIN_LIMITS.data, onFatal: abort });
          const client = cdp;
          void chrome.exited.then(abort);
          const context = await client.send("Target.createBrowserContext", { disposeOnDetach: true });
          await client.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: context.browserContextId });
          const target = await client.send("Target.createTarget", { url: "about:blank", browserContextId: context.browserContextId });
          const attached = await client.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
          const send = (method: string, params: CdpParams = {}) => client.send(method, params, String(attached.sessionId));
          client.on("Fetch.requestPaused", (p, session) => { void client.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, session).catch(abort); });
          await send("Page.enable");
          // Commit a local document before attaching an opaque iframe: Chromium can crash on the initial about:blank SiteInstance.
          await send("Page.navigate", { url: "data:text/html,%3C!doctype%20html%3E%3Ctitle%3EJav%20isolated%20runtime%3C/title%3E" });
          await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
          const childHtml = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; connect-src \'none\'; frame-src \'none\'; form-action \'none\'; base-uri \'none\'"></head><body></body></html>';
          const parentFrame = frameId(await send("Page.getFrameTree"));
          await send("Page.setDocumentContent", { frameId: parentFrame, html: `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'"></head><body><iframe sandbox="allow-scripts" srcdoc="${attr(childHtml)}"></iframe></body></html>` });
          let childTarget: CdpParams | undefined;
          while (!childTarget) {
            if (closing) throw new PluginError("Plugin cancelado.");
            const list = await client.send("Target.getTargets");
            childTarget = (list.targetInfos as CdpParams[]).find(t => isDirectIframeTarget(t, context.browserContextId, target.targetId, parentFrame));
            if (!childTarget) await new Promise(resolve => setTimeout(resolve, 10));
          }
          const child = await client.send("Target.attachToTarget", { targetId: childTarget.targetId, flatten: true });
          const childSend = (method: string, params: CdpParams = {}) => client.send(method, params, String(child.sessionId));
          await childSend("Page.enable"); await childSend("Runtime.enable"); await childSend("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
          const world = await childSend("Page.createIsolatedWorld", { frameId: frameId(await childSend("Page.getFrameTree")), worldName: "jav-plugin", grantUniveralAccess: false });
          client.on("Page.frameRequestedNavigation", abort); client.on("Page.frameNavigated", abort);
          client.on("Runtime.executionContextDestroyed", (p, session) => { if (session === child.sessionId && p.executionContextId === world.executionContextId) abort(); });
          const baseline = await client.send("Target.getTargets");
          const targets = new Set((baseline.targetInfos as CdpParams[]).map(t => t.targetId));
          client.on("Target.targetCreated", p => { const info = record(p.targetInfo); if (!targets.has(info.targetId) && info.browserContextId === context.browserContextId) abort(); });
          await client.send("Target.setDiscoverTargets", { discover: true });
          clearTimeout(timer); timer = setTimeout(abort, PLUGIN_LIMITS.runMs);
          const expression = `(async()=>{const stringify=JSON.stringify.bind(JSON);const run=(async function(jav){"use strict";\n${source}\n});const out=await run(${inputJson});const json=stringify(out);if(typeof json!=='string'||json.length>${PLUGIN_LIMITS.data})throw Error('output');return json})()`;
          const result = await childSend("Runtime.evaluate", { expression, contextId: world.executionContextId, returnByValue: true, awaitPromise: true, timeout: PLUGIN_LIMITS.runMs - 300 });
          if (result.exceptionDetails) throw new PluginError("El plugin produjo un error de ejecución.");
          const output = record(result.result).value;
          if (typeof output !== "string" || Buffer.byteLength(output) > PLUGIN_LIMITS.data) throw new PluginError("Salida del plugin demasiado grande.");
          return JSON.parse(output) as unknown;
        })()]);
      } finally { await stop(); }
    },
  };
}
