import { Check, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useEditor } from "../../state/store.ts";
import { groupColorVar } from "../canvas/agentColors.ts";
import { RECENT_MS, bubbleList, noteFinished } from "./bubblesModel.ts";
import "./agentBubbles.css";

/**
 * Con el chat cerrado (o en otra pestaña del panel), hasta seis avatares en la esquina con el estado de cada agente.
 * Pulsar uno abre el chat en su conversación. Lo monta `App` de forma diferida cuando algún agente se pone a trabajar.
 */
export default function AgentBubbles() {
  const threads = useEditor((s) => s.threads);
  const chatOpen = useEditor((s) => s.panels && s.rightPanel && s.tab === "agent");
  const [finished, setFinished] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const wasRunning = useRef<Set<string>>(new Set());

  useEffect(() => {
    const t = Date.now();
    setFinished((f) => noteFinished(f, wasRunning.current, threads, t));
    wasRunning.current = new Set(Object.values(threads).filter((x) => x.status === "running").map((x) => x.id));
    setNow(t);
  }, [threads]);

  // Caducidad de «terminó»: un solo temporizador hasta la siguiente burbuja que vence.
  useEffect(() => {
    const times = Object.values(finished);
    if (!times.length) return;
    const wait = Math.max(250, Math.min(...times) + RECENT_MS - Date.now());
    const timer = window.setTimeout(() => {
      const t = Date.now();
      setFinished((f) => noteFinished(f, new Set(), useEditor.getState().threads, t));
      setNow(t);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [finished]);

  // Abrir el chat cuenta como «visto»: los terminados dejan de mostrarse.
  useEffect(() => { if (chatOpen) setFinished((f) => (Object.keys(f).length ? {} : f)); }, [chatOpen]);

  if (chatOpen) return null;
  const bubbles = bubbleList(threads, finished, now);
  if (!bubbles.length) return null;
  const open = (id: string) => {
    const s = useEditor.getState();
    s.setTab("agent");
    s.setActiveThread(id);
    setFinished((f) => {
      if (f[id] === undefined) return f;
      const next = { ...f };
      delete next[id];
      return next;
    });
  };
  return (
    <div role="group" aria-label="Agentes" className="jav-agent-bubbles">
      {bubbles.map((b) => (
        <button
          key={b.id}
          type="button"
          aria-label={b.label}
          data-tip={b.label}
          data-state={b.state}
          onClick={() => open(b.id)}
          className="jav-agent-bubble"
          style={{ "--bubble": b.color === null ? "var(--shell-accent)" : groupColorVar(b.color) } as CSSProperties}
        >
          <span aria-hidden className="jav-agent-bubble-face">{b.initial}</span>
          <span aria-hidden className="jav-agent-bubble-state">
            {b.state === "done" && <Check size={8} strokeWidth={3.5} />}
            {b.state === "error" && <X size={8} strokeWidth={3.5} />}
          </span>
        </button>
      ))}
    </div>
  );
}
