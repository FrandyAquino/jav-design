// Sprint 7 · snapshots compartidos de punta a punta por HTTP real: DocStore real en una carpeta temporal, candado
// real, caché de Google Fonts real (sembrada y sin red), ShareStore en disco y la ruta `/s/…` montada como en el
// router. Crear → editar el original → ver/descargar igual → revocar → 404 también tras reiniciar.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SHARE_ACTIONS_MARK, SHARE_META_CSP, validateShareHtml } from "../../../src/core/export/shareHtml.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createShareRpc, handleShareRequest, type ShareRpc } from "../../../src/server/api/shareRpc.ts";
import { SHARE_RESPONSE_CSP } from "../../../src/server/http/share.ts";
import { ShareStore, shareIdOf } from "../../../src/server/share/store.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { httpRaw, richDocument, seededFontCache, startShareServer, WOFF2_GREEK, WOFF2_LATIN } from "../../helpers/shareFixtures.ts";

const root = mkdtempSync(join(tmpdir(), "jav-share-http-"));
const docsDir = join(root, "docs");
const sharesDir = join(root, "shares");
let store: DocStore;
let shares: ShareStore;
let rpc: ShareRpc;
let srv: Awaited<ReturnType<typeof startShareServer>>;
let docId = "";
const { cache: fonts, fetches } = seededFontCache(join(root, "fonts"));

function makeRpc() {
  return createShareRpc({ store, exclusive: createDocLocks(), shares, fonts, origin: `http://127.0.0.1:${srv.port}` });
}

before(async () => {
  store = new DocStore(docsDir);
  await store.init();
  docId = await store.create("Original");
  const rich = richDocument();
  await store.commit(docId, rich, { agent: "Tú", summary: "fixture", nodeIds: [] });
  shares = new ShareStore({ dir: sharesDir });
  await shares.init();
  srv = await startShareServer(() => shares);
  rpc = makeRpc();
});
after(async () => {
  await srv.close();
  await store.flush();
  rmSync(root, { recursive: true, force: true });
});

const pathOf = (url: string) => new URL(url).pathname;

test("crear → editar el original → ver y descargar siguen iguales; revocar → 404 incluso tras reiniciar", async () => {
  const created = await handleShareRequest(rpc, { action: "create", id: docId });
  assert.equal(created.ok, true, String(created.error));
  const info = created.info as { id: string; url: string; downloadUrl: string; fileName: string; pages: number; revision: string };
  assert.match(info.url, new RegExp(`^http://127\\.0\\.0\\.1:${srv.port}/s/[A-Za-z0-9_-]{43}$`));
  assert.equal(info.downloadUrl, `${info.url}/download`);
  assert.equal(info.pages, 2, "dos páginas visibles (la de librería no cuenta)");
  // La vista pública nunca lleva el id interno del documento.
  assert.doesNotMatch(JSON.stringify(created), new RegExp(`"docId"|"${docId}"`));
  assert.doesNotMatch(JSON.stringify(created), /"token"/);

  const view1 = await httpRaw(srv.port, "GET", pathOf(info.url));
  const dl1 = await httpRaw(srv.port, "GET", pathOf(info.downloadUrl));
  assert.equal(view1.status, 200);
  assert.equal(dl1.status, 200);
  const html1 = dl1.body.toString("utf8");
  assert.match(html1, /Hola &lt;\/div&gt;&lt;script&gt;/);

  // Cambia el original: texto, nombre y una página nueva. El snapshot no se entera.
  const edited = cloneDocumentData(await store.get(docId));
  edited.name = "Editado después";
  (edited.pages[0]!.children[0]!.children![0] as { text?: string }).text = "TEXTO NUEVO";
  edited.pages.push({ id: "p-new", name: "Nueva", children: [] });
  await store.commit(docId, edited, { agent: "Tú", summary: "editar", nodeIds: [] });

  const view2 = await httpRaw(srv.port, "GET", pathOf(info.url));
  const dl2 = await httpRaw(srv.port, "GET", pathOf(info.downloadUrl));
  assert.deepEqual(dl2.body, dl1.body, "la descarga es byte a byte la misma");
  assert.deepEqual(view2.body, view1.body);
  assert.doesNotMatch(dl2.body.toString(), /TEXTO NUEVO|Editado después|Nueva/);

  // Revocar: el enlace muere al instante (ver y descargar), con el 404 uniforme.
  const revoked = await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
  assert.equal(revoked.ok, true, String(revoked.error));
  const unknown = await httpRaw(srv.port, "GET", `/s/${"A".repeat(43)}`);
  for (const p of [pathOf(info.url), pathOf(info.downloadUrl)]) {
    const r = await httpRaw(srv.port, "GET", p);
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, unknown.body);
    assert.equal(r.headers["content-type"], unknown.headers["content-type"]);
  }
  // Reiniciar (ShareStore nuevo sobre la misma carpeta): sigue revocado.
  shares = new ShareStore({ dir: sharesDir });
  await shares.init();
  rpc = makeRpc();
  assert.equal((await httpRaw(srv.port, "GET", pathOf(info.url))).status, 404);
  assert.equal(readdirSync(sharesDir).filter((n) => n.startsWith(info.id)).length, 0, "registro y HTML borrados del disco");
  // Revocar otra vez: «ya no existe».
  const again = await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
  assert.equal(again.ok, false);
  assert.deepEqual(fetches, [], "ninguna petición de red");
});

