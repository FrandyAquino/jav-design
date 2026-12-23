import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentProvider, AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { profileView } from "../../../src/core/agents/apiProfiles.ts";
import { CRITERIA } from "../../../src/core/agents/critique.ts";
import { criticProviderFor, crossCriticSettings, otherFamily, parseSettings } from "../../../src/core/agents/settings.ts";
import { READ_TOOLS } from "../../../src/core/agents/tools.ts";
import { AgentRunner, type AgentRunnerOptions } from "../../../src/server/agents/runner.ts";
import { criticTurnPrompt, reviewPlan, reviewStep } from "../../../src/server/agents/reviewChain.ts";
import { restoreThread } from "../../../src/server/agents/history.ts";

const mcp = { command: "node", args: ["mcp.js"] };

interface Launched { role: AgentRole; provider: AgentProvider; bin: string; args: string[]; stdin: string }

class TestRunner extends AgentRunner {
  launched: Launched[] = [];
  protected override launch(thread: ChatThread, role: AgentRole, bin: string, args: string[], stdin: string, provider: AgentProvider = thread.provider) {
    this.launched.push({ role, provider, bin, args, stdin });
    thread.status = "running";
    // Aísla sesiones/proveedores; la adquisición de evidencia real se prueba en deliveryVerification y runner.
    thread.deliveryVerification = { status: "verified", reason: "Evidencia del fixture de sesiones", roots: [] };
  }
  async end(thread: ChatThread, text: string) {
    const last = this.launched.at(-1)!;
    thread.items.push({ id: thread.items.length + 1000, at: "", kind: "assistant", text, role: last.role });
    await this.closed(thread, last.role, 0, "");
    await new Promise((r) => setImmediate(r));
  }
}

