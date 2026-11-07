import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
 * Sprint 7 · P3 (rehacer perdido al cerrar en el host real). Causa: al cerrar la última pestaña, `panel.onDidDispose`
 * manda `frame` (u otra petición) por el IPC y en el mismo instante `Session.dispose` desconecta el canal. El servidor
 * contesta con `process.send` sobre un canal ya cerrado: sin callback, Node emite `error` (EPIPE o
 * ERR_IPC_CHANNEL_CLOSED) en `process`, nadie lo escucha y el servidor muere con código 1 **antes** de `flush`. El
 * deshacer de los últimos 250 ms (guardado diferido) no llega al diario y la reapertura ve archivo ≠ `head`.
 *
 * Servidor real (bundle de `src/server/main.ts`) y `Session` real, como `sessionHistory.test.ts`; `HOME` temporal.
 */

let tmp = "";
let paths: SessionPaths;
const savedHome = process.env.HOME;

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), "jav-session-redo-"));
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
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    async view(): Promise<HistoryView> {
      const ref = `r${++seq}`;
      ws.send(JSON.stringify({ type: "history:request", ref, id: SESSION_DOC_ID, action: "view" }));
      for (let i = 0; i < 400; i++) {
        const hit = inbox.find((m) => m.type === "history:result" && m.ref === ref) as { view?: HistoryView } | undefined;
        if (hit?.view) return hit.view;
        await delay(10);
      }
      throw new Error("sin respuesta del historial");
    },
    close: () => ws.close(),
  };
}

const nameOf = async (s: Session) => (JSON.parse((await s.snapshot()).text) as { name: string }).name;

async function waitName(s: Session, name: string) {
  for (let i = 0; i < 300 && (await nameOf(s)) !== name; i++) await delay(5);
  assert.equal(await nameOf(s), name);
}

const indexOf = async (key: string) =>
  JSON.parse(await readFile(join(historyRoot(paths.storageDir), key, "data", ".jav-history", SESSION_DOC_ID, "index.json"), "utf8")) as {
    head: { name: string };
    undo: unknown[];
    redo: unknown[];
  };

/** Cierre como el del host: una petición IPC en vuelo (la de `onDidDispose`) y `dispose` en el mismo tick. */
const closeWith = {
  frame: (s: Session) => void s.allowFrame([]).catch(() => {}),
  status: (s: Session) => void s.status().catch(() => {}),
  snapshot: (s: Session) => void s.snapshot().catch(() => {}),
};

for (const [kind, inFlight] of Object.entries(closeWith)) {
  test(`cerrar con una petición «${kind}» en vuelo: el servidor guarda antes de salir y el deshacer reciente (rehacer) sobrevive`, { timeout: 60_000 }, async () => {
    const key = historyKey(`file:/proyecto/p3-${kind}.jav`);
    let s = await Session.start(paths, text("Base"), undefined, { historyKey: key });
    let ed = await editor(s.port);
    await s.replace(text("Uno"), "revert");
    await s.replace(text("Dos"), "revert");
    // Pasado el guardado diferido del commit (el diario ya tiene «Dos»), deshacer y cerrar dentro de los 250 ms.
    await delay(400);
    ed.send({ type: "undo" });
    await waitName(s, "Uno");
    const saved = (await s.snapshot()).text;
    ed.close();
    inFlight(s);
    await s.dispose();
    assert.deepEqual(s.exit, { code: 0, signal: null, forced: false }, `el servidor salió mal: ${s.logs.slice(-8).join(" | ")}`);
    const index = await indexOf(key);
    assert.equal(index.head.name, "Uno", "el diario cerrado lleva el deshacer");
    assert.equal(index.redo.length, 1, "el diario cerrado lleva la pila de rehacer");

    s = await Session.start(paths, saved, undefined, { historyKey: key });
    ed = await editor(s.port);
    const view = await ed.view();
    assert.deepEqual(view.warnings, [], "sin aviso de cambio externo");
    assert.equal(view.redo.length, 1, "rehacer sobrevive a cerrar y reabrir");
    ed.send({ type: "redo" });
    await waitName(s, "Dos");
    ed.close();
    await s.dispose();
    assert.equal(s.exit?.code, 0);
  });
}
