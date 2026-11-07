/**
 * Prueba de humo de `jav` con procesos y archivos reales (Sprint 7 · R4). Deja evidencia en JSON.
 *
 *   npx tsx scripts/smoke-cli.ts [--bundle] [--real claude|codex] [--out <carpeta>]
 *
 *   --bundle   usa build/cli/jav.mjs (npx tsx scripts/build-cli.ts antes); por defecto bin/jav.mjs (fuentes).
 *   --real p   además, un encargo REAL y acotado (1 USD con Claude, 300 s) con la sesión del CLI instalado.
 *              Sin esta bandera solo se usa el FIXTURE (tests/server/cli/fixtures/fake-agent.mjs).
 *
 * Todo vive en una carpeta temporal propia; nunca toca documents/ ni el servidor de :4573. Comprueba en cada caso:
 * código de salida, firma de los artefactos, hash de la entrada antes/después, inodo de la entrada sin cambios,
 * procesos (servidor, Chrome, agente) muertos y carpeta temporal del runtime borrada. Sale con 1 si algo falla.
 */
import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { blankDocument } from "../src/core/library/starter.ts";
import { sha256 } from "../src/server/cli/files.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const BIN = argv.includes("--bundle") ? join(ROOT, "build", "cli", "jav.mjs") : join(ROOT, "bin", "jav.mjs");
const REAL = flag("real");
if (REAL !== undefined && REAL !== "claude" && REAL !== "codex") throw new Error("--real claude|codex");
if (!existsSync(BIN)) throw new Error(`no existe ${BIN} (¿npx tsx scripts/build-cli.ts?)`);

const work = await mkdtemp(join(tmpdir(), "jav-clismoke-"));
const OUT = resolve(flag("out") ?? join(work, "evidence"));
await mkdir(OUT, { recursive: true });
const fakeBin = join(work, "fakebin");
await mkdir(fakeBin);
await copyFile(join(ROOT, "tests/server/cli/fixtures/fake-agent.mjs"), join(fakeBin, "claude"));
await chmod(join(fakeBin, "claude"), 0o755);

const doc = blankDocument("Smoke CLI");
doc.pages[0]!.children.push({
  id: "card",
  type: "frame",
  name: "Tarjeta",
  x: 0,
  y: 0,
  width: 320,
  height: 200,
  fill: "#2563EB",
  radius: 16,
  children: [{ id: "title", type: "text", name: "Título", x: 24, y: 24, text: "Hola CLI", fontSize: 32, fill: "#FFFFFF" }],
} as never);
const input = join(work, "in.jav");
await writeFile(input, JSON.stringify(doc, null, 2));
const inputStat = await stat(input);
const inputHash = sha256(await readFile(input));

