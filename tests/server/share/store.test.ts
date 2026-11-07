import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { SHARE_ERRORS, SHARE_TOKEN_RE } from "../../../src/core/export/share.ts";
import { defaultSharesDir, ShareStore, shareIdOf } from "../../../src/server/share/store.ts";

const root = mkdtempSync(join(tmpdir(), "jav-share-store-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `s${n++}`);
const META = { docId: "doc-a", title: "Doc", pages: 1, revision: "1-1", createdAt: "2026-11-06T10:00:00.000Z", fileName: "doc.html" };
const HTML = Buffer.from("<!doctype html>\n<p>hola</p>");

test("defaultSharesDir: JAV_SHARES_DIR o <documentos>/.jav-shares", () => {
  assert.equal(defaultSharesDir({ JAV_SHARES_DIR: " /tmp/x " }, "/docs"), "/tmp/x");
  assert.equal(defaultSharesDir({}, "/docs"), "/docs/.jav-shares");
});

test("crear: token de 43 base64url, id = sha256, carpeta 0700 y archivos 0600; tokens distintos", async () => {
  const dir = fresh();
  const s = new ShareStore({ dir });
  await s.init();
  const a = await s.create(META, HTML);
  const b = await s.create(META, HTML);
  assert.match(a.token, SHARE_TOKEN_RE);
  assert.notEqual(a.token, b.token);
  assert.equal(a.id, shareIdOf(a.token));
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const f of readdirSync(dir)) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  assert.deepEqual(readdirSync(dir).sort(), [`${a.id}.html`, `${a.id}.json`, `${b.id}.html`, `${b.id}.json`].sort());
  const got = await s.read(a.token);
  assert.deepEqual(got?.html, HTML);
  assert.equal(await s.read("x".repeat(43)), null);
  assert.equal(await s.read(a.id), null, "el id no sirve como token");
  assert.equal(await s.read(undefined), null);
});

test("cuotas: por documento, total, bytes por snapshot y bytes totales", async () => {
  const s = new ShareStore({ dir: fresh(), limits: { perDocument: 2, total: 3, bytes: 100, totalBytes: 150 } });
  await s.init();
  await s.create(META, Buffer.alloc(40));
  await s.create(META, Buffer.alloc(40));
  await assert.rejects(s.create(META, Buffer.alloc(10)), { message: SHARE_ERRORS.perDocument });
  await assert.rejects(s.create({ ...META, docId: "doc-b" }, Buffer.alloc(101)), { message: SHARE_ERRORS.tooBig });
  await assert.rejects(s.create({ ...META, docId: "doc-b" }, Buffer.alloc(80)), { message: SHARE_ERRORS.totalBytes });
  await s.create({ ...META, docId: "doc-b" }, Buffer.alloc(10));
  await assert.rejects(s.create({ ...META, docId: "doc-c" }, Buffer.alloc(1)), { message: SHARE_ERRORS.total });
});

test("arranque: limpia temporales, HTML sin registro y registros dañados; deja archivos ajenos; no sigue enlaces", async () => {
  const dir = fresh();
  const s = new ShareStore({ dir });
  await s.init();
  const ok = await s.create(META, HTML);
  const orphanHtml = shareIdOf("C".repeat(43));
  writeFileSync(join(dir, `${orphanHtml}.html`), "a medias");
  writeFileSync(join(dir, ".tmp-0123456789abcdef"), "x");
  writeFileSync(join(dir, "notas.txt"), "ajeno");
  // Registro que dice ser de otro token, y registro sin HTML.
  const badId = shareIdOf("D".repeat(43));
  writeFileSync(join(dir, `${badId}.json`), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, `${ok.id}.json`), "utf8")), id: badId }));
  writeFileSync(join(dir, `${badId}.html`), HTML);
  const noHtml = shareIdOf("E".repeat(43));
  writeFileSync(join(dir, `${noHtml}.json`), JSON.stringify({ v: 1, id: noHtml, token: "E".repeat(43), ...META, bytes: 1, sha256: "0".repeat(64) }));
  // Enlace simbólico con nombre de registro: no se sigue.
  const linkId = shareIdOf("F".repeat(43));
  const outside = join(root, "fuera.json");
  writeFileSync(outside, JSON.stringify({ v: 1, id: linkId, token: "F".repeat(43), ...META, bytes: HTML.length, sha256: "0".repeat(64) }));
  symlinkSync(outside, join(dir, `${linkId}.json`));

  const again = new ShareStore({ dir });
  await again.init();
  assert.deepEqual(again.list().map((r) => r.id), [ok.id]);
  const left = readdirSync(dir).sort();
  assert.deepEqual(left, [`${ok.id}.html`, `${ok.id}.json`, "notas.txt"].sort());
  assert.ok(existsSync(outside), "el destino del enlace no se toca");
});

test("la carpeta no puede ser un enlace simbólico", async () => {
  const real = fresh();
  mkdirSync(real, { mode: 0o700 });
  const link = fresh();
  symlinkSync(real, link);
  await assert.rejects(new ShareStore({ dir: link }).init(), /no es válida/);
  assert.ok(lstatSync(link).isSymbolicLink());
});

test("permisos de más en la carpeta se corrigen a 0700", async () => {
  const dir = fresh();
  mkdirSync(dir, { mode: 0o755 });
  chmodSync(dir, 0o755);
  await new ShareStore({ dir }).init();
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test("revocar es inmediato y duradero; carreras con leer y crear", async () => {
  const dir = fresh();
  const s = new ShareStore({ dir });
  await s.init();
  const a = await s.create(META, HTML);
  // Leer y revocar a la vez: la lectura puede empezar, pero nunca devuelve un snapshot revocado.
  const [read, revoked] = await Promise.all([s.read(a.token), s.revoke(a.id)]);
  assert.equal(revoked, true);
  assert.equal(read, null);
  assert.equal(await s.read(a.token), null);
  assert.equal(await s.revoke(a.id), false);
  assert.equal(await s.revoke("../../etc"), false);
  // Crear y revocar en paralelo van en cola: el nuevo existe y el revocado no vuelve.
  const b = await s.create(META, HTML);
  const [c] = await Promise.all([s.create(META, HTML), s.revoke(b.id)]);
  const restarted = new ShareStore({ dir });
  await restarted.init();
  assert.deepEqual(restarted.list().map((r) => r.id), [c.id]);
  assert.equal(await restarted.read(b.token), null);
});

test("un fallo al escribir no deja nada a medias", async () => {
  const dir = fresh();
  const s = new ShareStore({ dir, token: () => "bad token" });
  await s.init();
  await assert.rejects(s.create(META, HTML), /token inválido/);
  assert.deepEqual(readdirSync(dir), []);
});
