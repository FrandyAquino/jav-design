import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { AgentRole, ChatThread } from "../../src/core/agents/chat.ts";
import { CRITERIA } from "../../src/core/agents/critique.ts";
import type { DesignAudit } from "../../src/core/agents/designAudit.ts";
import type { TextFitWarning } from "../../src/core/agents/designVariants.ts";
import { locate } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import type { Op } from "../../src/core/operations/ops.ts";
import { deliverySnapshot } from "../../src/server/agents/deliveryVerification.ts";
import { roleLabel } from "../../src/server/agents/prompts.ts";
import { AgentRunner } from "../../src/server/agents/runner.ts";
import { push } from "../../src/server/agents/transcript.ts";
import { withDeliveryEvidence } from "../../src/server/api/deliveryEvidenceRpc.ts";
import { createRpc, type EditorBridge } from "../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../src/server/storage/attachments.ts";
import { COMMITTED_EVENT, DocStore, type CommittedEvent } from "../../src/server/storage/documents.ts";

export const SHORT_BRIEF = "Crea «Mi perfil» en un frame de 1280×720 en la página activa: Datos personales, Cuenta, Preferencias y Privacidad. Usa fondo blanco y texto Inter oscuro de 16 px.";
export const REVIEW_DEFAULT = 1; // Preferencia predeterminada del editor en el issue #59.
const ROOT = "profile";
const SECTIONS = ["Datos personales", "Cuenta", "Preferencias", "Privacidad"];
const sectionIds = SECTIONS.map((_, index) => `section-${index + 1}`);

class ScriptedRunner extends AgentRunner {
  readonly roles: AgentRole[] = [];

  protected override launch(_thread: ChatThread, role: AgentRole) {
    this.roles.push(role);
  }

  async finish(thread: ChatThread, text: string) {
    const role = this.roles.at(-1)!;
    push(thread, { kind: "assistant", role, text });
    await this.closed(thread, role, 0);
  }
}

type DeliveryPolicy = "per-section" | "grouped";
interface Scenario {
  policy: DeliveryPolicy;
  review: number;
  rendererMs?: number;
  fixture?: "short" | "long" | "defects" | "missing-capture" | "missing-audit";
}

function screenOps(height: number, defects: boolean): Op[] {
  const root: JavNode = { type: "frame", id: ROOT, name: "Mi perfil", width: 1280, height: height * SECTIONS.length, fill: "#ffffff" };
  const sections = SECTIONS.map((name, index): Op => {
    const label: JavNode = {
      type: "text", id: `${sectionIds[index]}-text`, text: name, fontFamily: "Inter",
      color: "#172b4d", fontSize: 16, x: 24, y: 24, width: 240, height: 24,
    };
    if (defects && index === 1) Object.assign(label, { x: 1270, width: 30, text: "Actualiza tu correo electrónico" });
    if (defects && index === 2) label.color = "#eeeeee";
    if (defects && index === 3) label.color = "$perfil.texto.inexistente";
    return {
      op: "insert", parent: ROOT,
      node: { type: "frame", id: sectionIds[index], name, x: 0, y: index * height, width: 1280, height, clip: true, children: [label] },
    };
  });
  return [{ op: "insert", node: root }, ...sections];
}

const approvedCritique = "Revisé la pantalla completa.\n\n```json\n" + JSON.stringify({
  scores: Object.fromEntries(CRITERIA.map(key => [key, 8])),
  findings: [],
  verdict: "APROBADO",
}) + "\n```\nVEREDICTO: APROBADO";

