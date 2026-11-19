import assert from "node:assert/strict";
import { defaultSettings } from "../../src/core/agents/settings.ts";
import type { TeamState } from "../../src/core/agents/team.ts";
import { LiveBrowser, until } from "./liveBrowser.ts";

async function clickPoint(browser: LiveBrowser, expression: string) {
  const point = await browser.evaluate<{ x: number; y: number }>(
    `(()=>{const e=${expression};if(!e || e.disabled)throw Error('Control UI ausente o deshabilitado');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Control UI oculto');return {x:r.x+r.width/2,y:r.y+r.height/2};})()`,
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

/** No stores, WS interception or synthetic team events: launch exclusively through real controls. */
export async function prepareUiLaunch(
  browser: LiveBrowser,
  frameId: string,
  objective: string,
  limits = { maxRounds: 2, maxTokens: 300000, minutes: 15 },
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
  await browser.send("Page.reload");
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
  await clickText(browser, "Agente", '[role="tab"]');
  await until(
    () =>
      browser.evaluate<boolean>(
        `[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Equipo')`,
      ),
    10000,
    "pestaña Agente",
  );
  await clickText(browser, "Equipo");
  await until(
    () =>
      browser.evaluate<boolean>(
        `!!document.querySelector('[aria-label="Objetivo común"]')`,
      ),
    10000,
    "panel Equipo",
  );
  await input(browser, "Objetivo común", objective);
  await clickText(
    browser,
    "Opciones avanzadas",
    '[aria-label="Equipo coordinado"] summary',
  );
  for (const [label, value] of [
    ["Máximo de trabajadores", "2"],
    ["Máximo de rondas", String(limits.maxRounds)],
    ["Límite de tokens del equipo", String(limits.maxTokens)],
    ["Tiempo máximo del equipo", String(limits.minutes)],
  ])
    await input(browser, label, value);
  assert.equal(
    await browser.evaluate<string>(
      `document.querySelector('[aria-label="Proveedor del equipo"]').value`,
    ),
    "codex",
  );
  assert.equal(
    await browser.evaluate<string>(
      `document.querySelector('[aria-label="Modelo del equipo"]').value`,
    ),
    "gpt-6.1-sol",
  );
  assert.ok(
    await browser.evaluate<boolean>(
      `document.querySelector('[data-team-target]').textContent.includes('Café Aura')`,
    ),
    "destino inferido debe ser frame seleccionado",
  );
  await clickText(
    browser,
    "Opciones avanzadas",
    '[aria-label="Equipo coordinado"] summary',
  );
}

export async function launchFromUi(browser: LiveBrowser) {
  await until(
    () =>
      browser.evaluate<boolean>(
        `[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Iniciar equipo'&&!e.disabled)`,
      ),
    15000,
    "Iniciar equipo habilitado con Codex disponible",
  );
  await clickText(browser, "Iniciar equipo");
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
  await browser.send("Page.reload");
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
    await clickText(browser, "Agente", '[role="tab"]');
    await until(
      () =>
        browser.evaluate<boolean>(
          `[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Equipo')`,
        ),
      10000,
      "Agente tras reinicio",
    );
    await clickText(browser, "Equipo");
    await until(
      () =>
        browser.evaluate<boolean>(
          `!!document.querySelector('[aria-label="Equipo coordinado"] [data-team-id]')`,
        ),
      10000,
      "equipo persistido visible tras reinicio",
    );
  }
}
