import type { Page } from "./page.ts";
import type { ChatThread } from "../../src/core/agents/chat.ts";
import type { DeliveryVerification } from "../../src/core/agents/deliveryVerification.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";
import { GROUP_A, SHOT_THREADS, openGroupThread, resetGroupThreads } from "./agentGroups.ts";

/** Interceptor solo del harness: ninguna recuperación ni lanzamiento llega al servidor. */
export const RECOVERY_INTERCEPTOR = `(() => {
  const ws = (window.__javSockets ?? []).filter(s => s.readyState === 1).at(-1);
  if (!ws || typeof window.__javInject !== "function") throw Error("Falta el socket de fixtures");
  const send = ws.send;
  window.__recoveryRequests = [];
  ws.send = function(data) {
    const message = JSON.parse(String(data));
    if (message.type === "agent:recoverGroup") {
      window.__recoveryRequests.push(message);
      return;
    }
    if (message.type === "agent:send" || message.type === "agent:launch" || message.type === "agent:judge" || message.type === "team:request" && message.action !== "status") {
      throw Error("El fixture de recuperación no permite lanzar agentes");
    }
    return send.call(this, data);
  };
  window.__restoreRecovery = () => { ws.send = send; delete window.__restoreRecovery; };
  return true;
})()`;

const NAME = "agent-group-recovery";
const PANEL = "[data-jav-group-recovery]";
const DIALOG = '[role="dialog"][data-jav-editor-dialog][data-state="open"]';

async function until(p: Page, expression: string) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await p.eval<boolean>(`!!(${expression})`)) return;
    await p.wait(80);
  }
  const focus = await p.eval<string>(`document.activeElement?.outerHTML.slice(0, 700) ?? "sin foco"`);
  throw new Error(`Recuperación: no se cumplió ${expression}; foco: ${focus}`);
}

