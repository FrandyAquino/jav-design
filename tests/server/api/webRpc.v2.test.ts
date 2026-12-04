import { type WebImportStep } from "../../../src/core/editorProtocol.ts";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { parseWebTree, WEB_SECRET_MASK } from "../../../src/core/web/webTree.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebRpc, IMPORT_WEB_LABEL, IMPORT_WEB_RESULT_KEYS } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import type { CapturedImage, WebCapture, WebCaptureRequest } from "../../../src/server/web/types.ts";

// Spec 066 · F1-T9 · C3: `webRpc` no cambia y recibe un `WebCapture` cuyo árbol es v2. Importador FALSO (sin Chrome
// ni red) y `createRpc` real. Canarios en todo lo que v2 añade: texto, `::before`, Shadow DOM, `value` escrito,
// contraseña, `alt`, nombre de fuente y ruta de una redirección. La respuesta conserva exactamente
// `IMPORT_WEB_RESULT_KEYS` y no contiene ninguno; la contraseña no llega ni al documento (C2).

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

const CANARY = {
  text: "CANARIO-066-TEXTO",
  before: "CANARIO-066-ANTES",
  shadow: "CANARIO-066-SOMBRA",
  value: "CANARIO-066-VALOR",
  password: "CANARIO-066-CLAVE",
  alt: "CANARIO-066-ALT",
  font: "CANARIO-066-FUENTE",
  redirect: "CANARIO-066-REDIRECCION",
} as const;
const ANY_CANARY = /CANARIO-066/;

const FONT = (families: string[] = ["Inter"]) => ({ families, size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" });
const box = (x: number, y: number, w = 200, h = 24) => ({ x, y, w, h });

/** WebTree v2 con todo lo que añade el extractor nuevo y un canario en cada sitio. */
const V2_TREE = JSON.stringify({
  v: 2,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 900, measuredH: 900, bg: "rgb(255, 255, 255)" },
  root: {
    k: "box",
    tag: "body",
    box: box(0, 0, 1440, 900),
    style: {},
    children: [
      { k: "text", tag: "p", box: box(10, 10), text: `Hola ${CANARY.text}`, font: FONT([CANARY.font, "Inter"]), mixed: false },
      // `::before` llega como nodo con tag "before".
      { k: "text", tag: "before", box: box(10, 40, 20, 20), text: `★ ${CANARY.before}`, font: FONT(), mixed: false },
      // Contenido de un Shadow DOM abierto (x-card) ya compuesto en el árbol.
      {
        k: "box",
        tag: "x-card",
        box: box(10, 70, 300, 60),
        style: { bg: "rgb(240, 240, 240)", radius: [8, 8, 8, 8] },
        children: [{ k: "text", tag: "h3", box: box(20, 80), text: CANARY.shadow, font: FONT(), mixed: false }],
      },
      // Valor escrito por la persona (inputValue).
      { k: "field", tag: "input", box: box(10, 140), style: {}, text: CANARY.value, font: FONT(), placeholder: false },
      // Contraseña con el valor sin enmascarar (forma hostil): `parseWebTree` la sustituye por la máscara.
      { k: "field", tag: "input", box: box(10, 170), style: {}, text: CANARY.password, font: FONT(), placeholder: false, secret: true },
      // Casilla marcada (solo v2).
      { k: "field", tag: "input", box: box(10, 200, 16, 16), style: {}, text: "", font: FONT(), placeholder: false, control: "checkbox", checked: true },
      // Imagen con `alt` (clave ajena al contrato: se descarta) y URL con canario.
      { k: "image", tag: "img", box: box(10, 230, 40, 40), style: {}, image: 0, fit: "cover", alt: CANARY.alt },
      // Elemento girado (rot, solo v2).
      { k: "box", tag: "div", box: box(400, 40, 120, 80), style: { bg: "rgb(255, 0, 0)" }, children: [], rot: 12 },
    ],
  },
  images: [`https://a.test/${CANARY.alt}.png`],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
});

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
function png(w: number, h: number): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0, ...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82]);
}

