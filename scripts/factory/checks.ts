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
