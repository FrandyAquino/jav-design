// Frame web vivo en la app de escritorio real (`check-desktop-capture.ts --web-frame`). Documentos, `userData` y
// perfil temporales; la web es un fixture local. Comprueba con la vista integrada de verdad: crear no carga nada, la
// vista se coloca sobre el frame, hace scroll, sigue el zoom del lienzo en los dos sentidos con el ancho del
// dispositivo, se oculta bajo un menú y bajo un comentario, «Captura» guarda el relleno del frame, la pantalla completa
// deja «Salir» fuera de la vista nativa (rectángulo medido), Esc sale y reabrir no carga nada.
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

type Message = Record<string, unknown> & { type: string };
interface Page {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  eval<T>(expression: string): Promise<T>;
  close(): void;
}
export interface WebFrameContext {
  editor: Page;
  /** Dirección del fixture (`http://127.0.0.1:{puerto}/web-frame.html`). */
  url: string;
  out: string;
  until<T>(what: string, fn: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms?: number, every?: number): Promise<T>;
  check(name: string, ok: boolean, detail?: string): void;
  received(): Promise<{ at: number; m: Message }[]>;
  lastState(): Promise<Message | undefined>;
  /** Peticiones del documento del fixture recibidas hasta ahora. */
  pageRequests(): number;
  openGuest(): Promise<Page>;
  nodes(ids: string[]): Promise<Record<string, unknown>[]>;
  /** `POST /api/rpc` del servidor aislado (comentarios de prueba). */
  rpc<T = unknown>(method: string, params: Record<string, unknown>): Promise<T>;
}

const DEVICE_WIDTH = 390;
const ID = "wf";

