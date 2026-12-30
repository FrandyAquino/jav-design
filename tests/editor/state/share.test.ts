import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SHARE_ERRORS, type ShareInfo, type ShareListView } from "../../../src/core/export/share.ts";
import {
  SHARE_OFFLINE,
  askRevoke,
  cancelRevoke,
  closeShare,
  confirmRevoke,
  copyShareLink,
  createShare,
  formatShareBytes,
  getShareUi,
  openShare,
  resetShareUiForTests,
  readShareAnalytics,
  setShareTransport,
  sharesChanged,
  shareCreateBlocker,
  shareQuotaText,
  type ShareRequest,
} from "../../../src/editor/state/share.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

// Sprint 7 · modelo del diálogo «Compartir snapshot», sin DOM ni red.

const tick = () => new Promise((r) => setTimeout(r, 0));
const TOKEN = "A".repeat(43);

function info(id = "a".repeat(64)): ShareInfo {
  return {
    id,
    url: `http://127.0.0.1:4573/s/${TOKEN}`,
    downloadUrl: `http://127.0.0.1:4573/s/${TOKEN}/download`,
    title: "Landing",
    pages: 2,
    bytes: 2048,
    revision: "e-3",
    createdAt: "2026-11-06T10:00:00.000Z",
    fileName: "Landing-snapshot-20261106-1000.html",
  };
}
function view(items: ShareInfo[] = [], patch: Partial<ShareListView> = {}): ShareListView {
  return { items, orphans: [], total: items.length, limits: { perDocument: 20, total: 100, bytes: 40 * 1024 * 1024 }, ...patch };
}

let calls: ShareRequest[] = [];
let reply: (r: ShareRequest) => Promise<Record<string, unknown>>;

beforeEach(() => {
  calls = [];
  reply = async () => ({ ok: true, view: view() });
  setShareTransport((r) => {
    calls.push(r);
    return reply(r);
  });
  useEditor.setState({ connected: true, docId: "landing" });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  setShareTransport(null);
  resetShareUiForTests();
});

test("abrir pide la lista del documento abierto; cerrar descarta respuestas tardías", async () => {
  let release!: () => void;
  reply = () => new Promise((ok) => (release = () => ok({ ok: true, view: view([info()]) })));
  openShare(null);
  assert.equal(getShareUi().open, true);
  assert.deepEqual(calls, [{ action: "list", id: "landing" }]);
  closeShare();
  release();
  await tick();
  assert.equal(getShareUi().view, null);
});

test("crear: una petición a la vez, resalta el nuevo y avisa con el alcance local", async () => {
  openShare(null);
  await tick();
  const created = info("b".repeat(64));
  let release!: () => void;
  reply = (r) => (r.action === "create" ? new Promise((ok) => (release = () => ok({ ok: true, view: view([created]), info: created }))) : Promise.resolve({ ok: true, view: view() }));
  const p = createShare();
  assert.equal(getShareUi().pending, "create");
  assert.equal(await createShare(), null, "la segunda no sale");
  release();
  assert.deepEqual(await p, created);
  assert.equal(getShareUi().createdId, created.id);
  assert.equal(getShareUi().view?.items.length, 1);
  assert.match(useToasts.getState().toasts[0]!.hint ?? "", /solo se abre en este equipo/);
  assert.deepEqual(calls.map((c) => c.action), ["list", "create"]);
});

test("errores del servidor se muestran tal cual (recortados); respuestas mal formadas → genérico", async () => {
  openShare(null);
  await tick();
  reply = async () => ({ ok: false, error: "No se pudo incrustar la fuente «Inter»: …" });
  await createShare();
  assert.equal(getShareUi().error, "No se pudo incrustar la fuente «Inter»: …");
  reply = async () => ({ ok: true, view: view(), info: { ...info(), url: "https://evil.example/s/x" } });
  await createShare();
  assert.equal(getShareUi().error, SHARE_ERRORS.create);
  reply = async () => ({ ok: true, view: { items: "x" } });
  await createShare();
  assert.equal(getShareUi().error, SHARE_ERRORS.create);
});

