import { toPng } from "html-to-image";
import type { AgentSettings, ProviderCapabilities } from "../../core/agentSettings.ts";
import type { AgentProvider, AgentRole, ChatThread, ProviderInfo } from "../../core/chat.ts";
import type { Op } from "../../core/ops.ts";
import type { JavDocument, Variable } from "../../core/types.ts";
import { useEditor, type ActivityEntry, type DocInfo } from "./store.ts";

type ServerMessage =
  | { type: "doc"; id: string; doc: JavDocument; documents: DocInfo[] }
  | { type: "activity"; entry: ActivityEntry }
  | { type: "activity:history"; entries: ActivityEntry[] }
  | { type: "error"; message: string }
  | { type: "screenshot"; reqId: number; id: string; scale: number }
  | { type: "agents"; providers: ProviderInfo[]; capabilities?: Record<AgentProvider, ProviderCapabilities>; threads: ChatThread[] }
  | { type: "agent:thread"; thread: ChatThread }
  | { type: "agent:removed"; id: string }
  | { type: "agent:started"; ref: string; threadId: string };

let socket: WebSocket | null = null;
let errorTimer: ReturnType<typeof setTimeout> | undefined;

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

async function screenshot(id: string, scale: number) {
  const el = document.querySelector<HTMLElement>(`[data-jav-world] [data-jav-id="${CSS.escape(id)}"]`);
  if (!el) throw new Error(`el nodo "${id}" no está renderizado en el editor`);
  await document.fonts.ready;
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  // Se captura una copia fuera de pantalla en el origen: el original depende de su
  // posición en el canvas y del layout del padre (fill), así que se fija el tamaño medido.
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
  const clone = el.cloneNode(true) as HTMLElement;
  Object.assign(clone.style, { position: "relative", left: "0", top: "0", margin: "0", width: `${width}px`, height: `${height}px`, flex: "none" });
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    const url = await toPng(clone, { pixelRatio: scale, width, height, cacheBust: true });
    return { data: url.slice(url.indexOf(",") + 1), width: Math.round(width * scale), height: Math.round(height * scale) };
  } finally {
    host.remove();
  }
}

function onMessage(msg: ServerMessage) {
  const state = useEditor.getState();
  switch (msg.type) {
    case "doc": {
      const switched = msg.id !== state.docId;
      useEditor.setState({
        doc: msg.doc,
        docId: msg.id,
        documents: msg.documents,
        patches: {},
        ...(switched ? { selection: [], editingText: null, hover: null, fitRequest: state.fitRequest + 1 } : {}),
      });
      return;
    }
    case "activity:history":
      useEditor.setState({ activity: msg.entries });
      return;
    case "activity": {
      const flash = { ...state.flash };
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
    case "error":
      showError(msg.message);
      return;
    case "screenshot":
      screenshot(msg.id, msg.scale)
        .then((data) => send({ type: "result", reqId: msg.reqId, ok: true, data }))
        .catch((err: unknown) =>
          send({ type: "result", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return;
  }
}

export function connect() {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  const ws = new WebSocket(url);
  socket = ws;
  ws.onopen = () => useEditor.setState({ connected: true });
  ws.onmessage = (event) => onMessage(JSON.parse(event.data as string) as ServerMessage);
  ws.onclose = () => {
    useEditor.setState({ connected: false });
    if (socket === ws) setTimeout(connect, 1200);
  };
}
