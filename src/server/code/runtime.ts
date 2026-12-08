import { CodeLayerSchema, CODE_LIMITS } from "../../core/model/codeLayer.ts";
import { CodeInputSchema } from "../../core/model/codeRuntime.ts";
import { RESERVED_KEYS } from "../../core/model/safe.ts";
import { createCdp, isDirectIframeTarget, type CdpClient, type CdpParams } from "../web/cdp.ts";
import { findChrome, launchChrome, type ChromeProcess } from "../web/chrome.ts";
import { compileCode, trustedReactBundle } from "./compiler.ts";
import type { CodeExecution, CodeRuntime, CodeSnapshot } from "./types.ts";

const forbidden = new Set(["id", "as", "ref", "reusable", "code", "prototype", "motion", "variantSet", "overrides", "componentProps", "componentValues", "slot", "slotOf", "slotValues"]);
/** Only JSON from the disposable renderer reaches this function; never user objects/getters in Node. */
export function validateGeneratedNodes(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("code: el generador debe devolver un array");
  let count = 0;
  const inspect = (value: unknown, depth: number): void => {
    if (depth > CODE_LIMITS.depth * 2 + 8) throw new Error("code: salida demasiado profunda");
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string" && item.startsWith("$") && key !== "text" && key !== "name") throw new Error("code: referencias a variables externas no permitidas");
      if (RESERVED_KEYS.has(key) || forbidden.has(key)) throw new Error("code: referencias o propiedades no permitidas");
      if (key === "src" && (typeof item !== "string" || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(item))) throw new Error("code: solo imágenes data locales");
      inspect(item, depth + 1);
    }
  };
  const node = (value: unknown, depth: number): void => {
    if (++count > CODE_LIMITS.nodes || depth > CODE_LIMITS.depth || !value || typeof value !== "object" || Array.isArray(value)) throw new Error("code: límites de nodos excedidos");
    const n = value as Record<string, unknown>;
    if (typeof n.type !== "string" || n.type === "instance") throw new Error("code: tipo de nodo no permitido");
    if (n.children !== undefined) {
      if (!Array.isArray(n.children)) throw new Error("code: children inválido");
      n.children.forEach(child => node(child, depth + 1));
    }
  };
  inspect(value, 0);
  value.forEach(n => node(n, 1));
  return value as Record<string, unknown>[];
}

