import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueuedMessage } from "../../../../src/core/agents/chat.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import { MAX_QUEUE, composerKeyAction, queueView, sendState, takeBack, type SendInput } from "../../../../src/editor/features/agent/queueModel.ts";

const q = (id: string, text: string, extra: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text,
  role: "designer",
  review: 1,
  settings: defaultSettings("claude"),
  withSelection: true,
  at: "2026-10-31T00:00:00.000Z",
  ...extra,
});

test("queueView: nada en cola no pinta; en cola y en pausa con sus textos", () => {
  assert.equal(queueView(undefined), null);
  assert.equal(queueView({ queue: [] }), null);
  const img = { id: "a".repeat(32), type: "png", width: 1, height: 1, bytes: 1, name: "x.png", source: "upload" } as const;
  const view = queueView({ agentName: "Nova", queue: [q("q1", "Haz el\nlogin"), q("q2", "Y el móvil", { skill: "movil", attachments: [img, img] })] })!;
  assert.equal(view.header, "En cola · 2");
  assert.equal(view.help, "Se envían al terminar. ⌘↵ interrumpe y envía ya.");
  assert.deepEqual(view.rows.map((r) => [r.index, r.text, r.images, r.skill]), [[1, "Haz el login", 0, undefined], [2, "Y el móvil", 2, "movil"]]);
  assert.equal(view.rows[0]!.tip, "Haz el\nlogin");
  assert.equal(view.rows[1]!.tip, null);
  assert.equal(view.rows[0]!.sendNowLabel, "Interrumpir a Nova y enviar este ya");
  assert.equal(view.full, false);
  assert.equal(queueView({ queue: [q("q1", "x")] }, { mac: false })!.help, "Se envían al terminar. Ctrl+↵ interrumpe y envía ya.");

  const paused = queueView({ queuePaused: true, queue: [q("q1", "x"), q("q2", "y")] })!;
  assert.equal(paused.header, "En pausa · 2");
  assert.equal(paused.help, null);
  assert.equal(paused.paused, true);
  assert.equal(queueView({ queue: Array.from({ length: MAX_QUEUE }, (_, i) => q(`q${i}`, "x")) })!.full, true);
  assert.equal(queueView({ queue: [q("q1", "x", { skill: "../mal" })] })!.rows[0]!.skill, undefined);
});

test("takeBack devuelve el texto y la skill para reescribir", () => {
  assert.deepEqual(takeBack(q("q1", "hola", { skill: "copy" })), { text: "hola", skill: "copy" });
  assert.deepEqual(takeBack(q("q1", "hola")), { text: "hola", skill: null });
});

const base: SendInput = { connected: true, available: true, uploading: false, capturing: false, running: false, text: "hola", images: 0, queued: 0 };

test("sendState: motivos de Enviar deshabilitado y modo cola", () => {
  assert.deepEqual(sendState(base), { enabled: true, mode: "send", tip: "Enviar", key: "↵", busy: false });
  assert.deepEqual(sendState({ ...base, running: true }), { enabled: true, mode: "queue", tip: "Poner en cola", key: "↵", busy: false });
  assert.equal(sendState({ ...base, running: true, queued: MAX_QUEUE }).tip, "Ya hay 5 mensajes en cola; espera o quita alguno");
  assert.equal(sendState({ ...base, running: true, queued: MAX_QUEUE }).enabled, false);
  assert.equal(sendState({ ...base, connected: false }).tip, "Sin conexión con Jav");
  assert.equal(sendState({ ...base, uploading: true }).tip, "Esperando a que suban las imágenes");
  assert.equal(sendState({ ...base, available: false }).tip, "No disponible");
  const capturing = sendState({ ...base, capturing: true });
  assert.equal(capturing.tip, "Capturando la selección…");
  assert.equal(capturing.busy, true);
  assert.equal(sendState({ ...base, text: " " }).tip, "Escribe un mensaje");
  assert.equal(sendState({ ...base, text: "", images: 2 }).tip, "Escribe un mensaje para enviar las imágenes");
  assert.equal(sendState({ ...base, text: "", skill: "estados" }).enabled, true, "con chip se envía sin texto");
  assert.equal(sendState({ ...base, running: true, stopping: true }).enabled, false);
});

test("composerKeyAction: Enter envía o encola, ⌘↵ interrumpe solo trabajando", () => {
  assert.equal(composerKeyAction({ key: "Enter" }, false, true), "send");
  assert.equal(composerKeyAction({ key: "Enter" }, true, true), "queue");
  assert.equal(composerKeyAction({ key: "Enter", metaKey: true }, true, true), "interrupt");
  assert.equal(composerKeyAction({ key: "Enter", metaKey: true }, false, true), "send");
  assert.equal(composerKeyAction({ key: "Enter", ctrlKey: true }, true, false), "interrupt");
  assert.equal(composerKeyAction({ key: "Enter", ctrlKey: true }, true, true), null, "Ctrl en Mac no");
  assert.equal(composerKeyAction({ key: "Enter", shiftKey: true }, true, true), null);
  assert.equal(composerKeyAction({ key: "Enter", isComposing: true }, false, true), null);
  assert.equal(composerKeyAction({ key: "a" }, false, true), null);
});