/** El runner, el store y el RPC son reales. El CLI y la respuesta del renderer son dobles sin red ni procesos. */
export async function runDeliveryPolicy({ policy, review, rendererMs = 0, fixture = "short" }: Scenario) {
  const scratch = fileURLToPath(new URL("../../.factory/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, "delivery-policy-"));
  const store = new DocStore(dir);
  let runner: ScriptedRunner | undefined;
  try {
    await store.init();
    const docId = await store.create("Fixture de entrega", "blank");
    await store.activate(docId);
    const page = (await store.get(docId)).pages[0]!;
    const attachments = new AttachmentStore(dir);
    const agentRunner = new ScriptedRunner(dir, {
      deliveryTracking: true, port: 4573, mcp: { command: "fixture-mcp", args: [] },
      bins: { claude: null, codex: "fixture-codex" }, attachments,
      context: async () => ({ docId, docName: "Fixture de entrega", page, selection: [] }),
    });
    runner = agentRunner;
    let firstCommitAt: number | undefined;
    let commits = 0;
    store.on(COMMITTED_EVENT, (event: CommittedEvent) => {
      firstCommitAt ??= performance.now();
      commits++;
      const before = deliverySnapshot(event.docId, event.prev, "");
      const after = deliverySnapshot(event.docId, event.next, store.headRevision(event.docId));
      agentRunner.observeDeliveryMutation({ agent: event.agent, before: { docId: before.docId, roots: before.roots }, after });
    });

    const captures: { id: string; role: AgentRole; scale: number; waitMs: number }[] = [];
    let renders = 0;
    const bridge: EditorBridge = {
      connected: () => true,
      request: async (method, payload) => {
        assert.equal(method, "screenshot");
        const node = locate(await store.get(docId), String(payload.id))?.node;
        assert.ok(node && typeof node.width === "number" && typeof node.height === "number");
        const scale = Math.min(Number(payload.scale), Number(payload.maxSide) / Math.max(node.width, node.height));
        renders++;
        if (rendererMs) await delay(rendererMs);
        return { data: "fixture", width: Math.round(node.width * scale), height: Math.round(node.height * scale), scale,
          documentHash: payload.documentHash, revision: payload.revision };
      },
    };
    const raw = createRpc(store, bridge, attachments);
    const rpc = withDeliveryEvidence(raw, {
      store, contextOf: agent => agentRunner.editorContextOf(agent), observe: event => agentRunner.observeDeliveryRead(event),
    });
    const thread = await agentRunner.send({
      provider: "codex", agentNames: "Fixture", review, settings: { criticProvider: "same" },
      prompt: fixture === "long" ? SHORT_BRIEF.replace("1280×720", "1280×4096") : SHORT_BRIEF,
    });
    const params = (role: AgentRole) => ({ docId, page: page.id, agent: `${thread.agentName} · ${roleLabel(role)}` });

    let batches = 0;
    let audits = 0;
    const batch = async (ops: Op[]) => {
      batches++;
      await rpc.batch({ ...params("designer"), intent: "Mi perfil", ops });
    };
    const screenshot = async (id: string, role: AgentRole, context = 0) => {
      const start = performance.now();
      const shot = await rpc.screenshot({ ...params(role), id, context, scale: 2 }) as { scale: number };
      captures.push({ id, role, scale: shot.scale, waitMs: performance.now() - start });
      return shot.scale;
    };
    const audit = async (role: AgentRole) => {
      audits++;
      return await rpc.auditDesign({ ...params(role), ids: [ROOT] }) as DesignAudit;
    };
    const verify = async (role: AgentRole) => {
      if (fixture === "missing-capture") {
        await screenshot(sectionIds[0]!, role);
      } else {
        const scale = await screenshot(ROOT, role);
        // El doble solo modela el caso en que el cap de imagen vuelve ilegible el texto de 16 px.
        if (fixture === "long" && scale * 16 < 12) for (const id of sectionIds) await screenshot(id, role, 120);
      }
      if (fixture === "missing-audit" && role === "critic") return;
      return audit(role);
    };
    const textFit = async () => {
      const result = await rpc.getTextFit({ ...params("designer"), id: ROOT }) as { warnings: TextFitWarning[] };
      return result.warnings.map(warning => ({ id: warning.nodeId, status: warning.status }));
    };

    const ops = screenOps(fixture === "long" ? 1024 : 180, fixture === "defects");
    if (policy === "grouped") await batch(ops);
    else {
      for (let index = 1; index < ops.length; index++) {
        await batch(index === 1 ? ops.slice(0, 2) : [ops[index]!]);
        await screenshot(sectionIds[index - 1]!, "designer");
      }
    }
    let auditResult = await verify("designer");
    let defectCheck;
    if (fixture === "defects") {
      const before = { status: thread.deliveryVerification?.status, findings: auditResult?.findings, fit: await textFit() };
      await screenshot(sectionIds[1]!, "designer");
      await batch([
        { op: "update", id: `${sectionIds[1]}-text`, props: { x: 24, width: 320 } },
        { op: "update", id: `${sectionIds[2]}-text`, props: { color: "#172b4d" } },
        { op: "update", id: `${sectionIds[3]}-text`, props: { color: "#172b4d" } },
      ]);
      const afterCommit = thread.deliveryVerification?.roots.find(root => root.rootId === ROOT);
      await screenshot(ROOT, "designer");
      const afterCapture = thread.deliveryVerification?.status;
      auditResult = await audit("designer");
      defectCheck = { before, afterCommit, afterCapture, after: { findings: auditResult.findings, fit: await textFit() } };
    }

    await agentRunner.finish(thread, "Creé Mi perfil (`profile`).");
    if (review > 0) {
      assert.equal(agentRunner.roles.at(-1), "critic");
      await rpc.getNodes({ ...params("critic"), ids: [ROOT] });
      await verify("critic");
      await agentRunner.finish(thread, approvedCritique);
    }
    assert.equal(thread.status, "idle");
    assert.ok(firstCommitAt !== undefined);
    const firstCommitToDeliveryMs = performance.now() - firstCommitAt;
    const root = locate(await store.get(docId), ROOT)?.node;
    assert.ok(root);
    return {
      root, evidence: thread.deliveryVerification, turnVerification: thread.turnDiagnostics?.map(turn => turn.verification),
      roles: agentRunner.roles, approved: thread.items.some(item => item.text === "El Crítico aprobó el diseño"),
      unverifiedReview: thread.items.find(item => item.text.startsWith("Revisión sin certificar:"))?.text,
      defectCheck, captures, renders, audits, batches, commits, firstCommitToDeliveryMs,
      captureWaitMs: captures.reduce((total, shot) => total + shot.waitMs, 0),
    };
  } finally {
    try { await runner?.save(); }
    finally {
      try { await store.flush(); }
      finally { await rm(dir, { recursive: true, force: true }); }
    }
  }
}
