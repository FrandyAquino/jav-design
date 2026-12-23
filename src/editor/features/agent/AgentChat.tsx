import { useDeckIntent } from "./deckIntent.ts";
import { setDraft } from "../../services/attachments.ts";
import { Bell, BellOff, History, MessageSquare, MessageSquarePlus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PickAction } from "../../../core/agents/variants.ts";
import { pruneTrays, switchTray, trayKeyOf } from "../../services/attachments.ts";
import { cancelAgentReplyFocus, judgeVariants, showError, stopAgent, stopGroup } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { TeamStatus } from "../teams/TeamStatus.tsx";
import { DeliveryStatus } from "./DeliveryStatus.tsx";
import { ActivityList } from "./ActivityList.tsx";
import { ContextMeter } from "./ContextMeter.tsx";
import { Composer } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { EmptyChat } from "./EmptyChat.tsx";
import { GroupBar, type GroupBarProps } from "./GroupBar.tsx";
import { bellPress, bellView, type NotifyPermission } from "./notifyModel.ts";
import type { LaunchDraft } from "./launchModel.ts";
import { ThreadMenu } from "./ThreadMenu.tsx";
import { type Prefs, loadPrefs, savePrefs } from "./prefs.ts";
import { onVariantsRequest } from "./variantsIntent.ts";
import { pickAndFollow } from "./pickFlow.ts";
import { variantsDraft } from "./useGroupLaunch.ts";
import { composerPrefs, type ComposerThread } from './composerThread.ts';
import { Button } from '../../ui/arc/button/button.tsx';
import arcChat from '../../ui/arc/blocks/ai-chat/chat.module.css';
import './agentChat.css';
import './agentMenus.css';


function ConnectedGroupBar(props: Omit<GroupBarProps, "threads">) {
  const threads = useEditor(s => s.threads);
  return <GroupBar {...props} threads={threads} />;
}

const permission = (): NotifyPermission => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** «Puntuar»: el hilo juez llega por `agent:thread`; el error ya sale como aviso del servidor (se repite igual). */
function judge(groupId: string) {
  judgeVariants(groupId).catch((err: unknown) => showError(errorText(err)));
}

/** «Usar «X»» del selector (spec 019 · V7): lo de después de elegir es `pickAndFollow`, compartido con el menú contextual. */
async function pick(groupId: string, zoneId: string, action: PickAction): Promise<void> {
  await pickAndFollow(groupId, zoneId, action);
}

