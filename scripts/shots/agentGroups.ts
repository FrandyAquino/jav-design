/** Fixtures y controles de grupos: se importan sin arrancar navegador, servidor ni agentes. */
import type { Page } from "./page.ts";

export const GROUP_ZONES = ["shot-zone-c0", "shot-zone-c1", "shot-zone-c2"];
const CLICK = `el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));`;

interface ShotMember {
  id: string;
  name: string;
  provider: "claude" | "codex";
  model: string;
  color: number;
  part?: string;
  zoneName: string;
  /** Cómo quedó en disco (el estado «trabajando» se simula en el editor con `resetGroupThreads`). */
  end: "done" | "error" | "stopped";
}
interface ShotGroup {
  id: string;
  mode: "split" | "compare";
  origin: "editor" | "mcp";
  by?: string;
  title: string;
  minutesAgo: number;
  members: ShotMember[];
}
const member = (id: string, name: string, color: number, end: ShotMember["end"], label: string, model = "claude-sonnet-5-5", provider: "claude" | "codex" = "claude", part = true): ShotMember => ({
  id, name, provider, model, color, end, zoneName: `${name} · ${label}`, ...(part ? { part: label } : {}),
});
export const GROUP_A: ShotMember[] = [
  member("shot-ga-0", "Nova", 0, "done", "Cabecera"),
  member("shot-ga-1", "Lía", 1, "done", "Precios"),
  member("shot-ga-2", "Bruno", 2, "done", "Preguntas frecuentes"),
  member("shot-ga-3", "Vera", 3, "error", "Testimonios"),
  member("shot-ga-4", "Iker", 4, "stopped", "Pie de página"),
];
export const GROUP_B: ShotMember[] = [
  member("shot-gb-0", "Marisol", 0, "done", "Bienvenida con ilustración y propuesta de valor"),
  member("shot-gb-1", "Teo", 1, "done", "Registro"),
  member("shot-gb-2", "Alba", 2, "done", "Verificación del correo"),
  member("shot-gb-3", "Gael", 3, "done", "Permisos de notificaciones"),
  member("shot-gb-4", "Inés", 4, "stopped", "Perfil"),
  member("shot-gb-5", "Leo", 5, "done", "Listo"),
];
export const GROUP_C: ShotMember[] = [
  { ...member("shot-gc-0", "Ada", 2, "done", "Opus 5.5", "claude-opus-5-5", "claude", false), zoneName: "Ada · Opus 5.5" },
  { ...member("shot-gc-1", "Max", 3, "done", "GPT-6.1 Sol", "gpt-6.1-sol", "codex", false), zoneName: "Max · GPT-6.1 Sol" },
  { ...member("shot-gc-2", "Rui", 4, "done", "Sonnet 5.5", "claude-sonnet-5-5", "claude", false), zoneName: "Rui · Sonnet 5.5" },
];
const SHOT_GROUPS: ShotGroup[] = [
  { id: "gshotsa", mode: "split", origin: "editor", title: "Landing para Brisa Café", minutesAgo: 2, members: GROUP_A },
  { id: "gshotsb", mode: "split", origin: "editor", title: "Flujo de alta de la app", minutesAgo: 30, members: GROUP_B },
  { id: "gshotsc", mode: "compare", origin: "mcp", by: "Claude Code", title: "Pantalla de reservas", minutesAgo: 5, members: GROUP_C },
];

