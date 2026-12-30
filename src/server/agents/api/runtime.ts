// Turno de un agente por API (Sprint 7 · R3): bucle modelo ↔ herramientas con el adaptador del perfil, la red fijada
// de `http.ts`, el MCP de Jav por stdio (`mcpTools.ts`) y la conversación acotada por hilo y rol. Recibe todo
// inyectado (perfiles, conversaciones, red, MCP): `main.ts` lo compone y las pruebas lo sustituyen. Nada de lo que
// escribe a la conversación, a los eventos o a un error lleva la clave (`redactSecrets`).
import { createHash } from "node:crypto";
import { profileUsable, kindInfo, DEFAULT_MAX_OUTPUT, type ApiProfileView } from "../../../core/agents/apiProfiles.ts";
import { adapterFor, redactSecrets } from "../../../core/agents/api/index.ts";
import { createSseParser } from "../../../core/agents/api/sse.ts";
import { clip, errorBodyMessage, ProviderError, type ImageInput, type Native, type StreamDelta, type ToolCall, type ToolOutcome } from "../../../core/agents/api/types.ts";
import type { AgentRole } from "../../../core/agents/chat.ts";
import type { ApiCallUsage } from "../../../core/agents/usage.ts";
import type { McpLaunch } from "../cli.ts";
import {
  boundConversation,
  CONVERSATION_TEXT,
  ConversationError,
  MAX_NOTE_CHARS,
  MAX_NOTES,
  MAX_STORED_BYTES,
  newConversationId,
  type Conversation,
  type ConversationStore,
} from "./conversations.ts";
import { ApiHttpError, type ApiHttp } from "./http.ts";
import type { ToolSession, ToolSessionFactory } from "./mcpTools.ts";
import type { ProfileSource } from "./profileStore.ts";

export const API_LIMITS = {
  /** Llamadas al modelo por turno (cada ronda de herramientas es una). */
  steps: 40,
  /** Respuesta de una llamada (descomprimida). */
  responseBytes: 16 * 1024 * 1024,
  /** Petición (historial + herramientas). */
  requestBytes: 24 * 1024 * 1024,
  /** Sin datos del proveedor durante este tiempo = caído. */
  idleMs: 120_000,
  /** Reloj del turno entero. */
  turnMs: 30 * 60_000,
  /** Llamadas a herramientas por respuesta. */
  callsPerStep: 16,
  /**
   * Encargo en curso (serializado): por encima no se pide otra respuesta ni se ejecutan más herramientas. Deja margen
   * bajo `MAX_STORED_BYTES` para que el encargo entero se pueda guardar y continuar.
   */
  turnBytes: MAX_STORED_BYTES - 1024 * 1024,
} as const;

export const API_TEXT = {
  missingPlan: "No se puede verificar la sesión de este plan. Descártalo y solicita uno nuevo.",
  missingQueueTarget: "El mensaje anterior no tiene destino verificable. Retíralo de la cola y revisa el perfil antes de enviarlo.",
  changedTarget: "Cambió el destino o modelo de la API. Revisa el perfil antes de volver a enviar.",
  missingProfile: "Ese proveedor por API ya no existe; elige otro en el menú de modelo o configúralo en Proveedores por API.",
  noProfiles: "No hay proveedores por API configurados. Añade uno en el menú de modelo › Proveedores por API.",
  missingKey: "A este proveedor le falta la clave. Añádela en Proveedores por API.",
  steps: `el agente llegó al tope de ${API_LIMITS.steps} pasos en este turno; pídele que siga si hace falta`,
  turnTime: "el turno superó los 30 minutos y se detuvo",
  requestTooBig: "la conversación es demasiado grande para enviarla; abre una nueva",
  tooManyCalls: `el modelo pidió más de ${API_LIMITS.callsPerStep} herramientas a la vez`,
  canceled: "cancelado",
  length: "el modelo llegó a su tope de salida",
  filter: "el proveedor bloqueó la respuesta",
  notAllowed: (name: string) => `La herramienta ${name.slice(0, 64)} no está permitida en este turno (permisos, plan o rol).`,
  canceledTool: "Cancelado: el turno se detuvo antes de ejecutar esta herramienta.",
  turnTooBig: "este encargo acumuló demasiados datos (capturas o resultados de herramientas) y se detuvo antes de ejecutar más herramientas; pide lo que falta en un mensaje nuevo",
  turnNotSaved: "el encargo no cabía entero en la conversación guardada: se conserva la anterior y un resumen de este encargo para el siguiente mensaje (lo que hicieron las herramientas ya está en el documento)",
  saveFailed: `${CONVERSATION_TEXT.write}: el siguiente mensaje no llevará el contexto de este encargo`,
} as const;

