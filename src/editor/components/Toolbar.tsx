import { Bot, Circle, Frame, Hand, MousePointer2, Square, Type } from "lucide-react";
import { useEffect, useState } from "react";
import { ROLES } from "../../core/chat.ts";
import { useEditor, type Tool } from "../lib/store.ts";
import { ROLE_TONE, runningRole } from "./AgentChat.tsx";

const TOOLS: { id: Tool; icon: typeof Frame; label: string; key: string }[] = [
  { id: "select", icon: MousePointer2, label: "Seleccionar", key: "V" },
  { id: "frame", icon: Frame, label: "Frame", key: "F" },
  { id: "rect", icon: Square, label: "Rectángulo", key: "R" },
  { id: "ellipse", icon: Circle, label: "Elipse", key: "O" },
  { id: "text", icon: Type, label: "Texto", key: "T" },
  { id: "hand", icon: Hand, label: "Mano", key: "H" },
];

export function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const last = useEditor((s) => [...s.activity].reverse().find((a) => a.agent !== "Tú"));
  const role = useEditor((s) => runningRole(s.threads));
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // El chat manda: su estado es la única fuente de "trabajando" para sus roles.
  // La actividad reciente solo cuenta para agentes externos (MCP desde la terminal).
  const external = !role && last && !ROLES.some((r) => r.label === last.agent) && now - new Date(last.at).getTime() < 8000 ? last.agent : null;
  const busyAgent = role ? ROLES.find((r) => r.id === role)!.label : external;
  const working = !!busyAgent;
  const tone = role ? ROLE_TONE[role] : "bg-agent/15 text-agent";

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
      <div data-jav-ignore="" role="group" aria-label="Herramientas" className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-line bg-panel/95 p-1 shadow-2xl shadow-black/40 backdrop-blur">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            title={`${t.label} (${t.key})`}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            aria-keyshortcuts={t.key}
            onClick={() => setTool(t.id)}
            className={`grid size-8 place-items-center rounded-lg transition-colors ${tool === t.id ? "bg-accent text-white" : "text-muted hover:bg-field hover:text-fg"}`}
          >
            <t.icon size={16} />
          </button>
        ))}
        <div className="mx-1 h-5 w-px bg-line" />
        <button
          title="Chat con agentes"
          aria-label={working ? `${busyAgent} trabajando… Abrir chat` : "Abrir chat con agentes"}
          onClick={() => useEditor.getState().setTab("agent")}
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${working ? tone : "text-muted hover:bg-field hover:text-fg"}`}
        >
          <Bot size={15} className={working ? "animate-pulse motion-reduce:animate-none" : ""} />
          {working ? `${busyAgent} trabajando…` : "Agente"}
        </button>
      </div>
    </div>
  );
}
