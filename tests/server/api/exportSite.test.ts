import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createWebCommit } from "../../../src/server/api/webCommit.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { writeSite } from "../../../src/server/storage/siteExport.ts";
import { seededFontCache, PNG, WOFF2_LATIN } from "../../helpers/shareFixtures.ts";
import { materializeSite } from "../../../src/server/export/site.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { SITE_MAX_BYTES } from "../../../src/core/export/site.ts";
import { type CdpParams, createRawCdp } from "../../../src/server/web/cdp.ts";
import { findChrome, launchChrome } from "../../../src/server/web/chrome.ts";

test("sitio: exporta un frame responsive autocontenido sin filtrar otras páginas ni notas", async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-site-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Sitio", "blank"));
    const rpc = createRpc(store, { connected: () => false, async request() { return {}; } }, new AttachmentStore(dir), { siteFonts: seededFontCache(join(dir, "fonts")).cache });
    await rpc.batch({ ops: [
      { op: "insert", node: { id: "web", type: "frame", name: "Inicio", width: 1440, height: 600, responsive: { enabled: true }, layout: "vertical", speakerNotes: "NOTA PRIVADA", children: [
        { id: "title", type: "text", text: "Hola sitio", fontSize: 40, breakpoints: { mobile: { fontSize: 20 } } },
        { id: "photo", type: "image", src: PNG, width: 10, height: 10 },
        { id: "icon", type: "icon", icon: "home" },
        { id: "note", type: "frame", note: true, children: [{ id: "note-text", type: "text", text: "NOTA PEGADA PRIVADA" }] },
      ] } },
      { op: "insert", node: { id: "private", type: "text", text: "OTRO CONTENIDO PRIVADO" } },
    ] });
    const before = JSON.stringify(await store.get());
    const out = await rpc.exportSite({ id: "web" }) as { html: string; revision: string };
    assert.match(out.html, /Hola sitio/);
    assert.match(out.html, /width < 768px/);
    assert.match(out.html, /data:font\/woff2;base64,/);
    assert.match(out.html, /data:image\/png;base64,/);
    assert.match(out.html, /<svg/);
    assert.doesNotMatch(out.html, /<script|<link|NOTA PRIVADA|NOTA PEGADA PRIVADA|OTRO CONTENIDO PRIVADO|data-lucide|attachment:/);
    assert.ok(out.revision);
    assert.equal(JSON.stringify(await store.get()), before);
    const target = join(dir, "published");
    await writeSite(target, out.html);
    assert.equal(await readFile(join(target, "index.html"), "utf8"), out.html);
    await assert.rejects(writeSite(target, "replacement"), /existe/);
    assert.equal(await readFile(join(target, "index.html"), "utf8"), out.html);
    await assert.rejects(rpc.exportSite({ id: "title" }), /frame raíz/);
    await rpc.batch({ ops: [{ op: "update", id: "photo", props: { src: "https://example.com/photo.png" } }] });
    await assert.rejects(rpc.exportSite({ id: "web" }), /imágenes externas/);
    const ro = createRpc(store, { connected: () => false, async request() { return {}; } }, new AttachmentStore(dir), { readOnlyOf: () => true });
    await assert.rejects(ro.exportSite({ agent: "Crítico" }), /solo puede mirar/);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});