const record = (v: unknown): CdpParams => v && typeof v === "object" && !Array.isArray(v) ? v as CdpParams : {};
const frameId = (tree: CdpParams) => String(record(record(tree.frameTree).frame).id ?? "");
const escapeAttribute = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** One owned process per runtime. Nothing from a document is imported or evaluated by Node. */
export function createCodeRuntime(options: { chromePath?: string; tmpRoot?: string } = {}): CodeRuntime {
  let active: { stop(): Promise<void> } | undefined;
  return {
    async dispose() { await active?.stop(); },
    async start(raw, size, signal) {
      if (active) throw new Error("code: ya hay una ejecución activa");
      const code = CodeLayerSchema.parse(raw);
      for (const side of [size.width, size.height]) if (!Number.isInteger(side) || side < 1 || side > CODE_LIMITS.maxSide) throw new Error("code: viewport inválido");
      let launching: Promise<ChromeProcess> | undefined;
      let chrome: ChromeProcess | undefined, cdp: CdpClient | undefined, closing: Promise<void> | undefined;
      let stopped = false, busy = false, lifetime: ReturnType<typeof setTimeout> | undefined;
      let rejectStopped!: (error: Error) => void;
      const stoppedPromise = new Promise<never>((_, reject) => { rejectStopped = reject; });
      void stoppedPromise.catch(() => {});
      const stop = (): Promise<void> => {
        if (closing) return closing;
        stopped = true;
        rejectStopped(new Error("code: ejecución detenida o vencida"));
        clearTimeout(lifetime);
        signal.removeEventListener("abort", abort);
        cdp?.close();
        closing = (async () => {
          const process = chrome ?? await launching?.catch(() => undefined);
          try { await process?.kill(); }
          finally { if (active === owner) active = undefined; }
        })();
        return closing;
      };
      const owner = { stop };
      active = owner;
      const abort = () => { void stop().catch(() => {}); };
      signal.addEventListener("abort", abort, { once: true });
      const operation = async <T>(fn: (beginExecution: () => void) => Promise<T>, timeoutMs: number = CODE_LIMITS.operationMs): Promise<T> => {
        if (busy) throw new Error("code: espera la operación anterior");
        if (stopped || signal.aborted) throw new Error("code: ejecución detenida");
        busy = true;
        let timeout = setTimeout(abort, timeoutMs);
        const beginExecution = () => { clearTimeout(timeout); timeout = setTimeout(abort, CODE_LIMITS.operationMs); };
        try { return await Promise.race([fn(beginExecution), stoppedPromise]); }
        catch (error) { await stop(); throw error; }
        finally { busy = false; clearTimeout(timeout); }
      };
      try {
        signal.throwIfAborted();
        return await operation(async beginExecution => {
          const chromePath = options.chromePath ?? findChrome(process.env, process.platform);
          if (!chromePath) throw new Error("code: instala Google Chrome para ejecutar código");
          // Una ventana exterior diminuta deja al iframe sin superficie para requestAnimationFrame.
          // El viewport del diseño se fija por separado con setDeviceMetricsOverride.
          const windowSize = { width: Math.max(800, size.width), height: Math.max(600, size.height) };
          launching = launchChrome({ chromePath, size: windowSize, tmpRoot: options.tmpRoot });
          const [compiled, trusted, launched] = await Promise.all([
            compileCode(code.source), code.kind === "react" ? trustedReactBundle() : Promise.resolve(""), launching,
          ]);
          chrome = launched;
          if (stopped) { await launched.kill(); throw new Error("code: cancelado"); }
          cdp = createCdp(chrome.input, chrome.output, { onFatal: abort });
          void chrome.exited.then(abort);
          const client = cdp;
          const context = await client.send("Target.createBrowserContext", { disposeOnDetach: true });
          await client.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: context.browserContextId });
          const target = await client.send("Target.createTarget", { url: "about:blank", browserContextId: context.browserContextId });
          const attached = await client.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
          const parentSession = String(attached.sessionId);
          const send = (method: string, params: CdpParams = {}) => client.send(method, params, parentSession);
          client.on("Fetch.requestPaused", (p, session) => { void client.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, session).catch(abort); });
          await send("Page.enable");
          // Commit a local document before attaching an opaque iframe: Chromium can crash on the initial about:blank SiteInstance.
          await send("Page.navigate", { url: "data:text/html,%3C!doctype%20html%3E%3Ctitle%3EJav%20isolated%20runtime%3C/title%3E" });
          await send("Page.bringToFront");
          await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
          await send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
          const parentFrame = frameId(await send("Page.getFrameTree"));
          const childHtml = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; form-action \'none\'; base-uri \'none\'"></head><body style="margin:0"><div id="root"></div></body></html>';
          await send("Page.setDocumentContent", { frameId: parentFrame, html: `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src about:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"></head><body style="margin:0;overflow:hidden"><iframe sandbox="allow-scripts" style="display:block;border:0;width:${size.width}px;height:${size.height}px" srcdoc="${escapeAttribute(childHtml)}"></iframe></body></html>` });
          let childTarget: CdpParams | undefined;
          while (!childTarget) {
            if (stopped) throw new Error("code: cancelado");
            const list = await client.send("Target.getTargets");
            childTarget = (list.targetInfos as CdpParams[]).find(t => isDirectIframeTarget(t, context.browserContextId, target.targetId, parentFrame));
            if (!childTarget) await new Promise(resolve => setTimeout(resolve, 10));
          }
          const child = await client.send("Target.attachToTarget", { targetId: childTarget.targetId, flatten: true });
          const childSession = String(child.sessionId);
          const childSend = (method: string, params: CdpParams = {}) => client.send(method, params, childSession);
          await childSend("Page.enable");
          await childSend("Runtime.enable");
          await childSend("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
          const childFrame = frameId(await childSend("Page.getFrameTree"));
          const world = await childSend("Page.createIsolatedWorld", { frameId: childFrame, worldName: "jav-code", grantUniveralAccess: false });
          client.on("Page.frameRequestedNavigation", abort);
          client.on("Page.frameNavigated", abort);
          client.on("Runtime.executionContextDestroyed", (p, session) => { if (session === childSession && p.executionContextId === world.executionContextId) abort(); });
          const baseline = await client.send("Target.getTargets");
          const baselineTargets = baseline.targetInfos as CdpParams[];
          const existingTargets = new Set(baselineTargets.map(info => info.targetId));
          // Browser-internal targets in the default context are outside the opaque sandbox.
          client.on("Target.targetCreated", p => {
            const info = record(p.targetInfo);
            if (!existingTargets.has(info.targetId) && info.browserContextId === context.browserContextId) abort();
          });
          await client.send("Target.setDiscoverTargets", { discover: true });
          const evaluate = async (expression: string): Promise<unknown> => {
            const result = await childSend("Runtime.evaluate", { expression, contextId: world.executionContextId, returnByValue: true, awaitPromise: true, timeout: CODE_LIMITS.operationMs - 500 });
            if (result.exceptionDetails) throw new Error("code: error al ejecutar el componente o generador");
            return record(result.result).value;
          };
          beginExecution();
          await evaluate(`globalThis.__JAV_STRINGIFY__=JSON.stringify.bind(JSON);globalThis.__JAV_RAF__=requestAnimationFrame.bind(globalThis);${trusted}\n${compiled}`);
          const props = JSON.stringify({ ...code.props, ...size });
          let nodes: Record<string, unknown>[] | undefined;
          if (code.kind === "generator") {
            const json = await evaluate(`(async()=>{const out=await __JAV_MODULE__.default(${props});const json=__JAV_STRINGIFY__(out);if(typeof json!=='string'||json.length>${CODE_LIMITS.outputBytes})throw Error('salida excesiva');return json})()`);
            if (typeof json !== "string" || Buffer.byteLength(json) > CODE_LIMITS.outputBytes) throw new Error("code: salida excesiva");
            nodes = validateGeneratedNodes(JSON.parse(json));
          } else {
            await evaluate(`globalThis.__JAV_ERROR__=false;globalThis.__JAV_ROOT__=__JAV_DOM__.createRoot(document.getElementById('root'),{onUncaughtError:()=>{globalThis.__JAV_ERROR__=true}});__JAV_ROOT__.render(__JAV_REACT__.createElement(__JAV_MODULE__.default,${props}));`);
          }
          const capture = async (): Promise<CodeSnapshot> => {
            await evaluate("new Promise(resolve=>__JAV_RAF__(()=>__JAV_RAF__(resolve)))");
            if (await evaluate("globalThis.__JAV_ERROR__===true")) throw new Error("code: el componente React falló");
            const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
            const data = typeof shot.data === "string" ? shot.data : "";
            if (!data || data.length > 4 * Math.ceil(CODE_LIMITS.imageBytes / 3) || Buffer.from(data, "base64").length > CODE_LIMITS.imageBytes) throw new Error("code: captura excede 3 MiB");
            return { ...size, src: `data:image/png;base64,${data}` };
          };
          const snapshot = code.kind === "react" ? await capture() : undefined;
          lifetime = setTimeout(abort, CODE_LIMITS.sessionMs);
          const execution: CodeExecution = {
            kind: code.kind, snapshot, nodes, stop,
            capture: () => operation(capture),
            input: rawInput => operation(async () => {
              const input = CodeInputSchema.parse(rawInput);
              if (code.kind !== "react") throw new Error("code: solo React admite interacción");
              if ("x" in input && (input.x >= size.width || input.y >= size.height)) throw new Error("code: coordenadas fuera de la superficie");
              if (input.type === "click") {
                await send("Input.dispatchMouseEvent", { type: "mousePressed", x: input.x, y: input.y, button: "left", clickCount: 1 });
                await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: input.x, y: input.y, button: "left", clickCount: 1 });
              } else if (input.type === "move") await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: input.x, y: input.y });
              else if (input.type === "wheel") await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: input.x, y: input.y, deltaX: input.deltaX, deltaY: input.deltaY });
              else if (input.type === "text") await send("Input.insertText", { text: input.text });
              else {
                const keyCodes: Record<string, number> = { Enter: 13, Space: 32, Tab: 9, Backspace: 8, Delete: 46, Escape: 27, ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Home: 36, End: 35 };
                const params = { key: input.key === "Space" ? " " : input.key, code: input.key, windowsVirtualKeyCode: keyCodes[input.key], modifiers: input.shift ? 8 : 0 };
                // CDP needs text to emit keypress and the native Enter/Space action.
                const text = input.key === "Enter" ? "\r" : input.key === "Space" ? " " : undefined;
                await send("Input.dispatchKeyEvent", { ...params, type: "keyDown", ...(text ? { text, unmodifiedText: text } : {}) });
                await send("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
              }
              return capture();
            }),
          };
          return execution;
        }, CODE_LIMITS.launchMs);
      } catch (error) { await stop(); throw error; }
    },
  };
}