export async function checkWebFrame(ctx: WebFrameContext): Promise<Record<string, unknown>> {
  const { editor, until, check } = ctx;
  const metrics: Record<string, unknown> = {};
  const shot = async (name: string, page: Page = editor) => {
    const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    const file = join(ctx.out, `web-frame-${name}.png`);
    await writeFile(file, Buffer.from(data, "base64"));
    return file;
  };
  const sentRects = () => editor.eval<{ at: number; m: { x: number; y: number; w: number; h: number; canvas?: boolean } }[]>("window.__f4.sent.filter((s) => s.m.type === 'capture:viewRect')");
  const frameBox = () => editor.eval<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const el = document.querySelector('[data-jav-world] [data-jav-id="${ID}"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`,
  );
  const lastRect = async () => (await sentRects()).at(-1)?.m;
  const near = (a: number, b: number, tol = 2) => Math.abs(a - b) <= tol;
  /** Espera a que la cámara (la caja del frame) quede quieta 300 ms: ⇧1 y el zoom pueden animarse. */
  const settled = async () => {
    let last = "", since = Date.now();
    for (const end = Date.now() + 3000; Date.now() < end; await delay(50)) {
      const now = JSON.stringify(await frameBox());
      if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= 300) return;
    }
  };
  const click = (selector: string) => editor.eval<boolean>(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return false; b.click(); return true; })()`);

  // Lo que el editor manda por el WS (rectángulos, lotes, tomas): para comparar con lo que se ve.
  await editor.eval(`(() => { const ws = window.__f4.ws; if (ws.__wf) return true; window.__f4.sent = []; const send = ws.send.bind(ws);
    ws.send = (d) => { try { const m = JSON.parse(d); if (["capture:viewRect", "ops", "capture:take"].includes(m.type)) window.__f4.sent.push({ at: performance.now(), m }); } catch {} return send(d); };
    ws.__wf = true; return true; })()`);
  const shown = await until("documento del editor", () => editor.eval<{ expectedDocId: string; expectedPageId: string } | null>("window.__f4.shown ?? null"));

  // ── Crear: un lote de la persona (WS del editor), sin cargar nada ──
  await editor.eval(`(window.__f4.ws.send(${JSON.stringify(JSON.stringify({
    type: "ops", ref: `wf-${randomUUID()}`, docId: shown.expectedDocId, intent: "Frame web",
    ops: [{ op: "insert", node: { id: ID, type: "frame", name: "Fixture", x: 0, y: 0, width: DEVICE_WIDTH, height: 300, clip: true, fill: "#e4e4e7", web: { url: ctx.url, device: "mobile" }, children: [] } }],
  }))}), true)`);
  await until("frame web en el lienzo", () => editor.eval<boolean>(`!!document.querySelector('[data-jav-web-face]')`), 15_000);
  await delay(800);
  check("crear el frame no carga la web", ctx.pageRequests() === 0, `${ctx.pageRequests()} peticiones`);
  // ── Vivo: elegir el frame y «Interactuar» en su barra ──
  const box0 = (await frameBox())!;
  await editor.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box0.x + box0.w / 2, y: box0.y + box0.h / 2, button: "left", clickCount: 1 });
  await editor.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box0.x + box0.w / 2, y: box0.y + box0.h / 2, button: "left", clickCount: 1 });
  await until("barra del frame web", () => editor.eval<boolean>("!!document.querySelector('[data-web-frame-bar]')"));
  await shot("1-elegido");
  const t0 = Date.now();
  await click('[data-web-frame-bar] button[aria-label^="Interactuar"]');
  await until("vista integrada con el fixture", async () => {
    const s = await ctx.lastState();
    return s && s.state === "open" && s.embedded === true && typeof s.url === "string" && s.url.endsWith("/web-frame.html") && s.loading === false;
  }, 30_000);
  metrics.liveMs = Date.now() - t0;
  check("la web carga solo tras el gesto (una petición del documento)", ctx.pageRequests() === 1, `${ctx.pageRequests()} · ${metrics.liveMs} ms`);
  // La dirección a guardar llega cuando la página está lista para capturar (misma regla que el historial).
  const frameUrl = await until("frameUrl en capture:state", async () => (await ctx.lastState())?.frameUrl, 10_000).catch(() => undefined);
  check("capture:state trae la dirección canónica para guardar", frameUrl === ctx.url, String(frameUrl));

  // La vista se coloca sobre el frame (el rectángulo publicado = la caja del frame en pantalla) y en modo lienzo.
  const placed = await until("rectángulo de la vista sobre el frame", async () => {
    const r = await lastRect();
    const b = await frameBox();
    return r && b && r.w > 0 && near(r.x, b.x) && near(r.y, b.y) && near(r.w, b.w) && near(r.h, b.h) ? { r, b } : null;
  });
  check("la vista se coloca sobre el frame con la marca del lienzo", placed.r.canvas === true, JSON.stringify(placed));
  const guest = await ctx.openGuest();
  await until("fixture listo", () => guest.eval<boolean>("document.readyState === 'complete'"), 10_000);
  const scaleOk = async (what: string) => {
    const b = (await frameBox())!;
    const expected = b.w / DEVICE_WIDTH;
    let seen = "";
    const s = await until(`escala ${what}`, async () => {
      const p = (await ctx.lastState())?.preview as { mode: string; scale: number; width: number } | undefined;
      const r = await lastRect();
      seen = JSON.stringify({ preview: p, rect: r, box: b });
      return p && p.mode === "frame" && Math.abs(p.scale - expected) / expected < 0.03 && r && near(r.w, b.w) ? p : null;
    }, 10_000).catch((error: Error) => { throw new Error(`${error.message} · ${seen}`); });
    const width = await guest.eval<number>("innerWidth");
    check(`zoom del lienzo ${what}: escala ${s.scale} y ancho lógico del dispositivo`, width === DEVICE_WIDTH && s.width === DEVICE_WIDTH, `innerWidth ${width} · frame ${Math.round(b.w)} px`);
    return s.scale;
  };
  metrics.scaleFit = await scaleOk("al entrar");
  await shot("2-vivo");
  await shot("2-vivo-pagina", guest);

  // Scroll dentro de la web viva.
  await guest.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 120, y: 200, deltaX: 0, deltaY: 600 });
  const scrolled = await until("scroll de la página", () => guest.eval<number>("scrollY").then((y) => (y > 0 ? y : null)), 5000).catch(() => 0);
  check("la web viva hace scroll", scrolled > 0, `scrollY ${scrolled}`);

  // Zoom del lienzo en los dos sentidos (botones de Zoom: un clic sin pointerdown en el lienzo).
  // 300 px de alto: al 125 % el frame sigue entero y lejos del minimapa y de las herramientas (si algo lo tapara, la
  // vista se ocultaría con razón y no habría escala que medir).
  await click('[aria-label="Zoom"] button[aria-label="Acercar"]');
  await settled();
  metrics.scaleIn = await scaleOk("al acercar");
  await shot("3-acercado-pagina", guest);
  for (let i = 0; i < 2; i++) { await click('[aria-label="Zoom"] button[aria-label="Alejar"]'); await settled(); }
  metrics.scaleOut = await scaleOk("al alejar");
  check("la escala sigue al zoom por encima y por debajo de la de entrada", (metrics.scaleIn as number) > (metrics.scaleFit as number) && (metrics.scaleOut as number) < (metrics.scaleFit as number),
    `${metrics.scaleOut} < ${metrics.scaleFit} < ${metrics.scaleIn}`);

  // Un menú que pisa el frame oculta la vista (rectángulo vacío) y al cerrarlo vuelve. Menú contextual del lienzo
  // abierto justo a la izquierda del frame: se despliega hacia la derecha, encima de la web.
  const fb = (await frameBox())!;
  const at = { x: Math.round(fb.x - 24), y: Math.round(fb.y + 24) };
  for (const type of ["mousePressed", "mouseReleased"]) await editor.send("Input.dispatchMouseEvent", { type, ...at, button: "right", clickCount: 1 });
  const menuBox = await until("menú contextual", () => editor.eval<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const m = document.querySelector('[role="menu"]'); if (!m) return null; const r = m.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`), 5000).catch(() => null);
  const overlaps = !!menuBox && menuBox.x < fb.x + fb.w && menuBox.x + menuBox.w > fb.x && menuBox.y < fb.y + fb.h && menuBox.y + menuBox.h > fb.y;
  const hidden = await until("vista oculta bajo el menú", async () => {
    const r = await lastRect();
    return r && r.w === 0 && r.h === 0 ? r : null;
  }, 5000).catch(() => null);
  await shot("4-menu");
  check("un menú que pisa el frame oculta la vista nativa", overlaps && !!hidden, JSON.stringify({ menu: menuBox, frame: fb }));
  await editor.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await editor.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  const back = await until("vista de vuelta", async () => {
    const r = await lastRect();
    return r && r.w > 0 && !(await editor.eval<boolean>(`!!document.querySelector('[role="menu"]')`)) ? r : null;
  }, 5000).catch(() => null);
  const stillLive = await editor.eval<boolean>(`!!document.querySelector('[data-web-frame-bar] button[aria-pressed="true"]')`);
  check("al cerrar el menú con Esc la vista vuelve sobre el frame y sigue viva", !!back && stillLive, JSON.stringify({ back, stillLive }));
  await shot("4b-menu-cerrado");

  // Un comentario sobre el frame (su botón en el lienzo, `data-jav-chrome`) también oculta la vista; resuelto, vuelve.
  const fc = (await frameBox())!;
  const camera = await editor.eval<{ x: number; y: number; zoom: number }>(`(() => { const w = document.querySelector('[data-jav-world]'); const v = document.querySelector('[data-jav-viewport]').getBoundingClientRect(); const r = w.getBoundingClientRect(); const z = new DOMMatrix(getComputedStyle(w).transform).a; return { x: r.left - v.left, y: r.top - v.top, zoom: z }; })()`);
  const vp = await editor.eval<{ x: number; y: number }>(`(() => { const v = document.querySelector('[data-jav-viewport]').getBoundingClientRect(); return { x: v.left, y: v.top }; })()`);
  const world = { x: (fc.x + fc.w / 2 - vp.x - camera.x) / camera.zoom, y: (fc.y + fc.h / 2 - vp.y - camera.y) / camera.zoom };
  const created = await ctx.rpc<{ comment: { id: string; revision: number; version: string } }>("createComment", { docId: shown.expectedDocId, anchor: { kind: "point", pageId: shown.expectedPageId, ...world }, body: "Revisión del frame web" });
  const pin = await until("botón del comentario sobre el frame", () => editor.eval<{ x: number; y: number; w: number; h: number; chrome: boolean } | null>(
    `(() => { const b = document.querySelector('button[aria-label^="Abrir comentario"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, chrome: b.hasAttribute('data-jav-chrome') }; })()`), 10_000).catch(() => null);
  const underPin = await until("vista oculta bajo el comentario", async () => {
    const r = await lastRect();
    return r && r.w === 0 && r.h === 0 ? r : null;
  }, 5000).catch(() => null);
  await shot("4c-comentario");
  check("un comentario sobre el frame oculta la vista nativa", !!pin?.chrome && !!underPin, JSON.stringify({ pin, frame: fc }));
  await ctx.rpc("setCommentResolved", { docId: shown.expectedDocId, id: created.comment.id, expectedRevision: created.comment.revision, expectedVersion: created.comment.version, resolved: true });
  const afterPin = await until("vista de vuelta tras resolver el comentario", async () => {
    const r = await lastRect();
    return r && r.w > 0 ? r : null;
  }, 5000).catch(() => null);
  check("resuelto el comentario, la vista vuelve sobre el frame", !!afterPin, JSON.stringify(afterPin));

  // «Captura»: el relleno del frame pasa a ser la imagen de lo visible (y la preferencia del lateral no cambia).
  await click('[data-web-frame-bar] button[aria-label^="Captura"]');
  const take = await until("toma del frame", async () => (await editor.eval<{ m: Message }[]>("window.__f4.sent.filter((s) => s.m.type === 'capture:take')")).at(-1)?.m);
  const done = await until("capture:done de la toma", async () => (await ctx.received()).find((x) => x.m.type === "capture:done" && x.m.ref === take.ref)?.m, 30_000);
  const [node] = await ctx.nodes([ID]);
  const fill = node?.fill as { type?: string; src?: string } | undefined;
  check("«Captura» guarda la imagen como relleno del frame", done.ok === true && fill?.type === "image" && take.output === "image" && take.fillFrame === ID, JSON.stringify({ ok: done.ok, fill: fill?.type }));
  check("la preferencia «Como imagen» del lateral no cambia", (await editor.eval<string | null>("localStorage.getItem('jav.capture.output')")) !== "image");

  // Pantalla completa: «Salir» se pinta en la ventana (no desplazado por la cabecera) y la vista nativa ocupa el hueco
  // medido debajo de la franja, sin tocarla.
  await click('[data-web-frame-bar] button[aria-label="Pantalla completa"]');
  const present = await until("pantalla completa con la vista colocada", async () => {
    const boxes = await editor.eval<{ bar: { x: number; y: number; w: number; h: number }; exit: { x: number; y: number; w: number; h: number }; area: { x: number; y: number; w: number; h: number } } | null>(
      `(() => { const q = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
        const bar = q('[data-web-present-bar]'), area = q('[data-web-present-area]'), exit = q('[data-web-present-bar] button'); return bar && area && exit ? { bar, area, exit } : null; })()`);
    const r = await lastRect();
    // La ventana puede estar animando a pantalla completa: se espera a que el rectángulo coincida con el hueco.
    return boxes && r && r.w > 0 && near(r.x, boxes.area.x) && near(r.y, boxes.area.y) && near(r.w, boxes.area.w) && near(r.h, boxes.area.h) ? { ...boxes, r } : null;
  }, 15_000).catch(() => null);
  await shot("5-pantalla-completa");
  const exitClear = !!present && present.exit.y + present.exit.h <= present.r.y && present.bar.y === 0;
  check("pantalla completa: «Salir» queda en la franja de la ventana, fuera de la vista nativa medida", exitClear, JSON.stringify(present));
  await click('[data-web-present-bar] button');
  const leftPresent = await until("de vuelta al lienzo con la web viva", async () => {
    const back = !(await editor.eval<boolean>("!!document.querySelector('[data-web-present]')")) && await editor.eval<boolean>(`!!document.querySelector('[data-web-frame-bar] button[aria-pressed="true"]')`);
    return back || null;
  }, 10_000).catch(() => null);
  check("«Salir» vuelve al lienzo con la web viva", !!leftPresent);
  await until("fuera de la pantalla completa del sistema", () => editor.eval<boolean>("!document.fullscreenElement"), 10_000).catch(() => null);
  await settled();

  // Esc con el teclado en la página: sale del modo vivo y la página no lo recibe.
  await guest.eval("(window.__esc = 0, addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__esc++; }, true), true)");
  await guest.send("Page.bringToFront").catch(() => {});
  await guest.eval("(document.body.tabIndex = -1, document.body.focus(), true)");
  const escapesBefore = Number((await ctx.lastState())?.canvasEscape ?? 0);
  for (const type of ["rawKeyDown", "keyUp"]) await guest.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  const exited = await until("salir del modo vivo con Esc", async () => {
    const s = await ctx.lastState();
    return s && (s.state === "closed" || Number(s.canvasEscape ?? 0) > escapesBefore) && !(await editor.eval<boolean>(`!!document.querySelector('[data-web-frame-bar] button[aria-pressed="true"]')`)) ? s : null;
  }, 15_000).catch(() => null);
  const pageSawEscape = await guest.eval<number>("window.__esc").catch(() => -1);
  check("Esc en la página sale del modo vivo", !!exited, JSON.stringify({ state: exited?.state, canvasEscape: exited?.canvasEscape }));
  check("la página no recibe ese Esc", pageSawEscape === 0, `keydown en la página: ${pageSawEscape}`);
  guest.close();
  await until("vista cerrada", async () => (await ctx.lastState())?.state === "closed", 15_000).catch(() => null);
  await shot("5-editando");

  // Reabrir el documento: el frame enseña su imagen y no se pide nada.
  const before = ctx.pageRequests();
  await editor.send("Page.reload", { ignoreCache: false });
  await until("editor de vuelta", () => editor.eval<boolean>(`!!document.querySelector('[data-jav-world] [data-jav-id="${ID}"]')`), 30_000);
  await delay(2500);
  check("reabrir el documento no carga la web", ctx.pageRequests() === before, `${ctx.pageRequests() - before} peticiones nuevas`);
  check("sin web viva al reabrir (hueco o imagen, nunca la vista)", !(await editor.eval<boolean>("!!document.querySelector('[data-web-frame-state]')")));
  await shot("6-reabierto");
  return metrics;
}

/** Página del fixture: alta (para el scroll) y con el ancho de layout a la vista. */
export const WEB_FRAME_FIXTURE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Frame web</title>
<style>body{margin:0;font:16px system-ui;background:#f4f4f5;color:#18181b}header{position:sticky;top:0;background:#2563eb;color:#fff;padding:16px;font-weight:600}
section{height:420px;margin:12px;border-radius:12px;background:linear-gradient(#fff,#dbeafe);display:grid;place-items:center;font-size:28px}#w{position:fixed;right:8px;bottom:8px;background:#111;color:#fff;padding:4px 8px;border-radius:6px;font-size:12px}</style>
</head><body><header>Frame web · fixture</header><section>Uno</section><section>Dos</section><section>Tres</section><section>Cuatro</section>
<div id="w"></div><script>const w=document.getElementById("w");const f=()=>{w.textContent=innerWidth+"×"+innerHeight+" · dpr "+devicePixelRatio.toFixed(2)};addEventListener("resize",f);f();</script></body></html>`;
