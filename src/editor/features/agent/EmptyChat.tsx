import {
  ArrowRight, Camera, Component, Contrast, Crosshair, File, Files, Footprints, ImagePlus, Layers, LayoutDashboard, LayoutTemplate, LogIn,
  Paintbrush, Palette, ScanSearch, Shuffle, Smartphone, SquarePlus, Users, Wand2, type LucideIcon,
} from "lucide-react";
import { useMemo, useRef } from "react";
import { MAX_ATTACHMENTS, type AgentRole } from "../../../core/agents/chat.ts";
import { pageRoots } from "../../lib/doc.ts";
import { ACCEPT, MAX_MESSAGE, addCapture, addFiles, useTray } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { emptyContext, emptySuggestions, groupDescription, groupModeLine, type EmptyContext, type EmptyGroup, type EmptyIcon } from "./emptyChatModel.ts";
import { planAllowed } from "./modes.ts";
import type { Prefs } from "./prefs.ts";

const ICONS: Record<EmptyIcon, LucideIcon> = {
  Layers, Smartphone, Shuffle, ScanSearch, Wand2, Paintbrush, Component, LogIn, LayoutTemplate, Footprints, LayoutDashboard, SquarePlus, Palette, Contrast, Files,
};

// Glifos (↵ ⇧) en sans: en mono a 11 px se leen como cuadritos.
const KBD = "rounded border border-line px-1 font-sans text-[11px] text-muted-hi";
const OFFLINE = "Sin conexión con el servidor Jav";

const fillComposer = (text: string) => window.dispatchEvent(new CustomEvent("jav:prompt", { detail: text }));

/**
 * Chat vacío (spec 009 · A). Con `group` (modo grupo del compositor, spec 021) describe el lanzamiento en grupo: línea de
 * modo propia, sin ideas de un solo agente (el lanzador ya ocupa el compositor) y pistas de teclado del lanzador (sin ⇧Tab).
 */
