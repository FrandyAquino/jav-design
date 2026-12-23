import { ArrowUp, Camera, Crosshair, LoaderCircle, Square, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_ATTACHMENTS } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { ACCEPT, addCapture, addFiles, filesOf, isUploading, setDraft, useTray } from "../../services/attachments.ts";
import { stopAgent } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planAllowed, togglePlan } from "./modes.ts";
import { ComposerOptions, ModelPicker, PermissionsPicker } from "./AgentSettings.tsx";
import { ExecutionPopover } from "./ExecutionPopover.tsx";
import { AttachButton, AttachmentTray, DropZone } from "./ChatAttachments.tsx";
import { ComposerPlusMenu, MULTI_NEEDS_NEW } from "./ComposerPlusMenu.tsx";
import { RolePicker } from "./ModePicker.tsx";
import { reviewRoute } from "./reviewRoute.ts";
import { useDeckIntent } from "./deckIntent.ts";
import { launchLabel, taskPlaceholder, type LaunchDraft } from "./launchModel.ts";
import { useGroupLaunch } from "./useGroupLaunch.ts";
import { CAPTURE_TEXT, type Prefs } from "./prefs.ts";
import { QueueList } from "./QueueList.tsx";
import { composerKeyAction, QUEUE_TEXT } from "./queueModel.ts";
import { SlashMenu } from "./SlashMenu.tsx";
import { hasSendableContent, removeSkillLabel, skillChipLabel } from "./slashModel.ts";
import { useComposerSend, useSlashMenu } from "./useComposerSend.ts";
import type { ComposerThread } from './composerThread.ts';
import { DeliveryNotice } from './DeliveryNotice.tsx';
import { selectionChipContext } from "./emptyChatModel.ts";
import { runQueueOperation, useQueueOperations } from './queueRecovery.ts';
import arcComposer from '../../ui/arc/blocks/ai-composer/ai-composer.module.css';