const MAGIC: Record<string, string> = { png: "89504e470d0a1a0a", jpg: "ffd8ff", webp: "52494646", pdf: "255044462d", jav: "7b" };
const failures: string[] = [];
const evidence: Record<string, unknown>[] = [];
const alive = (pid: unknown) => {
  if (typeof pid !== "number" || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function jav(label: string, args: string[], expectCode: number, env: Record<string, string> = {}, live = false) {
  const tempsBefore = (await readdir(tmpdir())).filter((n) => n.startsWith("jav-cli-"));
  const t0 = Date.now();
  const r = await new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, [BIN, ...args, "--json"], {
      cwd: work,
      env: { ...process.env, ...(live ? {} : { PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}` }), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("exit", (code) => done({ code, stdout, stderr }));
  });
  const json = JSON.parse(r.stdout) as Record<string, any>;
  const artifacts: Record<string, string> = {};
  for (const a of [json.output, json.image].filter(Boolean)) {
    const bytes = await readFile(a.path);
    const ext = String(a.path).split(".").pop()!;
    artifacts[a.path] = `${bytes.subarray(0, 8).toString("hex")} · ${bytes.length} B · sha256 ${sha256(bytes)}`;
    if (!bytes.subarray(0, MAGIC[ext]!.length / 2).toString("hex").startsWith(MAGIC[ext]!)) failures.push(`${label}: firma de ${a.path}`);
    if (sha256(bytes) !== a.sha256) failures.push(`${label}: hash de ${a.path} no coincide con el JSON`);
  }
  await new Promise((r2) => setTimeout(r2, 300));
  const tempsAfter = (await readdir(tmpdir())).filter((n) => n.startsWith("jav-cli-") && !tempsBefore.includes(n));
  const pids = { server: json.runtime?.serverPid ?? null, chrome: json.runtime?.chromePid ?? null };
  const st = await stat(input);
  const row = {
    label,
    live: live ? `REAL (${REAL})` : "FIXTURE/sin agente",
    command: `node ${BIN} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")} --json`,
    exit: r.code,
    expected: expectCode,
    ms: Date.now() - t0,
    error: json.error ?? null,
    agent: json.agent ? { provider: json.agent.provider, model: json.agent.model, effort: json.agent.effort, status: json.agent.status, reply: json.agent.reply, tools: json.agent.tools, usage: json.agent.usage } : null,
    changed: json.document?.changed ?? null,
    warnings: json.warnings,
    artifacts,
    input: { sha256Before: inputHash, sha256After: sha256(await readFile(input)), inode: `${st.ino} (antes ${inputStat.ino})`, mtimeUnchanged: st.mtimeMs === inputStat.mtimeMs },
    processesAlive: { server: alive(pids.server), chrome: alive(pids.chrome) },
    cleanup: json.cleanup,
    runtimeTempLeft: tempsAfter,
    blocked: json.runtime ? { requests: json.runtime.blockedRequests, sink: json.runtime.blockedSink } : null,
  };
  evidence.push(row);
  const ok =
    r.code === expectCode &&
    row.input.sha256After === inputHash &&
    st.ino === inputStat.ino &&
    row.input.mtimeUnchanged &&
    !row.processesAlive.server &&
    !row.processesAlive.chrome &&
    tempsAfter.length === 0 &&
    (json.cleanup?.alive?.length ?? 0) === 0;
  if (!ok) failures.push(`${label}: ${JSON.stringify({ exit: r.code, expectCode, stderr: r.stderr.slice(-400) })}`);
  console.log(`${ok ? "✓" : "✗"} ${label} · exit ${r.code} · ${row.ms} ms`);
  return json;
}

await jav("solo imagen PNG", ["-i", input, "--image", join(OUT, "render.png"), "--offline-fonts"], 0);
await jav("solo imagen JPEG ×2", ["-i", input, "--image", join(OUT, "render.jpg"), "--scale", "2", "--offline-fonts"], 0);
await jav("solo imagen WebP", ["-i", input, "--image", join(OUT, "render.webp"), "--offline-fonts"], 0);
await jav("solo imagen PDF", ["-i", input, "--image", join(OUT, "render.pdf"), "--offline-fonts"], 0);
await jav("no pisa sin --force", ["-i", input, "--image", join(OUT, "render.png")], 4);
await jav("salida = entrada", ["-i", input, "-o", input, "--force"], 4);
await jav("FIXTURE agente + imagen", ["-i", input, "-o", join(OUT, "fixture.jav"), "--image", join(OUT, "fixture.png"), "-p", "añade una insignia", "--require-change", "--offline-fonts"], 0, { FAKE_AGENT_MODE: "edit" });
await jav("FIXTURE agente colgado → tiempo", ["-i", input, "-o", join(OUT, "timeout.jav"), "-p", "x", "--no-browser", "-t", "8"], 8, { FAKE_AGENT_MODE: "hang" });
if (REAL) {
  await jav(
    "agente REAL acotado",
    [
      "-i", input, "-o", join(OUT, "real.jav"), "--image", join(OUT, "real.png"),
      "-p", "Cambia el texto «Hola CLI» de la Tarjeta por «Hola desde jav» y el relleno de la Tarjeta a #16A34A. No cambies nada más.",
      "--provider", REAL, "--effort", "medium", ...(REAL === "claude" ? ["--model", "claude-sonnet-5-5", "--max-budget-usd", "1"] : ["--model", "gpt-6.1-sol"]),
      "-t", "300", "--require-change",
    ],
    0,
    {},
    true,
  );
}

await writeFile(join(OUT, "smoke-cli.json"), `${JSON.stringify({ bin: BIN, at: new Date().toISOString(), failures, evidence }, null, 2)}\n`);
console.log(`evidencia: ${join(OUT, "smoke-cli.json")}`);
if (!flag("out")) console.log("(la carpeta de evidencia es temporal; usa --out para conservarla)");
if (failures.length) {
  console.error(`\n${failures.length} fallos:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
// La entrada y el fixture siempre se borran; la evidencia solo si estaba dentro de la carpeta temporal.
if (!flag("out")) await rm(work, { recursive: true, force: true });
else await rm(work, { recursive: true, force: true }).catch(() => {});
