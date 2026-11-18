import { randomUUID } from "node:crypto";
import { z } from "zod";
import { signatureOf } from "../../core/agents/signature.ts";
import { CodeLayerSchema, CODE_LIMITS, codeLayerRoots, codeLayerExpected, codeViewport, type CodeLayer } from "../../core/model/codeLayer.ts";
import { CodeInputSchema, CodeResultSchema, type CodeResult } from "../../core/model/codeRuntime.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { CodeRuntime, CodeExecution, CodeSnapshot } from "../code/types.ts";
import { validateGeneratedNodes } from "../code/runtime.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Guards } from "./guards.ts";
import type { Exclusive } from "./docLocks.ts";
import type { Rpc } from "./rpc.ts";
import { BATCH_GUARD } from "./batchGuard.ts";

/** Server-only lifecycle signal; never accepted from JSON/MCP arguments. */
export const CODE_ABORT = Symbol("code abort");
const paramsSchema = z.object({ docId: z.string().min(1).max(256), id: z.string().min(1).max(256) });
const runSchema = paramsSchema.extend({ keepAlive: z.boolean().optional() });
const sessionSchema = paramsSchema.extend({ sessionId: z.string().uuid(), action: z.enum(["input", "save", "stop", "capture"]), input: CodeInputSchema.optional() });
interface Session {
  docId: string; id: string; agent: string; token: string; revision: string; expected: string;
  width: number; height: number; kind: CodeLayer["kind"];
  controller: AbortController; execution?: CodeExecution; ownCommit: boolean; busy: boolean;
  close(): Promise<void>;
}

