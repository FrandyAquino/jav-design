import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Crosshair,
  History,
  LoaderCircle,
  MessageSquarePlus,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MAX_REVIEW_ROUNDS, ROLES, type AgentProvider, type AgentRole, type ChatItem, type ChatThread } from "../../core/chat.ts";
import { findResolved } from "../../core/resolve.ts";
import { removeThread, sendToAgent, stopAgent } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";
import { Popover } from "./Popover.tsx";

const PREFS_KEY = "jav.agent.prefs";

const TOOL_LABELS: Record<string, string> = {
  jav_get_state: "Leyendo el estado",
  jav_get_guidelines: "Guías",
  jav_batch_design: "Diseñando",
  jav_get_nodes: "Midiendo nodos",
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

/** Clases por rol. Escritas completas para que Tailwind las genere. */
const ROLE_STYLE: Record<AgentRole, { dot: string; text: string; border: string; soft: string; rail: string }> = {
  ui: { dot: "bg-role-ui", text: "text-role-ui", border: "border-role-ui/40", soft: "bg-role-ui/10", rail: "border-role-ui/30" },
  ux: { dot: "bg-role-ux", text: "text-role-ux", border: "border-role-ux/40", soft: "bg-role-ux/10", rail: "border-role-ux/30" },
  critic: { dot: "bg-role-critic", text: "text-role-critic", border: "border-role-critic/40", soft: "bg-role-critic/10", rail: "border-role-critic/30" },
};

export const ROLE_DOT: Record<AgentRole, string> = { ui: "bg-role-ui", ux: "bg-role-ux", critic: "bg-role-critic" };
export const ROLE_TONE: Record<AgentRole, string> = { ui: "bg-role-ui/15 text-role-ui", ux: "bg-role-ux/15 text-role-ux", critic: "bg-role-critic/15 text-role-critic" };

/** Rol que está trabajando ahora en alguna conversación (única fuente de "trabajando"). */
export function runningRole(threads: Record<string, ChatThread>): AgentRole | null {
  const t = Object.values(threads).find((x) => x.status === "running");
  return t ? (t.items.at(-1)?.role ?? "ui") : null;
}

const SUGGESTIONS: Record<AgentRole, string[]> = {
  ui: ["Diseña una pantalla de login móvil con el estilo Jav", "Crea una landing de producto con el kit shadcn"],
  ux: ["Diseña un onboarding de 3 pasos para una app de finanzas", "Añade a la selección sus estados vacío, carga y error"],
  critic: ["Critica la pantalla seleccionada", "Revisa todo el documento y lista los problemas"],
};

interface Prefs {
  provider: AgentProvider;
  model: string;
  role: AgentRole;
  review: number;
  withSelection: boolean;
}

const DEFAULT_PREFS: Prefs = { provider: "claude", model: "sonnet", role: "ui", review: 1, withSelection: true };

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Sin almacenamiento disponible.
  }
}

const roleInfo = (id: AgentRole) => ROLES.find((r) => r.id === id)!;

export function AgentChat() {
  const [view, setView] = useState<"chat" | "activity">("chat");
  const [prefs, setPrefsState] = useState(loadPrefs);
  const threads = useEditor((s) => s.threads);
  const activeId = useEditor((s) => s.activeThread);
  const thread = activeId ? threads[activeId] : undefined;

  const setPrefs = (patch: Partial<Prefs>) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2">
        <ThreadMenu thread={thread} />
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton
            title="Nueva conversación"
            onClick={() => {
              useEditor.getState().setActiveThread(null);
              setView("chat");
            }}
          >
            <MessageSquarePlus size={15} />
          </HeaderButton>
          <HeaderButton title={view === "chat" ? "Ver actividad del documento" : "Volver al chat"} active={view === "activity"} onClick={() => setView(view === "chat" ? "activity" : "chat")}>
            <History size={15} />
          </HeaderButton>
        </div>
      </div>
      {view === "activity" ? (
        <ActivityList />
      ) : (
        <>
          {thread ? <Conversation thread={thread} /> : <EmptyChat role={prefs.role} onRole={(role) => setPrefs({ role })} />}
          <Composer thread={thread} prefs={prefs} setPrefs={setPrefs} />
        </>
      )}
    </div>
  );
}

