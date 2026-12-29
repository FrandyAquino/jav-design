/**
 * Pruebas dentro del host real (VS Code Insiders / Cursor), lanzadas por `scripts/smoke-extension.ts` con
 * `--extensionTestsPath`. Abren webviews reales: el iframe del editor carga del servidor de la sesión, conecta su
 * WebSocket y renderiza (las capturas salen del canvas dentro del webview, vía `screenshot` del propio servidor).
 *
 * Las ediciones se mandan por el MISMO camino WS que usa el canvas (`{type:"ops"}` firmado «Tú»), desde un cliente
 * de prueba con el Origin del editor: el clic en el canvas no se automatiza (el webview no expone su DOM a la
 * extensión). Se indica así en la evidencia.
 *
 * Aceptación visual ESTRICTA (no best effort): cada captura activa antes su pestaña y debe traer píxeles del color del
 * nodo conocido (marco azul/verde, imagen magenta); si el editor no pinta, la prueba falla con el motivo real. Hot exit
 * real (restaurar tras cerrar el host) NO se prueba aquí —el host lo desactiva con `--extensionTestsPath`—: lo cubre
 * `scripts/smoke-extension.ts --hot-exit` en dos lanzamientos sin runner de pruebas.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import * as vscode from "vscode";
import WebSocket from "ws";
import { documentIdentity, historyKey, historyRoot } from "../src/durableHistory.ts";
import type { JavIdeTestApi } from "../src/extension.ts";
import type { JavDocument } from "../src/provider.ts";
import { cdpProbe } from "./cdpProbe.ts";

const VIEW_TYPE = "javDesign.canvas";
const EXTENSION_ID = "jav-local.jav-design-ide";
const evidence: Record<string, unknown> = { host: vscode.env.appName, version: vscode.version, steps: [] as string[] };
const steps = evidence.steps as string[];
const outDir = process.env.JAV_IDE_EVIDENCE ?? "";
const fixtures = process.env.JAV_IDE_FIXTURES ?? "";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, fn: () => Promise<T | undefined | null | false> | T | undefined | null | false, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value as T;
    } catch (err) {
      last = err;
    }
    await delay(150);
  }
  throw new Error(`tiempo agotado esperando: ${what}${last ? ` (${last instanceof Error ? last.message : String(last)})` : ""}`);
}

function step(text: string) {
  steps.push(text);
  console.log(`[jav-ide-test] ✓ ${text}`);
  // Evidencia parcial: si el host se cierra a mitad, se sabe hasta dónde llegó.
  void saveEvidence({ ...evidence, result: "en curso" });
}

/** Escrituras de `results.json` en cola: nunca dos a la vez sobre el mismo archivo. */
let writing: Promise<void> = Promise.resolve();
function saveEvidence(data: Record<string, unknown>): Promise<void> {
  if (!outDir) return writing;
  const text = JSON.stringify(data, null, 2) + "\n";
  writing = writing.then(() => writeFile(join(outDir, "results.json"), text)).catch(() => {});
  return writing;
}

function tabFor(uri: vscode.Uri): vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputCustom && t.input.uri.toString() === uri.toString());
}

async function rpc<T>(port: number, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jav-client": "ide-test" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: string };
  if (!body.ok) throw new Error(body.error);
  return body.result as T;
}

/** Edita por el mismo camino que el canvas: WS del editor con su Origin, mensaje `ops`. */
async function editViaWs(port: number, ops: unknown[], intent: string): Promise<{ agent: string; summary: string }[]> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const errors: string[] = [];
  const activity: { agent: string; summary: string }[] = [];
  // El servidor exige el documento que muestra esta conexión (#15): se toma del snapshot que le envió.
  let shown: { docId: string; page: string } | undefined;
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as { type?: string; id?: unknown; page?: unknown; message?: string; entry?: { agent?: string; summary?: string } };
    if (m.type === "doc" && typeof m.id === "string" && typeof m.page === "string") shown = { docId: m.id, page: m.page };
    if (m.type === "error") errors.push(String(m.message));
    if (m.type === "activity" && m.entry) activity.push({ agent: String(m.entry.agent), summary: String(m.entry.summary) });
  });
  for (let i = 0; i < 200 && !shown; i++) await delay(25);
  if (!shown) throw new Error("el servidor no envió el documento a esta conexión");
  ws.send(JSON.stringify({ type: "ops", ops, intent, docId: shown.docId, page: shown.page }));
  await delay(400);
  ws.close();
  if (errors.length) throw new Error(`el servidor rechazó las ops: ${errors.join("; ")}`);
  return activity;
}


/** Cliente del editor con su Origin: historial (`history:request`) y deshacer/rehacer por el mismo WS que usa el canvas. */
async function editorClient(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const inbox: Record<string, unknown>[] = [];
  ws.on("message", (raw) => inbox.push(JSON.parse(String(raw)) as Record<string, unknown>));
  let seq = 0;
  return {
    send: (msg: Record<string, unknown>) => ws.send(JSON.stringify(msg)),
    async history(req: Record<string, unknown>): Promise<{ ok: boolean; error?: string; view?: { revision: string; versions: { id: string; name: string }[]; undo: unknown[]; redo: unknown[]; warnings: { kind: string }[] } }> {
      const ref = `h${++seq}`;
      ws.send(JSON.stringify({ type: "history:request", ref, id: "documento", ...req }));
      for (let i = 0; i < 400; i++) {
        const hit = inbox.find((m) => m.type === "history:result" && m.ref === ref);
        if (hit) return hit as never;
        await delay(25);
      }
      throw new Error("sin respuesta del historial");
    },
    close: () => ws.close(),
    /** Actividad que difundió el servidor a este cliente (resumen y agente; diagnóstico). */
    activity: () => inbox.filter((m) => m.type === "activity").map((m) => { const e = m.entry as { agent?: string; summary?: string; at?: string }; return `${e.at ?? ""} ${e.agent ?? ""}: ${e.summary ?? ""}`; }),
  };
}

