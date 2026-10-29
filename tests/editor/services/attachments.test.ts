import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatAttachment } from "../../../src/core/agents/chat.ts";
import { focusAfterClose, galleryMove, trayItemInfo, trayThumbSrc } from "../../../src/editor/services/attachments.ts";

const attachment: ChatAttachment = { id: "0123456789abcdef0123456789abcdef", name: "captura.png", type: "png", width: 1280, height: 720, bytes: 112 * 1024, source: "upload" };

test("trayThumbSrc: usa la URL del servidor en cuanto hay adjunto, aunque el blob: siga ahí", () => {
  assert.equal(trayThumbSrc({ preview: "blob:x", attachment }), `/api/attachments/${attachment.id}.png`);
  assert.equal(trayThumbSrc({ preview: "blob:x" }), "blob:x");
  assert.equal(trayThumbSrc({}), undefined);
});

test("trayItemInfo: ficha del adjunto o medidas locales con «Subiendo…»", () => {
  assert.equal(trayItemInfo({ key: "t1", name: "captura.png", attachment }), "captura.png · 1280 × 720 · PNG · 112 KB");
  assert.equal(trayItemInfo({ key: "t1", name: "foto.jpg", width: 440, height: 268 }), "foto.jpg · 440 × 268 · Subiendo…");
  assert.equal(trayItemInfo({ key: "t1", name: "captura.png" }), "captura.png · Subiendo…");
});

test("galleryMove: flechas sin dar la vuelta, Inicio/Fin, nada con una sola imagen", () => {
  assert.equal(galleryMove(1, 3, "ArrowRight"), 2);
  assert.equal(galleryMove(2, 3, "ArrowRight"), 2);
  assert.equal(galleryMove(0, 3, "ArrowLeft"), 0);
  assert.equal(galleryMove(2, 3, "Home"), 0);
  assert.equal(galleryMove(0, 3, "End"), 2);
  assert.equal(galleryMove(0, 1, "ArrowRight"), null);
  assert.equal(galleryMove(0, 3, "Enter"), null);
});

test("focusAfterClose: la que abrió, si no la siguiente, si no la última; null sin miniaturas", () => {
  assert.equal(focusAfterClose(["a", "b", "c"], "b", 1), "b");
  assert.equal(focusAfterClose(["a", "c"], "b", 1), "c");
  assert.equal(focusAfterClose(["a"], "c", 2), "a");
  assert.equal(focusAfterClose([], "a", 0), null);
});
