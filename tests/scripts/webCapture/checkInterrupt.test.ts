import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { ROOT } from "../../../scripts/benchmark/harness.ts";

// El CDP simulado permite interrumpir una petición pendiente sin depender de Chrome ni de sus tiempos de arranque.
const fakeChrome = (dir: string, pauseEditor: boolean) => `#!/usr/bin/env node
import { createReadStream, writeFileSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
const profile = process.argv.find(arg => arg.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
const editor = basename(profile) === "chrome";
const dir = ${JSON.stringify(dir)};
writeFileSync(join(dir, editor ? "editor.pid" : "reference.pid"), String(process.pid));
let pending = "";
createReadStream(null, { fd: 3, encoding: "utf8" }).on("data", chunk => {
  pending += chunk;
  const frames = pending.split("\\0");
  pending = frames.pop();
  for (const frame of frames) {
    const { id, method, params } = JSON.parse(frame);
    if (!editor || ${pauseEditor}) {
      writeFileSync(join(dir, "paused.pid"), String(process.pid));
      continue;
    }
    const result = method === "Target.getTargets" ? { targetInfos: [{ type: "page", targetId: "page" }] }
      : method === "Target.attachToTarget" ? { sessionId: "editor" }
      : method === "Runtime.evaluate" ? { result: { value: params.expression === "navigator.userAgent" ? "Chrome/123" : true } }
      : {};
    writeSync(4, JSON.stringify({ id, result }) + "\\0");
  }
});
`;

function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw err;
  }
}

// `exec` conserva el PID del lanzador y los descriptores CDP de Chrome.
// El perfil del importador está dos niveles más abajo. Chrome crea SingletonSocket bajo TMPDIR
// y en Linux su ruta solo admite 107 bytes. El enlace conserva el aislamiento y la limpieza del perfil.
function trackedChrome(dir: string, chrome: string): string {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  return `#!/bin/sh
set -eu
dir=${quote(dir)}
for arg do
  case "$arg" in --user-data-dir=*) profile=\${arg#*=} ;; esac
done
case "$profile" in
  */chrome) role=editor ;;
  */srv-tmp/jav-web-*)
    role=importer
    ln -s "$TMPDIR" "$dir/import-tmp"
    export TMPDIR="$dir/import-tmp"
    ;;
  *) if [ -f "$dir/reference.pid" ]; then role=runner; else role=reference; fi ;;
esac
printf '%s\\n' "$profile" > "$dir/$role.profile"
printf '%s' "$$" > "$dir/$role.pid.tmp"
mv "$dir/$role.pid.tmp" "$dir/$role.pid"
exec ${quote(chrome)} --use-mock-keychain --password-store=basic --disable-background-networking --disable-component-update --disable-sync "$@"
`;
}

const stages = [
  { name: "arranque del editor", roles: ["server", "editor"] },
  { name: "captura de referencia", roles: ["server", "editor", "reference"] },
  { name: "importación del servidor en session.render", roles: ["server", "editor", "reference", "importer"], pause: "importer" },
  { name: "runCapture en el proceso del verificador", roles: ["server", "editor", "reference", "importer", "runner"], pause: "runner" },
] satisfies { name: string; roles: string[]; pause?: string }[];
const realChrome = process.env.CHROME_PATH;