/** Un origen que no es el del editor no abre el WS (la política del servidor no se relajó). */
async function foreignWsRejected(port: number): Promise<boolean> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: "vscode-webview://intruso" } });
  return new Promise<boolean>((resolve) => {
    ws.once("close", (code) => resolve(code === 1008));
    ws.once("error", () => resolve(true));
    setTimeout(() => resolve(false), 5000);
  });
}

// ── PNG mínimo (solo lectura de lo que devuelve `screenshot`, y escritura de una imagen de prueba) ──────────────

interface Pixels {
  width: number;
  height: number;
  /** RGBA 8 bits por canal. */
  data: Uint8Array;
}

/** Decodifica un PNG de 8 bits RGB/RGBA sin entrelazar (lo que produce html-to-image). Lanza si es otra cosa. */
function decodePng(buf: Buffer): Pixels {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "la captura no es un PNG");
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, "solo PNG de 8 bits");
      colorType = body[9]!;
      assert.equal(body[12], 0, "PNG entrelazado no admitido");
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  assert.ok(width > 0 && height > 0 && (colorType === 6 || colorType === 2), `PNG con tamaño ${width}×${height} y tipo de color ${colorType} no admitido`);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i]! + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = line[x * bpp]!;
      out[o + 1] = line[x * bpp + 1]!;
      out[o + 2] = line[x * bpp + 2]!;
      out[o + 3] = bpp === 4 ? line[x * bpp + 3]! : 255;
    }
    prev = line;
  }
  return { width, height, data: out };
}

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG RGB sólido de w×h (para la imagen que se inserta como lo hace el editor). */
function solidPng(w: number, h: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const line = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) {
    line[1 + x * 3] = r;
    line[2 + x * 3] = g;
    line[3 + x * 3] = b;
  }
  const raw = Buffer.concat(Array.from({ length: h }, () => line));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

type Rgb = [number, number, number];
/** Fracción de píxeles visibles (alfa > 0) cercanos a `rgb` y número de colores distintos. */
function pixelStats(img: Pixels, rgb: Rgb, tolerance = 48) {
  let visible = 0;
  let near = 0;
  const colors = new Set<number>();
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3]! < 16) continue;
    visible++;
    const d = Math.abs(img.data[i]! - rgb[0]) + Math.abs(img.data[i + 1]! - rgb[1]) + Math.abs(img.data[i + 2]! - rgb[2]);
    if (d <= tolerance) near++;
    colors.add((img.data[i]! << 16) | (img.data[i + 1]! << 8) | img.data[i + 2]!);
  }
  return { visible, near, ratio: visible ? near / visible : 0, colors: colors.size };
}

const activeIs = (target: vscode.Uri) => {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom && input.uri.toString() === target.toString();
};

/** Deja la pestaña de `uri` activa (en su grupo, y el grupo activo) y espera a que lo sea de verdad. */
async function focusTab(uri: vscode.Uri): Promise<void> {
  const tab = tabFor(uri)[0];
  assert.ok(tab, `no hay pestaña abierta para ${uri.path.split("/").pop()}`);
  await vscode.commands.executeCommand("vscode.openWith", uri, VIEW_TYPE, tab.group.viewColumn);
  await until(`pestaña activa ${uri.path.split("/").pop()}`, () => activeIs(uri), 15_000);
}

/**
 * Captura renderizada por el editor dentro del webview (`screenshot` del servidor → el iframe la pinta, html-to-image).
 * Criterio de aceptación, no «evidencia opcional»: se activa la pestaña, se espera a que el nodo CONOCIDO se pinte y la
 * captura del propio nodo (`id`, sin caer a la de página) debe traer píxeles visibles y casi todos del color de relleno
 * esperado. Si tras 45 s no pasa, la prueba FALLA con el último error real del editor.
 */
