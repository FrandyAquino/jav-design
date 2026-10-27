import { ArrowUp, Check, ChevronDown, History, LoaderCircle, MessageSquarePlus, Square, Trash2, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentProvider, ChatItem, ChatThread } from "../../core/chat.ts";
import { findResolved } from "../../core/resolve.ts";
import { removeThread, sendToAgent, stopAgent } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";

const PREFS_KEY = "jav.agent.prefs";

const TOOL_LABELS: Record<string, string> = {
  jav_get_state: "Leyendo el estado",
  jav_get_guidelines: "Guías",
  jav_batch_design: "Diseñando",
  jav_get_nodes: "Leyendo nodos",
  jav_search_nodes: "Buscando",
  jav_get_variables: "Variables",
  jav_set_variables: "Ajustando variables",
  jav_screenshot: "Captura",
  jav_find_space: "Buscando espacio",
  jav_export_react: "Exportando React",
  jav_export_html: "Exportando HTML",
  jav_list_kits: "Kits",
  jav_import_kit: "Importando kit",
  jav_undo: "Deshaciendo",
  jav_list_documents: "Documentos",
  jav_open_document: "Abriendo documento",
  jav_create_document: "Creando documento",
};

const SUGGESTIONS = [
  "Diseña una pantalla de login móvil con el estilo Jav",
  "Crea una landing de producto usando el kit shadcn",
  "Revisa la selección y mejora el espaciado y el contraste",
];

interface Prefs {
  provider: AgentProvider;
  model: string;
}

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Prefs | null;
    if (saved?.provider) return saved;
  } catch {
    // Sin almacenamiento disponible.
  }
  return { provider: "claude", model: "sonnet" };
}

function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Sin almacenamiento disponible.
  }
}

export function AgentChat() {
  const [view, setView] = useState<"chat" | "activity">("chat");
  const threads = useEditor((s) => s.threads);
  const activeId = useEditor((s) => s.activeThread);
  const thread = activeId ? threads[activeId] : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <ThreadMenu thread={thread} />
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton title="Nueva conversación" onClick={() => { useEditor.getState().setActiveThread(null); setView("chat"); }}>
            <MessageSquarePlus size={14} />
          </HeaderButton>
          <HeaderButton title={view === "chat" ? "Ver actividad" : "Volver al chat"} active={view === "activity"} onClick={() => setView(view === "chat" ? "activity" : "chat")}>
            <History size={14} />
          </HeaderButton>
        </div>
      </div>
      {view === "activity" ? <ActivityList /> : <Conversation thread={thread} />}
      {view === "chat" && <Composer thread={thread} />}
    </div>
  );
}