export const Composer = memo(function Composer({
  thread,
  prefs,
  setPrefs,
  multi,
  setMulti,
  focusKey,
  enterMultiKey,
  onFreshMulti,
}: {
  thread: ComposerThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Modo grupo (spec 021): borrador del lanzador, o null con un solo agente. Vive en `AgentChat`. */
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  /** Cambia cuando alguien de fuera abre el lanzador (p. ej. «Pedir variantes…» del menú contextual): foco al texto. */
  focusKey?: number;
  /** Cambia cuando hay que abrir el lanzador en una conversación nueva (botón «Agentes» con un hilo abierto). */
  enterMultiKey?: number;
  /** Empieza una conversación nueva y pide abrir el lanzador (la vive `AgentChat`). */
  onFreshMulti?: () => void;
}) {
  const text = useTray((s) => s.draft);
  const setText = setDraft;
  const providers = useEditor((s) => s.providers);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const tray = useTray((s) => s.items);
  const trayKey = useTray((s) => s.current);
  const queueOperations = useQueueOperations(s => s.operations);
  const queuePending = Object.values(queueOperations).some(operation => operation.threadId === thread?.id && operation.status !== 'rejected');
  // Aviso para lectores de pantalla solo cuando el plan cambia con el atajo (con el botón ya lo dice aria-pressed).
  const [planNotice, setPlanNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  // Selector de archivos propio de «Subir imagen…» del menú +: bajo 500 px el clip se oculta y este es el camino.
  const fileInput = useRef<HTMLInputElement>(null);

  // Una conversación existente sigue con su agente; las nuevas usan la preferencia.
  const provider = thread?.provider ?? prefs.provider;
  const deck = useDeckIntent(s => !thread && !!s.request);
  const judge = !!thread?.judge;
  const inspection = !!thread?.team;
  const settings = prefs.settings[provider];
  const setSettings = (next: AgentSettings) => setPrefs({ settings: { ...prefs.settings, [provider]: next } });
  const planPending = !!thread?.pendingPlan?.ready && thread.status !== "running";
  const uploading = isUploading(tray);
  const full = tray.length >= MAX_ATTACHMENTS;
  const critic = prefs.role === "critic";
  const readOnly = settings.permissions.level === "read";
  const review = critic || readOnly ? 0 : prefs.review;
  const route = reviewRoute(provider, settings, providers, review, { grouped: !!thread?.group, critic });

  const group = useGroupLaunch({ multi, setMulti, thread, prefs, setPrefs, provider, settings, text, uploading, images: tray.length, focus: () => input.current?.focus() });
  const { blocker } = group;
  // Lanzador pedido desde una conversación abierta: se abre en cuanto el compositor ya no tiene hilo.
  const enterRef = useRef(group.enter);
  enterRef.current = group.enter;
  // Cada petición se atiende una vez: volver luego a «Nueva conversación» no debe reabrir el lanzador.
  const handledMultiKey = useRef(enterMultiKey ?? 0);
  useEffect(() => {
    if (!enterMultiKey || enterMultiKey === handledMultiKey.current || thread) return;
    handledMultiKey.current = enterMultiKey;
    enterRef.current();
  }, [enterMultiKey, thread]);
  const enterMulti = () => (thread ? onFreshMulti?.() : group.enter());
  const send = useComposerSend({ thread, prefs, multi, group, settings: route.settings, available: route.available && !inspection, review, selected: selection.length, input });
  const { state, running } = send;
  const slash = useSlashMenu({ text, group: !!multi, input, onPick: send.pickSkill });
  const connected = slash.connected;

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
    // El motor puede ajustar el campo sin forzar dos layouts del historial por cada tecla.
    if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  // Conversación de la variante elegida (spec 019 · «Seguir iterando»): su frame ocupa ya el sitio del original.
  const g = thread?.group;
  const iterateOn = g?.mode === "variants" && g.variant?.picked?.zoneId === g.zoneId ? g.variant.sourceName : null;

  const selected = useMemo(() => selectionChipContext(doc, selection), [doc, selection]);
  // El plan solo tiene sentido si el agente puede cambiar algo: ni en Solo lectura ni con el Crítico.
  const planAvailable = planAllowed(settings, prefs.role);
  const planOn = planAvailable && settings.plan;
  const switchPlan = () => planAvailable && setSettings(togglePlan(settings));

  return (
    <div className={`${arcComposer.dock} jav-composer-dock`}>
      <DeliveryNotice tray={trayKey} />
      <DropZone className={`${arcComposer.surface} jav-composer-surface @container`}>
        {!multi && <div className="jav-composer-model-row" aria-label="Configuración del próximo mensaje">
          <ModelPicker
            provider={provider}
            settings={settings}
            lockedTo={thread?.provider ?? null}
            onPickModel={(p, model) => setPrefs({ provider: p, settings: { ...prefs.settings, [p]: { ...prefs.settings[p], model } } })}
            onChange={setSettings}
            agentNames={prefs.agentNames}
            onAgentNames={(agentNames) => setPrefs({ agentNames })}
          />
        </div>}
        {!multi && (
          <div role="status" className="text-[11px] leading-4 text-muted-hi [overflow-wrap:anywhere]">
            {inspection ? "Conversación de equipo de solo consulta" :
              (planPending || thread?.queue?.length ? "Próximo mensaje · " : "") + route.summary}
          </div>
        )}
        {slash.open && <SlashMenu id={slash.listId} view={slash.view} connected={connected} active={slash.active} onActiveChange={slash.setActive} onPick={slash.pick} />}
        {thread && !multi && (
          <QueueList
            thread={thread}
            providers={providers}
            mac={send.mac}
            connected={connected}
            pending={queuePending}
            onSendNow={(queueId) => void runQueueOperation(thread.id, "now", thread.queue?.find(item => item.id === queueId))}
            onRemove={(queueId) => void runQueueOperation(thread.id, "remove", thread.queue?.find(item => item.id === queueId))}
            onResume={() => void runQueueOperation(thread.id, "resume")}
          />
        )}
        <AttachmentTray />
        {((send.skill && !multi) || (selected.count > 0 && prefs.withSelection)) && (
          <div className="jav-composer-chips">
            {send.skill && !multi && (
              <span className="flex max-w-full min-w-0 items-center gap-1 rounded-full bg-accent/15 py-1 pr-1 pl-2.5 font-mono text-[11px] text-accent-soft">
                <span className="truncate">{skillChipLabel(send.skill)}</span>
                <button
                  data-tip={removeSkillLabel(send.skill)}
                  aria-label={removeSkillLabel(send.skill)}
                  onClick={() => {
                    send.removeSkill();
                    input.current?.focus();
                  }}
                  className="grid size-4 shrink-0 place-items-center rounded-full text-accent-soft/80 transition-colors duration-150 hover:bg-accent/20 hover:text-fg motion-reduce:transition-none"
                >
                  <X size={10} />
                </button>
              </span>
            )}
            {selected.count > 0 && prefs.withSelection && (
              <span className="jav-composer-chip">
                {/* Un solo icono, como el diseño: con captura automática, la cámara sustituye a la mira. */}
                {send.capture.capture && !multi ? (
                  <span data-tip={CAPTURE_TEXT.chipTip} aria-label={CAPTURE_TEXT.chipTip} role="img" className="grid shrink-0 place-items-center text-[var(--shell-accent)]">
                    <Camera size={12} aria-hidden />
                  </span>
                ) : (
                  <Crosshair size={12} aria-hidden />
                )}
                <span className="truncate" data-tip={send.capture.noRoom && !multi ? CAPTURE_TEXT.noRoom : undefined}>
                  {selected.names.join(", ")}
                  {selected.count > 2 && <span className="text-muted"> +{selected.count - 2}</span>}
                </span>
                <button
                  data-tip="No enviar la selección"
                  aria-label="No enviar la selección como contexto"
                  onClick={() => setPrefs({ withSelection: false })}
                  className="jav-composer-chip-remove"
                >
                  <X size={11} />
                </button>
              </span>
            )}
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          {...slash.combobox}
          aria-label={multi ? (multi.mode === "variants" ? "Encargo para las variantes" : "Encargo para los agentes") : "Mensaje para el agente"}
          placeholder={
            multi
              ? taskPlaceholder(multi.mode, multi.team)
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
                  : critic || readOnly
                    ? "¿Qué reviso?"
                    : "Describe lo que quieres diseñar…"
          }
          onChange={(e) => {
            setText(e.target.value);
            slash.trackCaret(e.currentTarget);
          }}
          onSelect={(e) => slash.trackCaret(e.currentTarget)}
          aria-keyshortcuts={planAvailable && !multi ? "Shift+Tab" : undefined}
          onPaste={(e) => {
            // Imágenes del portapapeles: se adjuntan. Texto sin imágenes: pegado normal.
            const files = filesOf(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            void addFiles(files);
          }}
          onKeyDown={(e) => {
            if (slash.onKeyDown(e)) return;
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
            // Enter envía (o pone en cola con el agente trabajando); ⌘↵/Ctrl+↵ trabajando interrumpe y envía ya.
            const action = composerKeyAction({ key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, isComposing: composing }, running && !multi, send.mac);
            if (action) {
              e.preventDefault();
              void send.submit(action === "interrupt" ? "interrupt" : action === "queue" ? "queue" : undefined);
            }
          }}
          className="jav-composer-input"
        />
        <div className="jav-composer-actions">
          <div className="shrink-0">
            <ComposerPlusMenu
              prefs={prefs}
              setPrefs={setPrefs}
              full={full}
              role={multi ? "designer" : readOnly ? "critic" : prefs.role}
              deck={deck}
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
          {/* «Ejecución» ocupa siempre el mismo sitio: el popover no se cierra al pasar de un agente a varios. */}
          {!multi && !judge && !inspection && !deck && (
            <RolePicker prefs={prefs} setPrefs={setPrefs} provider={provider} grouped={!!thread?.group} summary={route.summary} />
          )}
          <ExecutionPopover
            draft={multi ?? group.idle}
            onDraft={group.update}
            catalog={group.catalog}
            targets={group.targets}
            threads={group.threads}
            settings={prefs.settings}
            source={group.source}
            exploreProblem={group.exploreProblem}
            teamProblem={group.teamProblem}
            showErrors={group.showErrors}
            onSubmit={send.launch}
            onFresh={thread ? enterMulti : undefined}
          />
          {multi ? (
            /* Modo grupo: sin Rol (siempre Diseñador), Modelo (va por fila en «Avanzado») ni Plan (no aplica). */
            <PermissionsPicker settings={settings} critic={false} onChange={setSettings} />
          ) : (
            <ComposerOptions
              settings={settings}
              critic={critic}
              onChange={setSettings}
              planAvailable={planAvailable}
              onPlanToggle={() => {
                setPlanNotice("");
                switchPlan();
              }}
            />
          )}
          <span className="sr-only" aria-live="polite">
            {planNotice}
          </span>

          {/* Trabajando: Detener siempre; Enviar al lado en cuanto hay algo que poner en cola ([■] [↑]). */}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {thread && running && !multi && (
              <button
                data-tip="Detener"
                aria-label="Detener"
                onClick={() => stopAgent(thread.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <Square size={11} fill="currentColor" />
              </button>
            )}
            {multi ? (
              <button
                data-tip={blocker ?? launchLabel(multi.rows.length, multi.mode, multi.team)}
                data-tip-key={blocker ? undefined : "↵"}
                aria-label={launchLabel(multi.rows.length, multi.mode, multi.team)}
                disabled={!!blocker}
                onClick={send.launch}
                className={SEND_BUTTON}
              >
                <ArrowUp size={15} strokeWidth={2.25} />
              </button>
            ) : (
              (!running || state.busy || hasSendableContent(text, send.skill)) && (
                <button
                  data-tip={state.tip}
                  data-tip-key={state.key}
                  aria-label={state.busy ? state.tip : state.mode === "queue" ? QUEUE_TEXT.queue : "Enviar"}
                  aria-busy={state.busy || undefined}
                  disabled={!state.enabled}
                  onClick={() => void send.submit()}
                  className={SEND_BUTTON}
                >
                  {state.busy ? (
                    <LoaderCircle size={16} aria-hidden className="animate-spin motion-reduce:animate-none" />
                  ) : (
                    <ArrowUp size={15} strokeWidth={2.25} />
                  )}
                </button>
              )
            )}
          </div>
        </div>
      </DropZone>
    </div>
  );
});

const SEND_BUTTON =
  "jav-send-button grid size-8 shrink-0 place-items-center rounded-lg bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] disabled:bg-fg/15 disabled:text-fg/40 disabled:hover:opacity-100 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100";