function fakeImporter(capture: Partial<WebCapture> = {}) {
  const calls: WebCaptureRequest[] = [];
  return {
    calls,
    busy: () => false,
    async capture(req: WebCaptureRequest, hooks: { onStep?: (s: WebImportStep) => void; signal?: AbortSignal }): Promise<WebCapture> {
      calls.push(req);
      for (const s of ["launch", "load", "settle", "extract", "images"] as const) hooks.onStep?.(s);
      return { tree: V2_TREE, images: new Map<number, CapturedImage>(), origin: "http://localhost:3000", blocked: 0, ...capture };
    },
  };
}

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-webrpc-v2-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Prueba", "blank");
  await store.activate(id);
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

function make(importer: ReturnType<typeof fakeImporter>) {
  return createWebRpc({
    importer,
    batch: (p) => rpc.batch!(p),
    findSpace: (p) => rpc.findSpace!(p),
    attachments,
    runner: { isChatAgent: () => false, readOnlyOf: () => false, groupDocOf: () => null },
    enabled: true,
  });
}

test("el árbol v2 de prueba es válido y lleva los canarios que se comprueban", () => {
  const tree = parseWebTree(V2_TREE);
  assert.equal(tree.v, 2);
  const json = JSON.stringify(tree);
  for (const c of [CANARY.text, CANARY.before, CANARY.shadow, CANARY.value, CANARY.font]) assert.match(json, new RegExp(c));
  assert.doesNotMatch(json, new RegExp(CANARY.password), "parseWebTree enmascara la contraseña");
  assert.match(json, new RegExp(WEB_SECRET_MASK));
});

test("v2 → un solo commit «Importar web», respuesta con las claves de siempre y sin canarios (C3)", async () => {
  const images = new Map<number, CapturedImage>([[0, { bytes: png(8, 8), contentType: "image/png" }]]);
  const origin = `http://localhost:3000/${CANARY.redirect}?q=${CANARY.text}#${CANARY.text}`;
  const web = make(fakeImporter({ images, origin, blocked: 2 }));
  const activity = store.activity.length;
  const roots = (await store.get()).pages[0]!.children.map((x) => x.id);
  const steps: WebImportStep[] = [];

  const res = await web.runWebImport({ url: `http://localhost:3000/${CANARY.redirect}`, agent: "Claude Code" }, { onStep: (s) => steps.push(s) });
  assert.deepEqual(steps, ["launch", "load", "settle", "extract", "images", "insert"], "mismos pasos que 025");
  assert.equal(store.activity.length, activity + 1, "un solo commit");
  assert.ok(store.activity.at(-1)!.summary.startsWith(`${IMPORT_WEB_LABEL} · `));

  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());
  const json = JSON.stringify(res);
  assert.doesNotMatch(json, ANY_CANARY, json);
  assert.equal(res.origin, "http://localhost:3000");
  assert.equal(res.images, 1);
  assert.ok(res.texts >= 3);

  // En el documento sí está el contenido (es dato), pero nunca la contraseña ni el `alt`, y ningún nombre de
  // capa lleva texto de la página.
  const root = locate(await store.get(), res.id)!.node;
  const all = JSON.stringify(root);
  for (const c of [CANARY.text, CANARY.before, CANARY.shadow, CANARY.value]) assert.match(all, new RegExp(c), c);
  assert.doesNotMatch(all, new RegExp(`${CANARY.password}|${CANARY.alt}|${CANARY.redirect}`));
  assert.match(all, new RegExp(WEB_SECRET_MASK));
  walk(root.children ?? [], (node) => {
    if (node.name) assert.doesNotMatch(node.name, ANY_CANARY, node.name);
  });

  // ⌘Z quita la importación entera.
  assert.equal(store.undo(store.active, "Tú"), true);
  assert.deepEqual((await store.get()).pages[0]!.children.map((x) => x.id), roots);
});

test("por MCP (importWeb) con árbol v2: mismas claves y sin canarios", async () => {
  const res = await make(fakeImporter()).http.importWeb({ url: "localhost:3000", agent: "Claude" });
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());
  assert.doesNotMatch(JSON.stringify(res), ANY_CANARY);
  for (const w of res.warnings) assert.doesNotMatch(w, ANY_CANARY);
});
