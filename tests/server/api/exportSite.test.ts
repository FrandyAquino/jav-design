import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { writeSite } from "../../../src/server/storage/siteExport.ts";
import { seededFontCache, PNG } from "../../helpers/shareFixtures.ts";
import { materializeSite } from "../../../src/server/export/site.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { SITE_MAX_BYTES } from "../../../src/core/export/site.ts";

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
  } finally { await rm(dir, { recursive: true, force: true }); }
});
