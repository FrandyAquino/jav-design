import { CodeResultSchema, type CodeInput } from "../../core/model/codeRuntime.ts";
import { useCodeSession } from "../state/codeSession.ts";
import { useEditor } from "../state/store.ts";
import { cancelCode, requestCode } from "./net.ts";

let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let unsubscribe: (() => void) | undefined;
let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
let starting = false;
let stopping: Promise<void> = Promise.resolve();
let saveGeneration: number | null = null;

export async function stopCode(): Promise<void> {
  generation++;
  clearTimeout(timer);
  unsubscribe?.(); unsubscribe = undefined;
  const { session, pending } = useCodeSession.getState();
  useCodeSession.setState({ session: null, pending: null, busy: false });
  if (session?.sessionId) {
    const close = requestCode("session", { docId: session.docId, id: session.id, sessionId: session.sessionId, action: "stop" }).catch(() => {});
    stopping = Promise.all([stopping, close]).then(() => {});
  } else if (pending) cancelCode(pending.docId, pending.id);
  await stopping;
}

export async function runCode(id: string, keepAlive: boolean): Promise<void> {
  if (starting || useCodeSession.getState().pending) return;
  const origin = useEditor.getState();
  if (origin.selection.length !== 1 || origin.selection[0] !== id) return;
  starting = true;
  const closing = stopCode();
  const { docId, pageId } = origin;
  const token = ++generation;
  useCodeSession.setState({ pending: { docId, id }, error: null, busy: true });
  unsubscribe = useEditor.subscribe(state => {
    if (state.docId !== docId || state.pageId !== pageId || state.selection.length !== 1 || state.selection[0] !== id || !state.connected) void stopCode();
  });
  try {
    await closing;
    if (token !== generation) return;
    if (useEditor.getState().doc !== origin.doc) throw new Error("El documento cambió mientras se detenía la ejecución. Vuelve a ejecutar.");
    const result = CodeResultSchema.parse(await requestCode("run", { docId, id, keepAlive }));
    if (token !== generation) {
      if (result.sessionId) await requestCode("session", { docId, id, sessionId: result.sessionId, action: "stop" }).catch(() => {});
      return;
    }
    if (result.docId !== docId || result.id !== id) throw new Error("La respuesta pertenece a otro frame.");
    useCodeSession.setState({ pending: null, busy: false, session: result.sessionId ? result : null });
    if (result.sessionId) poll(token);
    else { unsubscribe?.(); unsubscribe = undefined; }
  } catch (error) {
    if (token === generation) {
      await stopCode();
      useCodeSession.setState({ error: { docId, id, message: error instanceof Error ? error.message : "No se pudo ejecutar el código." } });
    }
  } finally { starting = false; }
}

function poll(token: number) {
  timer = setTimeout(async () => {
    if (token !== generation) return;
    if (!queued && !useCodeSession.getState().busy) await command("capture");
    if (token === generation && useCodeSession.getState().session) poll(token);
  }, 250);
}

async function command(action: "input" | "capture" | "save", input?: CodeInput): Promise<void> {
  const captured = useCodeSession.getState().session;
  if (!captured?.sessionId) return;
  const token = generation;
  if (action === "save") {
    if (saveGeneration === token) return;
    saveGeneration = token;
    useCodeSession.setState({ busy: true });
  } else if (queued >= 16) {
    if (input?.type !== "move") useCodeSession.setState({ error: { docId: captured.docId, id: captured.id, message: "Hay demasiadas acciones pendientes; espera antes de continuar." } });
    return;
  }
  queued++;
  const task = queue.catch(() => {}).then(async () => {
    if (token !== generation) return;
    const result = CodeResultSchema.parse(await requestCode("session", { docId: captured.docId, id: captured.id, sessionId: captured.sessionId, action, ...(input ? { input } : {}) }));
    if (token !== generation) return;
    if (result.docId !== captured.docId || result.id !== captured.id || result.sessionId !== captured.sessionId) throw new Error("La sesión de código cambió.");
    useCodeSession.setState({ session: result });
  });
  queue = task;
  try { await task; }
  catch (error) {
    if (token === generation) {
      await stopCode();
      useCodeSession.setState({ error: { docId: captured.docId, id: captured.id, message: error instanceof Error ? error.message : "La ejecución se detuvo." } });
    }
  } finally {
    queued--;
    if (action === "save") {
      if (saveGeneration === token) saveGeneration = null;
      if (token === generation && useCodeSession.getState().busy) useCodeSession.setState({ busy: false });
    }
  }
}

export const sendCodeInput = (input: CodeInput) => command("input", input);
export const saveCodeView = () => command("save");
