import { ArrowUp, Crosshair, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_ATTACHMENTS, parseAgentNames, type ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { ACCEPT, addCapture, addFiles, detachTray, filesOf, isUploading, releaseTray, restoreTray, setDraft, useTray, type TrayItem } from "../../services/attachments.ts";
import { launchAgents, onAgentError, onAgentLaunched, sendToAgent, stopAgent } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planAllowed, settingsToSend, togglePlan } from "./modes.ts";
import { ModelPicker, MultiPill, PermissionsPicker, PlanToggle } from "./AgentSettings.tsx";
import { AttachButton, AttachmentTray, DropZone } from "./ChatAttachments.tsx";
import { ComposerPlusMenu, MULTI_NEEDS_NEW } from "./ComposerPlusMenu.tsx";
import { RolePicker } from "./ModePicker.tsx";
import { MultiLaunch } from "./MultiLaunch.tsx";
import { launchLabel, taskPlaceholder, type LaunchDraft } from "./launchModel.ts";
import { useGroupLaunch } from "./useGroupLaunch.ts";
import type { Prefs } from "./prefs.ts";

// ── Compositor ────────────────────────────────────────────────────────

export { MENU_ITEM } from "./ComposerPlusMenu.tsx";

/** Envío a la espera de confirmación: si el servidor rechaza ese envío (`agent:error` con su `ref`), texto y adjuntos vuelven al compositor. */
interface PendingSend {
  ref: string;
  /** Bandeja (hilo) desde la que se envió: si falla, texto e imágenes vuelven ahí aunque se haya cambiado de hilo. */
  tray: string;
  text: string;
  items: TrayItem[];
  at: number;
  /** `agent:launch` (modo grupo): se confirma con `agent:launched`, no con la llegada del mensaje. */
  launch?: boolean;
}