/** Hilos de grupo tal como los guarda el runner en `.agents.json` (contenedores en `docId`; los de C se crean en agent-group-canvas). */
export function groupThreads(docId: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const g of SHOT_GROUPS) {
    const at = new Date(Date.now() - g.minutesAgo * 60_000).toISOString();
    g.members.forEach((m, index) => {
      const items: Record<string, unknown>[] = [{ id: 1, kind: "user", role: "designer", text: g.title, at }];
      if (m.end === "done") items.push({ id: 2, kind: "assistant", role: "designer", text: `Terminé «${m.zoneName}» dentro de mi contenedor.`, at });
      if (m.end === "error") items.push({ id: 2, kind: "error", role: "designer", text: "El agente terminó con error: se agotó el presupuesto del turno.", at });
      if (m.end === "stopped") items.push({ id: 2, kind: "status", role: "designer", text: "Detenido", at });
      out.push({
        id: m.id, provider: m.provider, model: m.model, title: g.title, agentName: m.name, status: m.end === "error" ? "error" : "idle", items, sessions: {},
        group: { id: g.id, mode: g.mode, index, size: g.members.length, color: m.color, zoneId: g.id === "gshotsc" ? GROUP_ZONES[index] : `shot-zone-${g.id}-${index}`, docId, ...(m.part ? { part: m.part } : {}), origin: g.origin, ...(g.by ? { by: g.by } : {}) },
        createdAt: at, updatedAt: at,
      });
    });
  }
  return out;
}
export const SHOT_THREADS = new Map<string, Record<string, unknown>>();

/**
 * Gancho del WebSocket (antes de cargar la página): guarda los sockets (`__javSockets`), los mensajes `agent:*`
 * enviados (`__javAgentSent`) y los recibidos (`__javReceived`), y deja simular mensajes del servidor con
 * `__javInject(msg)` (agent:thread «trabajando», agent:group del MCP) sin lanzar ningún agente.
 *
 * Ganchos compuestos (spec 066 · F2-T13): la guarda `__javShots` impide instalar dos veces la subclase, así que otros
 * estados se enganchan sin otra subclase. `window.__javSendFilters` (lista de `(msg, socket) => boolean`) se consulta
 * en cada envío: si uno devuelve `true`, el mensaje no sale al servidor. `window.__javMessageTaps` (lista de
 * `(msg) => void`) ve cada mensaje real del servidor (no los de `__javInject`). Sin listas, todo sigue igual.
 */
export const WS_HOOK = `(() => {
  const Native = window.WebSocket;
  if (Native.__javShots) return;
  class Hooked extends Native {
    constructor(...a) {
      super(...a);
      (window.__javSockets ??= []).push(this);
      this.addEventListener("message", (e) => {
        try {
          const m = JSON.parse(String(e.data));
          if (typeof m.type === "string" && m.type.startsWith("agent")) (window.__javReceived ??= []).push(m);
          for (const tap of window.__javMessageTaps ?? []) { try { tap(m); } catch {} }
        } catch {}
      });
    }
    send(d) {
      let m = null;
      try { m = JSON.parse(String(d)); if (typeof m.type === "string" && m.type.startsWith("agent:")) (window.__javAgentSent ??= []).push(m); } catch {}
      for (const filter of window.__javSendFilters ?? []) { try { if (filter(m, this) === true) return; } catch {} }
      return super.send(d);
    }
  }
  Hooked.__javShots = true;
  window.WebSocket = Hooked;
  window.__javInject = (msg) => {
    const ws = (window.__javSockets ?? []).filter((s) => s.readyState === 1).at(-1);
    if (!ws || typeof ws.onmessage !== "function") return false;
    ws.onmessage(new MessageEvent("message", { data: JSON.stringify(msg) }));
    return true;
  };
})()`;

/** Recarga (el store vuelve a lo que dice el servidor: nadie trabaja) y simula «trabajando» en `running`. */
export async function resetGroupThreads(p: Page, running: string[]) {
  await p.key("Escape", "Escape", 27);
  await p.reload();
  for (let i = 0; i < 20; i++) {
    if (await p.eval<boolean>(`(window.__javReceived ?? []).some((m) => m.type === "agents")`)) break;
    await p.wait(150);
  }
  for (const id of running) {
    const t = SHOT_THREADS.get(id);
    if (!t) throw new Error(`hilo sembrado desconocido: ${id}`);
    const ok = await p.eval<boolean>(`window.__javInject?.(${JSON.stringify({ type: "agent:thread", thread: { ...t, status: "running" } })}) ?? false`);
    if (!ok) {
      const why = await p.eval<string>(`JSON.stringify({ hook: typeof window.__javInject, sockets: (window.__javSockets ?? []).map((s) => [s.readyState, typeof s.onmessage]) })`);
      throw new Error(`no pude simular agent:thread (gancho del WebSocket: ${why})`);
    }
  }
  await p.tab("Agente");
  await p.wait(200);
}

