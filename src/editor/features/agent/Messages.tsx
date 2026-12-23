import { Check, ChevronDown, CircleQuestionMark, LoaderCircle, Sparkles, X } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { humanizeToolNames, toolLabel, type AgentRole, type ChatItem, type ChatThread } from "../../../core/agents/chat.ts";
import { parseCritique } from "./markdown.ts";
import { MessageImages } from "./ChatAttachments.tsx";
import { GENERATED_ID, ID_LEAD, LayerChip, inline, renderMarkdown, useLayerName } from "./MessageText.tsx";
import { ROLE_STYLE, roleInfo } from "./roles.ts";
import { formatElapsed } from "./elapsed.ts";
import { toolSteps } from "./toolSteps.ts";
import arcChat from '../../ui/arc/blocks/ai-chat/chat.module.css';

export function groupTools(items: ChatItem[]): (ChatItem | ChatItem[])[] {
  const out: (ChatItem | ChatItem[])[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === "tool" && Array.isArray(last) && last[0]!.role === item.role) last.push(item);
    else out.push(item.kind === "tool" ? [item] : item);
  }
  return out;
}

export function RoleHeader({ role }: { role: AgentRole }) {
  return (
    <div className={`${arcChat.replyHead} jav-reply-header`}>
      <span className={`grid size-5 place-items-center rounded-md ${ROLE_STYLE[role].soft}`}>
        <span className={`size-2 rounded-full ${ROLE_STYLE[role].dot}`} />
      </span>
      <span className={ROLE_STYLE[role].text}>{roleInfo(role).label}</span>
    </div>
  );
}

