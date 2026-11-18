import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CHROME_MISSING_MESSAGE, chromeArgs, chromeEnv, findChrome, launchChrome, startSink } from "../../../src/server/web/chrome.ts";
import { alive, readFakeLog, writeFakeChrome } from "./fakeChrome.ts";

const dir = mkdtempSync(join(tmpdir(), "jav-chrome-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("findChrome: CHROME_PATH absoluto y existente gana", () => {
  const exists = (p: string) => p === "/opt/chrome/chrome" || p === MAC_CHROME;
  assert.equal(findChrome({ CHROME_PATH: "/opt/chrome/chrome" }, "darwin", exists), "/opt/chrome/chrome");
});

test("findChrome: CHROME_PATH relativo, inexistente o con saltos de línea no se usa", () => {
  const none = () => false;
  assert.equal(findChrome({ CHROME_PATH: "chrome" }, "linux", (p) => p === "chrome"), null);
  assert.equal(findChrome({ CHROME_PATH: "./bin/chrome" }, "darwin", (p) => p.endsWith("chrome")), null);
  assert.equal(findChrome({ CHROME_PATH: "/no/existe" }, "darwin", none), null);
  assert.equal(findChrome({ CHROME_PATH: "/opt/c\nhrome" }, "linux", () => true) === "/opt/c\nhrome", false);
  // Relativo + Chrome instalado: se usa el instalado, nunca el relativo.
  assert.equal(findChrome({ CHROME_PATH: "chrome" }, "darwin", (p) => p === MAC_CHROME || p === "chrome"), MAC_CHROME);
});

test("findChrome: rutas conocidas por plataforma", () => {
  assert.equal(findChrome({}, "darwin", (p) => p === MAC_CHROME), MAC_CHROME);
  const userApp = "/Users/ana/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  assert.equal(findChrome({ HOME: "/Users/ana" }, "darwin", (p) => p === userApp), userApp);
  assert.equal(findChrome({ PATH: "/usr/local/bin:/usr/bin" }, "linux", (p) => p === "/usr/bin/chromium"), "/usr/bin/chromium");
  assert.equal(findChrome({ PATH: "relativo:/usr/bin" }, "linux", (p) => p === "relativo/google-chrome"), null);
  const win = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  assert.equal(findChrome({ ProgramFiles: "C:\\Program Files" }, "win32", (p) => p === win), win);
  assert.equal(findChrome({}, "darwin", () => false), null);
  assert.equal(findChrome({}, "linux", () => false), null);
  assert.match(CHROME_MISSING_MESSAGE, /CHROME_PATH/);
});

test("chromeArgs: todas las banderas de D5 y ninguna prohibida", () => {
  const args = chromeArgs("/tmp/jav-web-x", 50123, { width: 390, height: 844 });
  for (const flag of [
    "--headless=new",
    "--remote-debugging-pipe",
    "--user-data-dir=/tmp/jav-web-x",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-domain-reliability",
    "--disable-client-side-phishing-detection",
    "--disable-breakpad",
    "--no-pings",
    "--mute-audio",
    "--hide-scrollbars",
    "--deny-permission-prompts",
    "--use-mock-keychain",
    "--password-store=basic",
    "--proxy-server=http://127.0.0.1:50123",
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--dns-prefetch-disable",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--window-size=390,844",
    "about:blank",
  ]) {
    assert.ok(args.includes(flag), `falta ${flag}`);
  }
  assert.ok(args.some((a) => a.startsWith("--disable-features=") && a.includes("Translate")));
  for (const a of args) {
    assert.doesNotMatch(a, /^--(no-sandbox|remote-debugging-port|remote-allow-origins|disable-web-security|disable-setuid-sandbox)/);
  }
  assert.equal(args.filter((a) => a.startsWith("--user-data-dir=")).length, 1);
});

test("chromeEnv: mínimo, sin variables del servidor", () => {
  process.env.ANTHROPIC_API_KEY = "sk-secreto";
  process.env.JAV_PORT = "4573";
  process.env.OPENAI_API_KEY = "sk-otro";
  try {
    const env = chromeEnv("/tmp/jav-web-x", "darwin", process.env);
    assert.deepEqual(Object.keys(env).sort(), ["HOME", "LANG", "PATH", "TMPDIR"]);
    assert.equal(env.HOME, "/tmp/jav-web-x");
    assert.equal(env.TMPDIR, "/tmp/jav-web-x/tmp");
    const win = chromeEnv("C:\\tmp\\p", "win32", { PATH: "C:\\Windows", SystemRoot: "C:\\Windows", ANTHROPIC_API_KEY: "x" });
    assert.equal(win.LOCALAPPDATA, "C:\\tmp\\p");
    assert.equal(win.SystemRoot, "C:\\Windows");
    assert.equal("ANTHROPIC_API_KEY" in win, false);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.JAV_PORT;
    delete process.env.OPENAI_API_KEY;
  }
});

test("sumidero: cierra cada conexión y la cuenta", async () => {
  const sink = await startSink();
  try {
    await new Promise<void>((resolve) => {
      const s = connect(sink.port, "127.0.0.1");
      s.on("error", () => resolve());
      s.on("close", () => resolve());
    });
    assert.equal(sink.hits(), 1);
  } finally {
    await sink.close();
  }
});

test("launchChrome: perfil 0700, env mínimo, pipe en fd 3/4 y kill mata el grupo y borra el perfil", async () => {
  const log = join(dir, "launch.log");
  const path = writeFakeChrome(dir, { log, grandchild: true }, "launch-fake.mjs");
  process.env.ANTHROPIC_API_KEY = "sk-secreto";
  process.env.JAV_PORT = "4573";
  let chrome;
  try {
    chrome = await launchChrome({ chromePath: path, size: { width: 1440, height: 900 }, tmpRoot: dir });
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.JAV_PORT;
  }
  assert.match(chrome.profile, /jav-web-/);
  assert.equal(statSync(chrome.profile).mode & 0o777, 0o700);
  // Espera a que el falso apunte su arranque y su nieto.
  for (let i = 0; i < 100 && readFakeLog(log).filter((e) => e.start || e.grandchild).length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  const entries = readFakeLog(log);
  const start = entries.find((e) => e.start)!.start!;
  const grandchild = entries.find((e) => e.grandchild)!.grandchild!;
  assert.ok(start.argv.includes("--remote-debugging-pipe"));
  assert.equal(start.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(start.env.JAV_PORT, undefined);
  assert.equal(start.env.HOME, chrome.profile);
  assert.ok(alive(grandchild));
  await chrome.kill();
  assert.equal(existsSync(chrome.profile), false);
  assert.equal(alive(start.pid), false);
  for (let i = 0; i < 50 && alive(grandchild); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(grandchild), false, "el nieto sigue vivo: no se mató el grupo");
  await chrome.kill(); // idempotente
});

test("launchChrome: un ejecutable que no existe no deja perfil", async () => {
  const chrome = await launchChrome({ chromePath: join(dir, "no-existe"), size: { width: 100, height: 100 }, tmpRoot: dir }).catch(() => null);
  if (chrome) {
    await chrome.exited;
    await chrome.kill();
    assert.equal(existsSync(chrome.profile), false);
  }
  const { readdirSync } = await import("node:fs");
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("jav-web-")), []);
});