export function createCodeRpc(store: DocStore, runtime: CodeRuntime, batch: Rpc[string], guards: Guards, exclusive: Exclusive): Rpc {
  let session: Session | undefined;
  const authorize = async (p: Record<string, unknown>, docId: string) => {
    guards.refuseReadOnly(p);
    const agent = signatureOf(p);
    await guards.assertGroupDoc(agent, docId);
    if (guards.groupDocFor(agent) || guards.zoneFor(agent, docId)) throw new Error("code: los agentes de grupo no ejecutan código");
    return agent;
  };
  const verify = (s: Session, doc?: JavDocument) => {
    s.controller.signal.throwIfAborted();
    if (store.active !== s.docId || store.headRevision(s.docId) !== s.revision) throw new Error("code: el documento o revisión cambió; vuelve a ejecutar");
    if (doc) {
      const root = codeLayerRoots(doc).find(n => n.id === s.id);
      if (!root || codeLayerExpected(root) !== s.expected) throw new Error("code: la fuente cambió");
    }
  };
  const result = (s: Session, saved: boolean, snapshot?: CodeSnapshot, live = false): CodeResult => CodeResultSchema.parse({ docId: s.docId, id: s.id, kind: s.kind, width: s.width, height: s.height, saved, ...(snapshot ? { src: snapshot.src } : {}), ...(live ? { sessionId: s.token } : {}) });
  const save = async (s: Session, p: Record<string, unknown>, snapshot?: CodeSnapshot) => {
    verify(s);
    const doc = await store.get(s.docId);
    verify(s, doc);
    const root = codeLayerRoots(doc).find(n => n.id === s.id)!;
    const children = s.kind === "react"
      ? [{ type: "image", name: "Vista React", width: s.width, height: s.height, src: snapshot!.src }]
      : validateGeneratedNodes(s.execution!.nodes);
    // Replace preserves the root's exact identity/props and avoids the reserved parent:"root" token.
    const ops = [{ op: "replace", id: root.id, node: { ...root, children: [{
      type: "frame", name: s.kind === "react" ? "React · vista guardada" : "Código · resultado",
      absolute: true, x: 0, y: 0, width: s.width, height: s.height, children,
    }] } }];
    try {
      await batch({ docId: s.docId, agent: s.agent, ops, intent: "Guardar resultado de código", [BATCH_GUARD]: (current: JavDocument) => {
        guards.refuseReadOnly(p);
        if (guards.groupDocFor(s.agent) || guards.zoneFor(s.agent, s.docId)) throw new Error("code: grupo no permitido");
        verify(s, current);
        s.ownCommit = true;
      } });
      verify(s);
    } finally { s.ownCommit = false; }
  };
  return {
    async runCode(p) {
      guards.refuseReadOnly(p);
      const args = runSchema.parse(p);
      const agent = await authorize(p, args.docId);
      if (session) throw new Error("code: ya hay una ejecución activa");
      const controller = new AbortController();
      let closed: Promise<void> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const external = p[CODE_ABORT];
      const s: Session = { ...args, width: 1, height: 1, agent, token: randomUUID(), revision: "", expected: "", kind: "react", controller, ownCommit: false, busy: true,
        close() {
          if (closed) return closed;
          controller.abort(new Error("code: ejecución cancelada"));
          clearTimeout(timer);
          store.off("change", changed); store.off("active", changed);
          external?.removeEventListener("abort", cancel);
          closed = (async () => {
            try { await s.execution?.stop(); }
            finally { if (session === s) session = undefined; }
          })();
          return closed;
        },
      };
      const cancel = () => { void s.close().catch(() => {}); };
      const changed = (id: string) => {
        if (s.ownCommit && id === s.docId && store.active === s.docId) { s.ownCommit = false; s.revision = store.headRevision(s.docId); return; }
        if (store.active !== s.docId || store.headRevision(s.docId) !== s.revision) cancel();
      };
      session = s;
      external?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(cancel, CODE_LIMITS.sessionMs);
      try {
        if (external?.aborted) throw new Error("code: ejecución cancelada");
        const code = await exclusive(s.docId, async () => {
          await authorize(p, s.docId);
          controller.signal.throwIfAborted();
          const { doc, revision } = await store.getVersioned(s.docId);
          const root = codeLayerRoots(doc).find(n => n.id === s.id);
          if (!root?.code) throw new Error("code: selecciona un frame raíz con código");
          const parsed = CodeLayerSchema.parse(root.code);
          if (args.keepAlive && parsed.kind !== "react") throw new Error("code: solo React admite sesiones");
          Object.assign(s, codeViewport(root), { revision, expected: codeLayerExpected(root), kind: parsed.kind });
          verify(s);
          store.on("change", changed); store.on("active", changed);
          return cloneDocumentData(parsed);
        });
        s.execution = await runtime.start(code, { width: s.width, height: s.height }, controller.signal);
        verify(s);
        if (!args.keepAlive) await save(s, p, s.execution.snapshot);
        const reply = result(s, !args.keepAlive, s.execution.snapshot, args.keepAlive === true);
        s.busy = false;
        if (!args.keepAlive) await s.close();
        return reply;
      } catch (error) { await s.close(); await s.execution?.stop(); throw error; }
    },
    async codeSession(p) {
      const args = sessionSchema.parse(p), s = session;
      if (!s || s.token !== args.sessionId || s.agent !== signatureOf(p) || s.docId !== args.docId || s.id !== args.id) throw new Error("code: sesión desconocida o de otro propietario");
      // Owner may always release a stale session, even when permissions changed after execution.
      if (args.action === "stop") { await s.close(); return { ...result(s, false), stopped: true }; }
      if (s.busy) throw new Error("code: espera la operación anterior");
      s.busy = true;
      const external = p[CODE_ABORT];
      const cancel = () => { void s.close().catch(() => {}); };
      external?.addEventListener("abort", cancel, { once: true });
      try {
        if (external?.aborted) throw new Error("code: petición cancelada");
        await authorize(p, s.docId);
        verify(s, await store.get(s.docId));
        if (args.action === "input" && !args.input) throw new Error("code: falta input");
        const shot = args.action === "input" ? await s.execution!.input(args.input!) : await s.execution!.capture();
        verify(s);
        if (args.action === "save") await save(s, p, shot);
        return result(s, args.action === "save", shot, true);
      } catch (error) { await s.close(); throw error; }
      finally { external?.removeEventListener("abort", cancel); s.busy = false; }
    },
  };
}
