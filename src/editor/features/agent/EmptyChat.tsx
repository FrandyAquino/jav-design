import { Sparkles } from "lucide-react";
import type { AgentRole } from "../../../core/agents/chat.ts";
import { useEditor } from "../../state/store.ts";
import { SUGGESTIONS } from "./roles.ts";

export function EmptyChat({ role }: { role: AgentRole }) {
  const providers = useEditor((s) => s.providers);
  const none = providers.length > 0 && providers.every((p) => !p.available);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
      <div className="mt-4 flex flex-col gap-4">
        <div>
          <img src="/brand/icon-dark-32.png" srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x" alt="" width={32} height={32} className="mb-3" draggable={false} />
          <p className="text-[15px] font-semibold tracking-[-0.01em] text-fg">¿Qué diseñamos hoy?</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Describe lo que necesitas. El Diseñador lo construye y el Crítico lo revisa con capturas antes de dártelo.
          </p>
        </div>
        {none && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-2.5 text-[11.5px] text-fg">
            No encontré <code>claude</code> ni <code>codex</code> en el PATH del servidor. Instala uno y reinicia Jav Design.
          </p>
        )}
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
