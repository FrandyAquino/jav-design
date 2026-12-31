import { clickHeaderAction } from "./headerActions.ts";
/**
 * Sprint 6 · QA reproducible de Capas (buscar y filtrar) y de gestionar Documentos (renombrar, duplicar, borrar).
 * Estados `s6-*` de `scripts/ui-shots.ts`. Sin efectos al importarlo: `ui-shots.ts` llama a `statesSprint6(ctx)`.
 *
 * Aislamiento:
 * - Todo corre contra el servidor aislado de ui-shots (carpeta temporal, `JAV_PRIVATE_DIR` temporal, puerto propio).
 * - Cada estado crea sus documentos `S6 …` por RPC y los borra al terminar por el mismo camino que usa el editor
 *   (WS `doc:delete`); nunca toca `jav-starter` ni los demás documentos de la copia.
 * - «Último documento» y «sin conexión» levantan un segundo servidor vacío en `--port + 2000` (carpeta y claves
 *   propias), navegan hacia él y vuelven; así no se borra nada del servidor compartido.
 */
import type { Page } from "./page.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Lo que estos estados usan de la página de ui-shots. */
export type S6Page = Page;

export interface S6Ctx {
  rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>;
  expect: (state: string, ok: boolean, message: string) => void;
  shotAs: (p: S6Page, name: string) => Promise<void>;
  notes: Record<string, string>;
  /** `WATCH_OPS` y `takeOps` de ui-shots: registran los mensajes `ops` que el editor envía. */
  watchOps: string;
  takeOps: (p: S6Page) => Promise<{ intent?: string; ops: { op: string; id: string }[] }[]>;
  port: number;
  root: string;
  /** Entorno del servidor aislado (PATH falso de agentes, fuentes sin red…), calculado al pedirlo. */
  serverEnv: () => NodeJS.ProcessEnv;
}