test("sitio: no escribe a través de enlaces ni reemplaza carpetas ajenas", async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-site-path-"));
  try {
    await mkdir(join(dir, "real"));
    await symlink(join(dir, "real"), join(dir, "link"));
    await assert.rejects(writeSite(join(dir, "link", "site"), "html"), /enlaces/);
    await assert.rejects(writeSite(join(dir, "real"), "html"), /existe/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("sitio: congela documento y revisión antes de cargar fuentes; un grupo no puede publicar", async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-site-revision-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Revisión", "blank"));
    const cache = seededFontCache(join(dir, "fonts")).cache;
    let started!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const bridge = { connected: () => false, async request() { return {}; } };
    const attachments = new AttachmentStore(dir);
    const rpc = createRpc(store, bridge, attachments, { siteFonts: {
      async css(slug, preview) { started(); await wait; return cache.css(slug, preview); },
      file: id => cache.file(id),
    } });
    await rpc.batch({ ops: [{ op: "insert", node: { id: "web", type: "frame", children: [{ id: "title", type: "text", text: "VERSION ANTERIOR" }] } }] });
    const revision = (await store.getVersioned(store.active)).revision;
    const pending = rpc.exportSite({ docId: store.active, id: "web" });
    const strict = rpc.exportSite({ docId: store.active, id: "web", expectedRevision: revision });
    await entered;
    await rpc.batch({ ops: [{ op: "update", id: "title", props: { text: "VERSION NUEVA" } }] });
    resume();
    await assert.rejects(strict, /Cambió la revisión/);
    const out = await pending as { html: string; revision: string };
    assert.match(out.html, /VERSION ANTERIOR/);
    assert.doesNotMatch(out.html, /VERSION NUEVA/);
    assert.equal(out.revision, revision);
    const group = createRpc(store, bridge, attachments, { groupDocOf: () => store.active });
    await assert.rejects(group.exportSite({ docId: store.active, id: "web", agent: "Grupo" }), /grupo/);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});

test("sitio: las fuentes no pueden superar el límite de 16 MiB, incluso al codificarse en base64", async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-site-limit-"));
  try {
    const doc = blankDocument("Límite");
    doc.pages[0]!.children = [{ id: "web", type: "frame", children: [{ id: "text", type: "text", text: "Hola" }] }];
    const cache = seededFontCache(dir).cache;
    for (const bytes of [SITE_MAX_BYTES + 1, Math.ceil(SITE_MAX_BYTES * 0.8)]) {
      await assert.rejects(materializeSite(doc, "web", { css: (slug, preview) => cache.css(slug, preview), file: async () => Buffer.alloc(bytes) }), /sitio supera 16 MiB/);
    }
    await assert.rejects(materializeSite(doc, "web", {
      css: (slug, preview) => cache.css(slug, preview),
      file: async () => Buffer.from("wOF2"),
    }), /No se pudo incrustar la fuente «Inter»/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const record = (value: unknown): CdpParams => value && typeof value === "object" ? value as CdpParams : {};
const chromePath = findChrome(process.env, process.platform);

test("sitio: un index.html de cada alcance conserva las ediciones, fuentes, imágenes y vectores sin HTTP", { skip: !chromePath, timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-site-import-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    await store.activate(await store.create("Sitio", "blank"));
    const attachments = new AttachmentStore(dir);
    const rpc = createRpc(store, { connected: () => false, async request() { return {}; } }, attachments);
    const commit = createWebCommit({ batch: (p) => rpc.batch(p), attachments });
    for (const element of [true, false]) {
      const font = { families: ["Fuente Local"], size: 18, weight: 700, color: "#102030", align: "left", lineHeight: 24, letterSpacing: 0 };
      const label = element ? "Elemento editado" : "Página editada";
      const bounds = { x: 0, y: 0, w: 410, h: 180 };
      const tree = parseWebTree({
        v: 2, viewport: { w: 410, h: 180 }, page: { w: 410, h: 180, measuredH: 180, bg: "#ffffff" },
        root: { k: "box", tag: element ? "article" : "body", box: bounds, style: { bg: "#ffffff" }, children: [
          { k: "text", tag: "h2", box: { x: 20, y: 20, w: 270, h: 24 }, text: "Título anterior", font },
          { k: "image", tag: "img", box: { x: 20, y: 65, w: 20, h: 25 }, style: {}, fit: "contain", image: 0 },
          { k: "image", tag: "img", box: { x: 55, y: 65, w: 30, h: 25 }, style: {}, fit: "contain", image: 1 },
          { k: "svg", box: { x: 100, y: 65, w: 20, h: 20 }, svg: 0 },
        ] },
        images: ["https://fixture.test/photo.png?sig=secreto-local", "https://fixture.test/missing.png?sig=secreto-local"],
        svgs: ['<svg viewBox="0 0 10 10"><path d="M1 1H9V9Z" fill="#117733" stroke="#009900" stroke-width="1"/></svg>'],
      });
      const image = Buffer.from(PNG.split(",")[1]!, "base64");
      const captured = await commit({
        tree, images: new Map([[0, { bytes: image, contentType: "image/png" }]]),
        fonts: [{ family: "Fuente Local", weight: 700, style: "normal", bytes: WOFF2_LATIN }],
        name: label, label: "Capturar web", placement: { parentId: null, docId: store.active },
        element, fullPage: !element, agent: "Tú", embedFonts: true, origin: "fixture.test", blocked: 0, device: "desktop",
      }, { assertCurrent() {} });
      assert.match(captured.warnings.join(" "), /imagen no se pudo cargar/);
      const root = locate(await store.get(), captured.id)!.node;
      let title = "";
      let missing: { width?: unknown; height?: unknown } | undefined;
      walk([root], (n) => {
        if (n.type === "text") title = n.id;
        if (n.name === "Imagen no disponible") missing = n;
      });
      assert.ok(title);
      assert.deepEqual([missing?.width, missing?.height], [30, 25]);
      await rpc.batch({ ops: [{ op: "update", id: title, props: { text: label } }, { op: "update", id: root.id, props: { width: 333 } }] });
      const revision = store.headRevision(store.active);
      const out = await rpc.exportSite({ docId: store.active, id: root.id, expectedRevision: revision }) as { html: string; revision: string };
      assert.equal(out.revision, revision);
      assert.doesNotMatch(out.html, /secreto-local|fixture\.test|attachment:|Título anterior/);
      const target = join(dir, element ? "elemento" : "pagina");
      await writeSite(target, out.html);
      const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 800, height: 600 } });
      const cdp = createRawCdp(chrome.input, chrome.output);
      try {
        const list = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
        const targetId = record(list.find((entry) => record(entry).type === "page")).targetId;
        const session = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
        const send = (method: string, params = {}) => cdp.send(method, params, session);
        await send("Page.enable");
        await send("Network.enable");
        await send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
        let outgoing = 0;
        cdp.on("Network.requestWillBeSent", (p, sid) => {
          if (sid === session && /^https?:/i.test(String(record(p.request).url))) outgoing++;
        });
        const loaded = new Promise<void>((resolve) => {
          const dispose = cdp.on("Page.loadEventFired", (_p, sid) => { if (sid === session) { dispose(); resolve(); } });
        });
        await send("Page.navigate", { url: pathToFileURL(join(target, "index.html")).href });
        await loaded;
        const result = await send("Runtime.evaluate", {
          expression: String.raw`(async () => {
            const faces = await document.fonts.load('700 18px "Fuente Local"', 'Título');
            const sources = [...document.querySelectorAll('[style]')].map((e) => e.style.backgroundImage)
              .map((style) => /^url\("?(data:image\/png;base64,[^")]+)"?\)$/.exec(style)?.[1]).filter(Boolean);
            const images = await Promise.all(sources.map(async (src) => {
              const image = new Image(); image.src = src; await image.decode(); return image.naturalWidth;
            }));
            return { text: document.body.innerText.trim(), width: [...document.querySelectorAll('[style]')].some((e) => e.style.width === '333px'),
              faces: faces.map((face) => [face.family.replaceAll('"', ''), face.weight, face.status]), images,
              paths: document.querySelectorAll('svg path').length };
          })()`,
          awaitPromise: true, returnByValue: true,
        });
        assert.deepEqual(record(result.result).value, { text: label, width: true, faces: [["Fuente Local", "700", "loaded"]], images: [1], paths: 1 });
        assert.equal(outgoing, 0);
      } finally {
        cdp.close();
        await chrome.kill();
      }
    }
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
