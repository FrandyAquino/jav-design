import assert from "node:assert/strict";
import { defaultSettings } from "../../src/core/agents/settings.ts";
import type { TeamState } from "../../src/core/agents/team.ts";
import { LiveBrowser, until } from "./liveBrowser.ts";

/** Recarga en el editor: la raíz abre Inicio por encima (`?view=editor` entra directo). */
async function reloadEditor(browser: LiveBrowser) {
  const url = await browser.evaluate<string>(`(()=>{const u=new URL(location.href);u.searchParams.set('view','editor');return u.href;})()`);
  await browser.send("Page.navigate", { url });
}

async function clickPoint(browser: LiveBrowser, expression: string) {
  const point = await browser.evaluate<{ x: number; y: number }>(
    `(()=>{const e=${expression};if(!e || e.disabled)throw Error('Control UI ausente o deshabilitado');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Control UI oculto');const x=r.x+Math.min(r.width/2,48),y=r.y+r.height/2;const top=document.elementFromPoint(x,y);if(top&&top!==e&&!e.contains(top))throw Error('Control UI tapado por '+(top.getAttribute('aria-label')||top.className||top.tagName));return {x,y};})()`,
  );
  await browser.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...point,
    button: "left",
    clickCount: 1,
  });
  await browser.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...point,
    button: "left",
    clickCount: 1,
  });
}
export async function clickText(
  browser: LiveBrowser,
  text: string,
  selector = "button",
) {
  await clickPoint(
    browser,
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(text)})`,
  );
}
async function input(browser: LiveBrowser, label: string, value: string) {
  await browser.evaluate(
    `(()=>{const e=document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)});if(!e||e.disabled)throw Error('Campo UI ausente o deshabilitado');Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await until(
    () =>
      browser.evaluate<boolean>(
        `document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)})?.value===${JSON.stringify(value)}`,
      ),
    3000,
    `campo ${label}`,
  );
}

/**
 * Valores fijos del lanzamiento por UI (spec 065 · D7): el popover «Ejecución» ya no deja elegir rondas, tokens ni
 * minutos. Quien compare con lo lanzado debe usar estos; el MCP (`jav_team_launch`) sí los admite.
 */
export const UI_TEAM_LIMITS = { maxRounds: 3, maxTokens: 300000, minutes: 20 } as const;