test("revocar pide confirmación, envía el id y avisa de que las descargas no se borran", async () => {
  reply = async (r) => ({ ok: true, view: r.action === "revoke" ? view() : view([info()]) });
  openShare(null);
  await tick();
  askRevoke(info().id);
  assert.equal(getShareUi().confirm, info().id);
  cancelRevoke();
  assert.equal(getShareUi().confirm, null);
  askRevoke(info().id);
  await confirmRevoke();
  assert.deepEqual(calls.at(-1), { action: "revoke", id: "landing", shareId: info().id });
  assert.equal(getShareUi().view?.items.length, 0);
  assert.match(useToasts.getState().toasts[0]!.hint ?? "", /copias ya descargadas no se pueden borrar/);
});

test("copiar el enlace usa la URL local exacta; si el portapapeles falla, lo dice", async () => {
  openShare(null);
  await tick();
  const written: string[] = [];
  assert.equal(await copyShareLink(info(), async (t) => void written.push(t)), true);
  assert.deepEqual(written, [`http://127.0.0.1:4573/s/${TOKEN}`]);
  assert.equal(getShareUi().copiedId, info().id);
  assert.equal(await copyShareLink(info(), async () => { throw new Error("denegado"); }), false);
  assert.match(getShareUi().error ?? "", /selecciónalo y cópialo a mano/);
});

test("bloqueos de crear, cuota y tamaños", () => {
  assert.equal(shareCreateBlocker({ view: null, pending: null }, false), SHARE_OFFLINE);
  const full = view(Array.from({ length: 20 }, (_, i) => info(String(i).padStart(64, "0"))));
  assert.equal(shareCreateBlocker({ view: full, pending: null }, true), SHARE_ERRORS.perDocument);
  assert.equal(shareCreateBlocker({ view: view([], { total: 100 }), pending: null }, true), SHARE_ERRORS.total);
  assert.equal(shareCreateBlocker({ view: view(), pending: null }, true), null);
  assert.equal(shareQuotaText(view([info()])), "1 de 20 snapshots de este documento");
  assert.equal(formatShareBytes(512), "512 B");
  assert.equal(formatShareBytes(2048), "2 KB");
  assert.equal(formatShareBytes(3 * 1024 * 1024), "3.0 MB");
});

test("sin red: el diálogo abre y explica que no hay conexión", async () => {
  setShareTransport(null);
  openShare(null);
  await tick();
  assert.equal(getShareUi().error, SHARE_OFFLINE);
});


test("analytics opt-in is explicit and late metrics cannot cross a document change", async () => {
  openShare(null); await tick();
  const tracked = { ...info(), url: `${info().url}/view`, analytics: true };
  reply = async () => ({ ok: true, view: view([tracked]), info: tracked });
  assert.deepEqual(await createShare(true), tracked);
  assert.deepEqual(calls.at(-1), { action: "create", id: "landing", analytics: true });
  let finish!: (value: Record<string, unknown>) => void;
  reply = () => new Promise((resolve) => { finish = resolve; });
  const reading = readShareAnalytics(tracked.id);
  useEditor.setState({ docId: "different" });
  finish({ ok: true, analytics: { views: 1, frames: [{ name: "Cover", milliseconds: 1000 }] } });
  await assert.rejects(reading, /documento cambió/);
});

test("un cambio en otra ventana vuelve a leer la lista abierta de ese documento, y solo esa", async () => {
  openShare(null);
  await new Promise((r) => setTimeout(r, 0));
  sharesChanged("otro");
  assert.equal(calls.length, 1);
  sharesChanged("landing");
  assert.deepEqual(calls.map((c) => c.action), ["list", "list"]);
});

test("una revocación ajena durante una creación propia se lee al terminar, también si la creación falla", async () => {
  openShare(null); await tick();
  let fail!: (value: Record<string, unknown>) => void;
  reply = () => new Promise((resolve) => { fail = resolve; });
  const creating = createShare();
  sharesChanged("landing");
  assert.deepEqual(calls.map((c) => c.action), ["list", "create"]);
  reply = async () => ({ ok: true, view: view([]) });
  fail({ ok: false, error: "No" });
  await creating; await tick();
  assert.deepEqual(calls.map((c) => c.action), ["list", "create", "list"]);
  assert.equal(getShareUi().view?.items.length, 0);
  assert.equal(getShareUi().error, "No");
});
