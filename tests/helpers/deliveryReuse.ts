import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { agentLabel, type AgentProvider, type AgentRole, type ChatThread } from "../../src/core/agents/chat.ts";
import { AgentRunner } from "../../src/server/agents/runner.ts";
import { deliverySnapshot, type DeliveryRead } from "../../src/server/agents/deliveryVerification.ts";
import { push } from "../../src/server/agents/transcript.ts";
import { DELIVERY_CALL, DELIVERY_REPLAY, type DeliveryCall, type DeliveryMethod, type DeliveryReplay } from "../../src/server/api/deliveryCall.ts";
import { withDeliveryEvidence } from "../../src/server/api/deliveryEvidenceRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../src/server/api/rpc.ts";
import { EDITOR_CONTEXT, editorAgentContext, type EditorView } from "../../src/server/collaboration/context.ts";
import { AttachmentStore } from "../../src/server/storage/attachments.ts";
import { COMMITTED_EVENT, DocStore, type CommittedEvent } from "../../src/server/storage/documents.ts";

export const SHOT = { id: "hero", scale: 2, context: 0 };
export const AUDIT = { ids: ["hero"] };
export const APPROVED = "VEREDICTO: APROBADO";

function pngChunk(name: string, data: Buffer) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write(name, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

/** Raster y codificación PNG deterministas en Node; no usa Chrome, disco ni temporizadores artificiales. */
export function syntheticPng(width: number, height: number, paddingBytes = 0): string {
  const stride = width * 3 + 1;
  const raster = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = y * stride + 1 + x * 3;
    raster[offset] = (x + y) & 255;
    raster[offset + 1] = (x ^ y) & 255;
    raster[offset + 2] = (2 * x + y) & 255;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raster)), ...(paddingBytes ? [pngChunk("jaVa", Buffer.alloc(paddingBytes))] : []),
    pngChunk("IEND", Buffer.alloc(0))]).toString("base64");
}

export interface MockTurn {
  thread: ChatThread;
  role: AgentRole;
  agent: string;
  args: string[];
  call: DeliveryCall;
}