async function withRunner(bins: AgentRunnerOptions["bins"], fn: (runner: TestRunner) => Promise<void>, api?: AgentRunnerOptions["api"]) {
  const dir = await mkdtemp(join(tmpdir(), "jav-cross-"));
  const runner = new TestRunner(dir, { port: 4573, mcp, bins, api, context: async () => ({ docId: "d1", docName: "App", selection: [] }) });
  try {
    await fn(runner);
  } finally {
    await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
}

const changes = "1. [alta] `cta` — botón de 30px → 44px\n```json\n" +
  JSON.stringify({ scores: Object.fromEntries(CRITERIA.map((c) => [c, 6])), findings: [{ severity: "alta", node: "cta", problem: "botón de 30px", fix: "44px" }], verdict: "CAMBIOS" }) +
  "\n```\nVEREDICTO: CAMBIOS";

const both = { claude: "/bin/claude-test", codex: "/bin/codex-test" };

test("criticProviderFor: otra familia por defecto si está instalada; `same` y API se quedan", () => {
  const all = () => true;
  assert.equal(criticProviderFor("claude", {}, all), "codex");
  assert.equal(criticProviderFor("codex", {}, all), "claude");
  assert.equal(criticProviderFor("claude", { criticProvider: "other" }, (p) => p !== "codex"), "claude", "sin la otra instalada, el mismo");
  assert.equal(criticProviderFor("claude", { criticProvider: "same" }, all), "claude");
  assert.equal(criticProviderFor("api", {}, all), "api");
  assert.equal(otherFamily("api"), null);
});

test("parseSettings: criticProvider se valida y solo se escribe si se eligió", () => {
  assert.equal(parseSettings("claude", {}).criticProvider, undefined);
  assert.equal(parseSettings("claude", { criticProvider: "same" }).criticProvider, "same");
  assert.equal(parseSettings("codex", { criticProvider: "other" }).criticProvider, "other");
  assert.throws(() => parseSettings("claude", { criticProvider: "codex" }), /crítico desconocido/);
});

test("crossCriticSettings: modelo y esfuerzo por defecto del Crítico, sin plan; presupuesto solo si lo admite", () => {
  const designer = parseSettings("claude", { model: "claude-sonnet-5-5", effort: "high", plan: true, budgetUsd: 1, permissions: { level: "documents", export: true } });
  const codex = crossCriticSettings("codex", designer);
  assert.equal(codex.model, "");
  assert.equal(codex.effort, null);
  assert.equal(codex.plan, false);
  assert.equal(codex.budgetUsd, null);
  const claude = crossCriticSettings("claude", { ...designer, budgetUsd: 2 });
  assert.equal(claude.model, "claude-opus-5-5");
  assert.equal(claude.budgetUsd, 2);
});

test("cadena: Claude diseña, Codex critica en solo lectura con su propia sesión; ronda 2 reanuda la de Codex", async () => {
  await withRunner(both, async (runner) => {
    const thread = await runner.send({ provider: "claude", prompt: "tarjeta", review: 2, settings: { model: "claude-sonnet-5-5", budgetUsd: 1 } });
    thread.sessions.designer = "claude-sess-1";
    assert.equal(runner.launched[0]!.provider, "claude");
    await runner.end(thread, "Hecho: `card`.");
    const critic = runner.launched.at(-1)!;
    assert.equal(critic.role, "critic");
    assert.equal(critic.provider, "codex");
    assert.equal(critic.bin, "/bin/codex-test");
    assert.equal(thread.criticProvider, "codex");
    // Mismos controles de un Codex de solo lectura: sandbox, sin config del usuario y solo READ_TOOLS.
    assert.deepEqual(critic.args.slice(0, 1), ["exec"]);
    assert.ok(critic.args.includes("--ignore-user-config"));
    assert.deepEqual(critic.args.slice(-3), ["-s", "read-only", "-"]);
    const enabled = critic.args.find((a) => a.startsWith("mcp_servers.jav-design.enabled_tools="))!;
    assert.deepEqual(JSON.parse(enabled.slice(enabled.indexOf("=") + 1)), [...READ_TOOLS]);
    assert.ok(!critic.args.includes("-m"), "modelo por defecto de Codex, no el de Claude");
    assert.ok(!critic.args.includes("claude-sess-1"), "nunca la sesión del diseñador");

    thread.sessions.critic = "codex-sess-1";
    await runner.end(thread, changes);
    const fix = runner.launched.at(-1)!;
    assert.equal(fix.role, "designer");
    assert.equal(fix.provider, "claude");
    assert.deepEqual(fix.args.slice(fix.args.indexOf("--resume"), fix.args.indexOf("--resume") + 2), ["--resume", "claude-sess-1"]);
    assert.ok(fix.args.includes("--max-budget-usd"));

    await runner.end(thread, "Corregido `cta`.");
    const second = runner.launched.at(-1)!;
    assert.equal(second.provider, "codex");
    assert.deepEqual(second.args.slice(0, 2), ["exec", "resume"]);
    assert.ok(second.args.includes('sandbox_mode="read-only"'));
    assert.equal(second.args.at(-2), "codex-sess-1");
    assert.match(second.stdin, /Hallazgos de tu ronda anterior/);
    assert.match(second.stdin, /"resolved"/);
    assert.match(second.stdin, /botón de 30px/);
  });
});

test("sin la otra familia instalada, el Crítico es del mismo proveedor; `same` también", async () => {
  await withRunner({ claude: "/bin/claude-test", codex: null }, async (runner) => {
    const thread = await runner.send({ provider: "claude", prompt: "x", review: 1 });
    await runner.end(thread, "Hecho.");
    const critic = runner.launched.at(-1)!;
    assert.equal(critic.provider, "claude");
    assert.equal(thread.criticProvider, undefined);
    assert.ok(critic.args.includes("--tools") && critic.args.includes("dontAsk"));
    const allowed = critic.args.slice(critic.args.indexOf("--allowedTools") + 1, critic.args.indexOf("--permission-mode"));
    assert.deepEqual(allowed, READ_TOOLS.map((t) => `mcp__jav-design__${t}`));
  });
  await withRunner(both, async (runner) => {
    const thread = await runner.send({ provider: "codex", prompt: "x", review: 1, settings: { criticProvider: "same" } });
    await runner.end(thread, "Hecho.");
    assert.equal(runner.launched.at(-1)!.provider, "codex");
  });
});

test("Codex: la disponibilidad del diseñador y las rondas delimitan los lanzamientos", async () => {
  for (const claude of [null, both.claude]) {
    await withRunner({ claude, codex: null }, async runner => {
      await assert.rejects(runner.send({ provider: "codex", prompt: "x", review: 1 }), /instalado|disponible/i);
      assert.deepEqual(runner.launched, []);
    });
    for (const criticProvider of [undefined, "same", "other"] as const) {
      for (const review of [0, 1]) {
        await withRunner({ claude, codex: both.codex }, async runner => {
          const thread = await runner.send({ provider: "codex", prompt: "x", settings: { criticProvider }, review });
          await runner.end(thread, "Hecho.");
          const critic = claude && criticProvider !== "same" ? "claude" : "codex";
          assert.deepEqual(runner.launched.map(t => [t.role, t.provider, t.bin]), [
            ["designer", "codex", both.codex],
            ...(review ? [["critic", critic, critic === "claude" ? both.claude : both.codex]] : []),
          ]);
          assert.equal(thread.settings?.criticProvider, criticProvider);
        });
      }
    }
  }
});

test("Codex reanudado con same descarta la sesión previa de Claude y vuelve a usar solo la de Codex", async () => {
  await withRunner(both, async runner => {
    const thread = await runner.send({ provider: "codex", prompt: "x", review: 1 });
    thread.sessions.designer = "codex-designer";
    await runner.end(thread, "Hecho.");
    thread.sessions.critic = "claude-critic";
    await runner.end(thread, "VEREDICTO: APROBADO");
    assert.equal(thread.criticProvider, "claude");
    runner.launched.length = 0;
    const next = { threadId: thread.id, provider: "codex", prompt: "y", review: 1, settings: { criticProvider: "same" } } as const;
    await runner.send(next);
    assert.ok(runner.launched[0]!.args.includes("codex-designer"));
    await runner.end(thread, "Hecho.");
    assert.equal(thread.sessions.critic, undefined);
    assert.equal(thread.criticProvider, undefined);
    assert.ok(!runner.launched[1]!.args.includes("resume"));
    thread.sessions.critic = "codex-critic";
    await runner.end(thread, "VEREDICTO: APROBADO");
    await runner.send(next);
    await runner.end(thread, "Hecho.");
    assert.equal(runner.launched.at(-1)!.args.at(-2), "codex-critic");
    assert.deepEqual(runner.launched.map(t => t.bin), Array(4).fill(both.codex));
  });
});

test("un perfil API llamado Codex conserva su destino en la crítica incluso con ambos CLI y other", async () => {
  const profile = profileView({
    id: "p-aaaaaaaaaa", label: "Codex", kind: "openai-compatible", model: "modelo", baseUrl: "http://127.0.0.1:11434/v1",
  }, false);
  const turns: [AgentRole, string][] = [];
  await withRunner(both, async runner => {
    const settled = once(runner, "settled", { signal: AbortSignal.timeout(3000) });
    await runner.send({ provider: "api", prompt: "x", settings: { model: profile.id, criticProvider: "other" }, review: 1 });
    await settled;
    assert.deepEqual(turns, [["designer", profile.id], ["critic", profile.id]]);
    assert.deepEqual(runner.launched, []);
  }, {
    profiles: () => [profile],
    resolveProfileId: id => id === profile.id ? id : null,
    forget: () => {},
    async run(input, emit) {
      turns.push([input.role, input.profileId]);
      emit({ type: "text", text: input.role === "critic" ? "VEREDICTO: APROBADO" : "Hecho" });
      emit({ type: "message_end" });
    },
  });
});

test("una sesión de Crítico de otro proveedor no se reanuda al cambiar de familia", async () => {
  await withRunner(both, async (runner) => {
    const thread = await runner.send({ provider: "codex", prompt: "x", review: 1, settings: { criticProvider: "same" } });
    thread.sessions.critic = "codex-critic";
    await runner.end(thread, "Hecho.");
    assert.equal(runner.launched.at(-1)!.args.at(-2), "codex-critic", "mismo proveedor: reanuda");
    await runner.end(thread, "VEREDICTO: APROBADO");
    // Otro encargo, ahora con Crítico de la otra familia: la sesión de Codex no se pasa a Claude.
    await runner.send({ threadId: thread.id, provider: "codex", prompt: "y", review: 1 });
    await runner.end(thread, "Hecho.");
    const critic = runner.launched.at(-1)!;
    assert.equal(critic.provider, "claude");
    assert.ok(!critic.args.includes("--resume"));
    assert.equal(thread.sessions.critic, undefined);
  });
});

test("restoreThread: criticProvider desconocido se descarta con su sesión; igual al hilo, sobra", () => {
  const base = (over: Partial<ChatThread>): ChatThread => ({ id: "t", provider: "claude", model: "", title: "x", status: "idle", items: [], sessions: { critic: "s" }, createdAt: "", updatedAt: "", ...over });
  const bad = restoreThread(base({ criticProvider: "evil" as AgentProvider }));
  assert.equal(bad.criticProvider, undefined);
  assert.equal(bad.sessions.critic, undefined);
  const same = restoreThread(base({ criticProvider: "claude" }));
  assert.equal(same.criticProvider, undefined);
  assert.equal(same.sessions.critic, "s");
  assert.equal(restoreThread(base({ criticProvider: "codex" })).criticProvider, "codex");
});

test("criticTurnPrompt: ronda 1 sin antes/después; ronda 2 con los hallazgos anteriores", () => {
  const ctx = { docId: "d1", docName: "App", selection: [] };
  const plan = reviewPlan("designer", "x", 2, [])!;
  const t: ChatThread = { id: "t", provider: "claude", model: "", title: "x", status: "running", items: [], sessions: {}, createdAt: "", updatedAt: "" };
  t.deliveryVerification = { status: "verified", reason: "Evidencia del fixture de prompts", roots: [] };
  reviewStep(t, plan, "designer");
  assert.doesNotMatch(criticTurnPrompt(ctx, plan, "", undefined), /ronda anterior/);
  t.items.push({ id: 1, at: "", kind: "assistant", text: changes, role: "critic" });
  assert.equal(reviewStep(t, plan, "critic").kind, "fix");
  reviewStep(t, plan, "designer");
  assert.equal(plan.round, 2);
  const text = criticTurnPrompt(ctx, plan, "", undefined);
  assert.match(text, /Hallazgos de tu ronda anterior/);
  assert.match(text, /#n resuelto\|sin resolver/);
});
