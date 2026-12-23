import assert from "node:assert/strict";
import type { ServerResponse } from "node:http";
import { walk } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";

export const SESSION_PAGE = "/browser-session.html";
const COOKIES = "/browser-session-cookies";
const INITIAL_TEXT = "Página de prueba";
const LIVE_TEXT = "Pestaña conservada";
const SLOT = "[data-capture-view]";
const SLOT_READY = SLOT + ":not([data-view-hidden])";
const ADDRESS = SLOT_READY + " [data-capture-address]";
const BAR = '[role="group"][aria-label="Navegador de captura"]';
const TOOL = 'button[aria-label="Navegador web"]';
const CLOSE = SLOT + ' button[aria-label="Cerrar navegador de captura"]';
const PRIMARY = SLOT_READY + " [data-capture-primary]";

export function browserSessionFixture(path: string, cookie: string | undefined, res: ServerResponse): boolean {
  if (path === SESSION_PAGE) {
    res.writeHead(200, { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="es"><meta charset="utf-8"><link rel="icon" href="data:,">
      <title>Sesión de prueba</title><body style="font: 24px Arial; color: #202020; background: white">
      <main><h1>${INITIAL_TEXT}</h1></main></body></html>`);
    return true;
  }
  if (path === `${COOKIES}/seed`) {
    res.writeHead(204, { "cache-control": "no-store", "set-cookie": [
      "jav_persistent=ok; Max-Age=600; Path=/; HttpOnly; SameSite=Lax",
      "jav_session=ok; Path=/; HttpOnly; SameSite=Lax",
    ] });
    res.end();
    return true;
  }
  if (path !== COOKIES) return false;
  const cookies = cookie?.split(/;\s*/) ?? [];
  res.writeHead(200, { "cache-control": "no-store", "content-type": "application/json" });
  res.end(JSON.stringify({ persistentCookie: cookies.includes("jav_persistent=ok"), sessionCookie: cookies.includes("jav_session=ok") }));
  return true;
}

type Message = Record<string, unknown>;
interface Page {
  eval<T>(expression: string): Promise<T>;
}
interface SessionCheck {
  editor: Page & { send(method: string, params: Message): Promise<unknown> };
  url: string;
  openPage(): Promise<Page & { id: string; close(): void }>;
  documentRequests(): number;
  until<T>(label: string, probe: () => Promise<T | null | undefined | false>): Promise<T>;
  send(body: Message): Promise<{ ref: string }>;
  reply(type: string, ref: string): Promise<{ m: Message }>;
  received(): Promise<{ m: Message }[]>;
  capturedNodes(id: string): Promise<JavNode[]>;
  check(name: string, ok: boolean, detail?: string): void;
}

interface SessionState {
  timeOrigin: number;
  text: string;
  tab: string | null;
  local: string | null;
  persistentCookie: boolean;
  sessionCookie: boolean;
}

export async function checkBrowserSession({ editor, url, openPage, documentRequests, until, send, reply, received, capturedNodes, check }: SessionCheck) {
  async function command(body: Message, type: string) {
    const { ref } = await send(body);
    const { m } = await reply(type, ref);
    assert.equal(m.ok, true, JSON.stringify(m));
    return m;
  }
  async function click(selector: string) {
    await until(`botón disponible: ${selector}`, () => editor.eval<boolean>(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return false;
      button.click();
      return true;
    })()`));
  }
  async function action(selector: string, type: string) {
    const mark = (await received()).length;
    await click(selector);
    const result = await until(type, async () => (await received()).slice(mark).find(x => x.m.type === type)?.m);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  }
  async function open() {
    await action(TOOL, "capture:opened");
    await until("barra dentro del panel integrado", () => editor.eval<boolean>(
      `!!document.querySelector(${JSON.stringify(`${SLOT_READY} ${BAR} [data-capture-address]`)})`,
    ));
  }
  async function close() {
    await action(CLOSE, "capture:closed");
    await until("panel cerrado con la X", () => editor.eval<boolean>(`!document.querySelector(${JSON.stringify(SLOT)})`));
  }
  async function navigate() {
    assert.ok(await editor.eval<boolean>(`(() => {
      const address = document.querySelector(${JSON.stringify(ADDRESS)});
      address.focus();
      address.select();
      return document.activeElement === address;
    })()`));
    await editor.send("Input.insertText", { text: url });
    for (const type of ["keyDown", "keyUp"]) {
      await editor.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    }
  }
  async function readPage(seed = false) {
    const page = await openPage();
    try {
      await until("página local lista", () => page.eval<boolean>("document.readyState === 'complete'"));
      if (seed) await page.eval(`(async () => {
        if (!(await fetch(${JSON.stringify(COOKIES + "/seed")})).ok) throw new Error("No se crearon las cookies de prueba");
        sessionStorage.setItem("jav_tab", "ok");
        localStorage.setItem("jav_local", "ok");
        document.querySelector("h1").textContent = ${JSON.stringify(LIVE_TEXT)};
      })()`);
      const state = await page.eval<SessionState>(`(async () => ({
        timeOrigin: performance.timeOrigin, text: document.querySelector("h1").textContent,
        tab: sessionStorage.getItem("jav_tab"), local: localStorage.getItem("jav_local"),
        ...await (await fetch(${JSON.stringify(COOKIES)})).json(),
      }))()`);
      return { id: page.id, state };
    } finally {
      page.close();
    }
  }

  const settings = await command({ type: "capture:saveSettings", remember: true }, "capture:settings");
  assert.equal((settings.settings as { remember?: boolean } | undefined)?.remember, true);
  assert.equal(await editor.eval(`!!document.querySelector(${JSON.stringify(BAR)})`), false, "El navegador debe empezar cerrado");
  // Observar montajes entre consultas CDP, incluso si el nodo se retira antes del próximo cuadro.
  await editor.eval(`(() => {
    const slot = ${JSON.stringify(SLOT)};
    const floating = ${JSON.stringify(BAR + `:not(${SLOT} *)`)};
    window.__sessionFloating = false;
    new MutationObserver(records => {
      window.__sessionFloating ||= !!document.querySelector(floating) || records.some(record =>
        !record.target.closest?.(slot) && [...record.addedNodes].some(node =>
          node instanceof Element && (node.matches(floating) || node.querySelector(floating))));
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "aria-label"] });
  })()`);
  await open();
  await navigate();
  const first = await readPage(true);
  assert.ok(Number.isFinite(first.state.timeOrigin));
  assert.deepEqual(first.state, {
    timeOrigin: first.state.timeOrigin, text: LIVE_TEXT, tab: "ok", local: "ok", persistentCookie: true, sessionCookie: true,
  });
  assert.equal(documentRequests(), 1, "Una sola navegación inicial al fixture");
  check("el primer clic abre el panel sin montar barra flotante", !await editor.eval<boolean>("window.__sessionFloating"));

  await close();
  await open();
  const reopened = await readPage();
  assert.deepEqual(reopened, first, "La X debe conservar la pestaña, el documento y la sesión");
  const target = new URL(url);
  assert.equal(await editor.eval(`document.querySelector(${JSON.stringify(ADDRESS)}).value`), target.host + target.pathname);

  const done = await action(PRIMARY, "capture:done");
  assert.ok(typeof done.id === "string" && done.id, "La captura de capas debe devolver la raíz insertada");
  const nodes = await capturedNodes(done.id);
  let editableText = false;
  walk(nodes, node => { if (node.type === "text" && node.text === LIVE_TEXT) editableText = true; });
  assert.equal(editableText, true, "El documento debe contener como texto editable el cambio de la pestaña conservada");
  assert.equal(documentRequests(), 1, "Reabrir y capturar no deben recargar la página");
  check("la X conserva la misma pestaña y sus datos, y permite capturar capas sin recarga", true);

  await close();
  await command({ type: "capture:clearData" }, "capture:cleared");
  await open();
  await navigate();
  const cleared = await readPage();
  assert.notEqual(cleared.state.timeOrigin, first.state.timeOrigin, "El documento anterior no debe sobrevivir al borrado");
  assert.deepEqual(cleared.state, {
    timeOrigin: cleared.state.timeOrigin, text: INITIAL_TEXT, tab: null, local: null, persistentCookie: false, sessionCookie: false,
  });
  check("borrar los datos elimina ambas cookies y ambos almacenamientos", true);
}
