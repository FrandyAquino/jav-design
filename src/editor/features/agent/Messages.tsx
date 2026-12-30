import { Check, ChevronRight, CircleQuestionMark, Copy, LoaderCircle, RotateCcw, Sparkles, TriangleAlert, X } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { humanizeToolNames, toolLabel, type AgentRole, type ChatItem, type ChatThread } from "../../../core/agents/chat.ts";
import { parseCritique } from "./markdown.ts";
import { MessageImages } from "./ChatAttachments.tsx";
import { MentionChip, GENERATED_ID, ID_LEAD, LayerChip, inline, renderMarkdown, useLayerName } from "./MessageText.tsx";
import { splitMentions } from "./mentionModel.ts";
import { ROLE_STYLE, roleLabelIn, roleStyleIn } from "./roles.ts";
import { formatElapsed } from "./elapsed.ts";
import { leadView, proseOf } from "./leadPlan.ts";
import { elapsedText, liveStep, toolGroupSummary, toolSeconds } from "./toolSummary.ts";

export function groupTools(items: ChatItem[]): (ChatItem | ChatItem[])[] {
  const out: (ChatItem | ChatItem[])[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === "tool" && Array.isArray(last) && last[0]!.role === item.role) last.push(item);
    else out.push(item.kind === "tool" ? [item] : item);
  }
  return out;
}

/** Etiqueta discreta de quién habla: solo para voces distintas del Diseñador (Crítico, Coordinador, UX). */
export function RoleHeader({ role, thread }: { role: AgentRole; thread?: Pick<ChatThread, "judge"> }) {
  const style = roleStyleIn(role, thread);
  return (
    <div className="jav-reply-header">
      <span className={`size-1.5 rounded-full ${style.dot}`} />
      <span className={style.text}>{roleLabelIn(role, thread)}</span>
    </div>
  );
}

