import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { CodeResult } from "../../../src/core/export/code.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { MAX_EXPORT_IDS } from "../../../src/core/agents/toolLimits.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// RPC `exportCode` (spec 028 para agentes): los formatos y opciones del panel Código.

const bridge: EditorBridge = { connected: () => false, async request() { return { ok: true }; } };
const IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-export-code-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch({
    ops: [
      { op: "insert", node: { type: "frame", id: "hero", name: "Hero", width: 200, height: 100, children: [{ type: "image", id: "foto", src: IMG, width: 10, height: 10 }] } },
      { op: "insert", node: { type: "frame", id: "pie", name: "Pie", x: 400, width: 200, height: 60 } },
    ],
  });
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const code = async (p: Record<string, unknown>) => (await rpc.exportCode(p)) as CodeResult;

test("exportCode: los tres formatos", async () => {
  const react = await code({ id: "hero", format: "react-tailwind" });
  assert.equal(react.language, "tsx");
  assert.equal(react.filename, "Hero.tsx");
  assert.ok(react.css);
  const tw = await code({ id: "hero", format: "html-tailwind" });
  assert.equal(tw.language, "html");
  assert.match(tw.code, /class="/);
  assert.ok(tw.css, "fragmento de Tailwind: el tema va aparte");
  const css = await code({ id: "hero", format: "html-css" });
  assert.match(css.code, /style="/);
  assert.equal(css.css, undefined);
});

test("exportCode: formato ausente o desconocido se rechaza", async () => {
  for (const format of [undefined, "", "react", "html", 3]) {
    await assert.rejects(rpc.exportCode({ id: "hero", format }), /formato inválido; usa uno de: react-tailwind, html-tailwind, html-css/, String(format));
  }
});

test("exportCode: fullDocument da el mismo HTML que exportHtml; sin él, el fragmento", async () => {
  const doc = await store.get();
  const full = await code({ id: "hero", format: "html-css", fullDocument: true });
  assert.equal(full.code, exportHtml(doc, { id: "hero" }));
  const fragment = await code({ id: "hero", format: "html-css" });
  assert.doesNotMatch(fragment.code, /<!doctype html>/i);
  const page = await code({ format: "html-css", fullDocument: true });
  assert.equal(page.code, exportHtml(doc, { page: store.activePage() }));
});

test("exportCode: assets false saca las imágenes a ./assets con aviso; layerAttrs añade data-jav-id", async () => {
  const out = await code({ id: "hero", format: "html-css", assets: false, layerAttrs: "ids" });
  assert.doesNotMatch(out.code, /data:image\/png/);
  assert.match(out.code, /\.\/assets\//);
  assert.equal(out.warnings.length, 1);
  assert.match(out.code, /data-jav-id="hero"/);
});

test("exportCode: opciones con tipo incorrecto se rechazan", async () => {
  await assert.rejects(rpc.exportCode({ id: "hero", format: "html-css", fullDocument: "sí" }), /"fullDocument" debe ser true o false/);
  await assert.rejects(rpc.exportCode({ id: "hero", format: "html-css", assets: 1 }), /"assets" debe ser true o false/);
  await assert.rejects(rpc.exportCode({ id: "hero", format: "html-css", layerAttrs: "all" }), /"layerAttrs" inválido; usa uno de: none, names, ids/);
});

test("exportCode: ids (varios en un archivo), id o page; solo uno a la vez", async () => {
  const many = await code({ ids: ["hero", "pie"], format: "html-css" });
  assert.match(many.code, /Hero|hero/);
  assert.match(many.code, /flex-direction:column/);
  await assert.rejects(rpc.exportCode({ id: "hero", ids: ["pie"], format: "html-css" }), /usa solo uno de "id", "ids" o "page"/);
  await assert.rejects(rpc.exportCode({ id: "hero", page: "x", format: "html-css" }), /usa solo uno/);
  await assert.rejects(rpc.exportCode({ id: "nada", format: "html-css" }), /no existe/);
});

test(`exportCode: más de ${MAX_EXPORT_IDS} ids o lista vacía se rechaza`, async () => {
  const ids = Array.from({ length: MAX_EXPORT_IDS + 1 }, () => "hero");
  await assert.rejects(rpc.exportCode({ ids, format: "html-css" }), new RegExp(`como máximo ${MAX_EXPORT_IDS}`));
  await assert.rejects(rpc.exportCode({ ids: [], format: "html-css" }), /lista no vacía/);
  await assert.rejects(rpc.exportCode({ ids: ["hero", ""], format: "html-css" }), /ids no vacíos/);
});

test("exportCode: un agente de solo lectura no exporta", async () => {
  const ro = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  await assert.rejects(ro.exportCode({ id: "hero", format: "html-css", agent: "Iris · Crítico" }), /solo puede mirar/);
  // Antes que cualquier otra validación: ni el formato llega a mirarse.
  await assert.rejects(ro.exportCode({ agent: "Iris · Crítico" }), /solo puede mirar/);
});
