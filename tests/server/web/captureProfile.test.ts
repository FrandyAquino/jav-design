import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  CAPTURE_PROFILE_INVALID,
  CAPTURE_PROFILE_LOCK,
  CaptureProfileError,
  captureProfileDir,
  clearProfile,
  ensureProfile,
  lockProfile,
  tempProfile,
} from "../../../src/server/web/captureProfile.ts";
import { CaptureError } from "../../../src/server/web/captureSource.ts";

const root = mkdtempSync(join(tmpdir(), "jav-capture-profile-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `priv-${++n}`);
const mode = (p: string) => statSync(p).mode & 0o777;
const OTHER_PID = 999_999;
const otherAlive = { isAlive: (pid: number) => pid === OTHER_PID };
const isProfileLocked = (e: unknown) => e instanceof CaptureError && e.code === "profileLocked";

test("captureProfileDir: privateDir/capture-profile", () => {
  assert.equal(captureProfileDir("/x/private"), join("/x/private", "capture-profile"));
});

test("ensureProfile: crea 0700 y corrige permisos abiertos", async () => {
  const priv = fresh();
  const dir = await ensureProfile(priv);
  assert.equal(dir, captureProfileDir(priv));
  assert.equal(mode(dir), 0o700);
  assert.equal(mode(priv), 0o700);
  chmodSync(dir, 0o755);
  await ensureProfile(priv);
  assert.equal(mode(dir), 0o700);
});

test("ensureProfile: capture-profile sembrado como enlace → rechazo con texto fijo", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const outside = mkdtempSync(join(root, "fuera-"));
  symlinkSync(outside, captureProfileDir(priv));
  await assert.rejects(ensureProfile(priv), (e: unknown) => e instanceof CaptureProfileError && e.message === CAPTURE_PROFILE_INVALID && !e.message.includes(priv));
  // Un archivo en lugar de la carpeta, también.
  const priv2 = fresh();
  mkdirSync(priv2, { mode: 0o700 });
  writeFileSync(captureProfileDir(priv2), "x");
  await assert.rejects(ensureProfile(priv2), CaptureProfileError);
});

test("ensureProfile/lockProfile: carpeta privada existente con permisos abiertos → 0700; de otro dueño → rechazo", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o755 });
  chmodSync(priv, 0o755);
  await ensureProfile(priv);
  assert.equal(mode(priv), 0o700);
  chmodSync(priv, 0o777);
  await (await lockProfile(priv)).release();
  assert.equal(mode(priv), 0o700);
  const otro = { uid: (process.getuid?.() ?? 0) + 1 };
  const priv2 = fresh();
  mkdirSync(priv2, { mode: 0o700 });
  await assert.rejects(ensureProfile(priv2, otro), CaptureProfileError);
  await assert.rejects(lockProfile(priv2, otro), CaptureProfileError);
  await assert.rejects(clearProfile(priv2, otro), CaptureProfileError);
});

test("ensureProfile: carpeta de otro dueño → rechazo", async () => {
  const priv = fresh();
  await ensureProfile(priv);
  await assert.rejects(ensureProfile(priv, { uid: (process.getuid?.() ?? 0) + 1 }), CaptureProfileError);
});

test("lockProfile: O_EXCL con pid e instancia; release lo quita", async () => {
  const priv = fresh();
  const lock = await lockProfile(priv, { instanceId: "inst-1" });
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  const body = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(body.pid, process.pid);
  assert.equal(body.instance, "inst-1");
  assert.equal(mode(path), 0o600);
  await lock.release();
  assert.equal(existsSync(path), false);
  await lock.release(); // idempotente
});

test("lockProfile: candado de otro pid vivo → profileLocked; huérfano → se toma", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  writeFileSync(path, JSON.stringify({ pid: OTHER_PID, instance: "otra", token: "t" }));
  await assert.rejects(lockProfile(priv, otherAlive), isProfileLocked);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, OTHER_PID, "no se toca el candado ajeno");
  // El mismo pid, ya muerto: huérfano.
  const lock = await lockProfile(priv, { isAlive: () => false });
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, process.pid);
  await lock.release();
});

test("lockProfile: candado roto o enlace → huérfano, sin seguir el enlace", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  writeFileSync(path, "{roto");
  const viejo = new Date(Date.now() - 60_000);
  utimesSync(path, viejo, viejo); // roto y viejo: huérfano (uno roto y reciente cuenta como ocupado)
  await (await lockProfile(priv, otherAlive)).release();
  const target = join(root, `destino-${n}.txt`);
  writeFileSync(target, "intacto");
  rmSync(path, { force: true });
  symlinkSync(target, path);
  const lock = await lockProfile(priv, otherAlive);
  assert.equal(readFileSync(target, "utf8"), "intacto");
  await lock.release();
});

