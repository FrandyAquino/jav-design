import { History, MessageSquarePlus } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { pruneTrays, switchTray, trayKeyOf } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { ActivityList } from "./ActivityList.tsx";
import { Composer } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { EmptyChat } from "./EmptyChat.tsx";
import { ThreadMenu } from "./ThreadMenu.tsx";
import { type Prefs, loadPrefs, savePrefs } from "./prefs.ts";

export function AgentChat() {
  const [view, setView] = useState<"chat" | "activity">("chat");
  const [prefs, setPrefsState] = useState(loadPrefs);
  const threads = useEditor((s) => s.threads);
  const activeId = useEditor((s) => s.activeThread);
  const thread = activeId ? threads[activeId] : undefined;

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
          {thread ? <Conversation key={thread.id} thread={thread} /> : <EmptyChat role={prefs.role} prefs={prefs} setPrefs={setPrefs} />}
          <Composer thread={thread} prefs={prefs} setPrefs={setPrefs} />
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
