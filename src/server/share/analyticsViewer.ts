import { randomBytes } from "node:crypto";
import { escapeHtml } from "../../core/export/exportHtml.ts";
import type { ShareAnalyticsFrame } from "../../core/export/shareAnalytics.ts";

/** Only this fixed program runs. Design HTML is data passed to a sandbox with no permissions. */
const SCRIPT = `
const frames = JSON.parse(document.getElementById('frames').textContent);
const token = document.body.dataset.token;
const frame = document.getElementById('design');
const status = document.getElementById('status');
const picker = document.getElementById('picker');
let session = '', seq = 0, current = 0, elapsed = 0, last = performance.now(), loaded = false, awaitingFrame = false, exposed = false, stopped = false;
let queue = Promise.resolve();
async function post(data) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch('/s/' + token + '/events', { method:'POST', credentials:'omit', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), keepalive:true, signal:controller.signal });
    if (!response.ok) throw new Error('No se pudieron guardar las estadísticas.');
    return await response.json();
  } finally { clearTimeout(timer); }
}
function sample() {
  const now = performance.now();
  if (session && !stopped && loaded && exposed && document.visibilityState === 'visible' && document.hasFocus()) elapsed += Math.min(500, Math.max(0, now - last));
  last = now;
}
function flush() {
  sample();
  if (!session || stopped) { elapsed = 0; return; }
  const milliseconds = Math.min(5000, Math.floor(elapsed)); elapsed = 0;
  const data = {action:'pulse', session, seq:++seq, frame:current, milliseconds};
  queue = queue.then(() => stopped ? undefined : post(data)).catch(() => { stopped = true; status.textContent = 'Las estadísticas se detuvieron por un error de conexión. Puedes seguir viendo el diseño.'; });
}
function show(index) { flush(); loaded = false; awaitingFrame = true; current = index; frame.srcdoc = frames[index].html; picker.value = String(index); }
new IntersectionObserver((entries) => { sample(); exposed = entries[0].intersectionRatio >= 0.5; last = performance.now(); }, {threshold:[0,0.5]}).observe(frame);
frame.addEventListener('load', () => { loaded = awaitingFrame; awaitingFrame = false; last = performance.now(); if (!loaded && session) status.textContent = 'Selecciona un frame para volver a medir su tiempo visible.'; });
frames.forEach((f, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = f.name; picker.appendChild(o); });
picker.addEventListener('change', () => show(Number(picker.value)));
document.getElementById('start').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  try { const result = await post({action:'start'}); session = result.session; document.getElementById('consent').hidden = true; document.getElementById('viewer').hidden = false; show(0); status.textContent = 'Estadísticas activadas: tiempo visible aproximado, sin identificarte.'; }
  catch { status.textContent = 'No se pudo iniciar la vista. Puedes reintentar o abrirla sin estadísticas.'; document.getElementById('start').disabled = false; }
});
setInterval(sample, 250); setInterval(flush, 2000);
document.addEventListener('visibilitychange', flush); window.addEventListener('blur', flush); window.addEventListener('pagehide', flush);
`;

export function analyticsViewer(token: string, title: string, frames: ShareAnalyticsFrame[]): { html: Buffer; csp: string } {
  const nonce = randomBytes(24).toString("base64");
  const payload = JSON.stringify(frames).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  const html = Buffer.from(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Vista con estadísticas</title>
<style>body{margin:0;font:14px system-ui;color:#202124;background:#f4f4f4}header,section{padding:16px}header{display:flex;gap:16px;align-items:center;flex-wrap:wrap;background:white;border-bottom:1px solid #ddd}h1{font-size:16px;margin:0;overflow-wrap:anywhere}button,select,a{font:inherit}button,select{padding:8px;border:1px solid #aaa;border-radius:6px}a{color:#2458bd}#consent{max-width:640px;margin:48px auto;background:white;border-radius:12px}iframe{display:block;width:100%;height:calc(100vh - 160px);border:0}#status{padding:0 16px;font-size:12px}button:focus-visible,a:focus-visible,select:focus-visible{outline:2px solid #2458bd;outline-offset:3px}[hidden]{display:none!important}</style></head>
<body data-token="${token}"><header><h1>${escapeHtml(title)}</h1><a href="/s/${token}/download" download>Descargar HTML sin estadísticas</a></header>
<section id="consent"><h2>Vista con estadísticas</h2><p>Si continúas, el propietario verá una apertura y el tiempo visible aproximado de cada frame. No guardamos tu identidad, IP ni cookies. El enlace solo funciona en este equipo mientras Jav está abierto.</p><button id="start" type="button">Ver y compartir estadísticas</button> <a href="/s/${token}">Ver sin estadísticas</a></section>
<div id="viewer" hidden><header><label>Frame <select id="picker" aria-label="Frame"></select></label></header><iframe id="design" title="Diseño compartido" sandbox="" referrerpolicy="no-referrer"></iframe></div><p id="status" role="status" aria-live="polite"></p>
<script id="frames" type="application/json" nonce="${nonce}">${payload}</script><script nonce="${nonce}">${SCRIPT}</script></body></html>`, "utf8");
  return { html, csp };
}
