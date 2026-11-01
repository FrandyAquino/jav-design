/**
 * Avisos al terminar un encargo (spec 022 · D3): dentro de la app (`pushToast`) y del sistema (Notification API
 * del renderer; en escritorio, `desktop/main.ts` concede `notifications` solo al origen del editor). Se monta en
 * `app/App.tsx`, que siempre está montado: `AgentChat` solo existe con la pestaña Agente abierta.
 *
 * La decisión es de `notifyModel.ts`; aquí solo se conecta con el store, la pantalla y el navegador.
 * `watchAgentNotifications` recibe el entorno inyectado para poder probarlo sin DOM.
 */
import { useEffect } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { pushToast } from "../../state/toasts.ts";
import { useEditor } from "../../state/store.ts";
import { deliveryFor, detectFinished, NOTICE_DURATION, type AgentNotice, type NotifyPermission, type NotifySnapshot, type ScreenState } from "./notifyModel.ts";
import { loadPrefs } from "./prefs.ts";

/** Lo mínimo de `Notification` que se usa (para simularlo en pruebas). */
export interface SystemNotification {
  onclick: ((ev: Event) => unknown) | null;
  close(): void;
}

export interface NotifyEnv {
  /** Llama a `listener` con cada lista nueva de hilos; devuelve la baja. */
  subscribe(listener: (threads: Record<string, ChatThread>) => void): () => void;
  /** Pestaña, hilo abierto, `document.hidden` y `document.hasFocus()` en el momento del aviso. */
  screen(): ScreenState;
  /** `prefs.notify` (se lee al avisar: la campana la cambia `AgentChat` y la guarda en localStorage). */
  enabled(): boolean;
  permission(): NotifyPermission;
  toast(notice: AgentNotice, open: () => void): void;
  /** Crea la notificación del sistema (solo se llama con permiso `granted`). */
  system(notice: AgentNotice): SystemNotification | null;
  /** Pestaña Agente + ese hilo. */
  openThread(threadId: string): void;
  focusWindow(): void;
}

/**
 * Conecta los avisos. La primera lista de hilos solo enseña el estado (no se avisa de lo que ya estaba
 * parado al conectar). Devuelve la baja.
 */
export function watchAgentNotifications(env: NotifyEnv): () => void {
  let snapshot: NotifySnapshot | null = null;
  return env.subscribe((threads) => {
    const result = detectFinished(snapshot, threads);
    snapshot = result.snapshot;
    if (!result.notices.length) return;
    const screen = env.screen();
    const opts = { enabled: env.enabled(), permission: env.permission() };
    for (const notice of result.notices) {
      const how = deliveryFor(notice, screen, opts);
      const open = () => env.openThread(notice.threadId);
      if (how.toast) env.toast(notice, open);
      if (!how.system) continue;
      const n = env.system(notice);
      if (!n) continue;
      n.onclick = () => {
        // Limitación conocida: en macOS, focus() desde el clic puede no traer la app al frente (spec 022 · D3).
        env.focusWindow();
        open();
        n.close();
      };
    }
  });
}

function browserPermission(): NotifyPermission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

const browserEnv: NotifyEnv = {
  subscribe: (listener) =>
    useEditor.subscribe((s, prev) => {
      if (s.threads !== prev.threads) listener(s.threads);
    }),
  screen: () => {
    const s = useEditor.getState();
    return { tab: s.tab, activeThread: s.activeThread, hidden: document.hidden, focused: document.hasFocus() };
  },
  enabled: () => loadPrefs().notify,
  permission: browserPermission,
  toast: (notice, open) => {
    pushToast({ message: notice.message, tone: "info", duration: NOTICE_DURATION, group: notice.toastGroup, actions: [{ label: notice.action, run: open }] });
  },
  system: (notice) => {
    try {
      // Cuerpo = solo el título de la conversación: nunca texto del agente (saldría en la pantalla de bloqueo).
      return new Notification(notice.title, { body: notice.body, tag: notice.tag, silent: false });
    } catch {
      // Algunos navegadores solo permiten notificaciones desde un service worker: queda el aviso de la app.
      return null;
    }
  },
  openThread: (threadId) => {
    const s = useEditor.getState();
    if (!s.threads[threadId]) return;
    s.setTab("agent");
    s.setActiveThread(threadId);
  },
  focusWindow: () => window.focus(),
};

/** Avisa al terminar un encargo. Llamar una sola vez, desde `App`. */
export function useAgentNotifications(): void {
  useEffect(() => watchAgentNotifications(browserEnv), []);
}
