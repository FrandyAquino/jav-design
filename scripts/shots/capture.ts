/**
 * Spec 066 · F2-T13 · capturas del navegador de captura (barra, fantasma, ajustes, menú y paleta) sin navegador real.
 *
 * El servidor de `ui-shots` hereda `CHROME_PATH`: un `capture:open` real abriría un Chrome con ventana. Por eso cada
 * estado activa un gancho propio (`CAPTURE_HOOK`, encadenado a `WS_HOOK` por `__javSendFilters`) que se traga
 * todo `capture:*` saliente (nunca llega al servidor) y contesta con inyecciones (`__javInject`). Cada estado
 * comprueba además que el servidor no mandó ningún `capture:*` (`__javMessageTaps`). Fuera de `npm test`.
 *
 * El gancho nace apagado en cada documento: los demás estados de `ui-shots` siguen hablando con el servidor real.
 * Captura principal en oscuro (el tema por defecto) y `-light` en claro.
 */
import { clickHeaderAction } from "./headerActions.ts";
import { WS_HOOK } from "./agentGroups.ts";
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

const BAR = `document.querySelector('[role="group"][aria-label="Navegador de captura"]')`;
const CLICK = `el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));`;
const SHORT_URL = "brisa-cafe.com/menu";
const LONG_URL = "tienda.ejemplo-de-comercio-muy-largo.com/catalogo/categorias/hogar-y-jardin/iluminacion/lamparas-de-pie/modelo-escandinavo-roble";
const PREFS = "jav.editorPrefs";
/** Ancho recordado de la zona de la vista integrada (`usePanelWidth("capture-view", …)`). */
const SLOT_KEY = "jav.panel.capture-view";
const PICK_CANARY = "CANARIO_PAGINA_p1ck";
/** Historial de ejemplo (navegador integrado), más recientes primero. */
const HISTORY_NOW = Date.now();
const HISTORY = [
  { id: "00000001", kind: "search", text: "pan de masa madre", at: HISTORY_NOW - 60_000 },
  { id: "00000002", kind: "visit", text: "https://panaderia-brisa.es/pedidos", at: HISTORY_NOW - 3_600_000 },
  { id: "00000003", kind: "visit", text: "https://brisa-cafe.com/menu", at: HISTORY_NOW - 7_200_000 },
  { id: "00000004", kind: "visit", text: "https://otra-tienda.com/", at: HISTORY_NOW - 90_000_000 },
] as const;

/** Estados que dejan foco o un menú abierto a propósito (un blur lo quitaría). */
export const CAPTURE_KEEP_FOCUS = ["capture-bar-idle", "capture-menu", "capture-palette", "capture-components", "capture-embedded-menu", "capture-pick", "capture-search", "capture-history"];
/** Preferencia «Agrupar repeticiones en componentes» (F3-T7, `state/capture.ts`). */
const COMPONENTIZE_KEY = "jav.capture.componentize";

interface HookCfg {
  /** `ok` contesta abierto + `capture:state`; `hold` deja la apertura pendiente; `fail` contesta con `openCode`. */
  open?: "ok" | "hold" | "fail";
  openCode?: string;
  url?: string | null;
  remember?: boolean;
  browserOpen?: boolean;
  clearMs?: number;
  /** F4-T7: `capture:state` con la vista integrada del escritorio (`source: "desktop"`, `embedded: true`). */
  embedded?: boolean;
  canBack?: boolean;
  canForward?: boolean;
  /** Navegador integrado: historial que contesta `capture:history` y etiqueta de «Elemento padre». */
  history?: readonly { id: string; kind: "visit" | "search"; text: string; at: number }[];
  parentLabel?: string;
  inspectionPath?: string[];
  /** Ruta que contesta `capture:parent` (miga de pan). */
  parentPath?: readonly string[];
  engine?: string;
}

/**
 * Gancho de la captura: filtro de envío (se traga `capture:*` y contesta) y escucha de lo que manda el servidor.
 * Apagado por defecto (`__javCaptureOn`); `begin` lo enciende en el documento actual.
 */
export const CAPTURE_HOOK = `(() => {
  if (window.__javCaptureHooked) return;
  window.__javCaptureHooked = true;
  window.__javCaptureOn = false;
  window.__javCaptureLog = { sent: [], fromServer: [] };
  window.__javCaptureHeld = {};
  window.__javCaptureCfg = {};
  const later = (msg, ms) => setTimeout(() => window.__javInject && window.__javInject(msg), ms ?? 40);
  (window.__javMessageTaps ??= []).push((m) => {
    if (window.__javCaptureOn && m && typeof m.type === "string" && m.type.startsWith("capture:")) window.__javCaptureLog.fromServer.push(m.type);
  });
  (window.__javSendFilters ??= []).push((m) => {
    if (!window.__javCaptureOn || !m || typeof m.type !== "string" || !m.type.startsWith("capture:")) return false;
    const cfg = window.__javCaptureCfg;
    window.__javCaptureLog.sent.push({ type: m.type, ref: m.ref ?? null, region: m.region, delayMs: m.delayMs, remember: m.remember, componentize: m.componentize, x: m.x, y: m.y, w: m.w, h: m.h, device: m.device, op: m.op, url: m.url, query: m.query, id: m.id, all: m.all, engine: m.engine, levels: m.levels, action: m.action, targetKey: m.targetKey, pane: m.pane, proposalId: m.proposalId, accept: m.accept, prepareOffscreen: m.prepareOffscreen });
    const view = () => cfg.embedded ? { source: "desktop", embedded: true, canBack: cfg.canBack === true, canForward: cfg.canForward === true, picked: cfg.picked === true, devtools: false } : {};
    switch (m.type) {
      case "capture:open":
        if (cfg.open === "hold") window.__javCaptureHeld.open = m.ref;
        else if (cfg.open === "fail") later({ type: "capture:opened", ref: m.ref, ok: false, code: cfg.openCode || "convert" });
        else {
          cfg.browserOpen = true;
          later({ type: "capture:opened", ref: m.ref, ok: true });
          later({ type: "capture:state", state: "open", url: cfg.url ?? null, blocked: null, ...view() }, 80);
        }
        break;
      case "capture:close":
        cfg.browserOpen = false;
        later({ type: "capture:closed", ref: m.ref, ok: true });
        break;
      case "capture:saveSettings":
        if (typeof m.remember === "boolean") cfg.remember = m.remember;
        if (typeof m.engine === "string") cfg.engine = m.engine;
        later({ type: "capture:settings", ref: m.ref, ok: true, settings: { remember: cfg.remember !== false, engine: cfg.engine ?? "duckduckgo" }, browserOpen: cfg.browserOpen === true });
        break;
      case "capture:settings":
        later({ type: "capture:settings", ref: m.ref, ok: true, settings: { remember: cfg.remember !== false, engine: cfg.engine ?? "duckduckgo" }, browserOpen: cfg.browserOpen === true });
        break;
      // Navegador integrado: búsqueda (como navegar), historial y «Elemento padre».
      case "capture:search":
        later({ type: "capture:navigated", ref: m.ref, ok: true });
        break;
      case "capture:history":
        later({ type: "capture:history", ref: m.ref, ok: true, entries: cfg.history ?? [] }, 20);
        break;
      case "capture:historyDelete":
        cfg.history = m.all === true ? [] : (cfg.history ?? []).filter((e) => e.id !== m.id);
        later({ type: "capture:history", ref: m.ref, ok: true, entries: cfg.history }, 20);
        break;
      case "capture:parent":
        if (cfg.inspectionPath) {
          const path = cfg.inspectionPath;
          const keys = path.map((_, i) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0"));
          const index = m.action === "body" ? path.indexOf("body") : keys.indexOf(m.targetKey);
          const reply = body => later({ type: "capture:picked", ref: m.ref, ok: true, ...body });
          if (cfg.holdChildren && m.action === "children") window.__javCaptureHeld.children = m.ref;
          else if (cfg.rejectChoice && m.targetKey && !m.action) reply({ ok: false, code: "canceled" });
          else if (m.action === "children") reply({ children: keys[index+1] ? [{ key: keys[index+1], label: path[index+1] }] : [] });
          else if (m.action === "clear") reply({ cleared: true });
          else {
            cfg.depth = Math.max(index + 1, cfg.depth || 0);
            reply({ label: path[index] + " · 96×40", activeKey: keys[index], keys: keys.slice(0, cfg.depth), path: path.slice(0, cfg.depth) });
          }
          break;
        }
        later({ type: "capture:picked", ref: m.ref, ok: true, label: cfg.parentLabel ?? "section · 1200×640", ...(cfg.parentPath ? { path: cfg.parentPath } : {}) });
        break;
      case "capture:clearData":
        cfg.browserOpen = false;
        later({ type: "capture:cleared", ref: m.ref, ok: true }, cfg.clearMs ?? 300);
        break;
      case "capture:cancel":
        if (m.ref === window.__javCaptureHeld.take) later({ type: "capture:done", ref: m.ref, ok: false, code: "canceled" });
        break;
      case "capture:take":
        window.__javCaptureHeld.take = m.ref;
        break;
      // M4: decidir la propuesta de página parcial. Aceptar queda retenido (como una toma) para poder cancelarlo.
      case "capture:decide":
        if (m.accept === true) window.__javCaptureHeld.take = m.ref;
        else later({ type: "capture:done", ref: m.ref, ok: false, code: "canceled" });
        break;
      // Vista integrada (F4-T7): la elección queda retenida; lo demás contesta como el servidor con puente.
      case "capture:pick":
        window.__javCaptureHeld.pick = m.ref;
        break;
      case "capture:device":
        later({ type: "capture:deviceChanged", ref: m.ref, ok: true });
        break;
      case "capture:openFolder":
        later({ type: "capture:folder", ref: m.ref, ok: true, label: cfg.folder ?? "landing-local" });
        break;
      case "capture:navigate":
      case "capture:nav":
        later({ type: "capture:navigated", ref: m.ref, ok: true });
        break;
    }
    return true;
  });
})()`;

interface BarInfo {
  status: string;
  /** Contador de la cuenta atrás (fuera del texto truncable) y si está cortado. */
  counter: { text: string; cut: boolean } | null;
  tip: string | null;
  buttons: { text: string; label: string | null; disabled: string | null; tip: string | null; keys: string | null }[];
  region: string[];
  regionChecked: string | null;
  delay: string | null;
  alert: string | null;
  live: string;
  footer: string | null;
  rect: { left: number; right: number; top: number; width: number };
  canvas: { left: number; right: number; width: number };
  overflow: boolean;
  anim: string;
}

const BAR_INFO = `(() => {
  const g = ${BAR};
  if (!g) return null;
  const row = g.firstElementChild;
  const status = row?.querySelector('[data-tip] .truncate');
  const statusWrap = row?.querySelector(':scope > span[data-tip]');
  const r = g.getBoundingClientRect();
  const c = g.parentElement.getBoundingClientRect();
  const radios = [...g.querySelectorAll('[role="radiogroup"][aria-label="Región"] [role="radio"]')];
  return {
    status: status?.textContent.trim() ?? "",
    counter: (() => { const c = row?.querySelector('[data-capture-counter]'); return c ? { text: c.textContent.trim(), cut: c.scrollWidth > c.clientWidth + 0.5 } : null; })(),
    tip: statusWrap?.getAttribute("data-tip") ?? null,
    buttons: [...g.querySelectorAll("button")].filter((b) => !b.closest('[role="radiogroup"]')).map((b) => ({ text: b.textContent.trim(), label: b.getAttribute("aria-label"), disabled: b.getAttribute("aria-disabled"), tip: b.getAttribute("data-tip"), keys: b.getAttribute("aria-keyshortcuts") })),
    region: radios.map((b) => b.textContent.trim() || b.getAttribute("aria-label") || ""),
    regionChecked: radios.find((b) => b.getAttribute("aria-checked") === "true")?.getAttribute("data-value") ?? null,
    delay: g.querySelector('button[aria-label^="Retardo: "]')?.getAttribute("aria-label") ?? null,
    alert: g.querySelector('[role="alert"]')?.textContent.trim() ?? null,
    live: g.querySelector('[role="status"][aria-live="polite"]')?.textContent.trim() ?? "",
    footer: g.querySelector(".border-t")?.textContent.trim() ?? null,
    rect: { left: r.left, right: r.right, top: r.top, width: r.width },
    canvas: { left: c.left, right: c.right, width: c.width },
    overflow: [...g.querySelectorAll("*")].some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 0.5 || b.left < r.left - 0.5); }) || r.right > c.right + 0.5 || r.left < c.left - 0.5,
    anim: getComputedStyle(g).animationName,
  };
})()`;

