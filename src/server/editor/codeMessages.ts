import type { WebSocket } from "ws";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { refOf } from "../../core/editorProtocol.ts";
import { CODE_LIMITS } from "../../core/model/codeLayer.ts";
import { CODE_ABORT } from "../api/codeRpc.ts";
import type { Rpc } from "../api/rpc.ts";

export function createCodeMessageHandler(rpc: Rpc) {
  type Owner = { controller: AbortController; docId: string; id: string; created: number };
  const owners = new WeakMap<WebSocket, Owner>();
  const watching = new WeakSet<WebSocket>();
  const release = (ws: WebSocket, owner: Owner) => {
    if (owners.get(ws) === owner) owners.delete(ws);
    owner.controller.abort(new Error("Ejecución de código cancelada"));
  };
  return async (ws: WebSocket, msg: Record<string, unknown>, rejected?: () => void) => {
    const previous = owners.get(ws);
    if (msg.type === "code:cancel") {
      if (previous && previous.docId === msg.docId && previous.id === msg.id) release(ws, previous);
      return;
    }
    const reply = (body: Record<string, unknown>) => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "code:result", ref: refOf(msg.ref), ...body }));
    };
    let owner: Owner | undefined;
    try {
      if (typeof msg.docId !== "string" || !msg.docId || typeof msg.id !== "string" || !msg.id) throw new Error("Código: indica documento y frame.");
      const identity = { docId: msg.docId, id: msg.id, agent: EDITOR_SIGNATURE };
      let result: unknown;
      if (msg.operation === "configure") {
        result = await rpc.batch!({ docId: msg.docId, agent: EDITOR_SIGNATURE, intent: "Editar código", ops: [{ op: "update", id: msg.id, expectedCodeLayer: msg.expected, props: { code: msg.code } }] });
      } else if (msg.operation === "run") {
        if (previous && Date.now() - previous.created <= CODE_LIMITS.sessionMs + CODE_LIMITS.operationMs) throw new Error("Detén la ejecución anterior antes de iniciar otra.");
        if (previous) release(ws, previous);
        owner = { ...identity, controller: new AbortController(), created: Date.now() };
        owners.set(ws, owner);
        if (!watching.has(ws)) {
          watching.add(ws);
          ws.once("close", () => { const active = owners.get(ws); if (active) release(ws, active); });
        }
        result = await rpc.runCode!({ ...identity, keepAlive: msg.keepAlive, [CODE_ABORT]: owner.controller.signal });
        if (!(result as { sessionId?: string })?.sessionId) release(ws, owner);
      } else if (msg.operation === "session") {
        result = await rpc.codeSession!({ ...identity, sessionId: msg.sessionId, action: msg.action, input: msg.input });
        if (msg.action === "stop" && previous && previous.docId === msg.docId && previous.id === msg.id) release(ws, previous);
      } else throw new Error("Acción de código desconocida.");
      reply({ ok: true, result });
    } catch (error) {
      rejected?.();
      if (owner) release(ws, owner);
      if (msg.operation === "session" && previous && previous.docId === msg.docId && previous.id === msg.id) release(ws, previous);
      reply({ ok: false, error: error instanceof Error ? error.message.slice(0, 500) : "No se pudo ejecutar el código." });
    }
  };
}