export type ApiTurnEvent =
  | { type: "session"; id: string }
  | { type: "text"; text: string }
  | { type: "message_end" }
  /** Llamada a medio escribir (acumulado): solo para la vista en vivo; nada se ejecuta con esto. */
  | { type: "tool_args"; ref: string; tool: string; json: string }
  | { type: "tool_start"; ref: string; tool: string; input: unknown }
  | { type: "tool_end"; ref: string; ok: boolean; detail?: string }
  | { type: "usage"; usage: ApiCallUsage; session: string; model: string; window?: number };

export interface ApiTurnInput {
  threadId: string;
  role: AgentRole;
  /** Id del perfil (`settings.model`); "" = el primero utilizable. */
  profileId: string;
  apiTarget?: string;
  requirePlanSession?: boolean;
  /** Conversación a continuar (`thread.sessions[rol]`). */
  session?: string;
  system: string;
  prompt: string;
  images: readonly ImageInput[];
  /** Herramientas del turno (`toolsFor`): las únicas que se ofrecen y se ejecutan. */
  tools: readonly string[];
  /** Entorno del MCP del turno (`mcpEnv`). */
  mcpEnv: Record<string, string>;
  signal: AbortSignal;
}

export interface ApiRuntime {
  profiles(): ApiProfileView[];
  /** Perfil efectivo de un id ("" = el primero utilizable); null si no hay. */
  resolveProfileId(id: string): string | null;
  run(input: ApiTurnInput, emit: (e: ApiTurnEvent) => void): Promise<void>;
  /** Borra las conversaciones de un hilo eliminado. */
  forget(sessions: readonly string[]): void;
}

export interface ApiRuntimeOptions {
  profiles: ProfileSource;
  conversations: ConversationStore;
  http: ApiHttp;
  tools: ToolSessionFactory;
  mcp: McpLaunch;
  cwd: string;
  limits?: Partial<Record<keyof typeof API_LIMITS, number>>;
}

/** Error que el runner enseña tal cual (ya sin secretos). */
export class ApiTurnError extends Error {
  /** Fallo al guardar la conversación que acompañó a otro error (p. ej. cancelar): no tapa al original. */
  persistence?: string;
  constructor(message: string) {
    super(message);
    this.name = "ApiTurnError";
  }
}

/** Resumen en texto de un encargo que no cupo: lo que se pidió, lo que hicieron las herramientas y lo que dijo. */
function droppedTurnNote(prompt: string, tools: readonly string[], said: string): string {
  const list = tools.length ? tools.slice(0, 40).join("; ") + (tools.length > 40 ? `; y ${tools.length - 40} más` : "") : "ninguna";
  const note =
    "[Nota de Jav] El encargo anterior no se pudo guardar entero en esta conversación (demasiados datos: capturas o resultados). " +
    `Lo que se pidió: «${clip(prompt, 1500)}». Herramientas ejecutadas (sus cambios ya están en el documento): ${list}. ` +
    `Lo último que respondió el agente: «${clip(said, 1500)}».`;
  return clip(note, MAX_NOTE_CHARS);
}

function httpMessage(err: ApiHttpError, secrets: readonly (string | null)[]): string {
  if (err.reason !== "status") return err.message;
  const detail = clip(redactSecrets(errorBodyMessage(err.body), secrets), 240);
  const hint = err.status === 401 || err.status === 403 ? " (revisa la clave)" : err.status === 404 ? " (revisa la URL base y el modelo)" : err.status === 429 ? " (límite de uso del proveedor)" : "";
  return `el proveedor respondió HTTP ${err.status}${hint}${detail ? `: ${detail}` : ""}`;
}

