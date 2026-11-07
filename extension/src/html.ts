/**
 * HTML del shell del webview. Puro: sin rutas, sin recursos locales (`localResourceRoots: []`) y sin URLs fuera
 * de la del servidor de la propia sesión, fijada aquí al generar (el script no acepta ninguna por mensaje).
 *
 * CSP: solo scripts y estilos con nonce y `frame-src` del origen exacto del servidor. El shell:
 * 1. Informa de su origen real y sus ancestros (`location.ancestorOrigins`) con el token de la vista.
 * 2. Crea el iframe del editor solo cuando la extensión contesta `load` (después de autorizar el marco).
 * 3. Reenvía «guardar» del editor solo si viene de ese iframe y de ese origen exacto.
 * Ignora todo lo demás (otros orígenes, otros tokens, mensajes del iframe que no sean «guardar»).
 */
import { isViewToken } from "./protocol.ts";

export interface ShellOptions {
  port: number;
  nonce: string;
  token: string;
  /** Texto de la pestaña mientras carga (escapado). */
  title: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function serverOrigin(port: number): string {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("puerto de sesión inválido");
  return `http://127.0.0.1:${port}`;
}

export function shellHtml({ port, nonce, token, title }: ShellOptions): string {
  if (!isViewToken(nonce) || !isViewToken(token)) throw new Error("nonce o token inválido");
  const origin = serverOrigin(port);
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    `frame-src ${origin}/`,
    "img-src 'none'",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
  // Valores fijos en el script como JSON (no se interpolan como código).
  const config = JSON.stringify({ token, src: `${origin}/?ide=1`, origin }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--vscode-editor-background); }
iframe { display: block; border: 0; width: 100%; height: 100%; }
#status { box-sizing: border-box; padding: 16px; font: 13px/1.5 var(--vscode-font-family, system-ui); color: var(--vscode-foreground); }
#status[hidden] { display: none; }
</style>
</head>
<body>
<div id="status" role="status">Abriendo ${escapeHtml(title)}…</div>
<script nonce="${nonce}">
(function () {
  "use strict";
  var config = ${config};
  var vscode = acquireVsCodeApi();
  var status = document.getElementById("status");
  var frame = null;
  function show(text) { status.textContent = text; status.hidden = false; }
  // El editor va en otro proceso (otro origen) y solo se entera de su tamaño cuando ESTE documento hace layout. Con la
  // ventana del IDE tapada no hay frames: un iframe creado o redimensionado entonces se queda a 0×0 y no pinta (las
  // capturas fallarían hasta que alguien mirase la ventana). Leer su caja fuerza ese layout; solo mientras está oculto.
  function syncFrame() { if (frame) frame.getBoundingClientRect(); }
  setInterval(function () { if (document.visibilityState === "hidden") syncFrame(); }, 1000);
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (frame && event.source === frame.contentWindow) {
      // Del editor solo se acepta «guardar», y solo de su origen exacto.
      if (event.origin === config.origin && data && data.type === "jav-ide:save") vscode.postMessage({ type: "save", token: config.token });
      return;
    }
    if (!data || typeof data !== "object" || data.token !== config.token) return;
    if (data.type === "load" && !frame) {
      frame = document.createElement("iframe");
      frame.title = "Jav Design";
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-downloads");
      frame.setAttribute("allow", "clipboard-read; clipboard-write");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.addEventListener("load", function () { status.hidden = true; syncFrame(); });
      frame.addEventListener("error", function () { vscode.postMessage({ type: "frame-error", token: config.token }); });
      frame.src = config.src;
      document.body.appendChild(frame);
      syncFrame();
    } else if (data.type === "error" && typeof data.message === "string") {
      if (frame) { frame.remove(); frame = null; }
      show(data.message.slice(0, 300));
    }
  });
  var ancestors = [];
  try { ancestors = Array.prototype.slice.call(location.ancestorOrigins || [], 0, 8); } catch (e) { ancestors = []; }
  vscode.postMessage({ type: "ready", token: config.token, origin: location.origin, ancestors: ancestors });
})();
</script>
</body>
</html>`;
}
