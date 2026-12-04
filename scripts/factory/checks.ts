/**
 * Ejecuta las comprobaciones del catálogo y produce recibos auténticos (código de salida + log).
 * Un recibo solo vale para el candidato que se midió: si el árbol cambia durante la ejecución, el
 * recibo queda `invalid`. Sin shell; cancelable con AbortSignal (mata el proceso hijo).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { redact } from "./findings.ts";
import type { Receipt } from "./model.ts";
import type { CheckName } from "./policy.ts";
import { sandboxed } from "./sandbox.ts";
import { jobDir } from "./store.ts";
import { candidate as currentCandidate } from "./workspace.ts";

export const CHECK_TIMEOUT_MS = 15 * 60_000;
// ui-shots recorre todos los estados con Chrome real: la spec 020 (vectores) la llevó a ≈ 27 min y las 021–022
// (agentes, variantes, chat) añaden ≈ 15 min más; el resto de comprobaciones sigue con 15 min.
export const UI_SHOTS_TIMEOUT_MS = 75 * 60_000;
const timeoutOf = (name: string) => (name === "ui-shots" ? UI_SHOTS_TIMEOUT_MS : CHECK_TIMEOUT_MS);
const MAX_LOG = 2 * 1024 * 1024;

function shotsPortArgs(): string[] {
  const port = process.env.JAV_FACTORY_SHOTS_PORT;
  return port && /^\d{4,5}$/.test(port) ? ["--port", port] : [];
}

export function command(name: CheckName, shotsDir: string, testFiles?: readonly string[]): [string, string[]] {
  switch (name) {
    case "typecheck":
      return ["npm", ["run", "typecheck"]];
    case "test":
      // Modo rápido: solo las pruebas espejo de los archivos tocados.
      // Una lista vacía no puede acabar en `tsx --test` sin archivos: cae a la suite completa.
      return testFiles?.length ? ["npx", ["tsx", "--test", ...testFiles]] : ["npm", ["test"]];
    case "build":
      return ["npm", ["run", "build"]];
    case "ui-shots":
      // Compila su propio dist (sin --no-build): no ejecuta en Chrome, fuera del sandbox, un dist que dejó otra
      // comprobación y que la huella del candidato no ve (está ignorado por git).
      // JAV_FACTORY_SHOTS_PORT: varios worktrees comprobando a la vez chocarían en el 4590 por defecto.
      return ["npx", ["tsx", "scripts/ui-shots.ts", "--out", shotsDir, ...shotsPortArgs()]];
  }
}

/**
 * Entorno de las comprobaciones por lista blanca: lo que necesitan node, npm, tsx y Chrome, nada más.
 * Evita que credenciales del entorno (SSH_AUTH_SOCK, AWS_*, DATABASE_URL…) acaben en un log. No es un
 * sandbox: los archivos de ~ siguen al alcance del código que se prueba.
 */
const ENV_ALLOW = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TEMP|TMP|LANG|LC_[A-Z]+|TERM|TZ|DISPLAY|NODE_[A-Z_]+|npm_config_[a-z_]+|NPM_CONFIG_[A-Z_]+|(HTTPS?|NO|ALL)_PROXY|(https?|no|all)_proxy|CHROME_PATH|PUPPETEER_[A-Z_]+|PLAYWRIGHT_[A-Z_]+|SSL_CERT_FILE|SSL_CERT_DIR|COLORTERM|JAV_[A-Z_]+|XDG_[A-Z_]+|CI|__CF_USER_TEXT_ENCODING)$/;

export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (ENV_ALLOW.test(k) && !/TOKEN|SECRET|PASSWORD|AUTH|API_KEY/i.test(k)) env[k] = v;
  env.FORCE_COLOR = "0";
  // Las marcas internas de la fábrica no se heredan del entorno de quien la lanza.
  for (const k of Object.keys(env)) if (k.startsWith("JAV_FACTORY_")) delete env[k];
  return env;
}

export async function runCheck(root: string, jobId: string, name: CheckName, signal: AbortSignal, opts: { sandbox?: boolean; testFiles?: readonly string[] } = {}): Promise<Receipt> {
  // Temporal propio de esta comprobación (TMPDIR y caché de npm dentro del sandbox); se borra al terminar.
  const tmp = mkdtempSync(join(tmpdir(), "jav-factory-check-"));
  try {
    return await runCheckIn(root, jobId, name, signal, opts, tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function runCheckIn(root: string, jobId: string, name: CheckName, signal: AbortSignal, opts: { sandbox?: boolean; testFiles?: readonly string[] }, tmp: string): Promise<Receipt> {
  const cand = currentCandidate(root);
  const dir = jobDir(root, jobId);
  const logs = join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const shotsDir = join(dir, "shots", cand.replace("+", "-"));
  const [cmdBin, cmdArgs] = command(name, shotsDir, opts.testFiles);
  // ui-shots lanza Chrome, que no arranca dentro de sandbox-exec: va sin él y el recibo lo declara.
  let run;
  try {
    run = sandboxed(cmdBin, cmdArgs, {
      root,
      tmp,
      want: opts.sandbox !== false && name !== "ui-shots",
      reason: opts.sandbox === false ? "desactivado con --no-sandbox por una persona" : "Chrome no arranca dentro de sandbox-exec",
    });
  } catch (err) {
    // Una ruta que el perfil no admite: recibo inválido con el motivo, no una excepción a mitad de `check`.
    return { name, status: "invalid", exitCode: null, candidate: cand, durationMs: 0, log: "", logSha256: "", reason: err instanceof Error ? err.message : String(err), sandbox: "none" };
  }
  const started = Date.now();
  const chunks: Buffer[] = [];
  let size = 0;

  const exitCode = await new Promise<number | null>((resolve) => {
    if (signal.aborted) return resolve(null);
    // Grupo de procesos propio (detached) para matar también a los nietos (vite, node, Chrome).
    const child = spawn(run.bin, run.args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...childEnv(), ...run.env }, detached: true });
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
    const timer = setTimeout(kill, timeoutOf(name));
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
  // La cabecera muestra el comando real y el modo de sandbox (el perfil, largo, no va en el log).
  writeFileSync(logPath, `$ ${cmdBin} ${cmdArgs.map((a) => (a.startsWith(root) ? relative(root, a) : a)).join(" ")}   [sandbox: ${run.mode}]\n\n${text}`);
  const logSha256 = createHash("sha256").update(text).digest("hex");

  const after = currentCandidate(root);
  const base = { name, exitCode, candidate: cand, durationMs, log: relative(root, logPath), logSha256, sandbox: run.mode, ...(run.reason ? { sandboxReason: run.reason } : {}), ...(run.note && name === "test" ? { sandboxNote: run.note } : {}) };
  if (signal.aborted) return { ...base, status: "cancelled", reason: "cancelado" };
  if (after !== cand) return { ...base, status: "invalid", reason: `el árbol cambió durante la comprobación (${cand} → ${after})` };
  if (exitCode === null && durationMs >= timeoutOf(name)) return { ...base, status: "failed", reason: "tiempo agotado" };
  return { ...base, status: exitCode === 0 ? "passed" : "failed" };
}