async function shot(uri: vscode.Uri, port: number, name: string, id: string, fill: Rgb): Promise<string> {
  const shots = (evidence.captures ??= {}) as Record<string, unknown>;
  await focusTab(uri);
  let last = "sin intentos";
  let probed = false;
  let deepProbed = false;
  const started = Date.now();
  const probes: Record<string, unknown> = {};
  ((evidence.captureProbes ??= {}) as Record<string, unknown>)[name] = probes;
  const result = await until(
    `captura de «${id}» (${name})`,
    async () => {
      try {
        const r = await rpc<{ data?: string; width?: number; height?: number }>(port, "screenshot", { id });
        if (!r.data) {
          last = "la captura no trae datos";
          return null;
        }
        const bytes = Buffer.from(r.data, "base64");
        const img = decodePng(bytes);
        const stats = pixelStats(img, fill);
        last = `${img.width}×${img.height}, visibles ${stats.visible}, cercanos al relleno ${(stats.ratio * 100).toFixed(0)} %, colores ${stats.colors}`;
        if (img.width < 40 || img.height < 40 || stats.visible < 1000 || stats.ratio < 0.6) return null;
        probes.passedAtMs = Date.now() - started;
        return { bytes, img, stats };
      } catch (err) {
        last = err instanceof Error ? err.message.slice(0, 300) : String(err);
        // Cada error distinto, con el tiempo desde la activación: distingue un arranque transitorio de un fallo fijo.
        const attempts = (probes.attempts ??= []) as { ms: number; error: string }[];
        if (attempts.at(-1)?.error !== last && attempts.length < 20) attempts.push({ ms: Date.now() - started, error: last });
        // Diagnóstico (solo lectura) del DOM real la primera vez que falla: qué socket/iframe y qué caja tiene el nodo.
        if (!probed) {
          probed = true;
          probes.first = await diagnose(port, id, last, false);
        } else if (!deepProbed && Date.now() - started > 15_000) {
          // Sigue fallando a los 15 s: sonda profunda (lee cajas del shell y del webview). Si el siguiente intento
          // pasa, `attempts` lo muestra: el iframe del editor esperaba un layout de su documento padre.
          deepProbed = true;
          probes.deep = { ...(await diagnose(port, id, last, true)) as object, ms: Date.now() - started };
        }
        return null;
      }
    },
    45_000,
  ).catch(async (err: Error) => {
    if (probed) probes.final = await diagnose(port, id, last, true);
    // Contexto del host para diagnosticar un editor que no pinta: foco de ventana, pestañas activas y estado de la sesión.
    const ctx = `ventana con foco=${vscode.window.state.focused}, activa=${vscode.window.state.active}, grupos=${JSON.stringify(vscode.window.tabGroups.all.map((g) => ({ activo: g.isActive, tabs: g.tabs.map((t) => (t.isActive ? "*" : "") + t.label) })))}`;
    shots[name] = `FALLÓ: ${last} [${ctx}]`;
    throw new Error(`${err.message}; último resultado: ${last} [${ctx}]`);
  });
  if (outDir) await writeFile(join(outDir, `${name}.png`), result.bytes);
  shots[name] = { bytes: result.bytes.byteLength, width: result.img.width, height: result.img.height, visiblePixels: result.stats.visible, nearFill: Number(result.stats.ratio.toFixed(3)), colors: result.stats.colors };
  return `${result.img.width}×${result.img.height}, ${(result.stats.ratio * 100).toFixed(0)} % del color esperado`;
}

/**
 * Estado de la sesión y, si el lanzador abrió el host con depuración remota (`JAV_IDE_CDP`), el DOM real de los
 * webviews y del iframe del editor (solo lectura). Nunca hace pasar una captura: solo explica por qué falla.
 */
/** API de pruebas de la extensión (la fija `main`/`run`), para leer el estado de la sesión al diagnosticar. */
let testApi: JavIdeTestApi | undefined;

