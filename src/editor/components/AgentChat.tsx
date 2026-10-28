import {
  ArrowDown,
  ArrowUp,
  Camera,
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
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MAX_ATTACHMENTS, MAX_REVIEW_ROUNDS, ROLES, humanizeToolNames, toolLabel, type AgentProvider, type AgentRole, type ChatItem, type ChatThread } from "../../core/chat.ts";
import { defaultSettings, type AgentSettings } from "../../core/agentSettings.ts";
import { pageById } from "../../core/pages.ts";
import { findResolved } from "../../core/resolve.ts";
import { MAX_MESSAGE, addCapture, addFiles, detachTray, filesOf, isUploading, pruneTrays, releaseTray, restoreTray, setDraft, switchTray, trayKeyOf, useTray, type TrayItem } from "../lib/attachments.ts";
import { layerName } from "../lib/doc.ts";
import { onAgentError, removeThread, sendToAgent, stopAgent } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";
import { DEFAULT_MODE, normalizeSettings, permissionMode, planAllowed, settingsToSend, togglePlan } from "../lib/agentModes.ts";
import { ModelPicker, PermissionsPicker, PILL, PlanCard, PlanToggle } from "./AgentSettings.tsx";
import { AttachButton, AttachmentTray, DropZone, MessageImages } from "./ChatAttachments.tsx";
import { Popover } from "./Popover.tsx";

const PREFS_KEY = "jav.agent.prefs";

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
  role: AgentRole;
  review: number;
  withSelection: boolean;
  /** Ajustes recordados por proveedor (modelo, esfuerzo, plan, permisos, presupuesto). */
  settings: Record<AgentProvider, AgentSettings>;
}

const DEFAULT_PREFS: Prefs = {
  provider: "claude",
  role: "ui",
  review: 1,
  withSelection: true,
  settings: { claude: defaultSettings("claude"), codex: defaultSettings("codex") },
};

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs> & { model?: string };
    const provider = saved.provider === "codex" ? "codex" : "claude";
    // Preferencias anteriores solo guardaban `model` del proveedor elegido.
    const legacy = (p: AgentProvider) => (p === provider ? saved.model : undefined);
    return {
      ...DEFAULT_PREFS,
      ...saved,
      provider,
      settings: {
        claude: normalizeSettings("claude", saved.settings?.claude, legacy("claude")),
        codex: normalizeSettings("codex", saved.settings?.codex, legacy("codex")),
      },
    };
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

  // Bandeja y borrador son por hilo (viven en el store de adjuntos, fuera del compositor, para sobrevivir a la vista de
  // actividad): al cambiar de conversación se muestra la de ese hilo y las imágenes no viajan a otro agente.
  // Layout effect: el cambio se aplica antes de pintar, sin un fotograma con la bandeja del hilo anterior.
  useLayoutEffect(() => switchTray(trayKeyOf(activeId)), [activeId]);
  // Hilo borrado: se descartan su bandeja y su borrador (y se liberan sus object URLs).
  useEffect(() => pruneTrays((key) => key in threads), [threads]);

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
          {thread ? <Conversation key={thread.id} thread={thread} /> : <EmptyChat role={prefs.role} onRole={(role) => setPrefs({ role })} />}
          <Composer thread={thread} prefs={prefs} setPrefs={setPrefs} />
        </>
      )}
    </div>
  );
}

