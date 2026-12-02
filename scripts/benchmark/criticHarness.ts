/**
 * Piezas compartidas de los harness con modelos reales de la crítica automática (`check-critic-live.ts`,
 * `bench-design.ts`): captura del WS del editor, envío de un encargo, espera del hilo y lectura de la cadena
 * Diseñador → Crítico → corrección a partir de las líneas de estado del hilo.
 */
import type { ChatItem, ChatThread } from "../../src/core/agents/chat.ts";
import { judgeCritique } from "../../src/core/agents/critique.ts";
import { sleep, until, type Page } from "./harness.ts";

/**
 * Script de inicio del editor: guarda el socket, eventos `agent:*`, el último hilo completo y, por mensaje del
 * Crítico, el texto más largo visto (el servidor oculta después el bloque json; los deltas traen el texto entero
 * antes). Fija las preferencias del chat para que el editor no envíe selección ni capturas.
 */
export function liveInitScript(prefs: Record<string, unknown>): string {
  return `(()=>{const Native=window.WebSocket;window.__liveEvents=[];window.__liveThreads={};window.__rawCritic={};
const keep=(tid,items)=>{for(const i of items||[]){if(i&&i.kind==='assistant'&&i.role==='critic'){const m=(window.__rawCritic[tid]??={});if(!m[i.id]||String(i.text).length>m[i.id].length)m[i.id]=String(i.text);}}};
window.WebSocket=class extends Native{constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__liveSocket=this;this.addEventListener('message',event=>{const message=JSON.parse(event.data);
if(message.type.startsWith('agent:')&&message.type!=='agent:thread'&&message.type!=='agent:thread-delta')window.__liveEvents.push({type:message.type,ref:message.ref,threadId:message.threadId,message:message.message,at:Date.now()});
if(message.type==='agents'){window.__liveProviders=message.providers;window.__liveCapabilities=message.capabilities;}
if(message.type==='agent:thread'){window.__liveThreads[message.thread.id]=message.thread;keep(message.thread.id,message.thread.items);}
if(message.type==='agent:thread-delta')keep(message.id,message.delta&&message.delta.items);
if(message.type==='agent:started')(window.__liveStarted??={})[message.ref]=message.threadId;});}}};
localStorage.setItem('jav.agent.prefs',JSON.stringify(${JSON.stringify(prefs)}));})();`;
}

export async function providersReady(p: Page): Promise<{ id: string; available: boolean }[]> {
  await until(() => p.evaluate("!!window.__liveProviders"), 30_000);
  return p.evaluate("window.__liveProviders.map(x=>({id:x.id,available:!!x.available}))");
}

/** Envía `agent:send` por el WS del editor y devuelve el id del hilo (o lanza con los eventos si se rechazó). */
export async function sendAgent(p: Page, send: Record<string, unknown> & { ref: string }): Promise<string> {
  await p.evaluate(`window.__liveSocket.send(${JSON.stringify(JSON.stringify({ type: "agent:send", ...send }))})`);
  const ref = JSON.stringify(send.ref);
  await until(() => p.evaluate(`(window.__liveStarted||{})[${ref}] || window.__liveEvents.find(e=>e.type==='agent:error'&&e.ref===${ref})`), 30_000);
  const id = await p.evaluate<string | undefined>(`(window.__liveStarted||{})[${ref}]`);
  if (!id) throw new Error(`agent:send rechazado: ${JSON.stringify(await p.evaluate("window.__liveEvents"))}`);
  return id;
}

export async function readThread(p: Page, threadId: string): Promise<ChatThread | undefined> {
  await p.evaluate(`window.__liveSocket.send(JSON.stringify({type:'agent:resync',id:${JSON.stringify(threadId)}}))`);
  await sleep(500);
  return p.evaluate<ChatThread | undefined>(`window.__liveThreads[${JSON.stringify(threadId)}]`);
}

export async function rawCriticTexts(p: Page, threadId: string): Promise<Record<string, string>> {
  return (await p.evaluate<Record<string, string> | undefined>(`window.__rawCritic[${JSON.stringify(threadId)}]`)) ?? {};
}