/** La etiqueta y la rotación de clave no cambian el destinatario del historial. */
export function apiTargetOf(profile: Pick<ApiProfileView, "kind" | "baseUrl" | "model">) {
  return createHash("sha256").update(JSON.stringify([profile.kind, profile.baseUrl, profile.model])).digest("hex");
}

export function createApiRuntime(o: ApiRuntimeOptions): ApiRuntime {
  const limits = { ...API_LIMITS, ...o.limits };

  const resolveProfileId = (id: string): string | null => {
    const list = o.profiles.list();
    if (id) return list.some((p) => p.id === id) ? id : null;
    return list.find(profileUsable)?.id ?? null;
  };

  // Conversaciones con un turno en curso y las que se pidió olvidar mientras tanto: el guardado final del turno no
  // recrea la sesión de un hilo ya borrado, y al cerrarse se vuelve a quitar por si un guardado ya estaba en vuelo.
  const active = new Map<string, number>();
  const forgotten = new Set<string>();
  const release = (session: string) => {
    const left = (active.get(session) ?? 1) - 1;
    if (left > 0) { active.set(session, left); return; }
    active.delete(session);
    if (forgotten.delete(session)) void o.conversations.remove(session).catch(() => {});
  };

  async function run(input: ApiTurnInput, emit: (e: ApiTurnEvent) => void): Promise<void> {
    const held: string[] = [];
    const hold = (session: string) => { active.set(session, (active.get(session) ?? 0) + 1); held.push(session); };
    if (input.session) hold(input.session);
    try { await runTurn(input, emit, hold); } finally { for (const session of held) release(session); }
  }

  async function runTurn(input: ApiTurnInput, emit: (e: ApiTurnEvent) => void, hold: (session: string) => void): Promise<void> {
    const id = resolveProfileId(input.profileId);
    if (!id) throw new ApiTurnError(input.profileId ? API_TEXT.missingProfile : API_TEXT.noProfiles);
    const resolved = o.profiles.resolve(id);
    if (!resolved) throw new ApiTurnError(API_TEXT.missingProfile);
    const { profile, key } = resolved;
    const apiTarget = apiTargetOf(profile);
    if (input.apiTarget && input.apiTarget !== apiTarget) throw new ApiTurnError(API_TEXT.changedTarget);
    const view = o.profiles.list().find((p) => p.id === id);
    if (!view || !profileUsable(view)) throw new ApiTurnError(API_TEXT.missingKey);
    const secrets = [key];
    const protocol = kindInfo(profile.kind).protocol;
    const adapter = adapterFor(protocol);

    // Una conversación que existe pero no se puede continuar no se sustituye en silencio por otra nueva.
    let conv: Conversation | null = null;
    if (input.session) {
      try {
        conv = await o.conversations.load(input.session);
      } catch (err) {
        throw new ApiTurnError(err instanceof ConversationError ? err.message : CONVERSATION_TEXT.unreadable);
      }
    }

    const compatible = conv && conv.protocol === protocol && conv.profileId === profile.id && conv.apiTarget === apiTarget;
    if (input.requirePlanSession && (!compatible || !conv?.turns.length)) throw new ApiTurnError(API_TEXT.missingPlan);

    // Reloj del turno y parada de la persona en una sola señal.
    const turn = new AbortController();
    const timer = setTimeout(() => turn.abort(new ApiTurnError(API_TEXT.turnTime)), limits.turnMs);
    const onAbort = () => turn.abort(new ApiTurnError(API_TEXT.canceled));
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
    const signal = turn.signal;
    const aborted = () => (signal.reason instanceof ApiTurnError ? signal.reason : new ApiTurnError(API_TEXT.canceled));

    // Otro perfil u otro protocolo: los bloques opacos de uno no valen en otro, se empieza una conversación nueva.
    if (!conv || !compatible) {
      conv = { id: newConversationId(), protocol, profileId: profile.id, apiTarget, model: profile.model, turns: [] };
      hold(conv.id);
      emit({ type: "session", id: conv.id });
    }
    conv.model = profile.model;
    // Resúmenes de encargos que no cupieron: van delante de este mensaje (y dejan de ser notas aparte).
    const carried = conv.notes ?? [];
    delete conv.notes;
    const prompt = carried.length ? `${carried.join("\n\n")}\n\n${input.prompt}` : input.prompt;
    const items: Native[] = [...adapter.user(prompt, input.images)];
    conv.turns.push(items);
    const allowed = new Set(input.tools);
    let session: ToolSession | null = null;
    let pending: ToolCall[] = [];
    let outcomes: ToolOutcome[] = [];
    let failure: ApiTurnError | null = null;
    /** Para la nota si el encargo no cupiera: herramientas ejecutadas y lo último dicho. */
    const ran: string[] = [];
    let said = "";
    const turnSize = () => Buffer.byteLength(JSON.stringify(items));
    try {
      if (allowed.size) session = await o.tools({ mcp: o.mcp, env: input.mcpEnv, allowed: input.tools, cwd: o.cwd });
      if (signal.aborted) throw aborted();
      const tools = session?.tools.filter((t) => allowed.has(t.name)) ?? [];
      for (let step = 0; ; step++) {
        if (step >= limits.steps) throw new ApiTurnError(API_TEXT.steps);
        // Antes de pedir otra respuesta (que traería más herramientas): el encargo tiene que poder guardarse.
        if (turnSize() > limits.turnBytes) throw new ApiTurnError(API_TEXT.turnTooBig);
        const req = adapter.request({
          baseUrl: profile.baseUrl,
          model: profile.model,
          key,
          system: input.system,
          history: conv.turns.flat(),
          tools,
          maxOutputTokens: profile.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
          explicitMaxOutput: profile.maxOutputTokens !== undefined,
        });
        if (Buffer.byteLength(req.body) > limits.requestBytes) throw new ApiTurnError(API_TEXT.requestTooBig);
        const parser = adapter.parser();
        const sse = createSseParser();
        const show = (deltas: StreamDelta[]) => {
          for (const d of deltas) {
            if (d.type === "args") { emit({ type: "tool_args", ref: `api${step}~${d.index}`, tool: d.name.slice(0, 64), json: d.json }); continue; }
            if (d.type !== "text" || !d.text) continue;
            said = (said + d.text).slice(-2000);
            emit({ type: "text", text: d.text });
          }
        };
        await o.http.stream(
          { url: req.url, headers: req.headers, body: req.body, destination: view.destination.kind, signal, maxBytes: limits.responseBytes, idleMs: limits.idleMs },
          (text) => {
            for (const ev of sse.push(text)) show(parser.feed(ev));
          },
        );
        for (const ev of sse.end()) show(parser.feed(ev));
        const result = parser.finish();
        items.push(...result.assistant);
        emit({ type: "message_end" });
        if (result.usage) emit({ type: "usage", usage: result.usage, session: conv.id, model: profile.model, ...(profile.contextTokens ? { window: profile.contextTokens } : {}) });
        if (!result.calls.length) {
          if (result.finish === "length") throw new ApiTurnError(API_TEXT.length);
          if (result.finish === "filter") throw new ApiTurnError(API_TEXT.filter);
          break;
        }
        pending = result.calls;
        if (result.calls.length > limits.callsPerStep) throw new ApiTurnError(API_TEXT.tooManyCalls);
        // Ejecutar es irreversible: con el encargo ya al tope, las llamadas se cierran como canceladas.
        if (turnSize() > limits.turnBytes) throw new ApiTurnError(API_TEXT.turnTooBig);
        outcomes = [];
        for (const [i, call] of result.calls.entries()) {
          if (signal.aborted) throw aborted();
          const ref = `api${step}.${i}`;
          emit({ type: "tool_start", ref, tool: call.name.slice(0, 64), input: call.args ?? {} });
          let outcome: ToolOutcome;
          if (!allowed.has(call.name) || !session) outcome = { call, ok: false, text: API_TEXT.notAllowed(call.name), images: [] };
          else if (call.args === null) outcome = { call, ok: false, text: `Argumentos no válidos: ${call.argsError ?? "JSON inválido"}. Vuelve a llamar con un objeto JSON.`, images: [] };
          else {
            try {
              const out = await session.call(call.name, call.args, signal);
              outcome = { call, ...out };
            } catch (err) {
              if (signal.aborted) throw aborted();
              outcome = { call, ok: false, text: clip(redactSecrets(err instanceof Error ? err.message : String(err), secrets), 500), images: [] };
            }
          }
          outcomes.push(outcome);
          ran.push(`${call.name.slice(0, 64)} ${outcome.ok ? "✓" : `✗ (${clip(outcome.text, 160)})`}`);
          emit({ type: "tool_end", ref, ok: outcome.ok, ...(outcome.ok ? {} : { detail: outcome.text }) });
        }
        items.push(...adapter.toolResults(outcomes));
        pending = [];
        outcomes = [];
      }
    } catch (err) {
      if (signal.aborted) failure = aborted();
      else if (err instanceof ApiTurnError) failure = err;
      else if (err instanceof ApiHttpError) failure = new ApiTurnError(httpMessage(err, secrets));
      else if (err instanceof ProviderError) failure = new ApiTurnError(redactSecrets(err.message, secrets));
      else failure = new ApiTurnError(clip(redactSecrets(err instanceof Error ? err.message : String(err), secrets)));
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
      // Una respuesta con llamadas sin resultado (cancelado a mitad) rompería la continuación: se cierran.
      // Las que ya se ejecutaron llevan su resultado real.
      if (pending.length) {
        const rest = pending.slice(outcomes.length).map((call) => ({ call, ok: false, text: API_TEXT.canceledTool, images: [] }));
        items.push(...adapter.toolResults([...outcomes, ...rest]));
      }
      await session?.close().catch(() => {});
    }

    // Guardar va fuera de `finally`: su fallo se informa, nunca se traga ni tapa el error del turno.
    const problem = await persist(conv, carried, droppedTurnNote(input.prompt, ran, said));
    if (failure) {
      if (problem) {
        if (signal.aborted) {
          // Parar no es un error para la persona: el mensaje sigue siendo «cancelado»; el fallo queda en el error.
          failure.persistence = problem.message;
          console.error(`[jav] ${problem.message}`);
        } else {
          failure = new ApiTurnError(`${failure.message} · ${problem.message}`);
        }
      }
      throw failure;
    }
    if (problem) throw problem;
  }

  /**
   * Guarda la conversación con el encargo entero. Si el encargo no cabe en el archivo (`too-big`), no se recorta por
   * dentro: se conserva la conversación anterior con una nota en texto de este encargo (`droppedTurnNote`) y se avisa.
   * Devuelve el error para la persona, o `null` si quedó guardado entero.
   */
  async function persist(conv: Conversation, carried: readonly string[], note: string): Promise<ApiTurnError | null> {
    if (forgotten.has(conv.id)) return null;
    try {
      await o.conversations.save(boundConversation(conv));
      return null;
    } catch (err) {
      if (!(err instanceof ConversationError && err.kind === "too-big")) return new ApiTurnError(API_TEXT.saveFailed);
    }
    const previous: Conversation = { ...conv, turns: conv.turns.slice(0, -1), notes: [...carried, note].slice(-MAX_NOTES) };
    try {
      await o.conversations.save(boundConversation(previous));
      return new ApiTurnError(API_TEXT.turnNotSaved);
    } catch {
      return new ApiTurnError(API_TEXT.saveFailed);
    }
  }

  return {
    profiles: () => o.profiles.list(),
    resolveProfileId,
    run,
    forget(sessions) {
      for (const s of sessions) {
        // Se quita ya; con un turno en curso, además, sus guardados se omiten y se vuelve a quitar al cerrarse.
        if (active.has(s)) forgotten.add(s);
        void o.conversations.remove(s).catch(() => {});
      }
    },
  };
}
