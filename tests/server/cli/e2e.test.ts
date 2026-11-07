// Pruebas de punta a punta de `jav` con procesos reales: el CLI (`bin/jav.mjs`), el servidor aislado de verdad y,
// cuando hay Chrome y `dist/`, el editor headless. El agente es un FIXTURE (`fixtures/fake-agent.mjs`, instalado
// como `claude` en un PATH temporal): habla el protocolo stream-json y edita por el RPC; no es un agente real.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { sha256 } from "../../../src/server/cli/files.ts";
import { findChrome } from "../../../src/server/web/chrome.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const BIN = join(ROOT, "bin", "jav.mjs");
const FIXTURE = fileURLToPath(new URL("./fixtures/fake-agent.mjs", import.meta.url));
const CHROME = findChrome(process.env, process.platform);
const HAS_EDITOR = existsSync(join(ROOT, "dist", "index.html"));
const POSIX = process.platform !== "win32";

let dir: string;
let fakeBin: string;
let input: string;
let inputHash: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-clitest-e2e-"));
  fakeBin = join(dir, "bin");
  await mkdir(fakeBin);
  await copyFile(FIXTURE, join(fakeBin, "claude"));
  await chmod(join(fakeBin, "claude"), 0o755);
  const doc = blankDocument("E2E CLI");
  doc.pages[0]!.children.push({ id: "card", type: "frame", name: "Tarjeta", x: 0, y: 0, width: 320, height: 200, fill: "#2563EB", children: [] } as never);
  input = join(dir, "in.jav");
  const text = JSON.stringify(doc, null, 2);
  await writeFile(input, text);
  inputHash = sha256(text);
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  json: Record<string, any>;
}

function jav(args: string[], env: Record<string, string> = {}, onSpawn?: (pid: number) => void): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: dir,
      env: { ...process.env, PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.end();
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    if (child.pid) onSpawn?.(child.pid);
    child.on("exit", (code) => {
      let json: Record<string, any> = {};
      try {
        json = JSON.parse(stdout);
      } catch {
        /* no era --json */
      }
      resolve({ code, stdout, stderr, json });
    });
  });
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function noTempLeft(before: string[]) {
  const now = (await readdir(tmpdir())).filter((n) => n.startsWith("jav-cli-") && !n.startsWith("jav-clitest-e2e-"));
  assert.deepEqual(now.filter((n) => !before.includes(n)), [], "quedó una carpeta temporal del runtime");
}
const tempsNow = async () => (await readdir(tmpdir())).filter((n) => n.startsWith("jav-cli-"));

test("errores antes de arrancar nada: uso (2), entrada (3), salida (4), proveedor (5); --json deja solo JSON en stdout", async () => {
  const usage = await jav(["-i", input, "--json"]);
  assert.equal(usage.code, 2);
  assert.equal(usage.json.ok, false);
  assert.equal(usage.json.error.code, "usage");
  assert.equal(usage.stdout.trim().split("\n").length, 1);

  const missing = await jav(["-i", join(dir, "nope.jav"), "-o", join(dir, "o.jav"), "--json"]);
  assert.equal(missing.code, 3);
  assert.match(missing.json.error.message, /no existe/);

  await writeFile(join(dir, "bad.jav"), "{ esto no es json");
  const bad = await jav(["-i", join(dir, "bad.jav"), "-o", join(dir, "o.jav"), "--json"]);
  assert.equal(bad.code, 3);
  assert.match(bad.json.error.message, /JSON inválido/);

  const same = await jav(["-i", input, "-o", input, "--force", "--json"]);
  assert.equal(same.code, 4);
  assert.match(same.json.error.message, /mismo archivo/);

  await writeFile(join(dir, "exists.jav"), "previo");
  const exists = await jav(["-i", input, "-o", join(dir, "exists.jav"), "--json"]);
  assert.equal(exists.code, 4);
  assert.equal(await readFile(join(dir, "exists.jav"), "utf8"), "previo");

  const noProfiles = await jav(["-i", input, "-o", join(dir, "o.jav"), "-p", "x", "--provider", "api", "--providers-file", join(dir, "no-profiles.json"), "--json"]);
  assert.equal(noProfiles.code, 5);
  assert.equal(noProfiles.json.error.code, "provider");

  const human = await jav(["-i", input]);
  assert.equal(human.code, 2);
  assert.equal(human.stdout, "");
  assert.match(human.stderr, /Uso:/);
  assert.equal(sha256(await readFile(input)), inputHash);
});