function HeaderButton({ title, onClick, active, children }: { title: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      data-tip={title}
      aria-label={title}
      onClick={onClick}
      className={`grid size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${active ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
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
  const fullTitle = thread?.title ?? "Nueva conversación";
  const title = <span className="truncate">{fullTitle}</span>;
  if (list.length === 0) return <div data-tip={fullTitle} className="flex min-w-0 px-2 text-[13px] font-medium text-fg">{title}</div>;
  return (
    <div className="min-w-0">
      <Popover
        align="left"
        className="w-[300px]"
        label="Conversaciones"
        trigger={(open) => (
          <button
            aria-label="Cambiar de conversación"
            data-tip={fullTitle}
            className={`flex max-w-full items-center gap-1 rounded-lg px-2 py-1.5 text-[13px] font-medium text-fg hover:bg-field focus-visible:outline-offset-[-2px] ${open ? "bg-field" : ""}`}
          >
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
                    data-tip="Borrar conversación"
                    aria-label={`Borrar «${t.title}»`}
                    onClick={() => setConfirming(t.id)}
                    className="grid size-6 shrink-0 place-items-center rounded-md text-muted opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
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

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Conversation({ thread }: { thread: ChatThread }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const count = thread.items.length;
  const lastStatus = thread.items.at(-1)?.status;

  // Entradas ya presentes al abrir el hilo: no se animan (solo las nuevas).
  const seen = useRef<{ id: string; ids: Set<number> }>({ id: "", ids: new Set() });
  if (seen.current.id !== thread.id) seen.current = { id: thread.id, ids: new Set(thread.items.map((i) => i.id)) };
  // Marca de tiempo hasta la que el scroll suave en curso no cuenta como "el usuario se alejó".
  // Termina con `scrollend` si el navegador lo tiene (tope de seguridad 1,5 s); si no, a los 450 ms.
  const autoUntil = useRef(0);
  const stopAutoEnd = useRef<(() => void) | null>(null);
  const lastThread = useRef("");

  const cancelAuto = () => {
    autoUntil.current = 0;
    stopAutoEnd.current?.();
    stopAutoEnd.current = null;
  };

  const smoothToBottom = (el: HTMLDivElement) => {
    cancelAuto();
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
    if ("onscrollend" in el) {
      autoUntil.current = Date.now() + 1500;
      el.addEventListener("scrollend", cancelAuto, { once: true });
      stopAutoEnd.current = () => el.removeEventListener("scrollend", cancelAuto);
    } else autoUntil.current = Date.now() + 450;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => cancelAuto, []);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !stick.current) return;
    const switched = lastThread.current !== thread.id;
    lastThread.current = thread.id;
    if (switched || prefersReducedMotion()) el.scrollTop = el.scrollHeight;
    else smoothToBottom(el);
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
    if (prefersReducedMotion()) {
      cancelAuto();
      el.scrollTop = el.scrollHeight;
    } else smoothToBottom(el);
  };

  // Nueva = no estaba al abrir el hilo y se creó hace pocos segundos (evita animar cargas tardías).
  const isNew = (i: ChatItem) => !seen.current.ids.has(i.id) && (!i.at || Date.now() - Date.parse(i.at) < 5000);
  let lastRole: AgentRole | null = null;
  let lastUserRole: AgentRole | null = null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scroller}
      // Si el usuario toma el control durante un scroll automático, deja de ignorar sus movimientos.
      onWheel={cancelAuto}
      onTouchMove={cancelAuto}
      onKeyDown={cancelAuto}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (Date.now() < autoUntil.current) return;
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
            <div key={first.id} className={`flex flex-col gap-2.5 ${isNew(first) ? "animate-fade-in motion-reduce:animate-none" : ""}`}>
              {header && <RoleHeader role={role} />}
              {Array.isArray(entry) ? <ToolGroup items={entry} /> : <Message item={entry} showTarget={showTarget} />}
            </div>
          );
        })}
        {thread.status === "running" && <Working thread={thread} />}
        <PlanCard key={`${thread.id}-${thread.items.length}`} thread={thread} />
        {thread.status !== "running" && typeof thread.costUsd === "number" && thread.costUsd > 0 && (
          <p className="pt-1 text-center text-[11px] text-muted">Costo de la conversación · ${thread.costUsd.toFixed(3)}</p>
        )}
      </div>
    </div>
      {away && (
        <button
          onClick={toBottom}
          className="absolute bottom-2 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-panel-hi px-3 text-[11.5px] text-fg shadow-lg shadow-black/40 transition-colors duration-150 hover:bg-field motion-reduce:transition-none"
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

/** Cuerpo de un mensaje: solo depende del texto. Los ids se resuelven dentro de chips pequeños con selectores propios. */
const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <>{renderMarkdown(text)}</>;
});

function AgentText({ item }: { item: ChatItem }) {
  return (
    <div className={`border-l-2 pl-3 text-[12.5px] leading-relaxed text-fg ${ROLE_STYLE[item.role ?? "ui"].rail}`}>
      <Markdown text={humanizeToolNames(item.text)} />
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
        {!!item.attachments?.length && <MessageImages attachments={item.attachments} />}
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
  if (item.role === "critic") return <Critique text={humanizeToolNames(item.text)} />;
  return <AgentText item={item} />;
}

const SEVERITY: Record<string, string> = {
  alta: "bg-danger/15 text-danger",
  media: "bg-role-critic/15 text-role-critic",
  baja: "bg-fg/8 text-fg/75",
};

/** Mensaje del Crítico: hallazgos con severidad y veredicto destacado. */
const Critique = memo(function Critique({ text }: { text: string }) {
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
});

function ToolGroup({ items }: { items: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const failed = items.filter((i) => i.status === "error").length;
  const collapsible = items.length > 3;
  // Plegado: los errores nunca se esconden; además, el paso más reciente.
  const shown = open || !collapsible ? items : items.filter((i, k) => i.status === "error" || k === items.length - 1);
  return (
    <div className="rounded-xl border border-line px-2 py-1.5">
      {collapsible && (
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-[11px] text-muted transition-colors duration-150 hover:text-fg motion-reduce:transition-none">
          <ChevronDown size={12} className={`transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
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
  const label = toolLabel(item.tool);
  // Un resumen que empieza por un id ("fo5ha6" o "fo5ha6 · Error: …"): si la capa existe, chip con su nombre;
  // si no existe y tiene forma de id generado, se oculta; cualquier otro texto se muestra tal cual.
  const m = item.text ? ID_LEAD.exec(item.text) : null;
  const id = m?.[1] ?? "";
  const name = useLayerName(id);
  const hidden = !!id && !name && GENERATED_ID.test(id);
  const rest = name || hidden ? (m?.[2] ?? "") : (item.text ?? "");
  const parts = [name ? "chip" : null, rest || null].filter(Boolean).length;
  return (
    <div className="flex items-start gap-2 px-1 py-[3px] text-[11.5px]" data-tip={hidden ? `Id: ${id}` : undefined}>
      <span className="mt-[2px] shrink-0">
        {item.status === "running" && <LoaderCircle size={12} className="animate-spin text-agent motion-reduce:animate-none" />}
        {item.status === "done" && <Check size={12} className="text-ok" />}
        {item.status === "error" && <X size={12} className="text-danger" />}
      </span>
      <span className="min-w-0 flex-1 text-muted">
        <span className="text-fg">{label}</span>
        {parts > 0 && " · "}
        {name && <LayerChip id={id} name={name} />}
        {name && rest && " · "}
        {rest && <span className="break-words">{rest}</span>}
      </span>
    </div>
  );
}

/** Posible id al inicio del resumen (sin espacios), opcionalmente seguido de " · detalle". */
const ID_LEAD = /^([\w/-]+)(?: · ([\s\S]*))?$/;

/** Forma de un id generado por Jav (src/core/id.ts): 6 caracteres [a-z0-9], empieza por letra y, para no confundirlo con una palabra, con algún dígito. */
const GENERATED_ID = /^(?=[a-z0-9]*\d)[a-z][a-z0-9]{5}$/;

/** Nombre de la capa `id` (o su tipo en español si no tiene nombre); null si no existe. Devuelve string: nunca objetos en el selector. */
function useLayerName(id: string): string | null {
  return useEditor((s) => {
    if (!id || !s.doc || !/^[\w/-]+$/.test(id)) return null;
    const node = findResolved(s.doc, id);
    return node ? layerName(node) : null;
  });
}

/** ¿Hay que ocultar este id? Solo si no existe en el documento y tiene forma de id generado. Devuelve boolean estable. */
function useHiddenId(id: string): boolean {
  return useEditor((s) => GENERATED_ID.test(id) && !(s.doc && findResolved(s.doc, id)));
}

/** Chip clicable con el nombre de una capa; selecciona la capa en el lienzo. */
function LayerChip({ id, name }: { id: string; name: string }) {
  const label = `Seleccionar «${name}» en el lienzo`;
  return (
    <button
      data-tip={label}
      aria-label={label}
      onClick={() => useEditor.getState().setSelection([id])}
      className="mx-px inline-flex max-w-full items-baseline rounded-md bg-accent/15 px-1.5 font-medium text-accent-soft transition-colors duration-150 hover:bg-accent/25 motion-reduce:transition-none"
    >
      <span className="truncate">{name}</span>
    </button>
  );
}

function Working({ thread }: { thread: ChatThread }) {
  // Contador de tiempo transcurrido: solo este componente se re-renderiza; un setTimeout por tick, alineado al siguiente segundo.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 1000 - (now % 1000) + 5);
    return () => clearTimeout(t);
  }, [now]);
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
            Elige quién trabaja y describe lo que necesitas.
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
              className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors duration-150 motion-reduce:transition-none ${
                role === r.id ? `${ROLE_STYLE[r.id].border} ${ROLE_STYLE[r.id].soft}` : "border-line hover:border-muted/40"
              }`}
            >
              <span className={`mt-1 size-2 shrink-0 rounded-full ${ROLE_STYLE[r.id].dot}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium text-fg">{r.label}</span>
                <span className="block text-[11.5px] leading-snug text-muted">{r.description}</span>
              </span>
              {role === r.id && <Check size={14} className={`mt-0.5 shrink-0 ${ROLE_STYLE[r.id].text}`} />}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <p className="text-[11px] font-medium text-muted">Prueba con</p>
          {SUGGESTIONS[role].map((s) => (
            <button
              key={s}
              onClick={() => window.dispatchEvent(new CustomEvent("jav:prompt", { detail: s }))}
              data-tip="Usar esta sugerencia"
              className="flex items-center gap-2 rounded-xl bg-field px-3 py-2 text-left text-[12px] text-fg/80 transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg"
            >
              <Sparkles size={13} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1">{s}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Compositor ────────────────────────────────────────────────────────

const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none outline-none hover:bg-field focus-visible:bg-field focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Envío a la espera de confirmación: si el servidor rechaza ese envío (`agent:error` con su `ref`), texto y adjuntos vuelven al compositor. */
interface PendingSend {
  ref: string;
  /** Bandeja (hilo) desde la que se envió: si falla, texto e imágenes vuelven ahí aunque se haya cambiado de hilo. */
  tray: string;
  text: string;
  items: TrayItem[];
  at: number;
}

function Composer({
  thread,
  prefs,
  setPrefs,
}: {
  thread: ChatThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
}) {
  const text = useTray((s) => s.draft);
  const setText = setDraft;
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const tray = useTray((s) => s.items);
  // Aviso para lectores de pantalla solo cuando el plan cambia con el atajo (con el botón ya lo dice aria-pressed).
  const [planNotice, setPlanNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<PendingSend | null>(null);

  // Una conversación existente sigue con su agente; las nuevas usan la preferencia.
  const provider = thread?.provider ?? prefs.provider;
  const info = providers.find((p) => p.id === provider);
  const settings = prefs.settings[provider];
  const setSettings = (next: AgentSettings) => setPrefs({ settings: { ...prefs.settings, [provider]: next } });
  const running = thread?.status === "running";
  const planPending = !!thread?.pendingPlan?.ready && !running;
  const uploading = isUploading(tray);
  const full = tray.length >= MAX_ATTACHMENTS;
  const canSend = connected && !!text.trim() && !running && !!info?.available && !uploading;
  const sendTitle = uploading
    ? "Esperando a que suban las imágenes"
    : !text.trim()
      ? tray.length
        ? "Escribe un mensaje para enviar las imágenes"
        : "Escribe un mensaje"
      : canSend
        ? "Enviar"
        : "No disponible";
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

  // Confirmación del último envío: llega su mensaje al hilo (éxito) o su propio `agent:error` (se restaura).
  // Otros avisos de error (de otra acción del editor) no cuentan: restaurar entonces duplicaría el envío.
  useEffect(() => {
    const settle = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      releaseTray(p.items);
    };
    const unsub = useEditor.subscribe((s, prev) => {
      const p = pending.current;
      if (!p) return;
      if (s.threads !== prev.threads) {
        const sent = p.text.trim();
        const arrived = Object.values(s.threads).some((t) =>
          t.items.some((i) => i.kind === "user" && i.text.trim() === sent && Date.parse(i.at) >= p.at - 5000),
        );
        if (arrived) return settle();
      }
    });
    const unsubError = onAgentError((ref) => {
      const p = pending.current;
      if (!p || p.ref !== ref) return;
      pending.current = null;
      setDraft((cur) => (cur.trim() ? cur : p.text), p.tray);
      restoreTray(p.items, p.tray);
    });
    const timer = setInterval(() => pending.current && Date.now() - pending.current.at > 20000 && settle(), 5000);
    return () => {
      unsub();
      unsubError();
      clearInterval(timer);
      settle();
    };
  }, []);

  const submit = () => {
    if (!canSend) return;
    const attachments = tray.flatMap((i) => (i.attachment ? [i.attachment] : []));
    const ref = sendToAgent({ threadId: thread?.id ?? null, provider, settings: settingsToSend(settings, prefs.role), prompt: text, role: prefs.role, review, withSelection: prefs.withSelection, attachments });
    if (pending.current) releaseTray(pending.current.items);
    const sent = detachTray();
    pending.current = { ref, tray: sent.tray, text, items: sent.items, at: Date.now() };
    setText("");
  };

  const selected = doc ? selection.map((id) => findResolved(doc, id)?.name ?? id) : [];
  // El plan solo tiene sentido si el agente puede cambiar algo: ni en Solo lectura ni con el Crítico.
  const planAvailable = planAllowed(settings, prefs.role);
  const planOn = planAvailable && settings.plan;
  const switchPlan = () => planAvailable && setSettings(togglePlan(settings));
  // Permisos o plan con texto en la fila: el esfuerzo del modelo se esconde antes para no truncar el modelo.
  const permsLabeled = permissionMode(settings.permissions) !== DEFAULT_MODE && prefs.role !== "critic";
  const crowded = planOn || permsLabeled;

  return (
    <div className="shrink-0 px-3 pt-2 pb-3">
      <DropZone className="@container relative rounded-[22px] border border-line bg-field shadow-[0_2px_12px_rgba(0,0,0,0.25)] transition-[border-color] duration-150 motion-reduce:transition-none has-[textarea:focus]:border-accent/50">
        <AttachmentTray />
        {selected.length > 0 && prefs.withSelection && (
          <div className="flex px-2.5 pt-2.5">
            <span className="flex max-w-full items-center gap-1.5 rounded-full bg-panel-hi py-1 pr-1 pl-2.5 text-[11px] text-fg">
              <Crosshair size={11} className="shrink-0 text-accent-soft" />
              <span className="truncate">
                {selected.slice(0, 2).join(", ")}
                {selected.length > 2 && <span className="text-muted"> +{selected.length - 2}</span>}
              </span>
              <button
                data-tip="No enviar la selección"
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
          placeholder={
            planPending
              ? "Aprueba el plan o escribe otro encargo…"
              : planOn
                ? thread
                  ? "Pide un cambio: primero verás un plan…"
                  : "Pide algo: primero verás un plan…"
                : thread
                  ? "Responde o pide un cambio…"
                  : prefs.role === "critic"
                    ? "¿Qué reviso?"
                    : "Describe lo que quieres diseñar…"
          }
          onChange={(e) => setText(e.target.value)}
          aria-keyshortcuts={planAvailable ? "Shift+Tab" : undefined}
          onPaste={(e) => {
            // Imágenes del portapapeles: se adjuntan. Texto sin imágenes: pegado normal.
            const files = filesOf(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            void addFiles(files);
          }}
          onKeyDown={(e) => {
            const composing = e.nativeEvent.isComposing || e.keyCode === 229;
            // Mayús+Tab alterna el plan (como Claude Code), pero solo con el campo vacío: con texto, o sin plan
            // disponible, navega hacia atrás como siempre y el foco nunca queda atrapado.
            if (e.key === "Tab" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !composing && planAvailable && text === "") {
              e.preventDefault();
              if (e.repeat) return;
              setPlanNotice(settings.plan ? "Modo plan desactivado" : "Modo plan activado");
              switchPlan();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !composing) {
              e.preventDefault();
              submit();
            }
          }}
          className="block max-h-[200px] min-h-[44px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[13px] leading-relaxed text-fg outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5 @max-[340px]:gap-0 @max-[340px]:px-1">
          <div className="shrink-0">
            <Popover
              side="top"
              align="left"
              anchored
              label="Contexto y sugerencias"
              className="w-[260px]"
              trigger={(open) => (
                <button
                  aria-label="Contexto y sugerencias"
                  data-tip="Contexto y sugerencias"
                  className={`grid size-8 place-items-center rounded-full text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:outline-offset-0 @max-[340px]:size-7 ${open ? "bg-panel-hi text-fg" : ""}`}
                >
                  <Plus size={17} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <button
                    role="menuitem"
                    aria-disabled={full || !doc || undefined}
                    data-tip={full ? MAX_MESSAGE : !doc ? "No hay ningún documento abierto" : undefined}
                    // Deshabilitada: se atenúa la opción pero no el motivo, que debe leerse (AA).
                    className={`${MENU_ITEM} ${full || !doc ? "cursor-not-allowed" : ""}`}
                    onClick={() => {
                      if (full || !doc) return;
                      close();
                      void addCapture();
                      input.current?.focus();
                    }}
                  >
                    <Camera size={14} className={`text-muted ${full || !doc ? "opacity-50" : ""}`} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={full || !doc ? "opacity-50" : undefined}>{selection.length ? "Adjuntar captura de la selección" : "Adjuntar captura del canvas"}</span>
                      {(full || !doc) && <span className="text-[11px] text-muted">{full ? MAX_MESSAGE : "No hay ningún documento abierto"}</span>}
                    </span>
                  </button>
                  <button role="menuitemcheckbox" aria-checked={prefs.withSelection} className={MENU_ITEM} onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
                    <Crosshair size={14} className="text-muted" />
                    <span className="flex-1">Enviar la selección como contexto</span>
                    {prefs.withSelection && <Check size={14} className="text-accent-soft" />}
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
          </div>
          <AttachButton />
          <RolePicker prefs={prefs} setPrefs={setPrefs} />
          <ModelPicker
            provider={provider}
            settings={settings}
            lockedTo={thread?.provider ?? null}
            crowded={crowded}
            onPickModel={(p, model) => setPrefs({ provider: p, settings: { ...prefs.settings, [p]: { ...prefs.settings[p], model } } })}
            onChange={setSettings}
          />
          <PermissionsPicker settings={settings} critic={prefs.role === "critic"} onChange={setSettings} />
          <PlanToggle
            on={settings.plan}
            available={planAvailable}
            squeeze={permsLabeled}
            onToggle={() => {
              setPlanNotice("");
              switchPlan();
            }}
          />
          <span className="sr-only" aria-live="polite">
            {planNotice}
          </span>

          <div className="ml-auto flex shrink-0 items-center">
            {running ? (
              <button
                data-tip="Detener"
                aria-label="Detener"
                onClick={() => stopAgent(thread.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                data-tip={sendTitle}
                data-tip-key={canSend ? "↵" : undefined}
                aria-label="Enviar"
                disabled={!canSend}
                onClick={submit}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] disabled:bg-fg/15 disabled:text-fg/40 disabled:hover:opacity-100 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <ArrowUp size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </DropZone>
    </div>
  );
}

/** Abreviatura del rol en la píldora cuando el compositor es estrecho. */
const ROLE_SHORT: Record<AgentRole, string> = { ui: "UI", ux: "UX", critic: "Crít." };

function RolePicker({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  const role = roleInfo(prefs.role);
  const review = prefs.role === "critic" ? 0 : prefs.review;
  const rounds = `Crítica automática: ${review} ${review === 1 ? "ronda" : "rondas"}`;
  return (
    <div className="shrink-0">
      <Popover
        side="top"
        align="left"
        anchored
        label="Rol del agente"
        className="w-[280px] max-h-[min(440px,70vh)] overflow-y-auto"
        trigger={(open) => (
          <button
            aria-label={review > 0 ? `Rol: ${role.label}. ${rounds}` : `Rol: ${role.label}`}
            data-tip={review > 0 ? `${role.label} · ${rounds}` : role.label}
            className={`${PILL} ${open ? "bg-panel-hi text-fg" : ""}`}
          >
            <span className={`size-2 shrink-0 rounded-full ${ROLE_STYLE[prefs.role].dot}`} />
            <span className="whitespace-nowrap @max-[600px]:hidden">{role.label}</span>
            <span className="text-[11px] font-medium whitespace-nowrap @min-[600px]:hidden">{ROLE_SHORT[prefs.role]}</span>
            {review > 0 && (
              <span aria-hidden className="flex shrink-0 items-center gap-0.5 rounded-full bg-panel-hi px-1.5 py-px text-[11px] font-medium text-muted-hi tabular-nums @max-[600px]:hidden">
                <RefreshCw size={10} />
                {review}
              </span>
            )}
            <ChevronDown size={13} aria-hidden className="-mr-0.5 shrink-0 @max-[440px]:hidden" />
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
                {prefs.role === r.id && <Check size={14} className="shrink-0 text-accent-soft" />}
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
    </div>
  );
}

const PAGE_CHIP_MAX = 24;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function ActivityList() {
  const activity = useEditor((s) => s.activity);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const entries = [...activity].reverse();
  // Va a la página de la entrada (si es otra) y selecciona sus nodos que sigan existiendo.
  const open = (a: (typeof activity)[number]) => {
    const state = useEditor.getState();
    const target = a.pageId && state.doc && pageById(state.doc, a.pageId) ? a.pageId : null;
    if (target && target !== state.pageId) state.setPage(target);
    const doc = useEditor.getState().doc;
    const ids = doc ? a.nodeIds.filter((id) => !!findResolved(doc, id)).slice(0, 20) : [];
    if (ids.length) useEditor.getState().setSelection(ids);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {entries.length === 0 && <p className="px-2 py-6 text-center text-[12px] text-muted">Todavía no hay cambios en esta sesión.</p>}
      {entries.map((a) => {
        const page = a.pageId && a.pageId !== pageId && doc ? pageById(doc, a.pageId) : undefined;
        return (
          <button
            key={a.id}
            data-tip={page ? `Ir a la página «${page.name}»` : undefined}
            className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-field focus-visible:outline-offset-[-2px]"
            onClick={() => open(a)}
          >
            <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.agent === "Tú" ? "bg-muted" : "bg-agent"}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] text-fg">
                <b className="font-semibold">{a.agent}</b> · {a.summary}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                <span className="shrink-0">{new Date(a.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                {page && (
                  <span className="min-w-0 truncate rounded-md bg-accent/15 px-1.5 font-medium text-accent-soft">en «{clip(page.name, PAGE_CHIP_MAX)}»</span>
                )}
              </span>
            </span>
          </button>
        );
      })}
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
            // Párrafo que es solo un id (con backticks balanceados o sin ellos): chip si existe, oculto si es un id generado que ya no existe.
            const lone = /^(`?)([\w/-]+)\1$/.exec(para.trim());
            if (lone) return <IdParagraph key={j} id={lone[2]!} raw={para.trim()} />;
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

function IdParagraph({ id, raw }: { id: string; raw: string }) {
  const hidden = useHiddenId(id);
  if (hidden) return null;
  return <p className="my-1.5 first:mt-0 last:mb-0">{raw.startsWith("`") ? inline(raw) : <CodeSpan text={id} bare />}</p>;
}

function inline(text: string): ReactNode {
  // Partes impares: **negrita**, `código` (backticks balanceados) o un posible id suelto al final de la línea; pares: texto.
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\b[a-z0-9]{6}\b(?=\s*$))/g);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i % 2 === 0) {
      if (part) out.push(part);
      continue;
    }
    if (part.startsWith("**") && part.endsWith("**")) out.push(<b key={i} className="font-semibold">{part.slice(2, -2)}</b>);
    else if (part.startsWith("`") && part.endsWith("`")) {
      const before = parts[i - 1] ?? "";
      const after = parts[i + 1] ?? "";
      // "Nombre (`id`)": el chip ya muestra el nombre, así que se decide al resolver (ParenCodeSpan).
      if (/\(\s*$/.test(before) && /^\s*\)/.test(after) && out.at(-1) === before && before) {
        out.pop();
        out.push(<ParenCodeSpan key={i} text={part.slice(1, -1)} before={before} after={after} />);
        i++;
      } else out.push(<CodeSpan key={i} text={part.slice(1, -1)} />);
    } else out.push(<CodeSpan key={i} text={part} bare />);
  }
  return out;
}

/** "… Nombre (`id`) …": si el id es una capa llamada así, solo el chip (sin nombre repetido ni paréntesis). */
function ParenCodeSpan({ text, before, after }: { text: string; before: string; after: string }) {
  const name = useLayerName(text);
  const lead = before.replace(/\s*\(\s*$/, "");
  if (name && lead.endsWith(name)) {
    return (
      <>
        {lead.slice(0, lead.length - name.length)}
        <LayerChip id={text} name={name} />
        {after.replace(/^\s*\)/, "")}
      </>
    );
  }
  return (
    <>
      {before}
      <CodeSpan text={text} />
      {after}
    </>
  );
}

/** `código` en mensajes: si es un id del documento, se vuelve un chip con el nombre de la capa. */
function CodeSpan({ text, bare = false }: { text: string; bare?: boolean }) {
  const name = useLayerName(text);
  if (!name) return bare ? text : <code className="rounded bg-canvas px-1 py-px font-mono text-[11px]">{text}</code>;
  return <LayerChip id={text} name={name} />;
}
