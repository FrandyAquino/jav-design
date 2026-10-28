import type { AgentSettings, ProviderCapabilities } from "../../core/agentSettings.ts";
import type { AgentProvider, AgentRole, ChatThread, ProviderInfo } from "../../core/chat.ts";
import type { Op } from "../../core/ops.ts";
import { applyDocumentDelta, type DocumentDelta } from "../../core/document-delta.ts";
import type { JavDocument, Variable } from "../../core/types.ts";
import { screenshot } from "./screenshot.ts";
import { useEditor, type ActivityEntry, type AgentPresence, type DocInfo } from "./store.ts";

type ServerMessage =
  | { type: "doc"; id: string; revision?: number; doc: JavDocument; documents: DocInfo[] }
  | { type: "doc:delta"; id: string; baseRevision: number; revision: number; delta: DocumentDelta; documents: DocInfo[] }
  | { type: "activity"; entry: ActivityEntry }
  | { type: "activity:history"; entries: ActivityEntry[] }
  | { type: "error"; message: string }
  | { type: "screenshot"; reqId: number; id: string; scale: number; context?: number }
  | { type: "agents"; providers: ProviderInfo[]; capabilities?: Record<AgentProvider, ProviderCapabilities>; threads: ChatThread[] }
  | { type: "agent:thread"; thread: ChatThread }
  | { type: "agent:removed"; id: string }
  | { type: "agent:started"; ref: string; threadId: string }
  | { type: "presence"; entry: Omit<AgentPresence, "at"> };

let socket: WebSocket | null = null;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let disconnect: (() => void) | undefined;
let captures: Promise<void> = Promise.resolve();
let pendingCaptures = 0;
let documentRevision: number | null = null;
let awaitingSnapshot = false;
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;

function requestSnapshot() {
  if (awaitingSnapshot) return;
  awaitingSnapshot = true;
  send({ type: "doc:resync" });
  const current = socket;
  snapshotTimer = setTimeout(() => {
    // A failed recovery must not leave a connected editor silently stuck on old data.
    if (awaitingSnapshot && current === socket) current?.close();
  }, 10_000);
}

function send(message: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export const sendOps = (ops: Op[], intent?: string) => send({ type: "ops", ops, intent });
export const updateNode = (id: string, props: Record<string, unknown>) => sendOps([{ op: "update", id, props }]);
export const undo = () => send({ type: "undo" });
export const redo = () => send({ type: "redo" });
export const openDocument = (id: string) => send({ type: "open", id });
export const createDocument = (name: string, template: string) => send({ type: "create", name, template });
export const importKit = (kit: string, includeDemo = true) => send({ type: "kit", kit, includeDemo });
export const setVariables = (variables: Record<string, Variable | null>) => send({ type: "variables", variables });
export const publishSelection = (ids: string[]) => send({ type: "selection", ids });

let pendingRef = "";
export function sendToAgent(input: {
  threadId: string | null;
  provider: AgentProvider;
  settings: AgentSettings;
  prompt: string;
  role: AgentRole;
  review: number;
  withSelection: boolean;
}) {
  pendingRef = Math.random().toString(36).slice(2);
  send({ type: "agent:send", ref: pendingRef, ...input, threadId: input.threadId ?? undefined });
}
export const stopAgent = (threadId: string) => send({ type: "agent:stop", threadId });
/** Aprueba (y ejecuta) o descarta el plan que propuso el agente. */
export const decidePlan = (threadId: string, approve: boolean, note = "") => send({ type: "agent:plan", threadId, approve, note });
export const removeThread = (threadId: string) => send({ type: "agent:remove", threadId });

export function showError(message: string) {
  useEditor.setState({ error: message });
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => useEditor.setState({ error: null }), 6000);
}

