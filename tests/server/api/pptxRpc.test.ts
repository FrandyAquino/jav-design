import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import JSZip from "jszip";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { PPTX_ABORT } from "../../../src/server/api/pptxRpc.ts";
import type { PptxScene } from "../../../src/core/export/pptxScene.ts";
import { toolsFor } from "../../../src/core/agents/settings.ts";

let dir: string, store: DocStore;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "jav-pptx-rpc-")); store = new DocStore(dir); await store.init(); await store.activate(await store.create("PPTX", "blank")); });
afterEach(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
async function setup(change?: (scene: PptxScene) => Promise<void> | void) {
  const attachments = new AttachmentStore(dir);
  let requests = 0;
  const bridge: EditorBridge = { connected: () => true, request: async (type, p) => {
    requests++; assert.equal(type, "pptx:scene");
    const doc = await store.get();
    const scene: PptxScene = { docId: p.docId as string, pageId: p.pageId as string, revision: p.revision as string, documentHash: p.documentHash as string, warnings: [], slides: doc.pages[0]!.children.filter((n) => n.type === "frame" && n.visible !== false && !n.note).map((n) => ({ id: n.id, name: n.name ?? n.id, width: 1280, height: 720, objects: [{ kind: "text", name: "Título", x: 64, y: 64, width: 1100, height: 80, rotation: 0, opacity: 1, text: "Editable", fontFace: "Arial", fontSize: 44, color: "123456", bold: true, italic: false, align: "left" }] })) };
    await change?.(scene); return scene;
  } };
  const rpc = createRpc(store, bridge, attachments, { readOnlyOf: (a) => a === "Crítico" });
  const page = (await store.get()).pages[0]!.id;
  await rpc.batch!({ ops: [
    { op: "insert", parent: null, page, node: { type: "frame", name: "Primera", width: 1280, height: 720, speakerNotes: "NOTA_PRIVADA" } },
    { op: "insert", parent: null, page, node: { type: "frame", name: "Oculta", visible: false } },
    { op: "insert", parent: null, page, node: { type: "frame", name: "Nota", note: true } },
    { op: "insert", parent: null, page, node: { type: "rect", name: "No slide" } },
    { op: "insert", parent: null, page, node: { type: "frame", name: "Última", width: 1280, height: 720 } },
  ] });
  return { rpc, page, requests: () => requests };
}
test("PPTX conserva slidesOf y notas opt-in sin texto visible; guardas y formato PDF por defecto", async () => {
  const { rpc, page, requests } = await setup();
  const out = await rpc.exportPresentation!({ page, format: "pptx" }) as { pptx: string; pages: number };
  assert.equal(out.pages, 2);
  const zip = await JSZip.loadAsync(Buffer.from(out.pptx, "base64"));
  assert.doesNotMatch(await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string"), /NOTA_PRIVADA/);
  const noted = await rpc.exportPresentation!({ page, format: "pptx", includeNotes: true }) as typeof out;
  const notesZip = await JSZip.loadAsync(Buffer.from(noted.pptx, "base64"));
  assert.match(await notesZip.file("ppt/notesSlides/notesSlide1.xml")!.async("string"), /NOTA_PRIVADA/);
  assert.doesNotMatch(await notesZip.file("ppt/slides/slide1.xml")!.async("string"), /NOTA_PRIVADA/);
  assert.equal(requests(), 2);
  await assert.rejects(rpc.exportPresentation!({ page, format: "pptx", agent: "Crítico" }), /solo puede mirar/);
  await assert.rejects(rpc.exportPresentation!({ page, format: "bad" }), /Formato/);
  await assert.rejects(rpc.exportPresentation!({ page, format: "pptx", docId: "otro" }), /activo/);
  assert.ok(!toolsFor({ level: "design", export: false, remoteImages: false }, "designer", false).includes("jav_export_presentation"));
  assert.ok(toolsFor({ level: "design", export: true, remoteImages: false }, "designer", false).includes("jav_export_presentation"));
});
test("PPTX rechaza identidad, orden, página o revisión de escena falsificados", async () => {
  for (const mutate of [(s: PptxScene) => { s.documentHash = "b".repeat(64); }, (s: PptxScene) => { s.slides.reverse(); }, (s: PptxScene) => { s.pageId = "otra"; }, (s: PptxScene) => { s.revision = "otra"; }]) {
    const { rpc, page } = await setup(mutate);
    await assert.rejects(rpc.exportPresentation!({ page, format: "pptx" }), /escena PPTX/);
  }
});
test("PPTX aborta si cambia documento o revisión durante la captura", async () => {
  const changed = await setup(async () => { store.undo(store.active, "Tú"); });
  await assert.rejects(changed.rpc.exportPresentation!({ page: changed.page, format: "pptx" }), /revisión cambió/);
  const switched = await setup(async () => { await store.activate(await store.create("Otro", "blank")); });
  await assert.rejects(switched.rpc.exportPresentation!({ page: switched.page, format: "pptx" }), /documento o su revisión/);
});
test("PPTX cancelado no pide captura ni produce bytes", async () => {
  const { rpc, page, requests } = await setup(); const controller = new AbortController(); controller.abort();
  await assert.rejects(rpc.exportPresentation!({ page, format: "pptx", [PPTX_ABORT]: controller.signal })); assert.equal(requests(), 0);
});
test("PPTX rechaza cambiar de documento y volver; libera observadores tras terminar", async () => {
  const { rpc, page } = await setup(async () => {
    const original = store.active;
    await store.activate(await store.create("Temporal", "blank"));
    await store.activate(original);
  });
  const active = store.listenerCount("active"), changed = store.listenerCount("change");
  await assert.rejects(rpc.exportPresentation!({ page, format: "pptx" }), /documento o su revisión/);
  assert.equal(store.listenerCount("active"), active); assert.equal(store.listenerCount("change"), changed);
});