test("FIXTURE agente: copia temporal modificada, entrada intacta, salida atómica y limpieza completa", { skip: !POSIX && "el fixture se instala como ejecutable POSIX" }, async () => {
  const before = await tempsNow();
  const out = join(dir, "agent-out.jav");
  const log = join(dir, "fake.log");
  const r = await jav(["-i", input, "-o", out, "-p", "añade una insignia", "--no-browser", "--require-change", "--json", "--offline-fonts"], { FAKE_AGENT_MODE: "edit", FAKE_AGENT_LOG: log });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim().split("\n").length, 1, "stdout solo lleva el JSON");
  assert.equal(r.json.ok, true);
  assert.equal(r.json.mode, "agent");
  assert.equal(r.json.agent.provider, "claude");
  assert.equal(r.json.agent.effort, "medium");
  assert.match(r.json.agent.reply, /^FIXTURE edit/);
  assert.equal(r.json.document.changed, true);
  assert.equal(r.json.input.unchanged, true);
  assert.equal(r.json.input.sha256, inputHash);
  assert.equal(sha256(await readFile(input)), inputHash);
  const written = await readFile(out, "utf8");
  assert.equal(sha256(written), r.json.output.sha256);
  const doc = JSON.parse(written);
  assert.ok(JSON.stringify(doc.pages).includes("fake-agent-badge"));
  assert.ok(JSON.stringify(doc.pages).includes('"card"'));
  // El fixture recibió las banderas de permisos del runner de siempre.
  const call = JSON.parse((await readFile(log, "utf8")).trim().split("\n").at(-1)!);
  assert.ok(call.argv.includes("--effort") && call.argv.includes("medium"));
  assert.ok(call.argv.includes("dontAsk"));
  assert.equal(r.json.cleanup.tempRemoved, true);
  assert.deepEqual(r.json.cleanup.alive, []);
  assert.equal(r.json.cleanup.server.exited, true);
  assert.equal(alive(r.json.runtime.serverPid), false);
  await noTempLeft(before);
});

test("FIXTURE agente con error: código 6 y ninguna salida escrita", { skip: !POSIX && "el fixture se instala como ejecutable POSIX" }, async () => {
  const out = join(dir, "err-out.jav");
  const r = await jav(["-i", input, "-o", out, "-p", "x", "--no-browser", "--json"], { FAKE_AGENT_MODE: "error" });
  assert.equal(r.code, 6, r.stderr);
  assert.equal(r.json.error.code, "agent");
  assert.match(r.json.error.message, /fallo simulado del fixture/);
  assert.equal(existsSync(out), false);
  assert.equal(r.json.input.unchanged, true);
});

test("FIXTURE agente sin cambios + --require-change: código 6", { skip: !POSIX && "el fixture se instala como ejecutable POSIX" }, async () => {
  const out = join(dir, "noop-out.jav");
  const r = await jav(["-i", input, "-o", out, "-p", "x", "--no-browser", "--require-change", "--json"], { FAKE_AGENT_MODE: "noop" });
  assert.equal(r.code, 6);
  assert.match(r.json.error.message, /no cambió/);
  assert.equal(existsSync(out), false);
});

