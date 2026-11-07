/**
 * Diagnóstico de solo lectura por CDP (solo pruebas en host real): cuando una captura falla, mira el DOM real de la
 * ventana del host, de los webviews y del iframe del editor (cajas, `display`/`visibility` de la cadena de ancestros,
 * `visibilityState`, tamaño del viewport). No hace clics, no cambia estilos ni estado: solo `Runtime.evaluate` de una
 * expresión que lee. Requiere que el lanzador haya abierto el host con `--remote-debugging-port` (`JAV_IDE_CDP`).
 */
import WebSocket from "ws";

interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
}

/** Expresión que se evalúa en cada documento: devuelve un resumen serializable (nada de nodos). */
function probeExpression(nodeId: string): string {
  return `(() => {
  const box = (e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    const o = { tag: e.tagName.toLowerCase(), r: [r.x, r.y, r.width, r.height].map(Math.round), off: [e.offsetWidth, e.offsetHeight], rects: e.getClientRects().length, display: cs.display, visibility: cs.visibility };
    if (e.id) o.id = e.id;
    const cls = typeof e.className === "string" ? e.className.slice(0, 80) : "";
    if (cls) o.cls = cls;
    const jav = e.getAttribute("data-jav-id");
    if (jav) o.jav = jav;
    if (cs.opacity !== "1") o.opacity = cs.opacity;
    if (cs.contentVisibility && cs.contentVisibility !== "visible") o.cv = cs.contentVisibility;
    if (cs.transform !== "none") o.transform = cs.transform.slice(0, 80);
    if (cs.position !== "static") o.pos = cs.position;
    if (e.hidden) o.hiddenAttr = true;
    if (e.getAttribute("style")) o.style = e.getAttribute("style").slice(0, 160);
    return o;
  };
  const chain = (e, max) => { const out = []; for (let p = e; p && out.length < max; p = p.parentElement) out.push(box(p)); return out; };
  const out = { url: location.href.slice(0, 140), vis: document.visibilityState, focus: document.hasFocus(), inner: [innerWidth, innerHeight], dpr: devicePixelRatio };
  const frames = (doc, depth) => [...doc.querySelectorAll("iframe, webview")].slice(0, 12).map((f) => {
    const o = { src: (f.getAttribute("src") || "").slice(0, 120), name: f.getAttribute("name") || undefined, id: f.id || undefined, chain: chain(f, 8) };
    // Marcos del mismo origen (el shell del webview dentro de \`active-frame\`): un nivel más, también solo lectura.
    if (depth > 0) {
      try {
        const inner = f.contentDocument;
        if (inner) o.inner = { url: String(inner.location && inner.location.href).slice(0, 120), vis: inner.visibilityState, html: box(inner.documentElement), body: inner.body ? box(inner.body) : null, frames: frames(inner, depth - 1) };
      } catch (e) { o.inner = "cross-origin"; }
    }
    return o;
  });
  out.frames = frames(document, 2);
  const world = document.querySelector("[data-jav-world]");
  if (world) {
    out.world = box(world);
    out.roots = [...world.children].slice(0, 40).map((c) => c.getAttribute("data-jav-id"));
    const el = world.querySelector('[data-jav-id="' + CSS.escape(${JSON.stringify(nodeId)}) + '"]');
    out.node = el ? chain(el, 40) : null;
    out.stages = document.querySelectorAll("[data-jav-stage]").length;
    out.worlds = document.querySelectorAll("[data-jav-world]").length;
  }
  return out;
})()`;
}

/** Une los resúmenes de todos los targets cuyo URL es del host, del webview o del editor de la sesión. */
/**
 * `deep: false` solo lee el documento del editor (no fuerza layout en el shell ni en el webview); `deep: true` lee
 * también la ventana del host, el webview y el shell (leer cajas ahí fuerza su layout: se usa para comprobar si eso
 * desatasca un iframe del editor a 0×0).
 */
export async function cdpProbe(cdpPort: number, editorOrigin: string, nodeId: string, deep = true, timeoutMs = 10_000): Promise<unknown> {
  const version = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise<void>((res, rej) => {
    ws.once("open", () => res());
    ws.once("error", rej);
  });
  let seq = 0;
  const pending = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string } };
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  const cdp = <T>(method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<T>((res, rej) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(new Error(`${method}: sin respuesta`));
      }, timeoutMs);
      pending.set(id, (m) => {
        clearTimeout(timer);
        pending.delete(id);
        if (m.error) rej(new Error(`${method}: ${m.error.message}`));
        else res(m.result as T);
      });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  try {
    const { targetInfos } = await cdp<{ targetInfos: TargetInfo[] }>("Target.getTargets");
    const wanted = targetInfos.filter((t) => (t.type === "page" || t.type === "iframe") && (t.url.startsWith(editorOrigin) || (deep && (t.url.startsWith("vscode-webview://") || t.url.startsWith("vscode-file://")))));
    const out: Record<string, unknown>[] = [];
    for (const t of wanted) {
      try {
        const { sessionId } = await cdp<{ sessionId: string }>("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        const r = await cdp<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>("Runtime.evaluate", { expression: probeExpression(nodeId), returnByValue: true }, sessionId);
        out.push({ type: t.type, editor: t.url.startsWith(editorOrigin), value: r.result.value ?? r.exceptionDetails?.text });
        await cdp("Target.detachFromTarget", { sessionId }).catch(() => undefined);
      } catch (err) {
        out.push({ type: t.type, url: t.url.slice(0, 120), error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { targets: targetInfos.map((t) => `${t.type}:${t.url.slice(0, 90)}`), probes: out };
  } finally {
    ws.close();
  }
}
