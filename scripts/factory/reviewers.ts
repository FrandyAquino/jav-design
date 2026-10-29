/**
 * Ejecuta a un revisor con su proveedor (claude o codex) y devuelve su informe y su coste.
 * Sin shell, prompt por stdin, grupo de procesos propio (se mata entero al cancelar o agotar el
 * tiempo). Si el proveedor no está instalado, falla explícitamente: nunca se sustituye por otro.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createReadStream, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, sep } from "node:path";
import { agentPrompt, claudeArgs, codexArgs, codexPrompt, parseClaudeOutput, parseCodexUsage, reviewPrompt, type Provider, type ReviewOutput, type ReviewTask } from "./providers.ts";
import { childEnv } from "./checks.ts";
import type { AgentInfo } from "./workspace.ts";

export const REVIEW_TIMEOUT_MS = 20 * 60_000;
const MAX_OUTPUT = 8 * 1024 * 1024;

/**
 * Mismo criterio que el chat del editor: el CLI instalado, no uno viejo de node_modules/.bin.
 * `testDir` (solo lo pasa el CLI cuando trabaja sobre un repositorio de prueba) fija un directorio
 * exclusivo de CLIs falsos: las pruebas nunca lanzan el claude/codex real.
 */
export function findBinary(name: string, testDir?: string): string | null {
  const dirs = testDir ? [testDir] : [...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of dirs) {
    if (!dir || dir.split(sep).includes("node_modules")) continue;
    const file = join(dir, name);
    // Un directorio o un archivo sin permiso de ejecución con ese nombre no tapa al CLI de verdad.
    try {
      if (statSync(file).isFile()) {
        accessSync(file, constants.X_OK);
        return file;
      }
    } catch {}
  }
  return null;
}

/** sha256 por streaming y memorizado por ruta, tamaño y fecha: el CLI de Claude pesa cientos de MB. */
const hashes = new Map<string, string>();
async function fileSha256(path: string): Promise<string> {
  const st = statSync(path);
  const key = `${path}\0${st.size}\0${st.mtimeMs}`;
  const cached = hashes.get(key);
  if (cached) return cached;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  const hex = hash.digest("hex");
  hashes.set(key, hex);
  return hex;
}

export type ResolvedBinary = { path: string; real: string; sha256: string };

/**
 * Binario del proveedor con su procedencia (ruta real y sha256, que se registran con la ejecución). Fuera
 * de las pruebas se rechaza uno dentro del repositorio o en un directorio temporal: ahí lo habría puesto
 * un agente para fingir un revisor. Quien controla tu PATH sigue pudiendo; queda a la vista en el registro.
 */
export async function resolveProvider(provider: Provider, root: string, testDir?: string): Promise<ResolvedBinary | { error: string }> {
  return resolveTool(provider, root, testDir, `${provider} no está instalado: el carril queda sin revisión (no se sustituye por otro proveedor).`);
}

/** Cualquier CLI que lanza la fábrica (revisores, gh), con las mismas defensas y su procedencia. */
export async function resolveTool(name: string, root: string, testDir?: string, missing = `No encuentro ${name}.`): Promise<ResolvedBinary | { error: string }> {
  const path = findBinary(name, testDir);
  if (!path) return { error: missing };
  const real = realpathSync(path);
  if (!testDir) {
    const suspicious = [realpathSync(root), realpathSync(tmpdir()), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
    if (suspicious.some((dir) => real === dir || real.startsWith(`${dir}/`))) return { error: `${name} resuelve a ${real}, dentro del repositorio o de un directorio temporal: no se lanza.` };
  }
  return { path, real, sha256: await fileSha256(real) };
}

/** Cada CLI recibe solo su propia autenticación: Codex (que tiene shell) no ve la clave de Anthropic y viceversa. */
const PROVIDER_AUTH: Record<Provider, RegExp> = {
  claude: /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|ANTHROPIC_MODEL|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX)$/,
  codex: /^(OPENAI_API_KEY|OPENAI_BASE_URL|CODEX_HOME)$/,
};
/** Credenciales de nube solo si Claude va por Bedrock o Vertex (si no, un revisor no tiene por qué verlas). */
const BEDROCK_AUTH = /^(AWS_REGION|AWS_DEFAULT_REGION|AWS_PROFILE|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AWS_BEARER_TOKEN_BEDROCK|ANTHROPIC_BEDROCK_BASE_URL)$/;
const VERTEX_AUTH = /^(GOOGLE_APPLICATION_CREDENTIALS|CLOUD_ML_REGION|ANTHROPIC_VERTEX_PROJECT_ID|ANTHROPIC_VERTEX_BASE_URL)$/;

/** Activada como la entienden los CLIs: `1` o `true`. `0` o `false` no pasan credenciales de nube. */
const enabled = (v: string | undefined) => /^(1|true)$/i.test(v ?? "");

/**
 * Entorno de los CLIs de revisión: el de las comprobaciones más lo que necesita su autenticación. Así un
 * revisor engañado no ve credenciales del entorno (AWS_*, GITHUB_TOKEN, SSH_AUTH_SOCK…). Los archivos
 * de ~ siguen legibles para Codex: su sandbox de solo lectura impide escribir y, por defecto, la red.
 */