export function statesCapture(ctx: S8Ctx): Record<string, S8State> {
  const { expect, shotAs, notes } = ctx;
  let registered = false;
  let savedPrefs: string | null = null;

  const until = async (p: Page, expr: string, ms = 4000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await p.eval<boolean>(`(() => { try { return !!(${expr}); } catch { return false; } })()`)) return true;
      await p.wait(80);
    }
    return false;
  };
  const bar = (p: Page) => p.eval<BarInfo | null>(BAR_INFO);
  const inject = (p: Page, msg: Record<string, unknown>) => p.eval<boolean>(`window.__javInject?.(${JSON.stringify(msg)}) ?? false`);
  const held = (p: Page, kind: "open" | "take" | "pick") => p.eval<string | null>(`window.__javCaptureHeld?.${kind} ?? null`);
  type Sent = { type: string; ref: string | null; region?: string; delayMs?: number; remember?: boolean; componentize?: boolean; x?: number; y?: number; w?: number; h?: number; device?: string; op?: string; url?: string; query?: string; id?: string; all?: boolean; engine?: string; levels?: number; targetKey?: string; action?: string; pane?: number; proposalId?: string; accept?: boolean; prepareOffscreen?: boolean };
  const log = (p: Page) => p.eval<{ sent: Sent[]; fromServer: string[] }>(`window.__javCaptureLog ?? { sent: [], fromServer: [] }`);
  // «Capturar» es el botón principal: en el panel integrado su texto dice qué importa («Importar lo visible»…).
  const clickBarButton = (p: Page, text: string) =>
    p.eval<boolean>(`(() => { const all = [...(${BAR}?.querySelectorAll("button") ?? [])]; const el = all.find((b) => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute("aria-label") === ${JSON.stringify(text)}) ?? (${JSON.stringify(text)} === "Capturar" ? ${BAR}?.querySelector("[data-capture-primary]") : null); if (!el) return false; ${CLICK} return true; })()`);

  /** Enciende el gancho en el documento actual (registra y recarga la primera vez) con una configuración nueva. */
  async function begin(p: Page, cfg: HookCfg) {
    if (!registered) {
      await p.send("Page.enable", {});
      for (const source of [WS_HOOK, CAPTURE_HOOK]) {
        const r = (await p.send("Page.addScriptToEvaluateOnNewDocument", { source })) as { result?: { identifier?: string } };
        if (!r.result?.identifier) throw new Error("no pude instalar el gancho del WebSocket de la captura");
      }
      registered = true;
    }
    if (!(await p.eval<boolean>(`!!window.__javCaptureHooked && !!window.WebSocket.__javShots`))) {
      await p.reload();
      if (!(await until(p, `(window.__javSockets ?? []).some((s) => s.readyState === 1)`, 8000))) throw new Error("el editor no conectó tras instalar el gancho");
    }
    await p.eval(`(() => { window.__javCaptureCfg = ${JSON.stringify({ open: "ok", url: SHORT_URL, remember: true, browserOpen: false, ...cfg })}; window.__javCaptureLog = { sent: [], fromServer: [] }; window.__javCaptureHeld = {}; window.__javCaptureOn = true; return true; })()`);
    await closeBar(p);
    await p.eval(`(() => { window.__javCaptureLog = { sent: [], fromServer: [] }; window.__javCaptureHeld = {}; return true; })()`);
  }

  /** Cierra la barra con su X (el gancho contesta) y libera una apertura retenida sin efecto en el estado. */
  async function closeBar(p: Page) {
    if (await p.eval<boolean>(`!!${BAR}`)) {
      await clickBarButton(p, "Cerrar navegador de captura");
      await p.wait(150);
    }
    const ref = await held(p, "open");
    if (ref) {
      // La barra ya está cerrada: «opened» solo vale en `opening`, así que la respuesta tardía no cambia nada.
      await inject(p, { type: "capture:opened", ref, ok: true });
      await p.eval(`(window.__javCaptureHeld.open = null, true)`);
    }
  }

  /** Comprobación común: ningún `capture:*` llegó al servidor ni volvió de él. */
  async function noServer(p: Page, name: string) {
    const l = await log(p);
    expect(name, l.fromServer.length === 0, `el servidor mandó capture:*: ${JSON.stringify(l.fromServer)}`);
    return l;
  }

  async function end(p: Page) {
    await closeBar(p);
    await p.eval(`(window.__javCaptureOn = false, true)`);
  }

  async function setTheme(p: Page, theme: "light" | "dark" | null) {
    if (theme === null) {
      await p.eval(`(() => { const v = ${JSON.stringify(savedPrefs)}; if (v === null) localStorage.removeItem("${PREFS}"); else localStorage.setItem("${PREFS}", v); window.dispatchEvent(new StorageEvent("storage", { key: "${PREFS}" })); return true; })()`);
      savedPrefs = null;
    } else {
      if (savedPrefs === null) savedPrefs = await p.eval<string | null>(`localStorage.getItem("${PREFS}")`);
      await p.eval(`(() => { const prev = JSON.parse(localStorage.getItem("${PREFS}") ?? "{}") || {}; localStorage.setItem("${PREFS}", JSON.stringify({ v: 1, motion: "system", ...prev, theme: ${JSON.stringify(theme)} })); window.dispatchEvent(new StorageEvent("storage", { key: "${PREFS}" })); return true; })()`);
    }
    await p.wait(250);
  }

  /** Captura `-light` del mismo estado y vuelve al tema de antes. */
  async function lightShot(p: Page, name: string) {
    await setTheme(p, "light");
    const ok = await p.eval<boolean>(`document.body.dataset.javTheme === "light"`);
    expect(name, ok, "el tema claro no se aplicó");
    await shotAs(p, `${name}-light`);
    await setTheme(p, null);
  }

  /** Abre la barra como lo hace Archivo › «Capturar web…» (evento fijo) y espera a su estado. */
  async function openBar(p: Page, name: string, wait: string | null = "Abrir") {
    await p.eval(`(window.dispatchEvent(new Event("jav:capture-web")), true)`);
    const shown = await until(p, `!!${BAR}`, 3000);
    expect(name, shown, "la barra no apareció tras «Capturar web…»");
    if (wait === "Abrir") await until(p, `${BAR}?.querySelector('[data-tip] .truncate')?.textContent.trim() !== "Abriendo el navegador…"`, 3000);
    await p.wait(150);
  }

  async function setDelay(p: Page, label: "Al instante" | "En 3 s" | "En 5 s") {
    const name = `Retardo: ${label}`;
    if (await p.eval<boolean>(`!!${BAR}?.querySelector('button[aria-label=${JSON.stringify(name)}]')`)) return;
    await p.eval(`(() => { const el = ${BAR}?.querySelector('button[aria-label^="Retardo: "]'); if (!el) return false; ${CLICK} return true; })()`);
    await p.wait(200);
    await p.eval(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!el) return false; ${CLICK} return true; })()`);
    await p.wait(200);
  }

  /** «Capturar» con la página abierta: devuelve el `ref` de `capture:take` que se tragó el gancho. */
  async function take(p: Page, name: string) {
    // Con «Página entera» el botón principal se llama «Importar página entera».
    const clicked = (await clickBarButton(p, "Capturar")) || (await clickBarButton(p, "Importar página entera"));
    expect(name, clicked, "no encontré «Capturar»");
    await until(p, `!!window.__javCaptureHeld?.take`, 2000);
    const ref = await held(p, "take");
    expect(name, !!ref, "«Capturar» no mandó capture:take");
    return ref ?? "";
  }

  /** JPEG real dibujado en la página (una web inventada), en base64 sin prefijo. */
  const GHOST_JPEG = `(() => {
    const c = document.createElement("canvas"); c.width = 720; c.height = 450;
    const g = c.getContext("2d");
    g.fillStyle = "#f7f3ee"; g.fillRect(0, 0, 720, 450);
    g.fillStyle = "#2b2118"; g.fillRect(0, 0, 720, 48);
    g.fillStyle = "#f7f3ee"; g.font = "600 18px sans-serif"; g.fillText("Brisa Café", 24, 30);
    g.fillStyle = "#2b2118"; g.font = "700 38px serif"; g.fillText("Café de especialidad", 48, 150);
    g.font = "16px sans-serif"; g.fillStyle = "#6b5b4d"; g.fillText("Tostado cada semana en el barrio.", 48, 186);
    g.fillStyle = "#c2410c"; g.fillRect(48, 214, 150, 40);
    g.fillStyle = "#fff"; g.font = "600 15px sans-serif"; g.fillText("Ver la carta", 78, 239);
    g.fillStyle = "#d6c7b6"; g.fillRect(420, 90, 250, 200);
    for (let i = 0; i < 3; i++) { g.fillStyle = "#ece3d8"; g.fillRect(48 + i * 216, 320, 192, 100); }
    return c.toDataURL("image/jpeg", 0.7).split(",")[1];
  })()`;

  /** Fantasma centrado en el lienzo, en coordenadas del mundo; devuelve los fotogramas hasta que se pinta. */
  async function injectGhost(p: Page, ref: string) {
    return p.eval<{ frames: number; rect: { x: number; y: number; w: number; h: number } } | null>(`(async () => {
      const world = document.querySelector("[data-jav-world]");
      // El envoltorio de la barra solo mide lo que la barra: el lienzo es su contenedor posicionado.
      const vp = ${BAR}?.parentElement?.offsetParent;
      if (!world || !vp) return null;
      const zoom = new DOMMatrix(getComputedStyle(world).transform).a || 1;
      const wr = world.getBoundingClientRect(), vr = vp.getBoundingClientRect();
      const sw = vr.width * 0.5, sh = sw * 900 / 1440;
      const sx = vr.left + (vr.width - sw) / 2, sy = vr.top + Math.max(120, (vr.height - sh) / 2);
      const rect = { x: Math.round((sx - wr.left) / zoom), y: Math.round((sy - wr.top) / zoom), w: Math.round(sw / zoom), h: Math.round(sh / zoom) };
      const data = ${GHOST_JPEG};
      window.__javInject({ type: "capture:ghost", ref: ${JSON.stringify(ref)}, ...rect, data });
      let frames = 0;
      return await new Promise((done) => {
        const tick = () => { frames++; if (document.querySelector("[data-jav-capture-ghost] img")) done({ frames, rect }); else if (frames > 30) done({ frames: -1, rect }); else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
    })()`);
  }

  /** Ancho del lienzo (el contenedor de la barra); ajusta el viewport hasta acercarse a `target`. */
  async function canvasTo(p: Page, target: number) {
    let vw = await p.eval<number>(`window.innerWidth`);
    for (let i = 0; i < 4; i++) {
      const w = await p.eval<number>(`${BAR}?.parentElement.getBoundingClientRect().width ?? 0`);
      if (Math.abs(w - target) <= 2) return w;
      vw = Math.max(360, Math.round(vw + (target - w)));
      await p.viewport(vw, 1000);
      await p.wait(300);
    }
    return p.eval<number>(`${BAR}?.parentElement.getBoundingClientRect().width ?? 0`);
  }


  // ── Vista integrada (F4-T7) ──
  type Rect = { x: number; y: number; w: number; h: number };
  const sameRect = (a: Rect, b: Rect) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
  /** Último `capture:viewRect` que mandó el editor (tragado por el gancho). */
  const lastRect = async (p: Page): Promise<Rect | null> => {
    const r = (await log(p)).sent.filter((m) => m.type === "capture:viewRect").at(-1);
    return r ? { x: r.x ?? NaN, y: r.y ?? NaN, w: r.w ?? NaN, h: r.h ?? NaN } : null;
  };
  /** `capture:state` abierto con la vista integrada y los campos que se pasen. */
  const injectView = (p: Page, extra: Record<string, unknown>) =>
    inject(p, { type: "capture:state", state: "open", url: SHORT_URL, blocked: null, source: "desktop", embedded: true, canBack: false, canForward: false, picked: false, devtools: false, ...extra });
  const clickLabel = (p: Page, label: string) => clickBarButton(p, label);

  async function openEmbedded(p: Page, name: string) {
    await openBar(p, name, null);
    const ok = await until(p, `${BAR}?.hasAttribute("data-capture-embedded") && !!document.querySelector("[data-capture-view]")`, 3000);
    expect(name, ok, "la barra no pasó a la vista integrada (o no apareció la zona)");
    // Un fotograma para que la zona publique su rectángulo.
    await p.wait(250);
  }

  const slotInfo = (p: Page) =>
    p.eval<{ label: string | null; width: number; area: Rect; rightOfCanvas: boolean; canvasWidth: number } | null>(`(() => {
      const s = document.querySelector("[data-capture-view]");
      const a = s?.querySelector("[data-capture-view-area]");
      const main = document.querySelector("main");
      if (!s || !a || !main) return null;
      const r = s.getBoundingClientRect(), ar = a.getBoundingClientRect(), m = main.getBoundingClientRect();
      return { label: s.getAttribute("aria-label"), width: Math.round(r.width), area: { x: Math.round(ar.left), y: Math.round(ar.top), w: Math.round(ar.width), h: Math.round(ar.height) }, rightOfCanvas: r.left >= m.right - 0.5, canvasWidth: Math.round(m.width) };
    })()`);

  const embeddedInfo = (p: Page) =>
    p.eval<{
      layout: string | null;
      rows: number;
      canvas: number;
      address: string | null;
      addressLabel: string | null;
      addressWidth: number;
      invalid: string | null;
      folderText: string | null;
      buttons: { label: string | null; disabled: string | null; tip: string | null; pressed: string | null }[];
      overflow: boolean;
      captureCut: boolean;
    } | null>(`(() => {
      const g = ${BAR};
      if (!g) return null;
      const r = g.getBoundingClientRect(), c = g.parentElement.getBoundingClientRect();
      const input = g.querySelector("[data-capture-address]");
      const cap = g.querySelector("[data-capture-primary]");
      const folder = g.querySelector('button[aria-label^="Abrir carpeta…"]');
      return {
        layout: g.getAttribute("data-capture-embedded"),
        // «Importar página entera» (M4) es una franja propia bajo las filas de controles: no cuenta como fila del panel.
        rows: [...g.children].filter((x) => x.matches("div.flex:not([data-capture-page])") && x.querySelector("button")).length,
        canvas: Math.round(c.width),
        address: input?.value ?? null,
        addressLabel: input?.getAttribute("aria-label") ?? null,
        addressWidth: Math.round(input?.getBoundingClientRect().width ?? 0),
        invalid: input?.getAttribute("aria-invalid") ?? null,
        folderText: folder?.querySelector("span")?.textContent.trim() || null,
        buttons: [...g.querySelectorAll("button")].filter((b) => !b.closest('[role="radiogroup"]')).map((b) => ({ label: b.getAttribute("aria-label"), disabled: b.getAttribute("aria-disabled"), tip: b.getAttribute("data-tip"), pressed: b.getAttribute("aria-pressed") })),
        overflow: [...g.querySelectorAll("*")].filter((e) => !e.closest(".sr-only, nav ol")).some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 0.5 || b.left < r.left - 0.5); }) || r.right > c.right + 0.5 || r.left < c.left - 0.5,
        captureCut: !cap || cap.scrollWidth > cap.clientWidth + 0.5 || cap.getBoundingClientRect().width < 60,
      };
    })()`);

  /** Escribe en «Dirección» (enfocar selecciona todo: el texto nuevo lo sustituye). */
  async function typeAddress(p: Page, text: string) {
    await p.eval(`(() => { const i = ${BAR}?.querySelector("[data-capture-address]"); if (!i) return false; i.focus(); i.select(); return true; })()`);
    await p.send("Input.insertText", { text });
    await p.wait(150);
  }

  async function pickMenuItem(p: Page, trigger: string, label: string) {
    await p.eval(`(() => { const el = ${trigger}; if (!el) return false; ${CLICK} return true; })()`);
    await p.wait(250);
    await p.eval(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!el) return false; ${CLICK} return true; })()`);
    await p.wait(200);
  }

  async function openOptions(p: Page) {
    await p.eval(`(() => { const el = ${BAR}?.querySelector('button[aria-label="Opciones de captura"]'); if (!el) return false; el.focus(); ${CLICK} return true; })()`);
    return until(p, `!!document.querySelector('[role="menu"][aria-label="Opciones de captura"]')`, 1500);
  }

  const barState = (
    name: string,
    about: string,
    run: (p: Page, NAME: string) => Promise<void>,
    cleanup?: (p: Page) => Promise<void>,
    /** Tras cerrar la barra (vuelve el viewport, borra anchos recordados). */
    finish?: (p: Page) => Promise<void>,
  ): Record<string, S8State> => ({
    [name]: {
      about,
      timeout: 90_000,
      run: async (p) => {
        await run(p, name);
        await noServer(p, name);
      },
      after: async (p) => {
        await lightShot(p, name);
        await cleanup?.(p);
        await noServer(p, name);
        await end(p);
        await finish?.(p);
      },
    },
  });

  return {
    ...barState("capture-bar-idle", "Spec 066 · barra con página abierta: URL, «Lo visible»/«Página entera», «Al instante», «Capturar» habilitado con foco visible, X con Escape; sin ningún capture:* en el servidor", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      const b = await bar(p);
      expect(NAME, !!b, "sin barra");
      if (!b) return;
      expect(NAME, b.status === SHORT_URL && b.tip === SHORT_URL, `estado: «${b.status}» tip ${b.tip}`);
      expect(NAME, b.region.join("|") === "Lo visible|Página entera" && b.regionChecked === "viewport", `región: ${JSON.stringify(b.region)} ${b.regionChecked}`);
      expect(NAME, b.delay === "Retardo: Al instante", `retardo: ${b.delay}`);
      const cap = b.buttons.find((x) => x.text === "Capturar");
      expect(NAME, !!cap && cap.disabled === null && cap.tip === null, `«Capturar»: ${JSON.stringify(cap)}`);
      const x = b.buttons.find((x) => x.label === "Cerrar navegador de captura");
      expect(NAME, x?.keys === "Escape" && x.tip === "Cerrar navegador de captura", `X: ${JSON.stringify(x)}`);
      expect(NAME, !b.overflow && b.anim === "jav-fade-in", `desborde ${b.overflow}, animación ${b.anim}`);
      const sent = (await log(p)).sent.map((m) => m.type);
      expect(NAME, sent.join(",") === "capture:open", `enviados (tragados): ${JSON.stringify(sent)}`);
      const focus = await p.eval<{ visible: boolean; ring: string }>(`(() => { const el = [...${BAR}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Capturar"); el.focus({ focusVisible: true }); const s = getComputedStyle(el); return { visible: el.matches(":focus-visible"), ring: s.outlineStyle !== "none" && s.outlineWidth !== "0px" ? "outline " + s.outlineWidth : s.boxShadow }; })()`);
      expect(NAME, focus.visible && focus.ring !== "none" && focus.ring !== "", `foco visible en «Capturar»: ${JSON.stringify(focus)}`);
      notes[NAME] = `estado «${b.status}» · foco ${focus.ring}`;
    }),

    ...barState("capture-bar-opening", "Spec 066 · abriendo: spinner + «Abriendo el navegador…», «Capturar» aria-disabled con el mismo motivo", async (p, NAME) => {
      await begin(p, { open: "hold" });
      await openBar(p, NAME, null);
      await p.wait(200);
      const b = await bar(p);
      expect(NAME, b?.status === "Abriendo el navegador…", `estado: «${b?.status}»`);
      const cap = b?.buttons.find((x) => x.text === "Capturar");
      expect(NAME, cap?.disabled === "true" && cap.tip === "Abriendo el navegador…", `«Capturar»: ${JSON.stringify(cap)}`);
      expect(NAME, await p.eval<boolean>(`!!${BAR}?.querySelector("svg.animate-spin")`), "sin spinner");
    }),

    ...barState("capture-bar-nopage", "Spec 066 · navegador abierto sin página: «Sin página abierta» y «Capturar» aria-disabled «Abre una página en el navegador de captura»", async (p, NAME) => {
      await begin(p, { url: null });
      await openBar(p, NAME);
      const b = await bar(p);
      expect(NAME, b?.status === "Sin página abierta", `estado: «${b?.status}»`);
      const cap = b?.buttons.find((x) => x.text === "Capturar");
      expect(NAME, cap?.disabled === "true" && cap.tip === "Abre una página en el navegador de captura", `«Capturar»: ${JSON.stringify(cap)}`);
      // Atenuado al 60 % (no 40): el texto sigue legible (≥ 4,5:1 en ambos temas).
      const op = await p.eval<string>(`(() => { const b = ${BAR}?.querySelector("[data-capture-primary]"); return b ? getComputedStyle(b).opacity : ""; })()`);
      expect(NAME, Math.abs(Number(op) - 0.6) < 0.01, `opacidad de «Capturar» deshabilitado: ${op}`);
      await clickBarButton(p, "Capturar");
      await p.wait(200);
      const sent = (await log(p)).sent.map((m) => m.type);
      expect(NAME, !sent.includes("capture:take"), `«Capturar» deshabilitado mandó: ${JSON.stringify(sent)}`);
    }),

    ...barState(
      "capture-bar-countdown",
      "Spec 066 · «En 3 s» + «Capturar»: host truncable + «Capturando en 2…» sin cortar (shrink-0), «Cancelar», controles en curso y aria-live anunciado una vez",
      async (p, NAME) => {
        await begin(p, {});
        await openBar(p, NAME);
        await setDelay(p, "En 3 s");
        const ref = await take(p, NAME);
        const sent = (await log(p)).sent.find((m) => m.type === "capture:take");
        expect(NAME, sent?.delayMs === 3000 && sent.region === "viewport", `capture:take: ${JSON.stringify(sent)}`);
        await until(p, `${BAR}?.querySelector('[role="status"][aria-live="polite"]')?.textContent.trim() === "Capturando en 3…"`, 1500);
        const live = (await bar(p))?.live;
        await inject(p, { type: "capture:countdown", ref, seconds: 2 });
        await p.wait(200);
        const b = await bar(p);
        // El contador va aparte y nunca se corta; lo truncable es el host.
        expect(NAME, b?.counter?.text === "Capturando en 2…" && !b.counter.cut, `contador: ${JSON.stringify(b?.counter)}`);
        expect(NAME, b?.status === SHORT_URL && b.tip === `${SHORT_URL} · Capturando en 2…`, `estado: «${b?.status}» tip «${b?.tip}»`);
        expect(NAME, !b?.overflow, "desborde en la cuenta atrás");
        expect(NAME, live === "Capturando en 3…" && b?.live === "Capturando en 3…", `aria-live: «${live}» → «${b?.live}»`);
        expect(NAME, !!b?.buttons.some((x) => x.text === "Cancelar") && b.buttons.find((x) => x.text === "Capturar")?.disabled === "true", `botones: ${JSON.stringify(b?.buttons)}`);
        expect(NAME, b?.delay === "Retardo: En 3 s", `retardo: ${b?.delay}`);
      },
      async (p) => {
        await clickBarButton(p, "Cancelar");
        await p.wait(150);
        await setDelay(p, "Al instante");
      },
    ),

    ...barState("capture-bar-running", "Spec 066 · capturando: «Capturando…» deshabilitado, «Cancelar», pie con spinner «Convirtiendo…»; `-reduced` con movimiento reducido: la barra sin animación y el spinner girando", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      const ref = await take(p, NAME);
      await inject(p, { type: "capture:progress", ref, step: "convert" });
      await p.wait(1200);
      const b = await bar(p);
      const cap = b?.buttons.find((x) => x.text === "Capturando…");
      expect(NAME, cap?.disabled === "true", `«Capturando…»: ${JSON.stringify(cap)}`);
      // En curso no se atenúa: superficie de campo, texto fg y spinner dentro del botón.
      const look = await p.eval<{ op: string; spin: boolean } | null>(`(() => { const b = [...(${BAR}?.querySelectorAll("button") ?? [])].find((x) => x.textContent.trim() === "Capturando…"); return b ? { op: getComputedStyle(b).opacity, spin: !!b.querySelector("svg.animate-spin") } : null; })()`);
      expect(NAME, look?.op === "1" && look.spin, `aspecto de «Capturando…»: ${JSON.stringify(look)}`);
      expect(NAME, !!b?.buttons.some((x) => x.text === "Cancelar"), "sin «Cancelar»");
      expect(NAME, /^Convirtiendo…( · \d+ s)?$/.test(b?.footer ?? ""), `pie: «${b?.footer}»`);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await p.wait(200);
      const m = await p.eval<{ bar: string; spin: string }>(`(() => ({ bar: getComputedStyle(${BAR}).animationName, spin: getComputedStyle(${BAR}.querySelector(".border-t svg")).animationName }))()`);
      expect(NAME, m.bar === "none" && m.spin !== "none", `movimiento reducido: ${JSON.stringify(m)}`);
      await shotAs(p, `${NAME}-reduced`);
      await p.send("Emulation.setEmulatedMedia", { features: [] });
      notes[NAME] = `pie «${b?.footer}» · reducido ${JSON.stringify(m)}`;
    }),

    ...barState("capture-ghost", "Spec 066 · fantasma: capture:ghost tras «Capturar» se pinta en ≤ 2 fotogramas, imagen al 60 %, borde discontinuo de acento, «Capturando…», sin puntero y fuera del mundo exportable", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      const ref = await take(p, NAME);
      await inject(p, { type: "capture:progress", ref, step: "convert" });
      const g = await injectGhost(p, ref);
      expect(NAME, !!g && g.frames > 0 && g.frames <= 2, `fotogramas hasta pintar el fantasma: ${JSON.stringify(g)}`);
      await p.wait(300);
      const s = await p.eval<{ pe: string; border: string; opacity: string; label: string; inWorld: boolean; w: number; loaded: boolean } | null>(`(() => { const el = document.querySelector("[data-jav-capture-ghost]"); if (!el) return null; const img = el.querySelector("img"); const cs = getComputedStyle(el); return { pe: cs.pointerEvents, border: cs.borderTopStyle, opacity: getComputedStyle(img).opacity, label: el.querySelector("span")?.textContent.trim() ?? "", inWorld: !!el.closest("[data-jav-world]"), w: el.getBoundingClientRect().width, loaded: img.complete && img.naturalWidth > 0 }; })()`);
      expect(NAME, !!s && s.pe === "none" && s.border === "dashed" && s.opacity === "0.6" && s.label === "Capturando…" && !s.inWorld && s.loaded, `fantasma: ${JSON.stringify(s)}`);
      notes[NAME] = `${g?.frames} fotogramas · ${JSON.stringify(s)}`;
    }),

    ...barState("capture-bar-error", "Spec 066 · capture:done con error: bloque role=alert con el texto fijo y reintento explícito de la página entera", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      await p.eval(`(() => { const el = ${BAR}?.querySelector('[role="radio"][data-value="page"]'); if (!el) return false; ${CLICK} return true; })()`);
      await p.wait(200);
      const ref = await take(p, NAME);
      await inject(p, { type: "capture:done", ref, ok: false, code: "pageTooBig", error: "texto del servidor que no debe verse" });
      await p.wait(250);
      const b = await bar(p);
      expect(NAME, b?.alert === "La página es demasiado grande para capturarla entera; captura lo visible.", `alerta: «${b?.alert}»`);
      expect(NAME, b?.buttons.find((x) => x.text === "Reintentar · Página entera")?.disabled === null, "No se ofreció reintentar la página entera");
      const lines = await p.eval<number>(`(() => { const a = ${BAR}.querySelector('[role="alert"]'); return Math.round(a.getBoundingClientRect().height / parseFloat(getComputedStyle(a).lineHeight)); })()`);
      expect(NAME, lines <= 2 && !b?.overflow, `líneas ${lines}, desborde ${b?.overflow}`);
    }, async (p) => {
      await p.eval(`(() => { const el = ${BAR}?.querySelector('[role="radio"][data-value="viewport"]'); if (!el) return false; ${CLICK} return true; })()`);
    }),

    ...barState("capture-page-partial", "M4 · página disponible en parte: la propuesta recibe el foco al sustituir a «Importar página entera», Tab recorre paneles/importar/cancelar, Esc cancela y devuelve el foco, caducar y vista cambiada se explican distinto, aceptar y cancelar manda decide/cancel; sin capture:* real", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      await p.eval(`(() => { const el = ${BAR}?.querySelector('[role="radio"][data-value="page"]'); if (!el) return false; ${CLICK} return true; })()`);
      await p.wait(200);
      const coverage = { reasons: ["panes", "images"], start: 0, end: 900, extent: 3200, steps: 4, pendingImages: 0, missingImages: 2, panes: [{ w: 420, h: 640, extent: 2400 }] };
      const ID = "c".repeat(32);
      const ACTIVE = `(() => { const a = document.activeElement; return a ? { tag: a.tagName, text: (a.textContent || "").trim().slice(0, 40), proposal: a.hasAttribute("data-capture-proposal"), primary: a.hasAttribute("data-capture-primary"), cancel: a.hasAttribute("data-capture-cancel") } : null; })()`;
      type Active = { tag: string; text: string; proposal: boolean; primary: boolean; cancel: boolean } | null;
      const requestProposal = async (id: string, decisionMs: number) => {
        await p.eval(`(window.__javCaptureHeld.take = null, ${BAR}?.querySelector("[data-capture-primary]")?.focus(), true)`);
        // Tras un fallo con reintento el mismo botón se llama «Reintentar · Página entera».
        const clicked = (await clickBarButton(p, "Importar página entera")) || (await clickBarButton(p, "Reintentar · Página entera"));
        expect(NAME, clicked, "no encontré «Importar página entera» ni «Reintentar · Página entera»");
        await until(p, `!!window.__javCaptureHeld?.take`, 2000);
        const ref = await held(p, "take");
        expect(NAME, !!ref, "«Importar página entera» no mandó capture:take");
        await inject(p, { type: "capture:done", ref, ok: true, proposal: { id, decisionMs, coverage } });
        expect(NAME, await until(p, `!!document.querySelector("[data-capture-proposal]")`, 2000), "no apareció la propuesta de página parcial");
        return ref ?? "";
      };

      // 1 · La propuesta toma el foco del botón que sustituye y se puede recorrer con Tab.
      await requestProposal(ID, 120_000);
      await p.wait(150);
      let a = await p.eval<Active>(ACTIVE);
      expect(NAME, !!a?.proposal, `el foco no pasó a la propuesta: ${JSON.stringify(a)}`);
      const info = await p.eval<{ name: string | null; desc: string; buttons: string[]; primaryButtons: number; clock: string }>(`(() => { const s = document.querySelector("[data-capture-proposal]"); const d = document.getElementById(s.getAttribute("aria-describedby")); const t = document.getElementById(s.getAttribute("aria-labelledby")); return { name: t?.textContent.trim() ?? null, desc: d?.textContent.trim() ?? "", buttons: [...s.querySelectorAll("button")].map((b) => b.textContent.trim()), primaryButtons: ${BAR}.querySelectorAll("[data-capture-primary]").length, clock: [...s.querySelectorAll("p")].map((x) => x.textContent).find((x) => /para decidir/.test(x)) ?? "" }; })()`);
      expect(NAME, info.name === "Página disponible en parte" && /paneles con desplazamiento/.test(info.desc) && /Imágenes faltantes 2/.test(info.desc), `nombre/descripción: ${JSON.stringify(info)}`);
      expect(NAME, info.buttons.join("|") === "Panel 1 · 420×640 · 2400 px|Importar contenido disponible|Cancelar" && info.primaryButtons === 0, `botones: ${JSON.stringify(info)}`);
      expect(NAME, /^[0-2]:\d\d para decidir\. Esc cancela\.$/.test(info.clock), `reloj: «${info.clock}»`);
      await p.key("Tab", "Tab", 9);
      a = await p.eval<Active>(ACTIVE);
      expect(NAME, a?.tag === "BUTTON" && a.text.startsWith("Panel 1"), `Tab no llegó al primer panel: ${JSON.stringify(a)}`);
      // Pulsar «Panel 1» (el foco ya está en él) manda la toma de ese panel, no una captura nueva de la página.
      await p.eval(`(() => { const el = document.activeElement; if (!el) return false; ${CLICK} return true; })()`);
      await p.wait(150);
      let sent = (await log(p)).sent.filter((m) => m.type === "capture:take");
      expect(NAME, sent.length === 2 && sent[1]!.pane === 0 && sent[1]!.proposalId === ID && sent[1]!.region === "page", `toma del panel: ${JSON.stringify(sent)}`);
      expect(NAME, !(await p.eval<boolean>(`!!document.querySelector("[data-capture-proposal]")`)), "la propuesta sigue tras elegir panel");
      a = await p.eval<Active>(ACTIVE);
      expect(NAME, !!a?.cancel, `al elegir panel el foco debe quedar en «Cancelar» (importación en curso): ${JSON.stringify(a)}`);
      // La toma del panel acaba con tiempo agotado: mensaje propio (ni cancelación ni vista cambiada) y reintento.
      await inject(p, { type: "capture:done", ref: await held(p, "take"), ok: false, code: "timeout" });
      await p.wait(250);
      let b = await bar(p);
      expect(NAME, /tardó demasiado/.test(b?.alert ?? "") && !!b?.buttons.some((x) => x.text === "Reintentar · Página entera"), `timeout: ${JSON.stringify(b?.alert)} ${JSON.stringify(b?.buttons.map((x) => x.text))}`);

      // 2 · Escape cancela la propuesta, sin mensaje de error, y el foco vuelve al botón principal.
      await requestProposal(ID, 120_000);
      await p.key("Escape", "Escape", 27);
      await p.wait(250);
      sent = (await log(p)).sent.filter((m) => m.type === "capture:decide");
      expect(NAME, sent.length >= 1 && sent.at(-1)!.accept === false && sent.at(-1)!.id === ID, `decide por Escape: ${JSON.stringify(sent)}`);
      b = await bar(p);
      a = await p.eval<Active>(ACTIVE);
      expect(NAME, !!b && !b.alert && !(await p.eval<boolean>(`!!document.querySelector("[data-capture-proposal]")`)), `tras Escape: alerta «${b?.alert}»`);
      expect(NAME, !!a?.primary, `el foco no volvió al botón principal tras Escape: ${JSON.stringify(a)}`);

      // 3 · Caducar el plazo: tiempo agotado, no «vista cambiada», con reintento y el foco recogido.
      await requestProposal(ID, 1400);
      await until(p, `!document.querySelector("[data-capture-proposal]")`, 4000);
      await p.wait(250);
      b = await bar(p);
      a = await p.eval<Active>(ACTIVE);
      expect(NAME, /tiempo para decidir terminó/.test(b?.alert ?? "") && !!b?.buttons.some((x) => x.text === "Reintentar · Página entera"), `caducidad: ${JSON.stringify(b?.alert)}`);
      expect(NAME, !!a?.primary, `el foco no volvió al botón principal al caducar: ${JSON.stringify(a)}`);

      // 4 · El servidor la cierra por vista/destino cambiado: mensaje de cambio, sin reintento a ciegas.
      await requestProposal(ID, 120_000);
      await inject(p, { type: "capture:proposalClosed", id: ID, reason: "stale" });
      await p.wait(250);
      b = await bar(p);
      expect(NAME, /origen o el destino cambió/.test(b?.alert ?? "") && !b?.buttons.some((x) => x.text.startsWith("Reintentar")), `vista cambiada: ${JSON.stringify(b?.alert)} ${JSON.stringify(b?.buttons.map((x) => x.text))}`);

      // 5 · Aceptar manda decide y, mientras importa, Escape lo cancela sin error.
      await requestProposal(ID, 120_000);
      expect(NAME, await clickBarButton(p, "Importar contenido disponible"), "no encontré «Importar contenido disponible»");
      await p.wait(250);
      sent = (await log(p)).sent.filter((m) => m.type === "capture:decide");
      expect(NAME, sent.at(-1)?.accept === true && sent.at(-1)?.id === ID, `decide al aceptar: ${JSON.stringify(sent)}`);
      b = await bar(p);
      expect(NAME, !!b?.footer && /Cancelar/.test(b.buttons.map((x) => x.text).join("|")), `importando: ${JSON.stringify(b?.footer)}`);
      await p.key("Escape", "Escape", 27);
      await p.wait(300);
      b = await bar(p);
      expect(NAME, !!b && !b.alert && !b.footer && b.buttons.some((x) => x.text === "Importar página entera"), `cancelada la aceptación: alerta «${b?.alert}» pie «${b?.footer}»`);
      await requestProposal(ID, 120_000);
      notes[NAME] = "foco → propuesta, Tab → panel, Esc/caducidad/cierre del servidor restauran el foco y explican el motivo; aceptar y cancelar mandan decide/cancel";
    }, async (p) => {
      await p.eval(`(() => { const el = ${BAR}?.querySelector('[role="radio"][data-value="viewport"]'); if (!el) return false; ${CLICK} return true; })()`);
    }),

    ...barState("capture-bar-closed", "Spec 066 · el navegador se cerró (capture:state closed): «El navegador se cerró» + «Abrir de nuevo», sin región ni retardo; «Abrir de nuevo» vuelve a mandar capture:open", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      await inject(p, { type: "capture:state", state: "closed", url: null });
      await p.wait(200);
      const b = await bar(p);
      expect(NAME, b?.status === "El navegador se cerró", `estado: «${b?.status}»`);
      expect(NAME, !!b?.buttons.some((x) => x.text === "Abrir de nuevo") && b.region.length === 0 && b.delay === null, `controles: ${JSON.stringify(b)}`);
      // Con el navegador cerrado, «Abrir de nuevo» es el primario y «Capturar» no se muestra (§ Estados).
      expect(NAME, !b?.buttons.some((x) => x.text === "Capturar"), "«Capturar» visible con el navegador cerrado");
    }, async (p) => {
      await p.eval(`(window.__javCaptureLog.sent = [], true)`);
      await clickBarButton(p, "Abrir de nuevo");
      await until(p, `${BAR}?.querySelector('[data-tip] .truncate')?.textContent.trim() === ${JSON.stringify(SHORT_URL)}`, 2000);
      const sent = (await log(p)).sent.map((m) => m.type);
      expect("capture-bar-closed", sent.join(",") === "capture:open", `«Abrir de nuevo» mandó: ${JSON.stringify(sent)}`);
    }),

    ...barState("capture-bar-crashed", "Spec 066 · el navegador murió (capture:state crashed): texto de cierre inesperado + «Abrir de nuevo»", async (p, NAME) => {
      await begin(p, {});
      await openBar(p, NAME);
      await inject(p, { type: "capture:state", state: "crashed", url: null });
      await p.wait(200);
      const b = await bar(p);
      expect(NAME, b?.status === "El navegador de captura se cerró de forma inesperada.", `estado: «${b?.status}»`);
      expect(NAME, !!b?.buttons.some((x) => x.text === "Abrir de nuevo") && !b.overflow, `botones: ${JSON.stringify(b?.buttons)} desborde ${b?.overflow}`);
      expect(NAME, !b?.buttons.some((x) => x.text === "Capturar"), "«Capturar» visible con el navegador caído");
    }),

    ...barState(
      "capture-bar-offline",
      "Spec 066 · sin conexión: la barra baja bajo la banda y solo dice «Sin conexión» (la banda ya lo explica; la frase completa en data-tip), «Capturar» aria-disabled con el motivo completo",
      async (p, NAME) => {
        await begin(p, {});
        await openBar(p, NAME);
        const top0 = (await bar(p))?.rect.top ?? 0;
        await p.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await p.eval(`((window.__javSockets ?? []).filter((s) => s.readyState === 1).forEach((s) => s.close()), true)`);
        const off = await until(p, `${BAR}?.querySelector('[data-tip] .truncate')?.textContent.trim() === "Sin conexión"`, 4000);
        await p.wait(400);
        const b = await bar(p);
        expect(NAME, off && b?.tip === "Sin conexión con el servidor Jav", `estado: «${b?.status}» tip «${b?.tip}»`);
        const cap = b?.buttons.find((x) => x.text === "Capturar");
        expect(NAME, cap?.disabled === "true" && cap.tip === "Sin conexión con el servidor Jav", `«Capturar»: ${JSON.stringify(cap)}`);
        expect(NAME, (b?.rect.top ?? 0) >= top0 + 24, `la barra no bajó: ${top0} → ${b?.rect.top}`);
        // Sin captura en curso basta el estado: el error de conexión perdida solo sale si cortó una captura.
        expect(NAME, b?.alert === null, `alerta: «${b?.alert}»`);
      },
      async (p) => {
        await p.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        const back = await until(p, `(window.__javSockets ?? []).some((s) => s.readyState === 1)`, 8000);
        expect("capture-bar-offline", back, "el editor no volvió a conectar");
        await p.wait(500);
      },
    ),

    ...barState(
      "capture-bar-narrow-480",
      "Spec 066 · lienzo de 480 px: región y retardo como iconos con nombre accesible, sin desborde; `-320` a 320 px de lienzo sin salirse",
      async (p, NAME) => {
        await begin(p, {});
        await openBar(p, NAME);
        const w = await canvasTo(p, 480);
        await p.wait(200);
        const b = await bar(p);
        expect(NAME, Math.abs(w - 480) <= 2, `ancho de lienzo ${w}`);
        const icons = await p.eval<{ regionText: string; regionNames: string[]; delayText: string; delayIcon: boolean }>(`(() => { const g = ${BAR}; const radios = [...g.querySelectorAll('[role="radio"]')]; const d = g.querySelector('button[aria-label^="Retardo: "]'); return { regionText: radios.map((r) => r.textContent.trim()).join(""), regionNames: radios.map((r) => r.getAttribute("aria-label") ?? ""), delayText: d?.textContent.trim() ?? "", delayIcon: !!d?.querySelector("svg.lucide-timer") }; })()`);
        expect(NAME, icons.regionText === "" && icons.regionNames.join("|") === "Lo visible|Página entera" && icons.delayText === "" && icons.delayIcon, `modo estrecho: ${JSON.stringify(icons)}`);
        expect(NAME, !b?.overflow, `desborde a 480: ${JSON.stringify(b?.rect)} en ${JSON.stringify(b?.canvas)}`);
        notes[NAME] = `lienzo ${w} · barra ${b?.rect.width}`;
      },
      async (p) => {
        const NAME = "capture-bar-narrow-480";
        const w = await canvasTo(p, 320);
        await p.wait(200);
        const b = await bar(p);
        expect(NAME, !b?.overflow, `a ${w} px de lienzo la barra se sale: ${JSON.stringify(b?.rect)} en ${JSON.stringify(b?.canvas)}`);
        // < 400 px: región y retardo en el menú «Opciones de captura»; el estado conserva sitio y «Capturar» no encoge.
        const c = await p.eval<{ radios: number; delay: boolean; options: string | null; statusW: number; dotW: number; tip: string | null; capCut: boolean } | null>(`(() => { const g = ${BAR}; if (!g) return null; const o = g.querySelector('button[aria-label="Opciones de captura"]'); const st = g.firstElementChild.querySelector(':scope > span[data-tip]'); const dot = st?.querySelector('span[aria-hidden]'); const cap = [...g.querySelectorAll("button")].find((x) => x.textContent.trim() === "Capturar"); return { radios: g.querySelectorAll('[role="radio"]').length, delay: !!g.querySelector('button[aria-label^="Retardo: "]'), options: o?.getAttribute("data-tip") ?? null, statusW: st?.getBoundingClientRect().width ?? 0, dotW: dot?.getBoundingClientRect().width ?? 0, tip: st?.getAttribute("data-tip") ?? null, capCut: !cap || cap.scrollWidth > cap.clientWidth + 0.5 }; })()`);
        expect(NAME, !!c && c.radios === 0 && !c.delay && c.options === "Opciones de captura. Lo visible · Al instante", `menú de opciones a ${w}: ${JSON.stringify(c)}`);
        expect(NAME, !!c && c.statusW >= 60 && c.dotW >= 7 && c.tip === SHORT_URL && !c.capCut, `estado/«Capturar» a ${w}: ${JSON.stringify(c)}`);
        await shotAs(p, `${NAME}-320`);
        notes[NAME] += ` · a ${w}: barra ${b?.rect.width}`;
        await p.viewport();
      },
    ),

    ...barState("capture-bar-long-url", "Spec 066 · URL larga: cortada por el medio con «…» (host + final de la ruta), la completa en data-tip; sin desborde", async (p, NAME) => {
      await begin(p, { url: LONG_URL });
      await openBar(p, NAME);
      const b = await bar(p);
      expect(NAME, !!b && b.status.includes("…") && b.status.startsWith("tienda.ejemplo-de-comercio-muy-largo.com") && b.status.endsWith("roble") && b.status.length <= 56, `estado: «${b?.status}»`);
      expect(NAME, b?.tip === LONG_URL, `tip: ${b?.tip}`);
      expect(NAME, !b?.overflow, "desborde con URL larga");
    }),

    "capture-components": {
      about:
        "Spec 066 · F3-T7 · «Más opciones» (MoreHorizontal) con menuitemcheckbox «Agrupar repeticiones en componentes» encendido; apagarlo se recuerda y viaja como componentize:false; con él, el aviso de éxito dice « · 600 repeticiones como componentes» (`-toast`); en curso queda aria-disabled; menú abierto en la captura",
      timeout: 90_000,
      run: async (p) => {
        const NAME = "capture-components";
        await p.eval(`(localStorage.removeItem(${JSON.stringify(COMPONENTIZE_KEY)}), true)`);
        await begin(p, {});
        await openBar(p, NAME);
        const MORE = `${BAR}?.querySelector('button[aria-label="Más opciones"]')`;
        const ITEM = `document.querySelector('[role="menu"][aria-label="Más opciones"] [role="menuitemcheckbox"]')`;
        const openMore = async () => {
          await p.eval(`(() => { const el = ${MORE}; if (!el) return false; ${CLICK} return true; })()`);
          return until(p, `!!${ITEM}`, 1500);
        };
        const item = () =>
          p.eval<{ checked: string | null; text: string; desc: string | null; disabled: string | null; tip: string | null } | null>(
            `(() => { const el = ${ITEM}; return el ? { checked: el.getAttribute("aria-checked"), text: el.querySelector("span span")?.textContent.trim() ?? "", desc: el.getAttribute("aria-description"), disabled: el.getAttribute("aria-disabled"), tip: el.getAttribute("data-tip") } : null; })()`,
          );
        const trigger = await p.eval<{ tip: string | null; icon: boolean; haspopup: string | null } | null>(`(() => { const el = ${MORE}; return el ? { tip: el.getAttribute("data-tip"), icon: !!el.querySelector("svg.lucide-ellipsis, svg.lucide-more-horizontal"), haspopup: el.getAttribute("aria-haspopup") } : null; })()`);
        expect(NAME, trigger?.tip === "Más opciones. Agrupa repeticiones" && trigger.icon, `disparador: ${JSON.stringify(trigger)}`);

        // Encendido por defecto.
        expect(NAME, await openMore(), "«Más opciones» no abrió su menú");
        let it = await item();
        expect(NAME, it?.checked === "true" && it.text === "Agrupar repeticiones en componentes" && !!it.desc && it.disabled === null, `opción: ${JSON.stringify(it)}`);

        // Apagar: cierra el menú, se recuerda y la siguiente captura lo manda.
        await p.eval(`(() => { const el = ${ITEM}; if (!el) return false; ${CLICK} return true; })()`);
        await p.wait(250);
        const offTip = await p.eval<string | null>(`${MORE}?.getAttribute("data-tip") ?? null`);
        const stored = await p.eval<string | null>(`localStorage.getItem(${JSON.stringify(COMPONENTIZE_KEY)})`);
        expect(NAME, offTip === "Más opciones. Sin agrupar repeticiones" && stored === "0", `apagado: tip «${offTip}», guardado ${stored}`);
        let ref = await take(p, NAME);
        let sent = (await log(p)).sent.filter((m) => m.type === "capture:take").at(-1);
        expect(NAME, sent?.componentize === false, `capture:take apagado: ${JSON.stringify(sent)}`);

        // En curso: la opción queda aria-disabled con el motivo y no cambia nada.
        expect(NAME, await openMore(), "«Más opciones» no abrió en curso");
        it = await item();
        expect(NAME, it?.disabled === "true" && it.tip === "Ya hay una captura en curso; espera a que termine." && it.checked === "false", `en curso: ${JSON.stringify(it)}`);
        await p.eval(`(() => { const el = ${ITEM}; if (!el) return false; ${CLICK} return true; })()`);
        await p.wait(150);
        it = await item();
        expect(NAME, it?.checked === "false", `en curso cambió: ${JSON.stringify(it)}`);
        await p.key("Escape", "Escape", 27);
        await p.wait(200);
        await inject(p, { type: "capture:done", ref, ok: false, code: "canceled" });
        await clickBarButton(p, "Cancelar");
        await p.wait(250);

        // Encender de nuevo: la captura no manda la clave (ausente = predeterminado) y el aviso cuenta las repeticiones.
        expect(NAME, await openMore(), "«Más opciones» no volvió a abrir");
        await p.eval(`(() => { const el = ${ITEM}; if (!el) return false; ${CLICK} return true; })()`);
        await p.wait(250);
        await p.eval(`(window.__javCaptureHeld.take = null, true)`);
        ref = await take(p, NAME);
        sent = (await log(p)).sent.filter((m) => m.type === "capture:take").at(-1);
        expect(NAME, !!sent && sent.componentize === undefined && (await p.eval<string | null>(`localStorage.getItem(${JSON.stringify(COMPONENTIZE_KEY)})`)) === "1", `capture:take encendido: ${JSON.stringify(sent)}`);
        await inject(p, {
          type: "capture:done",
          ref,
          ok: true,
          id: "captura-qa",
          name: "brisa-cafe.com · Captura 1440×900",
          origin: "brisa-cafe.com",
          nodes: 1834,
          texts: 640,
          images: 12,
          warnings: ["600 repeticiones se agruparon como componentes."],
          components: 600,
        });
        const toast = "Captura creada: «brisa-cafe.com · Captura 1440×900» · 1834 capas · 600 repeticiones como componentes";
        const shown = await until(p, `[...document.querySelectorAll('[role="region"][aria-label="Avisos"] *')].some((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(toast)})`, 2000);
        expect(NAME, shown, "el aviso de éxito no dice las repeticiones (o cuenta el aviso dos veces)");
        await p.move(4, 4);
        await p.wait(250);
        await shotAs(p, `${NAME}-toast`);

        // Para la captura principal: el menú abierto con la opción encendida.
        await p.wait(300);
        expect(NAME, await openMore(), "«Más opciones» no abrió para la captura");
        it = await item();
        expect(NAME, it?.checked === "true" && it.disabled === null, `opción final: ${JSON.stringify(it)}`);
        const box = await p.eval<{ menu: { left: number; right: number; top: number; bottom: number }; vw: number; cut: boolean } | null>(`(() => { const m = document.querySelector('[role="menu"][aria-label="Más opciones"]'); if (!m) return null; const r = m.getBoundingClientRect(); const spans = [...m.querySelectorAll("span")]; return { menu: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, vw: innerWidth, cut: spans.some((s) => s.scrollWidth > s.clientWidth + 0.5) }; })()`);
        expect(NAME, !!box && box.menu.left >= 0 && box.menu.right <= box.vw && !box.cut, `menú: ${JSON.stringify(box)}`);
        await noServer(p, NAME);
        notes[NAME] = `disparador ${JSON.stringify(trigger)} · menú ${JSON.stringify(box?.menu)}`;
      },
      after: async (p) => {
        const NAME = "capture-components";
        await lightShot(p, NAME);
        await p.key("Escape", "Escape", 27);
        await p.wait(200);
        await p.eval(`(localStorage.removeItem(${JSON.stringify(COMPONENTIZE_KEY)}), true)`);
        await noServer(p, NAME);
        await end(p);
      },
    },

    // ── Spec 066 · F4-T7 · vista integrada del escritorio (sin Electron: `capture:state` con `embedded` inyectado) ──

    ...barState(
      "capture-embedded",
      "Spec 066 · F4-T7 · vista integrada: zona a la izquierda del lienzo que publica su rectángulo (capture:viewRect), Atrás/Adelante/Recargar con motivo, «Dirección» (puerto de Jav rechazado con el texto de 025, Esc descarta, Enter navega), «Dispositivo» Tablet · 768 tras confirmarlo, «Abrir carpeta…» con el nombre; a 2100 px (iconos), `-full` a 2640 (con texto) y `-devtools`",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true, canBack: true, canForward: false });
        await openEmbedded(p, NAME);
        const slot = await slotInfo(p);
        expect(NAME, !!slot && slot.label === "Vista del navegador de captura" && slot.width === 720 && slot.rightOfCanvas, `zona: ${JSON.stringify(slot)}`);
        const sentRect = await lastRect(p);
        expect(NAME, !!slot && !!sentRect && sentRect.w > 0 && sameRect(sentRect, slot.area), `capture:viewRect ${JSON.stringify(sentRect)} frente a la zona ${JSON.stringify(slot?.area)}`);
        const e = await embeddedInfo(p);
        expect(NAME, e?.layout === "docked" && e.rows === 2, `disposición: ${e?.layout} · filas ${e?.rows} (panel ${e?.canvas})`);
        expect(NAME, e?.address === SHORT_URL && e.addressLabel === "Dirección", `dirección: ${JSON.stringify(e)}`);
        const nav = (label: string) => e?.buttons.find((b) => b.label === label);
        expect(NAME, nav("Atrás")?.disabled === null && nav("Atrás")?.tip === "Atrás", `Atrás: ${JSON.stringify(nav("Atrás"))}`);
        expect(NAME, nav("Adelante")?.disabled === "true" && nav("Adelante")?.tip === "Adelante. No hay página siguiente", `Adelante: ${JSON.stringify(nav("Adelante"))}`);
        expect(NAME, nav("Recargar")?.disabled === null, `Recargar: ${JSON.stringify(nav("Recargar"))}`);
        expect(NAME, nav("Elegir elemento")?.pressed === "false" && !!nav("Opciones de captura"), `elegir/opciones: ${JSON.stringify(e?.buttons)}`);
        // Sin elemento elegido no hay ruta: el botón «Elegir» basta (la línea de ayuda se quitó por ruido).
        expect(NAME, nav("Ampliar navegador")?.pressed === "false", `ampliar: ${JSON.stringify(nav("Ampliar navegador"))}`);
        expect(NAME, !!e && !e.overflow && !e.captureCut, `desborde ${e?.overflow} · «Capturar» cortado ${e?.captureCut}`);

        // «Adelante» bloqueado no manda nada; «Atrás» sí (capture:nav back).
        await clickLabel(p, "Adelante");
        await clickLabel(p, "Atrás");
        await p.wait(250);
        const navs = (await log(p)).sent.filter((m) => m.type === "capture:nav").map((m) => m.op);
        expect(NAME, JSON.stringify(navs) === '["back"]', `capture:nav: ${JSON.stringify(navs)}`);

        // «Dirección»: un puerto de Jav en local se rechaza sin mandar nada; Esc descarta el borrador sin cerrar la barra.
        await typeAddress(p, "localhost:" + await p.eval<string>("location.port"));
        await p.key("Enter", "Enter", 13);
        await p.wait(200);
        const problem = await p.eval<{ alert: string | null; invalid: string | null; described: boolean }>(`(() => { const i = ${BAR}?.querySelector("[data-capture-address]"); const a = document.getElementById(i?.getAttribute("aria-describedby") ?? ""); return { alert: a?.getAttribute("role") === "alert" ? a.textContent.trim() : null, invalid: i?.getAttribute("aria-invalid") ?? null, described: !!a }; })()`);
        expect(NAME, !!problem.alert && problem.invalid === "true" && problem.described, `problema de la dirección: ${JSON.stringify(problem)}`);
        await p.key("Escape", "Escape", 27);
        await p.wait(200);
        const afterEsc = await embeddedInfo(p);
        expect(NAME, afterEsc?.address === SHORT_URL && afterEsc.invalid === null, `Esc no descartó el borrador: ${JSON.stringify(afterEsc)}`);
        const sent = (await log(p)).sent.map((m) => m.type);
        expect(NAME, !sent.includes("capture:navigate") && !sent.includes("capture:close"), `la dirección rechazada o Esc mandaron: ${JSON.stringify(sent)}`);
        // El doble intercepta los envíos antes del servidor. No se abre ninguna app real de la persona.
        for (const [input, url] of [
          ["localhost:5173", "http://localhost:5173/"],
          ["127.0.0.1:4574", "http://127.0.0.1:4574/"],
          ["example.com/tienda", "https://example.com/tienda"],
        ] as const) {
          await typeAddress(p, input);
          await p.key("Enter", "Enter", 13);
          await p.wait(250);
          const navigate = (await log(p)).sent.filter((m) => m.type === "capture:navigate").at(-1);
          expect(NAME, navigate?.url === url, `capture:navigate para ${input}: ${JSON.stringify(navigate)}`);
        }

        // «Dispositivo» (en «Opciones de captura»): el check cambia cuando el servidor lo confirma (capture:deviceChanged).
        await pickMenuItem(p, `${BAR}?.querySelector('button[aria-label="Opciones de captura"]')`, "Tablet · 768");
        const device = await until(p, `(${BAR}?.querySelector('button[aria-label="Opciones de captura"]')?.getAttribute("data-tip") ?? "").includes("Tablet · 768")`, 2000);
        const sentDevice = (await log(p)).sent.filter((m) => m.type === "capture:device").map((m) => m.device);
        expect(NAME, device && JSON.stringify(sentDevice) === '["tablet"]', `dispositivo: ${device} · enviados ${JSON.stringify(sentDevice)}`);

        // «Abrir carpeta…» (en «Opciones de captura»): el menú enseña la carpeta abierta.
        expect(NAME, await openOptions(p), "«Opciones de captura» no abrió");
        await p.eval(`(() => { const el = [...document.querySelectorAll('[role="menu"][aria-label="Opciones de captura"] [role="menuitem"]')].find((b) => b.textContent.trim().startsWith("Abrir carpeta…")); if (!el) return false; ${CLICK} return true; })()`);
        await p.wait(250);
        expect(NAME, await openOptions(p), "«Opciones de captura» no volvió a abrir");
        const folder = await until(p, `[...document.querySelectorAll('[role="menu"][aria-label="Opciones de captura"] [role="menuitem"]')].some((b) => b.textContent.includes("landing-local"))`, 2000);
        expect(NAME, folder, "«Abrir carpeta…» no muestra la carpeta abierta");
        await p.key("Escape", "Escape", 27);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.move(4, 400);
        await p.wait(200);
        notes[NAME] = `zona ${slot?.width} px · rect ${JSON.stringify(sentRect)} · lienzo ${e?.canvas}`;
      },
      async (p) => {
        const NAME = "capture-embedded";
        // Con texto: lienzo ≥ 1160 px.
        await p.viewport(2640, 1000);
        await p.wait(300);
        const full = await embeddedInfo(p);
        expect(NAME, full?.layout === "docked" && !full.overflow && !full.captureCut, `ancha: ${JSON.stringify(full)}`);
        await shotAs(p, `${NAME}-full`);
        // DevTools abiertas: aviso fuera del rectángulo de la vista y «Capturar» bloqueado con el mismo texto.
        await p.viewport(2100, 1000);
        await injectView(p, { devtools: true, canBack: true });
        await p.wait(250);
        const dt = await p.eval<{ text: string; cap: { disabled: string | null; tip: string | null } | null; inArea: boolean }>(`(() => { const s = document.querySelector("[data-capture-view]"); const st = s?.querySelector(':scope > [role="status"]'); const area = s?.querySelector("[data-capture-view-area]")?.getBoundingClientRect(); const r = st?.getBoundingClientRect(); const b = ${BAR}?.querySelector("[data-capture-primary]"); return { text: st?.textContent.trim() ?? "", cap: b ? { disabled: b.getAttribute("aria-disabled"), tip: b.getAttribute("data-tip") } : null, inArea: !!(r && area && r.bottom > area.top) }; })()`);
        expect(NAME, dt.text === "Cierra las herramientas de desarrollo para capturar." && !dt.inArea && dt.cap?.disabled === "true" && dt.cap.tip === dt.text, `DevTools: ${JSON.stringify(dt)}`);
        await shotAs(p, `${NAME}-devtools`);
        await injectView(p, { devtools: false, canBack: true });
        await p.wait(200);
        await p.viewport(2100, 1000);
      },
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-embedded-narrow",
      "Spec 066 · F4-T7 · vista integrada con lienzo de 320 px (ventana de 1600): barra en dos filas (navegación arriba, captura abajo), opciones en «Opciones de captura» (con Dispositivo y «Abrir carpeta…»), «Capturar» sin encoger; `-560` en una fila con el menú; arrastrar el borde cambia el ancho y se recuerda",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport();
        await begin(p, { embedded: true });
        await openEmbedded(p, NAME);
        const e = await embeddedInfo(p);
        expect(NAME, e?.layout === "docked" && e.rows === 2, `disposición: ${JSON.stringify({ layout: e?.layout, rows: e?.rows, canvas: e?.canvas })}`);
        expect(NAME, !!e && !e.overflow && !e.captureCut && e.addressWidth >= 96, `desborde ${e?.overflow} · «Capturar» cortado ${e?.captureCut} · dirección ${e?.addressWidth}px`);
        const slot = await slotInfo(p);
        expect(NAME, !!slot && slot.canvasWidth >= 319, `el lienzo bajó de 320 px: ${JSON.stringify(slot)}`);
        expect(NAME, await openOptions(p), "«Opciones de captura» no abrió");
        const groups = await p.eval<string[]>(`[...document.querySelectorAll('[role="menu"][aria-label="Opciones de captura"] [role="group"]')].map((g) => g.getAttribute("aria-label") ?? "")`);
        const folderItem = await p.eval<boolean>(`[...document.querySelectorAll('[role="menu"][aria-label="Opciones de captura"] [role="menuitem"]')].some((b) => b.textContent.trim().startsWith("Abrir carpeta…"))`);
        expect(NAME, groups.join("|") === "Retardo|Dispositivo" && folderItem, `menú: ${JSON.stringify(groups)} carpeta ${folderItem}`);
        await p.key("Escape", "Escape", 27);
        await p.wait(250);
        expect(NAME, await p.eval<boolean>(`!!${BAR}`), "Esc en el menú cerró la barra");
        // Arrastrar el borde: el ancho cambia y se recuerda.
        const handle = await p.eval<{ x: number; y: number } | null>(`(() => { const h = document.querySelector('[data-capture-view] [role="separator"]'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (handle) {
          await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: handle.x, y: handle.y });
          await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: handle.x, y: handle.y, button: "left", clickCount: 1 });
          // El panel está a la derecha del lienzo: su borde izquierdo hacia la derecha lo estrecha.
          await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: handle.x + 200, y: handle.y, button: "left" });
          await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: handle.x + 200, y: handle.y, button: "left", clickCount: 1 });
          await p.wait(300);
        }
        const after = await slotInfo(p);
        const stored = await p.eval<string | null>(`localStorage.getItem(${JSON.stringify(SLOT_KEY)})`);
        expect(NAME, !!handle && !!after && !!slot && after.width < slot.width - 150 && stored === String(after.width), `arrastre: ${slot?.width} → ${after?.width}, guardado ${stored}`);
        const rect = await lastRect(p);
        expect(NAME, !!rect && !!after && sameRect(rect, after.area), `rect tras el arrastre: ${JSON.stringify(rect)} frente a ${JSON.stringify(after?.area)}`);
        await p.move(4, 400);
        await p.wait(200);
        // Captura principal: de nuevo con el ancho por defecto (lienzo de 320).
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await clickLabel(p, "Cerrar navegador de captura");
        await p.wait(200);
        await openEmbedded(p, NAME);
        notes[NAME] = `lienzo ${e?.canvas} · dirección ${e?.addressWidth}px · arrastre ${slot?.width} → ${after?.width}`;
      },
      async (p) => {
        const NAME = "capture-embedded-narrow";
        await p.viewport(1840, 1000);
        await p.wait(300);
        const e = await embeddedInfo(p);
        expect(NAME, e?.layout === "docked" && e.rows === 2 && !e.overflow && !e.captureCut, `a ${e?.canvas} px: ${JSON.stringify({ layout: e?.layout, rows: e?.rows, overflow: e?.overflow, cut: e?.captureCut })}`);
        await shotAs(p, `${NAME}-560`);
        // Suelo de la zona (240 px): la fila de navegación cabe sin desbordar.
        // Con poco sitio la zona baja hasta su suelo para dejar 320 px de lienzo.
        await p.viewport(1060, 1000);
        await p.wait(300);
        const floor = await slotInfo(p);
        const tiny = await embeddedInfo(p);
        expect(NAME, floor?.width === 240 && !!tiny && !tiny.overflow && !tiny.captureCut, `a 240 px: ${JSON.stringify({ width: floor?.width, overflow: tiny?.overflow, cut: tiny?.captureCut })}`);
        await shotAs(p, `${NAME}-240`);
        // Capturando a 240 px: «Capturando…» y «Cancelar» bajan de fila si no caben; nada se sale.
        await clickBarButton(p, "Capturar");
        await until(p, `!!window.__javCaptureHeld?.take`, 2000);
        await p.wait(200);
        const busy = await embeddedInfo(p);
        expect(NAME, !!busy && !busy.overflow && !busy.captureCut, `capturando a 240 px: ${JSON.stringify({ overflow: busy?.overflow, cut: busy?.captureCut })}`);
        await shotAs(p, `${NAME}-240-running`);
        // Cuenta atrás a 240 px: el contador baja a su línea y no pisa ningún botón de la fila.
        await clickBarButton(p, "Cancelar");
        await p.wait(200);
        await pickMenuItem(p, `${BAR}?.querySelector('button[aria-label="Opciones de captura"]')`, "En 3 s");
        await p.eval(`(window.__javCaptureHeld.take = null, true)`);
        await clickBarButton(p, "Capturar");
        await until(p, `!!window.__javCaptureHeld?.take`, 2000);
        await inject(p, { type: "capture:countdown", ref: await held(p, "take"), seconds: 3 });
        await p.wait(250);
        const clash = await p.eval<{ counter: string | null; overlaps: string[] }>(`(() => { const c = ${BAR}?.querySelector("[data-capture-counter]"); if (!c) return { counter: null, overlaps: [] }; const r = c.getBoundingClientRect(); const hit = (b) => { const q = b.getBoundingClientRect(); return q.width > 0 && r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top; }; return { counter: c.textContent.trim(), overlaps: [...${BAR}.querySelectorAll("button")].filter(hit).map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()) }; })()`);
        const counting = await embeddedInfo(p);
        expect(NAME, clash.counter === "Capturando en 3…" && clash.overlaps.length === 0 && !!counting && !counting.overflow, `cuenta atrás a 240 px: ${JSON.stringify({ clash, overflow: counting?.overflow })}`);
        await shotAs(p, `${NAME}-240-countdown`);
        await clickBarButton(p, "Cancelar");
        await p.wait(200);
        await pickMenuItem(p, `${BAR}?.querySelector('button[aria-label="Opciones de captura"]')`, "Al instante");
        notes[NAME] += ` · ${e?.canvas} px → ${e?.layout}`;
      },
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-embedded-menu",
      "Spec 066 · F4-T7 · «Opciones de captura» abierto cruza la zona de la vista: capture:viewRect w = h = 0 (vista oculta) y el hueco dice por qué; al cerrarlo vuelve el rectángulo; ⌘K también la oculta",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport();
        await begin(p, { embedded: true });
        await openEmbedded(p, NAME);
        const before = await lastRect(p);
        expect(NAME, !!before && before.w > 0, `rect antes: ${JSON.stringify(before)}`);
        // ⌘K: la paleta cruza la zona y la vista se oculta; Esc la cierra y vuelve.
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.keyMod("k", "KeyK", 75, 4);
        const palette = await until(p, `!!document.querySelector('[role="dialog"][data-jav-commands]')`, 2000);
        await p.wait(200);
        const withPalette = await lastRect(p);
        expect(NAME, palette && withPalette?.w === 0 && withPalette.h === 0, `con la paleta: ${JSON.stringify(withPalette)}`);
        await p.key("Escape", "Escape", 27);
        await until(p, `!document.querySelector('[role="dialog"][data-jav-commands]')`, 2000);
        await p.wait(300);
        const back = await lastRect(p);
        expect(NAME, !!back && back.w > 0 && !!before && sameRect(back, before), `tras cerrar la paleta: ${JSON.stringify(back)}`);
        // Menú de la barra que cae sobre la zona.
        expect(NAME, await openOptions(p), "«Opciones de captura» no abrió");
        await p.wait(250);
        const crossing = await p.eval<{ menu: { left: number; right: number } | null; slotRight: number }>(`(() => { const m = document.querySelector('[role="menu"][aria-label="Opciones de captura"]')?.getBoundingClientRect(); const s = document.querySelector("[data-capture-view-area]")?.getBoundingClientRect(); return { menu: m ? { left: m.left, right: m.right } : null, slotRight: s?.right ?? 0 }; })()`);
        const hidden = await lastRect(p);
        const slot = await p.eval<{ hidden: boolean; text: string }>(`(() => { const s = document.querySelector("[data-capture-view]"); return { hidden: !!s?.hasAttribute("data-view-hidden"), text: s?.querySelector("[data-capture-view-area] p")?.textContent.trim() ?? "" }; })()`);
        expect(NAME, !!crossing.menu && crossing.menu.left < crossing.slotRight, `el menú no cruza la zona: ${JSON.stringify(crossing)}`);
        expect(NAME, hidden?.w === 0 && hidden.h === 0 && slot.hidden && slot.text === "La vista vuelve al cerrar el menú o el diálogo.", `vista oculta: ${JSON.stringify({ hidden, slot })}`);
        notes[NAME] = `antes ${JSON.stringify(before)} · paleta ${JSON.stringify(withPalette)} · menú ${JSON.stringify(hidden)}`;
      },
      async (p) => {
        const NAME = "capture-embedded-menu";
        await p.key("Escape", "Escape", 27);
        await p.wait(300);
        const back = await lastRect(p);
        expect(NAME, !!back && back.w > 0, `al cerrar el menú: ${JSON.stringify(back)}`);
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-pick",
      "Spec 066 · F4-T7 · «Elegir elemento» (MousePointerClick, aria-pressed): capture:pick; «Capturar» bloqueado mientras elige; Esc cancela la elección (capture:cancel) sin cerrar la barra; una etiqueta con texto de la página (canario) se descarta; `-done` con «Elemento» elegido en la región",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true });
        await openEmbedded(p, NAME);
        const pick = `${BAR}?.querySelector('button[aria-label="Elegir elemento"]')`;
        // Primera elección: Esc (con el foco en la barra) la cancela y la barra sigue abierta.
        await p.eval(`(() => { const el = ${pick}; if (!el) return false; el.focus(); ${CLICK} return true; })()`);
        await until(p, `!!window.__javCaptureHeld?.pick`, 2000);
        const first = await held(p, "pick");
        await p.key("Escape", "Escape", 27);
        await p.wait(250);
        const afterEsc = await p.eval<{ bar: boolean; pressed: string | null }>(`(() => ({ bar: !!${BAR}, pressed: ${pick}?.getAttribute("aria-pressed") ?? null }))()`);
        const cancel = (await log(p)).sent.filter((m) => m.type === "capture:cancel").map((m) => m.ref);
        const closed = (await log(p)).sent.some((m) => m.type === "capture:close");
        expect(NAME, !!first && afterEsc.bar && afterEsc.pressed === "false" && cancel.includes(first) && !closed, `Esc: ${JSON.stringify({ first, afterEsc, cancel, closed })}`);

        // Canario: una etiqueta con texto de la página no pasa (la elección falla con el texto fijo).
        await p.eval(`(window.__javCaptureHeld.pick = null, true)`);
        await p.eval(`(() => { const el = ${pick}; if (!el) return false; ${CLICK} return true; })()`);
        await until(p, `!!window.__javCaptureHeld?.pick`, 2000);
        const bad = await held(p, "pick");
        await inject(p, { type: "capture:picked", ref: bad, ok: true, label: `div#${PICK_CANARY} · 10×10` });
        await p.wait(250);
        const leaked = await p.eval<boolean>(`document.body.innerHTML.includes(${JSON.stringify(PICK_CANARY)})`);
        expect(NAME, !leaked, "el canario de la etiqueta llegó al DOM");

        // Elegir de verdad: en curso, aria-pressed y «Capturar» bloqueado con el motivo.
        await p.eval(`(window.__javCaptureHeld.pick = null, true)`);
        await p.eval(`(() => { const el = ${pick}; if (!el) return false; el.focus({ focusVisible: true }); ${CLICK} return true; })()`);
        await until(p, `!!window.__javCaptureHeld?.pick`, 2000);
        const picking = await p.eval<{ pressed: string | null; tip: string | null; cap: { disabled: string | null; tip: string | null } | null }>(`(() => { const el = ${pick}; const b = ${BAR}?.querySelector("[data-capture-primary]"); return { pressed: el?.getAttribute("aria-pressed") ?? null, tip: el?.getAttribute("data-tip") ?? null, cap: b ? { disabled: b.getAttribute("aria-disabled"), tip: b.getAttribute("data-tip") } : null }; })()`);
        expect(NAME, picking.pressed === "true" && picking.tip === "Elegir elemento. Pulsa un elemento en la vista. Esc cancela", `eligiendo: ${JSON.stringify(picking)}`);
        expect(NAME, picking.cap?.disabled === "true" && picking.cap.tip === "Termina de elegir el elemento o pulsa Esc", `«Capturar» eligiendo: ${JSON.stringify(picking.cap)}`);
        notes[NAME] = `Esc cancela ${first} · eligiendo ${JSON.stringify(picking)}`;
      },
      async (p) => {
        const NAME = "capture-pick";
        const ref = await held(p, "pick");
        await inject(p, { type: "capture:picked", ref, ok: true, label: "section · 1200×640", path: ["body", "main", "section"] });
        await injectView(p, { picked: true });
        await p.wait(300);
        const done = await p.eval<{ pressed: string | null; options: string | null; tip: string | null; current: string | null }>(`(() => { const el = ${BAR}?.querySelector('button[aria-label="Elegir elemento"]'); return { pressed: el?.getAttribute("aria-pressed") ?? null, options: ${BAR}?.querySelector('button[aria-label="Opciones de captura"]')?.getAttribute("data-tip") ?? null, tip: el?.getAttribute("data-tip") ?? null, current: ${BAR}?.querySelector('[aria-current="location"]')?.textContent.trim() ?? null }; })()`);
        expect(NAME, done.pressed === "false" && !!done.options?.includes("Elemento") && done.tip === "Elegir elemento. Elegido: section · 1200×640" && done.current === "Sección1200×640", `elegido: ${JSON.stringify(done)}`);
        await clickBarButton(p, "Capturar");
        await until(p, `!!window.__javCaptureHeld?.take`, 2000);
        const take = (await log(p)).sent.filter((m) => m.type === "capture:take").at(-1);
        expect(NAME, take?.region === "element", `capture:take: ${JSON.stringify(take)}`);
        await clickBarButton(p, "Cancelar");
        await p.wait(200);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.move(4, 400);
        await p.wait(200);
        await shotAs(p, `${NAME}-done`);
      },
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    // ── Navegador integrado: búsqueda con sugerencias, historial, «Elemento padre» y fallo de carga ──
    ...barState(
      "capture-search",
      "Navegador integrado · «Dirección» acepta dirección o búsqueda: al escribir «pan» salen sugerencias del historial (listbox, la vista se oculta si la cruza); ↓ marca una; Esc las cierra sin cerrar la barra; Enter con texto manda capture:search {query} (nunca una URL ni el buscador)",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true, history: HISTORY });
        await openEmbedded(p, NAME);
        const field = `${BAR}?.querySelector('input[data-capture-address]')`;
        await p.eval(`(() => { const el = ${field}; if (!el) return false; el.focus({ focusVisible: true }); return true; })()`);
        await until(p, `(window.__javCaptureLog?.sent ?? []).some((m) => m.type === "capture:history")`, 2000);
        await p.send("Input.insertText", { text: "pan" });
        const shown = await until(p, `document.querySelectorAll('[data-capture-suggestions] [role="option"]').length === 2`, 2000);
        expect(NAME, shown, `no aparecieron las dos sugerencias de «pan»: ${await p.eval<string>(`[...document.querySelectorAll('[data-capture-suggestions]')].map((l) => l.outerHTML.slice(0, 600)).join(" | ")`)}`);
        await p.key("ArrowDown", "ArrowDown", 40);
        await p.wait(150);
        const info = await p.eval<{ expanded: string | null; active: string | null; selected: string | null; role: string | null }>(`(() => { const el = ${field}; const sel = document.querySelector('[data-capture-suggestions] [role="option"][aria-selected="true"]'); return { expanded: el?.getAttribute("aria-expanded") ?? null, active: el?.getAttribute("aria-activedescendant") ?? null, selected: sel?.getAttribute("aria-label") ?? null, role: el?.getAttribute("role") ?? null }; })()`);
        expect(NAME, info.role === "combobox" && info.expanded === "true" && !!info.active && info.selected === "Búsqueda: pan de masa madre", `combobox: ${JSON.stringify(info)}`);
        const rect = await lastRect(p);
        notes[NAME] = `sugerencias ${JSON.stringify(info)} · vista ${JSON.stringify(rect)}`;
      },
      async (p) => {
        const NAME = "capture-search";
        // Esc cierra primero las sugerencias (la barra sigue abierta) y luego Enter busca el texto.
        await p.key("Escape", "Escape", 27);
        await p.wait(150);
        const closed = await p.eval<boolean>(`!document.querySelector('[data-capture-suggestions]') && !!${BAR}`);
        expect(NAME, closed, "Esc no cerró solo las sugerencias");
        await p.send("Input.insertText", { text: " de centeno" });
        await p.key("Enter", "Enter", 13);
        await until(p, `(window.__javCaptureLog?.sent ?? []).some((m) => m.type === "capture:search")`, 2000);
        const sent = (await log(p)).sent.filter((m) => m.type === "capture:search" || m.type === "capture:navigate");
        expect(NAME, sent.length === 1 && sent[0]!.type === "capture:search" && sent[0]!.query === "pan de centeno" && sent[0]!.url === undefined, `envío: ${JSON.stringify(sent)}`);
      },
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-history",
      "Navegador integrado · Historial con búsquedas, páginas, borrado por entrada, confirmación de borrado y aviso de privacidad",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true, history: HISTORY, remember: false });
        await openEmbedded(p, NAME);
        await clickBarButton(p, "Historial");
        const shown = await until(p, `document.querySelectorAll('[role="dialog"][aria-label="Historial"] li').length === ${HISTORY.length}`, 2000);
        expect(NAME, shown, "el panel no listó el historial");
        // Quitar una entrada: capture:historyDelete {id} y la lista se actualiza.
        await p.eval(`(() => { const el = document.querySelector('[role="dialog"][aria-label="Historial"] button[aria-label^="Quitar del historial: otra-tienda"]'); if (!el) return false; ${CLICK} return true; })()`);
        await until(p, `document.querySelectorAll('[role="dialog"][aria-label="Historial"] li').length === ${HISTORY.length - 1}`, 2000);
        const del = (await log(p)).sent.filter((m) => m.type === "capture:historyDelete");
        expect(NAME, del.length === 1 && del[0]!.id === "00000004" && del[0]!.all === undefined, `borrar: ${JSON.stringify(del)}`);
        // Primer clic de «Borrar historial»: solo confirma.
        await p.eval(`(() => { const el = [...document.querySelectorAll('[role="dialog"][aria-label="Historial"] button')].find((b) => b.textContent.trim() === "Borrar historial"); if (!el) return false; ${CLICK} return true; })()`);
        await p.wait(150);
        const info = await p.eval<{ confirm: boolean; note: string; rows: string[] }>(`(() => { const d = document.querySelector('[role="dialog"][aria-label="Historial"]'); return { confirm: [...(d?.querySelectorAll("button") ?? [])].some((b) => b.textContent.trim() === "Confirmar borrado"), note: d?.querySelector(".border-t p")?.textContent.trim() ?? "", rows: [...(d?.querySelectorAll("li button[aria-label]") ?? [])].filter((b) => !b.getAttribute("aria-label").startsWith("Quitar")).map((b) => b.getAttribute("aria-label")) }; })()`);
        expect(NAME, info.confirm && info.note.includes("Recordar sesiones") && info.rows[0] === "Búsqueda: pan de masa madre", `panel: ${JSON.stringify(info)}`);
        expect(NAME, (await log(p)).sent.every((m) => !(m.type === "capture:historyDelete" && m.all)), "el primer clic ya borró");
        notes[NAME] = JSON.stringify(info);
      },
      undefined,
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-inspection-keys",
      "M3 · De body a un path SVG con teclado, elegir el botón antepasado y recuperar la hoja exacta; importar usa la clave fijada.",
      async (p, name) => {
        const path = ["html", "body", "main", "section#pricing", "article.plan", "button", "svg", "path"];
        const key = (i: number) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
        await begin(p, { embedded: true, inspectionPath: path, history: HISTORY });
        await openEmbedded(p, name);
        await p.eval(`${BAR}.querySelector('button[aria-label="Elegir elemento"]').focus()`);
        const enter = async () => {
          await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
          await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        };
        const active = (i: number) => until(p, `document.activeElement?.getAttribute("data-inspection-key") === ${JSON.stringify(key(i))} && document.activeElement?.getAttribute("aria-current") === "location"`, 2000);
        await enter();
        expect(name, await active(1), "Enter no fijó body ni le devolvió el foco");
        const address = `${BAR}.querySelector('[data-capture-address]')`;
        await p.eval(`${address}.focus()`);
        await p.send("Input.insertText", { text: "pan" });
        expect(name, await until(p, `${address}.getAttribute("aria-expanded") === "true"`, 2000), "sin sugerencias al editar la dirección");
        const lock = `${BAR}.querySelector('[aria-current="location"]')`;
        await p.key("Escape", "Escape", 27);
        expect(name, await p.eval<boolean>(`${address}.value === "pan" && ${address}.getAttribute("aria-expanded") === "false" && ${lock}?.dataset.inspectionKey === ${JSON.stringify(key(1))}`), "el primer Escape no conservó el borrador y el bloqueo");
        await p.key("Escape", "Escape", 27);
        expect(name, await p.eval<boolean>(`${address}.value === ${JSON.stringify(SHORT_URL)} && document.activeElement === ${address} && ${lock}?.dataset.inspectionKey === ${JSON.stringify(key(1))}`), "descartar la dirección soltó el elemento o el foco");
        expect(name, !(await log(p)).sent.some(m => m.type === "capture:pick" || m.type === "capture:close" || m.type === "capture:cancel"), "Escape en Dirección alteró la sesión nativa");
        await p.eval(`${lock}.focus()`);
        // Un servidor ocupado leyendo hijos no puede atender otra selección hasta liberar ese turno.
        await p.eval("(window.__javCaptureCfg.holdChildren = true, true)");
        await p.key("ArrowDown", "ArrowDown", 40);
        const childRef = await p.eval<string>("window.__javCaptureHeld.children");
        const html = `${BAR}.querySelector('[data-inspection-key="${key(0)}"]')`;
        expect(name, await p.eval<boolean>(`${html}.getAttribute("aria-disabled") === "true"`), "las migas siguieron activas mientras se leían hijos");
        await p.eval(`${html}.click()`);
        expect(name, !(await log(p)).sent.some(m => m.targetKey === key(0)), "se envió una selección concurrente");
        await inject(p, { type: "capture:picked", ok: true, ref: childRef, children: [{ key: key(2), label: path[2] }] });
        await until(p, 'document.activeElement?.textContent === "main"', 2000);
        await p.eval("(window.__javCaptureCfg.rejectChoice = true, window.__javCaptureCfg.holdChildren = false, true)");
        await enter();
        expect(name, await active(1), "elegir un hijo rechazado no devolvió el foco al padre todavía fijado");
        await p.eval("(window.__javCaptureCfg.rejectChoice = false, true)");
        expect(name, await p.eval<boolean>(`!!${BAR}.querySelector('[aria-label="Quitar fijación y volver a explorar"]')`), "la acción de explorar no explica el cambio de modo");
        for (let i = 2; i < path.length; i++) {
          await p.key("ArrowDown", "ArrowDown", 40);
          expect(name, await until(p, `document.activeElement?.textContent === ${JSON.stringify(path[i])}`, 2000), "no se enfocó el hijo " + path[i]);
          await enter();
          expect(name, await active(i), "no se fijó ni recibió foco el hijo " + path[i]);
        }
        const pathList = `${BAR}.querySelector('nav[aria-label="Jerarquía del elemento elegido"]')`;
        const overflow = `${pathList}.querySelector('button[aria-label^="Mostrar"]')`;
        await p.eval(`${overflow}.focus()`);
        await enter();
        expect(name, await until(p, `document.activeElement?.closest('[aria-label="Niveles de la ruta"]') !== null`, 2000), "no se abrió el menú de niveles");
        await p.key("Escape", "Escape", 27);
        await p.eval(`${pathList}.querySelector('[aria-current="location"]').focus()`);
        await p.key("ArrowLeft", "ArrowLeft", 37);
        await p.key("ArrowLeft", "ArrowLeft", 37);
        await enter();
        expect(name, await active(5), "no regresó al botón exacto");
        await clickBarButton(p, "Capturar");
        const take = (await log(p)).sent.filter(m => m.type === "capture:take").at(-1);
        expect(name, take?.targetKey === key(5), "la captura no usó la clave del botón");
        await clickBarButton(p, "Cancelar");
        await p.wait(150);
        await p.eval(`${pathList}.querySelector('[aria-current="location"]').focus()`);
        await p.key("End", "End", 35);
        await enter();
        expect(name, await active(7), "la hoja original dejó de ser accesible");
        notes[name] = "Enter en body · 6 hijos sucesivos · menú de niveles con teclado · captura del botón · vuelta al mismo path";
      },
      async (p) => {
        const name = "capture-inspection-keys";
        const current = `${BAR}.querySelector('[aria-current="location"]')`;
        await p.eval(`${current}.focus()`);
        await p.key("Escape", "Escape", 27);
        expect(name, await until(p, `!!window.__javCaptureHeld?.pick && !${current}`, 2000), "Esc no volvió a explorar");
        const key = "00000000-0000-4000-8000-000000000010";
        await injectView(p, { inspection: { keys: [key], path: ["main"], activeKey: key, label: "main · 96×40", locked: false } });
        await p.eval(`${current}.focus()`);
        await p.key("Escape", "Escape", 27);
        expect(name, await until(p, `!${current} && ${BAR}.querySelector('[aria-label="Elegir elemento"]')?.getAttribute("aria-pressed") === "true"`, 2000), "Esc no limpió el candidato manteniendo la exploración");
        expect(name, await p.eval<boolean>(`document.activeElement?.hasAttribute("data-capture-inspect")`), "el foco no regresó al inspector al limpiar");
        await p.key("Escape", "Escape", 27);
        expect(name, await until(p, `${BAR}?.querySelector('[aria-label="Elegir elemento"]')?.getAttribute("aria-pressed") === "false"`, 2000), "Esc no volvió a navegar");
      },
    ),

    ...barState(
      "capture-breadcrumb",
      "Navegador integrado · ruta de jerarquía del elegido (Página › Contenido principal › Sección › Enlace): el último es el elegido (aria-current) con su tamaño; pulsar un paso manda capture:parent {levels} y la ruta se recorta hasta él; sin clases, ids ni texto de la página",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true, parentLabel: "main · 1440×2310", parentPath: ["body", "main"] });
        await openEmbedded(p, NAME);
        await clickBarButton(p, "Elegir elemento");
        await until(p, `!!window.__javCaptureHeld?.pick`, 2000);
        await inject(p, { type: "capture:picked", ref: await held(p, "pick"), ok: true, label: "a · 96×40", path: ["body", "main", "section", "a"] });
        await injectView(p, { picked: true });
        const nav = `${BAR}?.querySelector('nav[aria-label="Jerarquía del elemento elegido"]')`;
        await until(p, `!!${nav}`, 2000);
        const crumbs = () => p.eval<{ items: string[]; current: string | null }>(`(() => { const n = ${nav}; return { items: [...(n?.querySelectorAll("li:not([aria-hidden])") ?? [])].map((l) => l.textContent.trim()), current: n?.querySelector('[aria-current="location"]')?.textContent.trim() ?? null }; })()`);
        const before = await crumbs();
        expect(NAME, before.items.join("|") === "Página|Contenido principal|Sección|Enlace96×40" && before.current === "Enlace96×40", `ruta: ${JSON.stringify(before)}`);
        // «Contenido principal» está dos niveles arriba del elegido.
        await p.eval(`(() => { const el = ${nav}?.querySelector('button[aria-label="Contenido principal, etiqueta main"]'); if (!el) return false; ${CLICK} return true; })()`);
        await until(p, `(window.__javCaptureLog?.sent ?? []).some((m) => m.type === "capture:parent")`, 2000);
        await p.wait(300);
        const sent = (await log(p)).sent.filter((m) => m.type === "capture:parent");
        const after = await crumbs();
        expect(NAME, sent.length === 1 && sent[0]!.levels === 2, `capture:parent: ${JSON.stringify(sent)}`);
        expect(NAME, after.items.join("|") === "Página|Contenido principal1440×2310" && after.current === "Contenido principal1440×2310", `tras subir: ${JSON.stringify(after)}`);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.move(4, 400);
        // Captura con la ruta larga: vuelve a elegir el enlace.
        await clickBarButton(p, "Elegir elemento");
        await until(p, `(window.__javCaptureLog?.sent ?? []).filter((m) => m.type === "capture:pick").length === 2`, 2000);
        await inject(p, { type: "capture:picked", ref: (await log(p)).sent.filter((m) => m.type === "capture:pick").at(-1)!.ref, ok: true, label: "a · 96×40", path: ["body", "main", "section", "a"] });
        await p.wait(300);
        await p.move(4, 400);
        notes[NAME] = `${JSON.stringify(before)} → ${JSON.stringify(after)}`;
      },
      undefined,
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-recents",
      "Navegador integrado · sin página abierta: la vista nativa se oculta (capture:viewRect 0×0) y el panel enseña «Webs recientes» (solo visitas, sin repetir, host como título y ruta debajo); pulsar una manda capture:navigate con su dirección",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true, url: null, history: HISTORY });
        await openEmbedded(p, NAME);
        const listed = await until(p, `document.querySelectorAll('[data-capture-view] ul[aria-label="Webs recientes"] > li').length === 3`, 2000);
        const rows = await p.eval<string[]>(`[...document.querySelectorAll('[data-capture-view] ul[aria-label="Webs recientes"] > li > button:first-child')].map((b) => b.getAttribute("aria-label") ?? "")`);
        expect(NAME, listed && rows[0] === "Página: panaderia-brisa.es/pedidos" && !rows.some((r) => r.startsWith("Búsqueda")), `recientes: ${JSON.stringify(rows)}`);
        const rect = await lastRect(p);
        expect(NAME, rect?.w === 0 && rect.h === 0, `la vista nativa no se ocultó: ${JSON.stringify(rect)}`);
        // Una carpeta local se abre sin pasar antes por ninguna web.
        await p.eval(`(() => { const el = [...document.querySelectorAll("[data-capture-view] button")].find((b) => b.textContent.trim() === "Abrir carpeta…"); if (!el) return false; ${CLICK} return true; })()`);
        await until(p, `(window.__javCaptureLog?.sent ?? []).some((m) => m.type === "capture:openFolder")`, 2000);
        expect(NAME, (await log(p)).sent.some((m) => m.type === "capture:openFolder"), "«Abrir carpeta…» de la portada no mandó capture:openFolder");
        notes[NAME] = JSON.stringify(rows);
      },
      async (p) => {
        const NAME = "capture-recents";
        await p.eval(`(() => { const el = document.querySelector('[data-capture-view] ul[aria-label="Webs recientes"] button[aria-label="Página: brisa-cafe.com/menu"]'); if (!el) return false; ${CLICK} return true; })()`);
        await until(p, `(window.__javCaptureLog?.sent ?? []).some((m) => m.type === "capture:navigate")`, 2000);
        const nav = (await log(p)).sent.filter((m) => m.type === "capture:navigate").at(-1);
        expect(NAME, nav?.url === "https://brisa-cafe.com/menu", `capture:navigate: ${JSON.stringify(nav)}`);
      },
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),

    ...barState(
      "capture-load-error",
      "Navegador integrado · carga, detención, error HTTP y vista parcial con contadores",
      async (p, NAME) => {
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
        await p.viewport(2100, 1000);
        await begin(p, { embedded: true });
        await openEmbedded(p, NAME);
        const readiness = { phase: "loading", generation: 1, usable: false, pending: 0, failed: 0 };
        await injectView(p, { readiness });
        await p.wait(200);
        expect(NAME, (await bar(p))?.buttons.some(b => b.label === "Detener carga") === true, "Falta Detener carga");
        await clickLabel(p, "Detener carga");
        expect(NAME, (await log(p)).sent.some(m => m.op === "stop"), "No se envió Detener");
        for (const reason of ["policy", "jav"]) {
          await injectView(p, { readiness: { ...readiness, phase: "failed", reason } });
          await p.wait(200);
          expect(NAME, await p.eval<boolean>(`!!${BAR}?.querySelector('button[aria-label="Recargar"][aria-disabled="true"]') && ![...document.querySelectorAll("[data-capture-view] button")].some(b => b.textContent.trim() === "Reintentar carga")`), `El bloqueo ${reason} ofreció reintentar la dirección`);
        }
        await injectView(p, { readiness: { ...readiness, phase: "failed", reason: "http", status: 503 } });
        await p.wait(250);
        const b = await bar(p);
        expect(NAME, (await p.eval<string | null>(`${BAR}?.querySelector("[data-capture-primary]")?.getAttribute("data-tip") ?? null`)) === "Error HTTP 503" && !!b?.buttons.find(x => x.label === "Reintentar carga"), "Faltan motivo HTTP y reintento");
        expect(NAME, (await lastRect(p))?.w === 0, "La vista anterior sigue visible tras el error");
        await shotAs(p, NAME + "-http");
        await clickLabel(p, "Reintentar carga");
        expect(NAME, (await log(p)).sent.some(m => m.op === "reload"), "No se envió el reintento explícito");
        await injectView(p, { readiness: { ...readiness, phase: "partial", generation: 2, usable: true, pending: 2, failed: 1 } });
        await p.wait(250);
        const partial = await bar(p);
        expect(NAME, !!partial && (await p.eval<string | null>(`${BAR}?.querySelector("[data-capture-primary]")?.getAttribute("aria-disabled") ?? null`)) === null, "No se habilitó la vista parcial");
        expect(NAME, await p.eval<boolean>(`(${BAR}?.textContent ?? "").includes("Vista parcial disponible · 2 pendientes · 1 fallido")`), "Faltan los contadores");
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.move(4, 400);
        await p.wait(200);
      },
      undefined,
      async (p) => {
        await p.viewport();
        await p.eval(`(localStorage.removeItem(${JSON.stringify(SLOT_KEY)}), true)`);
      },
    ),
    ...settingsState("capture-settings-idle", "Spec 066 · Ajustes › General › «Navegador de captura»: «Recordar sesiones» encendido (leído por capture:settings tragado) y «Cerrar sesión y borrar datos»", 0),
    ...settingsState("capture-settings-confirm", "Spec 066 · con el navegador abierto: ayuda «Se cerrará el navegador de captura.»; primer clic → «Confirmar borrado» y «Pulsa otra vez para borrar…»; no manda nada", 1),
    ...settingsState("capture-settings-done", "Spec 066 · segundo clic → capture:clearData (tragado) → «Datos borrados» en el mismo sitio", 2),

    "capture-menu": {
      about: "Spec 066 · «Documentos» › «Capturar web…» justo debajo de «Importar web…» (AppWindow 14, data-tip); al pulsarlo se abre la barra y sale capture:open (tragado)",
      timeout: 90_000,
      run: async (p) => {
        const NAME = "capture-menu";
        await begin(p, {});
        await p.click('header button[aria-label^="Documento: "]');
        await p.wait(300);
        const m = await p.eval<{ texts: string[]; tip: string | null; disabled: string | null; icon: string; size: string | null; trunc: boolean } | null>(`(() => { const items = [...document.querySelectorAll('[role="menu"][aria-label="Documentos"] [role="menuitem"]')]; const b = items.find((x) => x.textContent.trim() === "Capturar web…"); if (!b) return null; const s = b.querySelector("svg"); const t = b.querySelector("span"); return { texts: items.map((x) => x.textContent.trim()), tip: b.getAttribute("data-tip"), disabled: b.getAttribute("aria-disabled"), icon: s?.getAttribute("class") ?? "", size: s?.getAttribute("width") ?? null, trunc: !!t && t.scrollWidth > t.clientWidth }; })()`);
        expect(NAME, !!m, "no está «Capturar web…» en «Documentos»");
        if (!m) return;
        const i = m.texts.indexOf("Capturar web…");
        expect(NAME, i > 0 && m.texts[i - 1] === "Importar web…", `orden: ${JSON.stringify(m.texts)}`);
        expect(NAME, m.tip === "Abre un navegador para capturar lo que ves como capas" && m.disabled === null, `ítem: ${JSON.stringify(m)}`);
        expect(NAME, /lucide-app-window/.test(m.icon) && m.size === "14" && !m.trunc, `icono: ${JSON.stringify(m)}`);
        await p.eval(`(() => { const b = [...document.querySelectorAll('[role="menu"][aria-label="Documentos"] [role="menuitem"]')].find((x) => x.textContent.trim() === "Capturar web…"); b?.setAttribute("data-capture-qa", ""); return true; })()`);
        await p.hover("[data-capture-qa]");
        await p.wait(250);
        // El tooltip sale a la derecha: arriba taparía «Importar…» e «Importar web…».
        await until(p, `!!document.querySelector('[role="tooltip"]')`, 1500);
        const tipBox = await p.eval<{ left: number; itemRight: number; overlap: boolean } | null>(`(() => { const t = document.querySelector('[role="tooltip"]'); const it = document.querySelector("[data-capture-qa]"); if (!t || !it) return null; const r = t.getBoundingClientRect(); const items = [...document.querySelectorAll('[role="menu"][aria-label="Documentos"] [role="menuitem"]')].filter((x) => x !== it).map((x) => x.getBoundingClientRect()); return { left: r.left, itemRight: it.getBoundingClientRect().right, overlap: items.some((b) => b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom) }; })()`);
        expect(NAME, !!tipBox && tipBox.left >= tipBox.itemRight && !tipBox.overlap, `tooltip: ${JSON.stringify(tipBox)}`);
        await noServer(p, NAME);
      },
      after: async (p) => {
        const NAME = "capture-menu";
        await lightShot(p, NAME);
        await p.eval(`(() => { const el = document.querySelector("[data-capture-qa]"); if (!el) return false; ${CLICK} return true; })()`);
        const shown = await until(p, `!!${BAR}`, 2000);
        await p.wait(250);
        const sent = (await log(p)).sent.map((x) => x.type);
        expect(NAME, shown && sent.join(",") === "capture:open", `al pulsar: barra ${shown}, enviados ${JSON.stringify(sent)}`);
        await p.move(4, 4);
        await noServer(p, NAME);
        await end(p);
      },
    },

    "capture-palette": {
      about: "Spec 066 · ⌘K «capturar»: «Capturar web…» en el grupo «Documento», habilitado; teclear no cambia de herramienta",
      timeout: 90_000,
      run: async (p) => {
        const NAME = "capture-palette";
        await begin(p, {});
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.keyMod("k", "KeyK", 75, 4);
        const open = await until(p, `!!document.querySelector('[role="dialog"][data-jav-commands]')`, 2000);
        expect(NAME, open, "⌘K no abrió la paleta");
        for (const ch of "capturar") {
          await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, text: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
          await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
        }
        await p.wait(300);
        const o = await p.eval<{ id: string; label: string; disabled: string | null; group: string } | null>(`(() => { const o = document.querySelector('[role="dialog"][data-jav-commands] [role="option"][data-command="app:captureWeb"]'); if (!o) return null; const g = o.closest('[role="group"]'); const id = g?.getAttribute("aria-labelledby"); return { id: o.getAttribute("data-command"), label: o.textContent.trim(), disabled: o.getAttribute("aria-disabled"), group: (id && document.getElementById(id)?.textContent.trim()) || "" }; })()`);
        expect(NAME, !!o && o.label.startsWith("Capturar web…") && o.disabled !== "true" && o.group === "Documento", `opción: ${JSON.stringify(o)}`);
        await noServer(p, NAME);
      },
      after: async (p) => {
        await lightShot(p, "capture-palette");
        await p.key("Escape", "Escape", 27);
        await end(p);
      },
    },
  };

  /** `step`: 0 solo leer, 1 primer clic (con el navegador abierto), 2 borrar. */
  function settingsState(name: string, about: string, step: 0 | 1 | 2): Record<string, S8State> {
    const ROW = `document.querySelector('[data-jav-setting="captureClear"]')`;
    return {
      [name]: {
        about,
        timeout: 90_000,
        run: async (p) => {
          await begin(p, { remember: true });
          if (step === 1) await openBar(p, name);
          await clickHeaderAction(p, "Ajustes", "Ajustes generales");
          await until(p, `!!document.querySelector('nav[aria-label="Secciones de ajustes"]')`, 3000);
          await p.eval(`(() => { const el = [...document.querySelectorAll('nav[aria-label="Secciones de ajustes"] button')].find((b) => b.textContent.trim() === "Navegador de captura"); if (!el) return false; ${CLICK} return true; })()`);
          await p.wait(500);
          const loaded = await until(p, `!!document.querySelector('[data-jav-setting="captureRemember"] [role="switch"]')`, 3000);
          const sw = await p.eval<{ checked: string | null; tip: string | null } | null>(`(() => { const s = document.querySelector('[data-jav-setting="captureRemember"] [role="switch"]'); return s ? { checked: s.getAttribute("aria-checked"), tip: s.getAttribute("data-tip") ?? s.closest("[data-tip]")?.getAttribute("data-tip") ?? null } : null; })()`);
          expect(name, loaded && sw?.checked === "true", `«Recordar sesiones»: ${JSON.stringify(sw)}`);
          const help = await p.eval<string>(`[...document.querySelectorAll('[data-jav-setting="captureRemember"] p')].map((x) => x.textContent.trim()).join(" | ")`);
          expect(name, help.includes("Al apagarlo no se borra lo guardado") && help.includes("Cerrar sesión y borrar datos"), `ayuda: «${help}»`);
          // «Recordar sesiones» una sola vez: la etiqueta del Switch, sin título repetido.
          const titles = await p.eval<number>(`[...document.querySelectorAll('[data-jav-setting="captureRemember"] h4, [data-jav-setting="captureRemember"] *')].filter((x) => x.children.length === 0 && x.textContent.trim() === "Recordar sesiones").length`);
          expect(name, titles === 1, `«Recordar sesiones» aparece ${titles} veces`);
          const row = () => p.eval<{ label: string; help: string; status: string }>(`(() => { const r = ${ROW}; return { label: r?.querySelector("button")?.textContent.trim() ?? "", help: r?.querySelector("div p")?.textContent.trim() ?? "", status: r?.querySelector('[role="status"]')?.textContent.trim() ?? "" }; })()`);
          let r = await row();
          expect(name, r.label === "Cerrar sesión y borrar datos", `botón: ${JSON.stringify(r)}`);
          expect(name, r.help.includes("Borra cookies, sesiones, búsquedas y visitas guardadas") && r.help.includes("Se cerrará el navegador de captura.") === (step === 1), `ayuda del borrado: «${r.help}»`);
          if (step >= 1) {
            await p.eval(`(() => { const el = ${ROW}?.querySelector("button"); if (!el) return false; ${CLICK} return true; })()`);
            await p.wait(200);
            r = await row();
            expect(name, r.label === "Confirmar borrado" && r.status === "Pulsa otra vez para borrar. No se puede deshacer.", `primer clic: ${JSON.stringify(r)}`);
          }
          if (step === 2) {
            await p.eval(`(() => { const el = ${ROW}?.querySelector("button"); if (!el) return false; ${CLICK} return true; })()`);
            const done = await until(p, `${ROW}?.querySelector('[role="status"]')?.textContent.trim() === "Datos borrados"`, 2500);
            // La etiqueta del botón cambia con una salida animada: se lee cuando termina.
            await until(p, `${ROW}?.querySelector("button")?.textContent.trim() === "Cerrar sesión y borrar datos"`, 1500);
            r = await row();
            expect(name, done && r.label === "Cerrar sesión y borrar datos", `tras borrar: ${JSON.stringify(r)}`);
          }
          const sent = (await log(p)).sent.map((m) => m.type).filter((t) => t !== "capture:open");
          const want = step === 2 ? ["capture:settings", "capture:clearData"] : ["capture:settings"];
          expect(name, JSON.stringify(sent) === JSON.stringify(want), `enviados (tragados): ${JSON.stringify(sent)}`);
          const focus = await p.eval<boolean>(`(() => { const el = ${ROW}?.querySelector("button"); el?.focus({ focusVisible: true }); const ok = !!el && el.matches(":focus-visible"); el?.blur(); return ok; })()`);
          expect(name, focus, "el botón de borrado no muestra foco visible");
          // Scroll-spy (revisión F2): con «Navegador de captura» a la vista al final del scroll, la navegación la marca
          // (antes se quedaba en «Conexiones»); arriba del todo, «Apariencia».
          const spy = await p.eval<{ top: string; bottom: string; mid: string }>(`(async () => {
            const root = document.querySelector("[data-settings-section]").parentElement;
            const cur = () => document.querySelector('nav[aria-label="Secciones de ajustes"] [aria-current]')?.textContent.trim() ?? "";
            const settle = () => new Promise((r) => setTimeout(r, 250));
            root.dispatchEvent(new WheelEvent("wheel", { deltaY: 1 }));
            root.scrollTop = 0; await settle(); const top = cur();
            const conn = document.getElementById("general-settings-connections");
            root.scrollTop = conn.offsetTop - root.offsetTop - 8; await settle(); const mid = cur();
            root.scrollTop = root.scrollHeight; await settle(); const bottom = cur();
            return { top, mid, bottom };
          })()`);
          expect(name, spy.top === "Apariencia" && spy.bottom === "Navegador de captura", `scroll-spy: ${JSON.stringify(spy)}`);
          // Separación entre secciones igual para todas (la de captura no añade hueco) y la ayuda del Switch al ritmo de las demás filas.
          const space = await p.eval<{ gaps: number[]; help: number | null; ref: number | null }>(`(() => {
            const secs = [...document.querySelectorAll("[data-settings-section]:not([hidden])")];
            const gaps = secs.slice(1).map((s, i) => Math.round(s.querySelector("header").getBoundingClientRect().top - secs[i].getBoundingClientRect().bottom));
            const row = document.querySelector('[data-jav-setting="captureRemember"]');
            const label = row?.querySelector('[role="switch"] > span:last-child');
            const help = row?.querySelector("p");
            const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
            const clear = document.querySelector('[data-jav-setting="captureClear"]');
            const ref = clear && Math.round(mid(clear.querySelector("p")) - mid(clear.querySelector("h4")));
            return { gaps, help: label && help ? Math.round(mid(help) - mid(label)) : null, ref };
          })()`);
          expect(name, space.gaps.length >= 4 && Math.max(...space.gaps) - Math.min(...space.gaps) <= 1, `huecos entre secciones: ${JSON.stringify(space.gaps)}`);
          // Etiqueta del Switch → su ayuda, al mismo ritmo que título → ayuda en «Datos del navegador» (antes 27 frente a 22).
          expect(name, space.help !== null && space.ref !== null && Math.abs(space.help - space.ref) <= 1, `etiqueta → ayuda: ${space.help} px (título → ayuda: ${space.ref})`);
          const spyNote = `spy ${JSON.stringify(spy)} · huecos ${JSON.stringify(space.gaps)} · etiqueta→ayuda ${space.help} (ref ${space.ref})`;
          await p.eval(`(() => { const el = document.querySelector('[data-jav-setting="captureRemember"]'); el?.scrollIntoView({ block: "center" }); return true; })()`);
          await p.wait(200);
          await noServer(p, name);
          notes[name] = `${help} · ${JSON.stringify(r)} · ${spyNote}`;
        },
        after: async (p) => {
          await lightShot(p, name);
          await p.key("Escape", "Escape", 27);
          await p.wait(250);
          await noServer(p, name);
          await end(p);
        },
      },
    };
  }
}
