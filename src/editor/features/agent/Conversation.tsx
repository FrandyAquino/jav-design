import { prefersReducedMotion } from "../../state/editorPreferences.ts";
import { ArrowDown } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentRole, ChatItem, ChatThread } from "../../../core/agents/chat.ts";
import { PlanCard } from "./AgentSettings.tsx";
import { CheckpointBar } from "./CheckpointBar.tsx";
import { checkpointAnchors } from "./checkpointModel.ts";
import { LiveLine, Message, RoleHeader, ToolGroup, groupTools } from "./Messages.tsx";
import arcChat from '../../ui/arc/blocks/ai-chat/chat.module.css';

const scrollMemory = new Map<string, { top: number; following: boolean }>();

export const Conversation = memo(function Conversation({ thread }: { thread: ChatThread }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  // Entradas ya presentes al abrir el hilo: no se animan (solo las nuevas).
  const seen = useRef<{ id: string; ids: Set<number> }>({ id: "", ids: new Set() });
  // Igual con las barras de punto de control: solo entra con fundido la que aparece en vivo.
  const seenCheckpoints = useRef<{ id: string; ids: Set<string> }>({ id: "", ids: new Set() });
  if (seen.current.id !== thread.id) seen.current = { id: thread.id, ids: new Set(thread.items.map((i) => i.id)) };
  if (seenCheckpoints.current.id !== thread.id) seenCheckpoints.current = { id: thread.id, ids: new Set((thread.checkpoints ?? []).map((c) => c.id)) };
  // Marca de tiempo hasta la que el scroll suave en curso no cuenta como "el usuario se alejó".
  // Termina con `scrollend` si el navegador lo tiene (tope de seguridad 1,5 s); si no, a los 450 ms.
  const autoUntil = useRef(0);
  const stopAutoEnd = useRef<(() => void) | null>(null);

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
    const inner = content.current;
    if (!el || !inner) return;
    const saved = scrollMemory.get(thread.id);
    stick.current = saved?.following ?? true;
    el.scrollTop = stick.current ? el.scrollHeight : saved?.top ?? 0;
    setAway(!stick.current);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // Sigue la altura real (tokens, imágenes y herramientas), sin reiniciar un tween por fragmento.
        if (stick.current) { cancelAuto(); el.scrollTop = el.scrollHeight; }
        else setAway(el.scrollHeight - el.clientHeight - el.scrollTop > 40);
      });
    });
    observer.observe(inner); observer.observe(el);
    return () => {
      scrollMemory.set(thread.id, { top: el.scrollTop, following: stick.current });
      if (scrollMemory.size > 100) scrollMemory.delete(scrollMemory.keys().next().value!);
      cancelAnimationFrame(frame); observer.disconnect(); cancelAuto();
    };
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
  const anchors = useMemo(() => checkpointAnchors(thread.items, thread.checkpoints), [thread.items, thread.checkpoints]);
  const entries = useMemo(() => groupTools(thread.items), [thread.items]);
  const lead = !!thread.judge?.lead;
  // Reintentar: solo el último error de una conversación normal ya parada, con el último encargo de la persona.
  const retryItem = useMemo(() => {
    if (thread.judge || thread.group || thread.status === "running" || thread.items.at(-1)?.kind !== "error") return null;
    const last = thread.items.findLast((i) => i.kind === "user");
    return last?.text.trim() ? last : null;
  }, [thread.items, thread.judge, thread.group, thread.status]);
  const lastId = thread.items.at(-1)?.id;
  const retry = useCallback(() => {
    if (retryItem) window.dispatchEvent(new CustomEvent("jav:retry", { detail: retryItem }));
  }, [retryItem]);
  let lastRole: AgentRole | null = null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scroller}
      role="log"
      aria-label={`Conversación con ${thread.agentName || 'el agente'}`}
      aria-live="off"
      // Si el usuario toma el control durante un scroll automático, deja de ignorar sus movimientos.
      onWheel={(event) => { cancelAuto(); if (event.deltaY < 0) stick.current = false; }}
      onTouchMove={() => { cancelAuto(); stick.current = false; }}
      // Enfocable con el clic: ⌘A selecciona el texto de la conversación, no los nodos del canvas ni toda la página.
      tabIndex={-1}
      data-text-region=""
      onKeyDown={(e) => {
        cancelAuto();
        if (["ArrowUp", "PageUp", "Home"].includes(e.key)) stick.current = false;
        if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a") {
          e.preventDefault();
          window.getSelection()?.selectAllChildren(e.currentTarget);
        }
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (Date.now() < autoUntil.current) return;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        setAway(!stick.current);
      }}
      className={`${arcChat.scroller} jav-conversation min-h-0 flex-1 outline-none`}
    >
      <div ref={content} className="jav-conversation-content">
        {entries.map((entry) => {
          const first = Array.isArray(entry) ? entry[0]! : entry;
          const last = Array.isArray(entry) ? entry.at(-1)! : entry;
          const bars = anchors.get(last.id);
          const role = first.role ?? "designer";
          // Solo se nombra a quien no es el Diseñador (Crítico, Coordinador, UX), y solo cuando cambia de voz.
          const speaks = first.kind === "assistant";
          const header = speaks && role !== "designer" && role !== "ui" && role !== lastRole;
          if (speaks) lastRole = role;
          else if (first.kind === "user") lastRole = null;
          return (
            <div key={first.id} className={`jav-entry ${isNew(first) ? "animate-fade-in motion-reduce:animate-none" : ""}`} data-kind={first.kind}>
              {header && <RoleHeader role={role} thread={thread} />}
              {Array.isArray(entry) ? (
                <ToolGroup items={entry} />
              ) : (
                <Message item={entry} lead={lead && entry.role === "critic"} onRetry={retryItem && entry.id === lastId ? retry : undefined} />
              )}
              {bars?.map((cp) => (
                <CheckpointBar key={cp.id} thread={thread} checkpoint={cp} animate={!seenCheckpoints.current.ids.has(cp.id)} />
              ))}
            </div>
          );
        })}
        {thread.status === "running" && <LiveLine thread={thread} />}
        <PlanCard key={`${thread.id}-${thread.pendingPlan?.task ?? ''}`} thread={thread} />
      </div>
    </div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{thread.status === 'running' ? `${thread.agentName || 'El agente'} está trabajando.` : thread.status === 'error' ? 'El agente terminó con un error. Revisa el mensaje de la conversación.' : 'Respuesta completada.'}</p>
      {away && (
        <button
          onClick={toBottom}
          className="jav-to-bottom animate-fade-in motion-reduce:animate-none"
        >
          <ArrowDown size={12} />
          {thread.status === "running" ? "Nuevos mensajes" : "Ir al final"}
        </button>
      )}
    </div>
  );
});