export async function deliveryFixture(opts: { rasterSize?: number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "jav-delivery-reuse-"));
  const store = new DocStore(dir);
  const attachments = new AttachmentStore(dir);
  await store.init();
  await store.activate(await store.create("Entrega", "blank"));
  const docId = store.active;
  const pageId = store.activePage(docId);
  const view: EditorView = { docId, pageId, windowId: "fixture-window", selection: [], generation: 1, home: false };
  const reads: DeliveryRead[] = [];
  const state = {
    physical: { screenshot: 0, auditDesign: 0 },
    connected: true,
    attest: true,
    png: undefined as string | undefined,
    fail: false,
    duringScreenshot: undefined as (() => Promise<void>) | undefined,
    duringAudit: undefined as (() => Promise<void>) | undefined,
  };
  const span = opts.rasterSize ?? 12;
  const bridge: EditorBridge = {
    connected: () => state.connected,
    request: async (_type, params) => {
      state.physical.screenshot++;
      await state.duringScreenshot?.();
      if (state.fail) throw new Error("Captura fallida");
      const width = Math.round(span * Number(params.scale)), height = width;
      return { data: state.png ?? syntheticPng(width, height), width, height, scale: params.scale, mimeType: "image/png",
        ...(state.attest ? { documentHash: params.documentHash, revision: params.revision } : {}) };
    },
  };
  class MockRunner extends AgentRunner {
    turns: MockTurn[] = [];
    private controllers = new Map<string, AbortController>();
    protected override launch(thread: ChatThread, role: AgentRole, _bin: string, args: string[], _stdin: string, _provider: AgentProvider, token?: string) {
      assert.ok(token);
      const controller = new AbortController();
      this.controllers.set(thread.id, controller);
      this.turns.push({ thread, role, agent: agentLabel(thread.agentName, role), args, call: { token, signal: controller.signal } });
    }
    protected override kill(threadId: string) {
      this.controllers.get(threadId)?.abort();
      return true;
    }
    override observeDeliveryRead(event: DeliveryRead) {
      reads.push(event);
      super.observeDeliveryRead(event);
    }
    async finish(turn: MockTurn, verdict?: string) {
      this.controllers.delete(turn.thread.id);
      if (verdict) push(turn.thread, { kind: "assistant", text: verdict, role: turn.role });
      await this.closed(turn.thread, turn.role, 0);
      return this.turns.at(-1)!;
    }
  }
  const runners: MockRunner[] = [];
  const newRunner = () => {
    const next = new MockRunner(dir, { workdir: join(dir, "agent"), port: 0, mcp: { command: "fixture", args: [] },
      bins: { codex: "fixture", claude: "fixture" }, deliveryTracking: true, context: scope => editorAgentContext(store, scope) });
    runners.push(next);
    return next;
  };
  let runner = newRunner();
  store.on(COMMITTED_EVENT, (event: CommittedEvent) => runner.observeDeliveryMutation({
    agent: event.agent, before: deliverySnapshot(event.docId, event.prev, ""),
    after: deliverySnapshot(event.docId, event.next, store.headRevision(event.docId)),
  }));
  const raw = createRpc(store, bridge, attachments, {
    editorContextOf: agent => runner.editorContextOf(agent),
    readOnlyOf: agent => runner.readOnlyOf(agent),
    proposalIdentityOf: agent => {
      if (agent !== "fixture-worker") throw new Error("El agente no es un trabajador vigente");
      return { key: "fixture-preview", signal: new AbortController().signal, target: { docId, pageId, frameId: "hero" },
        scope: { roots: ["hero"], components: [], variables: [], themes: false } };
    },
    proposalRenderer: async () => ({ data: syntheticPng(1, 1), width: 1, height: 1, limitations: [] }),
  });
  const physical: Rpc = { ...raw, async auditDesign(params) {
    const replay = (params as { [DELIVERY_REPLAY]?: DeliveryReplay })[DELIVERY_REPLAY];
    let reused = false;
    try {
      const input = { ...params, [DELIVERY_REPLAY]: () => {
        const result = replay?.();
        reused = result !== undefined;
        return result;
      } };
      const result = await raw.auditDesign!(input);
      if (!reused) await state.duringAudit?.();
      return result;
    } finally { if (!reused) state.physical.auditDesign++; }
  } };
  const makeRpc = (reuse: boolean) => withDeliveryEvidence(physical, {
    store, contextOf: agent => runner.editorContextOf(agent),
    viewOf: id => state.connected && id === view.windowId ? view : undefined,
    authorize: (agent, token, method) => {
      const access = runner.deliveryAccess(agent, token, method);
      return !reuse && access ? { ...access, mode: undefined } : access;
    },
  });
  const rpc = makeRpc(true), control = makeRpc(false);
  await raw.batch!({ ops: [
    { op: "insert", node: { type: "frame", id: "hero", width: span, height: span, fill: "#ffffff",
      children: [{ type: "text", id: "child", text: "Entrega", width: 10, height: 10, fontSize: 16, color: "#000000" }] } },
    { op: "insert", node: { type: "frame", id: "other", width: span, height: span } },
    { op: "addPage", name: "Otra página" },
  ] });
  const otherPage = (await store.get()).pages.find(page => page.id !== pageId)!.id;
  await raw.batch!({ ops: [{ op: "insert", page: otherPage, node: { type: "frame", id: "other-page", width: span, height: span } }] });
  const begin = async (input: { threadId?: string; review?: number; role?: AgentRole; provider?: "claude" | "codex" } = {}) => {
    await runner.send({ provider: input.provider ?? "codex", prompt: "Verifica el frame", review: 1,
      settings: { criticProvider: "same" }, ...input, [EDITOR_CONTEXT]: { docId, pageId, selection: [], windowId: view.windowId } });
    return runner.turns.at(-1)!;
  };
  const read = (turn: MockTurn, method: DeliveryMethod, args: Record<string, unknown>, target = rpc) => {
    const input = { agent: turn.agent, chat: true, [DELIVERY_CALL]: turn.call, ...args };
    return target[method]!(input);
  };
  return {
    store, attachments, raw, rpc, control, reads, state, view, docId, pageId, otherPage, begin, read,
    finish: (turn: MockTurn, verdict?: string) => runner.finish(turn, verdict),
    stop: (turn: MockTurn) => runner.stop(turn.thread.id),
    edit: async (agent: string, id = "hero", width = 123) => raw.batch!({ agent, docId,
      ops: [{ op: "update", id, props: { width } }] }),
    restart: async () => { await runner.save(); runner = newRunner(); await runner.init(); return runner; },
    close: async () => { try {
      for (const instance of runners) await instance.save();
      await store.flush();
    } finally { await rm(dir, { recursive: true, force: true }); } },
  };
}