async function pressEscape(browser: LiveBrowser) {
  for (const type of ["keyDown", "keyUp"])
    await browser.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

/** No stores, WS interception or synthetic team events: launch exclusively through real controls. */
export async function prepareUiLaunch(
  browser: LiveBrowser,
  frameId: string,
  objective: string,
  workers = 2,
) {
  const prefs = {
    provider: "codex",
    role: "designer",
    review: 0,
    agentNames: "",
    settings: {
      codex: {
        ...defaultSettings("codex"),
        model: "gpt-6.1-sol",
        effort: "medium",
        plan: false,
      },
    },
  };
  await browser.evaluate(
    `localStorage.setItem('jav.agent.prefs',${JSON.stringify(JSON.stringify(prefs))})`,
  );
  await browser.evaluate(`document.documentElement.dataset.s16Reload='old'`);
  await reloadEditor(browser);
  const selector = `[data-layer-id="${frameId}"]`;
  await until(
    () =>
      browser
        .evaluate<boolean>(
          `!document.documentElement.dataset.s16Reload && !!document.querySelector(${JSON.stringify(selector)})`,
        )
        .catch(() => false),
    20000,
    "frame existente en capas tras recargar",
  );
  await clickPoint(
    browser,
    `document.querySelector(${JSON.stringify(selector)})`,
  );
  await until(
    () =>
      browser.evaluate<boolean>(
        `document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-selected')==='true'`,
      ),
    5000,
    "selección real del frame",
  );
  // Pestaña Agente → Nueva conversación → «Ejecución» → Agentes → Modo «Mejorar el frame seleccionado».
  await clickText(browser, "Agente", '[role="tab"]');
  await until(
    () => browser.evaluate<boolean>(`!!document.querySelector('button[aria-label="Nueva conversación"]')`),
    10000,
    "pestaña Agente",
  );
  await clickPoint(browser, `document.querySelector('button[aria-label="Nueva conversación"]')`);
  await until(
    () => browser.evaluate<boolean>(`!!document.querySelector('button[aria-label^="Ejecución"]')`),
    10000,
    "píldora «Ejecución»",
  );
  await clickPoint(browser, `document.querySelector('button[aria-label^="Ejecución"]')`);
  await until(
    () => browser.evaluate<boolean>(`!!document.querySelector('[role="dialog"][aria-label="Ejecución"]')`),
    5000,
    "popover «Ejecución»",
  );
  await clickPoint(
    browser,
    `document.querySelector('[role="radiogroup"][aria-label="Agentes en paralelo"] [data-chip="${workers}"]')`,
  );
  // La opción solo se habilita si el frame seleccionado da un destino.
  await until(
    () =>
      browser.evaluate<boolean>(
        `(()=>{const r=document.querySelector('[role="radio"][data-mode="team"]');return !!r&&r.getAttribute('aria-disabled')!=='true'})()`,
      ),
    5000,
    "«Mejorar el frame seleccionado» habilitado con el frame elegido",
  );
  await clickPoint(browser, `document.querySelector('[role="radio"][data-mode="team"]')`);
  assert.equal(
    await browser.evaluate<string>(
      `document.querySelector('button[aria-label^="Ejecución"]')?.getAttribute('aria-label')??''`,
    ),
    `Ejecución: ${workers} agentes · Mejorar el frame`,
  );
  await pressEscape(browser);
  await until(
    () => browser.evaluate<boolean>(`!document.querySelector('[role="dialog"][aria-label="Ejecución"]')`),
    3000,
    "popover cerrado con Esc",
  );
  await input(browser, "Encargo para los agentes", objective);
}

export async function launchFromUi(browser: LiveBrowser) {
  // El botón solo se habilita con encargo, destino inferido del frame seleccionado y Codex disponible.
  await until(
    () =>
      browser.evaluate<boolean>(
        `[...document.querySelectorAll('button[aria-label^="Iniciar equipo de"]')].some(e=>!e.disabled)`,
      ),
    15000,
    "Iniciar equipo habilitado con Codex disponible",
  );
  await clickPoint(
    browser,
    `[...document.querySelectorAll('button[aria-label^="Iniciar equipo de"]')].find(e=>!e.disabled)`,
  );
}

/** La tarjeta «Equipo» del chat: abre «Detalles» (donde viven las acciones) si está plegado. */
export async function openTeamDetails(browser: LiveBrowser) {
  const detailsButton = `[...document.querySelectorAll('section[aria-label="Equipo"] button[aria-expanded]')].find(e=>e.textContent.includes('Detalles'))`;
  await until(
    () => browser.evaluate<boolean>(`!!(${detailsButton})`),
    10000,
    "tarjeta «Equipo» con «Detalles»",
  );
  if (await browser.evaluate<boolean>(`(${detailsButton}).getAttribute('aria-expanded')==='false'`))
    await clickPoint(browser, detailsButton);
}

/** Return evidence only when two real working participants are simultaneously visible. */
export async function observedWorkerOverlay(
  browser: LiveBrowser,
  state: TeamState,
) {
  const workers = state.participants.filter(
    (p) =>
      p.role === "worker" &&
      p.activity !== "idle" &&
      p.taskId &&
      state.tasks.some((t) => t.id === p.taskId && t.state === "running"),
  );
  if (workers.length < 2) return null;
  return browser.evaluate<{
    names: string[];
    text: string;
    pointerEvents: string;
    outsideCanvas: boolean;
  } | null>(
    `(()=>{const el=document.querySelector('[data-team-presence]');if(!el||!el.querySelector('polygon'))return null;const names=${JSON.stringify(workers.map((p) => p.name))};const text=el.textContent||'';if(!names.every(n=>text.includes(n)))return null;return {names,text,pointerEvents:getComputedStyle(el).pointerEvents,outsideCanvas:!el.closest('[data-jav-world]')};})()`,
  );
}

/** Reload the real editor after its server has restarted; restore only visible navigation. */
export async function reconnectTeamUi(
  browser: LiveBrowser,
  frameId: string,
  showTeam: boolean,
) {
  await browser.evaluate(`document.documentElement.dataset.s16Restart='old'`);
  await reloadEditor(browser);
  const selector = `[data-layer-id="${frameId}"]`;
  await until(
    () =>
      browser
        .evaluate<boolean>(
          `!document.documentElement.dataset.s16Restart && !!document.querySelector(${JSON.stringify(selector)})`,
        )
        .catch(() => false),
    20000,
    "editor real recargado después de reinicio",
  );
  await clickPoint(
    browser,
    `document.querySelector(${JSON.stringify(selector)})`,
  );
  if (showTeam) {
    // El equipo persistido aparece en el chat de la pestaña Agente (ya no hay pestaña «Equipo»).
    await clickText(browser, "Agente", '[role="tab"]');
    await until(
      () =>
        browser.evaluate<boolean>(
          `!!document.querySelector('section[aria-label="Equipo"][data-team-id]')`,
        ),
      10000,
      "equipo persistido visible tras reinicio",
    );
  }
}
