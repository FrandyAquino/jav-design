import { deckSendProblem, useDeckIntent } from "./deckIntent.ts";
/**
 * Lógica de envío del compositor (spec 022 · D4–D6, y lo de 2.1/2.2): enviar, poner en cola, interrumpir (⌘↵),
 * captura automática de la selección, chip de skill y menú `/`. `Composer` solo pinta y conecta el teclado.
 */
import { type Delivery } from "../../../core/editorProtocol.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from "react";
import { MAX_ATTACHMENTS, parseAgentNames, type ChatItem } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { captureForSend, captureTraySnapshot, isTraySnapshotCurrent, detachTray, setDraft, SELECTION_CAPTURE_MS, useTray } from "../../services/attachments.ts";
import { captureAgentReplyFocus, launchAgents, onAgentError, onAgentLaunched, requestSkills, sendToAgent, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { settingsToSend } from "./modes.ts";
import { selectionCapture, type Prefs } from "./prefs.ts";
import { sendState } from "./queueModel.ts";
import { catalogOf, slashComboboxProps } from "./SlashMenu.tsx";
import { applyPick, firstActive, moveActive, pickable, slashKeyAction, slashToken, slashView, type SlashOption } from "./slashModel.ts";
import type { useGroupLaunch } from "./useGroupLaunch.ts";
import type { LaunchDraft } from "./launchModel.ts";
import { withMentionIds } from "./mentions.ts";
import type { ComposerThread } from './composerThread.ts';
import { sendContextProblem, watchCaptureContext } from "./sendContext.ts";
import { sendDiagnostics } from '../../services/sendDiagnostics.ts';
import { settleCropBeforeSend } from "../../state/cropSendConfirm.ts";

import { deliveries, holdDelivery } from "./deliveries.ts";
import { useSkillChips, setSkillChip as setChip } from "./skillChips.ts";
type Group = ReturnType<typeof useGroupLaunch>;

/** Deja pintar el estado de preparación antes del trabajo de captura; también progresa en ventanas ocultas. */
function paintSendFeedback(): Promise<void> {
  return new Promise(resolve => {
    let raf = 0;
    const finish = () => { clearTimeout(timer); cancelAnimationFrame(raf); resolve(); };
    let timer = setTimeout(finish, 50);
    raf = requestAnimationFrame(() => { clearTimeout(timer); timer = setTimeout(finish, 0); });
  });
}

export function useComposerSend(o: {
  thread: ComposerThread | undefined;
  prefs: Prefs;
  multi: LaunchDraft | null;
  group: Group;
  settings: AgentSettings;
  available: boolean;
  review: number;
  /** Capas seleccionadas (para la captura automática). */
  selected: number;
  /** El mensaje ya salió (o quedó en cola). */
  onSent?: () => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const { thread, prefs, multi, group } = o;
  const text = useTray((s) => s.draft);
  const tray = useTray((s) => s.items);
  const trayKey = useTray((s) => s.current);
  const skill = useSkillChips((s) => s[trayKey] ?? null);
  const connected = useEditor((s) => s.connected);
  const pendingDeliveries = useSyncExternalStore(deliveries.subscribe, deliveries.getSnapshot);
  const waiting = pendingDeliveries.some(entry => entry.tray === trayKey && entry.status === "pending");
  const launchRef = useRef<{ ref: string; tray: string } | null>(null);
  // Bandeja que está capturando la selección (el spinner solo sale en esa conversación).
  const [capturingTray, setCapturingTray] = useState<string | null>(null);
  const running = thread?.status === "running";
  const uploading = tray.some((i) => !i.attachment);
  const provider = thread?.provider ?? prefs.provider;

  const capture = selectionCapture({
    prefs,
    selected: o.selected,
    tray: tray.map((i) => ({ source: i.attachment?.source ?? i.source })),
    maxAttachments: MAX_ATTACHMENTS,
  });
  const readyState = sendState({
    connected,
    available: o.available,
    uploading,
    capturing: capturingTray === trayKey,
    running,
    text,
    skill,
    images: tray.length,
    queued: thread?.queue?.length ?? 0,
  });

  const state = waiting ? { ...readyState, enabled: false, busy: true, tip: "Esperando confirmación…" } : readyState;
  const launchBlocker = waiting || capturingTray === trayKey ? state.tip : group.blocker;

  // El efecto de confirmación se monta una vez: siempre llama a la última versión.
  const exitRef = useRef(group.exit);
  exitRef.current = group.exit;
  const setLaunching = group.setLaunching;
  useEffect(() => {
    const ref = launchRef.current?.ref;
    if (ref && pendingDeliveries.some(entry => entry.ref === ref && entry.status !== 'pending')) setLaunching(false);
  }, [pendingDeliveries, setLaunching]);

  // Solo gestiona el modo visual; las entregas sobreviven al desmontaje en deliveries.ts.
  useEffect(() => {
    const error = onAgentError(ref => { if (ref === launchRef.current?.ref) { launchRef.current = null; setLaunching(false); } });
    const accepted = onAgentLaunched(ref => {
      const origin = launchRef.current;
      if (ref !== origin?.ref) return;
      launchRef.current = null;
      setLaunching(false);
      if (useTray.getState().current === origin.tray) exitRef.current(true);
    });
    return () => { error(); accepted(); };
  }, [setLaunching]);

  const preparingLaunch = useRef(false);
  /** Resolviendo un recorte abierto antes de enviar: el borrador sigue en el compositor y no se puede enviar dos veces. */
  const settlingCrop = useRef(false);
  /**
   * Antes de capturar o lanzar: con el modo recorte abierto la imagen está oculta y el agente no podría verla. Sin
   * cambios sale; con cambios pregunta (nunca aplica sin permiso). false = no enviar (cancelado o fallo, ya avisado).
   */
  const settleCrop = async (): Promise<boolean> => {
    if (!useEditor.getState().crop) return true;
    if (settlingCrop.current) return false;
    settlingCrop.current = true;
    setCapturingTray(trayKey);
    try {
      const settled = await settleCropBeforeSend();
      if (!settled.ok && settled.reason) showError(settled.reason);
      return settled.ok;
    } finally {
      settlingCrop.current = false;
      setCapturingTray(null);
    }
  };
  const launch = async () => {
    if (!thread && useDeckIntent.getState().request) { showError("El deck requiere una conversación normal."); return; }
    if (!multi) return;
    group.setShowErrors(true);
    if (launchBlocker || group.launching || preparingLaunch.current || settlingCrop.current) return;
    const origin = captureTraySnapshot(trayKey);
    if (!(await settleCrop()) || useTray.getState().current !== trayKey || !isTraySnapshotCurrent(origin)) return;
    // «Mejorar el frame»: equipo coordinado, no `agent:launch`.
    if (multi.team) return void group.launchTeam(multi);
    const focusOwner = captureAgentReplyFocus();
    const attachments = origin.items.flatMap((i) => (i.attachment ? [{ id: i.attachment.id, name: i.attachment.name, source: i.attachment.source }] : []));
    setLaunching(true);
    preparingLaunch.current = true;
    let ref: string;
    try {
      const spec = await group.spec(multi, attachments);
      if (useTray.getState().current !== trayKey || !isTraySnapshotCurrent(origin)) throw new Error('La conversación, el borrador o sus adjuntos cambiaron mientras se preparaba el grupo. No se envió.');
      ref = launchAgents(spec, focusOwner);
    } catch (err) {
      setLaunching(false);
      showError(err instanceof Error ? err.message : "No se pudo preparar el grupo.");
      return;
    } finally {
      preparingLaunch.current = false;
    }
    const sent = detachTray(origin.tray);
    launchRef.current = { ref, tray: origin.tray };
    holdDelivery({ ref, tray: sent.tray, launch: true, payload: { text: origin.text, items: sent.items } });
    setLaunching(true);
    setDraft("", origin.tray);
  };

  /**
   * Enviar (parado), poner en cola (trabajando, por defecto) o interrumpir (`delivery: "interrupt"`, ⌘↵). El
   * compositor se vacía al momento; con captura automática el envío sale cuando termina (máx. 4 s) y, si el
   * servidor lo rechaza, texto, skill e imágenes vuelven a su conversación.
   */
  const submit = async (delivery?: Delivery) => {
    const deck = !thread && useDeckIntent.getState().request;
    if (deck) {
      const s = useEditor.getState();
      const problem = deckSendProblem(deck, { docId: s.docId, page: s.pageId, provider, grouped: !!multi });
      if (problem) { showError(problem); return; }
    }
    if (multi) return launch();
    if (!state.enabled) return;
    if (deliveries.getSnapshot().some(entry => entry.tray === trayKey && entry.status === 'pending')) return;
    if (settlingCrop.current || !(await settleCrop())) return;
    const sendRef = crypto.randomUUID();
    sendDiagnostics.begin(sendRef, thread?.id);
    const destination = { ...captureAgentReplyFocus(), pageId: useEditor.getState().pageId, selection: [...useEditor.getState().selection] };
    const threadId = thread?.id ?? null;
    const prompt = text;
    const chip = skill ?? undefined;
    const base = tray.flatMap((i) => (i.attachment ? [i.attachment] : []));
    const outgoing = withMentionIds(prompt, trayKey);
    const sent = detachTray();
    setDraft("", sent.tray);
    setChip(sent.tray, null);
    const preserveUnsent = (message: string) => {
      sendDiagnostics.cancel(sendRef);
      const ref = `unsent-${crypto.randomUUID()}`;
      holdDelivery({ ref, tray: sent.tray, threadId: threadId ?? undefined, payload: { text: prompt, skill: chip, items: sent.items } });
      deliveries.reject(ref, message);
      // Si la bandeja admitió la recuperación inmediata ya no hay una tarjeta de rechazo.
      if (!deliveries.getSnapshot().some(entry => entry.ref === ref)) showError(message);
    };
    let shot = null;
    if (capture.capture && !deck) {
      const context = watchCaptureContext(destination);
      setCapturingTray(sent.tray);
      try {
        await paintSendFeedback();
        if (!context.signal.aborted) shot = await captureForSend(sent.tray, SELECTION_CAPTURE_MS, sendRef, context.signal);
        if (context.signal.aborted) { preserveUnsent(context.signal.reason.message); return; }
      } finally {
        context.dispose();
        setCapturingTray(null);
      }
    }
    const problem = sendContextProblem(destination, useEditor.getState(), !deck && prefs.withSelection);
    if (problem) { preserveUnsent(problem); return; }
    const ref = sendToAgent({
      threadId,
      provider,
      settings: settingsToSend(o.settings, deck ? "designer" : prefs.role, prefs.experiment),
      prompt: outgoing,
      role: deck ? "designer" : prefs.role,
      review: deck ? 0 : o.review,
      withSelection: deck ? false : prefs.withSelection,
      attachments: shot ? [...base, shot] : base,
      agentNames: parseAgentNames(prefs.agentNames),
      ...(deck ? { skill: "deck" } : chip ? { skill: chip } : {}),
      ...(running ? { delivery: delivery ?? "queue" } : {}),
    }, destination, sendRef);
    holdDelivery({ ref, ...(threadId ? { threadId } : {}), tray: sent.tray, payload: { text: prompt, ...(deck ? { skill: "deck", deck } : chip ? { skill: chip } : {}), items: shot ? [...sent.items, { key: `selection-${ref}`, name: shot.name, attachment: shot, source: shot.source }] : sent.items } });
    o.onSent?.();
  };

  /** Reenvía un mensaje cuyo turno falló, con sus propios adjuntos y skill. No usa ni vacía la bandeja. */
  const resend = async (item: ChatItem) => {
    if (!thread || running || !item.text.trim() || settlingCrop.current || !(await settleCrop())) return;
    if (useEditor.getState().threads[thread.id]?.status === "running") return;
    sendToAgent({
      threadId: thread.id,
      provider,
      settings: settingsToSend(o.settings, item.role === "critic" ? "critic" : "designer", prefs.experiment),
      prompt: item.text,
      role: item.role === "critic" ? "critic" : "designer",
      review: item.role === "critic" ? 0 : o.review,
      withSelection: prefs.withSelection,
      agentNames: parseAgentNames(prefs.agentNames),
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
      ...(item.skill ? { skill: item.skill } : {}),
    });
  };

  return {
    state,
    launchBlocker,
    resend,
    capture,
    running,
    skill,
    removeSkill: () => setChip(trayKey, null),
    pickSkill: (name: string) => setChip(trayKey, name),
    submit,
    launch,
    mac: isMac(),
  };
}

const SLASH_LIST_ID = "composer-slash";

/**
 * Menú `/` de skills: abierto con `/` como primer carácter no blanco (nunca en modo grupo), cerrado con Esc
 * hasta que el texto cambie. El foco se queda en el área de texto (foco virtual); `onKeyDown` devuelve true si
 * la tecla era del menú.
 */
export function useSlashMenu(o: { text: string; group: boolean; input: RefObject<HTMLTextAreaElement | null>; onPick: (name: string) => void }) {
  const skills = useEditor((s) => s.skills);
  const connected = useEditor((s) => s.connected);
  const [caret, setCaret] = useState(o.text.length);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const token = slashToken(o.text, caret, { group: o.group });
  const open = !!token && dismissed !== o.text;
  const catalog = useMemo(() => (skills ? catalogOf(skills) : null), [skills]);
  const query = token?.query ?? "";
  const view = useMemo(() => (open && catalog ? slashView(catalog, query) : null), [open, catalog, query]);
  const [active, setActive] = useState(-1);

  // La lista se pide cada vez que se abre (el servidor la cachea 5 s): así aparecen las skills nuevas.
  useEffect(() => {
    if (open) requestSkills();
  }, [open, connected]);
  useEffect(() => {
    setActive(view ? firstActive(view.options) : -1);
  }, [view]);

  const pick = (option: SlashOption) => {
    const el = o.input.current;
    if (!token || option.disabled) return;
    const next = applyPick(o.text, token);
    setDraft(next.text);
    setCaret(next.caret);
    o.onPick(option.name);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    const options = view?.options ?? [];
    const action = slashKeyAction({ key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, isComposing: e.nativeEvent.isComposing || e.keyCode === 229 }, options, active);
    if (!action) return false;
    e.preventDefault();
    if (action === "next" || action === "prev") setActive(moveActive(options, active, action === "next" ? 1 : -1));
    else if (action === "close") {
      e.stopPropagation();
      setDismissed(o.text);
    } else {
      const option = pickable(options, active);
      if (option) pick(option);
    }
    return true;
  };

  return {
    open,
    view,
    connected,
    active,
    setActive,
    pick,
    onKeyDown,
    listId: SLASH_LIST_ID,
    /** Cursor del área de texto: el token solo cuenta mientras el cursor está dentro. */
    trackCaret: (el: HTMLTextAreaElement) => setCaret(el.selectionStart ?? el.value.length),
    combobox: slashComboboxProps(open, SLASH_LIST_ID, view?.options[active]?.id ?? null),
  };
}