export function reviewerEnv(provider: Provider): NodeJS.ProcessEnv {
  const env = childEnv();
  const cloud = provider === "claude" ? [enabled(process.env.CLAUDE_CODE_USE_BEDROCK) ? BEDROCK_AUTH : null, enabled(process.env.CLAUDE_CODE_USE_VERTEX) ? VERTEX_AUTH : null] : [];
  for (const [k, v] of Object.entries(process.env)) {
    if (PROVIDER_AUTH[provider].test(k) || cloud.some((re) => re?.test(k))) env[k] = v;
  }
  return env;
}

/** El confinamiento depende de `--restricted`: si el CLI instalado no lo tiene, no se lanza sin él. */
const restrictedChecked = new Map<string, boolean>();
export function claudeSupportsRestricted(bin: string): boolean {
  if (!restrictedChecked.has(bin)) {
    const help = spawnSync(bin, ["--help"], { encoding: "utf8", timeout: 20_000, env: reviewerEnv("claude") });
    // Como opción de la ayuda (al principio de línea), no una mención dentro de la descripción de otra.
    restrictedChecked.set(bin, /^\s*--restricted\b/m.test(`${help.stdout}${help.stderr}`));
  }
  return restrictedChecked.get(bin)!;
}

export type ReviewerResult = { ok: true; output: ReviewOutput } | { ok: false; error: string; usage?: Omit<ReviewOutput, "text"> };

export async function runReviewer(
  provider: Provider,
  task: ReviewTask,
  agent: AgentInfo,
  opts: { bin: string; model?: string; budgetUsd: number; signal: AbortSignal },
): Promise<ReviewerResult> {
  const { bin } = opts;
  if (provider === "claude" && !claudeSupportsRestricted(bin)) {
    return { ok: false, error: `tu claude (${bin}) no admite --restricted: actualízalo; sin él el revisor no queda confinado al repositorio y no se lanza.` };
  }
  const tmp = mkdtempSync(join(tmpdir(), "jav-factory-review-"));
  const lastMessage = join(tmp, "last.md");
  const args =
    provider === "claude"
      ? claudeArgs(task, { model: opts.model, budgetUsd: opts.budgetUsd, systemPrompt: agentPrompt(agent.body, agent.skills) })
      : codexArgs(task, { model: opts.model, lastMessageFile: lastMessage });
  const stdin = provider === "claude" ? reviewPrompt(task) : codexPrompt(task, agent.body, agent.skills);

  try {
    const { code, stdout, stderr, timedOut } = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
      const child = spawn(bin, args, { cwd: task.root, stdio: ["pipe", "pipe", "pipe"], detached: true, env: reviewerEnv(provider) });
      // Topes por flujo; de stdout se guarda la cola, que es donde claude deja el objeto `result`.
      let out = Buffer.alloc(0);
      const err: Buffer[] = [];
      let errSize = 0;
      child.stdout.on("data", (b: Buffer) => {
        out = Buffer.concat([out, b]);
        if (out.length > MAX_OUTPUT) out = out.subarray(out.length - MAX_OUTPUT);
      });
      child.stderr.on("data", (b: Buffer) => {
        if (errSize < 64 * 1024) err.push(b);
        errSize += b.length;
      });
      let timedOut = false;
      let hard: NodeJS.Timeout | undefined;
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, sig);
        } catch {}
      };
      const kill = () => {
        killGroup("SIGTERM");
        hard = setTimeout(() => killGroup("SIGKILL"), 5000);
        hard.unref();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, REVIEW_TIMEOUT_MS);
      opts.signal.addEventListener("abort", kill, { once: true });
      if (opts.signal.aborted) kill();
      let finished = false;
      const done = (c: number | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(hard);
        opts.signal.removeEventListener("abort", kill);
        resolve({ code: c, stdout: out.toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut });
      };
      child.on("error", (e) => {
        err.push(Buffer.from(String(e)));
        done(null);
      });
      child.on("close", done);
      // Un CLI que muere al arrancar cierra stdin: sin este manejador, el EPIPE tumbaría todo review-run.
      // El resultado lo deciden `close` y el código de salida.
      child.stdin.on("error", () => {});
      child.stdin.end(stdin);
    });

    const parsed = provider === "claude" ? parseClaudeOutput(stdout) : null;
    const usage = parsed ? { costUsd: parsed.costUsd, inputTokens: parsed.inputTokens, outputTokens: parsed.outputTokens, model: parsed.model } : provider === "codex" ? parseCodexUsage(stdout) : undefined;
    if (opts.signal.aborted) return { ok: false, error: "cancelado", usage };
    if (timedOut) return { ok: false, error: `tiempo agotado (${REVIEW_TIMEOUT_MS / 60_000} min)`, usage };
    if (provider === "claude") {
      if (!parsed?.text) {
        const auth = code !== 0 && !parsed ? " ¿Autenticación? El revisor recibe el entorno por lista blanca (README de la fábrica)." : "";
        return { ok: false, error: `claude terminó con código ${code} sin resultado legible.${auth} ${(stderr || stdout).slice(-400)}`, usage };
      }
      return { ok: true, output: parsed };
    }
    // Un Codex que cae a mitad puede dejar un mensaje parcial que termine en APROBADO: solo vale con código 0.
    if (code !== 0) return { ok: false, error: `codex terminó con código ${code}: ${stderr.slice(-400)}`, usage };
    const text = existsSync(lastMessage) ? readFileSync(lastMessage, "utf8") : "";
    if (!text.trim()) return { ok: false, error: `codex terminó con código ${code} sin mensaje final: ${stderr.slice(-400)}`, usage };
    return { ok: true, output: { text, ...parseCodexUsage(stdout), model: opts.model } };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