/** Los clicks salen por CDP; el socket captura la orden y espera una respuesta explícita del escenario. */
async function clickButton(p: Page, scope: string, text: string, count = 1) {
  const point = await p.eval<{ x: number; y: number } | null>(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(scope)} + " button")].find(e => e.textContent.trim() === ${JSON.stringify(text)});
    if (!el || el.disabled) return null;
    el.scrollIntoView({block:"nearest"});
    const r = el.getBoundingClientRect();
    const x = r.left + r.width/2, y = r.top + r.height/2;
    return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
  })()`);
  if (!point) throw new Error(`No se puede pulsar ${text}`);
  for (let i = 1; i <= count; i++) {
    await p.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: i });
    await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: i });
  }
  await p.wait(120);
}

/** Hilo normal simulado: el resumen llega por el contrato WS real, sin verificar ni ejecutar agentes. */
async function deliveryStatusFixture(p: Page, expect: S8Ctx["expect"], shotAs: S8Ctx["shotAs"]) {
  const selector = "[data-jav-delivery-status]";
  const at = "2001-01-01T00:00:00.000Z";
  const thread: ChatThread = {
    id: "shot-delivery-verification", provider: "codex", model: "gpt-6.1-sol", agentName: "Dalia",
    title: "Verificación de entrega · fixture", status: "idle", sessions: {}, createdAt: at, updatedAt: at,
    items: [{ id: 1, kind: "assistant", role: "designer", text: "Fixture de entrega: ajusté la pantalla y preparé la comprobación.", at }],
  };
  const emit = async (verification: DeliveryVerification, patch: Partial<ChatThread> = {}) => {
    const next: ChatThread = { ...thread, deliveryVerification: verification, ...patch };
    if (!(await p.eval<boolean>(`window.__javInject(${JSON.stringify({ type: "agent:thread", thread: next })})`))) throw new Error("No se inyectó la comprobación de entrega");
    await p.wait(120);
  };
  const verification = (status: DeliveryVerification["status"]): DeliveryVerification => ({
    status, reason: `Fixture de entrega: ${status}`,
    roots: [
      { docId: "qa-delivery", rootId: "qa-a", revision: "r1", captured: true, audited: true },
      { docId: "qa-delivery", rootId: "qa-b", revision: "r2", captured: status === "verified", audited: status === "verified" },
      { docId: "qa-delivery", rootId: "qa-removed", revision: "r0", captured: false, audited: false, removed: true },
    ],
  });
  await emit(verification("stale"));
  await openGroupThread(p, [thread.title]);
  for (const [status, label] of [["stale", "Comprobación desactualizada"], ["unverified", "Comprobación pendiente"], ["verified", "Evidencia actual"]] as const) {
    await emit(verification(status));
    await until(p, `document.querySelector('${selector} summary')?.textContent === ${JSON.stringify(label)}`);
    if (!(await p.eval<boolean>(`document.querySelector('${selector}').open`))) {
      if (!(await p.click(`${selector} summary`))) throw new Error("No se pudo expandir la comprobación de entrega");
      await until(p, `document.querySelector('${selector}').open`);
    }
    const body = await p.eval<string>(`document.querySelector('${selector}').textContent`);
    const completed = status === "verified" ? 2 : 1;
    expect(NAME, body.includes(`Fixture de entrega: ${status}`), `motivo de entrega ${status} visible`);
    expect(NAME, body.includes(`Capturas: ${completed} de 2 · Auditorías: ${completed} de 2`), `${status}: cuenta las raíces vigentes y excluye las eliminadas`);
    if (status === "verified") expect(NAME, body.includes("la valoración visual sigue requiriendo revisión"), "la evidencia actual no promete aceptación visual");
    await shotAs(p, `${NAME}-delivery-${status}`);
  }
  for (const [condition, patch, status] of [
    ["running", { status: "running" }, "verified"],
    ["team", { team: { id: "qa-team", participantId: "qa-person", target: { docId: "qa-delivery", pageId: "qa-page", frameId: "qa-a" } } }, "verified"],
    ["not-required", {}, "not-required"],
  ] satisfies [string, Partial<ChatThread>, DeliveryVerification["status"]][]) {
    await emit(verification(status), patch);
    await until(p, `!document.querySelector('${selector}')`);
    expect(NAME, !(await p.eval<boolean>(`!!document.querySelector('${selector}')`)), `el pie de entrega se oculta con ${condition}`);
    expect(NAME, await p.eval<boolean>(`document.querySelector('[aria-label="Cambiar de conversación"]')?.getAttribute('data-tip') === ${JSON.stringify(thread.title)}`), `${condition}: sigue seleccionado el mismo hilo`);
    await emit(verification("verified"));
    await until(p, `document.querySelector('${selector} summary')?.textContent === "Evidencia actual"`);
  }
}

export function statesAgentRecovery({ rpc, expect, shotAs, notes, watchOps, takeOps }: Pick<S8Ctx, "rpc" | "expect" | "shotAs" | "notes" | "watchOps" | "takeOps">): Record<string, S8State> {
  return {
    "agent-group-recovery": {
      about: "Recuperación y entrega simuladas: pausa/incertidumbre, cancelaciones inertes, doble clic, error/reintento y evidencia stale/unverified/verified; sin lanzar agentes",
      run: async p => {
        await resetGroupThreads(p, []);
        await p.eval(watchOps);
        if (!(await p.eval<boolean>(RECOVERY_INTERCEPTOR))) throw new Error("No se instaló el interceptor de recuperación");
        try {
          const thread = SHOT_THREADS.get(GROUP_A[0]!.id);
          if (!thread) throw new Error("Falta el hilo del grupo sembrado");
          const documentState = async () => (await rpc<{ document: unknown }>("getState", { detail: "concise" })).document;
          const before = JSON.stringify(await documentState());
          const count = () => p.eval<number>("window.__recoveryRequests.length");
          const inject = async (state: "paused" | "unknown") => {
            const reason = state === "paused" ? "Fixture: trabajo pausado tras reiniciar" : "Fixture: resultado del lanzamiento desconocido";
            if (!(await p.eval<boolean>(`window.__javInject(${JSON.stringify({ type: "agent:thread", thread: { ...thread, orchestraRecovery: { state, reason, canResume: state === "paused" } } })})`))) throw new Error("No se inyectó el resumen de recuperación");
            await until(p, `document.querySelector('${PANEL}')?.textContent.includes(${JSON.stringify(reason)})`);
          };
          const resumeDisabled = () => p.eval<boolean>(`[...document.querySelectorAll('${PANEL} button')].find(b => b.textContent === "Reanudar trabajo")?.disabled === true`);
          const reply = async (ok: boolean) => {
            await p.eval(`(() => {
              const request = window.__recoveryRequests.at(-1);
              if (!request) throw Error("Falta petición que confirmar");
              window.__javInject({type:"agent:group-recovery-result",ref:request.ref,ok:${ok},error:"Fixture: no se pudo guardar; vuelve a intentarlo"});
            })()`);
            await p.wait(180);
          };
          // Conversaciones muestra título y parte; el nombre del agente aparece en el chip del grupo.
          await openGroupThread(p, [String(thread.title), GROUP_A[0]!.part!]);
          expect(NAME, await p.eval<boolean>(`document.querySelector('[role="tablist"][aria-label="Agentes del grupo"] [aria-selected="true"]')?.getAttribute('aria-label')?.startsWith("Nova · Cabecera") === true`), "la recuperación pertenece al miembro Nova/Cabecera");
          await inject("paused");
          expect(NAME, !(await resumeDisabled()), "la pausa permite reanudar");
          await shotAs(p, `${NAME}-paused`);
          await inject("unknown");
          expect(NAME, await resumeDisabled(), "el resultado incierto impide reanudar");
          await shotAs(p, `${NAME}-unknown`);
          for (const dismissal of ["button", "escape", "outside"]) {
            await clickButton(p, PANEL, "Descartar pendientes…");
            await until(p, `document.querySelector('${DIALOG}')`);
            expect(NAME, await p.eval<boolean>(`document.querySelector('${DIALOG}')?.textContent.includes("Descartar el trabajo pendiente")`), "el diálogo corresponde al descarte del grupo");
            await until(p, `document.activeElement?.textContent === "Volver"`);
            if (dismissal === "button") await clickButton(p, DIALOG, "Volver");
            else if (dismissal === "escape") await p.key("Escape", "Escape", 27);
            else {
              await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 8, y: 8, button: "left", clickCount: 1 });
              await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 8, y: 8, button: "left", clickCount: 1 });
            }
            await until(p, `!document.querySelector('${DIALOG}')`);
            expect(NAME, await count() === 0, `${dismissal} no envía recuperación`);
          }
          await clickButton(p, PANEL, "Descartar pendientes…");
          await until(p, `document.querySelector('${DIALOG}')`);
          await clickButton(p, DIALOG, "Descartar pendientes", 2);
          expect(NAME, await count() === 1, "doble clic envía una sola petición");
          expect(NAME, await p.eval<boolean>(`window.__recoveryRequests[0].action === "cancel" && window.__recoveryRequests[0].groupId === "gshotsa"`), "el descarte mantiene la identidad y la acción del grupo");
          await p.key("Escape", "Escape", 27);
          expect(NAME, await p.eval<boolean>(`!!document.querySelector('${DIALOG}')`), "Escape no cierra durante la petición");
          await reply(false);
          expect(NAME, await p.eval<boolean>(`document.querySelector('${DIALOG} [role="alert"]')?.textContent.includes("Fixture:")`), "error visible dentro del diálogo");
          expect(NAME, await resumeDisabled(), "el contexto incierto se conserva tras el error");
          await shotAs(p, `${NAME}-error`);
          await clickButton(p, DIALOG, "Descartar pendientes");
          expect(NAME, await count() === 2, "el reintento explícito envía una petición nueva");
          expect(NAME, await p.eval<boolean>(`window.__recoveryRequests[1].groupId === window.__recoveryRequests[0].groupId && window.__recoveryRequests[1].ref !== window.__recoveryRequests[0].ref`), "el reintento conserva el grupo con una referencia nueva");
          await reply(true);
          await until(p, `!document.querySelector('${DIALOG}')`);
          await inject("paused");
          await clickButton(p, PANEL, "Reanudar trabajo", 2);
          expect(NAME, await count() === 3, "reanudar con doble clic envía una sola petición");
          expect(NAME, await p.eval<boolean>(`window.__recoveryRequests[2].action === "resume" && window.__recoveryRequests[2].groupId === "gshotsa"`), "reanudar mantiene el grupo");
          await reply(false);
          expect(NAME, await p.eval<boolean>(`document.querySelector('${PANEL} [role="alert"]')?.textContent.includes("Fixture:")`), "error de reanudar visible en la barra");
          expect(NAME, !(await resumeDisabled()), "reanudar vuelve a estar disponible tras el error");
          await deliveryStatusFixture(p, expect, shotAs);
          expect(NAME, await count() === 3, "consultar la evidencia de entrega no envía más órdenes de recuperación");
          expect(NAME, JSON.stringify(await documentState()) === before && (await takeOps(p)).length === 0, "el fixture no modifica el documento");
          notes[NAME] = "Tres órdenes interceptadas, ninguna enviada al servidor; respuestas y evidencia de entrega simuladas. No acredita recuperación ni verificación de procesos reales.";
        } finally {
          await p.eval("window.__restoreRecovery?.()");
          await p.reload();
        }
      },
    },
  };
}
