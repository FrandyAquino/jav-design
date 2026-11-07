import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import WebSocket from "ws";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { HistoryView } from "../../src/core/model/history.ts";
import { historyKey, historyRoot } from "../../extension/src/durableHistory.ts";
import { Session, SESSION_DOC_ID, type SessionPaths } from "../../extension/src/session.ts";

/**
 * Sprint 7 · R1 en el IDE con el servidor de verdad: `Session.start` lanza el bundle del servidor (compilado aquí
 * desde las fuentes, como `scripts/build-extension.ts`) con `JAV_IDE_DOC` y el canal IPC reales. Versiones y
 * deshacer por el WS del editor (con su Origin), ediciones por el puente (`replace`). Todo en carpetas temporales;
 * `HOME` también, para no tocar `~/.jav-design`.
 */

let tmp = "";
let paths: SessionPaths;
const savedHome = process.env.HOME;

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), "jav-session-history-"));
  const serverDir = join(tmp, "server");
  await build({
    entryPoints: [join(import.meta.dirname, "../../src/server/main.ts")],
    outfile: join(serverDir, "server.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["bufferutil", "utf-8-validate"],
    banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
    logLevel: "silent",
  });
  const editorDir = join(tmp, "editor");
  await mkdir(editorDir);
  await writeFile(join(editorDir, "index.html"), "<!doctype html><title>x</title>");
  const home = join(tmp, "home");
  await mkdir(home);
  process.env.HOME = home;
  paths = { serverDir, editorDir, storageDir: join(tmp, "global") };
});

after(async () => {
  process.env.HOME = savedHome;
  await rm(tmp, { recursive: true, force: true });
});

const text = (name: string) => JSON.stringify(blankDocument(name), null, 2) + "\n";
const exists = (path: string) => lstat(path).then(() => true, () => false);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Cliente del editor (mismo Origin que el iframe): manda `msg` y espera la respuesta `reply` con su `ref`. */
async function editor(port: number) {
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
    async history(req: Record<string, unknown>): Promise<{ ok: boolean; view?: HistoryView; error?: string; version?: { id: string } }> {
      const ref = `r${++seq}`;
      ws.send(JSON.stringify({ type: "history:request", ref, id: SESSION_DOC_ID, ...req }));
      for (let i = 0; i < 400; i++) {
        const hit = inbox.find((m) => m.type === "history:result" && m.ref === ref);
        if (hit) return hit as never;
        await delay(25);
      }
      throw new Error("sin respuesta del historial");
    },
    close: () => ws.close(),
  };
}

async function nameOf(s: Session): Promise<string> {
  return (JSON.parse((await s.snapshot()).text) as { name: string }).name;
}

async function waitName(s: Session, name: string) {
  for (let i = 0; i < 200; i++) {
    if ((await nameOf(s)) === name) return;
    await delay(25);
  }
  assert.equal(await nameOf(s), name);
}

async function undo(s: Session, ed: Awaited<ReturnType<typeof editor>>, expected: string) {
  ed.send({ type: "undo" });
  await waitName(s, expected);
}

async function redo(s: Session, ed: Awaited<ReturnType<typeof editor>>, expected: string) {
  ed.send({ type: "redo" });
  await waitName(s, expected);
}

async function open(source: string, key: string | undefined) {
  const s = await Session.start(paths, source, undefined, key ? { historyKey: key } : {});
  const ed = await editor(s.port);
  return { s, ed };
}

async function closeSession(w: { s: Session; ed: Awaited<ReturnType<typeof editor>> }): Promise<string> {
  const saved = (await w.s.snapshot()).text;
  w.ed.close();
  await w.s.dispose();
  return saved;
}

const keyA = historyKey("file:/proyecto/a.jav");
const keyB = historyKey("file:/proyecto/b.jav");