async function diagnose(port: number, id: string, error: string, deep: boolean): Promise<unknown> {
  const out: Record<string, unknown> = { at: new Date().toISOString(), error, window: { focused: vscode.window.state.focused, active: vscode.window.state.active } };
  try {
    out.health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  } catch (err) {
    out.health = String(err);
  }
  try {
    // Editores conectados al hub de la sesión: con más de uno, el puente pide la captura al último.
    const status = await testApi?.documents().find((d) => d.session.port === port)?.session.status();
    if (status) out.session = { editors: status.editors, revision: status.revision };
  } catch (err) {
    out.session = String(err);
  }
  const cdp = Number(process.env.JAV_IDE_CDP);
  if (Number.isInteger(cdp) && cdp > 0) {
    try {
      out.dom = await cdpProbe(cdp, `http://127.0.0.1:${port}/`, id, deep);
    } catch (err) {
      out.dom = `sin CDP: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  void saveEvidence({ ...evidence, result: "en curso" });
  return out;
}

/** Sube un PNG como lo hace el editor (`POST /api/attachments`, Origin y cliente del editor) y devuelve el id. */
async function uploadLikeEditor(port: number, name: string, png: Buffer): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/api/attachments?name=${encodeURIComponent(name)}&source=upload`, {
    method: "POST",
    headers: { origin: `http://127.0.0.1:${port}`, "x-jav-client": "editor", "content-type": "image/png" },
    body: new Uint8Array(png),
  });
  const body = (await res.json()) as { ok: boolean; error?: string; attachment?: { id: string } };
  assert.ok(body.ok && body.attachment?.id, `la subida del adjunto falló: ${res.status} ${body.error ?? ""}`);
  return body.attachment!.id;
}

function docFor(api: JavIdeTestApi, uri: vscode.Uri): JavDocument | undefined {
  return api.documents().find((d) => d.uri.toString() === uri.toString());
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const BLUE: Rgb = [0x33, 0x55, 0xff];
const GREEN: Rgb = [0x22, 0xaa, 0x66];
const MAGENTA: Rgb = [0xff, 0x00, 0xaa];
const frame = (id: string, name: string, x: number, fill: string) => ({ op: "insert", node: { type: "frame", id, name, x, y: 0, width: 240, height: 160, fill } });

export async function run(): Promise<void> {
  try {
    if (process.env.JAV_IDE_ONLY === "history") {
      const ext = vscode.extensions.getExtension<JavIdeTestApi>(EXTENSION_ID);
      assert.ok(ext, "la extensión no está instalada");
      const api = (await ext.activate()) as JavIdeTestApi;
      assert.ok(api, "falta la API de pruebas (JAV_IDE_TEST=1)");
      evidence.extensionPath = ext.extensionPath.includes("/extensions/") ? "instalada (VSIX)" : "desarrollo";
      evidence.only = "history";
      await historyLifecycle(api, vscode.Uri.file(join(fixtures, "a.jav")));
    } else await main();
    evidence.result = "ok";
  } catch (err) {
    evidence.result = "fail";
    evidence.error = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
    throw err;
  } finally {
    await saveEvidence(evidence);
  }
}

async function main() {
  assert.ok(fixtures, "falta JAV_IDE_FIXTURES");
  const ext = vscode.extensions.getExtension<JavIdeTestApi>(EXTENSION_ID);
  assert.ok(ext, "la extensión no está instalada");
  evidence.extensionPath = ext.extensionPath.includes("/extensions/") ? "instalada (VSIX)" : "desarrollo";
  const api = (await ext.activate()) as JavIdeTestApi;
  assert.ok(api, "falta la API de pruebas (JAV_IDE_TEST=1)");
  testApi = api;
  const uriA = vscode.Uri.file(join(fixtures, "a.jav"));
  const uriB = vscode.Uri.file(join(fixtures, "b.jav"));
  const originalB = await readFile(uriB.fsPath, "utf8");

  // ── 1. Abrir A en un webview real ────────────────────────────────────
  await vscode.commands.executeCommand("vscode.openWith", uriA, VIEW_TYPE, vscode.ViewColumn.One);
  const a = await until("documento A", () => docFor(api, uriA));
  const statusA = await until("el iframe del editor conecta su WS (A)", async () => {
    const s = await a.session.status();
    return s.editors >= 1 ? s : null;
  }, 45_000);
  evidence.frameAncestorsA = statusA.frameAncestors;
  assert.ok(statusA.frameAncestors.some((o) => o.startsWith("vscode-webview://")), "el webview informó su origen real");
  const page = await fetch(`http://127.0.0.1:${a.session.port}/`);
  const csp = page.headers.get("content-security-policy") ?? "";
  const directive = /frame-ancestors ([^;]+)/.exec(csp)?.[1] ?? "";
  evidence.servedFrameAncestorsA = directive;
  assert.deepEqual(directive.split(" ").sort(), [...statusA.frameAncestors].sort(), "el CSP servido es exactamente el de las vistas");
  assert.ok(await foreignWsRejected(a.session.port), "un Origin ajeno no abre el WS de la sesión");
  step(`A abierto en webview real; iframe conectado (editores=${statusA.editors}); frame-ancestors=${directive}; WS con Origin ajeno rechazado (1008)`);

  // ── 2. Editar por el camino WS del canvas y ver el «sucio» ───────────
  const labelA = await editViaWs(a.session.port, [frame("ide-a", "Marco IDE A", 0, "#3355FF")], "Prueba IDE: marco en A");
  // La edición del canvas (WS `ops`) se firma «Tú» en la actividad que ve el editor; nunca como un agente.
  assert.ok(labelA.length > 0 && labelA.every((e) => e.agent === "Tú"), `la edición por WS no se firmó «Tú»: ${JSON.stringify(labelA)}`);
  evidence.wsEditLabel = labelA[0];
  await until("A sucio", () => a.dirty && tabFor(uriA).some((t) => t.isDirty));
  const capture = await shot(uriA, a.session.port, "a-edited", "ide-a", BLUE);
  step(`A editado por WS (ops firmadas «Tú»); pestaña sucia; captura del marco «ide-a» en el webview (aceptación estricta): ${capture}`);

  // ── 3. Guardar a disco ───────────────────────────────────────────────
  const saved = await vscode.workspace.save(uriA);
  assert.ok(saved, "workspace.save devolvió el archivo");
  const diskA = await readFile(uriA.fsPath, "utf8");
  assert.match(diskA, /"id": "ide-a"/);
  await until("A limpio tras guardar", () => !a.dirty && tabFor(uriA).every((t) => !t.isDirty));
  step("A guardado: el archivo del disco contiene el marco y la pestaña queda limpia");

  // ── 3b. Imagen insertada como el editor, y el comando que ejecuta ⌘S del canvas ──────────────────────────────
  // El editor sube el PNG (`POST /api/attachments`) y manda `ops` con `src: "attachment:<id>"` por el WS; el RPC lo
  // sustituye por un `data:` antes de confirmar (resolveAttachmentSources). La imagen debe sobrevivir sola: sin la
  // carpeta temporal de la sesión, que se borra al cerrar.
  const attachmentId = await uploadLikeEditor(a.session.port, "prueba-ide.png", solidPng(64, 64, MAGENTA));
  await editViaWs(
    a.session.port,
    [{ op: "insert", node: { type: "image", id: "ide-img", name: "Imagen IDE", x: 300, y: 0, width: 128, height: 128, src: `attachment:${attachmentId}`, fit: "stretch" } }],
    "Prueba IDE: imagen pegada",
  );
  await until("A sucio con la imagen", () => a.dirty && tabFor(uriA).some((t) => t.isDirty));
  const live = (await a.session.snapshot()).text;
  assert.ok(live.includes('"id": "ide-img"') && live.includes("data:image/png;base64,") && !live.includes("attachment:"), "el servidor sustituyó attachment: por data: al insertar");
  const imageCapture = await shot(uriA, a.session.port, "a-image", "ide-img", MAGENTA);
  // El mismo comando que ejecuta el shell cuando el canvas reenvía ⌘S (`jav-ide:save` → `workbench.action.files.save`
  // solo si esa vista está activa). Lo que NO se puede probar desde aquí: la pulsación física de ⌘S dentro del iframe
  // (sin permiso de Accesibilidad no hay entrada de teclado al webview) ni el `postMessage` del shell → ver docs/sprint7-ui-qa.md.
  await focusTab(uriA);
  await vscode.commands.executeCommand("workbench.action.files.save");
  await until("A limpio tras el comando de guardar de la pestaña activa", () => !a.dirty && tabFor(uriA).every((t) => !t.isDirty), 15_000);
  const diskWithImage = await readFile(uriA.fsPath, "utf8");
  assert.ok(diskWithImage.includes('"id": "ide-img"') && diskWithImage.includes("data:image/png;base64,"), "el archivo guardado lleva la imagen incrustada (data:)");
  assert.ok(!diskWithImage.includes("attachment:") && !diskWithImage.includes(a.session.dir), "el archivo guardado no depende de la carpeta temporal de la sesión");
  evidence.imageSavedBytes = diskWithImage.length;
  step(`Imagen insertada por el camino del editor (subida + ops attachment:), capturada (${imageCapture}), guardada con el comando de ⌘S con la pestaña activa; el .jav lleva data: y ninguna referencia a la sesión`);

  // ── 4. B a la vez: sesión aislada ────────────────────────────────────
  await vscode.commands.executeCommand("vscode.openWith", uriB, VIEW_TYPE, vscode.ViewColumn.Two);
  const b = await until("documento B", () => docFor(api, uriB));
  await until("iframe de B conectado", async () => (await b.session.status()).editors >= 1, 45_000);
  assert.notEqual(a.session.port, b.session.port);
  assert.notEqual(a.session.pid, b.session.pid);
  assert.notEqual(a.session.instanceId, b.session.instanceId);
  await editViaWs(b.session.port, [frame("ide-b", "Marco IDE B", 300, "#22AA66")], "Prueba IDE: marco en B");
  await until("B sucio", () => b.dirty);
  const [snapA, snapB] = [await a.session.snapshot(), await b.session.snapshot()];
  assert.ok(snapA.text.includes('"ide-a"') && !snapA.text.includes('"ide-b"'), "A no ve la edición de B");
  assert.ok(snapB.text.includes('"ide-b"') && !snapB.text.includes('"ide-a"'), "B no ve la edición de A");
  assert.equal(await readFile(uriB.fsPath, "utf8"), originalB, "B en disco sigue igual sin guardar");
  assert.ok(!a.dirty, "editar B no ensucia A");
  const statusB = await b.session.status();
  assert.equal(statusB.active, "documento");
  await shot(uriB, b.session.port, "b-edited", "ide-b", GREEN);
  step(`B abierto a la vez: puertos ${a.session.port}≠${b.session.port}, pids distintos; ediciones aisladas; B sin guardar no toca el disco`);

  // ── 5. Dos vistas del mismo documento A ──────────────────────────────
  await vscode.commands.executeCommand("vscode.openWith", uriA, VIEW_TYPE, vscode.ViewColumn.Three);
  await until("segunda vista de A conectada", async () => (await a.session.status()).editors >= 2, 45_000);
  assert.equal(api.documents().filter((d) => d.uri.toString() === uriA.toString()).length, 1, "las dos vistas comparten documento y sesión");
  const twoViews = await a.session.status();
  evidence.frameAncestorsTwoViews = twoViews.frameAncestors;
  // El host da a los webviews de un mismo tipo de editor un origen estable: dos vistas pueden compartirlo.
  assert.ok(twoViews.frameAncestors.some((o) => o.startsWith("vscode-webview://")), "las vistas autorizaron su origen");
  await editViaWs(a.session.port, [{ op: "update", id: "ide-a", props: { name: "Marco IDE A (2 vistas)" } }], "Prueba IDE: renombrar en A");
  await until("A sucio otra vez", () => a.dirty);
  step(`Dos vistas de A: una sola sesión, ${twoViews.editors} editores conectados al mismo servidor (se sincronizan por su WS)`);

  // ── 6. Mensajes mal formados y CSP del shell ─────────────────────────
  const before = api.rejectedMessages();
  const bad: unknown[] = [
    null,
    "ready",
    [],
    { type: "ready" },
    { type: "ready", token: "x".repeat(40), origin: "vscode-webview://abc", ancestors: ["vscode-file://vscode-app"] },
    { type: "load", token: "y" },
    { type: "save", token: "z", extra: "x".repeat(5000) },
  ];
  for (const raw of bad) assert.equal(api.deliver(a, raw), false);
  assert.equal(api.rejectedMessages() - before, bad.length);
  await assert.rejects(a.session.rawRequest({ t: "replace", text: 5, reason: "revert" }), /no válido/);
  await assert.rejects(a.session.rawRequest({ t: "frame", origins: ["https://evil.example"] }), /no válido/);
  await assert.rejects(a.session.rawRequest({ t: "nope" }), /no válido/);
  await assert.rejects(a.session.replace("{no es json", "external"), /JSON inválido/);
  const view = [...a.views][0]!;
  const html = view.panel.webview.html;
  const meta = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  assert.match(meta, /default-src 'none'/);
  assert.match(meta, /script-src 'nonce-[A-Za-z0-9_-]+'/);
  assert.match(meta, new RegExp(`frame-src http://127\\.0\\.0\\.1:${a.session.port}/`));
  assert.ok(!html.includes(a.session.dir) && !html.includes(homedir()) && !html.includes(tmpdir()), "el HTML del webview no lleva rutas");
  assert.deepEqual(view.panel.webview.options.localResourceRoots, []);
  const health = JSON.stringify(await (await fetch(`http://127.0.0.1:${a.session.port}/api/health`)).json());
  assert.ok(!health.includes(a.session.dir), "health no expone la carpeta de la sesión");
  evidence.shellCsp = meta.replace(/nonce-[A-Za-z0-9_-]+/g, "nonce-…").replace(/127\.0\.0\.1:\d+/, "127.0.0.1:<puerto>");
  step(`${bad.length} mensajes de webview mal formados rechazados; IPC mal formado rechazado; CSP del shell con nonce y sin rutas`);

  // ── 7. Copia de seguridad (hot exit) y revertir ──────────────────────
  // Las ventanas de desarrollo de extensiones no escriben copias de hot exit (el host desactiva su carpeta de
  // Backups), así que aquí se llama al contrato `backupCustomDocument` del proveedor con un destino temporal: la copia
  // sale de la sesión viva, sin tocar el archivo, y `delete` la borra.
  const backupUri = vscode.Uri.file(join(fixtures, ".backup-a.jav"));
  const backup = await api.backup(a, backupUri);
  assert.match(await readFile(backupUri.fsPath, "utf8"), /Marco IDE A \(2 vistas\)/);
  assert.doesNotMatch(await readFile(uriA.fsPath, "utf8"), /2 vistas/, "la copia no toca el archivo");
  backup.delete();
  await until("copia borrada", () => !existsSync(backupUri.fsPath), 5000);
  // «Revertir archivo» actúa sobre la pestaña activa: se enfoca cada documento y se espera a que lo sea de verdad
  // (Cursor puede tardar en mover el foco entre grupos). A tiene dos vistas: basta revertir una.
  for (const [target, doc] of [[uriA, a], [uriB, b]] as const) {
    for (let attempt = 0; attempt < 3 && doc.dirty; attempt++) {
      await focusTab(target);
      await vscode.commands.executeCommand("workbench.action.files.revert");
      await until("revertido", () => !doc.dirty, 5_000).catch(() => undefined);
    }
  }
  await until(
    "A y B limpios tras revertir",
    () => !a.dirty && !b.dirty && [...tabFor(uriA), ...tabFor(uriB)].every((t) => !t.isDirty),
  ).catch((err: Error) => {
    throw new Error(`${err.message} [a.dirty=${a.dirty} b.dirty=${b.dirty} pestañas sucias=${[...tabFor(uriA), ...tabFor(uriB)].filter((t) => t.isDirty).map((t) => t.label).join(",")}]`);
  });
  assert.ok(!(await b.session.snapshot()).text.includes('"ide-b"'), "revertir B quita la edición sin guardar");
  assert.match((await a.session.snapshot()).text, /"Marco IDE A"/);
  step("backupCustomDocument (llamado por la API de pruebas) copia lo sin guardar sin tocar el archivo; revertir: A y B vuelven a lo guardado en disco y quedan limpios");

  // ── 8. Cambio externo con el documento limpio ────────────────────────
  const external = JSON.parse(await readFile(uriA.fsPath, "utf8")) as { name: string };
  external.name = "Cambiado fuera";
  await writeFile(uriA.fsPath, JSON.stringify(external, null, 2) + "\n");
  await until("recarga del cambio externo", async () => (await a.session.snapshot()).text.includes('"name": "Cambiado fuera"'), 20_000);
  assert.ok(!a.dirty, "una recarga externa no ensucia");
  step("Cambio externo con A limpio: se recarga en la sesión sin marcarla sucia");

  // ── 8b. Recarga externa a la vez que una edición del canvas (regresión de RC2/R3 en el host real) ─────────
  // Mismo camino que la persona: el archivo cambia en disco y, a la vez, el canvas manda `ops` por su WS. Con la
  // recarga por `expectedRevision` bajo el candado, la edición NUNCA puede perderse: o la recarga entra antes (y la
  // edición se aplica encima) o llega después (la recarga se rechaza como `stale`, la pestaña queda sucia y avisa).
  // Se varía el desfase para recorrer las dos mitades de la carrera y se comprueba que el estado es estable.
  const outcomes: string[] = [];
  for (const [i, lag] of [0, 15, 60, 150].entries()) {
    for (let attempt = 0; attempt < 3 && a.dirty; attempt++) {
      await focusTab(uriA);
      await vscode.commands.executeCommand("workbench.action.files.revert");
      await until("A limpio antes de la ronda", () => !a.dirty, 5_000).catch(() => undefined);
    }
    assert.ok(!a.dirty, `A sigue sucio antes de la ronda ${i}`);
    const disk = JSON.parse(await readFile(uriA.fsPath, "utf8")) as { name: string };
    const extName = `Concurrente ${i}`;
    disk.name = extName;
    const frameId = `conc-${i}`;
    const write = writeFile(uriA.fsPath, JSON.stringify(disk, null, 2) + "\n");
    const edit = delay(lag).then(() => editViaWs(a.session.port, [frame(frameId, `Edición concurrente ${i}`, 600 + i * 20, "#AA3366")], `Prueba IDE: edición concurrente ${i}`));
    await Promise.all([write, edit]);
    await until(`ronda ${i}: la edición sigue en la sesión`, async () => (await a.session.snapshot()).text.includes(`"${frameId}"`), 10_000);
    // Estable: tras dejar pasar la recarga (observador de archivos) la edición sigue y el estado es coherente.
    await delay(2500);
    const text = (await a.session.snapshot()).text;
    assert.ok(text.includes(`"${frameId}"`), `ronda ${i} (desfase ${lag} ms): la recarga externa PISÓ la edición del canvas`);
    const reloaded = text.includes(`"name": "${extName}"`);
    assert.ok(reloaded || a.dirty, `ronda ${i} (desfase ${lag} ms): ni se aplicó el cambio externo ni quedó sucio (estado engañoso)`);
    assert.ok(a.dirty, `ronda ${i}: tras una edición del canvas la pestaña debe quedar sucia (reloaded=${reloaded})`);
    outcomes.push(`${lag} ms → ${reloaded ? "recarga + edición" : "edición conservada, recarga rechazada"}`);
  }
  evidence.concurrentExternalReload = outcomes;
  // Devuelve A al estado esperado por los pasos siguientes (guardado + cambio externo de nombre).
  for (let attempt = 0; attempt < 3 && a.dirty; attempt++) {
    await focusTab(uriA);
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await until("A limpio tras las rondas", () => !a.dirty, 5_000).catch(() => undefined);
  }
  assert.ok(!a.dirty, "A sigue sucio tras revertir las rondas");
  const restore = JSON.parse(await readFile(uriA.fsPath, "utf8")) as { name: string };
  restore.name = "Cambiado fuera";
  await writeFile(uriA.fsPath, JSON.stringify(restore, null, 2) + "\n");
  await until("A recarga el nombre restaurado", async () => (await a.session.snapshot()).text.includes('"name": "Cambiado fuera"'), 20_000);
  assert.ok(!(await a.session.snapshot()).text.includes('"conc-'), "revertir dejó restos de las ediciones concurrentes");
  assert.ok(!a.dirty, "la recarga restaurada no debe ensuciar");
  step(`Recarga externa concurrente con ediciones del canvas (4 desfases): la edición nunca se perdió; resultados: ${outcomes.join("; ")}`);

  // ── 9. Cerrar todo: servidores fuera y carpetas borradas ─────────────
  const sessions = api.documents().map((d) => ({ pid: d.session.pid, dir: d.session.dir }));
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await until("documentos liberados", () => api.documents().length === 0, 20_000);
  await until("procesos y carpetas limpios", () => sessions.every((s) => !alive(s.pid) && !existsSync(s.dir)), 15_000);
  step(`Cerrar: ${sessions.length} servidores terminaron y sus carpetas temporales se borraron`);

  // ── 10. Reabrir A: lo guardado sigue ahí ─────────────────────────────
  await vscode.commands.executeCommand("vscode.openWith", uriA, VIEW_TYPE, vscode.ViewColumn.One);
  const again = await until("A reabierto", () => docFor(api, uriA));
  await until("iframe de A reabierto", async () => (await again.session.status()).editors >= 1, 45_000);
  const reopened = (await again.session.snapshot()).text;
  assert.match(reopened, /"id": "ide-a"/);
  assert.match(reopened, /"name": "Cambiado fuera"/);
  // La imagen (insertada con `attachment:` y guardada incrustada) sobrevive al cierre: la carpeta de la sesión anterior
  // ya no existe, así que solo puede venir del propio .jav.
  assert.match(reopened, /"id": "ide-img"/);
  assert.match(reopened, /data:image\/png;base64,/);
  const frameShot = await shot(uriA, again.session.port, "a-reopened", "ide-a", BLUE);
  const imageShot = await shot(uriA, again.session.port, "a-image-reopened", "ide-img", MAGENTA);
  evidence.reopenedCaptures = { frame: frameShot, image: imageShot };
  const last = { pid: again.session.pid, dir: again.session.dir };
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await until("última sesión limpia", () => api.documents().length === 0 && !alive(last.pid) && !existsSync(last.dir), 20_000);
  step("Reabrir A: el marco guardado y el cambio externo están; al cerrar, servidor y carpeta fuera");

  await historyLifecycle(api, uriA);
}

/** Paso 11 (también solo, con `JAV_IDE_ONLY=history`, para probar el historial sin depender de las capturas). */
async function historyLifecycle(api: JavIdeTestApi, uriA: vscode.Uri) {
  // ── 11. Versiones con nombre e historial duraderos por documento (R1 en el host real) ──────────────────────
  // Receta de docs/sprint7-ide-history.md: el historial vive en `<globalStorage>/history/<clave>/data/.jav-history/`,
  // la clave sale de la identidad del archivo (no de su ruta en claro) y la carpeta temporal de la sesión se borra
  // entera. Ciclo completo con el WS del editor: versión con nombre → editar → guardar → deshacer → guardar → cerrar
  // TODO → reabrir la misma URI → ver la versión, rehacer, deshacer y restaurar (todo deshacible y duradero).
  const userData = process.env.JAV_IDE_USERDATA ?? "";
  assert.ok(userData, "falta JAV_IDE_USERDATA");
  const storageDir = join(userData, "User", "globalStorage", EXTENSION_ID);
  const identity = await documentIdentity(uriA);
  assert.ok(identity, "el archivo A tiene identidad de historial");
  const keyDir = join(historyRoot(storageDir), historyKey(identity));
  const hasFrame = async (d: JavDocument, id: string) => (await d.session.snapshot()).text.includes(`"${id}"`);
  const saveAndClean = async (d: JavDocument) => {
    await focusTab(uriA);
    assert.ok(await vscode.workspace.save(uriA), "workspace.save devolvió el archivo");
    await until("A limpio tras guardar", () => !d.dirty && tabFor(uriA).every((t) => !t.isDirty), 15_000);
  };
  await vscode.commands.executeCommand("vscode.openWith", uriA, VIEW_TYPE, vscode.ViewColumn.One);
  const h1 = await until("A abierto (historial)", () => docFor(api, uriA));
  await until("iframe de A conectado (historial)", async () => (await h1.session.status()).editors >= 1, 45_000);
  const histDir1 = h1.session.dir;
  const ed1 = await editorClient(h1.session.port);
  await editViaWs(h1.session.port, [frame("hist-1", "Marco historial 1", 0, "#3355FF")], "Prueba IDE: historial 1");
  const made = await ed1.history({ action: "create", name: "Hito IDE" });
  assert.ok(made.ok, `crear la versión con nombre por WS falló: ${made.error ?? ""}`);
  await editViaWs(h1.session.port, [frame("hist-2", "Marco historial 2", 300, "#22AA66")], "Prueba IDE: historial 2");
  await until("A sucio (historial)", () => h1.dirty);
  await saveAndClean(h1);
  assert.match(await readFile(uriA.fsPath, "utf8"), /"hist-2"/, "el guardado lleva la edición 2");
  ed1.send({ type: "undo" });
  await until("deshacer quita hist-2", async () => !(await hasFrame(h1, "hist-2")) && (await hasFrame(h1, "hist-1")), 10_000);
  await saveAndClean(h1);
  assert.doesNotMatch(await readFile(uriA.fsPath, "utf8"), /"hist-2"/, "el guardado tras deshacer no lleva hist-2");
  const viewBefore = (await ed1.history({ action: "view" })).view!;
  assert.ok(viewBefore.versions.some((v) => v.name === "Hito IDE") && viewBefore.redo.length >= 1, `antes de cerrar: versiones ${JSON.stringify(viewBefore.versions.map((v) => v.name))}, rehacer ${viewBefore.redo.length}`);
  const closeStarted = Date.now();
  ed1.close();
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await until("sesión cerrada (historial)", () => api.documents().length === 0 && !alive(h1.session.pid) && !existsSync(histDir1), 20_000);
  // Diagnóstico de P3 (no cambia lo que se acepta): cómo salió el servidor, su traza de guardados y lo que vio el WS.
  const closeDiag = { closeMs: Date.now() - closeStarted, exit: h1.session.exit, logs: h1.session.logs.slice(-40), activity: ed1.activity() };
  evidence.historyClose = closeDiag;
  if (outDir) await writeFile(join(outDir, "history-close-diagnostics.json"), JSON.stringify(closeDiag, null, 2) + "\n");
  // Duradero y sin dueños: el historial sigue en globalStorage, `owners/` vacío, nada del documento ni de la sesión.
  assert.ok(existsSync(join(keyDir, "data", ".jav-history", "documento", "index.json")), "el índice del historial queda en globalStorage");
  if (outDir) {
    // Evidencia del diario tal como queda tras cerrar (solo metadatos: índice y lista de archivos; sin rutas del usuario).
    const jdir = join(keyDir, "data", ".jav-history", "documento");
    const index = await readFile(join(jdir, "index.json"), "utf8").catch(() => "(sin índice)");
    await writeFile(join(outDir, "history-index-after-close.json"), JSON.stringify({ files: readdirSync(jdir).sort(), index: (() => { try { return JSON.parse(index); } catch { return index; } })() }, null, 2) + "\n");
  }
  assert.deepEqual(readdirSync(join(keyDir, "owners")), [], "sin dueños tras cerrar");
  assert.deepEqual(readdirSync(keyDir).sort(), ["data", "owners"], "solo carpetas del historial");
  assert.ok(!keyDir.includes("ide-test") && !historyKey(identity).includes("a.jav"), "la clave no contiene el nombre del archivo");
  // Reabrir la MISMA URI.
  await vscode.commands.executeCommand("vscode.openWith", uriA, VIEW_TYPE, vscode.ViewColumn.One);
  const h2 = await until("A reabierto (historial)", () => docFor(api, uriA));
  await until("iframe de A reabierto (historial)", async () => (await h2.session.status()).editors >= 1, 45_000);
  const ed2 = await editorClient(h2.session.port);
  const view2 = (await ed2.history({ action: "view" })).view!;
  if (outDir) await writeFile(join(outDir, "history-view-after-reopen.json"), JSON.stringify(view2, null, 2) + "\n");
  evidence.historyReopenLogs = h2.session.logs.filter((l) => l.startsWith("[jav]"));
  assert.ok(view2.versions.some((v) => v.name === "Hito IDE"), `la versión con nombre no sobrevivió al cierre: ${JSON.stringify(view2.versions.map((v) => v.name))}`);
  assert.ok(await hasFrame(h2, "hist-1") && !(await hasFrame(h2, "hist-2")), "A reabre en el estado guardado");
  assert.ok(view2.redo.length >= 1, `la pila de rehacer sobrevivió (${view2.redo.length}); avisos: ${JSON.stringify(view2.warnings)}`);
  ed2.send({ type: "redo" });
  await until("rehacer devuelve hist-2", () => hasFrame(h2, "hist-2"), 10_000);
  ed2.send({ type: "undo" });
  await until("deshacer quita hist-2 otra vez", async () => !(await hasFrame(h2, "hist-2")), 10_000);
  ed2.send({ type: "undo" });
  await until("deshacer quita hist-1", async () => !(await hasFrame(h2, "hist-1")), 10_000);
  const view3 = (await ed2.history({ action: "view" })).view!;
  const hito = view3.versions.find((v) => v.name === "Hito IDE")!;
  const restored = await ed2.history({ action: "restore", versionId: hito.id, revision: view3.revision });
  assert.ok(restored.ok, `restaurar «Hito IDE» falló: ${restored.error ?? ""}`);
  assert.ok(await hasFrame(h2, "hist-1") && !(await hasFrame(h2, "hist-2")), "restaurar devuelve el estado de la versión (hist-1 sin hist-2)");
  ed2.send({ type: "undo" });
  await until("deshacer la restauración", async () => !(await hasFrame(h2, "hist-1")), 10_000);
  ed2.send({ type: "redo" });
  await until("rehacer la restauración", () => hasFrame(h2, "hist-1"), 10_000);
  await saveAndClean(h2);
  ed2.close();
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await until("sesión final cerrada", () => api.documents().length === 0 && !alive(h2.session.pid) && !existsSync(h2.session.dir), 20_000);
  assert.deepEqual(readdirSync(join(keyDir, "owners")), [], "sin dueños al final");
  evidence.durableHistory = { keyDirName: historyKey(identity), contents: readdirSync(keyDir).sort(), versions: view3.versions.map((v) => v.name), redoAfterReopen: view2.redo.length, warningsAfterReopen: view2.warnings.map((w) => w.kind) };
  step(`Historial duradero en el host: versión «Hito IDE» por WS, edición/guardar/deshacer, cerrar todo y reabrir la misma URI → versión, rehacer (${view2.redo.length}), deshacer y restaurar (deshacible) funcionan; owners vacío; carpeta temporal y servidor fuera; historial persistente en globalStorage (esperado)`);
}
