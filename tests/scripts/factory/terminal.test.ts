import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAncestor, isHumanTerminal, type ProcessInfo, type ProcessLister } from "../../../scripts/factory/terminal.ts";

/** Árbol de procesos falso: pid → [ppid, línea de órdenes]. */
const tree = (rows: Record<number, [number, string]>): ProcessLister => (pid) => {
  const row = rows[pid];
  return row ? ({ ppid: row[0], command: row[1] } satisfies ProcessInfo) : null;
};
const probe = (list: ProcessLister, env: Record<string, string | undefined> = {}) => ({ stdinTTY: true, stdoutTTY: true, env, pid: 50, list });

const HUMAN = tree({ 50: [40, "node --import tsx scripts/factory.ts approve j delivery"], 40: [30, "npm exec tsx scripts/factory.ts"], 30: [20, "-zsh"], 20: [1, "/Applications/Ghostty.app/Contents/MacOS/ghostty"] });

test("una terminal de persona sin agentes entre los padres firma", () => {
  assert.equal(agentAncestor(50, HUMAN), null);
  assert.equal(isHumanTerminal(probe(HUMAN)), true);
});

test("script + env -u no esconde a Claude Code ni a Codex entre los antecesores", () => {
  const viaScript = tree({ 50: [45, "node scripts/factory.ts approve"], 45: [44, "env -u CLAUDECODE npx tsx scripts/factory.ts approve"], 44: [43, "script -q /dev/null env -u CLAUDECODE npx tsx"], 43: [42, "/bin/zsh -c …"], 42: [20, "/Users/ana/.local/bin/claude --model opus"], 20: [1, "ghostty"] });
  assert.match(agentAncestor(50, viaScript)!, /claude/);
  assert.equal(isHumanTerminal(probe(viaScript)), false);
  const nodeCodex = tree({ 50: [42, "node scripts/factory.ts"], 42: [1, "node /opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js exec"] });
  assert.equal(isHumanTerminal(probe(nodeCodex)), false);
});

test("sin TTY, con variables de agente o con procesos ilegibles no es una persona; la cadena está acotada", () => {
  assert.equal(isHumanTerminal({ ...probe(HUMAN), stdinTTY: false }), false);
  assert.equal(isHumanTerminal(probe(HUMAN, { CODEX_THREAD_ID: "t" })), false);
  assert.equal(isHumanTerminal(probe(tree({}))), false);
  // Un ciclo o una cadena larguísima no cuelgan; el agente más allá del tope no se ve (barrera, no autenticación).
  assert.equal(agentAncestor(50, tree({ 50: [60, "a"], 60: [50, "b"] })), null);
  const long: Record<number, [number, string]> = { 50: [100, "node"] };
  for (let i = 100; i < 140; i++) long[i] = [i + 1, "sh"];
  long[140] = [1, "claude"];
  assert.equal(agentAncestor(50, tree(long)), null);
  // Rutas con `.claude` o carpetas de notas no son el ejecutable del agente.
  assert.equal(agentAncestor(50, tree({ 50: [40, "node"], 40: [1, "vim /Users/ana/.claude/settings.json"] })), null);
});

test("un antecesor intermedio ilegible falla en cerrado", () => {
  // 40 no aparece: la cadena se corta antes de llegar a pid ≤ 1.
  const broken = tree({ 50: [45, "node scripts/factory.ts approve"], 45: [40, "npx tsx scripts/factory.ts"] });
  assert.notEqual(agentAncestor(50, broken), null);
  assert.equal(isHumanTerminal(probe(broken)), false);
});
