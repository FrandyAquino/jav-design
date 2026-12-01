/**
 * ¿Lo ejecuta una persona desde su terminal? Es una barrera de uso para que un agente no firme por
 * descuido, no una autenticación: quien controle la máquina con tu usuario puede imitar cualquiera de estas
 * señales. La firma de verdad es que solo una persona ve y teclea la confirmación.
 */
import { spawnSync } from "node:child_process";

/** Variables que dejan las shells de agentes (Claude Code, Codex). */
export const AGENT_ENV = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_THREAD_ID"] as const;

/** Línea de órdenes de un agente: el ejecutable `claude`/`codex` o un `node` que los corre. */
const AGENT_COMMAND_RE = /(?:^|[/\s])(?:claude|codex)(?:\s|$)|\bnode\b.*\b(?:claude|codex)\b/i;
/** Profundidad máxima de la cadena de padres (terminal → shell → `script` → npx → node…). */
export const MAX_ANCESTORS = 20;

export type ProcessInfo = { ppid: number; command: string };
export type ProcessLister = (pid: number) => ProcessInfo | null;

/** Padre y línea de órdenes de un proceso con `ps` (macOS y Linux). */
export const psLister: ProcessLister = (pid) => {
  const r = spawnSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 });
  const m = r.status === 0 ? /^\s*(\d+)\s+(.*)$/.exec(r.stdout.split("\n")[0] ?? "") : null;
  return m ? { ppid: Number(m[1]), command: m[2]!.trim() } : null;
};

/** Primer antecesor (desde el padre) que es un agente, o null. Un `script -q /dev/null` no rompe la cadena. */
export function agentAncestor(pid: number, list: ProcessLister, maxDepth = MAX_ANCESTORS): string | null {
  const seen = new Set<number>();
  // Sin poder leer el propio proceso no se sabe quién lo lanzó: falla en cerrado.
  const self = list(pid);
  if (!self) return "(procesos ilegibles)";
  let current: number | undefined = self.ppid;
  for (let depth = 0; current !== undefined && current > 1 && depth < maxDepth && !seen.has(current); depth++) {
    seen.add(current);
    const info = list(current);
    // Un eslabón ilegible antes de llegar a init podría ser justo el agente: falla en cerrado.
    if (!info) return "(antecesor ilegible)";
    if (AGENT_COMMAND_RE.test(info.command)) return info.command;
    current = info.ppid;
  }
  return null;
}

export type TerminalProbe = { stdinTTY: boolean; stdoutTTY: boolean; env: Record<string, string | undefined>; pid: number; list: ProcessLister };

/** TTY en ambos extremos, sin variables de agente y sin un agente entre los antecesores. */
export function isHumanTerminal(p: TerminalProbe): boolean {
  if (!p.stdinTTY || !p.stdoutTTY) return false;
  if (AGENT_ENV.some((k) => p.env[k])) return false;
  return agentAncestor(p.pid, p.list) === null;
}
