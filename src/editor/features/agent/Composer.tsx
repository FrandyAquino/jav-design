import { ArrowUp, ChevronDown, Crosshair, Eye, FlaskConical, Frame, Layers, ListChecks, LoaderCircle, LockOpen, RefreshCw, Square, UsersRound, WifiOff, X, type LucideIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isCliProvider, MAX_ATTACHMENTS, type ChatItem } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { ACCEPT, addCapture, addFiles, filesOf, isUploading, setDraft, useTray } from "../../services/attachments.ts";
import { stopAgent } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { planAllowed, togglePlan, withMode } from "./modes.ts";
import { ModelPicker, PermissionsSection, ReviewSection, modeOf } from "./AgentSettings.tsx";
import { ExecutionPopover } from "./ExecutionPopover.tsx";
import { AttachmentTray, DropZone } from "./ChatAttachments.tsx";
import { ComposerPlusMenu } from "./ComposerPlusMenu.tsx";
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
import { MentionMenu, useMentionMenu } from "./MentionMenu.tsx";
import { typeDraft } from "./mentions.ts";
import { useParallelIntent } from "./useParallelIntent.ts";
import type { ComposerThread } from './composerThread.ts';
import { DeliveryNotice } from './DeliveryNotice.tsx';
import { layerName } from "../../lib/doc.ts";
import { findResolvedInEditor } from "../../lib/documentLookup.ts";
import { LayerTypeIcon } from "../layers/LayerTypeIcon.tsx";
import { omitSelection } from "./selectionOmissions.ts";
import { runQueueOperation, useQueueOperations } from './queueRecovery.ts';
import { HISTORY_IDLE, historyKey, historyStep, sentHistory, type HistoryState } from "./composerHistory.ts";

/** Lo enviado en esta sesión desde una conversación nueva: ↑ en el compositor vacío también lo recupera. */
const sessionSent: string[] = [];

export const EXPERIMENT_TIP = "Experimenta y sorpréndeme";

