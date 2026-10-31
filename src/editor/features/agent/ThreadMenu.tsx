import { ChevronDown, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { removeThread } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { groupColorVar, threadSubtitle } from "./groupModel.ts";

// ── Conversaciones ────────────────────────────────────────────────────

export function ThreadMenu({ thread }: { thread: ChatThread | undefined }) {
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
                  <span className="flex min-w-0 items-center gap-1.5">
                    {t.group ? (
                      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: groupColorVar(t.group.color) }} />
                    ) : t.judge ? (
                      <span aria-hidden className="size-2 shrink-0 rounded-full bg-role-critic" />
                    ) : null}
                    <span className="truncate text-[12px] text-fg">{t.title}</span>
                  </span>
                  <span className="block truncate text-[11px] text-muted">
                    {threadSubtitle(t)}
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