export function Composer({
  thread,
  prefs,
  setPrefs,
  multi,
  setMulti,
  focusKey,
}: {
  thread: ChatThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Modo grupo (spec 017): borrador del lanzador, o null con un solo agente. Vive en `AgentChat`. */
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  /** Cambia cuando alguien de fuera abre el lanzador (p. ej. «Pedir variantes…» del menú contextual): foco al texto. */
  focusKey?: number;
}) {
  const text = useTray((s) => s.draft);
  const setText = setDraft;
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const tray = useTray((s) => s.items);
  // Aviso para lectores de pantalla solo cuando el plan cambia con el atajo (con el botón ya lo dice aria-pressed).
  const [planNotice, setPlanNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  // Selector de archivos propio de «Subir imagen…» del menú +: bajo 500 px el clip se oculta y este es el camino.
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<PendingSend | null>(null);

  // Una conversación existente sigue con su agente; las nuevas usan la preferencia.
  const provider = thread?.provider ?? prefs.provider;
  const info = providers.find((p) => p.id === provider);
  const settings = prefs.settings[provider];
  const setSettings = (next: AgentSettings) => setPrefs({ settings: { ...prefs.settings, [provider]: next } });
  const running = thread?.status === "running";
  const planPending = !!thread?.pendingPlan?.ready && !running;
  const uploading = isUploading(tray);
  const full = tray.length >= MAX_ATTACHMENTS;
  const canSend = connected && !!text.trim() && !running && !!info?.available && !uploading;
  const sendTitle = uploading
    ? "Esperando a que suban las imágenes"
    : !text.trim()
      ? tray.length
        ? "Escribe un mensaje para enviar las imágenes"
        : "Escribe un mensaje"
      : canSend
        ? "Enviar"
        : "No disponible";
  const review = prefs.role === "critic" ? 0 : prefs.review;

  const group = useGroupLaunch({ multi, setMulti, thread, prefs, setPrefs, provider, settings, text, uploading, focus: () => input.current?.focus() });
  const { blocker, setLaunching } = group;
  // El efecto de confirmación se monta una vez: siempre llama a la última versión.
  const exitRef = useRef(group.exit);
  exitRef.current = group.exit;

  useEffect(() => {
    const onPrompt = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      input.current?.focus();
    };
    window.addEventListener("jav:prompt", onPrompt);
    return () => window.removeEventListener("jav:prompt", onPrompt);
  }, []);

  useEffect(() => {
    if (focusKey) input.current?.focus();
  }, [focusKey]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  // Confirmación del último envío: llega su mensaje al hilo (éxito) o su propio `agent:error` (se restaura).
  // Otros avisos de error (de otra acción del editor) no cuentan: restaurar entonces duplicaría el envío.
  useEffect(() => {
    const settle = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      releaseTray(p.items);
    };
    const unsub = useEditor.subscribe((s, prev) => {
      const p = pending.current;
      if (!p || p.launch) return;
      if (s.threads !== prev.threads) {
        const sent = p.text.trim();
        const arrived = Object.values(s.threads).some((t) =>
          t.items.some((i) => i.kind === "user" && i.text.trim() === sent && Date.parse(i.at) >= p.at - 5000),
        );
        if (arrived) return settle();
      }
    });
    const unsubError = onAgentError((ref) => {
      const p = pending.current;
      if (!p || p.ref !== ref) return;
      pending.current = null;
      if (p.launch) setLaunching(false);
      setDraft((cur) => (cur.trim() ? cur : p.text), p.tray);
      restoreTray(p.items, p.tray);
    });
    // Grupo lanzado: net.ts ya abrió el primer agente; el compositor sale del modo grupo.
    const unsubLaunched = onAgentLaunched((ref) => {
      const p = pending.current;
      if (!p || p.ref !== ref) return;
      settle();
      setLaunching(false);
      exitRef.current(true);
    });
    const timer = setInterval(() => {
      const p = pending.current;
      if (!p || Date.now() - p.at <= 20000) return;
      if (p.launch) setLaunching(false);
      settle();
    }, 5000);
    return () => {
      unsub();
      unsubError();
      unsubLaunched();
      clearInterval(timer);
      settle();
    };
  }, []);

  const launch = () => {
    if (!multi) return;
    group.setShowErrors(true);
    if (blocker) return;
    const attachments = tray.flatMap((i) => (i.attachment ? [{ id: i.attachment.id, name: i.attachment.name, source: i.attachment.source }] : []));
    const ref = launchAgents(group.spec(multi, attachments));
    if (pending.current) releaseTray(pending.current.items);
    const sent = detachTray();
    pending.current = { ref, tray: sent.tray, text, items: sent.items, at: Date.now(), launch: true };
    setLaunching(true);
    setText("");
  };

  const submit = () => {
    if (multi) return launch();
    if (!canSend) return;
    const attachments = tray.flatMap((i) => (i.attachment ? [i.attachment] : []));
    const ref = sendToAgent({ threadId: thread?.id ?? null, provider, settings: settingsToSend(settings, prefs.role), prompt: text, role: prefs.role, review, withSelection: prefs.withSelection, attachments, agentNames: parseAgentNames(prefs.agentNames) });
    if (pending.current) releaseTray(pending.current.items);
    const sent = detachTray();
    pending.current = { ref, tray: sent.tray, text, items: sent.items, at: Date.now() };
    setText("");
  };

  // Conversación de la variante elegida (spec 019 · «Seguir iterando»): su frame ocupa ya el sitio del original.
  const g = thread?.group;
  const iterateOn = g?.mode === "variants" && g.variant?.picked?.zoneId === g.zoneId ? g.variant.sourceName : null;

  const selected = doc ? selection.map((id) => findResolved(doc, id)?.name ?? id) : [];
  // El plan solo tiene sentido si el agente puede cambiar algo: ni en Solo lectura ni con el Crítico.
  const planAvailable = planAllowed(settings, prefs.role);
  const planOn = planAvailable && settings.plan;
  const switchPlan = () => planAvailable && setSettings(togglePlan(settings));

  return (
    <div className="shrink-0 px-3 pt-2 pb-3">
      <DropZone className="@container relative rounded-[22px] border border-line bg-field shadow-[0_2px_12px_rgba(0,0,0,0.25)] transition-[border-color] duration-150 motion-reduce:transition-none has-[textarea:focus]:border-accent/50">
        {multi && (
          <MultiLaunch
            draft={multi}
            onDraft={group.update}
            catalog={group.catalog}
            targets={group.targets}
            threads={group.threads}
            settings={prefs.settings}
            role={prefs.role}
            showErrors={group.showErrors}
            onExit={() => group.exit()}
            onSubmit={launch}
            source={group.source}
          />
        )}
        <AttachmentTray />
        {selected.length > 0 && prefs.withSelection && (
          <div className="flex px-2.5 pt-2.5">
            <span className="flex max-w-full items-center gap-1.5 rounded-full bg-panel-hi py-1 pr-1 pl-2.5 text-[11px] text-fg">
              <Crosshair size={11} className="shrink-0 text-accent-soft" />
              <span className="truncate">
                {selected.slice(0, 2).join(", ")}
                {selected.length > 2 && <span className="text-muted"> +{selected.length - 2}</span>}
              </span>
              <button
                data-tip="No enviar la selección"
                aria-label="No enviar la selección como contexto"
                onClick={() => setPrefs({ withSelection: false })}
                className="grid size-4 shrink-0 place-items-center rounded-full text-muted hover:bg-field hover:text-fg"
              >
                <X size={10} />
              </button>
            </span>
          </div>
        )}
        <textarea
          ref={input}
          rows={2}
          value={text}
          aria-label={multi ? (multi.mode === "variants" ? "Encargo para las variantes" : "Encargo para los agentes") : "Mensaje para el agente"}
          placeholder={
            multi
              ? taskPlaceholder(multi.mode)
              : planPending
              ? "Aprueba el plan o escribe otro encargo…"
              : iterateOn
                ? `Sigue iterando sobre «${iterateOn}»…`
              : planOn
                ? thread
                  ? "Pide un cambio: primero verás un plan…"
                  : "Pide algo: primero verás un plan…"
                : thread
                  ? "Responde o pide un cambio…"
                  : prefs.role === "critic"
                    ? "¿Qué reviso?"
                    : "Describe lo que quieres diseñar…"
          }
          onChange={(e) => setText(e.target.value)}
          aria-keyshortcuts={planAvailable && !multi ? "Shift+Tab" : undefined}
          onPaste={(e) => {
            // Imágenes del portapapeles: se adjuntan. Texto sin imágenes: pegado normal.
            const files = filesOf(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            void addFiles(files);
          }}
          onKeyDown={(e) => {
            const composing = e.nativeEvent.isComposing || e.keyCode === 229;
            // Mayús+Tab alterna el plan (como Claude Code), pero solo con el campo vacío: con texto, o sin plan
            // disponible, navega hacia atrás como siempre y el foco nunca queda atrapado.
            // Esc en el encargo sale del modo grupo (sube un nivel); con texto seleccionado no hace nada.
            if (e.key === "Escape" && multi && !composing && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
              e.preventDefault();
              e.stopPropagation();
              group.exit();
              return;
            }
            if (e.key === "Tab" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !composing && planAvailable && !multi && text === "") {
              e.preventDefault();
              if (e.repeat) return;
              setPlanNotice(settings.plan ? "Modo plan desactivado" : "Modo plan activado");
              switchPlan();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !composing) {
              e.preventDefault();
              submit();
            }
          }}
          className="block max-h-[200px] min-h-[64px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[13px] leading-relaxed text-fg outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5 @max-[360px]:gap-0">
          <div className="shrink-0">
            <ComposerPlusMenu
              prefs={prefs}
              setPrefs={setPrefs}
              full={full}
              role={multi ? "designer" : prefs.role}
              onPickFiles={() => fileInput.current?.click()}
              onCapture={() => {
                void addCapture();
                input.current?.focus();
              }}
              onSuggestion={(s) => {
                setText(s);
                input.current?.focus();
              }}
              multi={{ active: !!multi, blocker: thread ? MULTI_NEEDS_NEW : null, onToggle: () => (multi ? group.exit() : group.enter()) }}
            />
          </div>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            tabIndex={-1}
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              // Permite volver a elegir el mismo archivo.
              e.currentTarget.value = "";
              void addFiles(files);
              input.current?.focus();
            }}
          />
          {/* El clip solo con sitio (≥ 500 px); por debajo «Subir imagen…» del menú + hace lo mismo. */}
          <span className="contents @max-[500px]:hidden">
            <AttachButton />
          </span>
          {multi ? (
            <>
              {/* Modo grupo: sin Rol (siempre Diseñador), Modelo (va por fila) ni Plan (no aplica). */}
              <MultiPill count={multi.rows.length} mode={multi.mode} onExit={() => group.exit()} />
              <PermissionsPicker settings={settings} critic={false} onChange={setSettings} />
            </>
          ) : (
            <>
              <RolePicker prefs={prefs} setPrefs={setPrefs} />
              <ModelPicker
                provider={provider}
                settings={settings}
                lockedTo={thread?.provider ?? null}
                onPickModel={(p, model) => setPrefs({ provider: p, settings: { ...prefs.settings, [p]: { ...prefs.settings[p], model } } })}
                onChange={setSettings}
                agentNames={prefs.agentNames}
                onAgentNames={(agentNames) => setPrefs({ agentNames })}
              />
              <PermissionsPicker settings={settings} critic={prefs.role === "critic"} onChange={setSettings} />
              <PlanToggle
                on={settings.plan}
                available={planAvailable}
                onToggle={() => {
                  setPlanNotice("");
                  switchPlan();
                }}
              />
            </>
          )}
          <span className="sr-only" aria-live="polite">
            {planNotice}
          </span>

          <div className="ml-auto flex shrink-0 items-center">
            {running ? (
              <button
                data-tip="Detener"
                aria-label="Detener"
                onClick={() => stopAgent(thread.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : multi ? (
              <button
                data-tip={blocker ?? launchLabel(multi.rows.length, multi.mode)}
                data-tip-key={blocker ? undefined : "↵"}
                aria-label={launchLabel(multi.rows.length, multi.mode)}
                disabled={!!blocker}
                onClick={launch}
                className={SEND_BUTTON}
              >
                <ArrowUp size={16} strokeWidth={2.25} />
              </button>
            ) : (
              <button
                data-tip={sendTitle}
                data-tip-key={canSend ? "↵" : undefined}
                aria-label="Enviar"
                disabled={!canSend}
                onClick={submit}
                className={SEND_BUTTON}
              >
                <ArrowUp size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </DropZone>
    </div>
  );
}

const SEND_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] disabled:bg-fg/15 disabled:text-fg/40 disabled:hover:opacity-100 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100";