test("un snapshot activo sobrevive a reiniciar y sigue sirviendo exactamente lo mismo", async () => {
  const created = await handleShareRequest(rpc, { action: "create", id: docId });
  assert.equal(created.ok, true, String(created.error));
  const info = created.info as { url: string; id: string };
  const before = await httpRaw(srv.port, "GET", `${pathOf(info.url)}/download`);
  shares = new ShareStore({ dir: sharesDir });
  await shares.init();
  rpc = makeRpc();
  const after = await httpRaw(srv.port, "GET", `${pathOf(info.url)}/download`);
  assert.equal(after.status, 200);
  assert.deepEqual(after.body, before.body);
  const list = await handleShareRequest(rpc, { action: "list", id: docId });
  assert.equal(list.ok, true);
  assert.ok((list.view as { items: { id: string }[] }).items.some((i) => i.id === info.id));
  await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
});

test("cabeceras: sandbox sin scripts ni mismo origen (con descargas), CSP estricto, sin caché ni referrer; descarga como adjunto", async () => {
  const { info } = (await handleShareRequest(rpc, { action: "create", id: docId })) as { info: { url: string; id: string; fileName: string } };
  const view = await httpRaw(srv.port, "GET", pathOf(info.url));
  const csp = String(view.headers["content-security-policy"]);
  assert.equal(csp, SHARE_RESPONSE_CSP);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /sandbox allow-downloads$/);
  assert.doesNotMatch(csp, /allow-scripts|allow-same-origin|script-src|connect-src|http:|https:/);
  assert.equal(view.headers["cache-control"], "no-store, max-age=0");
  assert.equal(view.headers["referrer-policy"], "no-referrer");
  assert.equal(view.headers["x-content-type-options"], "nosniff");
  assert.equal(view.headers["x-frame-options"], "DENY");
  assert.equal(view.headers["content-type"], "text/html; charset=utf-8");
  // La vista lleva el botón de descarga; el archivo descargado no (ni el token).
  const token = pathOf(info.url).slice(3);
  assert.match(view.body.toString(), new RegExp(`<a class="jav-dl" href="/s/${token}/download" download>Descargar HTML</a>`));
  const dl = await httpRaw(srv.port, "GET", `${pathOf(info.url)}/download`);
  assert.match(String(dl.headers["content-disposition"]), /^attachment; filename="[^"/\\]+\.html"; filename\*=UTF-8''/);
  assert.equal(dl.headers["content-security-policy"], SHARE_RESPONSE_CSP);
  const file = dl.body.toString("utf8");
  assert.ok(!file.includes(token), "el archivo descargado no contiene el token");
  assert.ok(file.includes(SHARE_ACTIONS_MARK));
  assert.ok(file.includes(`<meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}">`));
  // HEAD: mismas cabeceras, sin cuerpo.
  const head = await httpRaw(srv.port, "HEAD", pathOf(info.url));
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
});

