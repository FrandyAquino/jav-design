import { ArrowUp, Camera, Check, Crosshair, ImagePlus, Plus, Sparkles, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_ATTACHMENTS, parseAgentNames, type ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { ACCEPT, MAX_MESSAGE, addCapture, addFiles, detachTray, filesOf, isUploading, releaseTray, restoreTray, setDraft, useTray, type TrayItem } from "../../services/attachments.ts";
import { onAgentError, sendToAgent, stopAgent } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planAllowed, settingsToSend, togglePlan } from "./modes.ts";
import { ModelPicker, PermissionsPicker, PlanToggle } from "./AgentSettings.tsx";
import { AttachButton, AttachmentTray, DropZone } from "./ChatAttachments.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { RolePicker } from "./ModePicker.tsx";
import type { Prefs } from "./prefs.ts";
import { SUGGESTIONS } from "./roles.ts";

// ── Compositor ────────────────────────────────────────────────────────

export const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none outline-none hover:bg-field focus-visible:bg-field focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Envío a la espera de confirmación: si el servidor rechaza ese envío (`agent:error` con su `ref`), texto y adjuntos vuelven al compositor. */
interface PendingSend {
  ref: string;
  /** Bandeja (hilo) desde la que se envió: si falla, texto e imágenes vuelven ahí aunque se haya cambiado de hilo. */
  tray: string;
  text: string;
  items: TrayItem[];
  at: number;
}

export function Composer({
  thread,
  prefs,
  setPrefs,
}: {
  thread: ChatThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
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

  useEffect(() => {
    const onPrompt = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      input.current?.focus();
    };
    window.addEventListener("jav:prompt", onPrompt);
    return () => window.removeEventListener("jav:prompt", onPrompt);
  }, []);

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
      if (!p) return;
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
      setDraft((cur) => (cur.trim() ? cur : p.text), p.tray);
      restoreTray(p.items, p.tray);
    });
    const timer = setInterval(() => pending.current && Date.now() - pending.current.at > 20000 && settle(), 5000);
    return () => {
      unsub();
      unsubError();
      clearInterval(timer);
      settle();
    };
  }, []);

  const submit = () => {
    if (!canSend) return;
    const attachments = tray.flatMap((i) => (i.attachment ? [i.attachment] : []));
    const ref = sendToAgent({ threadId: thread?.id ?? null, provider, settings: settingsToSend(settings, prefs.role), prompt: text, role: prefs.role, review, withSelection: prefs.withSelection, attachments, agentNames: parseAgentNames(prefs.agentNames) });
    if (pending.current) releaseTray(pending.current.items);
    const sent = detachTray();
    pending.current = { ref, tray: sent.tray, text, items: sent.items, at: Date.now() };
    setText("");
  };

  const selected = doc ? selection.map((id) => findResolved(doc, id)?.name ?? id) : [];
  // El plan solo tiene sentido si el agente puede cambiar algo: ni en Solo lectura ni con el Crítico.
  const planAvailable = planAllowed(settings, prefs.role);
  const planOn = planAvailable && settings.plan;
  const switchPlan = () => planAvailable && setSettings(togglePlan(settings));

  return (
    <div className="shrink-0 px-3 pt-2 pb-3">
      <DropZone className="@container relative rounded-[22px] border border-line bg-field shadow-[0_2px_12px_rgba(0,0,0,0.25)] transition-[border-color] duration-150 motion-reduce:transition-none has-[textarea:focus]:border-accent/50">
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
          aria-label="Mensaje para el agente"
          placeholder={
            planPending
              ? "Aprueba el plan o escribe otro encargo…"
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
          aria-keyshortcuts={planAvailable ? "Shift+Tab" : undefined}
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
            if (e.key === "Tab" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !composing && planAvailable && text === "") {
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
            <Popover
              side="top"
              align="left"
              anchored
              label="Contexto y sugerencias"
              className="w-[260px]"
              trigger={(open) => (
                <button
                  aria-label="Contexto y sugerencias"
                  data-tip="Contexto y sugerencias"
                  className={`grid size-8 place-items-center rounded-full text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:outline-offset-0 ${open ? "bg-panel-hi text-fg" : ""}`}
                >
                  <Plus size={17} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <button
                    role="menuitem"
                    aria-disabled={full || undefined}
                    data-tip={full ? MAX_MESSAGE : "PNG, JPG, WebP o GIF"}
                    className={`${MENU_ITEM} ${full ? "cursor-not-allowed" : ""}`}
                    onClick={() => {
                      if (full) return;
                      // Antes de cerrar: el clic al input tiene que salir del mismo gesto del usuario.
                      fileInput.current?.click();
                      close();
                    }}
                  >
                    <ImagePlus size={14} className={`text-muted ${full ? "opacity-50" : ""}`} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={full ? "opacity-50" : undefined}>Subir imagen…</span>
                      {full && <span className="text-[11px] text-muted">{MAX_MESSAGE}</span>}
                    </span>
                  </button>
                  <button
                    role="menuitem"
                    aria-disabled={full || !doc || undefined}
                    data-tip={full ? MAX_MESSAGE : !doc ? "No hay ningún documento abierto" : undefined}
                    // Deshabilitada: se atenúa la opción pero no el motivo, que debe leerse (AA).
                    className={`${MENU_ITEM} ${full || !doc ? "cursor-not-allowed" : ""}`}
                    onClick={() => {
                      if (full || !doc) return;
                      close();
                      void addCapture();
                      input.current?.focus();
                    }}
                  >
                    <Camera size={14} className={`text-muted ${full || !doc ? "opacity-50" : ""}`} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={full || !doc ? "opacity-50" : undefined}>{selection.length ? "Adjuntar captura de la selección" : "Adjuntar captura del canvas"}</span>
                      {(full || !doc) && <span className="text-[11px] text-muted">{full ? MAX_MESSAGE : "No hay ningún documento abierto"}</span>}
                    </span>
                  </button>
                  <button role="menuitemcheckbox" aria-checked={prefs.withSelection} className={MENU_ITEM} onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
                    <Crosshair size={14} className="text-muted" />
                    <span className="flex-1">Enviar la selección como contexto</span>
                    {prefs.withSelection && <Check size={14} className="text-accent-soft" />}
                  </button>
                  <div className="mx-2 my-1 h-px bg-line" />
                  <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted">Sugerencias</p>
                  {SUGGESTIONS[prefs.role].map((s) => (
                    <button
                      key={s}
                      role="menuitem"
                      className={MENU_ITEM}
                      onClick={() => {
                        setText(s);
                        close();
                        input.current?.focus();
                      }}
                    >
                      <Sparkles size={14} className="shrink-0 text-muted" />
                      <span className="line-clamp-2">{s}</span>
                    </button>
                  ))}
                </>
              )}
            </Popover>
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
            ) : (
              <button
                data-tip={sendTitle}
                data-tip-key={canSend ? "↵" : undefined}
                aria-label="Enviar"
                disabled={!canSend}
                onClick={submit}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-canvas transition-[opacity,background-color,transform] duration-100 hover:opacity-85 focus-visible:outline-offset-0 active:scale-[0.97] disabled:bg-fg/15 disabled:text-fg/40 disabled:hover:opacity-100 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100"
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
