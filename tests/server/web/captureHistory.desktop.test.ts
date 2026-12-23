import assert from "node:assert/strict";
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { CAPTURE_SEARCH_LIMITS } from "../../../src/core/web/captureSearch.ts";
import { createDesktopCaptureHistory } from "../../../src/server/web/captureHistory.ts";
import { CAPTURE_HISTORY_FILE } from "../../../src/server/web/captureHistoryFile.ts";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "jav-capture-history-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "historial");
  return { root, dir, file: join(dir, CAPTURE_HISTORY_FILE) };
}

test("restaura orden, ids, deduplicación, tope y última visita tras reiniciar", async (t) => {
  const { dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  for (let i = 0; i < CAPTURE_SEARCH_LIMITS.historyEntries + 5; i++) history.addSearch(`recetas ${i}`);
  history.addVisit("https://example.test/catalogo?p=3#destacado");
  const firstId = history.list()[0]!.id;
  history.addSearch("   recetas\n20   ");
  history.addVisit("https://example.test/catalogo?p=4#equipo");
  history.addSearch("recetas de pan");
  await history.flush();

  const reopened = await createDesktopCaptureHistory(dir, true);
  assert.equal(reopened.list().length, CAPTURE_SEARCH_LIMITS.historyEntries);
  assert.deepEqual(reopened.list(), history.list());
  assert.deepEqual(reopened.list().slice(0, 3).map((e) => e.text), [
    "recetas de pan", "https://example.test/catalogo", "recetas 20",
  ]);
  assert.equal(reopened.list().filter((e) => e.text === "recetas 20").length, 1);
  assert.notEqual(reopened.list()[1]!.id, firstId);
  assert.equal(reopened.lastVisit(), "https://example.test/catalogo");
  assert.doesNotMatch(await readFile(file, "utf8"), /destacado|equipo|\?p=/);
  assert.deepEqual(await readdir(dir), [CAPTURE_HISTORY_FILE]);
  if (process.platform !== "win32") {
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
});

test("aísla el historial temporal y carga el anterior solo al activar Recordar sesiones", async (t) => {
  const { dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  history.addVisit("https://example.test/recordada");
  // Una escritura iniciada mientras estaba habilitado se puede confirmar después de apagarlo.
  await history.setRemember(false);
  assert.deepEqual(history.list(), []);
  history.addSearch("primera temporal");
  assert.equal(history.lastVisit(), null);
  await history.flush();
  const before = await readFile(file, "utf8");

  const temporary = await createDesktopCaptureHistory(dir, false);
  assert.deepEqual(temporary.list(), []);
  temporary.addSearch("otra temporal");
  temporary.addVisit("https://example.test/temporal");
  assert.equal(temporary.list().length, 2);
  assert.equal(temporary.lastVisit(), null);
  await temporary.flush();
  assert.equal(await readFile(file, "utf8"), before);
  await temporary.setRemember(true);
  assert.deepEqual(temporary.list().map((e) => e.text), ["https://example.test/recordada"]);
  assert.equal(temporary.lastVisit(), "https://example.test/recordada");
  await temporary.setRemember(false);
  assert.deepEqual(temporary.list(), []);
});

test("un historial temporal nuevo no crea archivos ni promueve visitas al habilitarlo", async (t) => {
  const { dir } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, false);
  history.addSearch("efímera");
  await history.flush();
  await assert.rejects(stat(dir), { code: "ENOENT" });
  await history.setRemember(true);
  assert.deepEqual(history.list(), []);
  assert.equal(history.lastVisit(), null);
  await history.flush();
  await assert.rejects(stat(dir), { code: "ENOENT" });
});

test("descarta rutas sensibles, credenciales, enlaces firmados, búsquedas sensibles y carpetas locales", async (t) => {
  const { dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  for (const url of [
    "https://usuario:secreto@example.test/inicio",
    "https://example.test/acceso/login",
    "https://example.test/signin",
    "https://example.test/%2563allback",
    "https://example.test/#/oauth/authorize",
    "https://example.test/fotos?X-Amz-Signature=marcador",
    "https://example.test/fotos?sig=marcador",
    "https://example.test/pagina?%63ode=marcador",
    "https://example.test/pagina#access_token=marcador",
    "https://example.test/a/eyJfixture.other.signature",
    "https://accounts.example.test/",
    "https://fixture.authkit.app/",
    "https://fixture.auth0.com/",
    "https://example.test/reset-password/abc",
    "https://example.test/reset/codigo",
    "https://example.test/invite/codigo",
    "https://example.test/activate/codigo",
    "file:///Users/persona/proyecto/index.html",
    "jav-local://identidad/index.html",
    "https://www.google.com/search?q=texto",
    "https://example.test/" + "x".repeat(513),
  ]) history.addVisit(url);
  for (const query of [
    "  contraseña=marcador  ",
    "API key marcador",
    "login=marcador",
    "pa\u200Bssword marcador",
    "access%255Ftoken=marcador",
    "usuario@example.test",
    "ver C:\\Users\\persona",
    "abrir /Users/persona/Documents",
    "mi diagnóstico privado",
    "4111 1111 1111 1111",
    "https://example.test/?firma=valor",
    "x ".repeat(160) + "contraseña marcador",
  ]) history.addSearch(query);

  assert.deepEqual(history.list(), []);
  history.addSearch("ejemplos de login");
  history.addVisit("https://example.test/dise%C3%B1o?tema=claro#tipograf%C3%ADa");
  history.addSearch("  diseño\n tipográfico ");
  await history.flush();
  const reopened = await createDesktopCaptureHistory(dir, true);
  assert.deepEqual(reopened.list().map((e) => e.text), [
    "diseño tipográfico", "https://example.test/dise%C3%B1o", "ejemplos de login",
  ]);
  assert.doesNotMatch(await readFile(file, "utf8"), /marcador|persona|diagnóstico|tipograf%C3%ADa|tema=/);
});

test("una visita filtrada conserva el historial pero no reabre otra página al reiniciar", async t => {
  const { dir, file } = await fixture(t);
  const first = await createDesktopCaptureHistory(dir, true);
  first.addVisit("https://example.test/panel");
  first.addVisit("https://example.test/auth/callback?code=privado");
  await first.flush();
  assert.doesNotMatch(await readFile(file, "utf8"), /callback|privado/);
  const second = await createDesktopCaptureHistory(dir, true);
  assert.equal(second.lastVisit(), null);
  assert.deepEqual(second.list().map(e => e.text), ["https://example.test/panel"]);
  second.addVisit("https://example.test/otra");
  await second.flush();
  assert.equal((await createDesktopCaptureHistory(dir, true)).lastVisit(), "https://example.test/otra");
});

test("los borrados ganan a las escrituras pendientes y el borrado total funciona sin recordar", async (t) => {
  const { dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  history.addVisit("https://example.test/anterior");
  history.addVisit("https://example.test/borrar");
  const id = history.list()[0]!.id;
  const remaining = history.remove(id);
  remaining[0]!.text = "alterada";
  assert.equal(history.lastVisit(), "https://example.test/anterior");
  await history.flush();
  const reopened = await createDesktopCaptureHistory(dir, true);
  assert.deepEqual(reopened.list().map((e) => e.text), ["https://example.test/anterior"]);
  reopened.addSearch("pendiente");
  await reopened.setRemember(false);
  reopened.addSearch("temporal");
  reopened.clear();
  await reopened.flush();
  await assert.rejects(stat(file), { code: "ENOENT" });
  assert.deepEqual(reopened.list(), []);
  await reopened.setRemember(true);
  assert.deepEqual(reopened.list(), []);
  assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
});

test("una activación en curso no revive el historial borrado ni su temporal abandonado", async (t) => {
  const { dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  history.addVisit("https://example.test/anterior");
  await history.flush();
  await writeFile(`${file}.tmp`, await readFile(file), { mode: 0o600 });

  const temporary = await createDesktopCaptureHistory(dir, false);
  const enabling = temporary.setRemember(true);
  temporary.clear();
  await Promise.all([enabling, temporary.flush()]);
  assert.deepEqual(temporary.list(), []);
  assert.equal(temporary.lastVisit(), null);
  assert.deepEqual(await readdir(dir), []);
});

test("valida y deduplica entradas ya guardadas, conserva las válidas y recupera un archivo corrupto", async (t) => {
  const { dir, file } = await fixture(t);
  await mkdir(dir, { mode: 0o700 });
  const newer = { id: "aaaaaaaa", kind: "visit", text: "https://example.test/coleccion", at: 3 };
  const older = { id: "bbbbbbbb", kind: "search", text: "diseño tipográfico", at: 7 };
  for (const body of [
    "{archivo incompleto",
    JSON.stringify({ v: 2, entries: [newer] }),
    Buffer.alloc(700 * 1024, 0x20),
  ]) {
    await writeFile(file, body, { mode: 0o600 });
    assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
  }
  await writeFile(file, JSON.stringify({
    v: 1,
    entries: [
      newer,
      { ...newer, id: "cccccccc", at: 2 },
      { ...older, id: "aaaaaaaa" },
      { ...older, id: "invalido" },
      { ...older, id: "dddddddd", at: -1 },
      { ...older, id: "eeeeeeee", text: "password marcador" },
      { ...newer, id: "ffffffff", text: "https://example.test/callback" },
      { ...newer, id: "12345678", text: "https://example.test/pagina?a=1" },
      { ...older, ignored: "dato ajeno" },
    ],
  }), { mode: 0o600 });

  const history = await createDesktopCaptureHistory(dir, true);
  assert.deepEqual(history.list(), [newer, older]);
  history.addSearch("detalle tipográfico");
  await history.flush();
  assert.doesNotMatch(await readFile(file, "utf8"), /marcador|callback|dato ajeno|\?a=/);
});

test("no lee enlaces ni permisos amplios y el borrado no sigue el enlace del archivo", { skip: process.platform === "win32" }, async (t) => {
  const { root, dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  history.addSearch("dato anterior");
  await history.flush();
  const original = await readFile(file, "utf8");
  const external = join(root, "externo.json");
  await writeFile(external, original, { mode: 0o600 });
  await chmod(file, 0o644);
  assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
  await rm(file);
  await link(external, file);
  assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
  await rm(file);
  await symlink(external, file);
  const reopened = await createDesktopCaptureHistory(dir, true);
  assert.deepEqual(reopened.list(), []);
  reopened.clear();
  await reopened.flush();
  assert.equal(await readFile(external, "utf8"), original);
  assert.deepEqual(await readdir(dir), []);

  const alias = join(root, "enlace-a-historial");
  await writeFile(file, original, { mode: 0o600 });
  await symlink(dir, alias, "dir");
  const aliased = await createDesktopCaptureHistory(alias, true);
  assert.deepEqual(aliased.list(), []);
  aliased.clear();
  await assert.rejects(aliased.flush(), /No se pudo guardar o borrar el historial/);
  assert.equal(await readFile(file, "utf8"), original);
});

test("un fallo de escritura se puede reintentar sin filtrar datos ni resucitar un borrado", async (t) => {
  const { root, dir, file } = await fixture(t);
  const history = await createDesktopCaptureHistory(dir, true);
  history.addSearch("dato anterior");
  await history.flush();
  // El obstáculo obliga a fallar sin depender de los privilegios del proceso de pruebas.
  await mkdir(`${file}.tmp`, { mode: 0o700 });
  history.clear();
  await assert.rejects(history.flush(), (error: Error) => {
    assert.equal(error.message, "No se pudo guardar o borrar el historial del navegador de captura.");
    assert.ok(!error.stack?.includes(root));
    return true;
  });
  assert.deepEqual(history.list(), []);
  await rm(`${file}.tmp`, { recursive: true });
  await history.flush();
  await assert.rejects(stat(file), { code: "ENOENT" });
  assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
});
