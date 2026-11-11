import { deckSendProblem, useDeckIntent, type DeckRequest } from "./deckIntent.ts";
/**
 * Lógica de envío del compositor (spec 022 · D4–D6, y lo de 2.1/2.2): enviar, poner en cola, interrumpir (⌘↵),
 * captura automática de la selección, chip de skill y menú `/`. `Composer` solo pinta y conecta el teclado.
 */
import { type Delivery } from "../../../core/editorProtocol.ts";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { create } from "zustand";
import { MAX_ATTACHMENTS, parseAgentNames, type ChatThread } from "../../../core/agents/chat.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { captureForSend, detachTray, releaseTray, restoreTray, setDraft, SELECTION_CAPTURE_MS, useTray, type TrayItem } from "../../services/attachments.ts";
import { launchAgents, onAgentError, onAgentLaunched, onAgentQueued, queueAction, requestSkills, sendToAgent, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { settingsToSend } from "./modes.ts";
import { selectionCapture, type Prefs } from "./prefs.ts";
import { sendState } from "./queueModel.ts";
import { catalogOf, slashComboboxProps } from "./SlashMenu.tsx";
import { applyPick, firstActive, moveActive, pickable, slashKeyAction, slashToken, slashView, type SlashOption } from "./slashModel.ts";
import type { useGroupLaunch } from "./useGroupLaunch.ts";
import type { LaunchDraft } from "./launchModel.ts";

/** Envío a la espera de confirmación: si el servidor rechaza ese envío (`agent:error` con su `ref`), texto, skill y adjuntos vuelven al compositor. */
interface PendingSend {
  ref: string;
  /** Bandeja (hilo) desde la que se envió: si falla, todo vuelve ahí aunque se haya cambiado de hilo. */
  tray: string;
  text: string;
  skill?: string;
  items: TrayItem[];
  at: number;
  /** `agent:launch` (modo grupo): se confirma con `agent:launched`, no con la llegada del mensaje. */
  launch?: boolean;
  deck?: DeckRequest;
}

/**
 * Chip de skill por bandeja (hilo), como el borrador: fuera del componente para sobrevivir a la vista de
 * actividad y a cambiar de conversación.
 */
const useSkillChips = create<Record<string, string>>(() => ({}));
function setChip(tray: string, name: string | null) {
  useSkillChips.setState((s) => {
    const { [tray]: _, ...rest } = s;
    return name ? { ...rest, [tray]: name } : rest;
  }, true);
}

type Group = ReturnType<typeof useGroupLaunch>;

export function useComposerSend(o: {
  thread: ChatThread | undefined;
  prefs: Prefs;
  multi: LaunchDraft | null;
  group: Group;
  settings: AgentSettings;
  available: boolean;
  review: number;
  /** Capas seleccionadas (para la captura automática). */
  selected: number;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const { thread, prefs, multi, group } = o;
  const text = useTray((s) => s.draft);
  const tray = useTray((s) => s.items);
  const trayKey = useTray((s) => s.current);
  const skill = useSkillChips((s) => s[trayKey] ?? null);
  const connected = useEditor((s) => s.connected);
  const pending = useRef<PendingSend | null>(null);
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
  const state = sendState({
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

  // El efecto de confirmación se monta una vez: siempre llama a la última versión.
  const exitRef = useRef(group.exit);
  exitRef.current = group.exit;
  const setLaunching = group.setLaunching;

  // Confirmación del último envío: llega su mensaje al hilo, el servidor lo pone en cola (`agent:queued`), o su
  // propio `agent:error` (se restaura). Otros avisos de error no cuentan: restaurar duplicaría el envío.
  useEffect(() => {
    const settle = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      if (p.deck === useDeckIntent.getState().request) useDeckIntent.setState({ request: null });
      releaseTray(p.items);
    };
    const unsub = useEditor.subscribe((s, prev) => {
      const p = pending.current;
      if (!p || p.launch || s.threads === prev.threads) return;
      const sent = p.text.trim();
      const arrived = Object.values(s.threads).some((t) =>
        t.items.some((i) => i.kind === "user" && i.text.trim() === sent && (i.skill ?? undefined) === p.skill && Date.parse(i.at) >= p.at - 5000),
      );
      if (arrived) settle();
    });
    const unsubQueued = onAgentQueued((ref) => {
      if (pending.current?.ref === ref) settle();
    });
    const unsubError = onAgentError((ref) => {
      const p = pending.current;
      if (!p || p.ref !== ref) return;
      pending.current = null;
      if (p.launch) setLaunching(false);
      setDraft((cur) => (cur.trim() ? cur : p.text), p.tray);
      if (p.skill && !useSkillChips.getState()[p.tray]) setChip(p.tray, p.skill);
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
      unsubQueued();
      unsubError();
      unsubLaunched();
      clearInterval(timer);
      settle();
    };
  }, []);

  const hold = (p: PendingSend) => {
    if (pending.current) releaseTray(pending.current.items);
    pending.current = p;
  };

  const preparingLaunch = useRef(false);
  const launch = async () => {
    if (!thread && useDeckIntent.getState().request) { showError("El deck requiere una conversación normal."); return; }
    if (!multi) return;
    group.setShowErrors(true);
    if (group.blocker || group.launching || preparingLaunch.current) return;
    const attachments = tray.flatMap((i) => (i.attachment ? [{ id: i.attachment.id, name: i.attachment.name, source: i.attachment.source }] : []));
    setLaunching(true);
    preparingLaunch.current = true;
    let ref: string;
    try {
      ref = launchAgents(await group.spec(multi, attachments));
    } catch (err) {
      setLaunching(false);
      showError(err instanceof Error ? err.message : "No se pudo preparar el grupo.");
      return;
    } finally {
      preparingLaunch.current = false;
    }
    const sent = detachTray();
    hold({ ref, tray: sent.tray, text, items: sent.items, at: Date.now(), launch: true });
    setLaunching(true);
    setDraft("");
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
    const threadId = thread?.id ?? null;
    const prompt = text;
    const chip = skill ?? undefined;
    const base = tray.flatMap((i) => (i.attachment ? [i.attachment] : []));
    const sent = detachTray();
    setDraft("", sent.tray);
    setChip(sent.tray, null);
    let shot = null;
    if (capture.capture && !deck) {
      setCapturingTray(sent.tray);
      try {
        shot = await captureForSend(sent.tray, SELECTION_CAPTURE_MS);
      } finally {
        setCapturingTray(null);
      }
    }
    const ref = sendToAgent({
      threadId,
      provider,
      settings: settingsToSend(o.settings, deck ? "designer" : prefs.role),
      prompt,
      role: deck ? "designer" : prefs.role,
      review: deck ? 0 : o.review,
      withSelection: deck ? false : prefs.withSelection,
      attachments: shot ? [...base, shot] : base,
      agentNames: parseAgentNames(prefs.agentNames),
      ...(deck ? { skill: "deck" } : chip ? { skill: chip } : {}),
      ...(running ? { delivery: delivery ?? "queue" } : {}),
    });
    hold({ ref, tray: sent.tray, text: prompt, ...(deck ? { skill: "deck", deck } : chip ? { skill: chip } : {}), items: sent.items, at: Date.now() });
  };

  /**
   * «Quitar» de la cola: el mensaje vuelve al compositor para reescribirlo. Con texto ya escrito no se pisa
   * nada: el recuperado va detrás, tras una línea en blanco. El chip de skill vuelve solo si no hay otro.
   */
  const takeBack = (queueId: string, back: { text: string; skill: string | null }) => {
    if (!thread) return;
    queueAction(thread.id, "remove", queueId);
    setDraft((cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")}\n\n${back.text}` : back.text));
    if (back.skill && !useSkillChips.getState()[trayKey]) setChip(trayKey, back.skill);
  };

  return {
    state,
    capture,
    running,
    skill,
    removeSkill: () => setChip(trayKey, null),
    pickSkill: (name: string) => setChip(trayKey, name),
    submit,
    launch,
    takeBack,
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