function HeaderButton({ title, onClick, active, children }: { title: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`grid size-7 place-items-center rounded-md transition-colors ${active ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

function ThreadMenu({ thread }: { thread: ChatThread | undefined }) {
  const [open, setOpen] = useState(false);
  const threads = useEditor((s) => s.threads);
  const setActive = useEditor((s) => s.setActiveThread);
  const list = Object.values(threads).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        onClick={() => setOpen(!open)}
        disabled={list.length === 0}
        className="flex max-w-[230px] items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-fg hover:bg-field disabled:hover:bg-transparent"
      >
        <span className="truncate">{thread?.title ?? "Nueva conversación"}</span>
        {list.length > 0 && <ChevronDown size={12} className="shrink-0 text-muted" />}
      </button>
      {open && (
        <div className="absolute top-full left-0 z-30 mt-1 max-h-80 w-[290px] overflow-y-auto rounded-lg border border-line bg-panel p-1 shadow-2xl">
          {list.map((t) => (
            <div key={t.id} className={`group flex items-center gap-2 rounded-md px-2 py-1.5 ${t.id === thread?.id ? "bg-panel-hi" : "hover:bg-field"}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => { setActive(t.id); setOpen(false); }}>
                <span className="block truncate text-[12px] text-fg">{t.title}</span>
                <span className="text-[10px] text-muted">
                  {providerLabel(t.provider)} · {relativeTime(t.updatedAt)}
                  {t.status === "running" && <span className="text-agent"> · trabajando</span>}
                </span>
              </button>
              <button
                title="Borrar conversación"
                aria-label="Borrar conversación"
                onClick={() => removeThread(t.id)}
                className="grid size-6 shrink-0 place-items-center rounded text-muted opacity-0 group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Conversation({ thread }: { thread: ChatThread | undefined }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const count = thread?.items.length ?? 0;
  const lastStatus = thread?.items.at(-1)?.status;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [thread?.id, count, lastStatus, thread?.status]);

  useEffect(() => {
    stick.current = true;
  }, [thread?.id]);

  if (!thread) return <EmptyChat />;
  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
    >
      <div className="flex flex-col gap-2">
        {groupTools(thread.items).map((entry) =>
          Array.isArray(entry) ? <ToolGroup key={entry[0]!.id} items={entry} /> : <Message key={entry.id} item={entry} />,
        )}
        {thread.status === "running" && <Working thread={thread} />}
        {thread.status !== "running" && typeof thread.costUsd === "number" && thread.costUsd > 0 && (
          <p className="pt-1 text-center text-[10px] text-muted">Costo de la conversación: ${thread.costUsd.toFixed(3)}</p>
        )}
      </div>
    </div>
  );
}

/** Agrupa herramientas consecutivas en un solo bloque. */
function groupTools(items: ChatItem[]): (ChatItem | ChatItem[])[] {
  const out: (ChatItem | ChatItem[])[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === "tool" && Array.isArray(last)) last.push(item);
    else out.push(item.kind === "tool" ? [item] : item);
  }
  return out;
}

function Message({ item }: { item: ChatItem }) {
  if (item.kind === "user") {
    return (
      <div className="ml-6 self-end rounded-xl rounded-br-sm bg-accent/20 px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap text-fg">
        {item.text}
      </div>
    );
  }
  if (item.kind === "error") {
    return (
      <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap text-fg">
        <span className="font-semibold text-danger">Error · </span>
        {item.text}
      </div>
    );
  }
  if (item.kind === "status") return <p className="text-center text-[10px] text-muted">{item.text}</p>;
  return <div className="text-[12px] leading-relaxed text-fg">{renderMarkdown(item.text)}</div>;
}

