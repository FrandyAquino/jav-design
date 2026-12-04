import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { headedChromeArgs, headedChromeEnv, isTempProfile, launchHeadedChrome } from "../../../src/server/web/headedChrome.ts";
import { tempProfile } from "../../../src/server/web/captureProfile.ts";
import { alive, readFakeLog, writeFakeChrome } from "./fakeChrome.ts";

const dir = mkdtempSync(join(tmpdir(), "jav-headed-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const SIZE = { width: 1440, height: 900 };
const FORBIDDEN = /^--(no-sandbox|remote-debugging-port|remote-allow-origins|disable-web-security|disable-setuid-sandbox|proxy-server|proxy-bypass-list|host-resolver-rules)/;
const REQUIRED = [
  "--remote-debugging-pipe",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-sync",
  "--disable-background-networking",
  "--disable-component-update",
  "--deny-permission-prompts",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
  "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
  "--window-size=1440,900",
];

test("headedChromeArgs: persistente sin mock-keychain ni password-store; temporal con ellas", () => {
  const persistent = headedChromeArgs("/p/capture-profile", SIZE, { persistent: true });
  const temporary = headedChromeArgs("/tmp/jav-capture-x", SIZE, { persistent: false });
  for (const args of [persistent, temporary]) {
    for (const flag of REQUIRED) assert.ok(args.includes(flag), `falta ${flag}`);
    for (const a of args) assert.doesNotMatch(a, FORBIDDEN);
    assert.equal(args.some((a) => a.startsWith("--headless")), false);
    assert.equal(args.filter((a) => a.startsWith("--user-data-dir=")).length, 1);
  }
  assert.ok(persistent.includes("--user-data-dir=/p/capture-profile"));
  assert.equal(persistent.includes("--use-mock-keychain"), false);
  assert.equal(persistent.includes("--password-store=basic"), false);
  assert.ok(temporary.includes("--use-mock-keychain"));
  assert.ok(temporary.includes("--password-store=basic"));
});

test("headedChromeArgs: --headless solo con headlessForTests", () => {
  const args = headedChromeArgs("/p", SIZE, { persistent: false, headlessForTests: true });
  assert.ok(args.includes("--headless=new"));
  for (const a of args) assert.doesNotMatch(a, FORBIDDEN);
});

const DIRTY = {
  PATH: "/usr/bin:/bin",
  HOME: "/home/ana",
  DISPLAY: ":0",
  WAYLAND_DISPLAY: "wayland-0",
  XAUTHORITY: "/run/user/1000/xauth",
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
  XDG_RUNTIME_DIR: "/run/user/1000",
  JAV_PORT: "4573",
  JAV_INSTANCE_ID: "abc",
  JAV_PRIVATE_DIR: "/secreto",
  ANTHROPIC_API_KEY: "sk-secreto",
  OPENAI_API_KEY: "sk-otro",
  SSH_AUTH_SOCK: "/tmp/ssh",
  CHROME_PATH: "/opt/chrome",
};

test("headedChromeEnv: lista cerrada en Linux, HOME real solo en persistente", () => {
  const p = headedChromeEnv("linux", DIRTY, { persistent: true, profile: "/priv/capture-profile" });
  assert.deepEqual(Object.keys(p).sort(), [
    "DBUS_SESSION_BUS_ADDRESS",
    "DISPLAY",
    "HOME",
    "LANG",
    "PATH",
    "TMPDIR",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
  ]);
  assert.equal(p.HOME, "/home/ana");
  assert.equal(p.TMPDIR, "/priv/capture-profile/tmp");
  assert.equal(p.DISPLAY, ":0");
  const t = headedChromeEnv("linux", DIRTY, { persistent: false, profile: "/tmp/jav-capture-x" });
  assert.equal(t.HOME, "/tmp/jav-capture-x");
  assert.equal(t.DISPLAY, ":0");
  // Una variable de la lista ausente no aparece.
  const minimal = headedChromeEnv("linux", { PATH: "/usr/bin", DISPLAY: ":1" }, { persistent: false, profile: "/t" });
  assert.deepEqual(Object.keys(minimal).sort(), ["DISPLAY", "HOME", "LANG", "PATH", "TMPDIR"]);
  // Valores con salto de línea o NUL no se copian.
  assert.equal("DISPLAY" in headedChromeEnv("linux", { DISPLAY: ":0\nX=1" }, { persistent: false, profile: "/t" }), false);
});

test("headedChromeEnv: macOS sin variables extra; HOME real solo en persistente", () => {
  const p = headedChromeEnv("darwin", DIRTY, { persistent: true, profile: "/priv/capture-profile" });
  assert.deepEqual(Object.keys(p).sort(), ["HOME", "LANG", "PATH", "TMPDIR"]);
  assert.equal(p.HOME, "/home/ana");
  const t = headedChromeEnv("darwin", DIRTY, { persistent: false, profile: "/tmp/jav-capture-x" });
  assert.deepEqual(Object.keys(t).sort(), ["HOME", "LANG", "PATH", "TMPDIR"]);
  assert.equal(t.HOME, "/tmp/jav-capture-x");
  // HOME relativo o ausente: el del perfil.
  assert.equal(headedChromeEnv("darwin", { HOME: "relativo" }, { persistent: true, profile: "/p" }).HOME, "/p");
  for (const env of [p, t]) for (const k of Object.keys(env)) assert.doesNotMatch(k, /^(JAV_|ANTHROPIC_|OPENAI_)/);
});

test("launchHeadedChrome temporal: sin --headless, entorno mínimo, kill mata el grupo y borra el perfil", async () => {
  const log = join(dir, "temp.log");
  const path = writeFakeChrome(dir, { log, grandchild: true }, "temp-fake.mjs");
  const profile = await tempProfile(dir);
  assert.equal(statSync(profile).mode & 0o777, 0o700);
  const chrome = await launchHeadedChrome({ chromePath: path, size: SIZE, profile, persistent: false, baseEnv: DIRTY, platform: "darwin" });
  for (let i = 0; i < 100 && readFakeLog(log).filter((e) => e.start || e.grandchild).length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  const entries = readFakeLog(log);
  const start = entries.find((e) => e.start)!.start!;
  const grandchild = entries.find((e) => e.grandchild)!.grandchild!;
  assert.equal(start.argv.some((a) => a.startsWith("--headless")), false);
  assert.ok(start.argv.includes("--use-mock-keychain"));
  assert.equal(start.env.HOME, profile);
  assert.equal(start.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(start.env.JAV_PORT, undefined);
  assert.ok(alive(grandchild));
  await chrome.kill();
  assert.equal(existsSync(profile), false, "el perfil temporal se borra siempre");
  assert.equal(alive(start.pid), false);
  for (let i = 0; i < 50 && alive(grandchild); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(grandchild), false, "el nieto sigue vivo: no se mató el grupo");
  await chrome.kill(); // idempotente
});

test("launchHeadedChrome persistente: HOME real y kill no borra el perfil", async () => {
  const log = join(dir, "persist.log");
  const path = writeFakeChrome(dir, { log }, "persist-fake.mjs");
  const profile = join(dir, "capture-profile");
  mkdirSync(profile, { mode: 0o700 });
  const chrome = await launchHeadedChrome({ chromePath: path, size: SIZE, profile, persistent: true, baseEnv: DIRTY, platform: "darwin" });
  for (let i = 0; i < 100 && !readFakeLog(log).some((e) => e.start); i++) await new Promise((r) => setTimeout(r, 20));
  const start = readFakeLog(log).find((e) => e.start)!.start!;
  assert.equal(start.env.HOME, "/home/ana");
  assert.equal(start.argv.includes("--use-mock-keychain"), false);
  assert.equal(start.argv.includes("--password-store=basic"), false);
  const exit = chrome.exited;
  await chrome.kill();
  const info = await exit;
  assert.ok(info.signal !== null || info.code !== null);
  assert.ok(existsSync(profile), "el perfil persistente sobrevive a kill");
});

test("launchHeadedChrome: headlessForTests añade --headless (solo por parámetro)", async () => {
  const log = join(dir, "headless.log");
  const path = writeFakeChrome(dir, { log }, "headless-fake.mjs");
  const profile = await tempProfile(dir);
  const chrome = await launchHeadedChrome({ chromePath: path, size: SIZE, profile, persistent: false, headlessForTests: true, baseEnv: { PATH: "/usr/bin" }, platform: "darwin" });
  for (let i = 0; i < 100 && !readFakeLog(log).some((e) => e.start); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(readFakeLog(log).find((e) => e.start)!.start!.argv.includes("--headless=new"));
  await chrome.kill();
});

test("launchHeadedChrome: salida con código ≠ 0 se ve en exited", async () => {
  const path = writeFakeChrome(dir, { log: join(dir, "exit.log"), exitAtStart: true }, "exit-fake.mjs");
  const profile = await tempProfile(dir);
  const chrome = await launchHeadedChrome({ chromePath: path, size: SIZE, profile, persistent: false, baseEnv: { PATH: "/usr/bin" }, platform: "darwin" });
  assert.deepEqual(await chrome.exited, { code: 3, signal: null });
  await chrome.kill();
  assert.equal(existsSync(profile), false);
});

test("launchHeadedChrome: profile/tmp como enlace → no arranca y el temporal se borra", async () => {
  const profile = await tempProfile(dir);
  const outside = mkdtempSync(join(dir, "fuera-"));
  symlinkSync(outside, join(profile, "tmp"));
  await assert.rejects(launchHeadedChrome({ chromePath: "/no/existe", size: SIZE, profile, persistent: false, platform: "darwin" }));
  assert.equal(existsSync(profile), false);
  assert.ok(existsSync(outside), "el destino del enlace sobrevive");
});

test("launchHeadedChrome persistent:false con un perfil que no es de tempProfile → rechazo sin borrar nada", async () => {
  // Carpeta valiosa con nombre cualquiera (p. ej. el perfil persistente por error).
  const valioso = join(dir, "capture-profile-valioso");
  mkdirSync(valioso, { mode: 0o700 });
  writeFileSync(join(valioso, "Cookies"), "sesion");
  await assert.rejects(launchHeadedChrome({ chromePath: "/no/existe", size: SIZE, profile: valioso, persistent: false, platform: "darwin" }));
  assert.ok(existsSync(join(valioso, "Cookies")), "no se borra un perfil que no es temporal");
  // Con el nombre correcto pero fuera de tmpdir (aquí, la carpeta de trabajo del repo): tampoco.
  let fuera: string | null = null;
  try {
    fuera = mkdtempSync(join(process.cwd(), "jav-capture-"));
  } catch {
    /* sandbox sin escritura en el repo: este caso se omite */
  }
  if (fuera) {
    try {
      writeFileSync(join(fuera, "x"), "y");
      assert.equal(await isTempProfile(fuera), false);
      await assert.rejects(launchHeadedChrome({ chromePath: "/no/existe", size: SIZE, profile: fuera, persistent: false, platform: "darwin" }));
      assert.ok(existsSync(join(fuera, "x")));
    } finally {
      rmSync(fuera, { recursive: true, force: true });
    }
  }
  // Un enlace con nombre de temporal que apunta a otra carpeta: tampoco.
  const destino = mkdtempSync(join(dir, "destino-"));
  writeFileSync(join(destino, "x"), "y");
  const enlace = join(dir, "jav-capture-ENLACE");
  symlinkSync(destino, enlace);
  assert.equal(await isTempProfile(enlace), false);
  await assert.rejects(launchHeadedChrome({ chromePath: "/no/existe", size: SIZE, profile: enlace, persistent: false, platform: "darwin" }));
  assert.ok(existsSync(join(destino, "x")));
  // El de tempProfile sí vale.
  assert.equal(await isTempProfile(await tempProfile(dir)), true);
});
