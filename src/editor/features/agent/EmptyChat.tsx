import {
  ArrowRight, ArrowUpRight, Component, Contrast, Crosshair, File, Files, Footprints, Layers, LayoutDashboard, LayoutTemplate, LogIn,
  Paintbrush, Palette, ScanSearch, Shuffle, Smartphone, SquarePlus, Users, Wand2, type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import type { AgentRole } from "../../../core/agents/chat.ts";
import { pageRoots } from "../../lib/doc.ts";
import { useTray } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { emptyContext, emptySuggestions, emptyWelcome, groupDescription, groupModeLine, type EmptyContext, type EmptyGroup, type EmptyIcon } from "./emptyChatModel.ts";
import type { Prefs } from "./prefs.ts";

const ICONS: Record<EmptyIcon, LucideIcon> = {
  Layers, Smartphone, Shuffle, ScanSearch, Wand2, Paintbrush, Component, LogIn, LayoutTemplate, Footprints, LayoutDashboard, SquarePlus, Palette, Contrast, Files,
};

// Glifos (↵ ⇧) en sans: en mono a 11 px se leen como cuadritos.
const KBD = "rounded border border-line px-1 font-sans text-[11px] text-muted-hi";

const fillComposer = (text: string) => window.dispatchEvent(new CustomEvent("jav:prompt", { detail: text }));

/**
 * Chat vacío (spec 009 · A). Con `group` (modo grupo del compositor, spec 021) describe el lanzamiento en grupo: línea de
 * modo propia, sin ideas de un solo agente (el lanzador ya ocupa el compositor) y pistas de teclado del lanzador (sin ⇧Tab).
 */
export function EmptyChat({ role, prefs, setPrefs, deck = false, group = null }: { role: AgentRole; prefs: Prefs; setPrefs: (patch: Partial<Prefs>) => void; deck?: boolean; group?: EmptyGroup | null }) {
  const providers = useEditor((s) => s.providers);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const none = providers.length > 0 && providers.every((p) => !p.available);

  const welcome = emptyWelcome(role, !group && prefs.settings[prefs.provider].permissions.level === "read");
  const ctx = useMemo(() => emptyContext({ doc, pageId, selection: deck ? [] : selection, withSelection: prefs.withSelection, role }), [doc, pageId, selection, prefs.withSelection, role, deck]);
  // Tres ideas, como el diseño (Pen · «Ideas»): el resto del panel queda para el compositor sin desplazar nada.
  const ideas = useMemo(() => emptySuggestions(ctx, welcome.ideas).slice(0, 3), [ctx, welcome.ideas]);
  const ideasKey = ideas.map((i) => i.prompt).join("|");
  const rounds = prefs.review;

  return (
    <div className="jav-chat-empty">
      <div className="jav-chat-welcome">
        {/* Pen · «Agent Hero»: marca en relieve, título y descripción; arriba del panel, no centrado. */}
        <header className="jav-chat-hero">
          <span aria-hidden className="jav-chat-logo">J</span>
          <h2 className="jav-chat-title">{welcome.title}</h2>
          <p className="jav-chat-lede">{group ? groupDescription(group.mode) : welcome.description}</p>
          {group && <GroupModeLine group={group} />}
        </header>

        {none && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-2.5 text-[12px] text-fg">
            No encontré <code>claude</code> ni <code>codex</code> en el PATH del servidor. Instala uno y reinicia Jav Design.
          </p>
        )}

        <section aria-label="Contexto" className="jav-empty-context">
          <ContextChip ctx={ctx} elements={pageRoots(doc, pageId).length} onInclude={() => setPrefs({ withSelection: true })} />
          {!group && (welcome.mode
            ? <p className="jav-mode-line">{welcome.mode}</p>
            : <ModeLine role={role} rounds={rounds} />)}
        </section>

        {!group && (
          <section aria-labelledby="empty-ideas" className="jav-chat-ideas">
            <h3 id="empty-ideas">Ideas para empezar</h3>
            <div key={ideasKey} className="flex flex-col gap-1">
              {ideas.map((s) => {
                const Icon = ICONS[s.icon];
                return (
                  <button
                    key={s.prompt}
                    onClick={() => {
                      // Nunca pisa lo que el usuario ya escribió: la idea se añade al final.
                      const draft = useTray.getState().draft.trim();
                      fillComposer(draft ? `${draft}\n${s.prompt}` : s.prompt);
                    }}
                    data-tip={s.prompt}
                    className="jav-chat-suggestion"
                  >
                    <span className="jav-chat-suggestion-icon">
                      <Icon size={14} aria-hidden />
                    </span>
                    <span className="jav-chat-suggestion-text">
                      <span>{s.title}</span>
                      <span>{s.description}</span>
                    </span>
                    <ArrowUpRight size={14} aria-hidden className="jav-chat-suggestion-arrow" />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Las acciones rápidas (subir/capturar) viven en el menú «+» del compositor; en modo grupo se recuerdan los
            atajos del lanzador porque Esc cambia de modo y no es evidente. */}
        {group && (
          <p className="jav-chat-hints">
            <kbd className={KBD}>↵</kbd> lanza · <kbd className={KBD}>⇧</kbd> <kbd className={KBD}>↵</kbd> nueva línea ·{" "}
            <span data-tip="Con el cursor en el encargo" className="whitespace-nowrap">
              <kbd className={KBD}>Esc</kbd> vuelve a un agente
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

function GroupModeLine({ group }: { group: EmptyGroup }) {
  return (
    // Icono centrado en la primera línea (caja de 1lh): si el texto se parte, sigue a su lado, no encima.
    <p className="flex items-start gap-x-1.5 text-[11.5px] text-muted">
      <span aria-hidden className="flex h-[1lh] shrink-0 items-center">
        <Users size={12} className="text-accent-soft" />
      </span>
      <span className="min-w-0">{groupModeLine(group)}</span>
    </p>
  );
}

function ModeLine({ role, rounds }: { role: AgentRole; rounds: number }) {
  const dot = (r: "designer" | "critic") => <span aria-hidden className="jav-mode-dot" data-role={r} />;
  if (role === "critic") {
    return (
      <p className="jav-mode-line">
        {dot("critic")}
        Crítico · Solo lectura
      </p>
    );
  }
  if (rounds < 1) {
    return (
      <p className="jav-mode-line">
        {dot("designer")}
        Diseñador construye · Sin crítica automática
      </p>
    );
  }
  const n = `${rounds} ${rounds === 1 ? "ronda" : "rondas"}`;
  return (
    <p aria-label={`Diseñador construye y el Crítico revisa, ${n}`} className="jav-mode-line">
      <span aria-hidden className="contents">
        {dot("designer")}
        Diseñador construye
        <ArrowRight size={12} />
        {dot("critic")}
        Crítico revisa · {n}
      </span>
    </p>
  );
}

function ContextChip({ ctx, elements, onInclude }: { ctx: EmptyContext; elements: number; onInclude: () => void }) {
  const chip = "jav-context-chip";
  switch (ctx.kind) {
    case "one": {
      const full = `${ctx.name} · ${ctx.typeLabel}`;
      return (
        <span data-tip={full} className={chip}>
          <Crosshair size={13} aria-hidden />
          <span className="truncate">
            {ctx.name}
            {" · "}
            {ctx.typeLabel}
          </span>
        </span>
      );
    }
    case "many": {
      const extra = (ctx.count ?? 0) - 2;
      const full = `${ctx.name}, ${ctx.second}${extra > 0 ? ` +${extra}` : ""}`;
      return (
        <span data-tip={full} className={chip}>
          <Crosshair size={13} aria-hidden />
          <span className="truncate">
            {ctx.name}, {ctx.second}
            {extra > 0 && <span className="text-muted-hi"> +{extra}</span>}
          </span>
        </span>
      );
    }
    case "unsent":
      return (
        <span className={chip}>
          <Crosshair size={13} aria-hidden />
          <span className="truncate">Selección sin enviar</span>
          <button onClick={onInclude} className="jav-context-chip-include shrink-0 hover:bg-field">
            Incluir
          </button>
        </span>
      );
    case "none":
      return (
        <span className={chip}>
          <File size={13} aria-hidden />
          <span className="truncate">Sin documento abierto</span>
        </span>
      );
    default: {
      const rest = elements === 0 ? "vacía" : elements === 1 ? "1 elemento" : `${elements} elementos`;
      return (
        <span data-tip={`Página «${ctx.page}» · ${rest}`} className={chip}>
          <File size={13} aria-hidden />
          <span className="truncate">
            Página «{ctx.page}»{" · "}{rest}
          </span>
        </span>
      );
    }
  }
}