test("tiempo agotado: código 8, agente detenido, servidor parado, sin temporales", { skip: !POSIX && "el fixture se instala como ejecutable POSIX" }, async () => {
  const before = await tempsNow();
  const pidFile = join(dir, "hang.pid");
  const out = join(dir, "timeout-out.jav");
  const r = await jav(["-i", input, "-o", out, "-p", "x", "--no-browser", "--json", "-t", "8"], { FAKE_AGENT_MODE: "hang", FAKE_AGENT_PID: pidFile });
  assert.equal(r.code, 8, r.stderr);
  assert.equal(r.json.error.code, "timeout");
  assert.equal(existsSync(out), false);
  const fakePid = Number(await readFile(pidFile, "utf8"));
  assert.equal(alive(fakePid), false, "el proceso del agente quedó vivo");
  assert.equal(alive(r.json.runtime.serverPid), false);
  assert.deepEqual(r.json.cleanup.alive, []);
  await noTempLeft(before);
});

test("SIGTERM durante el trabajo: código 143 y limpieza", { skip: !POSIX && "señales POSIX" }, async () => {
  const pidFile = join(dir, "term.pid");
  let cli = 0;
  const pending = jav(["-i", input, "-o", join(dir, "term-out.jav"), "-p", "x", "--no-browser", "--json"], { FAKE_AGENT_MODE: "hang", FAKE_AGENT_PID: pidFile }, (pid) => (cli = pid));
  for (let i = 0; i < 200 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(existsSync(pidFile), "el fixture no llegó a arrancar");
  process.kill(cli, "SIGTERM");
  const r = await pending;
  assert.equal(r.code, 143);
  assert.equal(r.json.error.code, "sigterm");
  assert.equal(alive(Number(await readFile(pidFile, "utf8"))), false);
  assert.equal(alive(r.json.runtime.serverPid), false);
});

test(
  "render real con Chrome headless (solo imagen, sin agente): PNG, JPEG, WebP y PDF válidos",
  { skip: (!CHROME && "sin Chrome") || (!HAS_EDITOR && "sin dist/ (npm run build)") },
  async () => {
    const before = await tempsNow();
    for (const [ext, magic] of [
      ["png", "89504e47"],
      ["jpg", "ffd8ff"],
      ["webp", "52494646"],
      ["pdf", "255044462d"],
    ] as const) {
      const out = join(dir, `render.${ext}`);
      const r = await jav(["-i", input, "--image", out, "--json", "--offline-fonts"]);
      assert.equal(r.code, 0, `${ext}: ${r.stderr}`);
      const bytes = await readFile(out);
      assert.ok(bytes.subarray(0, magic.length / 2).toString("hex") === magic, `${ext}: firma ${bytes.subarray(0, 8).toString("hex")}`);
      assert.equal(sha256(bytes), r.json.image.sha256);
      if (ext === "png") assert.deepEqual([r.json.image.width, r.json.image.height], [320, 200]);
      assert.equal(r.json.cleanup.browser.exited, true);
      assert.equal(r.json.cleanup.browser.profileRemoved, true);
      assert.equal(alive(r.json.runtime.chromePid), false);
      assert.equal(r.json.input.unchanged, true);
    }
    // Sin --force no se pisa una imagen existente.
    const again = await jav(["-i", input, "--image", join(dir, "render.png"), "--json"]);
    assert.equal(again.code, 4);
    await noTempLeft(before);
  },
);

test(
  "FIXTURE agente + imagen real: el render refleja el cambio del agente",
  { skip: (!POSIX && "fixture POSIX") || (!CHROME && "sin Chrome") || (!HAS_EDITOR && "sin dist/") },
  async () => {
    const r = await jav(["-i", input, "-o", join(dir, "both.jav"), "--image", join(dir, "both.png"), "-p", "x", "--json", "--offline-fonts"], { FAKE_AGENT_MODE: "edit" });
    assert.equal(r.code, 0, r.stderr);
    // 320 de la tarjeta + 40 de hueco + 120 de la insignia del fixture.
    assert.deepEqual([r.json.image.width, r.json.image.height], [480, 200]);
    assert.equal(r.json.runtime.blockedRequests, 0);
    assert.deepEqual(r.json.runtime.editorErrors, []);
  },
);