test("lockProfile: candado vacío recién creado (otro lo está escribiendo) → ocupado; viejo → huérfano", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  writeFileSync(path, "");
  await assert.rejects(lockProfile(priv, { isAlive: () => false }), isProfileLocked);
  assert.ok(existsSync(path), "no se borra el candado a medio escribir");
  assert.equal(readFileSync(path, "utf8"), "");
  await assert.rejects(clearProfile(priv, { isAlive: () => false }), isProfileLocked);
  const viejo = new Date(Date.now() - 60_000);
  utimesSync(path, viejo, viejo);
  const lock = await lockProfile(priv, { isAlive: () => false });
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, process.pid);
  await lock.release();
});

test("lockProfile: carrera de recuperación — no borra el candado nuevo que otro publicó tras juzgar el huérfano", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  const DEAD = 4242;
  writeFileSync(path, JSON.stringify({ pid: DEAD, token: "muerto" }));
  // Entre juzgar el huérfano y quitarlo, otra instancia lo recupera y publica el suyo.
  const isAlive = (pid: number) => {
    if (pid === DEAD) {
      rmSync(path);
      writeFileSync(path, JSON.stringify({ pid: OTHER_PID, token: "nuevo" }));
      return false;
    }
    return pid === OTHER_PID;
  };
  await assert.rejects(lockProfile(priv, { isAlive }), isProfileLocked);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { pid: OTHER_PID, token: "nuevo" });
  // Sin restos de temporales ni de candados apartados.
  assert.deepEqual(readdirSync(priv), [CAPTURE_PROFILE_LOCK]);
});

test("lockProfile: el candado se publica entero y no deja temporales", async () => {
  const priv = fresh();
  const lock = await lockProfile(priv);
  assert.deepEqual(readdirSync(priv), [CAPTURE_PROFILE_LOCK]);
  assert.equal(typeof JSON.parse(readFileSync(join(priv, CAPTURE_PROFILE_LOCK), "utf8")).token, "string");
  await lock.release();
  assert.deepEqual(readdirSync(priv), []);
});

test("lockProfile: release no quita un candado que ya es de otro", async () => {
  const priv = fresh();
  const lock = await lockProfile(priv);
  const path = join(priv, CAPTURE_PROFILE_LOCK);
  writeFileSync(path, JSON.stringify({ pid: OTHER_PID, token: "ajeno" }));
  await lock.release();
  assert.ok(existsSync(path));
});

test("clearProfile: borra todo, recrea 0700; un enlace dentro se borra y su destino sobrevive", async () => {
  const priv = fresh();
  const dir = await ensureProfile(priv);
  const outside = mkdtempSync(join(root, "fuera-"));
  writeFileSync(join(outside, "valioso.txt"), "no borrar");
  mkdirSync(join(dir, "Default"), { recursive: true });
  writeFileSync(join(dir, "Default", "Cookies"), "sesion");
  symlinkSync(outside, join(dir, "Default", "enlace"));
  symlinkSync(join(outside, "valioso.txt"), join(dir, "archivo-enlace"));
  await clearProfile(priv);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(mode(dir), 0o700);
  assert.equal(readFileSync(join(outside, "valioso.txt"), "utf8"), "no borrar");
});

test("clearProfile: sin perfil previo lo crea vacío", async () => {
  const priv = fresh();
  await clearProfile(priv);
  assert.equal(mode(captureProfileDir(priv)), 0o700);
});

test("clearProfile: capture-profile como enlace (ruta inesperada) → no borra", async () => {
  const priv = fresh();
  mkdirSync(priv, { mode: 0o700 });
  const outside = mkdtempSync(join(root, "fuera-"));
  writeFileSync(join(outside, "valioso.txt"), "no borrar");
  symlinkSync(outside, captureProfileDir(priv));
  await assert.rejects(clearProfile(priv), CaptureProfileError);
  assert.equal(readFileSync(join(outside, "valioso.txt"), "utf8"), "no borrar");
});

test("clearProfile: candado de otro pid vivo → profileLocked y no borra", async () => {
  const priv = fresh();
  const dir = await ensureProfile(priv);
  writeFileSync(join(dir, "Cookies"), "sesion");
  writeFileSync(join(priv, CAPTURE_PROFILE_LOCK), JSON.stringify({ pid: OTHER_PID, token: "t" }));
  await assert.rejects(clearProfile(priv, otherAlive), isProfileLocked);
  assert.ok(existsSync(join(dir, "Cookies")));
  // Si ese pid ya no vive, se borra.
  await clearProfile(priv, { isAlive: () => false });
  assert.equal(existsSync(join(dir, "Cookies")), false);
});

test("tempProfile: carpeta nueva 0700 en la raíz dada", async () => {
  const a = await tempProfile(root);
  const b = await tempProfile(root);
  assert.notEqual(a, b);
  assert.match(a, /jav-capture-/);
  assert.equal(mode(a), 0o700);
});