function onMessage(msg: ServerMessage, ws: WebSocket) {
  const state = useEditor.getState();
  switch (msg.type) {
    case "doc": {
      documentRevision = Number.isSafeInteger(msg.revision) ? msg.revision! : null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      const switched = msg.id !== state.docId;
      useEditor.setState({
        doc: msg.doc,
        docId: msg.id,
        documents: msg.documents,
        patches: {},
        ...(switched ? { selection: [], editingText: null, hover: null, flash: {}, presence: {}, fitRequest: state.fitRequest + 1 } : {}),
      });
      return;
    }
    case "doc:delta": {
      if (awaitingSnapshot) return;
      if (!state.doc || documentRevision === null || !Number.isSafeInteger(msg.baseRevision) || msg.id !== state.docId || msg.baseRevision !== documentRevision ||
        !Number.isSafeInteger(msg.revision) || msg.revision <= msg.baseRevision) {
        requestSnapshot();
        return;
      }
      try {
        const doc = applyDocumentDelta(state.doc, msg.delta);
        documentRevision = msg.revision;
        useEditor.setState({ doc, documents: msg.documents, patches: {} });
      } catch {
        requestSnapshot();
      }
      return;
    }
    case "activity:history":
      useEditor.setState({ activity: msg.entries });
      return;
    case "activity": {
      const flash = Object.fromEntries(Object.entries(state.flash).filter(([, f]) => f.until > Date.now()));
      if (msg.entry.agent !== "Tú") {
        const until = Date.now() + 2600;
        for (const id of msg.entry.nodeIds) flash[id] = { agent: msg.entry.agent, until };
      }
      useEditor.setState({ activity: [...state.activity, msg.entry].slice(-60), flash });
      return;
    }
    case "agents":
      useEditor.setState({
        providers: msg.providers,
        capabilities: msg.capabilities ?? null,
        threads: Object.fromEntries(msg.threads.map((t) => [t.id, t])),
      });
      return;
    case "agent:thread":
      useEditor.setState({ threads: { ...state.threads, [msg.thread.id]: msg.thread } });
      return;
    case "agent:removed": {
      const { [msg.id]: _, ...threads } = state.threads;
      useEditor.setState({ threads, activeThread: state.activeThread === msg.id ? null : state.activeThread });
      return;
    }
    case "agent:started":
      if (msg.ref === pendingRef) useEditor.setState({ activeThread: msg.threadId });
      return;
    case "presence":
      // Solo cuenta lo que pasa en el documento que tienes abierto.
      if (msg.entry.docId !== state.docId) return;
      useEditor.setState({ presence: {
        ...Object.fromEntries(Object.entries(state.presence).filter(([, p]) => Date.now() - p.at < 9000)),
        [msg.entry.agent]: { ...msg.entry, at: Date.now() },
      } });
      return;
    case "error":
      showError(msg.message);
      return;
    case "screenshot": {
      if (pendingCaptures >= 16) {
        ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: "hay demasiadas capturas pendientes" }));
        return;
      }
      const docId = state.docId;
      pendingCaptures++;
      // Large canvas captures allocate image buffers; never run several in parallel.
      captures = captures.then(async () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        try {
          if (useEditor.getState().docId !== docId) throw new Error("el documento cambió antes de la captura");
          const data = await screenshot(msg.id, msg.scale, msg.context);
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: true, data }));
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
      }).finally(() => { pendingCaptures--; });
      return;
    }
  }
}

export function connect() {
  disconnect?.();
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let current: WebSocket;
  const open = () => {
    if (stopped) return;
    const ws = new WebSocket(url);
    current = socket = ws;
    ws.onopen = () => {
      if (stopped || socket !== ws) return;
      documentRevision = null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      useEditor.setState({ connected: true });
      publishSelection(useEditor.getState().selection);
      send({ type: "doc:subscribe", protocol: 1 });
    };
    ws.onmessage = (event) => {
      if (stopped || socket !== ws) return;
      try { onMessage(JSON.parse(event.data as string) as ServerMessage, ws); }
      catch { showError("Respuesta inválida del servidor Jav"); }
    };
    ws.onclose = () => {
      if (stopped || socket !== ws) return;
      clearTimeout(snapshotTimer);
      useEditor.setState({ connected: false });
      retry = setTimeout(open, 1200);
    };
  };
  const dispose = () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(errorTimer);
    clearTimeout(snapshotTimer);
    current.onopen = current.onmessage = current.onclose = null;
    current.close();
    if (socket === current) {
      socket = null;
      useEditor.setState({ connected: false });
    }
  };
  open();
  disconnect = dispose;
  return dispose;
}

if (import.meta.hot) import.meta.hot.dispose(() => disconnect?.());