/** Recuerda modo y nº de agentes del lanzador (`prefs.multi`); se lee al montar el chat, así que hace falta recargar. */
export async function setMultiPrefs(p: Page, multi: { mode: "split" | "compare"; count: number }) {
  await p.eval(`(() => { const k = "jav.agent.prefs"; const prefs = JSON.parse(localStorage.getItem(k) ?? "{}"); prefs.multi = { mode: ${JSON.stringify(multi.mode)}, count: ${multi.count}, preset: "desktop" }; localStorage.setItem(k, JSON.stringify(prefs)); })()`);
}

/** Conversación nueva → `+` → «Varios agentes…»: el compositor pasa a modo grupo. */
export async function openLauncher(p: Page, o: { mode: "split" | "compare"; count: number; width?: number; reload?: boolean }) {
  await p.key("Escape", "Escape", 27);
  if (o.reload !== false) {
    await setMultiPrefs(p, o);
    if (o.width) await p.eval(`localStorage.setItem("jav.panel.right", "${o.width}")`);
    await p.reload();
  }
  await p.tab("Agente");
  await p.click('button[aria-label="Nueva conversación"]');
  await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  await p.click('button[aria-label="Contexto y sugerencias"]');
  const ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((b) => b.textContent.includes("Varios agentes")); if (!el) return false; ${CLICK} return true; })()`);
  if (!ok) throw new Error("no encontré «Varios agentes…» en el menú +");
  await p.wait(300);
  // Spec 065: el grupo se configura en el popover «Ejecución»; el compositor solo muestra la píldora.
  if (!(await p.eval<boolean>(`!!document.querySelector('button[aria-label^="Ejecución: "]')`))) throw new Error("el grupo no se activó tras «Varios agentes…»");
}

/** Escribe el encargo y las partes como lo haría el usuario (setter nativo + input). */
export async function fillLauncher(p: Page, task: string, parts: string[]) {
  await p.eval(`(() => {
    const set = (el, proto, v) => { Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
    const t = document.querySelector('textarea[aria-label="Encargo para los agentes"]');
    if (t && ${JSON.stringify(task)}) set(t, HTMLTextAreaElement, ${JSON.stringify(task)});
    ${JSON.stringify(parts)}.forEach((v, i) => { const el = document.querySelector('input[aria-label="Parte del agente ' + (i + 1) + '"]'); if (el) set(el, HTMLInputElement, v); });
    return true;
  })()`);
  await p.wait(200);
}

export function launcherInfo(p: Page) {
  return p.eval<{ rows: number; mode: string; launchDisabled: boolean; launchTip: string; invalid: number; pill: string; dots: string[]; models: string[]; where: string; sent: number }>(`(() => {
    const g = document.querySelector('[role="group"][aria-label="Varios agentes"]');
    const launch = document.querySelector('button[aria-label^="Lanzar"]');
    const rows = g ? [...g.querySelectorAll('[role="listitem"]')] : [];
    return {
      rows: rows.length,
      mode: g?.querySelector('[role="radio"][aria-checked="true"]')?.textContent.trim() ?? "",
      launchDisabled: !!launch?.disabled,
      launchTip: launch?.getAttribute("data-tip") ?? "",
      invalid: g ? g.querySelectorAll('input[aria-invalid="true"]').length : 0,
      pill: document.querySelector('button[aria-pressed="true"][data-tip="Volver a un agente"]')?.getAttribute("aria-label") ?? "",
      dots: rows.map((r) => r.querySelector("span[aria-hidden][style]")?.style.background ?? ""),
      models: g ? [...g.querySelectorAll('button[aria-label^="Modelo del agente"]')].map((b) => (b.getAttribute("aria-label") ?? "").split(": ").slice(1).join(": ")) : [],
      where: g?.querySelector('button[aria-label^="Dónde"]')?.getAttribute("aria-label") ?? "",
      sent: (window.__javAgentSent ?? []).filter((m) => m.type === "agent:launch").length,
    };
  })()`);
}

/** Opción «Varios agentes…» del menú `+` abierto. */
export const multiItem = (p: Page) =>
  p.eval<{ disabled: boolean; tip: string | null; after: string; before: string } | null>(`(() => {
    const el = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((b) => b.textContent.includes("Varios agentes"));
    if (!el) return null;
    // Solo la etiqueta de cada opción (sin el motivo de deshabilitado que va debajo).
    const label = (b) => ((b?.querySelector("span.flex-col > span") ?? b?.querySelector("span.flex-1") ?? b)?.textContent ?? "").trim();
    const prev = el.previousElementSibling;
    return { disabled: el.getAttribute("aria-disabled") === "true", tip: el.getAttribute("data-tip"), after: label(prev), before: label(prev?.previousElementSibling) };
  })()`);

/** Abre la conversación cuyo elemento del menú contiene todos los `needles`. */
export async function openGroupThread(p: Page, needles: string[]) {
  await p.tab("Agente");
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
    if (i) {
      await p.key("Escape", "Escape", 27);
      await p.wait(300);
    }
    await p.click('[aria-label="Cambiar de conversación"]');
    ok = await p.eval<boolean>(`(() => { const el = [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => ${JSON.stringify(needles)}.every((n) => (b.textContent ?? "").includes(n))); if (!el) return false; ${CLICK} return true; })()`);
  }
  if (!ok) throw new Error(`no encontré la conversación ${JSON.stringify(needles)}`);
  await p.wait(500);
}

export function groupBarInfo(p: Page) {
  return p.eval<{ summary: string; running: string; pings: number; pingsInBar: number; chips: string[]; stops: string[]; foreignInTabs: number; stopsBeside: boolean; stopAll: boolean; selected: string; tabsScroll: number; tabsClient: number; height: number; barScroll: number; barClient: number } | null>(`(() => {
    const tabs = document.querySelector('[role="tablist"][aria-label="Agentes del grupo"]');
    const bar = tabs?.closest('[role="region"]');
    // La fila que hace scroll envuelve el tablist y el grupo de Detener (los dos con display: contents).
    const row = tabs?.closest('[data-chip-row]');
    if (!tabs || !bar || !row) return null;
    const spans = [...bar.children].filter((e) => e.tagName === "SPAN");
    return {
      summary: spans.find((s) => !s.querySelector(".animate-ping"))?.textContent.trim() ?? "",
      running: spans.find((s) => s.querySelector(".animate-ping"))?.textContent.trim() ?? "",
      pings: document.querySelectorAll(".animate-ping").length,
      pingsInBar: bar.querySelectorAll(".animate-ping").length,
      chips: [...tabs.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("aria-label") ?? ""),
      stops: [...bar.querySelectorAll('[role="group"][aria-label="Detener agentes"] > button[aria-label^="Detener a "]')].map((b) => b.getAttribute("aria-label")),
      // aria-required-children: dentro del tablist solo pestañas.
      foreignInTabs: [...tabs.children].filter((c) => c.getAttribute("role") !== "tab").length + tabs.querySelectorAll('[role="tab"] button, button:not([role="tab"])').length,
      stopsBeside: [...bar.querySelectorAll('button[aria-label^="Detener a "]')].every((b) => {
        const name = b.getAttribute("aria-label").slice("Detener a ".length);
        const tab = [...tabs.querySelectorAll('[role="tab"]')].find((t) => (t.getAttribute("aria-label") ?? "").startsWith(name + " · "));
        if (!tab) return false;
        const a = tab.getBoundingClientRect(), s = b.getBoundingClientRect();
        return Math.abs(s.left - a.right) <= 1 && Math.abs((s.top + s.bottom) / 2 - (a.top + a.bottom) / 2) <= 1;
      }),
      stopAll: !!bar.querySelector('button[aria-label="Detener todos"]'),
      selected: tabs.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label") ?? "",
      tabsScroll: row.scrollWidth, tabsClient: row.clientWidth,
      height: Math.round(bar.getBoundingClientRect().height),
      barScroll: bar.scrollWidth, barClient: bar.clientWidth,
    };
  })()`);
}