export function AgentChat() {
  const [view, setView] = useState<"chat" | "activity">("chat");
  const [prefs, setPrefsState] = useState(loadPrefs);
  const activeId = useEditor((s) => s.activeThread);
  const thread = useEditor(s => s.activeThread ? s.threads[s.activeThread] : undefined);
  const composerThread = useMemo<ComposerThread | undefined>(() => thread ? {
    id: thread.id, provider: thread.provider, status: thread.status, agentName: thread.agentName,
    pendingPlan: thread.pendingPlan, group: thread.group, judge: thread.judge, team: thread.team,
    queue: thread.queue, queuePaused: thread.queuePaused,
  } : undefined, [thread?.id, thread?.provider, thread?.status, thread?.agentName, thread?.pendingPlan, thread?.group, thread?.judge, thread?.team, thread?.queue, thread?.queuePaused]);
  // Modo grupo del compositor (spec 021): borrador del lanzador o null. Aquí y no en el compositor para que
  // sobreviva a la vista de actividad. Solo existe en una conversación nueva: abrir una lo cierra.
  const [multi, setMulti] = useState<LaunchDraft | null>(null);
  useEffect(() => {
    if (activeId) setMulti(null);
  }, [activeId]);
  // Lo último de las preferencias para el oyente de «Pedir variantes…», que se suscribe una sola vez.
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  // Foco al texto cuando el lanzador se abre desde fuera del compositor.
  const [focusKey, setFocusKey] = useState(0);
  const [enterMultiKey, setEnterMultiKey] = useState(0);
  // «Pedir variantes…» (menú contextual): conversación nueva con el lanzador en Variantes sobre la selección.
  useEffect(
    () =>
      onVariantsRequest(() => {
        cancelAgentReplyFocus();
        const s = useEditor.getState();
        s.setActiveThread(null);
        setView("chat");
        setMulti(variantsDraft(prefsRef.current, s.providers, s.doc));
        setFocusKey((k) => k + 1);
      }),
    [],
  );

  const deckRequest = useDeckIntent((s) => s.request);
  const draftPrefs = useMemo(() => composerPrefs(prefs, composerThread, !!deckRequest), [prefs, composerThread, deckRequest]);
  useEffect(() => {
    if (!deckRequest || deckRequest.prepared) return;
    cancelAgentReplyFocus();
    useEditor.getState().setActiveThread(null);
    setMulti(null);
    setView("chat");
    setDraft(deckRequest.prompt, "new");
    useDeckIntent.setState({ request: { ...deckRequest, prepared: true } });
    setFocusKey((k) => k + 1);
  }, [deckRequest]);

  // Bandeja y borrador son por hilo (viven en el store de adjuntos, fuera del compositor, para sobrevivir a la vista de
  // actividad): al cambiar de conversación se muestra la de ese hilo y las imágenes no viajan a otro agente.
  // Layout effect: el cambio se aplica antes de pintar, sin un fotograma con la bandeja del hilo anterior.
  useLayoutEffect(() => switchTray(trayKeyOf(activeId)), [activeId]);
  // Hilo borrado: se descartan su bandeja y su borrador (y se liberan sus object URLs).
  useEffect(() => {
    pruneTrays(key => key in useEditor.getState().threads);
    return useEditor.subscribe((state, previous) => {
      if (state.threads !== previous.threads) {
        pruneTrays(key => key in state.threads);
      }
    });
  }, []);

  const setPrefs = useCallback((patch: Partial<Prefs>) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    }), []);

  // Campana (spec 022 · D3; bloqueada por el sistema = BellOff en el tono apagado de siempre con el motivo). El permiso del sistema no avisa al cambiar; se vuelve a pintar tras pedirlo.
  const [, rerender] = useState(0);
  const perm = permission();
  const bell = bellView(prefs.notify, perm);
  const pressBell = () => {
    const next = bellPress(prefs.notify, perm);
    // `useAgentNotifications` lee `loadPrefs().notify`: setPrefs lo guarda en el mismo paso.
    setPrefs({ notify: next.notify });
    if (next.requestPermission) void Notification.requestPermission().then(() => rerender((n) => n + 1));
  };
  const newConversation = () => {
    cancelAgentReplyFocus();
    if (useDeckIntent.getState().request) setDraft("", "new");
    useDeckIntent.setState({ request: null });
    useEditor.getState().setActiveThread(null);
    setView("chat");
  };

  return (
    <div className={`${arcChat.root} jav-chat`}>
      <div className={`${arcChat.header} jav-chat-header`}>
        <div className="jav-chat-conversation-title"><ThreadMenu thread={thread} onNewConversation={newConversation} /></div>
        {thread && <ContextMeter thread={thread} onNewConversation={newConversation} />}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <HeaderButton title={bell.label} tip={bell.tip} pressed={bell.pressed} onClick={pressBell}>
            {bell.icon === "Bell" ? <Bell size={15} /> : <BellOff size={15} />}
          </HeaderButton>
          <HeaderButton title="Nueva conversación" onClick={newConversation}>
            <MessageSquarePlus size={15} />
          </HeaderButton>
        </div>
      </div>
      {/* Segmentado Chat/Actividad (Pen · «Chat Segmented»): canal hundido y opción activa en relieve. */}
      <div role="group" aria-label="Vistas del agente" className="jav-chat-views">
        <button type="button" className="jav-chat-view" aria-label="Volver al chat" aria-pressed={view === "chat"} onClick={() => setView("chat")}><MessageSquare size={13} aria-hidden />Chat</button>
        <button type="button" className="jav-chat-view" aria-label="Ver actividad del documento" aria-pressed={view === "activity"} onClick={() => setView("activity")}><History size={13} aria-hidden />Actividad</button>
      </div>
      {view === "activity" ? (
        <ActivityList />
      ) : (
        <>
          <ConnectedGroupBar
            activeThreadId={activeId}
            onOpen={(id) => { cancelAgentReplyFocus(); useEditor.getState().setActiveThread(id); }}
            onStop={stopAgent}
            onStopAll={stopGroup}
            onJudge={judge}
            onPick={pick}
            pickAction={prefs.multi.pickAction}
            onPickActionChange={(pickAction) => setPrefs({ multi: { ...prefs.multi, pickAction } })}
          />
          <TeamStatus prefs={prefs} onChat={(id) => { cancelAgentReplyFocus(); useEditor.getState().setActiveThread(id); }} />
          {thread ? <Conversation key={thread.id} thread={thread} /> : (
            <EmptyChat
              role={multi ? "designer" : draftPrefs.role}
              prefs={draftPrefs}
              deck={!!deckRequest}
              setPrefs={setPrefs}
              group={multi ? { mode: multi.mode, count: multi.rows.length, rounds: prefs.review, judge: multi.judge } : null}
            />
          )}
          {thread && <DeliveryStatus thread={thread} />}
          <Composer thread={composerThread} prefs={draftPrefs} setPrefs={setPrefs} multi={thread ? null : multi} setMulti={setMulti} focusKey={focusKey}
            enterMultiKey={enterMultiKey} onFreshMulti={() => { newConversation(); setEnterMultiKey((k) => k + 1); }} />
        </>
      )}
    </div>
  );
}

function HeaderButton({
  title,
  tip,
  onClick,
  active,
  pressed,
  children,
}: {
  title: string;
  /** `data-tip` si difiere de `title` (p. ej. el motivo de la campana bloqueada). */
  tip?: string;
  onClick: () => void;
  active?: boolean;
  /** Botón conmutador (`aria-pressed`): sin fondo de activo, el icono ya dice el estado. */
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      data-tip={tip ?? title}
      aria-label={title}
      aria-pressed={pressed}
      onClick={onClick}
      className={`jav-chat-header-action ${active ? "bg-panel-hi text-fg" : "text-muted"}`}
    >
      {children}
    </Button>
  );
}
