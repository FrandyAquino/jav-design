import type { ChatAttachment } from "../../../core/agents/chat.ts";
import { onAgentError, onAgentStarted, sendToAgent } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { loadPrefs } from "../agent/prefs.ts";
import { RequestTimeoutError, withRequestDeadline } from "../../services/requestDeadline.ts";

export async function creativeRpc<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  try {
    return await withRequestDeadline(async requestSignal => {
      const res = await fetch("/api/rpc", { method: "POST", headers: { "Content-Type": "application/json", "x-jav-client": "editor" }, body: JSON.stringify({ method, params: { ...params, agent: "Tú" } }), signal: requestSignal });
      const body = await res.json() as { ok: boolean; error?: string; result: T };
      if (!res.ok || !body.ok) throw new Error(body.error ?? "No se pudo completar la operación.");
      return body.result;
    }, signal);
  } catch (error) {
    if (error instanceof RequestTimeoutError && !["auditDesign", "getBrandStyle", "getTextFit"].includes(method)) throw new Error("No llegó confirmación: el resultado de la operación es desconocido. Comprueba el diseño y las copias creadas antes de repetirla.");
    throw error;
  }
}

/** Espera la confirmación real; los errores conservan el brief y su imagen en el panel. */
export function startCreativeAgent(docId: string, pageId: string, prompt: string, attachments: ChatAttachment[] = [], critic = false): Promise<string> {
  const s = useEditor.getState();
  if (!s.connected || s.docId !== docId || s.pageId !== pageId) return Promise.reject(new Error("Cambió el destino o se perdió la conexión. Abre las herramientas de nuevo."));
  const settings = loadPrefs().settings.codex;
  return new Promise((resolve, reject) => {
    let ref = "";
    const done = () => { clearTimeout(timer); offError(); offStarted(); };
    const offError = onAgentError((received, message) => { if (received === ref) { done(); reject(new Error(message)); } });
    const offStarted = onAgentStarted((received, threadId) => {
      if (received !== ref) return;
      done();
      const current = useEditor.getState();
      if (current.docId === docId) { current.setActiveThread(threadId); current.setPanels(true); current.setTab("agent"); }
      resolve(threadId);
    });
    const timer = setTimeout(() => { done(); reject(new Error("No llegó confirmación. Comprueba Conversaciones antes de reintentar para evitar duplicar el encargo.")); }, 20_000);
    ref = sendToAgent({ threadId: null, provider: "codex", settings: { ...settings, plan: false }, prompt, role: critic ? "critic" : "designer", review: 0, withSelection: false, attachments });
  });
}