/** Cuerpo de un mensaje: solo depende del texto. Los ids se resuelven dentro de chips pequeños con selectores propios. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <>{renderMarkdown(text)}</>;
});

/** Copiar al portapapeles con confirmación breve. Fuera mientras el texto aún llega. */
function CopyAction({ text, label = "Copiar respuesta" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1400);
    }, () => {});
  };
  return (
    <button type="button" className="jav-message-action" onClick={copy} aria-label={done ? "Copiado" : label} data-tip={done ? "Copiado" : "Copiar"}>
      {done ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

function AgentText({ item, lead }: { item: ChatItem; lead: boolean }) {
  const text = humanizeToolNames(item.text);
  const streaming = item.status === "running";
  const view = lead ? leadView(text) : null;
  const prose = view ? proseOf(text) : text;
  return (
    <div className="jav-agent-turn">
      <div className="jav-agent-message">
        {prose && <Markdown text={prose} />}
        {view && <LeadPlan view={view} />}
      </div>
      {!streaming && text.trim() && (
        <div className="jav-message-actions">
          <CopyAction text={text} />
        </div>
      )}
    </div>
  );
}

function LeadPlan({ view }: { view: NonNullable<ReturnType<typeof leadView>> }) {
  if (view.kind === "pending") return <p className="jav-lead-pending">Preparando el plan…</p>;
  if (view.kind === "review") {
    if (!view.fixes.length) return <p className="jav-lead-ok"><Check size={13} /> Todo en orden: no hay correcciones.</p>;
    return (
      <div className="jav-lead-plan">
        <p className="jav-lead-title">Correcciones</p>
        <ol>
          {view.fixes.map((f, i) => (
            <li key={i}>{f.name && <strong>{f.name}: </strong>}{f.message}</li>
          ))}
        </ol>
      </div>
    );
  }
  if (view.kind === "directions") {
    return (
      <div className="jav-lead-plan">
        <p className="jav-lead-title">{view.items.length === 1 ? "Una dirección" : `${view.items.length} direcciones`}</p>
        <ol>
          {view.items.map((d, i) => (
            <li key={i}>
              {d.label && <strong>{d.label}</strong>}
              {d.label && d.brief && " · "}
              {d.brief}
              {!!d.dims.length && <span className="jav-lead-meta">{d.dims.join(" · ")}</span>}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <div className="jav-lead-plan">
      {!!view.decisions.length && (
        <>
          <p className="jav-lead-title">Decisiones</p>
          <ul>{view.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
        </>
      )}
      <p className="jav-lead-title">{view.parts.length === 1 ? "Una parte" : `${view.parts.length} partes`}</p>
      <ol>
        {view.parts.map((p, i) => (
          <li key={i}>
            {p.name && <strong>{p.name}</strong>}
            {p.name && p.brief && " · "}
            {p.brief}
            {!!p.criteria.length && <span className="jav-lead-meta">{p.criteria.join(" · ")}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export const Message = memo(function Message({ item, lead = false, onRetry }: { item: ChatItem; lead?: boolean; onRetry?: () => void }) {
  if (item.kind === "user") {
    return (
      <div className="jav-user-turn">
        {!!item.attachments?.length && <MessageImages attachments={item.attachments} />}
        {item.skill && (
          <span className="jav-user-skill" aria-label={`Skill ${item.skill}`}>
            /{item.skill}
          </span>
        )}
        {(item.text || !item.skill) && <div className="jav-user-line">
          {item.text && <CopyAction text={item.text} label="Copiar mensaje" />}
          <div className="jav-user-message">{splitMentions(item.text).map((part, i) => (typeof part === "string" ? part : <MentionChip key={i} {...part} docId={item.docId} />))}</div>
        </div>}
      </div>
    );
  }
  if (item.kind === "error") {
    return (
      <div className="jav-error-message" role="group" aria-label="Error del agente">
        <TriangleAlert size={14} className="mt-[3px] shrink-0 text-danger" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap">{item.text}</p>
          {onRetry && (
            <button type="button" className="jav-error-retry" onClick={onRetry}>
              <RotateCcw size={12} /> Reintentar
            </button>
          )}
        </div>
      </div>
    );
  }
  if (item.kind === "status") {
    const approved = item.text.includes("aprobó");
    const role = item.role ?? "designer";
    return (
      <div className="jav-status-line">
        <span className="h-px flex-1 bg-line" />
        <span className={`flex min-w-0 items-center gap-1.5 ${approved ? "text-ok" : ""}`}>
          {approved ? <Check size={11} /> : <span className={`size-1.5 shrink-0 rounded-full ${ROLE_STYLE[role].dot}`} />}
          <span className="truncate">{item.text}</span>
        </span>
        <span className="h-px flex-1 bg-line" />
      </div>
    );
  }
  if (item.role === "critic" && !lead) return <Critique text={humanizeToolNames(item.text)} />;
  return <AgentText item={item} lead={lead} />;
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
    <div className="jav-agent-message jav-critique">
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
                  {total > 1 && <span className="w-4 shrink-0 text-right text-[11px] text-muted tabular-nums">{n}</span>}
                  <span className="min-w-0 flex-1">
                    {f.severity && <span className={`mr-1.5 rounded px-1.5 py-px text-[11px] font-medium ${SEVERITY[f.severity]}`}>{f.severity}</span>}
                    {inline(f.text)}
                  </span>
                </li>
              );
            })}
          </ol>
        ),
      )}
      {verdict && (
        <div className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${verdict === "APROBADO" ? "bg-ok/15 text-ok" : "bg-role-critic/15 text-role-critic"}`}>
          {verdict === "APROBADO" ? <Check size={12} /> : <Sparkles size={12} />}
          {verdict === "APROBADO" ? "Aprobado" : "Pide cambios"}
        </div>
      )}
    </div>
  );
});

/** Reloj de un segundo, solo mientras `active`: un setTimeout alineado al siguiente segundo. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => setNow(Date.now()), 1000 - (Date.now() % 1000) + 5);
    return () => window.clearTimeout(t);
  }, [active, now]);
  return active ? now : Date.now();
}

/**
 * Pasos seguidos de herramientas en una línea humana («Dibujó 42 capas · 3 capturas · 18s»). Plegada por defecto:
 * los pasos con error o sin confirmar se ven siempre; al abrir, todos. Mientras trabaja dice el paso en curso.
 */
export const ToolGroup = memo(function ToolGroup({ items }: { items: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const summary = toolGroupSummary(items);
  const now = useNow(summary.running);
  const seconds = toolSeconds(items, now);
  const current = summary.running ? items.findLast((i) => i.status === "running") : undefined;
  const flagged = open ? items : items.filter((i) => i.status === "error" || i.status === "unconfirmed");
  const icon = summary.running ? (
    <LoaderCircle size={13} className="animate-spin text-agent motion-reduce:animate-none" />
  ) : summary.failed ? (
    <X size={13} className="text-danger" />
  ) : summary.unconfirmed ? (
    <CircleQuestionMark size={13} className="text-muted" />
  ) : (
    <Check size={13} className="text-ok" />
  );
  return (
    <div className="jav-tool-group" data-running={summary.running || undefined}>
      <button type="button" className="jav-tool-line" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${summary.line}. ${items.length} ${items.length === 1 ? "paso" : "pasos"}. ${open ? "Plegar" : "Ver detalle"}`}>
        <span className="jav-tool-icon" aria-hidden>{icon}</span>
        <span className="jav-tool-text">
          {current ? liveStep(current) : summary.line}
          {summary.failed > 0 && !summary.allFailed && <span className="text-danger"> · {summary.failed} {summary.failed === 1 ? "falló" : "fallaron"}</span>}
          {summary.unconfirmed > 0 && <span> · {summary.unconfirmed} sin confirmar</span>}
        </span>
        <span className="jav-tool-time">{elapsedText(seconds)}</span>
        <ChevronRight size={12} className="jav-tool-chevron" aria-hidden />
      </button>
      {flagged.length > 0 && (
        <div className="jav-tool-rows">
          {flagged.map((item) => (
            <ToolRow key={item.id} item={item} />
          ))}
        </div>
      )}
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
    <div className="jav-tool-row" data-tip={hidden ? `Id: ${id}` : undefined}>
      <span className="mt-[2px] shrink-0" aria-hidden>
        {item.status === "running" && <LoaderCircle size={11} className="animate-spin text-agent motion-reduce:animate-none" />}
        {item.status === "done" && <Check size={11} className="text-ok" />}
        {item.status === "error" && <X size={11} className="text-danger" />}
        {unconfirmed && <CircleQuestionMark size={11} className="text-muted" />}
      </span>
      <span className="min-w-0 flex-1 text-muted">
        <span className="text-fg/85">{label}</span>
        {parts > 0 && " · "}
        {name && <LayerChip id={id} name={name} />}
        {name && rest && " · "}
        {rest && <span className="break-words">{rest}</span>}
        {unconfirmed && <span data-tip="El turno terminó sin recibir el resultado de este paso. Revisa el documento antes de repetirlo."> · sin confirmar</span>}
      </span>
    </div>
  );
}

/** Línea viva al final de la conversación mientras el agente trabaja: qué hace y cuánto lleva, a ancho fijo. */
export function LiveLine({ thread }: { thread: ChatThread }) {
  const now = useNow(true);
  const last = thread.items.findLast((i) => i.kind === "user" || i.kind === "status");
  const tail = thread.items.at(-1);
  const role = tail?.role ?? last?.role ?? "designer";
  const style = roleStyleIn(role, thread);
  const lead = !!thread.judge?.lead;
  const pulseElsewhere = !!(thread.group || thread.judge);
  const secs = Math.max(0, Math.round((now - Date.parse(last?.at ?? thread.updatedAt)) / 1000));
  const doing = lead
    ? "Repartiendo el trabajo"
    : role === "critic"
      ? "Revisando"
      : tail?.kind === "assistant" && tail.status === "running"
        ? "Escribiendo"
        : tail?.kind === "tool" && tail.status === "running"
          ? "Trabajando"
          : "Pensando";
  return (
    <div className="jav-live-line">
      <span className="relative flex size-2" aria-hidden>
        {/* En un grupo (o el Crítico de variantes) la barra del grupo ya lleva el único pulso: aquí, punto quieto. */}
        {!pulseElsewhere && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none ${style.dot}`} />}
        <span className={`relative inline-flex size-2 rounded-full ${style.dot}`} />
      </span>
      <span className="jav-live-text">{doing}…</span>
      <span className="jav-tool-time">{formatElapsed(secs)}</span>
    </div>
  );
}
