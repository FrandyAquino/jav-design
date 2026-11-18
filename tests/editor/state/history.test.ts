import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { VERSION_ERRORS, type HistoryView } from "../../../src/core/model/history.ts";
import {
  HISTORY_OFFLINE,
  askDelete,
  askRestore,
  cancelConfirm,
  closeHistory,
  createBlocker,
  formatBytes,
  formatWhen,
  getHistoryUi,
  historyChanged,
  openHistory,
  quotaText,
  resetHistoryUiForTests,
  readHistorySnapshot,
  restoreExplanation,
  runConfirm,
  saveVersion,
  setHistoryTransport,
  setRenameVersionDraft,
  setVersionDraft,
  startRename,
  submitRename,
  type HistoryRequest,
} from "../../../src/editor/state/history.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";

// Sprint 7 · modelo del diálogo «Historial y versiones», sin DOM ni red.

const tick = () => new Promise((r) => setTimeout(r, 0));

test("leer una versión para comparar no reemplaza el documento ni el estado del historial", async () => {
  const doc = blankDocument("Versión antigua");
  reply = async () => ({ ok: true, snapshot: { doc, name: "Antes", revision: "r-old" } });
  const state = getHistoryUi();
  const current = useEditor.getState().doc;
  const snapshot = await readHistorySnapshot("landing", "v-aaaaaaaaaaaa");
  assert.equal(snapshot.doc.name, "Versión antigua");
  assert.equal(getHistoryUi(), state);
  assert.equal(useEditor.getState().doc, current);
  assert.deepEqual(calls.at(-1), { action: "snapshot", id: "landing", versionId: "v-aaaaaaaaaaaa" });
  reply = async () => ({ ok: true, snapshot: { doc: {}, name: "Roto", revision: "r" } });
  await assert.rejects(readHistorySnapshot("landing", "v-aaaaaaaaaaaa"));
});

function makeView(patch: Partial<HistoryView> = {}): HistoryView {
  return {
    docId: "landing",
    revision: "r-1",
    undo: [{ summary: "Mover", agent: "Tú", at: "2026-11-06T10:00:00.000Z" }],
    redo: [],
    versions: [{ id: "v-aaaaaaaaaaaa", name: "Base", kind: "manual", createdAt: "2026-11-06T09:00:00.000Z", agent: "Tú", bytes: 2048 }],
    warnings: [],
    limits: { steps: 100, manual: 50, auto: 10, versionBytes: 1 },
    ...patch,
  };
}

let calls: HistoryRequest[] = [];
let reply: (r: HistoryRequest) => Promise<Record<string, unknown>>;

beforeEach(() => {
  calls = [];
  reply = async () => ({ ok: true, view: makeView() });
  setHistoryTransport((r) => {
    calls.push(r);
    return reply(r);
  });
  useEditor.setState({ connected: true, docId: "landing" });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  setHistoryTransport(null);
  resetHistoryUiForTests();
});

test("abrir pide la vista del documento abierto; cerrar descarta respuestas tardías", async () => {
  let release!: () => void;
  reply = (r) => new Promise((ok) => { release = () => ok({ ok: true, view: makeView({ docId: r.id }) }); });
  openHistory(null);
  assert.equal(getHistoryUi().open, true);
  assert.equal(getHistoryUi().loading, true);
  assert.deepEqual(calls, [{ action: "view", id: "landing" }]);
  closeHistory();
  release();
  await tick();
  assert.equal(getHistoryUi().view, null);
  assert.equal(getHistoryUi().open, false);
});

test("guardar versión: valida el nombre sin enviar, envía y limpia el campo con aviso", async () => {
  openHistory(null);
  await tick();
  setVersionDraft("  ");
  await saveVersion();
  assert.equal(calls.length, 1, "un nombre vacío no se envía");
  assert.ok(getHistoryUi().error);
  setVersionDraft("Hito");
  reply = async () => ({ ok: true, view: makeView(), version: { id: "v-bbbbbbbbbbbb", name: "Hito", kind: "manual", createdAt: "t", agent: "Tú", bytes: 1 } });
  await saveVersion();
  assert.deepEqual(calls[1], { action: "create", id: "landing", name: "Hito" });
  assert.equal(getHistoryUi().draft, "");
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "Versión «Hito» guardada");
});