test("cerrar del todo y reabrir la misma URI: versiones, deshacer/rehacer y restaurar siguen", { timeout: 90_000 }, async () => {
  let w = await open(text("Base"), keyA);
  assert.equal(w.s.historyMode, "durable");
  const tempDir = w.s.dir;
  await w.s.replace(text("Uno"), "revert");
  const created = await w.ed.history({ action: "create", name: "Hito" });
  assert.equal(created.ok, true, created.error ?? "");
  await w.s.replace(text("Dos"), "revert");
  await undo(w.s, w.ed, "Uno");
  const saved = await closeSession(w);
  assert.ok(!(await exists(tempDir)), "la carpeta temporal (documento, adjuntos, ajustes) se borra");
  const base = join(historyRoot(paths.storageDir), keyA);
  assert.deepEqual(await readdir(join(base, "owners")), [], "sin dueño al cerrar");
  assert.ok(await exists(join(base, "data", ".jav-history", SESSION_DOC_ID, "index.json")), "el historial queda en globalStorage");
  assert.deepEqual((await readdir(base)).sort(), ["data", "owners"], "solo carpetas del historial; nada del documento ni de la sesión");

  w = await open(saved, keyA);
  assert.equal(await nameOf(w.s), "Uno");
  let view = (await w.ed.history({ action: "view" })).view!;
  assert.deepEqual(view.versions.map((v) => v.name), ["Hito"]);
  assert.deepEqual(view.warnings, []);
  await redo(w.s, w.ed, "Dos");
  await undo(w.s, w.ed, "Uno");
  await undo(w.s, w.ed, "Base");
  view = (await w.ed.history({ action: "view" })).view!;
  const restored = await w.ed.history({ action: "restore", versionId: view.versions[0]!.id, revision: view.revision });
  assert.equal(restored.ok, true, restored.error ?? "");
  assert.equal(await nameOf(w.s), "Uno");
  await undo(w.s, w.ed, "Base");
  await closeSession(w);
});

test("otra URI tiene su propio historial; untitled (sin clave) solo dura la sesión", { timeout: 60_000 }, async () => {
  const b = await open(text("B"), keyB);
  assert.deepEqual((await b.ed.history({ action: "view" })).view!.versions, []);
  await closeSession(b);
  const u = await open(text("Sin título"), undefined);
  assert.equal(u.s.historyMode, "session");
  await u.s.replace(text("Sin título 2"), "revert");
  assert.equal((await u.ed.history({ action: "create", name: "Temporal" })).ok, true);
  await closeSession(u);
  const again = await open(text("Sin título 2"), undefined);
  assert.deepEqual((await again.ed.history({ action: "view" })).view!.versions, []);
  await closeSession(again);
});

test("la misma URI abierta a la vez: la segunda sesión no escribe el diario; la primera queda intacta", { timeout: 60_000 }, async () => {
  const first = await open(text("Uno"), keyA);
  const second = await open(text("Uno"), keyA);
  assert.equal(first.s.historyMode, "durable");
  assert.equal(second.s.historyMode, "busy");
  await second.s.replace(text("Intrusa"), "revert");
  assert.equal((await second.ed.history({ action: "create", name: "De la segunda" })).ok, true);
  await closeSession(second);
  const view = (await first.ed.history({ action: "view" })).view!;
  assert.ok(!view.versions.some((v) => v.name === "De la segunda"));
  const saved = await closeSession(first);
  const reopened = await open(saved, keyA);
  assert.equal(reopened.s.historyMode, "durable", "tras cerrar las dos se vuelve a reclamar");
  const names = (await reopened.ed.history({ action: "view" })).view!.versions.map((v) => v.name);
  assert.ok(names.includes("Hito") && !names.includes("De la segunda"));
  await closeSession(reopened);
});

test("archivo cambiado fuera con la sesión cerrada: se abre lo del disco y deshacer vuelve a lo de Jav", { timeout: 60_000 }, async () => {
  const w = await open(text("Editado fuera"), keyA);
  assert.equal(await nameOf(w.s), "Editado fuera");
  const view = (await w.ed.history({ action: "view" })).view!;
  assert.ok(view.warnings.some((x) => x.kind === "external"));
  assert.ok(view.versions.some((v) => v.name === "Hito"));
  await undo(w.s, w.ed, "Uno");
  await closeSession(w);
});

test("servidor muerto de golpe (IDE caído): la versión ya estaba en disco; hot exit con lo no guardado sigue", { timeout: 60_000 }, async () => {
  const w = await open(text("Antes del corte"), keyB);
  await w.s.replace(text("Con versión"), "revert");
  assert.equal((await w.ed.history({ action: "create", name: "Antes de caer" })).ok, true);
  const backup = (await w.s.snapshot()).text;
  w.ed.close();
  process.kill(-w.s.pid, "SIGKILL");
  for (let i = 0; i < 100 && w.s.running; i++) await delay(25);
  await w.s.dispose();
  // Hot exit: el IDE reabre con su copia de lo no guardado (la misma instantánea) y la misma URI.
  const again = await open(backup, keyB);
  assert.equal(again.s.historyMode, "durable");
  assert.equal(await nameOf(again.s), "Con versión");
  const view = (await again.ed.history({ action: "view" })).view!;
  assert.ok(view.versions.some((v) => v.name === "Antes de caer"));
  assert.deepEqual(view.warnings, []);
  await closeSession(again);
});