function ToolGroup({ items }: { items: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const running = items.some((i) => i.status === "running");
  const failed = items.filter((i) => i.status === "error").length;
  const shown = open || items.length <= 3 ? items : items.slice(-3);
  return (
    <div className="rounded-lg border border-line bg-canvas/40 px-2 py-1.5">
      {items.length > 3 && (
        <button onClick={() => setOpen(!open)} className="mb-0.5 flex w-full items-center gap-1 px-1 text-[10px] text-muted hover:text-fg">
          <ChevronDown size={11} className={open ? "" : "-rotate-90"} />
          {items.length} pasos{failed > 0 && ` · ${failed} con error`}
          {!open && " · últimos 3"}
        </button>
      )}
      {shown.map((item) => (
        <ToolRow key={item.id} item={item} />
      ))}
    </div>
  );
}

function ToolRow({ item }: { item: ChatItem }) {
  const setSelection = useEditor((s) => s.setSelection);
  const doc = useEditor((s) => s.doc);
  const label = TOOL_LABELS[item.tool ?? ""] ?? item.tool;
  // Si el resumen es un id del documento, se puede seleccionar con un clic.
  const nodeId = item.text && doc && !item.text.includes(" ") && findResolved(doc, item.text) ? item.text : null;
  return (
    <div className="flex items-start gap-1.5 px-1 py-0.5 text-[11px]">
      <span className="mt-[2px] shrink-0">
        {item.status === "running" && <LoaderCircle size={12} className="animate-spin text-agent" />}
        {item.status === "done" && <Check size={12} className="text-ok" />}
        {item.status === "error" && <X size={12} className="text-danger" />}
      </span>
      <span className="min-w-0 flex-1 text-muted">
        <span className="text-fg">{label}</span>
        {item.text && " · "}
        {nodeId ? (
          <button className="underline decoration-dotted hover:text-fg" onClick={() => setSelection([nodeId])}>
            {nodeId}
          </button>
        ) : (
          <span className="break-words">{item.text}</span>
        )}
      </span>
    </div>
  );
}

function Working({ thread }: { thread: ChatThread }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const since = thread.items.findLast((i) => i.kind === "user")?.at ?? thread.updatedAt;
  const secs = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  return (
    <div className="flex items-center gap-2 px-1 text-[11px] text-muted">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-agent opacity-60 motion-reduce:animate-none" />
        <span className="relative inline-flex size-2 rounded-full bg-agent" />
      </span>
      {providerLabel(thread.provider)} está trabajando · {secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`}
    </div>
  );
}

function EmptyChat() {
  const providers = useEditor((s) => s.providers);
  const none = providers.length > 0 && providers.every((p) => !p.available);
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-y-auto px-3 py-4">
      <div className="mb-1">
        <p className="text-[13px] font-semibold text-fg">¿Qué diseñamos?</p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          El agente trabaja en este documento con las herramientas de Jav y ves cada cambio en el canvas. Si seleccionas algo, se lo paso como contexto.
        </p>
      </div>
      {none && (
        <p className="rounded-lg border border-danger/30 bg-danger/10 p-2 text-[11px] text-fg">
          No encontré <code>claude</code> ni <code>codex</code> en el PATH del servidor. Instala uno y reinicia Jav Design.
        </p>
      )}
      {SUGGESTIONS.map((s) => (
        <button
          key={s}
          onClick={() => window.dispatchEvent(new CustomEvent("jav:prompt", { detail: s }))}
          className="rounded-lg border border-line px-2.5 py-2 text-left text-[11px] text-muted transition-colors hover:border-accent/60 hover:text-fg"
        >
          {s}
        </button>
      ))}
    </div>
  );
}

function Composer({ thread }: { thread: ChatThread | undefined }) {
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);

  // Una conversación existente sigue con su agente; las nuevas usan la preferencia.
  const provider = thread?.provider ?? prefs.provider;
  const info = providers.find((p) => p.id === provider);
  const wanted = thread && prefs.provider !== provider ? thread.model : prefs.model;
  const model = info?.models.some((m) => m.id === wanted) ? wanted : (info?.models[0]?.id ?? "");
  const running = thread?.status === "running";
  const canSend = connected && !!text.trim() && !running && !!info?.available;

  useEffect(() => {
    const onPrompt = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      input.current?.focus();
    };
    window.addEventListener("jav:prompt", onPrompt);
    return () => window.removeEventListener("jav:prompt", onPrompt);
  }, []);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  const update = (next: Prefs) => {
    setPrefs(next);
    savePrefs(next);
  };

  const submit = () => {
    if (!canSend) return;
    sendToAgent({ threadId: thread?.id ?? null, provider, model, prompt: text });
    setText("");
  };

  const selected = doc ? selection.map((id) => findResolved(doc, id)?.name ?? id) : [];

  return (
    <div className="shrink-0 border-t border-line p-2.5">
      {selected.length > 0 && (
        <div className="mb-1.5 truncate px-0.5 text-[10px] text-muted">
          Contexto: <span className="text-fg">{selected.slice(0, 2).join(", ")}</span>
          {selected.length > 2 && ` +${selected.length - 2}`}
        </div>
      )}
      <div className="rounded-xl border border-line bg-field focus-within:border-accent/70">
        <textarea
          ref={input}
          rows={2}
          value={text}
          placeholder={thread ? "Responde o pide un cambio…" : "Describe lo que quieres diseñar…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="block max-h-[180px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[12px] leading-relaxed text-fg outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <select
            aria-label="Agente"
            value={provider}
            disabled={!!thread}
            title={thread ? "Cada conversación sigue con su agente; abre una nueva para cambiarlo" : undefined}
            onChange={(e) => {
              const p = providers.find((x) => x.id === e.target.value);
              if (p) update({ provider: p.id, model: p.models[0]?.id ?? "" });
            }}
            className="h-6 rounded-md bg-transparent px-1 text-[11px] text-muted outline-none hover:bg-panel-hi hover:text-fg disabled:hover:bg-transparent"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.available}>
                {p.label}
                {!p.available ? " (no instalado)" : ""}
              </option>
            ))}
          </select>
          <select
            aria-label="Modelo"
            value={model}
            onChange={(e) => update({ provider, model: e.target.value })}
            className="h-6 rounded-md bg-transparent px-1 text-[11px] text-muted outline-none hover:bg-panel-hi hover:text-fg"
          >
            {info?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          {running ? (
            <button
              title="Detener"
              aria-label="Detener"
              onClick={() => stopAgent(thread.id)}
              className="ml-auto grid size-7 place-items-center rounded-lg bg-fg text-canvas transition-opacity hover:opacity-85"
            >
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button
              title="Enviar (Enter)"
              aria-label="Enviar"
              disabled={!canSend}
              onClick={submit}
              className="ml-auto grid size-7 place-items-center rounded-lg bg-accent text-white transition-opacity disabled:opacity-35"
            >
              <ArrowUp size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ActivityList() {
  const activity = useEditor((s) => s.activity);
  const setSelection = useEditor((s) => s.setSelection);
  const entries = [...activity].reverse();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {entries.length === 0 && <p className="px-1.5 text-[11px] text-muted">Todavía no hay cambios en esta sesión.</p>}
      {entries.map((a) => (
        <button
          key={a.id}
          className="flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-field"
          onClick={() => a.nodeIds.length && setSelection(a.nodeIds.filter((id) => !!document.querySelector(`[data-jav-id="${CSS.escape(id)}"]`)).slice(0, 20))}
        >
          <span className={`mt-1 size-1.5 shrink-0 rounded-full ${a.agent === "Tú" ? "bg-muted" : "bg-agent"}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] text-fg">
              <b className="font-semibold">{a.agent}</b> · {a.summary}
            </span>
            <span className="text-[10px] text-muted">{new Date(a.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ── Utilidades ────────────────────────────────────────────────────────

function providerLabel(id: AgentProvider) {
  return id === "claude" ? "Claude" : "Codex";
}

function relativeTime(iso: string) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
}

/** Markdown mínimo: párrafos, listas, **negrita**, `código` y bloques ```. */
function renderMarkdown(text: string): ReactNode {
  const blocks = text.split(/```[\w-]*\n?([\s\S]*?)```/g);
  return blocks.map((block, i) =>
    i % 2 === 1 ? (
      <pre key={i} className="my-1.5 overflow-x-auto rounded-md bg-canvas p-2 font-mono text-[10px] leading-relaxed text-fg">
        {block.trimEnd()}
      </pre>
    ) : (
      <Fragment key={i}>
        {block
          .split(/\n{2,}/)
          .filter((p) => p.trim())
          .map((para, j) => {
            const lines = para.split("\n");
            if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
              return (
                <ul key={j} className="my-1 list-disc space-y-0.5 pl-4 marker:text-muted">
                  {lines.map((l, k) => (
                    <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={j} className="my-1 first:mt-0 last:mb-0">
                {lines.map((l, k) => (
                  <Fragment key={k}>
                    {k > 0 && <br />}
                    {inline(l)}
                  </Fragment>
                ))}
              </p>
            );
          })}
      </Fragment>
    ),
  );
}

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <b key={i} className="font-semibold">{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={i} className="rounded bg-canvas px-1 py-px font-mono text-[10.5px]">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}
