import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import type { AgentNotice, NotifyPermission, ScreenState } from "../../../../src/editor/features/agent/notifyModel.ts";
import { watchAgentNotifications, type NotifyEnv, type SystemNotification } from "../../../../src/editor/features/agent/useAgentNotifications.ts";

const AT = "2026-10-31T00:00:00.000Z";
const thread = (id: string, status: ChatThread["status"]): ChatThread => ({
  id,
  provider: "claude",
  model: "sonnet",
  title: "Login móvil",
  agentName: "Nova",
  status,
  items: [{ id: 1, kind: "assistant", text: "Texto del agente", at: AT }],
  sessions: {},
  createdAt: AT,
  updatedAt: AT,
});
const byId = (...ts: ChatThread[]) => Object.fromEntries(ts.map((t) => [t.id, t]));

function setup(over: { screen?: Partial<ScreenState>; enabled?: boolean; permission?: NotifyPermission } = {}) {
  let listener: ((threads: Record<string, ChatThread>) => void) | null = null;
  const log = { toasts: [] as AgentNotice[], systems: [] as { notice: AgentNotice; n: SystemNotification; closed: boolean }[], opened: [] as string[], focused: 0 };
  const opens: (() => void)[] = [];
  const env: NotifyEnv = {
    subscribe: (l) => {
      listener = l;
      return () => (listener = null);
    },
    screen: () => ({ tab: "design", activeThread: null, hidden: false, focused: true, ...over.screen }),
    enabled: () => over.enabled ?? true,
    permission: () => over.permission ?? "granted",
    toast: (notice, open) => {
      log.toasts.push(notice);
      opens.push(open);
    },
    system: (notice) => {
      const entry: { notice: AgentNotice; n: SystemNotification; closed: boolean } = { notice, closed: false, n: { onclick: null, close: () => (entry.closed = true) } };
      log.systems.push(entry);
      return entry.n;
    },
    openThread: (id) => log.opened.push(id),
    focusWindow: () => log.focused++,
  };
  const stop = watchAgentNotifications(env);
  return { log, opens, stop, emit: (t: Record<string, ChatThread>) => listener?.(t), get subscribed() { return listener !== null; } };
}

test("la primera lista solo aprende: no avisa de lo que ya estaba parado al conectar", () => {
  const h = setup();
  h.emit(byId(thread("t1", "idle")));
  assert.equal(h.log.toasts.length, 0);
});

test("running → idle con otra pestaña: aviso en la app y «Ver» abre el hilo", () => {
  const h = setup();
  h.emit(byId(thread("t1", "running")));
  h.emit(byId(thread("t1", "idle")));
  assert.equal(h.log.toasts.length, 1);
  assert.equal(h.log.toasts[0].message, "Nova terminó · «Login móvil»");
  assert.equal(h.log.systems.length, 0, "ventana con foco: sin notificación del sistema");
  h.opens[0]();
  assert.deepEqual(h.log.opened, ["t1"]);
});

test("ventana sin foco: notificación del sistema; el clic enfoca, abre el hilo y la cierra", () => {
  const h = setup({ screen: { focused: false } });
  h.emit(byId(thread("t1", "running")));
  h.emit(byId(thread("t1", "idle")));
  assert.equal(h.log.systems.length, 1);
  const s = h.log.systems[0];
  assert.equal(s.notice.title, "Nova terminó");
  assert.equal(s.notice.body, "Login móvil");
  assert.equal(s.notice.tag, "jav-t1");
  s.n.onclick?.(new Event("click"));
  assert.equal(h.log.focused, 1);
  assert.deepEqual(h.log.opened, ["t1"]);
  assert.equal(s.closed, true);
});

test("hilo a la vista: nada; campana apagada: nada; sin permiso: solo la app", () => {
  const visible = setup({ screen: { tab: "agent", activeThread: "t1" } });
  visible.emit(byId(thread("t1", "running")));
  visible.emit(byId(thread("t1", "idle")));
  assert.equal(visible.log.toasts.length + visible.log.systems.length, 0);

  const off = setup({ enabled: false, screen: { hidden: true } });
  off.emit(byId(thread("t1", "running")));
  off.emit(byId(thread("t1", "idle")));
  assert.equal(off.log.toasts.length + off.log.systems.length, 0);

  const denied = setup({ permission: "denied", screen: { hidden: true } });
  denied.emit(byId(thread("t1", "running")));
  denied.emit(byId(thread("t1", "error")));
  assert.equal(denied.log.toasts.length, 1);
  assert.equal(denied.log.systems.length, 0);
});

test("la baja deja de escuchar", () => {
  const h = setup();
  assert.equal(h.subscribed, true);
  h.stop();
  assert.equal(h.subscribed, false);
});