/** Cuerpo de un mensaje: solo depende del texto. Los ids se resuelven dentro de chips pequeños con selectores propios. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <>{renderMarkdown(text)}</>;
});

function AgentText({ item }: { item: ChatItem }) {
  return (
    <div className={`${arcChat.reply} jav-agent-message`}>
      <Markdown text={humanizeToolNames(item.text)} />
    </div>
  );
}

export const Message = memo(function Message({ item, showTarget = false }: { item: ChatItem; showTarget?: boolean }) {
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
        {item.skill && (
          <span className="max-w-full truncate rounded-full bg-accent/15 px-2.5 py-1 font-mono text-[11px] text-accent-soft" aria-label={`Skill ${item.skill}`}>
            /{item.skill}
          </span>
        )}
        {(item.text || !item.skill) && (
          <div className={`${arcChat.bubble} jav-user-message whitespace-pre-wrap`}>{item.text}</div>
        )}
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
});

const SEVERITY: Record<string, string> = {
  alta: "bg-danger/15 text-danger",
  media: "bg-role-critic/15 text-role-critic",
  baja: "bg-fg/8 text-fg/75",
};

const Critique = memo(function Critique({ text }: { text: string }) {
  const { verdict, structured, segments } = parseCritique(text);
  const total = segments.reduce((n, s) => n + (s.kind === "findings" ? s.items.length : 0), 0);
  let index = 0;
  return (
    <div className={`jav-agent-message rounded-xl border ${ROLE_STYLE.critic.border} ${ROLE_STYLE.critic.soft} px-3 py-2.5 text-fg`}>
      {segments.map((seg, si) =>
        seg.kind === "text" ? (
          <div key={si} className={structured ? "my-1.5 first:mt-0 last:mb-0" : undefined}>
            {renderMarkdown(seg.text)}
          </div>
        ) : (
          <ol key={si} className="my-1.5 flex flex-col gap-1.5 first:mt-0 last:mb-0">
            {seg.items.map((f) => {
              const n = ++index;
              return (
                <li key={n} className="flex items-start gap-2">
                  {total > 1 && <span className="mt-[2px] w-4 shrink-0 text-right text-[11px] text-muted tabular-nums">{n}</span>}
                  <span className="min-w-0 flex-1">
                    {f.severity && <span className={`mr-1.5 rounded px-1.5 py-px text-[11px] font-semibold ${SEVERITY[f.severity]}`}>{f.severity}</span>}
                    {inline(f.text)}
                  </span>
                </li>
              );
            })}
          </ol>
        ),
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

export const ToolGroup = memo(function ToolGroup({ items }: { items: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const { collapsible, shown, failed, unconfirmed } = toolSteps(items, open);
  return (
    <div className="rounded-xl border border-line px-2 py-1.5">
      {collapsible && (
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-[11px] text-muted transition-colors duration-150 hover:text-fg motion-reduce:transition-none">
          <ChevronDown size={12} className={`transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
          {items.length} pasos
          {failed > 0 && <span className="text-danger"> · {failed} {failed === 1 ? "falló" : "fallaron"}</span>}
          {unconfirmed > 0 && <span> · {unconfirmed} sin confirmar</span>}
          <span className="ml-auto">{open ? "Plegar" : "Ver todo"}</span>
        </button>
      )}
      {shown.map((item) => (
        <ToolRow key={item.id} item={item} />
      ))}
    </div>
  );
}, (before, after) => before.items.length === after.items.length && before.items.every((item, i) => item === after.items[i]));

function ToolRow({ item }: { item: ChatItem }) {
  const label = toolLabel(item.tool);
  // Un resumen que empieza por un id ("fo5ha6" o "fo5ha6 · Error: …"): si la capa existe, chip con su nombre;
  // si no existe y tiene forma de id generado, se oculta; cualquier otro texto se muestra tal cual.
  const m = item.text ? ID_LEAD.exec(item.text) : null;
  const id = m?.[1] ?? "";
  const name = useLayerName(id);
  const hidden = !!id && !name && GENERATED_ID.test(id);
  const rest = name || hidden ? (m?.[2] ?? "") : (item.text ?? "");
  const unconfirmed = item.status === "unconfirmed";
  const parts = [name ? "chip" : null, rest || null].filter(Boolean).length;
  return (
    <div className="flex items-start gap-2 px-1 py-[3px] text-[11.5px]" data-tip={hidden ? `Id: ${id}` : undefined}>
      <span className="mt-[2px] shrink-0">
        {item.status === "running" && <LoaderCircle size={12} className="animate-spin text-agent motion-reduce:animate-none" />}
        {item.status === "done" && <Check size={12} className="text-ok" />}
        {item.status === "error" && <X size={12} className="text-danger" />}
        {unconfirmed && <CircleQuestionMark size={12} className="text-muted" />}
      </span>
      <span className="min-w-0 flex-1 text-muted">
        <span className="text-fg">{label}</span>
        {parts > 0 && " · "}
        {name && <LayerChip id={id} name={name} />}
        {name && rest && " · "}
        {rest && <span className="break-words">{rest}</span>}
        {unconfirmed && <span data-tip="El turno terminó sin recibir el resultado de este paso. Revisa el documento antes de repetirlo."> · sin confirmar</span>}
      </span>
    </div>
  );
}

export function Working({ thread }: { thread: ChatThread }) {
  // Contador de tiempo transcurrido: solo este componente se re-renderiza; un setTimeout por tick, alineado al siguiente segundo.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 1000 - (now % 1000) + 5);
    return () => clearTimeout(t);
  }, [now]);
  const last = thread.items.findLast((i) => i.kind === "user" || i.kind === "status");
  const role = thread.items.at(-1)?.role ?? last?.role ?? "ui";
  const pulseElsewhere = !!(thread.group || thread.judge);
  const secs = Math.max(0, Math.round((now - Date.parse(last?.at ?? thread.updatedAt)) / 1000));
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-muted">
      <span className="relative flex size-2">
        {/* En un grupo (o el Crítico de variantes) la barra del grupo ya lleva el único pulso: aquí, punto quieto. */}
        {!pulseElsewhere && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none ${ROLE_STYLE[role].dot}`} />}
        <span className={`relative inline-flex size-2 rounded-full ${ROLE_STYLE[role].dot}`} />
      </span>
      <span>
        <span className={ROLE_STYLE[role].text}>{roleInfo(role).label}</span> {role === "critic" ? "revisando" : "trabajando"} ·{" "}
        {formatElapsed(secs)}
      </span>
    </div>
  );
}