const signals = [["SIGTERM", 143], ["SIGINT", 130]] as const;
for (const { stage, signal, code } of stages.flatMap((stage) => signals.map(([signal, code]) => ({ stage, signal, code })))) {
  test(`check-web-capture limpia sus procesos y perfiles con ${signal} durante ${stage.name}`, {
    skip: process.platform === "win32" ? "requiere señales POSIX" : stage.pause && !realChrome ? "sin CHROME_PATH" : false,
    timeout: 90_000,
  }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "jav-wc-"));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
    const chromePath = join(dir, stage.pause ? "chrome-lanzador" : "chrome-simulado");
    const tmp = join(dir, "tmp");
    const dist = stage.pause ? join(ROOT, "dist") : join(dir, "dist");
    const preload = join(dir, "server.mjs");
    const serverPidPath = join(dir, "server.pid");
    await mkdir(tmp);
    if (!stage.pause) {
      await mkdir(dist);
      await writeFile(join(dist, "index.html"), "<!doctype html>");
    }
    await writeFile(chromePath, stage.pause ? trackedChrome(dir, resolve(realChrome!)) : fakeChrome(dir, stage.roles.length === 2), { mode: 0o700 });
    await writeFile(preload, `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Server } from "node:http";
import { join } from "node:path";
if (process.argv[1]?.endsWith("/src/server/main.ts") && process.env.JAV_INSTANCE_ID === "web-capture-" + process.ppid) {
  writeFileSync(${JSON.stringify(serverPidPath)}, String(process.pid));
}
const pause = ${JSON.stringify(stage.pause ?? null)};
if (pause && process.argv[1]?.endsWith("/scripts/check-web-capture.ts")) {
  const dir = ${JSON.stringify(dir)};
  const phasePid = join(dir, pause + ".pid");
  const emit = Server.prototype.emit;
  // La navegación ya llegó al fixture. Deja pendiente su respuesta hasta que se cierre el servidor.
  Server.prototype.emit = function (event, ...args) {
    if (event === "request" && args[0].url === "/dialogo.html" && existsSync(phasePid)) {
      writeFileSync(join(dir, "paused.pid"), readFileSync(phasePid));
      return true;
    }
    return emit.call(this, event, ...args);
  };
}
`);

    const child = spawn(process.execPath, ["--import", "tsx", "scripts/check-web-capture.ts", "--fixture", "dialogo", "--port", "0", "--dist", dist, "--out", join(dir, "out")], {
      cwd: ROOT,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("JAV_"))),
        NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
        CHROME_PATH: chromePath,
        TMPDIR: tmp,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise<{ status: number | null; received: NodeJS.Signals | null }>((resolve, reject) => {
      child.once("exit", (status, received) => resolve({ status, received }));
      child.once("error", reject);
    });
    let exitedEarly = false;
    void exited.then(() => { exitedEarly = true; }, () => { exitedEarly = true; });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    const pidOf = async (name: string) => Number(await readFile(join(dir, `${name}.pid`), "utf8").catch(() => ""));
    let verified = false;
    try {
      const deadline = Date.now() + (stage.pause ? 65_000 : 30_000);
      while (Date.now() < deadline && !exitedEarly && !await pidOf("paused")) await delay(30);
      const pausedPid = await pidOf("paused");
      assert.ok(pausedPid, `no se alcanzó ${stage.name}\n${output}`);
      const pids = await Promise.all(stage.roles.map(pidOf));
      assert.ok(pids.every((pid) => pid > 0), output);
      const profiles = stage.pause ? await Promise.all(stage.roles.slice(1).map(async (role) => (await readFile(join(dir, `${role}.profile`), "utf8")).trim())) : [];
      if (stage.pause) {
        if (stage.pause === "importer") assert.equal(await pidOf("runner"), 0, "el importador terminó sin alcanzar el fixture y ya empezó runCapture");
        assert.equal(pausedPid, pids.at(-1));
        assert.equal(new Set(pids).size, pids.length);
        for (const role of ["server", "editor", stage.pause]) {
          assert.ok(exists(pids[stage.roles.indexOf(role)]!), `${role} terminó antes de enviar ${signal}\n${output}`);
        }
        await access(profiles.at(-1)!);
        assert.equal(exists(pids[2]!), false, "la referencia ya terminó");
        if (stage.pause === "runner") assert.equal(exists(pids[3]!), false, "la importación del servidor ya terminó");
      } else {
        assert.ok(pids.every(exists), output);
      }
      assert.ok((await readdir(tmp)).some((name) => name.startsWith("jav-webcap-")));
      assert.ok(child.kill(signal), output);
      const result = await Promise.race([exited, delay(10_000, null, { ref: false })]);
      assert.ok(result, `el verificador no terminó tras ${signal}\n${output}`);
      assert.deepEqual(pids.filter(exists), [], "quedan procesos aislados");
      for (const profile of profiles) await assert.rejects(access(profile), { code: "ENOENT" });
      assert.deepEqual((await readdir(tmp)).filter((name) => name.startsWith("jav-web")), [], "quedan perfiles temporales");
      assert.deepEqual(result, { status: code, received: null }, output);
      await assert.rejects(access(join(dir, "out", "report.json")), { code: "ENOENT" });
      verified = true;
    } finally {
      if (!exitedEarly) child.kill("SIGKILL");
      await exited.catch(() => {});
      // Solo los grupos desacoplados que pertenecen a esta ejecución de prueba.
      if (!verified) {
        for (const pid of await Promise.all(["importer", "runner", "editor", "reference", "server"].map(pidOf))) {
          if (!Number.isSafeInteger(pid) || pid <= 1) continue;
          try {
            process.kill(-pid, "SIGKILL");
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ESRCH") t.diagnostic(`limpieza del grupo ${pid}: ${String(err)}`);
          }
        }
      }
    }
  });
}