function HeaderButton({ title, onClick, active, children }: { title: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`grid size-8 place-items-center rounded-lg transition-colors ${active ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

// ── Conversaciones ────────────────────────────────────────────────────

function ThreadMenu({ thread }: { thread: ChatThread | undefined }) {
  const threads = useEditor((s) => s.threads);
  const setActive = useEditor((s) => s.setActiveThread);
  const list = Object.values(threads).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(null), 3000);
    return () => clearTimeout(t);
  }, [confirming]);
  const title = <span className="truncate">{thread?.title ?? "Nueva conversación"}</span>;
  if (list.length === 0) return <div className="flex min-w-0 px-2 text-[13px] font-medium text-fg">{title}</div>;
  return (
    <div className="min-w-0">
      <Popover
        align="left"
        className="w-[300px]"
        label="Conversaciones"
        trigger={(open) => (
          <button aria-label="Cambiar de conversación" className={`flex max-w-full items-center gap-1 rounded-lg px-2 py-1.5 text-[13px] font-medium text-fg hover:bg-field ${open ? "bg-field" : ""}`}>
            {title}
            <ChevronDown size={13} className="shrink-0 text-muted" />
          </button>
        )}
      >
        {(close) => (
          <div className="max-h-80 overflow-y-auto">
            <p className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-muted">Conversaciones</p>
            {list.map((t) => (
              <div key={t.id} className={`group flex items-center gap-2 rounded-lg px-2 py-1.5 ${t.id === thread?.id ? "bg-panel-hi" : "hover:bg-field"}`}>
                <button
                  role="menuitemradio"
                  aria-checked={t.id === thread?.id}
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    setActive(t.id);
                    close();
                  }}
                >
                  <span className="block truncate text-[12px] text-fg">{t.title}</span>
                  <span className="text-[11px] text-muted">
                    {providerLabel(t.provider)} · {relativeTime(t.updatedAt)}
                    {t.status === "running" && <span className="text-agent"> · trabajando</span>}
                  </span>
                </button>
                {confirming === t.id ? (
                  <button
                    onClick={() => {
                      removeThread(t.id);
                      setConfirming(null);
                    }}
                    className="h-6 shrink-0 rounded-md bg-danger/15 px-2 text-[11px] font-medium text-danger hover:bg-danger/25"
                  >
                    ¿Borrar?
                  </button>
                ) : (
                  <button
                    title="Borrar conversación"
                    aria-label={`Borrar «${t.title}»`}
                    onClick={() => setConfirming(t.id)}
                    className="grid size-6 shrink-0 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Popover>
    </div>
  );
}

function Conversation({ thread }: { thread: ChatThread }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const count = thread.items.length;
  const lastStatus = thread.items.at(-1)?.status;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [thread.id, count, lastStatus, thread.status]);

  useEffect(() => {
    stick.current = true;
    setAway(false);
  }, [thread.id]);

  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  let lastRole: AgentRole | null = null;
  let lastUserRole: AgentRole | null = null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        setAway(!stick.current);
      }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-4 [mask-image:linear-gradient(to_bottom,transparent,black_14px)]"
    >
      <div className="flex flex-col gap-2.5">
        {groupTools(thread.items).map((entry) => {
          const first = Array.isArray(entry) ? entry[0]! : entry;
          const role = first.role ?? "ui";
          // Encabezado de rol cuando cambia quién habla (los mensajes del usuario lo reinician).
          const header = first.kind !== "user" && first.kind !== "status" && role !== lastRole;
          lastRole = first.kind === "user" ? null : first.kind === "status" ? lastRole : role;
          // "para <rol>" solo cuando el usuario cambia de destinatario.
          const showTarget = first.kind === "user" && role !== lastUserRole;
          if (first.kind === "user") lastUserRole = role;
          return (
            <Fragment key={first.id}>
              {header && <RoleHeader role={role} />}
              {Array.isArray(entry) ? <ToolGroup items={entry} /> : <Message item={entry} showTarget={showTarget} />}
            </Fragment>
          );
        })}
        {thread.status === "running" && <Working thread={thread} />}
        {thread.status !== "running" && typeof thread.costUsd === "number" && thread.costUsd > 0 && (
          <p className="pt-1 text-center text-[11px] text-muted">Costo de la conversación · ${thread.costUsd.toFixed(3)}</p>
        )}
      </div>
    </div>
      {away && (
        <button
          onClick={toBottom}
          className="absolute bottom-2 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-panel-hi px-3 text-[11.5px] text-fg shadow-lg shadow-black/40 hover:bg-field"
        >
          <ArrowDown size={12} />
          {thread.status === "running" ? "Nuevos mensajes" : "Ir al final"}
        </button>
      )}
    </div>
  );
}

/** Agrupa herramientas consecutivas del mismo rol en un solo bloque. */
function groupTools(items: ChatItem[]): (ChatItem | ChatItem[])[] {
  const out: (ChatItem | ChatItem[])[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === "tool" && Array.isArray(last) && last[0]!.role === item.role) last.push(item);
    else out.push(item.kind === "tool" ? [item] : item);
  }
  return out;
}

function RoleHeader({ role }: { role: AgentRole }) {
  return (
    <div className="mt-2 flex items-center gap-2 text-[12px] font-semibold">
      <span className={`grid size-5 place-items-center rounded-md ${ROLE_STYLE[role].soft}`}>
        <span className={`size-2 rounded-full ${ROLE_STYLE[role].dot}`} />
      </span>
      <span className={ROLE_STYLE[role].text}>{roleInfo(role).label}</span>
    </div>
  );
}

function Message({ item, showTarget = false }: { item: ChatItem; showTarget?: boolean }) {
  if (item.kind === "user") {
    const role = item.role ?? "ui";
    return (
      <div className="mt-1 ml-8 flex flex-col items-end gap-1">
        {showTarget && (
          <span className="text-[11px] text-muted">
            para <span className={ROLE_STYLE[role].text}>{roleInfo(role).label}</span>
          </span>
        )}
        <div className="rounded-2xl rounded-tr-md bg-panel-hi px-3.5 py-2 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg">{item.text}</div>
      </div>
    );
  }
  if (item.kind === "error") {
    return (
      <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[11.5px] leading-relaxed whitespace-pre-wrap text-fg">
        <span className="font-semibold text-danger">Error · </span>
        {item.text}
      </div>
    );
  }
  if (item.kind === "status") {
    const role = item.role ?? "ui";
    return (
      <div className="my-1.5 flex items-center gap-2 text-[11px] text-muted">
        <span className="h-px flex-1 bg-line" />
        <span className={`flex items-center gap-1.5 ${item.text.includes("aprobó") ? "text-ok" : ""}`}>
          {item.text.includes("aprobó") ? <Check size={11} /> : <span className={`size-1.5 rounded-full ${ROLE_STYLE[role].dot}`} />}
          {item.text}
        </span>
        <span className="h-px flex-1 bg-line" />
      </div>
    );
  }
  if (item.role === "critic") return <Critique text={item.text} />;
  return <div className={`border-l-2 pl-3 text-[12.5px] leading-relaxed text-fg ${ROLE_STYLE[item.role ?? "ui"].rail}`}>{renderMarkdown(item.text)}</div>;
}

const SEVERITY: Record<string, string> = {
  alta: "bg-danger/15 text-danger",
  media: "bg-role-critic/15 text-role-critic",
  baja: "bg-fg/8 text-fg/75",
};

/** Mensaje del Crítico: hallazgos con severidad y veredicto destacado. */
function Critique({ text }: { text: string }) {
  const verdict = /VEREDICTO:\s*(APROBADO|CAMBIOS)/i.exec(text)?.[1]?.toUpperCase();
  const body = text.replace(/\n?.*VEREDICTO:\s*(APROBADO|CAMBIOS).*$/im, "").trim();
  const lines = body.split("\n");
  const findings = lines.filter((l) => /^\s*\d+[.)]\s/.test(l));
  // Solo se maqueta como lista si casi todo el mensaje son hallazgos numerados.
  const structured = findings.length >= 2 && findings.length >= lines.filter((l) => l.trim()).length - 2;
  return (
    <div className={`rounded-xl border ${ROLE_STYLE.critic.border} ${ROLE_STYLE.critic.soft} px-3 py-2.5`}>
      {structured ? (
        <>
          {lines
            .filter((l) => l.trim() && !/^\s*\d+[.)]\s/.test(l))
            .map((l, i) => (
              <p key={i} className="mb-1.5 text-[12px] leading-relaxed text-fg">
                {inline(l)}
              </p>
            ))}
          <ol className="flex flex-col gap-1.5">
            {findings.map((f, i) => {
              const raw = f.replace(/^\s*\d+[.)]\s*/, "");
              const sev = /^\[?\s*(alta|media|baja)\s*\]?\s*/i.exec(raw);
              return (
                <li key={i} className="flex items-start gap-2 text-[12px] leading-relaxed text-fg">
                  <span className="mt-[2px] w-4 shrink-0 text-right text-[11px] text-muted tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    {sev && <span className={`mr-1.5 rounded px-1.5 py-px text-[11px] font-semibold ${SEVERITY[sev[1]!.toLowerCase()]}`}>{sev[1]!.toLowerCase()}</span>}
                    {inline(sev ? raw.slice(sev[0].length) : raw)}
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <div className="text-[12.5px] leading-relaxed text-fg">{renderMarkdown(body)}</div>
      )}
      {verdict && (
        <div className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${verdict === "APROBADO" ? "bg-ok/15 text-ok" : "bg-role-critic/15 text-role-critic"}`}>
          {verdict === "APROBADO" ? <Check size={12} /> : <Sparkles size={12} />}
          {verdict === "APROBADO" ? "Aprobado" : "Pide cambios"}
        </div>
      )}
    </div>
  );
}

