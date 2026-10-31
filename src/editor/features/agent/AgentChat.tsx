import { History, MessageSquarePlus } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { pruneTrays, switchTray, trayKeyOf } from "../../services/attachments.ts";
import { stopAgent, stopGroup } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ActivityList } from "./ActivityList.tsx";
import { Composer } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { EmptyChat } from "./EmptyChat.tsx";
import { GroupBar } from "./GroupBar.tsx";
import type { LaunchDraft } from "./launchModel.ts";
import { ThreadMenu } from "./ThreadMenu.tsx";
import { type Prefs, loadPrefs, savePrefs } from "./prefs.ts";

export function AgentChat() {
  const [view, setView] = useState<"chat" | "activity">("chat");
  const [prefs, setPrefsState] = useState(loadPrefs);
  const threads = useEditor((s) => s.threads);
  const activeId = useEditor((s) => s.activeThread);
  const thread = activeId ? threads[activeId] : undefined;
  // Modo grupo del compositor (spec 017): borrador del lanzador o null. Aquí y no en el compositor para que
  // sobreviva a la vista de actividad. Solo existe en una conversación nueva: abrir una lo cierra.
  const [multi, setMulti] = useState<LaunchDraft | null>(null);
  useEffect(() => {
    if (activeId) setMulti(null);
  }, [activeId]);

  // Bandeja y borrador son por hilo (viven en el store de adjuntos, fuera del compositor, para sobrevivir a la vista de
  // actividad): al cambiar de conversación se muestra la de ese hilo y las imágenes no viajan a otro agente.
  // Layout effect: el cambio se aplica antes de pintar, sin un fotograma con la bandeja del hilo anterior.
  useLayoutEffect(() => switchTray(trayKeyOf(activeId)), [activeId]);
  // Hilo borrado: se descartan su bandeja y su borrador (y se liberan sus object URLs).
  useEffect(() => pruneTrays((key) => key in threads), [threads]);

  const setPrefs = (patch: Partial<Prefs>) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2">
        <ThreadMenu thread={thread} />
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton
            title="Nueva conversación"
            onClick={() => {
              useEditor.getState().setActiveThread(null);
              setView("chat");
            }}
          >
            <MessageSquarePlus size={15} />
          </HeaderButton>
          <HeaderButton title={view === "chat" ? "Ver actividad del documento" : "Volver al chat"} active={view === "activity"} onClick={() => setView(view === "chat" ? "activity" : "chat")}>
            <History size={15} />
          </HeaderButton>
        </div>
      </div>
      {view === "activity" ? (
        <ActivityList />
      ) : (
        <>
          <GroupBar
            threads={threads}
            activeThreadId={activeId}
            onOpen={(id) => useEditor.getState().setActiveThread(id)}
            onStop={stopAgent}
            onStopAll={stopGroup}
          />
          {thread ? <Conversation key={thread.id} thread={thread} /> : (
            <EmptyChat
              role={multi ? "designer" : prefs.role}
              prefs={prefs}
              setPrefs={setPrefs}
              group={multi ? { mode: multi.mode, count: multi.rows.length, rounds: prefs.review } : null}
            />
          )}
          <Composer thread={thread} prefs={prefs} setPrefs={setPrefs} multi={thread ? null : multi} setMulti={setMulti} />
        </>
      )}
    </div>
  );
}

function HeaderButton({ title, onClick, active, children }: { title: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      data-tip={title}
      aria-label={title}
      onClick={onClick}
      className={`grid size-8 place-items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${active ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
    >
      {children}
    </button>
  );
}
