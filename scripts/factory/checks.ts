/**
 * Ejecuta las comprobaciones del catálogo y produce recibos auténticos (código de salida + log).
 * Un recibo solo vale para el candidato que se midió: si el árbol cambia durante la ejecución, el
 * recibo queda `invalid`. Sin shell; cancelable con AbortSignal (mata el proceso hijo).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { redact } from "./findings.ts";
import type { Receipt } from "./model.ts";
import type { CheckName } from "./policy.ts";
import { jobDir } from "./store.ts";
import { candidate as currentCandidate } from "./workspace.ts";

export const CHECK_TIMEOUT_MS = 15 * 60_000;
const MAX_LOG = 2 * 1024 * 1024;

function command(name: CheckName, shotsDir: string): [string, string[]] {
  switch (name) {
    case "typecheck":
      return ["npm", ["run", "typecheck"]];
    case "test":
      return ["npm", ["test"]];
    case "build":
      return ["npm", ["run", "build"]];
    case "ui-shots":
      return ["npx", ["tsx", "scripts/ui-shots.ts", "--no-build", "--out", shotsDir]];
  }
}

/** Entorno de las comprobaciones sin credenciales: las pruebas no las necesitan y así no acaban en un log. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { FORCE_COLOR: "0" };
  for (const [k, v] of Object.entries(process.env)) if (!/TOKEN|SECRET|PASSWORD|API_KEY|_KEY$|CREDENTIAL/i.test(k)) env[k] = v;
  env.FORCE_COLOR = "0";
  return env;
}

export async function runCheck(root: string, jobId: string, name: CheckName, signal: AbortSignal): Promise<Receipt> {
  const cand = currentCandidate(root);
  const dir = jobDir(root, jobId);
  const logs = join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const shotsDir = join(dir, "shots", cand.replace("+", "-"));
  const [bin, args] = command(name, shotsDir);
  const started = Date.now();
  const chunks: Buffer[] = [];
  let size = 0;

  const exitCode = await new Promise<number | null>((resolve) => {
    if (signal.aborted) return resolve(null);
    // Grupo de procesos propio (detached) para matar también a los nietos (vite, node, Chrome).
    const child = spawn(bin, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: childEnv(), detached: true });
    const collect = (b: Buffer) => {
      if (size < MAX_LOG) chunks.push(b);
      size += b.length;
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const killGroup = (sig: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {}
    };
    let hard: NodeJS.Timeout | undefined;
    const kill = () => {
      killGroup("SIGTERM");
      hard = setTimeout(() => killGroup("SIGKILL"), 5000);
      hard.unref();
    };
    const timer = setTimeout(kill, CHECK_TIMEOUT_MS);
    signal.addEventListener("abort", kill, { once: true });
    child.on("error", (err) => {
      collect(Buffer.from(String(err)));
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      // Sin SIGKILL tardío: el pgid podría ser ya de otro proceso.
      clearTimeout(timer);
      clearTimeout(hard);
      signal.removeEventListener("abort", kill);
      resolve(code);
    });
  });

  const durationMs = Date.now() - started;
  let text = redact(Buffer.concat(chunks).toString("utf8"));
  if (size > MAX_LOG) text += `\n[… ${size - MAX_LOG} bytes omitidos]\n`;
  const logPath = join(logs, `${name}-${cand.replace("+", "-")}-${started}.log`);
  writeFileSync(logPath, `$ ${bin} ${args.map((a) => (a.startsWith(root) ? relative(root, a) : a)).join(" ")}\n\n${text}`);
  const logSha256 = createHash("sha256").update(text).digest("hex");

  const after = currentCandidate(root);
  const base = { name, exitCode, candidate: cand, durationMs, log: relative(root, logPath), logSha256 };
  if (signal.aborted) return { ...base, status: "cancelled", reason: "cancelado" };
  if (after !== cand) return { ...base, status: "invalid", reason: `el árbol cambió durante la comprobación (${cand} → ${after})` };
  if (exitCode === null && durationMs >= CHECK_TIMEOUT_MS) return { ...base, status: "failed", reason: "tiempo agotado" };
  return { ...base, status: exitCode === 0 ? "passed" : "failed" };
}
