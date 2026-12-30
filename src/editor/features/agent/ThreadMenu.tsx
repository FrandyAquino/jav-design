import { ChevronDown, MessageSquare, MessageSquarePlus, PencilLine, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { THREAD_TITLE_MAX, type ChatThread } from "../../../core/agents/chat.ts";
import { cancelAgentReplyFocus, removeThread, renameThread } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { selectionChipContext } from "./emptyChatModel.ts";
import { groupColorVar, isLead, LEAD_TITLE, threadSubtitle } from "./groupModel.ts";
import { groupThreads, threadDate } from "./threadMenuModel.ts";

/**
 * Título de la conversación y menú «Conversaciones» (Pen · «Popover · Conversaciones»): buscador, la conversación
 * nueva arriba cuando está abierta y el resto agrupado por fecha. Sin conversaciones no hay menú: solo el título.
 */
export function ThreadMenu({ thread, onNewConversation }: { thread: ChatThread | undefined; onNewConversation: () => void }) {
  const hasThreads = useEditor((s) => Object.keys(s.threads).length > 0);
  const fullTitle = thread?.title ?? "Nueva conversación";
  // Escape cierra antes lo que hay abierto dentro (confirmar borrado, cambiar nombre) que el menú.
  const escape = useRef<(() => boolean) | null>(null);
  const title = <span className="truncate">{fullTitle}</span>;
  if (!hasThreads) return <div data-tip={fullTitle} className="jav-thread-title">{title}</div>;
  return (
    <div className="min-w-0">
      <Popover
        align="left"
        className="jav-agent-menu w-[304px]"
        label="Conversaciones"
        onEscape={() => escape.current?.() ?? false}
        trigger={(open) => (
          <button aria-label="Cambiar de conversación" data-tip={fullTitle} data-state={open ? "open" : "closed"} className="jav-thread-title jav-thread-trigger focus-visible:outline-offset-[-2px]">
            {title}
            <ChevronDown size={13} aria-hidden className="shrink-0" />
          </button>
        )}
      >
        {(close) => <ThreadList thread={thread} escape={escape} close={close} onNewConversation={onNewConversation} />}
      </Popover>
    </div>
  );
}

/** Contenido del menú: solo existe con el menú abierto, así las suscripciones a la selección no viven en el chat. */
function ThreadList({ thread, escape, close, onNewConversation }: { thread: ChatThread | undefined; escape: { current: (() => boolean) | null }; close: () => void; onNewConversation: () => void }) {
  const threads = useEditor((s) => s.threads);
  const setActive = useEditor((s) => s.setActiveThread);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);
  useEffect(() => {
    escape.current = () => {
      if (!confirming && !renaming) return false;
      setConfirming(null);
      setRenaming(null);
      if (renaming) focusRow("rename", renaming);
      else if (confirming) focusRow("remove", confirming);
      return true;
    };
    return () => { escape.current = null; };
  }, [escape, confirming, renaming]);
  const now = Date.now();
  // Barato y solo con el menú abierto: sin memo, así «Ahora»/la hora y los grupos siempre usan el reloj de este render.
  const groups = groupThreads(Object.values(threads), query, now);
  const context = selectionChipContext(doc, selection);
  const fresh = !thread && !query.trim();

  return (
    <div className="jav-thread-menu">
      <div className="jav-am-search-wrap">
        <label className="jav-am-search">
          <Search size={13} aria-hidden />
          <input autoFocus aria-label="Buscar conversaciones" placeholder="Buscar conversaciones" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div role="group" aria-label="Conversaciones" className="jav-am-list max-h-[min(420px,60vh)] overflow-y-auto">
        {fresh && (
          <>
            <p className="jav-am-group">{groups[0]?.label ?? "Esta semana"}</p>
            {/* Acción, no opción: ya estás en ella (relieve), y las conversaciones siguen siendo los únicos `menuitemradio`. */}
            <button role="menuitem" aria-current="true" data-current className="jav-am-item" data-top onClick={() => { onNewConversation(); close(); }}>
              <MessageSquarePlus size={14} aria-hidden className="jav-am-icon" />
              <span className="jav-am-text">
                <span>Nueva conversación</span>
                <span className="truncate">Sin mensajes{context.count === 1 ? ` · ${context.names[0]} como contexto` : context.count > 1 ? ` · ${context.count} capas como contexto` : ""}</span>
              </span>
              <span className="jav-am-right">Ahora</span>
            </button>
          </>
        )}
        {groups.map((g, i) => (
          <div key={g.label} role="presentation" className="contents">
            {!(fresh && i === 0) && <p className="jav-am-group">{g.label}</p>}
            {g.items.map((t) => renaming === t.id ? (
              <RenameRow key={t.id} thread={t} done={() => setRenaming(null)} />
            ) : (
              <div key={t.id} className="jav-thread-row">
                <button
                  role="menuitemradio"
                  aria-checked={t.id === thread?.id}
                  data-current={t.id === thread?.id || undefined}
                  className="jav-am-item"
                  onClick={() => {
                    cancelAgentReplyFocus();
                    setActive(t.id);
                    close();
                  }}
                >
                  {t.group ? (
                    <span aria-hidden className="grid size-3.5 shrink-0 place-items-center"><span className="jav-thread-group-dot" style={{ background: groupColorVar(t.group.color) }} /></span>
                  ) : t.judge ? (
                    <span aria-hidden className="grid size-3.5 shrink-0 place-items-center"><span className="jav-thread-group-dot bg-role-critic" /></span>
                  ) : (
                    <MessageSquare size={14} aria-hidden className="jav-am-icon" />
                  )}
                  <span className="jav-am-text">
                    <span className="jav-am-clamp">{isLead(t) ? LEAD_TITLE : t.title}</span>
                    <span className="truncate">
                      {threadSubtitle(t, now, false)}
                      {t.status === "running" && <span className="text-agent"> · trabajando</span>}
                    </span>
                  </span>
                  <span className="jav-am-right">{threadDate(t.updatedAt, now)}</span>
                </button>
                {confirming === t.id ? (
                  <div role="group" aria-label={`Confirmar borrar ${t.title}`} className="jav-thread-confirm">
                    <button ref={cancel} type="button" onClick={() => setConfirming(null)} className="h-7 rounded px-2 text-[11px] text-muted hover:bg-field">Cancelar</button>
                    <button
                      onClick={() => {
                        removeThread(t.id);
                        setConfirming(null);
                      }}
                      className="h-6 shrink-0 rounded-md bg-danger/15 px-2 text-[11px] font-medium text-danger hover:bg-danger/25"
                    >
                      Borrar
                    </button>
                  </div>
                ) : (
                  <>
                  {!t.team && !isLead(t) && (
                    <button data-tip="Cambiar nombre" aria-label={`Cambiar el nombre de «${t.title}»`} data-thread-rename={t.id} onClick={() => setRenaming(t.id)} className="jav-thread-delete jav-thread-rename">
                      <PencilLine size={12} aria-hidden />
                    </button>
                  )}
                  <button data-tip="Borrar conversación" aria-label={`Borrar «${t.title}»`} data-thread-remove={t.id} onClick={() => setConfirming(t.id)} className="jav-thread-delete">
                    <Trash2 size={12} aria-hidden />
                  </button>
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
        {!groups.length && query.trim() && <p role="status" className="jav-am-empty">Ninguna conversación coincide.</p>}
      </div>
    </div>
  );
}

/** La fila vuelve a pintarse al cerrar su edición: el foco regresa a su botón, no al documento. */
const focusRow = (action: "rename" | "remove", id: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-thread-${action}="${CSS.escape(id)}"]`)?.focus());

/** Fila en edición: Intro o salir del campo guardan; Escape (lo atiende el menú) descarta; vacío vuelve al título automático. */
function RenameRow({ thread, done }: { thread: ChatThread; done: () => void }) {
  const [value, setValue] = useState(thread.title);
  const closed = useRef(false);
  const was = useRef(thread.title);
  const save = (focus: boolean) => {
    if (closed.current) return;
    closed.current = true;
    // Sin tocar no se envía nada: otra ventana pudo ponerle otro nombre mientras tanto.
    if (value.trim() !== was.current) renameThread(thread.id, value, was.current);
    done();
    if (focus) focusRow("rename", thread.id);
  };
  return (
    <div className="jav-thread-row">
      <label className="jav-am-search jav-thread-rename-field">
        <PencilLine size={13} aria-hidden />
        <input
          autoFocus
          aria-label={`Nombre de «${thread.title}»`}
          maxLength={THREAD_TITLE_MAX}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => save(false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            save(true);
          }}
        />
      </label>
    </div>
  );
}