export interface S6State {
  about: string;
  run: (p: S6Page) => Promise<void>;
  after?: (p: S6Page) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan el foco o un diálogo abierto a propósito (no se hace blur antes de capturar). */
export const S6_KEEP_FOCUS = ["s6-layers-keyboard", "s6-layers-rename", "s6-doc-rename", "s6-doc-delete-cancel", "s6-doc-last", "s6-doc-offline", "s6-regression-new"];
/** Estados que dejan anchos de panel en localStorage. */
export const S6_DIRTY = ["s6-layers-narrow"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const KEYS = {
  Enter: ["Enter", "Enter", 13],
  Escape: ["Escape", "Escape", 27],
  Tab: ["Tab", "Tab", 9],
  Down: ["ArrowDown", "ArrowDown", 40],
  Up: ["ArrowUp", "ArrowUp", 38],
  Left: ["ArrowLeft", "ArrowLeft", 37],
  Right: ["ArrowRight", "ArrowRight", 39],
  Home: ["Home", "Home", 36],
  End: ["End", "End", 35],
  F2: ["F2", "F2", 113],
} as const;
type KeyName = keyof typeof KEYS;
const press = (p: S6Page, k: KeyName) => {
  const [key, code, vk] = KEYS[k];
  return p.key(key, code, vk);
};

type N = Record<string, unknown> & { id: string; children?: N[] };
const text = (id: string, name: string, extra: Record<string, unknown> = {}): N => ({ id, type: "text", name, text: name, fontSize: 14, color: "#111111", ...extra });
const rect = (id: string, name: string, extra: Record<string, unknown> = {}): N => ({ id, type: "rect", name, x: 0, y: 0, width: 24, height: 24, fill: "#CCCCCC", ...extra });

/**
 * Nombres con acentos y eñe a propósito («Título», «Ñandú», «Menú», «Botón»). Árbol:
 *   Pantalla Inicio ─ Cabecera ─ Título principal · Menú (icono) · Leyenda oculta (oculta)
 *                   └ Tarjetas ─ Tarjeta Única ─ Precio Ñandú · Fondo (bloqueado)
 *   Grupo Logos ─ Logo A · Logo B          Panel Lateral ─ Título lateral · Nota
 *   Botón Primario (componente) ─ Etiqueta
 *   Tarjeta Slot (componente, dos slots «Cuerpo» y «Acciones»)
 *   Pantalla Slots ─ Tarjeta de prueba (instancia) ─ [slot Cuerpo] Contenido en slot
 */
export const FIXTURE: N[] = [
  {
    id: "s6-home", type: "frame", name: "Pantalla Inicio", x: 0, y: 0, width: 480, height: 640, layout: "vertical", gap: 8, padding: 16, fill: "#FFFFFF",
    children: [
      { id: "s6-header", type: "frame", name: "Cabecera", width: "fill", height: 80, layout: "horizontal", gap: 8, children: [text("s6-title", "Título principal", { text: "Bienvenida" }), { id: "s6-menu", type: "icon", name: "Menú", icon: "menu", width: 20, height: 20 }, text("s6-sub", "Leyenda oculta", { visible: false })] },
      {
        id: "s6-cards", type: "frame", name: "Tarjetas", width: "fill", height: 200, layout: "vertical", gap: 8,
        children: [{ id: "s6-card1", type: "frame", name: "Tarjeta Única", width: "fill", height: 60, children: [text("s6-price", "Precio Ñandú")] }, rect("s6-bg", "Fondo", { locked: true, width: 100, height: 40 })],
      },
    ],
  },
  { id: "s6-group", type: "group", name: "Grupo Logos", x: 520, y: 0, children: [rect("s6-logoa", "Logo A"), rect("s6-logob", "Logo B", { x: 40 })] },
  { id: "s6-side", type: "frame", name: "Panel Lateral", x: 520, y: 120, width: 240, height: 200, layout: "vertical", gap: 8, padding: 12, children: [text("s6-side-title", "Título lateral"), text("s6-side-note", "Nota")] },
  { id: "s6-btn", type: "frame", name: "Botón Primario", reusable: true, x: 520, y: 360, width: 160, height: 40, layout: "horizontal", padding: 8, radius: 8, fill: "#0362F3", children: [text("s6-btn-label", "Etiqueta", { color: "#FFFFFF" })] },
  {
    id: "s6-comp-card", type: "frame", name: "Tarjeta Slot", reusable: true, x: 0, y: 720, width: 260, height: 220, layout: "vertical", gap: 8, padding: 12, fill: "#FFFFFF",
    children: [
      { id: "s6-slot-body", type: "frame", name: "Cuerpo", width: "fill", height: 100, layout: "vertical", gap: 6, slot: {} },
      { id: "s6-slot-actions", type: "frame", name: "Acciones", width: "fill", height: 44, layout: "horizontal", gap: 6, slot: {} },
    ],
  },
  { id: "s6-slots-screen", type: "frame", name: "Pantalla Slots", x: 320, y: 720, width: 320, height: 260, fill: "#F2F2F5", children: [{ id: "s6-inst", type: "instance", ref: "s6-comp-card", name: "Tarjeta de prueba", x: 20, y: 20 }] },
];
const SLOT_CONTENT: N = { id: "s6-slot-content", type: "frame", name: "Contenido en slot", width: 120, height: 28, fill: "#EEF0FF" };
/** Capas del fixture (también las de dentro de la instancia, que son hijos reales). */
const countNodes = (nodes: readonly N[]): number => nodes.reduce((n, x) => n + 1 + countNodes(x.children ?? []), 0);
export const FIXTURE_TOTAL = countNodes(FIXTURE) + 1;

const SEARCH = `document.querySelector('input[aria-label="Buscar capas"]')`;
const TREE = `document.querySelector('[role="tree"][aria-label="Capas"]')`;
const HEADER_DOC = `document.querySelector('header button[aria-label^="Documento: "]')`;

const setNative = (selectorExpr: string, value: string) =>
  `(() => { const el = ${selectorExpr}; if (!(el instanceof HTMLInputElement)) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`;
const CLICK = `new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })`;

async function until(p: S6Page, expr: string, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
    await p.wait(100);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

const treeIds = (p: S6Page) => p.eval<string[]>(`[...(${TREE}?.querySelectorAll('[role="treeitem"]') ?? [])].map((r) => r.getAttribute("data-layer-id"))`);
const contextIds = (p: S6Page) => p.eval<string[]>(`[...document.querySelectorAll('[role="treeitem"][data-layer-context]')].map((r) => r.getAttribute("data-layer-id"))`);
const matchIds = async (p: S6Page) => {
  const all = await treeIds(p);
  const ctx = new Set(await contextIds(p));
  return all.filter((id) => !ctx.has(id));
};
const activeLayer = (p: S6Page) => p.eval<string>(`document.activeElement?.getAttribute?.("data-layer-id") ?? (document.activeElement === ${SEARCH} ? "<buscador>" : document.activeElement?.tagName ?? "")`);
/** Texto del contador (`role="status"` enlazado por aria-describedby; vacío si no hay filtro). */
const statusText = (p: S6Page) => p.eval<string>(`(() => { const i = ${SEARCH}; const id = i?.getAttribute("aria-describedby"); return (id ? document.getElementById(id)?.textContent : "")?.trim() ?? ""; })()`);
const statusIsRole = (p: S6Page) => p.eval<boolean>(`(() => { const id = ${SEARCH}?.getAttribute("aria-describedby"); return !!id && document.getElementById(id)?.getAttribute("role") === "status"; })()`);
const searchValue = (p: S6Page) => p.eval<string>(`${SEARCH}?.value ?? ""`);
const ariaAttr = (p: S6Page, sel: string, attr: string) => p.eval<string | null>(`document.querySelector(${JSON.stringify(sel)})?.getAttribute(${JSON.stringify(attr)}) ?? null`);

async function setSearch(p: S6Page, value: string) {
  const ok = await p.eval<boolean>(setNative(SEARCH, value));
  if (!ok) throw new Error("no encontré input[aria-label=\"Buscar capas\"]");
  await p.wait(200);
}
async function openFilters(p: S6Page) {
  if ((await ariaAttr(p, 'button[aria-label="Filtros de capas"]', "aria-expanded")) !== "true") {
    await p.eval(`(document.querySelector('button[aria-label="Filtros de capas"]')?.dispatchEvent(${CLICK}), true)`);
    await p.wait(200);
  }
}
async function pickFilter(p: S6Page, trigger: "Tipo" | "Estado", option: string) {
  await openFilters(p);
  const opened = await p.eval<boolean>(`(() => { const b = document.querySelector('[role="group"][aria-label="Filtros de capas"] button[aria-label^="${trigger}"]'); b?.dispatchEvent(${CLICK}); return !!b; })()`);
  if (!opened) throw new Error(`no encontré el filtro «${trigger}»`);
  await p.wait(250);
  const ok = await p.eval<boolean>(`(() => { const o = [...document.querySelectorAll('[role="menuitemradio"]')].find((x) => x.textContent.trim() === ${JSON.stringify(option)}); o?.dispatchEvent(${CLICK}); return !!o; })()`);
  if (!ok) throw new Error(`no encontré la opción «${option}» de «${trigger}»`);
  await p.wait(250);
}
const filterLabels = (p: S6Page) =>
  p.eval<{ kind: string; state: string }>(`(() => { const g = document.querySelector('[role="group"][aria-label="Filtros de capas"]'); return { kind: g?.querySelector('button[aria-label^="Tipo"]')?.getAttribute("aria-label") ?? "", state: g?.querySelector('button[aria-label^="Estado"]')?.getAttribute("aria-label") ?? "" }; })()`);
const clickByText = (p: S6Page, text: string) =>
  p.eval<boolean>(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); b?.dispatchEvent(${CLICK}); return !!b; })()`);
const noticesText = (p: S6Page) =>
  p.eval<string>(`[...document.querySelectorAll('[role="region"][aria-label="Avisos"] *')].filter((e) => e.childElementCount === 0 && !e.closest(".sr-only")).map((e) => e.textContent.trim()).filter(Boolean).join(" · ")`);
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
const fmt = (xs: readonly unknown[]) => JSON.stringify(xs);

interface Session {
  start: string;
  created: { id: string; name: string }[];
}
let session: Session | null = null;
let isolated: { port: number; dir: string; proc: ChildProcess } | null = null;

type Managed = { type?: string; ok?: boolean; error?: string; id?: string; name?: string; active?: string; created?: boolean };
/** Una acción de documento por un WS propio de la página (mismo origen y mismo camino que el editor). */
function pageManage(p: S6Page, type: "doc:rename" | "doc:duplicate" | "doc:delete", body: Record<string, unknown>): Promise<Managed> {
  return p.eval<Managed>(`new Promise((resolve) => {
    const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    const ref = "s6-" + Math.random().toString(36).slice(2);
    const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ type: ${JSON.stringify(type)}, ref, ...${JSON.stringify(body)} }));
    ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.type === "doc:managed" && m.ref === ref) done(m); } catch {} };
    ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
  })`);
}

export function statesSprint6(ctx: S6Ctx): Record<string, S6State> {
  const { rpc, expect, shotAs, notes } = ctx;
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});
  const nodeOf = async (docId: string, id: string) => ((await rpc<{ nodes: Record<string, unknown>[] }>("getNodes", { ids: [id], depth: 1, docId })).nodes[0] ?? null) as { id?: string; name?: string } | null;

  /** Crea un documento en blanco, lo abre y lo recuerda para borrarlo al salir. */
  async function createDoc(p: S6Page, name: string, populate: () => Promise<void>): Promise<string> {
    for (let i = 0; i < 3; i++) await press(p, "Escape");
    if (!session) session = { start: (await list()).active, created: [] };
    const { id } = await rpc<{ id: string }>("createDocument", { name, template: "blank" });
    session.created.push({ id, name });
    await populate();
    await p.reload();
    await until(p, `${HEADER_DOC}?.getAttribute("aria-label") === ${JSON.stringify(`Documento: ${name}`)}`, 10_000, `el documento «${name}» en la barra`);
    return id;
  }
  async function createLayersDoc(p: S6Page, name = "S6 Capas") {
    const id = await createDoc(p, name, async () => {
      await rpc("batch", { agent: "ui-shots", ops: FIXTURE.map((node) => ({ op: "insert", node })) });
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "insert", parent: "s6-inst/s6-slot-body", node: SLOT_CONTENT }] });
    });
    await p.tab("Capas");
    await until(p, `${TREE}?.querySelector('[data-layer-id="s6-home"]')`, 10_000, "las capas del fixture");
    return id;
  }
  async function createMarkDoc(p: S6Page, name: string) {
    return createDoc(p, name, async () => {
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "insert", node: { id: "s6-mark", type: "frame", name: "Marca S6", x: 0, y: 0, width: 200, height: 120, fill: "#E5484D" } }] });
    });
  }

  /** Borra los documentos creados (WS `doc:delete`, como el editor) y devuelve el abierto de partida. */
  async function cleanup(p: S6Page) {
    await backToMain(p);
    for (let i = 0; i < 3; i++) await press(p, "Escape").catch(() => undefined);
    await p.eval(`(localStorage.removeItem("jav.panel.layers"), true)`).catch(() => undefined);
    if (!session) return;
    const s = session;
    session = null;
    try {
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(900); // guardados pendientes
      for (const c of s.created) {
        const live = (await list()).documents.find((d) => d.id === c.id);
        if (live) await pageManage(p, "doc:delete", { id: c.id, name: live.name });
      }
      // Copias hechas por los estados: cualquier «S6 …» que quede.
      for (const d of (await list()).documents) if (d.name.startsWith("S6 ") && d.id !== s.start) await pageManage(p, "doc:delete", { id: d.id, name: d.name });
    } finally {
      await p.reload();
      await p.tab("Capas");
    }
  }
  const guard = (body: (p: S6Page) => Promise<void>) => async (p: S6Page) => {
    try {
      await body(p);
    } catch (err) {
      await cleanup(p).catch(() => undefined);
      throw err;
    }
  };
  const layerState = (about: string, body: (p: S6Page) => Promise<void>, opts: { timeout?: number } = {}): S6State => ({ about, timeout: opts.timeout ?? 60_000, run: guard(body), after: cleanup });

  // ——— Servidor aislado para «último documento» y «sin conexión» ———
  async function enterIsolated(p: S6Page, tag: string) {
    const port = ctx.port + 2000;
    const busy = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) }).then(() => true, (e: Error) => e.name === "TimeoutError");
    if (busy) throw new Error(`el puerto ${port} (segundo servidor de QA) ya está en uso`);
    const dir = mkdtempSync(join(tmpdir(), `jav-s6-${tag}-`));
    mkdirSync(join(dir, "documents"));
    const proc = spawn(join(ctx.root, "node_modules/.bin/tsx"), ["src/server/main.ts"], {
      cwd: ctx.root,
      env: { ...ctx.serverEnv(), JAV_PORT: String(port), JAV_DOCS_DIR: join(dir, "documents"), JAV_PRIVATE_DIR: join(dir, "private") },
      stdio: "ignore",
      detached: true,
    });
    isolated = { port, dir, proc };
    const t0 = Date.now();
    while (Date.now() - t0 < 20_000 && !(await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false))) await sleep(200);
    if (!(await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false))) throw new Error("el segundo servidor no arrancó");
    await p.send("Page.navigate", { url: `http://localhost:${port}/` });
    await until(p, `${HEADER_DOC}`, 20_000, "el editor del segundo servidor");
    await p.wait(500);
    return port;
  }
  const isoRpc = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    if (!isolated) throw new Error("sin segundo servidor");
    const res = await fetch(`http://127.0.0.1:${isolated.port}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "ui-shots" }, body: JSON.stringify({ method, params }) });
    const body = (await res.json()) as { ok: boolean; error?: string; result?: T };
    if (!body.ok) throw new Error(`rpc ${method}: ${body.error}`);
    return body.result as T;
  };
  function killIsolated() {
    const iso = isolated;
    isolated = null;
    if (!iso) return;
    try {
      if (iso.proc.pid) process.kill(-iso.proc.pid, "SIGKILL");
    } catch {
      // Ya estaba muerto.
    }
    rmSync(iso.dir, { recursive: true, force: true });
  }
  async function backToMain(p: S6Page) {
    if (!isolated) return;
    killIsolated();
    await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/` });
    await until(p, `${HEADER_DOC}`, 20_000, "el editor principal").catch(() => undefined);
    await p.wait(600);
  }

  const menuOpen = `document.querySelector('[role="menu"][aria-label="Documentos"]')`;
  async function openMenu(p: S6Page) {
    if (!(await p.eval<boolean>(`!!${menuOpen}`))) {
      await p.eval(`(${HEADER_DOC}?.dispatchEvent(${CLICK}), true)`);
      await p.wait(300);
    }
    if (!(await p.eval<boolean>(`!!${menuOpen}`))) throw new Error("no se abrió el menú «Documentos»");
  }
  const menuItems = (p: S6Page) =>
    p.eval<{ role: string; text: string; disabled: boolean; tip: string }[]>(`[...(${menuOpen}?.querySelectorAll('[role^="menuitem"]') ?? [])].map((b) => ({ role: b.getAttribute("role"), text: b.textContent.trim(), disabled: b.getAttribute("aria-disabled") === "true", tip: b.getAttribute("data-tip") ?? "" }))`);
  const clickMenuItem = (p: S6Page, label: string) =>
    p.eval<boolean>(`(() => { const b = [...(${menuOpen}?.querySelectorAll('[role="menuitem"]') ?? [])].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.dispatchEvent(${CLICK}); return !!b; })()`);
  async function openAction(p: S6Page, label: string) {
    await openMenu(p);
    if (!(await clickMenuItem(p, label))) throw new Error(`no encontré «${label}» en el menú`);
    await p.wait(350);
  }
  const DIALOG = `document.querySelector('[data-jav-document-dialog]')`;
  const dialogInfo = (p: S6Page) =>
    p.eval<{ kind: string; role: string; title: string; desc: string; error: string; focus: string; submitDisabled: boolean; submit: string; selection: [number, number] | null; modal: string } | null>(`(() => {
      const d = ${DIALOG};
      if (!d) return null;
      const a = document.activeElement;
      const submit = d.querySelector('button[type="submit"]');
      return {
        kind: d.getAttribute("data-jav-document-dialog"), role: d.getAttribute("role"), modal: d.getAttribute("aria-modal"),
        title: document.getElementById("document-dialog-title")?.textContent.trim() ?? "", desc: document.getElementById("document-dialog-desc")?.textContent.trim() ?? "",
        error: document.getElementById("document-dialog-error")?.textContent.trim() ?? "",
        focus: a instanceof HTMLInputElement ? "input:" + a.getAttribute("aria-label") : a instanceof HTMLButtonElement ? "button:" + (a.getAttribute("aria-label") ?? a.textContent.trim()) : a?.tagName ?? "",
        submitDisabled: submit?.getAttribute("aria-disabled") === "true", submit: submit?.textContent.trim() ?? "",
        selection: a instanceof HTMLInputElement ? [a.selectionStart, a.selectionEnd] : null,
      };
    })()`);
  const submitDialog = (p: S6Page) => p.eval<boolean>(`(() => { const b = ${DIALOG}?.querySelector('button[type="submit"]'); b?.dispatchEvent(${CLICK}); return !!b; })()`);
  const headerLabel = (p: S6Page) => p.eval<string>(`${HEADER_DOC}?.getAttribute("aria-label") ?? ""`);
  const focusIsHeader = (p: S6Page) => p.eval<boolean>(`document.activeElement === ${HEADER_DOC}`);
  async function waitDialogClosed(p: S6Page, what: string, ms = 8000) {
    await until(p, `!${DIALOG}`, ms, what);
  }

  return {
    // ═════════════════════════ CAPAS ═════════════════════════
    "s6-layers-search": layerState(
      "Sprint 6 · Capas: «titulo»/«TÍTULO »/«nandu» encuentran «Título…»/«Ñandú» sin distinguir acentos ni mayúsculas; ancestros como contexto (data-layer-context), ramas plegadas se ven abiertas, contador en role=status",
      async (p) => {
        const N = "s6-layers-search";
        await createLayersDoc(p);
        expect(N, !(await treeIds(p)).includes("s6-title"), "sin filtro «Título principal» (nivel 2) ya se ve: el plegado inicial cambió");
        expect(N, (await statusText(p)) === "", "el contador tiene texto sin filtro");
        await setSearch(p, "titulo");
        expect(N, sameSet(await matchIds(p), ["s6-title", "s6-side-title"]), `coincidencias de «titulo»: ${fmt(await matchIds(p))}`);
        expect(N, sameSet(await contextIds(p), ["s6-home", "s6-header", "s6-side"]), `contexto de «titulo»: ${fmt(await contextIds(p))}`);
        expect(N, fmt(await treeIds(p)) === fmt(["s6-home", "s6-header", "s6-title", "s6-side", "s6-side-title"]), `filas visibles: ${fmt(await treeIds(p))}`);
        expect(N, (await statusText(p)) === `2 de ${FIXTURE_TOTAL} capas`, `contador: «${await statusText(p)}»`);
        expect(N, await statusIsRole(p), "el contador no es role=status");
        await shotAs(p, `${N}-titulo`);
        await setSearch(p, "  TÍTULO ");
        expect(N, sameSet(await matchIds(p), ["s6-title", "s6-side-title"]), `«  TÍTULO » (mayúsculas, acento y espacios): ${fmt(await matchIds(p))}`);
        await setSearch(p, "nandu");
        expect(N, fmt(await matchIds(p)) === fmt(["s6-price"]), `«nandu» → ${fmt(await matchIds(p))}`);
        expect(N, sameSet(await contextIds(p), ["s6-home", "s6-cards", "s6-card1"]), `ancestros de «Precio Ñandú»: ${fmt(await contextIds(p))}`);
        expect(N, (await statusText(p)) === `1 de ${FIXTURE_TOTAL} capas`, `contador singular: «${await statusText(p)}»`);
        await setSearch(p, "ñandú");
        expect(N, fmt(await matchIds(p)) === fmt(["s6-price"]), `«ñandú» → ${fmt(await matchIds(p))}`);
        await setSearch(p, "menu");
        expect(N, fmt(await matchIds(p)) === fmt(["s6-menu"]), `«menu» (icono «Menú») → ${fmt(await matchIds(p))}`);
        await setSearch(p, "titulo");
        notes[N] = `fixture ${FIXTURE_TOTAL} capas`;
      },
    ),

    "s6-layers-empty": layerState("Sprint 6 · Capas: sin resultados — mensaje, contador «Sin coincidencias…», «Limpiar búsqueda y filtros» devuelve el foco al buscador; ↓ no mueve el foco", async (p) => {
      const N = "s6-layers-empty";
      await createLayersDoc(p);
      await setSearch(p, "zzzz");
      expect(N, (await treeIds(p)).length === 0 || (await p.eval<boolean>(`${TREE}?.hidden === true`)), "el árbol sigue visible sin coincidencias");
      const body = await p.eval<string>(`document.body.innerText`);
      expect(N, body.includes("Ninguna capa de esta página coincide."), "falta «Ninguna capa de esta página coincide.»");
      expect(N, (await statusText(p)) === `Sin coincidencias en ${FIXTURE_TOTAL} capas`, `contador: «${await statusText(p)}»`);
      await p.eval(`(${SEARCH}.focus(), true)`);
      await press(p, "Down");
      expect(N, (await activeLayer(p)) === "<buscador>", `↓ sin coincidencias movió el foco a ${await activeLayer(p)}`);
      await shotAs(p, `${N}-none`);
      expect(N, await clickByText(p, "Limpiar búsqueda y filtros"), "no hay botón «Limpiar búsqueda y filtros»");
      await p.wait(300);
      expect(N, (await searchValue(p)) === "", "el texto no se borró");
      expect(N, (await activeLayer(p)) === "<buscador>", `foco tras limpiar: ${await activeLayer(p)}`);
      expect(N, (await treeIds(p)).includes("s6-home"), "el árbol no volvió");
      // Estado vacío por filtros (sin texto): Frames + Ocultas.
      await pickFilter(p, "Tipo", "Frames");
      await pickFilter(p, "Estado", "Ocultas");
      expect(N, (await statusText(p)) === `Sin coincidencias en ${FIXTURE_TOTAL} capas`, `Frames+Ocultas: «${await statusText(p)}»`);
      await shotAs(p, `${N}-filters`);
    }),

    "s6-layers-filters": layerState("Sprint 6 · Capas: filtros de tipo y estado (solos y combinados), marca de filtro activo y «Limpiar» restablece todo", async (p) => {
      const N = "s6-layers-filters";
      await createLayersDoc(p);
      expect(N, (await ariaAttr(p, 'button[aria-label="Filtros de capas"]', "aria-expanded")) === "false", "los filtros empiezan abiertos");
      await openFilters(p);
      expect(N, (await ariaAttr(p, 'button[aria-label="Filtros de capas"]', "aria-expanded")) === "true", "el botón no marca aria-expanded");
      expect(N, (await filterLabels(p)).kind === "Tipo: Todos los tipos" && (await filterLabels(p)).state === "Estado: Cualquier estado", `etiquetas iniciales: ${JSON.stringify(await filterLabels(p))}`);
      await pickFilter(p, "Tipo", "Textos");
      expect(N, sameSet(await matchIds(p), ["s6-title", "s6-sub", "s6-price", "s6-side-title", "s6-side-note", "s6-btn-label"]), `Textos: ${fmt(await matchIds(p))}`);
      expect(N, (await statusText(p)) === `6 de ${FIXTURE_TOTAL} capas`, `contador Textos: «${await statusText(p)}»`);
      expect(N, (await ariaAttr(p, 'button[aria-label="Filtros de capas"]', "data-tip")) === "Filtros de capas (activos)", "el botón no avisa de filtros activos");
      await shotAs(p, `${N}-textos`);
      await pickFilter(p, "Estado", "Ocultas");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-sub"]), `Textos+Ocultas: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Tipo", "Todos los tipos");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-sub"]), `Ocultas: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Estado", "Bloqueadas");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-bg"]), `Bloqueadas: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Estado", "Sin bloquear");
      expect(N, !(await matchIds(p)).includes("s6-bg") && (await matchIds(p)).includes("s6-home"), `Sin bloquear: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Estado", "Cualquier estado");
      await pickFilter(p, "Tipo", "Componentes e instancias");
      expect(N, sameSet(await matchIds(p), ["s6-btn", "s6-comp-card", "s6-inst"]), `Componentes e instancias: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Tipo", "Grupos");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-group"]), `Grupos: ${fmt(await matchIds(p))}`);
      await pickFilter(p, "Tipo", "Imágenes e iconos");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-menu"]), `Imágenes e iconos: ${fmt(await matchIds(p))}`);
      // Texto + tipo + estado a la vez.
      await pickFilter(p, "Tipo", "Textos");
      await pickFilter(p, "Estado", "Visibles");
      await setSearch(p, "titulo");
      expect(N, sameSet(await matchIds(p), ["s6-title", "s6-side-title"]), `«titulo»+Textos+Visibles: ${fmt(await matchIds(p))}`);
      await shotAs(p, `${N}-combinado`);
      // Limpiar restablece texto, tipo y estado (los filtros siguen desplegados).
      expect(N, await clickByText(p, "Limpiar"), "no hay botón «Limpiar»");
      await p.wait(300);
      const labels = await filterLabels(p);
      expect(N, (await searchValue(p)) === "" && labels.kind === "Tipo: Todos los tipos" && labels.state === "Estado: Cualquier estado", `tras Limpiar: texto «${await searchValue(p)}», ${JSON.stringify(labels)}`);
      expect(N, (await statusText(p)) === "", `el contador sigue tras limpiar: «${await statusText(p)}»`);
      expect(N, (await ariaAttr(p, 'button[aria-label="Filtros de capas"]', "data-tip")) === "Filtros de capas", "la marca de filtro activo no se quitó");
      expect(N, !(await treeIds(p)).includes("s6-title"), "tras limpiar no vuelve el plegado normal");
    }),

    "s6-layers-keyboard": layerState("Sprint 6 · Capas con filtro. ↓ desde el buscador enfoca la primera coincidencia. Las flechas, Home y End recorren las filas visibles. Esc borra el texto.", async (p) => {
      const N = "s6-layers-keyboard";
      await createLayersDoc(p);
      await setSearch(p, "titulo");
      const visible = ["s6-home", "s6-header", "s6-title", "s6-side", "s6-side-title"];
      expect(N, (await p.eval<number>(`[...(${TREE}?.querySelectorAll('[role="treeitem"]') ?? [])].filter((r) => r.tabIndex === 0).length`)) === 1, "no hay exactamente una fila tabbable");
      await p.eval(`(${SEARCH}.focus(), true)`);
      await press(p, "Down");
      expect(N, (await activeLayer(p)) === "s6-title", `↓ desde el buscador → ${await activeLayer(p)}`);
      // Los ancestros que dan contexto siguen siendo accesibles desde el árbol.
      await press(p, "Home");
      expect(N, (await activeLayer(p)) === visible[0], `Home tras la primera coincidencia → ${await activeLayer(p)}`);
      for (const id of visible.slice(1)) {
        await press(p, "Down");
        expect(N, (await activeLayer(p)) === id, `↓ esperaba ${id}, foco en ${await activeLayer(p)}`);
      }
      await press(p, "Down");
      expect(N, (await activeLayer(p)) === "s6-side-title", "↓ en la última fila se salió de ella");
      await press(p, "Home");
      expect(N, (await activeLayer(p)) === "s6-home", `Home → ${await activeLayer(p)}`);
      await press(p, "End");
      expect(N, (await activeLayer(p)) === "s6-side-title", `End → ${await activeLayer(p)}`);
      await press(p, "Up");
      expect(N, (await activeLayer(p)) === "s6-side", `↑ → ${await activeLayer(p)}`);
      // →: de un padre abierto baja al primer hijo visible; ←: con filtro no pliega, sube al padre.
      await press(p, "Right");
      expect(N, (await activeLayer(p)) === "s6-side-title", `→ en «Panel Lateral» → ${await activeLayer(p)}`);
      await press(p, "Left");
      expect(N, (await activeLayer(p)) === "s6-side", `← en un hijo → ${await activeLayer(p)}`);
      await press(p, "Left");
      expect(N, (await ariaAttr(p, '[data-layer-id="s6-side"]', "aria-expanded")) === "true" && (await activeLayer(p)) === "s6-side", "← con filtro plegó la rama");
      // Enter selecciona.
      await press(p, "Home");
      await press(p, "Down");
      await press(p, "Down");
      await press(p, "Enter");
      expect(N, (await ariaAttr(p, '[data-layer-id="s6-title"]', "aria-selected")) === "true", "Enter no seleccionó la fila");
      await shotAs(p, `${N}-rows`);
      // Esc en el buscador con texto lo borra.
      await p.eval(`(${SEARCH}.focus(), true)`);
      await press(p, "Escape");
      expect(N, (await searchValue(p)) === "", `Esc no borró el texto: «${await searchValue(p)}»`);
      expect(N, (await statusText(p)) === "", "el contador sigue tras Esc");
    }),

    "s6-layers-dnd": layerState("Sprint 6 · Capas: con filtro no hay arrastre ni plegado (draggable=false, toggle aria-disabled, sin ops enviadas); al limpiar vuelve", async (p) => {
      const N = "s6-layers-dnd";
      await createLayersDoc(p);
      const draggable = (id: string) => p.eval<boolean>(`document.querySelector('[data-layer-id="${id}"]')?.draggable === true`);
      expect(N, await draggable("s6-home"), "sin filtro la fila no es arrastrable");
      await setSearch(p, "titulo");
      expect(N, !(await draggable("s6-title")) && !(await draggable("s6-home")), "con filtro hay filas arrastrables");
      const toggle = `[data-layer-id="s6-header"] button[aria-label^="Plegar"]`;
      expect(N, (await ariaAttr(p, toggle, "aria-disabled")) === "true", "el botón de plegar no es aria-disabled con filtro");
      expect(N, (await ariaAttr(p, toggle, "data-tip")) === "Limpia la búsqueda para reordenar o plegar capas", `tooltip del plegado: ${await ariaAttr(p, toggle, "data-tip")}`);
      await p.eval(ctx.watchOps);
      await p.eval(`(document.querySelector('${toggle}')?.dispatchEvent(${CLICK}), true)`);
      await p.wait(200);
      expect(N, (await ariaAttr(p, '[data-layer-id="s6-header"]', "aria-expanded")) === "true" && (await treeIds(p)).includes("s6-title"), "el clic plegó una rama con filtro");
      // Arrastre sintético (el navegador ya no lo permite; esto fuerza los manejadores).
      await p.eval(`(() => {
        const src = document.querySelector('[data-layer-id="s6-title"]'), dst = document.querySelector('[data-layer-id="s6-side-title"]');
        const dt = new DataTransfer(), r = dst.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 40, clientY: r.top + r.height * 0.9 };
        src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
        dst.dispatchEvent(new DragEvent("dragover", at));
        dst.dispatchEvent(new DragEvent("drop", at));
        src.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
        return true;
      })()`);
      await p.wait(400);
      const ops = await ctx.takeOps(p);
      expect(N, ops.length === 0, `soltar con filtro envió ops: ${JSON.stringify(ops)}`);
      expect(N, (await p.eval<number>(`document.querySelectorAll('[role="treeitem"] > span.pointer-events-none.absolute').length`)) === 0, "quedó un indicador de destino de arrastre");
      await shotAs(p, `${N}-filtered`);
      await setSearch(p, "");
      expect(N, await draggable("s6-home"), "al limpiar la fila no vuelve a ser arrastrable");
      expect(N, (await ariaAttr(p, '[data-layer-id="s6-home"] button[aria-label^="Plegar"]', "aria-disabled")) === null, "al limpiar el plegado sigue desactivado");
    }),

    "s6-layers-fold": layerState("Sprint 6 · Capas: limpiar la búsqueda conserva el plegado manual (lo abierto sigue abierto, lo plegado sigue plegado) y la búsqueda no lo escribe", async (p) => {
      const N = "s6-layers-fold";
      await createLayersDoc(p);
      await p.eval(`(document.querySelector('[data-layer-id="s6-header"] button[aria-label^="Desplegar"]')?.dispatchEvent(${CLICK}), true)`);
      await p.wait(250);
      const before = await treeIds(p);
      expect(N, before.includes("s6-title") && !before.includes("s6-card1"), `plegado manual de partida: ${fmt(before)}`);
      await setSearch(p, "nandu");
      expect(N, (await treeIds(p)).includes("s6-price"), "la búsqueda no abrió la rama de «Precio Ñandú»");
      await setSearch(p, "");
      expect(N, fmt(await treeIds(p)) === fmt(before), `tras limpiar con texto: ${fmt(await treeIds(p))} (antes ${fmt(before)})`);
      // Con el botón «Limpiar» y con el filtro de tipo también.
      await pickFilter(p, "Tipo", "Textos");
      expect(N, (await treeIds(p)).includes("s6-price") && (await treeIds(p)).includes("s6-side-note"), "el filtro de tipo no abrió las ramas");
      expect(N, await clickByText(p, "Limpiar"), "no hay «Limpiar»");
      await p.wait(300);
      expect(N, fmt(await treeIds(p)) === fmt(before), `tras «Limpiar»: ${fmt(await treeIds(p))}`);
      await shotAs(p, `${N}-restored`);
    }),

    "s6-layers-narrow": layerState("Sprint 6 · Capas a 200 px: buscador, filtros y contador sin desborde horizontal ni controles recortados", async (p) => {
      const N = "s6-layers-narrow";
      await createLayersDoc(p);
      await p.eval(`(localStorage.setItem("jav.panel.layers", "200"), true)`);
      await p.reload();
      await until(p, `${TREE}?.querySelector('[data-layer-id="s6-home"]')`, 10_000, "las capas a 200 px");
      await setSearch(p, "titulo");
      await openFilters(p);
      await pickFilter(p, "Tipo", "Componentes e instancias");
      await pickFilter(p, "Tipo", "Textos");
      await pickFilter(p, "Estado", "Sin bloquear");
      const m = await p.eval<{ aside: number; treeOverflow: boolean; searchOverflow: boolean; clipped: string[]; statusOverflow: boolean }>(`(() => {
        const aside = document.querySelector('aside[aria-label^="Capas, librerías"]');
        const ar = aside.getBoundingClientRect();
        const bar = ${SEARCH}.closest("div.shrink-0");
        const tree = ${TREE};
        const clipped = [...bar.querySelectorAll("button, input")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < ar.left - 0.5 || r.right > ar.right + 0.5); }).map((e) => e.getAttribute("aria-label") ?? e.textContent.trim());
        return { aside: Math.round(ar.width), treeOverflow: tree.scrollWidth > tree.clientWidth + 1, searchOverflow: bar.scrollWidth > bar.clientWidth + 1, clipped, statusOverflow: document.documentElement.scrollWidth > innerWidth + 1 };
      })()`);
      expect(N, Math.abs(m.aside - 200) <= 2, `el panel no mide 200 px: ${m.aside}`);
      expect(N, !m.treeOverflow && !m.searchOverflow && !m.statusOverflow, `desborde horizontal: ${JSON.stringify(m)}`);
      expect(N, m.clipped.length === 0, `controles fuera del panel: ${fmt(m.clipped)}`);
      expect(N, (await statusText(p)) !== "", "sin contador a 200 px");
      await shotAs(p, `${N}-filters`);
    }),

    "s6-layers-slots": layerState("Sprint 6 · Capas: filtrar contenido de slots — «contenido» halla la capa hija de la instancia (chip/nombre accesible «en el slot Cuerpo») con instancia y pantalla como contexto; «cuerpo» halla el slot del componente", async (p) => {
      const N = "s6-layers-slots";
      await createLayersDoc(p);
      await setSearch(p, "CONTENIDO");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-slot-content"]), `«CONTENIDO» → ${fmt(await matchIds(p))}`);
      expect(N, sameSet(await contextIds(p), ["s6-slots-screen", "s6-inst"]), `contexto: ${fmt(await contextIds(p))}`);
      const row = await p.eval<{ sr: string; level: string; expanded: string | null } | null>(`(() => { const r = document.querySelector('[data-layer-id="s6-slot-content"]'); const i = document.querySelector('[data-layer-id="s6-inst"]'); return r ? { sr: r.querySelector(".sr-only")?.textContent ?? "", level: r.getAttribute("aria-level"), expanded: i?.getAttribute("aria-expanded") ?? null } : null; })()`);
      expect(N, !!row && row.sr.includes("en el slot Cuerpo"), `nombre accesible del contenido de slot: ${JSON.stringify(row)}`);
      expect(N, row?.level === "3" && row.expanded === "true", `nivel/expansión: ${JSON.stringify(row)}`);
      expect(N, (await statusText(p)) === `1 de ${FIXTURE_TOTAL} capas`, `contador: «${await statusText(p)}»`);
      await shotAs(p, `${N}-content`);
      await setSearch(p, "cuerpo");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-slot-body"]), `«cuerpo» → ${fmt(await matchIds(p))}`);
      expect(N, !(await treeIds(p)).includes("s6-slot-content"), "el contenido del slot aparece buscando el nombre del slot");
      // Tipo «Componentes e instancias» + «slot»: la instancia no tiene «slot» en el nombre.
      await setSearch(p, "");
      await pickFilter(p, "Tipo", "Componentes e instancias");
      expect(N, (await treeIds(p)).includes("s6-inst") && (await treeIds(p)).includes("s6-slots-screen"), "la instancia y su pantalla no salen con el filtro de tipo");
    }),

    "s6-layers-rename": layerState("Sprint 6 · Capas: renombrar con F2 mientras se filtra — la fila deja de coincidir, el foco pasa a una vecina visible y el contador se actualiza", async (p) => {
      const N = "s6-layers-rename";
      await createLayersDoc(p);
      await setSearch(p, "titulo");
      await p.eval(`(document.querySelector('[data-layer-id="s6-title"]')?.focus(), true)`);
      await press(p, "F2");
      await p.wait(250);
      expect(N, await p.eval<boolean>(`!!document.querySelector('input[aria-label="Renombrar capa"]')`), "F2 no abrió el campo «Renombrar capa»");
      expect(N, (await p.eval<boolean>(`(() => { const a = document.activeElement; return a instanceof HTMLInputElement && a.getAttribute("aria-label") === "Renombrar capa"; })()`)), "el campo no tiene el foco");
      await shotAs(p, `${N}-editing`);
      await p.eval(setNative(`document.querySelector('input[aria-label="Renombrar capa"]')`, "Encabezado"));
      await press(p, "Enter");
      await until(p, `!document.querySelector('[data-layer-id="s6-title"]')`, 6000, "que «Título principal» deje de coincidir").catch(() => undefined);
      await p.wait(300);
      expect(N, !(await treeIds(p)).includes("s6-title"), `la capa renombrada sigue en el filtro: ${fmt(await treeIds(p))}`);
      expect(N, (await statusText(p)) === `1 de ${FIXTURE_TOTAL} capas`, `contador tras renombrar: «${await statusText(p)}»`);
      expect(N, (await nodeOf((await list()).active, "s6-title"))?.name === "Encabezado", "el documento no guardó el nombre");
      const focus = await p.eval<string>(`(() => { const a = document.activeElement; return a?.closest?.('[role="tree"]') ? "árbol:" + (a.getAttribute("data-layer-id") ?? "?") : a === ${SEARCH} ? "buscador" : a?.tagName ?? ""; })()`);
      expect(N, focus.startsWith("árbol:") || focus === "buscador", `el foco se perdió tras renombrar: ${focus}`);
      await setSearch(p, "encabezado");
      expect(N, fmt(await matchIds(p)) === fmt(["s6-title"]), `el nuevo nombre no se encuentra: ${fmt(await matchIds(p))}`);
    }),

    // ═════════════════════════ DOCUMENTOS ═════════════════════════
    "s6-doc-rename": layerState("Sprint 6 · Documentos › Renombrar…: foco y texto seleccionado, vacío y >120 caracteres bloquean, Esc cancela, un nombre válido persiste (lista, barra y servidor) y devuelve el foco", async (p) => {
      const N = "s6-doc-rename";
      const id = await createMarkDoc(p, "S6 Original");
      await openAction(p, "Renombrar…");
      let d = await dialogInfo(p);
      expect(N, !!d && d.kind === "rename" && d.role === "dialog" && d.modal === "true" && d.title === "Renombrar documento", `diálogo: ${JSON.stringify(d)}`);
      expect(N, d?.focus === "input:Nombre del documento" && d.selection?.[0] === 0 && d.selection?.[1] === "S6 Original".length, `foco/selección: ${JSON.stringify(d)}`);
      expect(N, d?.submit === "Renombrar" && !d.submitDisabled && d.error === "", `botón inicial: ${JSON.stringify(d)}`);
      // Vacío: aviso y no se envía.
      await p.eval(setNative(`document.querySelector('[data-jav-document-dialog] input')`, "   "));
      await p.wait(150);
      d = await dialogInfo(p);
      expect(N, d?.error === "Escribe un nombre." && d.submitDisabled, `nombre en blanco: ${JSON.stringify(d)}`);
      await submitDialog(p);
      await p.wait(400);
      expect(N, !!(await dialogInfo(p)) && (await list()).documents.find((x) => x.id === id)?.name === "S6 Original", "un nombre en blanco se envió o cerró el diálogo");
      await shotAs(p, `${N}-blank`);
      await p.eval(setNative(`document.querySelector('[data-jav-document-dialog] input')`, "x".repeat(121)));
      await p.wait(150);
      d = await dialogInfo(p);
      expect(N, d?.error === "Máximo 120 caracteres." && d.submitDisabled, `121 caracteres: ${JSON.stringify(d)}`);
      // Esc cancela sin tocar nada y devuelve el foco.
      await press(p, "Escape");
      await p.wait(300);
      expect(N, !(await dialogInfo(p)), "Esc no cerró el diálogo");
      expect(N, await focusIsHeader(p), "Esc no devolvió el foco al botón «Documento»");
      expect(N, (await headerLabel(p)) === "Documento: S6 Original", `nombre tras cancelar: ${await headerLabel(p)}`);
      // Nombre válido (con acento y eñe).
      await openAction(p, "Renombrar…");
      await p.eval(setNative(`document.querySelector('[data-jav-document-dialog] input')`, "  S6 Renombrado ñ  "));
      await p.wait(150);
      expect(N, !(await dialogInfo(p))?.submitDisabled, "el nombre válido no habilita «Renombrar»");
      await submitDialog(p);
      await waitDialogClosed(p, "que se cierre el diálogo al renombrar");
      await p.wait(400);
      expect(N, (await headerLabel(p)) === "Documento: S6 Renombrado ñ", `barra: ${await headerLabel(p)} (se esperaba el nombre sin espacios sobrantes)`);
      expect(N, (await list()).documents.find((x) => x.id === id)?.name === "S6 Renombrado ñ", "el servidor no guardó el nombre");
      expect(N, await focusIsHeader(p), "al renombrar el foco no vuelve a «Documento»");
      expect(N, (await noticesText(p)).includes("Documento renombrado: «S6 Renombrado ñ»"), `aviso: «${await noticesText(p)}»`);
      await p.reload();
      await until(p, `${HEADER_DOC}?.getAttribute("aria-label") === "Documento: S6 Renombrado ñ"`, 10_000, "el nombre persistido tras recargar");
      expect(N, (await nodeOf(id, "s6-mark"))?.id === "s6-mark", "renombrar perdió el contenido");
      await openMenu(p);
      const radios = (await menuItems(p)).filter((i) => i.role === "menuitemradio").map((i) => i.text);
      expect(N, radios.includes("S6 Renombrado ñ") && !radios.includes("S6 Original"), `lista del menú: ${fmt(radios)}`);
      await shotAs(p, `${N}-menu`);
      await press(p, "Escape");
    }),

    "s6-doc-duplicate": layerState("Sprint 6 · Documentos › Duplicar: la copia («… (copia)») se abre con el mismo contenido, el original queda intacto y son independientes", async (p) => {
      const N = "s6-doc-duplicate";
      const src = await createMarkDoc(p, "S6 Fuente");
      const before = (await list()).documents.length;
      await openMenu(p);
      const items = await menuItems(p);
      expect(N, items.find((i) => i.text === "Duplicar")?.tip === "Crea una copia de «S6 Fuente» y la abre", `tooltip: ${items.find((i) => i.text === "Duplicar")?.tip}`);
      await clickMenuItem(p, "Duplicar");
      await until(p, `document.querySelector('header button[aria-label="Documento: S6 Fuente (copia)"]')`, 10_000, "que la copia quede abierta");
      const now = await list();
      const copy = now.documents.find((d) => d.name === "S6 Fuente (copia)");
      expect(N, !!copy && now.active === copy.id && copy.id !== src && now.documents.length === before + 1, `lista tras duplicar: ${JSON.stringify({ active: now.active, n: now.documents.length, before, copy })}`);
      if (copy && session) session.created.push({ id: copy.id, name: copy.name });
      expect(N, (await nodeOf(copy?.id ?? "", "s6-mark"))?.name === "Marca S6", "la copia no trae el contenido");
      expect(N, (await nodeOf(src, "s6-mark"))?.name === "Marca S6" && now.documents.find((d) => d.id === src)?.name === "S6 Fuente", "el original cambió");
      expect(N, (await noticesText(p)).includes("Duplicado como «S6 Fuente (copia)»"), `aviso: «${await noticesText(p)}»`);
      // Independencia: cambiar la copia no toca el original.
      await rpc("batch", { agent: "ui-shots", docId: copy?.id, ops: [{ op: "update", id: "s6-mark", props: { name: "Solo en la copia" } }] });
      expect(N, (await nodeOf(src, "s6-mark"))?.name === "Marca S6" && (await nodeOf(copy?.id ?? "", "s6-mark"))?.name === "Solo en la copia", "copia y original no son independientes");
      await p.wait(500);
      await openMenu(p);
      const radios = (await menuItems(p)).filter((i) => i.role === "menuitemradio");
      expect(N, radios.filter((r) => r.text.startsWith("S6 Fuente")).length === 2 && radios.length === now.documents.length, `filas del menú: ${fmt(radios.map((r) => r.text))}`);
      await shotAs(p, `${N}-menu`);
      await press(p, "Escape");
    }),

    "s6-doc-same-name": layerState("Documentos con el mismo nombre muestran el archivo y abren la copia elegida", async (p) => {
      const name = "S6 Proyecto";
      const first = await createMarkDoc(p, name);
      const second = await createMarkDoc(p, name);
      const savedFile = (id: string) => `document.querySelector('.jav-topbar [role=status]')?.title.startsWith(${JSON.stringify(id + ".jav")})`;
      await until(p, savedFile(second), 8000, "archivo de la segunda copia");
      await openMenu(p);
      const rows = (await menuItems(p)).filter(item => item.role === "menuitemradio");
      for (const id of [first, second]) {
        expect("s6-doc-same-name", rows.some(row => row.text.includes(name) && row.text.includes(id + ".jav")), "falta " + id);
      }
      await shotAs(p, "s6-doc-same-name-menu");
      await p.eval(`[...${menuOpen}.querySelectorAll('[role=menuitemradio]')].find(b => b.textContent.includes(${JSON.stringify(first + ".jav")})).click()`);
      await until(p, savedFile(first), 8000, "archivo de la primera copia");
      expect("s6-doc-same-name", (await list()).active === first, "la primera copia debe quedar activa");
    }),

    "s6-doc-delete-cancel": {
      about: "Sprint 6 · Borrar…: alertdialog con «Cancelar» enfocado, Tab/Shift+Tab atrapados, Esc y Cancelar no borran nada (lista y activo iguales) y devuelven el foco",
      timeout: 60_000,
      run: guard(async (p) => {
        const N = "s6-doc-delete-cancel";
        const id = await createMarkDoc(p, "S6 Para borrar");
        const before = await list();
        await openAction(p, "Borrar…");
        let d = await dialogInfo(p);
        expect(N, !!d && d.kind === "delete" && d.role === "alertdialog" && d.modal === "true", `rol del diálogo: ${JSON.stringify(d)}`);
        expect(N, d?.title === "¿Borrar «S6 Para borrar»?", `título: ${d?.title}`);
        expect(N, d?.focus === "button:Cancelar", `foco inicial: ${d?.focus}`);
        expect(N, !!d?.desc.includes("No se puede deshacer") && d.desc.includes("Es el documento abierto"), `descripción: ${d?.desc}`);
        expect(N, d?.submit === "Borrar documento", `botón destructivo: ${d?.submit}`);
        await shotAs(p, `${N}-open`);
        // Tab: Cancelar → Borrar documento → Cerrar (envuelve) → Cancelar; Shift+Tab al revés. Nunca sale del diálogo.
        const order: string[] = [];
        for (let i = 0; i < 4; i++) {
          await press(p, "Tab");
          order.push((await dialogInfo(p))?.focus ?? "fuera");
        }
        expect(N, fmt(order) === fmt(["button:Borrar documento", "button:Cerrar", "button:Cancelar", "button:Borrar documento"]), `orden de Tab: ${fmt(order)}`);
        await p.eval(`(document.querySelector('[data-jav-document-dialog] button[type="button"]:not([aria-label])')?.focus(), true)`);
        await p.key("Tab", "Tab", 9).catch(() => undefined);
        const inside = await p.eval<boolean>(`!!document.activeElement?.closest?.('[data-jav-document-dialog]')`);
        expect(N, inside, "Tab sacó el foco del diálogo");
        // Shift+Tab (modificador 8) desde «Cancelar» va a «Cerrar» y desde «Cerrar» envuelve a «Borrar documento».
        await p.eval(`(document.querySelector('[data-jav-document-dialog] button[type="button"]:not([aria-label])')?.focus(), true)`);
        await p.keyMod("Tab", "Tab", 9, 8);
        expect(N, (await dialogInfo(p))?.focus === "button:Cerrar", `Shift+Tab desde Cancelar: ${(await dialogInfo(p))?.focus}`);
        await p.keyMod("Tab", "Tab", 9, 8);
        expect(N, (await dialogInfo(p))?.focus === "button:Borrar documento", `Shift+Tab desde Cerrar: ${(await dialogInfo(p))?.focus}`);
        // Esc cancela.
        await press(p, "Escape");
        await p.wait(300);
        expect(N, !(await dialogInfo(p)), "Esc no cerró");
        expect(N, await focusIsHeader(p), "Esc no devolvió el foco a «Documento»");
        let after = await list();
        expect(N, fmt(after.documents.map((x) => x.id)) === fmt(before.documents.map((x) => x.id)) && after.active === id, `Esc cambió la lista: ${JSON.stringify(after)}`);
        // Cancelar con clic.
        await openAction(p, "Borrar…");
        d = await dialogInfo(p);
        expect(N, d?.focus === "button:Cancelar", `foco al reabrir: ${d?.focus}`);
        await p.eval(`(() => { const b = [...${DIALOG}.querySelectorAll("button")].find((x) => x.textContent.trim() === "Cancelar"); b?.dispatchEvent(${CLICK}); return true; })()`);
        await p.wait(300);
        after = await list();
        expect(N, !(await dialogInfo(p)) && after.documents.some((x) => x.id === id) && after.active === id, `Cancelar: ${JSON.stringify(after)}`);
        expect(N, (await nodeOf(id, "s6-mark"))?.id === "s6-mark", "cancelar dejó el documento dañado");
        // Capturamos el diálogo abierto de nuevo para la revisión visual.
        await openAction(p, "Borrar…");
      }),
      after: cleanup,
    },

    "s6-doc-delete-confirm": layerState("Sprint 6 · Borrar confirmado: un nombre cambiado bloquea con motivo; confirmar borra solo ese archivo, abre otro documento y avisa; el de partida sigue intacto", async (p) => {
      const N = "s6-doc-delete-confirm";
      const start = (await list()).active;
      const id = await createMarkDoc(p, "S6 Caduca");
      await openAction(p, "Borrar…");
      // Otro editor lo renombra mientras se confirma: no se borra y se explica.
      const renamed = await pageManage(p, "doc:rename", { id, name: "S6 Caduca (otro)" });
      expect(N, renamed.ok === true, `renombrar por otro socket: ${JSON.stringify(renamed)}`);
      if (session) session.created[session.created.length - 1] = { id, name: "S6 Caduca (otro)" };
      await p.wait(600);
      let d = await dialogInfo(p);
      expect(N, !!d && d.submitDisabled && d.error === "El documento cambió de nombre; ciérralo y vuelve a intentarlo.", `diálogo con el nombre cambiado: ${JSON.stringify(d)}`);
      await submitDialog(p);
      await p.wait(400);
      expect(N, (await list()).documents.some((x) => x.id === id), "se borró un documento cuyo nombre había cambiado");
      await shotAs(p, `${N}-stale`);
      await press(p, "Escape");
      await p.wait(300);
      // Ahora sí.
      await openAction(p, "Borrar…");
      d = await dialogInfo(p);
      expect(N, d?.title === "¿Borrar «S6 Caduca (otro)»?" && !d.submitDisabled, `diálogo vigente: ${JSON.stringify(d)}`);
      await submitDialog(p);
      await waitDialogClosed(p, "que se cierre el diálogo al borrar");
      await p.wait(600);
      const after = await list();
      expect(N, !after.documents.some((x) => x.id === id), "el documento sigue en la lista");
      expect(N, after.active !== id && after.documents.some((x) => x.id === after.active), `activo tras borrar: ${after.active}`);
      expect(N, after.documents.some((x) => x.id === start), "desapareció el documento de partida");
      expect(N, !existsSyncDoc(ctx, id), "el archivo del documento borrado sigue en disco");
      expect(N, existsSyncDoc(ctx, start), "el archivo del documento de partida no está");
      expect(N, (await headerLabel(p)) === `Documento: ${after.documents.find((x) => x.id === after.active)?.name}`, `barra tras borrar: ${await headerLabel(p)}`);
      expect(N, (await noticesText(p)).includes("Se borró «S6 Caduca (otro)»"), `aviso: «${await noticesText(p)}»`);
      await shotAs(p, `${N}-done`);
    }),

    "s6-doc-last": {
      about: "Sprint 6 · Borrar el último documento (servidor aislado vacío en --port+2000): el diálogo lo avisa y se crea «Sin título» en blanco",
      timeout: 90_000,
      run: guard(async (p) => {
        const N = "s6-doc-last";
        await enterIsolated(p, "last");
        let docs = (await isoRpc<{ documents: { id: string; name: string }[] }>("listDocuments")).documents;
        // Dejar uno solo por la vía normal de la UI si el servidor vacío arranca con varios.
        for (let guardN = 0; docs.length > 1 && guardN < 5; guardN++) {
          const extra = docs[0]!;
          const r = await pageManage(p, "doc:delete", { id: extra.id, name: extra.name });
          expect(N, r.ok === true, `preparando el último documento: ${JSON.stringify(r)}`);
          docs = (await isoRpc<{ documents: { id: string; name: string }[] }>("listDocuments")).documents;
        }
        expect(N, docs.length === 1, `el servidor aislado no tiene un único documento: ${fmt(docs)}`);
        const only = docs[0]!;
        await p.reload();
        await until(p, `${HEADER_DOC}?.getAttribute("aria-label") === ${JSON.stringify(`Documento: ${only.name}`)}`, 10_000, "el único documento en la barra");
        await openAction(p, "Borrar…");
        const d = await dialogInfo(p);
        expect(N, !!d && d.role === "alertdialog" && d.desc.includes("Es el único documento: se creará uno en blanco."), `descripción: ${d?.desc}`);
        expect(N, d?.focus === "button:Cancelar", `foco: ${d?.focus}`);
        await shotAs(p, `${N}-confirm`);
        await submitDialog(p);
        await waitDialogClosed(p, "que se cierre el diálogo");
        await p.wait(700);
        const after = await isoRpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments");
        expect(N, after.documents.length === 1 && after.documents[0]!.id !== only.id && after.documents[0]!.name === "Sin título" && after.active === after.documents[0]!.id, `tras borrar el último: ${JSON.stringify(after)}`);
        expect(N, (await headerLabel(p)) === "Documento: Sin título", `barra: ${await headerLabel(p)}`);
        const toast = await noticesText(p);
        expect(N, toast.includes("Se borró") && toast.includes("Era el único documento: se creó uno en blanco."), `aviso: «${toast}»`);
      }),
      after: backToMain,
    },

    "s6-doc-offline": {
      about: "Sprint 6 · Sin conexión (servidor aislado que se detiene): renombrar/duplicar/borrar quedan desactivados con motivo y el diálogo abierto se bloquea",
      timeout: 90_000,
      run: guard(async (p) => {
        const N = "s6-doc-offline";
        await enterIsolated(p, "offline");
        const OFFLINE = "Sin conexión con el servidor Jav";
        await openAction(p, "Borrar…");
        expect(N, !!(await dialogInfo(p)) && !(await dialogInfo(p))?.submitDisabled, "el diálogo de borrar no se abrió o nace bloqueado");
        // Se detiene el servidor con el diálogo abierto.
        const iso = isolated!;
        try {
          if (iso.proc.pid) process.kill(-iso.proc.pid, "SIGKILL");
        } catch {
          // Ya estaba muerto.
        }
        await until(p, `document.getElementById("document-dialog-error")?.textContent.trim() === ${JSON.stringify(OFFLINE)}`, 15_000, "que el diálogo avise de que no hay conexión");
        const d = await dialogInfo(p);
        expect(N, !!d && d.submitDisabled && d.error === OFFLINE && d.focus === "button:Cancelar", `diálogo sin conexión: ${JSON.stringify(d)}`);
        await submitDialog(p);
        await p.wait(300);
        expect(N, !!(await dialogInfo(p)), "confirmar sin conexión cerró el diálogo");
        await shotAs(p, `${N}-dialog`);
        await press(p, "Escape");
        await p.wait(300);
        expect(N, !(await dialogInfo(p)), "Esc no cerró el diálogo sin conexión");
        // Menú: las tres acciones desactivadas con el motivo; «Duplicar» no envía nada.
        await openMenu(p);
        const items = await menuItems(p);
        for (const label of ["Renombrar…", "Duplicar", "Borrar…"]) {
          const it = items.find((i) => i.text === label);
          expect(N, !!it && it.disabled && it.tip === OFFLINE, `«${label}» sin conexión: ${JSON.stringify(it)}`);
        }
        await clickMenuItem(p, "Borrar…");
        await p.wait(300);
        expect(N, !(await dialogInfo(p)), "«Borrar…» abrió el diálogo sin conexión");
        await shotAs(p, `${N}-menu`);
      }),
      after: async (p) => {
        await press(p, "Escape").catch(() => undefined);
        await backToMain(p);
      },
    },

    // ═════════════════════════ REGRESIÓN ═════════════════════════
    "s6-regression": layerState("Sprint 6 · Regresión: menú Documentos (filas, acciones, importar), Capas/Páginas tras dividir los componentes, selector Nuevo documento y paleta ⌘K", async (p) => {
      const N = "s6-regression";
      for (let i = 0; i < 3; i++) await press(p, "Escape");
      const docs = await list();
      // Menú: filas de documento = lista; acciones y importaciones en su orden.
      await openMenu(p);
      const items = await menuItems(p);
      const radios = items.filter((i) => i.role === "menuitemradio");
      expect(N, radios.length === docs.documents.length && radios.filter((r) => r.text !== "").length === radios.length, `filas del menú ${radios.length} / documentos ${docs.documents.length}`);
      expect(N, fmt(items.filter((i) => i.role === "menuitem").map((i) => i.text)) === fmt(["Renombrar…", "Duplicar", "Borrar…", "Importar…", "Importar web…"]), `acciones: ${fmt(items.filter((i) => i.role === "menuitem").map((i) => i.text))}`);
      expect(N, items.filter((i) => i.role === "menuitem").every((i) => !i.disabled), `alguna acción desactivada con servidor: ${JSON.stringify(items.filter((i) => i.disabled))}`);
      expect(N, await p.eval<boolean>(`!!document.querySelector('input[data-jav-import="jav"]')`), "falta el input oculto de importación");
      expect(N, (await p.eval<number>(`${menuOpen}.querySelectorAll('[role="separator"]').length`)) === 2, "el menú no tiene los dos separadores");
      expect(N, (await p.eval<number>(`${menuOpen}.querySelectorAll('[aria-checked="true"]').length`)) === 1, "no hay exactamente un documento marcado");
      await shotAs(p, `${N}-menu`);
      await press(p, "Escape");
      await p.wait(200);
      expect(N, await p.tab("Capas"), "no hay pestaña «Capas»");
      const tabs = await p.eval<string[]>(`[...document.querySelectorAll('[role="tablist"][aria-label="Panel izquierdo"] [role="tab"]')].map((t) => t.textContent.trim())`);
      expect(N, fmt(tabs) === fmt(["Capas", "Librerías", "Diapositivas"]), `pestañas del panel izquierdo: ${fmt(tabs)}`);
      const pages = await p.eval<number>(`document.querySelectorAll('[role="listbox"][aria-label="Páginas"] [role="option"]').length`);
      expect(N, pages >= 1, "no hay páginas en el panel «Páginas»");
      const first = await treeIds(p);
      expect(N, first.length > 0 && (await p.eval<boolean>(`!!${SEARCH} && !!document.querySelector('button[aria-label="Filtros de capas"]')`)), `Capas sin buscador o sin filas: ${first.length}`);
      expect(N, (await statusText(p)) === "", "el contador de capas tiene texto sin filtro");
      expect(N, (await p.eval<number>(`[...(${TREE}?.querySelectorAll('[role="treeitem"]') ?? [])].filter((r) => r.tabIndex === 0).length`)) === 1, "Capas no tiene exactamente una fila tabbable");
      // Seleccionar una fila de Capas y ver que la selección llega (aria-selected).
      const id = first[0]!;
      await p.eval(`(document.querySelector('[data-layer-id="${id}"]')?.dispatchEvent(${CLICK}), true)`);
      await p.wait(250);
      expect(N, (await ariaAttr(p, `[data-layer-id="${id}"]`, "aria-selected")) === "true", "clic en una fila no la selecciona");
      await press(p, "Escape");
      // Cambiar de pestaña y volver conserva el árbol.
      await p.tab("Librerías");
      await p.tab("Capas");
      expect(N, (await treeIds(p)).length === first.length, "volver a Capas cambió el árbol");
      // Búsqueda de un nombre real y limpiar: el árbol vuelve igual.
      const label = await p.eval<string>(`document.querySelector('[data-layer-id="${id}"] span[data-tip]')?.textContent.trim() ?? ""`);
      if (label) {
        await setSearch(p, label);
        expect(N, (await matchIds(p)).includes(id), `buscar «${label}» no encuentra su capa`);
        await setSearch(p, "");
        expect(N, fmt(await treeIds(p)) === fmt(first), "tras limpiar el árbol no es el de antes");
      }
      // Página: el menú de página sigue abriendo.
      await shotAs(p, `${N}-layers`);
    }),

    "s6-regression-new": layerState("Sprint 6 · Regresión: «Nuevo documento» (botón y paleta ⌘K) abre el selector con nombre y 4 plantillas; Esc lo cierra sin crear nada", async (p) => {
      const N = "s6-regression-new";
      const before = (await list()).documents.length;
      for (let i = 0; i < 3; i++) await press(p, "Escape");
      const info = () =>
        p.eval<{ open: boolean; title: string; name: string; templates: string[]; submit: string } | null>(`(() => {
          const d = document.querySelector('[role="dialog"][data-jav-new-document-dialog][data-state="open"]');
          if (!d) return null;
          return { open: true, title: d.getAttribute("aria-label") ?? document.getElementById(d.getAttribute("aria-labelledby"))?.textContent.trim() ?? "", name: d.querySelector('input[aria-label="Nombre del documento"]')?.value ?? "", templates: [...d.querySelectorAll('input[type="radio"][name="template"]')].map((r) => r.closest("label")?.querySelector("span span")?.textContent.trim() ?? ""), submit: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()).find((t) => t === "Crear") ?? "" };
        })()`);
      await clickHeaderAction(p, "Documento", "Nuevo documento");
      await p.wait(300);
      let d = await info();
      expect(N, !!d && d.title === "Nuevo documento" && d.name === "Proyecto Jav" && fmt(d.templates) === fmt(["Jav Kit", "shadcn/ui", "Arc", "En blanco"]) && d.submit === "Crear", `selector (botón): ${JSON.stringify(d)}`);
      await shotAs(p, `${N}-button`);
      await press(p, "Escape");
      await p.wait(300);
      expect(N, !(await info()), "Esc no cerró el selector");
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.keyMod("k", "KeyK", 75, 4);
      await p.wait(300);
      expect(N, await p.eval<boolean>(`!!document.querySelector('[role="dialog"][data-jav-commands]')`), "⌘K no abrió la paleta");
      await p.eval(setNative(`document.querySelector('input[aria-label="Buscar acciones"]')`, "nuevo documento"));
      await p.wait(250);
      const first = await p.eval<string>(`document.querySelector('[role="dialog"][data-jav-commands] [role="option"]')?.getAttribute("data-command") ?? ""`);
      expect(N, first === "app:newDocument", `primera acción de «nuevo documento»: ${first}`);
      await press(p, "Enter");
      await p.wait(400);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector('[role="dialog"][data-jav-commands]')`)), "la paleta siguió abierta tras Enter");
      d = await info();
      expect(N, !!d && d.title === "Nuevo documento" && d.name === "Proyecto Jav", `selector (paleta): ${JSON.stringify(d)}`);
      await shotAs(p, `${N}-palette`);
      await press(p, "Escape");
      await p.wait(300);
      expect(N, (await list()).documents.length === before, "abrir el selector creó un documento");
    }),
  };
}

/** ¿Existe `<id>.jav` en la carpeta aislada? (`documents/` de la copia: ui-shots la expone en `ctx.serverEnv().JAV_DOCS_DIR`.) */
function existsSyncDoc(ctx: S6Ctx, id: string): boolean {
  const dir = ctx.serverEnv().JAV_DOCS_DIR;
  return !!dir && existsSync(join(dir, `${id}.jav`));
}