test("el archivo es autocontenido: fuentes (Google y propias), imágenes, iconos de las tres familias, sin red ni API", async () => {
  const { info } = (await handleShareRequest(rpc, { action: "create", id: docId })) as { info: { url: string; id: string } };
  const html = (await httpRaw(srv.port, "GET", `${pathOf(info.url)}/download`)).body.toString("utf8");
  const latin = WOFF2_LATIN.toString("base64");
  // Inter y Lobster de la caché (latin: los textos son latinos; el subconjunto griego no entra) y la fuente propia.
  assert.ok(html.includes(`font-family: "Inter"; font-style: normal; font-weight: 100 900;`));
  assert.ok(html.includes(`font-family: "Inter"; font-style: italic;`), "cursiva usada → cara cursiva");
  assert.ok(html.includes(`font-family: "Lobster"`));
  assert.ok(html.includes(`font-family: "Mi Fuente"`));
  assert.ok(html.includes(latin));
  assert.ok(!html.includes(WOFF2_GREEK.toString("base64")), "subconjunto sin caracteres usados: fuera");
  // Imágenes en data:, SVG subido solo como imagen (url() en CSS), nunca como marcado.
  assert.match(html, /background-image:url\(&quot;data:image\/png;base64,/);
  assert.match(html, /url\(&quot;data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(html, /<script|<img|<iframe|<object|<embed|<link|<i |data-lucide|@import/i);
  // Iconos: Lucide en trazo, Material y Phosphor en relleno, todos en línea.
  assert.match(html, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"[^>]*stroke="currentColor" stroke-width="2"/);
  assert.match(html, /<svg viewBox="0 -960 960 960" fill="currentColor"/);
  assert.match(html, /<svg viewBox="0 0 256 256" fill="currentColor"/);
  // Ninguna referencia de red ni de vuelta al servidor: solo xmlns y el enlace externo permitido.
  // (En atributos que cargan o enlazan y en CSS; el texto y las etiquetas (`data-name`) del documento puede decir «http://…» y es solo texto escapado.)
  const attrs = [...html.matchAll(/\s(?:href|style|xmlns|src|content)="([^"]*)"/g)].map((m) => m[1]).join("\n") + [...html.matchAll(/<style>([^<]*)<\/style>/g)].map((m) => m[1]).join("\n");
  const urls = [...attrs.matchAll(/https?:\/\/[^\s"'<>)&]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(urls)].sort(), ["http://www.w3.org/2000/svg", "https://example.com/ok"]);
  assert.doesNotMatch(html, /\/api\/|attachment:|127\.0\.0\.1|localhost|fonts\.g(?:oogleapis|static)\.com|unpkg/);
  // La página de librería no sale; las dos visibles sí, con su navegación.
  assert.doesNotMatch(html, /OCULTA-LIB/);
  assert.match(html, /<\/div><nav class="jav-pages" aria-label="Páginas"><a href="#jav-p-1">/);
  assert.equal(validateShareHtml(html).problems.length, 0);
  await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
});

test("rutas: malformado, desconocido, traversal, mayúsculas, métodos y archivos ajenos dan el mismo 404", async () => {
  const { info } = (await handleShareRequest(rpc, { action: "create", id: docId })) as { info: { url: string; id: string } };
  const token = pathOf(info.url).slice(3);
  // Un archivo ajeno en la carpeta (con nombre de id válido) no se sirve: sin registro, no existe.
  const fakeId = shareIdOf("B".repeat(43));
  writeFileSync(join(sharesDir, `${fakeId}.html`), "<p>ajeno</p>");
  writeFileSync(join(sharesDir, "notas.txt"), "secreto");
  const baseline = await httpRaw(srv.port, "GET", `/s/${"A".repeat(43)}`);
  assert.equal(baseline.status, 404);
  const bad = [
    `/s/${"B".repeat(43)}`,
    `/s/${token}x`,
    `/s/${token.slice(1)}`,
    `/s/${token}/download/`,
    `/s/${token}/`,
    `/s/${token}/../../api/rpc`,
    `/s/%2e%2e/notas.txt`,
    `/s/..%2fnotas.txt`,
    `/s/${fakeId}`,
    `/s/${fakeId}.html`,
    `/s/notas.txt`,
    `/s/${token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase()}`,
    `/s//${token}`,
    `/s/${token}%00`,
  ];
  for (const p of bad) {
    const r = await httpRaw(srv.port, "GET", p);
    assert.equal(r.status, 404, p);
    assert.deepEqual(r.body, baseline.body, p);
    assert.equal(r.headers["content-security-policy"], SHARE_RESPONSE_CSP, p);
  }
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) assert.equal((await httpRaw(srv.port, method, `/s/${token}`)).status, 404, method);
  // Host ajeno (túnel, LAN, rebinding): rechazado antes de llegar a la ruta.
  assert.equal((await httpRaw(srv.port, "GET", `/s/${token}`, { host: "evil.example" })).status, 421);
  assert.equal((await httpRaw(srv.port, "GET", `/s/${token}`, { host: `192.168.1.10:${srv.port}` })).status, 421);
  // La consulta no cambia nada.
  assert.equal((await httpRaw(srv.port, "GET", `/s/${token}?a=1`)).status, 200);
  rmSync(join(sharesDir, `${fakeId}.html`));
  rmSync(join(sharesDir, "notas.txt"));
  await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
});

test("HTML manipulado en disco o cambiado por un enlace simbólico: no se sirve", async () => {
  const { info } = (await handleShareRequest(rpc, { action: "create", id: docId })) as { info: { url: string; id: string } };
  const file = join(sharesDir, `${info.id}.html`);
  const size = statSync(file).size;
  writeFileSync(file, Buffer.alloc(size, 0x41));
  assert.equal((await httpRaw(srv.port, "GET", pathOf(info.url))).status, 404, "hash distinto");
  rmSync(file);
  const outside = join(root, "fuera.html");
  writeFileSync(outside, Buffer.alloc(size, 0x42));
  symlinkSync(outside, file);
  assert.equal((await httpRaw(srv.port, "GET", pathOf(info.url))).status, 404, "enlace simbólico");
  rmSync(file);
  await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: info.id });
});

test("WS: acción desconocida, documento inexistente o id hostil → error en español sin detalles internos", async () => {
  assert.deepEqual(await handleShareRequest(rpc, { action: "delete", id: docId }), { ok: false, error: "No se pudo leer la lista de snapshots." });
  const missing = await handleShareRequest(rpc, { action: "create", id: "no-existe" });
  assert.equal(missing.error, "Ese documento ya no existe.");
  const hostile = await handleShareRequest(rpc, { action: "list", id: "../../etc/passwd" });
  assert.equal(hostile.error, "Ese documento ya no existe.");
  const badShare = await handleShareRequest(rpc, { action: "revoke", id: docId, shareId: "../x" });
  assert.equal(badShare.error, "Ese snapshot ya no existe o se revocó.");
});