export async function stopThread(p: Page, threadId: string) {
  await p.evaluate(`window.__liveSocket.send(JSON.stringify({type:'agent:stop',threadId:${JSON.stringify(threadId)}}))`).catch(() => {});
}

/**
 * Espera a que el hilo deje de trabajar. `onTick` recibe el hilo en cada vuelta; si devuelve un texto, se para el
 * hilo y se lanza con ese motivo (p. ej. tope de gasto).
 */
export async function waitThread(p: Page, threadId: string, timeoutMs: number, onTick?: (t: ChatThread | undefined) => string | undefined): Promise<ChatThread> {
  let aborted: string | undefined;
  const thread = await until(async () => {
    const t = await readThread(p, threadId);
    aborted = onTick?.(t);
    if (aborted) return "abort" as const;
    return t && t.status !== "running" ? t : null;
  }, timeoutMs, 2_000).catch(async (err) => {
    await stopThread(p, threadId);
    throw err;
  });
  if (thread === "abort") {
    await stopThread(p, threadId);
    throw new Error(aborted);
  }
  return thread;
}

export const toolsOf = (items: ChatItem[]) => [...new Set(items.filter((i) => i.kind === "tool" && i.tool).map((i) => i.tool!))];
export const countTool = (items: ChatItem[], tool: string) => items.filter((i) => i.kind === "tool" && i.tool === tool).length;

export interface ChainRound {
  round: number;
  critic: ChatItem[];
  /** Texto del último mensaje del Crítico tal como lo escribió (antes de ocultar el bloque). */
  raw: string;
  judgement: ReturnType<typeof judgeCritique>;
  approved: boolean;
  /** Turno de corrección que siguió (vacío si aprobó o no quedaban rondas con corrección). */
  fix: ChatItem[];
  ms: { critic: number; fix: number };
}

const at = (i: ChatItem | undefined) => (i?.at ? Date.parse(i.at) : NaN);

/** Divide el hilo en el turno de diseño y las rondas Crítico → corrección por sus líneas de estado. */
export function chainOf(thread: ChatThread, raw: Record<string, string>): { designer: ChatItem[]; rounds: ChainRound[]; designerMs: number } {
  const items = thread.items;
  const reviewIdx = items.flatMap((i, n) => (i.kind === "status" && i.text.startsWith("Revisión · ronda") ? [n] : []));
  const designer = items.slice(0, reviewIdx[0] ?? items.length);
  const rounds: ChainRound[] = reviewIdx.map((start, r) => {
    const end = reviewIdx[r + 1] ?? items.length;
    const slice = items.slice(start, end);
    const fixAt = slice.findIndex((i) => i.kind === "status" && i.text.startsWith("Corrección · ronda"));
    const critic = (fixAt < 0 ? slice : slice.slice(0, fixAt)).filter((i) => i.role === "critic");
    const fix = fixAt < 0 ? [] : slice.slice(fixAt + 1);
    const last = critic.filter((i) => i.kind === "assistant").at(-1);
    const text = last ? (raw[String(last.id)] ?? last.text) : "";
    const approved = slice.some((i) => i.kind === "status" && i.text === "El Crítico aprobó el diseño");
    const criticEnd = fixAt < 0 ? at(slice.at(-1)) : at(slice[fixAt]);
    return {
      round: r + 1, critic, raw: text, judgement: judgeCritique(text), approved, fix,
      ms: { critic: criticEnd - at(slice[0]), fix: fix.length ? at(fix.at(-1)) - at(slice[fixAt]) : 0 },
    };
  });
  const designerMs = at(designer.at(-1)) - at(designer.find((i) => i.kind === "user"));
  return { designer, rounds, designerMs };
}

/** `"resolved": [...]` opcional del bloque json de una ronda ≥ 2 (el esquema del servidor no lo lee). */
export function resolvedOf(raw: string): unknown[] | undefined {
  const m = /"resolved"\s*:\s*(\[[^\]]*\])/.exec(raw);
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[1]!) as unknown;
    return Array.isArray(v) ? v.slice(0, 50) : undefined;
  } catch {
    return undefined;
  }
}