export function EmptyChat({ role, prefs, setPrefs, group = null }: { role: AgentRole; prefs: Prefs; setPrefs: (patch: Partial<Prefs>) => void; group?: EmptyGroup | null }) {
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const trayCount = useTray((s) => s.items.length);
  const files = useRef<HTMLInputElement>(null);
  const none = providers.length > 0 && providers.every((p) => !p.available);
  const full = trayCount >= MAX_ATTACHMENTS;

  const ctx = useMemo(() => emptyContext({ doc, pageId, selection, withSelection: prefs.withSelection, role }), [doc, pageId, selection, prefs.withSelection, role]);
  const ideas = useMemo(() => emptySuggestions(ctx, role), [ctx, role]);
  const ideasKey = ideas.map((i) => i.prompt).join("|");
  const planOn = !group && planAllowed(prefs.settings[prefs.provider], role);
  const rounds = prefs.review;

  const uploadReason = full ? MAX_MESSAGE : !connected ? OFFLINE : undefined;
  const captureReason = !doc ? "No hay ningún documento abierto" : full ? MAX_MESSAGE : !connected ? OFFLINE : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
      {/* `m-auto`: centrado cuando cabe; si no cabe, empieza arriba y hace scroll (nunca se corta). */}
      <div className="m-auto flex w-full max-w-[420px] animate-fade-in flex-col gap-5 motion-reduce:animate-none">
        <header className="flex flex-col gap-1.5">
          <img src="/brand/icon-dark-32.png" srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x" alt="" width={32} height={32} className="mb-1.5" draggable={false} />
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">¿Qué diseñamos hoy?</h2>
          <p className="text-[12px] leading-relaxed text-muted">
            {group
              ? groupDescription(group.mode)
              : role === "critic"
                ? "El Crítico revisa con capturas y no edita nada."
                : "Describe lo que necesitas y el agente lo construye en el canvas."}
          </p>
          {group ? <GroupModeLine group={group} /> : <ModeLine role={role} rounds={rounds} />}
        </header>

        {none && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-2.5 text-[11.5px] text-fg">
            No encontré <code>claude</code> ni <code>codex</code> en el PATH del servidor. Instala uno y reinicia Jav Design.
          </p>
        )}

        <section aria-label="Contexto" className="flex flex-col items-start gap-1.5">
          <p className="text-[11px] text-muted">Contexto</p>
          <ContextChip ctx={ctx} elements={pageRoots(doc, pageId).length} onInclude={() => setPrefs({ withSelection: true })} />
        </section>

        {!group && (
          <section aria-labelledby="empty-ideas" className="flex flex-col gap-2">
            <h3 id="empty-ideas" className="text-[11px] font-medium text-muted">
              Ideas para empezar
            </h3>
            <div key={ideasKey} className="grid animate-fade-in grid-cols-1 gap-1.5 motion-reduce:animate-none @min-[480px]:grid-cols-2">
              {ideas.map((s, i) => {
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
                    className={`flex min-w-0 items-center gap-2.5 rounded-xl bg-field px-3 py-2.5 text-left transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi ${i === 3 ? "@max-[359px]:hidden" : ""}`}
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-panel-hi text-muted">
                      <Icon size={14} aria-hidden />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[12px] font-medium text-fg">{s.title}</span>
                      <span className="truncate text-[11px] text-muted">{s.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <div className="flex flex-wrap gap-2">
          <input
            ref={files}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (picked.length) void addFiles(picked);
              fillComposer(useTray.getState().draft);
            }}
          />
          <QuickAction icon={ImagePlus} label="Subir imagen" reason={uploadReason} onRun={() => files.current?.click()} />
          <QuickAction
            icon={Camera}
            label={selection.length ? "Capturar selección" : "Capturar canvas"}
            reason={captureReason}
            onRun={() => {
              void addCapture();
              fillComposer(useTray.getState().draft);
            }}
          />
        </div>

        <p className="text-[11px] text-muted">
          <kbd className={KBD}>↵</kbd> {group ? "lanza" : "envía"} · <kbd className={KBD}>⇧</kbd> <kbd className={KBD}>↵</kbd> nueva línea
          {/* `/` no se ofrece en modo grupo (spec 022 · fuera de alcance). */}
          {!group && (
            <>
              {" "}· <kbd className={KBD}>/</kbd> <span data-tip="Al principio del mensaje">skills</span>
            </>
          )}
          {group && (
            <>
              {" "}·{" "}
              <span data-tip="Con el cursor en el encargo" className="whitespace-nowrap">
                <kbd className={KBD}>Esc</kbd> vuelve a un agente
              </span>
            </>
          )}
          {planOn && (
            <>
              {" "}· <kbd className={KBD}>⇧</kbd> <kbd className={KBD}>Tab</kbd> <span data-tip="Con el campo vacío">modo plan</span>
            </>
          )}
        </p>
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
  const dot = (c: string) => <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${c}`} />;
  const wrap = "flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted";
  if (role === "critic") {
    return (
      <p className={wrap}>
        {dot("bg-role-critic")}
        Crítico · Solo lectura
      </p>
    );
  }
  if (rounds < 1) {
    return (
      <p className={wrap}>
        {dot("bg-role-ui")}
        Diseñador construye · Sin crítica automática
      </p>
    );
  }
  const n = `${rounds} ${rounds === 1 ? "ronda" : "rondas"}`;
  return (
    <p aria-label={`Diseñador construye y el Crítico revisa, ${n}`} className={wrap}>
      <span aria-hidden className="contents">
        {dot("bg-role-ui")}
        Diseñador construye
        <ArrowRight size={12} />
        {dot("bg-role-critic")}
        Crítico revisa · {n}
      </span>
    </p>
  );
}

function ContextChip({ ctx, elements, onInclude }: { ctx: EmptyContext; elements: number; onInclude: () => void }) {
  const chip = "flex h-7 max-w-full items-center gap-1.5 rounded-full bg-panel-hi px-2.5 text-[11.5px] text-fg";
  switch (ctx.kind) {
    case "one": {
      const full = `${ctx.name} · ${ctx.typeLabel}`;
      return (
        <span data-tip={full} className={chip}>
          <Crosshair size={12} className="shrink-0 text-accent-soft" aria-hidden />
          <span className="truncate">
            {ctx.name}
            <span className="text-muted-hi"> · {ctx.typeLabel}</span>
          </span>
        </span>
      );
    }
    case "many": {
      const extra = (ctx.count ?? 0) - 2;
      const full = `${ctx.name}, ${ctx.second}${extra > 0 ? ` +${extra}` : ""}`;
      return (
        <span data-tip={full} className={chip}>
          <Crosshair size={12} className="shrink-0 text-accent-soft" aria-hidden />
          <span className="truncate">
            {ctx.name}, {ctx.second}
            {extra > 0 && <span className="text-muted-hi"> +{extra}</span>}
          </span>
        </span>
      );
    }
    case "unsent":
      return (
        <span className={`${chip} pr-1`}>
          <Crosshair size={12} className="shrink-0 text-muted-hi" aria-hidden />
          <span className="truncate">Selección sin enviar</span>
          <button onClick={onInclude} className="h-6 shrink-0 rounded-full px-2 text-[11.5px] font-medium text-accent-soft hover:bg-field">
            Incluir
          </button>
        </span>
      );
    case "none":
      return (
        <span className={chip}>
          <File size={12} className="shrink-0 text-muted-hi" aria-hidden />
          <span className="truncate">Sin documento abierto</span>
        </span>
      );
    default: {
      const rest = elements === 0 ? "vacía" : elements === 1 ? "1 elemento" : `${elements} elementos`;
      return (
        <span data-tip={`Página «${ctx.page}» · ${rest}`} className={chip}>
          <File size={12} className="shrink-0 text-muted-hi" aria-hidden />
          <span className="truncate">
            Página «{ctx.page}»<span className="text-muted-hi"> · {rest}</span>
          </span>
        </span>
      );
    }
  }
}

function QuickAction({ icon: Icon, label, reason, onRun }: { icon: LucideIcon; label: string; reason?: string; onRun: () => void }) {
  const disabled = !!reason;
  return (
    <button
      aria-disabled={disabled || undefined}
      data-tip={reason}
      onClick={() => !disabled && onRun()}
      className={`flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] text-muted transition-colors duration-150 motion-reduce:transition-none ${disabled ? "cursor-not-allowed opacity-50" : "hover:bg-panel-hi hover:text-fg"}`}
    >
      <Icon size={14} aria-hidden />
      {label}
    </button>
  );
}