function ToolGroup({ items }: { items: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const failed = items.filter((i) => i.status === "error").length;
  const collapsible = items.length > 3;
  // Plegado: los errores nunca se esconden; además, el paso más reciente.
  const shown = open || !collapsible ? items : items.filter((i, k) => i.status === "error" || k === items.length - 1);
  return (
    <div className="rounded-xl border border-line px-2 py-1.5">
      {collapsible && (
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-[11px] text-muted hover:text-fg">
          <ChevronDown size={12} className={`transition-transform duration-150 ${open ? "" : "-rotate-90"}`} />
          {items.length} pasos
          {failed > 0 && <span className="text-danger"> · {failed} {failed === 1 ? "falló" : "fallaron"}</span>}
          <span className="ml-auto">{open ? "Plegar" : "Ver todo"}</span>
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
    <div className="flex items-start gap-2 px-1 py-[3px] text-[11.5px]">
      <span className="mt-[2px] shrink-0">
        {item.status === "running" && <LoaderCircle size={12} className="animate-spin text-agent motion-reduce:animate-none" />}
        {item.status === "done" && <Check size={12} className="text-ok" />}
        {item.status === "error" && <X size={12} className="text-danger" />}
      </span>
      <span className="min-w-0 flex-1 text-muted">
        <span className="text-fg">{label}</span>
        {item.text && " · "}
        {nodeId ? (
          <button className="underline decoration-dotted underline-offset-2 hover:text-fg" onClick={() => setSelection([nodeId])}>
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
  const last = thread.items.findLast((i) => i.kind === "user" || i.kind === "status");
  const role = thread.items.at(-1)?.role ?? last?.role ?? "ui";
  const secs = Math.max(0, Math.round((now - Date.parse(last?.at ?? thread.updatedAt)) / 1000));
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-muted">
      <span className="relative flex size-2">
        <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none ${ROLE_STYLE[role].dot}`} />
        <span className={`relative inline-flex size-2 rounded-full ${ROLE_STYLE[role].dot}`} />
      </span>
      <span>
        <span className={ROLE_STYLE[role].text}>{roleInfo(role).label}</span> {role === "critic" ? "revisando" : "trabajando"} ·{" "}
        {secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`}
      </span>
    </div>
  );
}

function EmptyChat({ role, onRole }: { role: AgentRole; onRole: (role: AgentRole) => void }) {
  const providers = useEditor((s) => s.providers);
  const none = providers.length > 0 && providers.every((p) => !p.available);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
      <div className="mt-4 flex flex-col gap-4">
        <div>
          <img src="/brand/icon-dark-32.png" srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x" alt="" width={32} height={32} className="mb-3" draggable={false} />
          <p className="text-[15px] font-semibold tracking-[-0.01em] text-fg">¿Qué diseñamos hoy?</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Elige quién trabaja. Los diseñadores construyen en el canvas y el Crítico revisa cada resultado hasta que esté bien.
          </p>
        </div>
        {none && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-2.5 text-[11.5px] text-fg">
            No encontré <code>claude</code> ni <code>codex</code> en el PATH del servidor. Instala uno y reinicia Jav Design.
          </p>
        )}
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Rol del agente">
          {ROLES.map((r) => (
            <button
              key={r.id}
              role="radio"
              aria-checked={role === r.id}
              onClick={() => onRole(r.id)}
              className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                role === r.id ? `${ROLE_STYLE[r.id].border} ${ROLE_STYLE[r.id].soft}` : "border-line hover:border-muted/40"
              }`}
            >
              <span className={`mt-1 size-2 shrink-0 rounded-full ${ROLE_STYLE[r.id].dot}`} />
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-fg">{r.label}</span>
                <span className="block text-[11.5px] leading-snug text-muted">{r.description}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <p className="text-[11px] font-medium text-muted">Prueba con</p>
          {SUGGESTIONS[role].map((s) => (
            <button
              key={s}
              onClick={() => window.dispatchEvent(new CustomEvent("jav:prompt", { detail: s }))}
              className="group flex items-center gap-2 rounded-xl bg-field px-3 py-2 text-left text-[12px] text-fg/80 transition-colors hover:bg-panel-hi hover:text-fg"
            >
              <span className="min-w-0 flex-1">{s}</span>
              <ArrowUpRight size={13} className="shrink-0 text-muted transition-colors group-hover:text-fg" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Compositor ────────────────────────────────────────────────────────

const PILL = "flex h-8 min-w-0 max-w-[170px] items-center gap-1.5 rounded-full px-2.5 text-[12px] text-muted transition-colors hover:bg-panel-hi hover:text-fg";
const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-fg transition-colors outline-none hover:bg-field focus-visible:bg-field focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

function Composer({ thread, prefs, setPrefs }: { thread: ChatThread | undefined; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);

  // Una conversación existente sigue con su agente; las nuevas usan la preferencia.
  const provider = thread?.provider ?? prefs.provider;
  const info = providers.find((p) => p.id === provider);
  const wanted = thread && prefs.provider !== provider ? thread.model : prefs.model;
  const model = info?.models.some((m) => m.id === wanted) ? wanted : (info?.models[0]?.id ?? "");
  const running = thread?.status === "running";
  const canSend = connected && !!text.trim() && !running && !!info?.available;
  const review = prefs.role === "critic" ? 0 : prefs.review;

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
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const submit = () => {
    if (!canSend) return;
    sendToAgent({ threadId: thread?.id ?? null, provider, model, prompt: text, role: prefs.role, review, withSelection: prefs.withSelection });
    setText("");
  };

  const selected = doc ? selection.map((id) => findResolved(doc, id)?.name ?? id) : [];
  const modelLabel = info?.models.find((m) => m.id === model)?.label ?? "Modelo";

  return (
    <div className="shrink-0 px-3 pt-2 pb-3">
      <div className="@container relative rounded-[22px] border border-line bg-field shadow-[0_2px_12px_rgba(0,0,0,0.25)] transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/15">
        {selected.length > 0 && prefs.withSelection && (
          <div className="flex px-2.5 pt-2.5">
            <span className="flex max-w-full items-center gap-1.5 rounded-full bg-panel-hi py-1 pr-1 pl-2.5 text-[11px] text-fg">
              <Crosshair size={11} className="shrink-0 text-accent" />
              <span className="truncate">
                {selected.slice(0, 2).join(", ")}
                {selected.length > 2 && <span className="text-muted"> +{selected.length - 2}</span>}
              </span>
              <button
                title="No enviar la selección"
                aria-label="No enviar la selección como contexto"
                onClick={() => setPrefs({ withSelection: false })}
                className="grid size-4 shrink-0 place-items-center rounded-full text-muted hover:bg-field hover:text-fg"
              >
                <X size={10} />
              </button>
            </span>
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          aria-label="Mensaje para el agente"
          placeholder={thread ? "Responde o pide un cambio…" : prefs.role === "critic" ? "¿Qué reviso?" : "Describe lo que quieres diseñar…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="block max-h-[200px] min-h-[44px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[13px] leading-relaxed text-fg outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          <Popover
            side="top"
            align="left"
            anchored
            label="Contexto y sugerencias"
            className="w-[260px]"
            trigger={(open) => (
              <button aria-label="Contexto y sugerencias" title="Contexto y sugerencias" className={`grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-panel-hi hover:text-fg ${open ? "bg-panel-hi text-fg" : ""}`}>
                <Plus size={17} />
              </button>
            )}
          >
            {(close) => (
              <>
                <button role="menuitemcheckbox" aria-checked={prefs.withSelection} className={MENU_ITEM} onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
                  <Crosshair size={14} className="text-muted" />
                  <span className="flex-1">Enviar la selección como contexto</span>
                  {prefs.withSelection && <Check size={14} className="text-accent" />}
                </button>
                <div className="mx-2 my-1 h-px bg-line" />
                <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted">Sugerencias</p>
                {SUGGESTIONS[prefs.role].map((s) => (
                  <button
                    key={s}
                    role="menuitem"
                    className={MENU_ITEM}
                    onClick={() => {
                      setText(s);
                      close();
                      input.current?.focus();
                    }}
                  >
                    <Sparkles size={14} className="shrink-0 text-muted" />
                    <span className="line-clamp-2">{s}</span>
                  </button>
                ))}
              </>
            )}
          </Popover>

          <RolePicker prefs={prefs} setPrefs={setPrefs} />

          <div className="ml-auto flex min-w-0 items-center gap-0.5">
            <Popover
              side="top"
              align="right"
              anchored
              label="Agente y modelo"
              className="w-[240px]"
              trigger={(open) => (
                <button aria-label={`Modelo: ${modelLabel}`} className={`${PILL} ${open ? "bg-panel-hi text-fg" : ""}`}>
                  <span className="truncate">{modelLabel}</span>
                  <ChevronDown size={13} className="-mr-0.5 shrink-0" />
                </button>
              )}
            >
              {(close) =>
                providers.map((p, i) => {
                  const locked = !!thread && thread.provider !== p.id;
                  return (
                    <div key={p.id}>
                      {i > 0 && <div className="mx-2 my-1 h-px bg-line" />}
                      <p className="flex items-center justify-between px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted">
                        {p.label}
                        {!p.available && <span>No instalado</span>}
                        {p.available && locked && <span>Fijo en esta conversación</span>}
                      </p>
                      {p.models.map((m) => (
                        <button
                          key={m.id}
                          role="menuitemradio"
                          aria-checked={provider === p.id && model === m.id}
                          disabled={!p.available || locked}
                          title={locked ? "Cada conversación sigue con su agente; abre una nueva para cambiarlo" : undefined}
                          className={MENU_ITEM}
                          onClick={() => {
                            setPrefs({ provider: p.id, model: m.id });
                            close();
                          }}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block">{m.label}</span>
                            <span className="block text-[11px] text-muted">{m.hint}</span>
                          </span>
                          {provider === p.id && model === m.id && <Check size={14} className="text-accent" />}
                        </button>
                      ))}
                    </div>
                  );
                })
              }
            </Popover>
            {running ? (
              <button
                title="Detener"
                aria-label="Detener"
                onClick={() => stopAgent(thread.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-opacity hover:opacity-85"
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                title={canSend ? "Enviar (Enter)" : text.trim() ? "No disponible" : "Escribe un mensaje"}
                aria-label="Enviar"
                disabled={!canSend}
                onClick={submit}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color] hover:opacity-85 disabled:bg-fg/15 disabled:text-fg/40 disabled:hover:opacity-100"
              >
                <ArrowUp size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RolePicker({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  const role = roleInfo(prefs.role);
  const review = prefs.role === "critic" ? 0 : prefs.review;
  return (
    <Popover
      side="top"
      align="left"
      anchored
      label="Rol del agente"
      className="w-[272px]"
      trigger={(open) => (
        <button aria-label={`Rol: ${role.label}`} className={`${PILL} ${open ? "bg-panel-hi text-fg" : ""}`}>
          <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[prefs.role].dot}`} />
          <span className="truncate @max-[330px]:hidden">{role.label}</span>
          {review > 0 && (
            <span title={`Crítica automática: ${review} ${review === 1 ? "ronda" : "rondas"}`} className="flex shrink-0 items-center gap-0.5 rounded-full bg-role-critic/15 px-1.5 py-px text-[11px] font-medium text-role-critic tabular-nums">
              <RefreshCw size={10} />
              {review}
            </span>
          )}
          <ChevronDown size={13} className="-mr-0.5 shrink-0" />
        </button>
      )}
    >
      {(close) => (
        <>
          <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted">Quién trabaja</p>
          {ROLES.map((r) => (
            <button
              key={r.id}
              role="menuitemradio"
              aria-checked={prefs.role === r.id}
              className={MENU_ITEM}
              onClick={() => {
                setPrefs({ role: r.id });
                close();
              }}
            >
              <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[r.id].dot}`} />
              <span className="min-w-0 flex-1">{r.label}</span>
              {prefs.role === r.id && <Check size={14} className="shrink-0 text-accent" />}
            </button>
          ))}
          <div className="mx-2 my-1 h-px bg-line" />
          <div className={`flex items-center gap-2 px-2.5 py-2 ${prefs.role === "critic" ? "opacity-40" : ""}`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] text-fg">Crítica automática</span>
              <span className="block text-[11px] leading-snug text-muted">
                {prefs.role === "critic" ? "No aplica al Crítico" : review === 0 ? "Desactivada" : `${review} ${review === 1 ? "ronda" : "rondas"} de revisión y corrección`}
              </span>
            </span>
            <div className="flex items-center rounded-full bg-field">
              <button
                aria-label="Menos rondas de crítica"
                disabled={prefs.role === "critic" || prefs.review <= 0}
                onClick={() => setPrefs({ review: prefs.review - 1 })}
                className="grid size-7 place-items-center rounded-full text-muted hover:text-fg disabled:opacity-30"
              >
                <Minus size={12} />
              </button>
              <span className="w-4 text-center text-[12px] text-fg tabular-nums">{review}</span>
              <button
                aria-label="Más rondas de crítica"
                disabled={prefs.role === "critic" || prefs.review >= MAX_REVIEW_ROUNDS}
                onClick={() => setPrefs({ review: prefs.review + 1 })}
                className="grid size-7 place-items-center rounded-full text-muted hover:text-fg disabled:opacity-30"
              >
                <Plus size={12} />
              </button>
            </div>
          </div>
        </>
      )}
    </Popover>
  );
}

function ActivityList() {
  const activity = useEditor((s) => s.activity);
  const setSelection = useEditor((s) => s.setSelection);
  const entries = [...activity].reverse();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {entries.length === 0 && <p className="px-2 py-6 text-center text-[12px] text-muted">Todavía no hay cambios en esta sesión.</p>}
      {entries.map((a) => (
        <button
          key={a.id}
          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-field"
          onClick={() => a.nodeIds.length && setSelection(a.nodeIds.filter((id) => !!document.querySelector(`[data-jav-id="${CSS.escape(id)}"]`)).slice(0, 20))}
        >
          <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.agent === "Tú" ? "bg-muted" : "bg-agent"}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] text-fg">
              <b className="font-semibold">{a.agent}</b> · {a.summary}
            </span>
            <span className="text-[11px] text-muted">{new Date(a.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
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
      <pre key={i} className="my-1.5 overflow-x-auto rounded-lg bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-fg">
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
                <ul key={j} className="my-1.5 list-disc space-y-1 pl-4 marker:text-muted">
                  {lines.map((l, k) => (
                    <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={j} className="my-1.5 first:mt-0 last:mb-0">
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
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\b[a-z0-9]{6}\b(?=\s*$))/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <b key={i} className="font-semibold">{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <CodeSpan key={i} text={part.slice(1, -1)} />;
    if (/^[a-z0-9]{6}$/.test(part)) return <CodeSpan key={i} text={part} bare />;
    return part;
  });
}

/** `código` en mensajes: si es un id del documento, se vuelve un chip que selecciona el nodo. */
function CodeSpan({ text, bare = false }: { text: string; bare?: boolean }) {
  // El selector devuelve un string: findResolved crea objetos nuevos para instancias y haría re-render infinito.
  const name = useEditor((s) => {
    if (!s.doc || !/^[\w/-]+$/.test(text)) return null;
    const node = findResolved(s.doc, text);
    return node ? (node.name ?? text) : null;
  });
  if (!name) return bare ? text : <code className="rounded bg-canvas px-1 py-px font-mono text-[11px]">{text}</code>;
  return (
    <button
      title={`Seleccionar ${text}`}
      onClick={() => useEditor.getState().setSelection([text])}
      className="mx-px inline-flex max-w-full items-baseline rounded bg-accent/15 px-1 font-medium text-accent-soft transition-colors hover:bg-accent/25"
    >
      <span className="truncate">{name}</span>
    </button>
  );
}
