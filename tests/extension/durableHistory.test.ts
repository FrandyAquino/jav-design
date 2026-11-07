import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { claimHistory, documentIdentity, historyKey, historyRoot } from "../../extension/src/durableHistory.ts";

let tmp = "";
before(async () => {
  tmp = await mkdtemp(join(tmpdir(), "jav-durable-history-"));
});
after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const storage = async () => mkdtemp(join(tmp, "global-"));
const owners = (storageDir: string, key: string) => join(historyRoot(storageDir), key, "owners");

test("la clave es estable, de 32 hex y no contiene nada de la ruta", () => {
  const a = historyKey("file:/Users/ana/Proyectos/secreto/landing.jav");
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(a, historyKey("file:/Users/ana/Proyectos/secreto/landing.jav"));
  assert.notEqual(a, historyKey("file:/Users/ana/Proyectos/secreto/landing-copia.jav"));
  assert.ok(!a.includes("landing") && !a.includes("ana"));
});

test("identidad: ruta real para file: (enlaces resueltos), sin identidad para untitled:", async () => {
  const dir = await mkdtemp(join(tmp, "src-"));
  const real = join(dir, "a.jav");
  await writeFile(real, "{}");
  const link = join(dir, "enlace.jav");
  await symlink(real, link);
  const viaReal = await documentIdentity({ scheme: "file", fsPath: real, toString: () => `file://${real}` });
  const viaLink = await documentIdentity({ scheme: "file", fsPath: link, toString: () => `file://${link}` });
  assert.ok(viaReal?.startsWith("file:"));
  assert.equal(viaLink, viaReal, "el mismo archivo por un enlace es el mismo documento");
  assert.equal(await documentIdentity({ scheme: "untitled", fsPath: "Untitled-1", toString: () => "untitled:Untitled-1" }), null);
  assert.equal(await documentIdentity({ scheme: "vscode-remote", fsPath: "/x.jav", toString: () => "vscode-remote://ssh/x.jav" }), "vscode-remote://ssh/x.jav");
});

test("reclamar crea carpetas privadas; soltar deja los datos y quita solo el dueño", async () => {
  const s = await storage();
  const key = historyKey("file:/a.jav");
  const r = await claimHistory(s, key);
  assert.equal(r.kind, "ok");
  if (r.kind !== "ok") return;
  for (const d of [historyRoot(s), join(historyRoot(s), key), owners(s, key), r.claim.dataDir]) {
    assert.equal((await lstat(d)).mode & 0o777, 0o700, d);
  }
  const [own] = await readdir(owners(s, key));
  assert.equal((await lstat(join(owners(s, key), own!))).mode & 0o777, 0o600);
  await writeFile(join(r.claim.dataDir, "marca"), "x");
  await r.claim.release();
  await r.claim.release();
  assert.deepEqual(await readdir(owners(s, key)), []);
  assert.deepEqual(await readdir(r.claim.dataDir), ["marca"], "los datos duraderos se quedan");
});

test("mismo documento a la vez en el mismo host: el segundo está ocupado; tras soltar, se puede", async () => {
  const s = await storage();
  const key = historyKey("file:/b.jav");
  const first = await claimHistory(s, key);
  assert.equal(first.kind, "ok");
  assert.equal((await claimHistory(s, key)).kind, "busy");
  assert.equal((await readdir(owners(s, key))).length, 1, "el que cede no deja su dueño");
  if (first.kind === "ok") await first.claim.release();
  const again = await claimHistory(s, key);
  assert.equal(again.kind, "ok");
  if (again.kind === "ok") await again.claim.release();
});

test("otro host vivo (o su servidor aún guardando) ocupa; uno muerto se recupera sin tocar a los vivos", async () => {
  const s = await storage();
  const key = historyKey("file:/c.jav");
  const dirOwners = owners(s, key);
  await mkdir(dirOwners, { recursive: true, mode: 0o700 });
  const live = "a".repeat(24);
  await writeFile(join(dirOwners, `${live}.json`), JSON.stringify({ hostPid: 111, serverPid: null }));
  // Proceso 111 vivo (otra ventana): ocupado y su dueño sigue.
  assert.equal((await claimHistory(s, key, { hostPid: 999, alive: (p) => p === 111 })).kind, "busy");
  assert.ok((await readdir(dirOwners)).includes(`${live}.json`));
  // Host muerto pero su servidor (222) aún vivo: ocupado.
  await writeFile(join(dirOwners, `${live}.json`), JSON.stringify({ hostPid: 111, serverPid: 222 }));
  assert.equal((await claimHistory(s, key, { hostPid: 999, alive: (p) => p === 222 })).kind, "busy");
  // Los dos muertos (IDE caído): se borra ese dueño y se reclama.
  const r = await claimHistory(s, key, { hostPid: 999, alive: () => false });
  assert.equal(r.kind, "ok");
  assert.ok(!(await readdir(dirOwners)).includes(`${live}.json`));
  if (r.kind === "ok") await r.claim.release();
});

test("un dueño ilegible reciente cuenta como vivo; uno viejo se recupera", async () => {
  const s = await storage();
  const key = historyKey("file:/d.jav");
  const dirOwners = owners(s, key);
  await mkdir(dirOwners, { recursive: true, mode: 0o700 });
  const bad = join(dirOwners, `${"b".repeat(24)}.json`);
  await writeFile(bad, "{roto");
  assert.equal((await claimHistory(s, key, { alive: () => false })).kind, "busy");
  const old = new Date(Date.now() - 5 * 60_000);
  await utimes(bad, old, old);
  const r = await claimHistory(s, key, { alive: () => false });
  assert.equal(r.kind, "ok");
  if (r.kind === "ok") await r.claim.release();
});

test("mismo pid de host con una sesión ya cerrada sin soltar: no la bloquea para siempre", async () => {
  const s = await storage();
  const key = historyKey("file:/e.jav");
  const dirOwners = owners(s, key);
  await mkdir(dirOwners, { recursive: true, mode: 0o700 });
  // Dueño de este mismo proceso cuyo token ya no está abierto (p. ej. un `dispose` que falló a medias).
  await writeFile(join(dirOwners, `${"c".repeat(24)}.json`), JSON.stringify({ hostPid: process.pid, serverPid: null }));
  const r = await claimHistory(s, key);
  assert.equal(r.kind, "ok");
  if (r.kind === "ok") await r.claim.release();
});

test("carpeta de historial sustituida por un enlace: se rechaza", async () => {
  const s = await storage();
  const key = historyKey("file:/f.jav");
  await mkdir(historyRoot(s), { recursive: true, mode: 0o700 });
  const elsewhere = await mkdtemp(join(tmp, "fuera-"));
  await symlink(elsewhere, join(historyRoot(s), key));
  await assert.rejects(claimHistory(s, key), /no es una carpeta normal/);
  await assert.rejects(claimHistory(s, "../../x"), /clave de historial inválida/);
});