export const Composer = memo(function Composer({
  thread,
  prefs,
  setPrefs,
  multi,
  setMulti,
  focusKey,
  globalPrefs,
  onMoveToNew,
}: {
  thread: ComposerThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Modo grupo (spec 021): borrador del lanzador, o null con un solo agente. Vive en `AgentChat`. */
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  /** Cambia cuando alguien de fuera abre el lanzador (p. ej. «Pedir variantes…» del menú contextual): foco al texto. */
  focusKey?: number;
  /** Los interruptores de «+» leen el ajuste guardado, aunque el borrador omita la selección actual. */
  globalPrefs: Prefs;
  /** Lleva este borrador (texto, imágenes y skill) a una conversación nueva (lo pedido en paralelo desde un hilo abierto). */
  onMoveToNew?: () => void;
}) {
  const text = useTray((s) => s.draft);
  const providers = useEditor((s) => s.providers);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const tray = useTray((s) => s.items);
  const trayKey = useTray((s) => s.current);
  const queueOperations = useQueueOperations(s => s.operations);
  const queuePending = Object.values(queueOperations).some(operation => operation.threadId === thread?.id && operation.status !== 'rejected');
  // Aviso para lectores de pantalla cuando una opción cambia con el teclado (con el botón ya lo dice aria-pressed).
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const history = useRef<HistoryState & { shown: string }>({ ...HISTORY_IDLE, shown: "" });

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

  const group = useGroupLaunch({ multi, setMulti, prefs, setPrefs, provider, settings, text, uploading, images: tray.length, focus: () => input.current?.focus() });
  const send = useComposerSend({
    thread, prefs, multi, group, settings: route.settings, available: route.available && !inspection, review, selected: selection.length, input,
    onSent: () => {
      if (prefs.role === "critic") setPrefs({ role: "designer" });
      history.current = { ...HISTORY_IDLE, shown: "" };
    },
  });
  const { state, running, launchBlocker: blocker } = send;
  const slash = useSlashMenu({ text, group: !!multi, input, onPick: send.pickSkill });
  const mention = useMentionMenu({ text, input, blocked: slash.open });
  const connected = slash.connected;
  const parallel = useParallelIntent({ text, multi, setMulti, group, thread: !!thread, blocked: deck || critic || readOnly || judge || inspection || !isCliProvider(provider), ask: planAllowed(settings, prefs.role) && settings.plan });

  useEffect(() => {
    const onPrompt = (e: Event) => {
      setDraft((e as CustomEvent<string>).detail);
      input.current?.focus();
    };
    // «Reintentar» de un error: reenvía aquel mensaje tal cual; lo que haya escrito o adjunto ahora no se toca.
    const onRetry = (e: Event) => void resendRef.current((e as CustomEvent<ChatItem>).detail);
    window.addEventListener("jav:prompt", onPrompt);
    window.addEventListener("jav:retry", onRetry);
    return () => {
      window.removeEventListener("jav:prompt", onPrompt);
      window.removeEventListener("jav:retry", onRetry);
    };
  }, []);
  const resendRef = useRef(send.resend);
  resendRef.current = send.resend;

  useEffect(() => {
    if (focusKey) input.current?.focus();
  }, [focusKey]);

  // Cambio rápido de conversación: el foco se queda en el texto y el historial de ↑/↓ es el del hilo nuevo.
  // Si se estaba mirando un mensaje antiguo, la bandeja que se deja recupera lo que había a medio escribir.
  useLayoutEffect(() => () => {
    const { index, saved, shown } = history.current;
    history.current = { ...HISTORY_IDLE, shown: "" };
    if (index >= 0) setDraft((now) => (now === shown ? saved : now), trayKey);
  }, [trayKey]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    // El motor puede ajustar el campo sin forzar dos layouts del historial por cada tecla.
    if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [text]);

  // Conversación de la variante elegida (spec 019 · «Seguir iterando»): su frame ocupa ya el sitio del original.
  const g = thread?.group;
  const iterateOn = g?.mode === "variants" && g.variant?.picked?.zoneId === g.zoneId ? g.variant.sourceName : null;

  const selected = useMemo(() => doc && selection.length === 1 ? findResolvedInEditor(doc, selection[0]!) : null, [doc, selection]);
  const selectionLabel = selection.length > 1 ? `${selection.length} nodos` : selected ? layerName(selected) : null;
  // El plan solo tiene sentido si el agente puede cambiar algo: ni en Solo lectura ni con el Crítico.
  const planAvailable = planAllowed(settings, prefs.role);
  const planOn = planAvailable && settings.plan && !multi;
  const switchPlan = () => planAvailable && setSettings(togglePlan(settings));
  const planBlocked = multi ? "En paralelo no hay plan previo" : critic ? "Con «Solo revisar» no hay cambios que aprobar" : readOnly ? "En Solo lectura el agente no edita" : null;
  const reviewBlocked = multi ? "En paralelo todos diseñan" : judge || inspection ? "Esta conversación es de solo consulta" : deck ? "El deck lo hace el Diseñador" : readOnly ? "En Solo lectura ya solo mira" : null;
  const experimentBlocked = critic ? "Con «Solo revisar» no hay nada que experimentar" : readOnly ? "En Solo lectura el agente no diseña" : null;
  const experimentOn = prefs.experiment && !experimentBlocked;
  const mode = modeOf(settings);

  const placeholder = multi
    ? taskPlaceholder(multi.mode, multi.team)
    : inspection
      ? "Conversación de equipo de solo consulta"
      : planPending
        ? "Aprueba el plan o escribe otro encargo…"
        : iterateOn
          ? `Sigue iterando sobre «${iterateOn}»…`
          : critic || readOnly
            ? "¿Qué reviso?"
            : planOn
              ? "Pide algo: primero verás un plan…"
              : thread
                ? running ? "Escribe; se enviará al terminar…" : "Responde o pide un cambio…"
                : "Describe lo que quieres diseñar…";

  const focusInput = () => requestAnimationFrame(() => input.current?.focus());
  const chips: ReactNode[] = [];
  if (thread && multi) {
    chips.push(<ModeChip key="parallel" icon={UsersRound} tone="accent" label={multi.team ? "Nuevo equipo al enviar" : "Nuevo grupo al enviar"} remove="Volver al agente actual" onRemove={() => group.exit()} />);
  } else if (parallel.applied) {
    chips.push(<ModeChip key="parallel" icon={UsersRound} tone="accent" label={parallel.applied} remove="Hacerlo con un solo agente" onRemove={() => { parallel.dismiss(); focusInput(); }} />);
  } else if (parallel.offer && (!parallel.offer.move || onMoveToNew)) {
    const { label, move } = parallel.offer;
    chips.push(
      <button key="parallel" type="button" className="jav-composer-chip jav-composer-chip-action" data-tone="accent" data-tip={move ? "Empieza una conversación nueva con este mensaje" : planOn ? "Se lanza sin plan previo" : "Lo prepara; aún no se envía"} onClick={() => { if (move) onMoveToNew?.(); else parallel.accept(); focusInput(); }}>
        <UsersRound size={12} aria-hidden />
        <span className="truncate">{label}</span>
      </button>,
    );
  }
  if (critic && !multi) chips.push(<ModeChip key="critic" icon={Eye} tone="critic" label="Solo revisar" remove="Volver a diseñar" onRemove={() => { setPrefs({ role: "designer" }); focusInput(); }} />);
  if (planOn) chips.push(<ModeChip key="plan" icon={ListChecks} tone="accent" label="Plan" remove="Quitar el plan previo" onRemove={() => { switchPlan(); focusInput(); }} />);
  if (mode.id !== "edit") chips.push(<ModeChip key="mode" icon={mode.id === "full" ? LockOpen : Eye} tone={mode.id === "full" ? "amber" : undefined} label={mode.chip} remove="Volver a Editar" onRemove={() => { setSettings(withMode(settings, "edit")); focusInput(); }} />);
  if (review > 0 && !multi && !reviewBlocked) chips.push(<ModeChip key="review" icon={RefreshCw} label={`Revisión ×${review}`} remove="Quitar la revisión automática" onRemove={() => { setPrefs({ review: 0 }); focusInput(); }} />);
  if (send.skill && !multi) {
    chips.push(
      <span key="skill" className="jav-composer-chip" data-tone="accent">
        <span className="truncate font-mono">{skillChipLabel(send.skill)}</span>
        <button type="button" data-tip={removeSkillLabel(send.skill)} aria-label={removeSkillLabel(send.skill)} onClick={() => { send.removeSkill(); focusInput(); }} className="jav-composer-chip-remove">
          <X size={11} aria-hidden />
        </button>
      </span>,
    );
  }
  if (doc && selectionLabel && prefs.withSelection && !deck) {
    const shot = send.capture.capture && !multi;
    const captureHint = send.capture.noRoom && !multi ? CAPTURE_TEXT.noRoom : shot ? CAPTURE_TEXT.chipTip : "La selección viaja como contexto";
    const description = `${selectionLabel} · ${captureHint}`;
    chips.push(
      <span key="selection" className="jav-composer-chip jav-selection-tag" data-tip={description}>
        <span className="jav-selection-symbol" aria-hidden>
          {!selected ? <Layers size={13} /> : selected.type === "frame" ? <Frame size={13} /> : <LayerTypeIcon node={selected} size={13} />}
        </span>
        <span className="truncate">{selectionLabel}</span>
        <button type="button" className="jav-selection-remove" aria-label="No enviar la selección como contexto" aria-description={description}
          data-tip={`Quitar ${selectionLabel} del mensaje`} onClick={() => { omitSelection(trayKey, true); focusInput(); }}>
          <X size={13} aria-hidden />
        </button>
      </span>,
    );
  } else if (thread && !inspection && doc && selectionLabel && !globalPrefs.withSelection && !deck) {
    chips.push(
      <button key="selection" type="button" className="jav-composer-chip jav-composer-chip-action"
        data-tip="Volver a incluir la selección en este chat y los siguientes" onClick={() => { setPrefs({ withSelection: true }); focusInput(); }}>
        <Crosshair size={12} aria-hidden />
        <span className="truncate">Activar selección · {selectionLabel}</span>
      </button>,
    );
  }

  const problem = !connected ? "Sin conexión con Jav. El mensaje se queda aquí hasta que vuelva." : !multi && !route.available ? route.summary : null;

  return (
    <div className="jav-composer-dock">
      <DeliveryNotice tray={trayKey} />
      {thread && (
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
      <DropZone className="jav-composer-surface @container">
        {slash.open && <SlashMenu id={slash.listId} view={slash.view} connected={connected} active={slash.active} onActiveChange={slash.setActive} onPick={slash.pick} />}
        {mention.open && <MentionMenu id={mention.listId} options={mention.options} active={mention.active} onActiveChange={mention.setActive} onPick={mention.pick} />}
        <AttachmentTray />
        {chips.length > 0 && <div className="jav-composer-chips">{chips}</div>}
        <textarea
          ref={input}
          rows={1}
          value={text}
          {...(mention.open ? mention.combobox : slash.combobox)}
          aria-label={multi ? (multi.mode === "variants" ? "Encargo para las variantes" : "Encargo para los agentes") : "Mensaje para el agente"}
          aria-describedby={problem ? "composer-problem" : undefined}
          placeholder={placeholder}
          onChange={(e) => {
            typeDraft(e.target.value, e.target.selectionEnd);
            if (e.target.value !== history.current.shown) history.current = { ...HISTORY_IDLE, shown: "" };
            slash.trackCaret(e.currentTarget);
            mention.trackCaret(e.currentTarget);
          }}
          onSelect={(e) => { slash.trackCaret(e.currentTarget); mention.trackCaret(e.currentTarget); }}
          onBlur={mention.close}
          aria-keyshortcuts={planAvailable && !multi ? "Shift+Tab" : undefined}
          onPaste={(e) => {
            // Imágenes del portapapeles: se adjuntan. Texto sin imágenes: pegado normal.
            const files = filesOf(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            void addFiles(files);
          }}
          onKeyDown={(e) => {
            if (slash.onKeyDown(e) || mention.onKeyDown(e)) return;
            const el = e.currentTarget;
            const composing = e.nativeEvent.isComposing || e.keyCode === 229;
            if (e.key === "Escape" && !composing && el.selectionStart === el.selectionEnd) {
              // Esc sube un nivel: sale del modo grupo, detiene al agente con el campo vacío o suelta el foco.
              if (multi) { e.preventDefault(); e.stopPropagation(); if (parallel.applied) parallel.dismiss(); else group.exit(); return; }
              if (thread && running && text === "") { e.preventDefault(); e.stopPropagation(); stopAgent(thread.id); setNotice("Agente detenido"); return; }
              if (text === "") { e.preventDefault(); el.blur(); return; }
            }
            // Mayús+Tab alterna el plan (como Claude Code), pero solo con el campo vacío: con texto, o sin plan
            // disponible, navega hacia atrás como siempre y el foco nunca queda atrapado.
            if (e.key === "Tab" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !composing && planAvailable && !multi && text === "") {
              e.preventDefault();
              if (e.repeat) return;
              setNotice(settings.plan ? "Plan previo desactivado" : "Plan previo activado");
              switchPlan();
              return;
            }
            if (!multi && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              const h = history.current;
              const dir = historyKey({ key: e.key, text, start: el.selectionStart, end: el.selectionEnd, composing, modifiers: e.shiftKey || e.altKey || e.metaKey || e.ctrlKey, browsing: h.index >= 0, pristine: h.index >= 0 && text === h.shown });
              // Lo último escrito puede seguir en la cola: ↑ lo saca y lo devuelve al campo antes de ir al historial.
              const queued = dir === "prev" && h.index < 0 && text === "" ? thread?.queue?.at(-1) : undefined;
              if (thread && queued && connected && !e.repeat) {
                e.preventDefault();
                if (!queuePending) void runQueueOperation(thread.id, "remove", queued);
                return;
              }
              const items = thread ? useEditor.getState().threads[thread.id]?.items ?? [] : sessionSent.map((t, i) => ({ kind: "user", text: t, id: i }));
              const step = dir ? historyStep(sentHistory(items), h, dir, text) : null;
              if (step) {
                e.preventDefault();
                history.current = { ...step.state, shown: step.text };
                setDraft(step.text);
                const at = dir === "prev" ? 0 : step.text.length;
                requestAnimationFrame(() => input.current?.setSelectionRange(at, at));
                return;
              }
            }
            // Enter envía (o pone en cola con el agente trabajando); ⌘↵/Ctrl+↵ trabajando interrumpe y envía ya.
            const action = composerKeyAction({ key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, isComposing: composing }, running && !multi, send.mac);
            if (action) {
              e.preventDefault();
              if (!thread && !multi && text.trim()) sessionSent.push(text.trim());
              void send.submit(action === "interrupt" ? "interrupt" : action === "queue" ? "queue" : undefined);
            }
          }}
          className="jav-composer-input"
        />
        {problem && <p id="composer-problem" role="status" className="jav-composer-problem">{!connected && <WifiOff size={12} aria-hidden />}{problem}</p>}
        <div className="jav-composer-actions">
          <ComposerPlusMenu
            prefs={globalPrefs}
            setPrefs={setPrefs}
            full={full}
            deck={deck}
            onPickFiles={() => fileInput.current?.click()}
            onCapture={() => {
              void addCapture();
              input.current?.focus();
            }}
            plan={{ on: planOn, blocked: planBlocked, onToggle: switchPlan }}
            review={{ on: critic && !reviewBlocked, blocked: reviewBlocked, onToggle: () => setPrefs({ role: critic ? "designer" : "critic" }) }}
            onMention={() => {
              const next = !text || /\s$/.test(text) ? `${text}@` : `${text} @`;
              setDraft(next);
              requestAnimationFrame(() => { const el = input.current; el?.focus(); el?.setSelectionRange(next.length, next.length); if (el) mention.trackCaret(el); });
            }}
            onSkill={() => {
              if (!text.startsWith("/")) setDraft(`/${text}`);
              requestAnimationFrame(() => { const el = input.current; el?.focus(); el?.setSelectionRange(1, 1); if (el) slash.trackCaret(el); });
            }}
          />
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
          {!multi && (
            <ModelPicker
              provider={provider}
              settings={settings}
              lockedTo={thread?.provider ?? null}
              onPickModel={(p, model) => setPrefs({ provider: p, settings: { ...prefs.settings, [p]: { ...prefs.settings[p], model } } })}
              onChange={setSettings}
              agentNames={prefs.agentNames}
              onAgentNames={(agentNames) => setPrefs({ agentNames })}
              sections={<>
                <PermissionsSection settings={settings} critic={critic} onChange={setSettings} />
                <ReviewSection prefs={prefs} setPrefs={setPrefs} provider={provider} grouped={!!thread?.group} reason={critic ? "Con «Solo revisar» el Crítico ya revisa" : readOnly ? "En Solo lectura no hay cambios que revisar" : null} />
              </>}
            />
          )}
          {multi && <PermissionsBadge settings={settings} onChange={setSettings} />}
          <button
            type="button"
            aria-label="Experimento"
            aria-pressed={experimentOn}
            aria-disabled={experimentBlocked ? true : undefined}
            data-tip={experimentBlocked ?? (experimentOn ? `${EXPERIMENT_TIP}: activado. Una dirección de arte arriesgada en cada encargo` : EXPERIMENT_TIP)}
            onClick={() => {
              if (experimentBlocked) return;
              setPrefs({ experiment: !prefs.experiment });
              setNotice(prefs.experiment ? "Experimento desactivado" : "Experimento activado");
            }}
            className="jav-composer-tool jav-experiment"
          >
            <FlaskConical size={15} aria-hidden />
          </button>
          {!judge && !inspection && !deck && (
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
            />
          )}
          <span className="sr-only" aria-live="polite">{notice}</span>

          {/* Trabajando: Detener siempre; Enviar al lado en cuanto hay algo que poner en cola ([■] [↑]). */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {thread && running && (
              <button
                type="button"
                data-tip="Detener"
                data-tip-key="Esc"
                aria-label="Detener"
                onClick={() => { stopAgent(thread.id); input.current?.focus(); }}
                className="jav-stop-button"
              >
                <Square size={10} fill="currentColor" aria-hidden />
              </button>
            )}
            {multi ? (
              <button
                type="button"
                data-tip={blocker ?? launchLabel(multi.rows.length, multi.mode, multi.team)}
                data-tip-key={blocker ? undefined : "↵"}
                aria-label={launchLabel(multi.rows.length, multi.mode, multi.team)}
                disabled={!!blocker}
                onClick={send.launch}
                className="jav-send-button"
              >
                <ArrowUp size={16} strokeWidth={2.25} aria-hidden />
              </button>
            ) : (
              (!running || state.busy || hasSendableContent(text, send.skill)) && (
                <button
                  type="button"
                  data-tip={state.tip}
                  data-tip-key={state.key}
                  aria-label={state.busy ? state.tip : state.mode === "queue" ? QUEUE_TEXT.queue : "Enviar"}
                  aria-busy={state.busy || undefined}
                  disabled={!state.enabled}
                  onClick={() => {
                    if (!thread && text.trim()) sessionSent.push(text.trim());
                    void send.submit();
                    input.current?.focus();
                  }}
                  className="jav-send-button"
                >
                  {state.busy ? <LoaderCircle size={16} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <ArrowUp size={16} strokeWidth={2.25} aria-hidden />}
                </button>
              )
            )}
          </div>
        </div>
      </DropZone>
    </div>
  );
});

function ModeChip({ icon: Icon, label, remove, onRemove, tone }: { icon: LucideIcon; label: string; remove: string; onRemove: () => void; tone?: "accent" | "amber" | "critic" }) {
  return (
    <span className="jav-composer-chip" data-tone={tone}>
      <Icon size={12} aria-hidden />
      <span className="truncate">{label}</span>
      <button type="button" data-tip={remove} aria-label={remove} onClick={onRemove} className="jav-composer-chip-remove">
        <X size={11} aria-hidden />
      </button>
    </span>
  );
}

/** En modo grupo no hay selector de modelo (va por agente en «Avanzado»): los permisos, en su propio menú. */
function PermissionsBadge({ settings, onChange }: { settings: AgentSettings; onChange: (next: AgentSettings) => void }) {
  const mode = modeOf(settings);
  return (
    <ModelLikeMenu label={`Permisos: ${mode.label}`} text={mode.label}>
      <PermissionsSection settings={settings} critic={false} onChange={onChange} />
    </ModelLikeMenu>
  );
}

function ModelLikeMenu({ label, text, children }: { label: string; text: string; children: ReactNode }) {
  return (
    <Popover side="top" align="left" anchored role="dialog" label="Permisos del grupo" className="jav-agent-menu w-[280px]"
      trigger={(open) => <button type="button" aria-label={label} data-state={open ? "open" : "closed"} className="jav-model-trigger"><span className="truncate">{text}</span><ChevronDown size={12} aria-hidden /></button>}>
      {() => children}
    </Popover>
  );
}
