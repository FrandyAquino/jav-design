import { Bot, Circle, Frame, Hand, MousePointer2, Pointer, Scaling, ScanEye, Square, Type } from "lucide-react";
import { useEffect, useState } from "react";
import { ROLES } from "../../../core/agents/chat.ts";
import { useEditor, type Tool } from "../../state/store.ts";
import { ROLE_TONE, runningRole } from "../agent/roles.ts";

const TOOLS: { id: Tool; icon: typeof Frame; label: string; key: string }[] = [
  { id: "select", icon: MousePointer2, label: "Seleccionar", key: "V" },
  { id: "frame", icon: Frame, label: "Frame", key: "F" },
  { id: "rect", icon: Square, label: "Rectángulo", key: "R" },
  { id: "ellipse", icon: Circle, label: "Elipse", key: "O" },
  { id: "text", icon: Type, label: "Texto", key: "T" },
  { id: "scale", icon: Scaling, label: "Escala", key: "K" },
  { id: "interact", icon: Pointer, label: "Interactuar", key: "I" },
  { id: "hand", icon: Hand, label: "Mano", key: "H" },
];

export function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const follow = useEditor((s) => s.follow);
  const setFollow = useEditor((s) => s.setFollow);
  const setTool = useEditor((s) => s.setTool);
  const last = useEditor((s) => [...s.activity].reverse().find((a) => a.agent !== "Tú"));
  const role = useEditor((s) => runningRole(s.threads));
  const lastAt = last?.at;
  const [fresh, setFresh] = useState(false);

  // La actividad externa caduca a los 8 s: un solo temporizador hasta el vencimiento, sin re-renderizar cada segundo.
  useEffect(() => {
    const remaining = lastAt ? 8000 - (Date.now() - new Date(lastAt).getTime()) : 0;
    setFresh(remaining > 0);
    if (remaining <= 0) return;
    const t = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(t);
  }, [lastAt]);

  // El chat manda: su estado es la única fuente de "trabajando" para sus roles.
  // La actividad reciente solo cuenta para agentes externos (MCP desde la terminal).
  const external = !role && last && !ROLES.some((r) => r.label === last.agent) && fresh ? last.agent : null;
  const busyAgent = role ? ROLES.find((r) => r.id === role)!.label : external;
  const working = !!busyAgent;
  const tone = role ? ROLE_TONE[role] : "bg-agent/15 text-agent";

  return (
    <div className="@container pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
      <div data-jav-ignore="" role="group" aria-label="Herramientas" className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-line bg-panel/95 p-1 shadow-2xl shadow-black/40 backdrop-blur">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            data-tip={t.label}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            aria-keyshortcuts={t.key}
            onClick={() => setTool(t.id)}
            className={`grid size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${tool === t.id ? "bg-accent text-white" : "text-muted hover:bg-field hover:text-fg"}`}
          >
            <t.icon size={16} />
          </button>
        ))}
        <div className="mx-1 h-5 w-px bg-line" />
        <button
          data-tip={working ? `${busyAgent} trabajando… · Abrir chat` : "Abrir chat con agentes"}
          aria-label={working ? `${busyAgent} trabajando… Abrir chat` : "Abrir chat con agentes"}
          onClick={() => useEditor.getState().setTab("agent")}
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors duration-150 motion-reduce:transition-none ${working ? tone : "text-muted hover:bg-field hover:text-fg"}`}
        >
          <Bot size={15} />
          {working && (
            <span className="relative flex size-1.5" aria-hidden="true">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-1.5 rounded-full bg-current" />
            </span>
          )}
          {/* En un canvas estrecho solo icono y punto: el nombre ya está en aria-label y data-tip. */}
          <span className="hidden whitespace-nowrap @[400px]:inline">{working ? `${busyAgent} trabajando…` : "Agente"}</span>
        </button>
        <button
          data-tip={follow ? "Siguiendo al agente. Clic para dejar de seguir" : "Seguir al agente con la cámara"}
          aria-label="Seguir al agente"
          aria-pressed={follow}
          onClick={() => setFollow(!follow)}
          className={`grid size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${follow ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
        >
          <ScanEye size={16} />
        </button>
      </div>
    </div>
  );
}