test("restaurar envía la revisión vista; una antigua muestra el error y recarga la lista", async () => {
  openHistory(null);
  await tick();
  askRestore("v-aaaaaaaaaaaa");
  assert.deepEqual(getHistoryUi().confirm, { kind: "restore", versionId: "v-aaaaaaaaaaaa" });
  reply = async (r) => (r.action === "restore" ? { ok: false, error: VERSION_ERRORS.stale } : { ok: true, view: makeView({ revision: "r-2" }) });
  await runConfirm();
  assert.deepEqual(calls[1], { action: "restore", id: "landing", versionId: "v-aaaaaaaaaaaa", revision: "r-1" });
  assert.equal(getHistoryUi().error, VERSION_ERRORS.stale);
  await tick();
  assert.equal(calls[2]?.action, "view", "se pone al día");
  assert.equal(getHistoryUi().view?.revision, "r-2");
  // Con la nueva revisión, restaurar funciona y avisa de la copia automática.
  askRestore("v-aaaaaaaaaaaa");
  reply = async () => ({ ok: true, view: makeView({ revision: "r-3" }), version: { id: "v-cccccccccccc", name: "Antes de restaurar «Base»", kind: "auto", createdAt: "t", agent: "Jav Design", bytes: 1 } });
  await runConfirm();
  assert.equal(calls.at(-1)?.revision, "r-2");
  assert.equal(getHistoryUi().confirm, null);
  assert.match(useToasts.getState().toasts.at(-1)?.hint ?? "", /versión automática/);
});

test("una acción a la vez; borrar y cancelar; renombrar sin cambios no envía", async () => {
  openHistory(null);
  await tick();
  let release!: () => void;
  reply = () => new Promise((ok) => { release = () => ok({ ok: true, view: makeView({ versions: [] }) }); });
  askDelete("v-aaaaaaaaaaaa");
  const deleting = runConfirm();
  assert.equal(getHistoryUi().pending, "delete");
  askRestore("v-aaaaaaaaaaaa");
  assert.equal(getHistoryUi().confirm?.kind, "delete", "no se cambia la confirmación con una petición en curso");
  await runConfirm();
  assert.equal(calls.filter((c) => c.action === "delete").length, 1);
  release();
  await deleting;
  assert.equal(getHistoryUi().view?.versions.length, 0);
  reply = async () => ({ ok: true, view: makeView() });
  await (async () => { historyChanged("landing"); await tick(); })();
  startRename("v-aaaaaaaaaaaa");
  const before = calls.length;
  await submitRename();
  assert.equal(calls.length, before, "mismo nombre: nada");
  startRename("v-aaaaaaaaaaaa");
  setRenameVersionDraft("Base 2");
  await submitRename();
  assert.deepEqual(calls.at(-1), { action: "rename", id: "landing", versionId: "v-aaaaaaaaaaaa", name: "Base 2" });
  askDelete("v-aaaaaaaaaaaa");
  cancelConfirm();
  assert.equal(getHistoryUi().confirm, null);
});

test("sin red: error claro; historyChanged solo recarga el documento abierto", async () => {
  setHistoryTransport(null);
  openHistory(null);
  await tick();
  assert.equal(getHistoryUi().error, HISTORY_OFFLINE);
  setHistoryTransport(async (r) => { calls.push(r); return { ok: true, view: makeView() }; });
  historyChanged("otro");
  await tick();
  assert.equal(calls.length, 0);
  historyChanged("landing");
  await tick();
  assert.equal(calls.length, 1);
});

test("respuestas sin forma se rechazan", async () => {
  reply = async () => ({ ok: true, view: { docId: "x" } });
  openHistory(null);
  await tick();
  assert.equal(getHistoryUi().view, null);
  assert.equal(getHistoryUi().error, VERSION_ERRORS.list);
});

test("funciones puras: explicación, cuota, bloqueo, fechas y tamaños", () => {
  assert.match(restoreExplanation("Base"), /un solo paso que puedes deshacer/);
  assert.match(restoreExplanation("Base"), /versión automática/);
  assert.match(restoreExplanation("Base"), /no se restaura nada/);
  const full = makeView({ limits: { steps: 100, manual: 1, auto: 10, versionBytes: 1 } });
  assert.equal(quotaText(full), "1 de 1 versiones con nombre");
  assert.equal(createBlocker({ view: full, pending: null, draft: "" }, true), VERSION_ERRORS.manualFull);
  assert.equal(createBlocker({ view: makeView(), pending: null, draft: "" }, false), HISTORY_OFFLINE);
  assert.equal(createBlocker({ view: makeView(), pending: null, draft: "" }, true), null);
  const now = Date.parse("2026-11-06T12:00:00.000Z");
  assert.equal(formatWhen("2026-11-06T11:59:30.000Z", now), "ahora mismo");
  assert.equal(formatWhen("2026-11-06T11:55:00.000Z", now), "hace 5 min");
  assert.equal(formatWhen("basura", now), "");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2 KB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MB");
});
