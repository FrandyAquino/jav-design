/* global MessageEvent, MutationObserver, WebSocket, document, localStorage, queueMicrotask, window */
// WebKit en perfil desechable. Adaptación de scripts/shots/sprint16.ts sin lanzamientos.
const timeout = 3500;
export const names = ["Luna", "Ciro", "Sol", "Mara", "Teo"];
const team = '[data-team-id="qa-team"]';

export function install(names) {
  if (window !== window.top || window.qaTeam) return;
  localStorage.removeItem("jav.camera.qa.page-1");
  localStorage.setItem("jav.panel.right", "320");
  localStorage.setItem("jav.agent.prefs", JSON.stringify({ provider: "codex", review: 1, notify: false }));
  const blocked = [];
  let socket, target, clock = Date.now();
  const createdAt = new Date(clock).toISOString();
  const emit = message => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      if (new URL(this.url).pathname !== "/ws") return;
      // La referencia permite despachar mensajes de prueba solo al socket del editor aislado.
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      socket = this;
      this.addEventListener("message", e => {
        const m = JSON.parse(e.data);
        if (m.type === "doc" && m.id === "qa") target = { docId: m.id, pageId: m.doc.pages[0].id, frameId: "f0" };
      });
    }
    send(data) {
      if (this !== socket) return super.send(data);
      const m = JSON.parse(data);
      if (m.type === "team:request" && m.action === "status") {
        queueMicrotask(() => emit({ type: "team:result", ref: m.ref, ok: true, result: { teams: [] } }));
        return;
      }
      if (m.type === "team:request" || (m.type.startsWith("agent:") && m.type !== "agent:skills")) {
        blocked.push(m.type);
        return;
      }
      super.send(data);
    }
  };

  function providers(available) {
    emit({ type: "agent:providers", providers: ["codex", "claude"].map((id, i) => ({
      id, label: i ? "Claude (simulado)" : "Codex (simulado)", agentName: i ? "Claude" : "Codex",
      available: available.includes(id), models: [],
    })) });
  }
  function update({ phase = "working", round = 1, states, mode = "none", offset = 0, generation = 1 }) {
    const participants = names.map((name, i) => ({
      name, color: i, id: "p" + i, role: "worker", provider: "codex", taskId: "t" + i,
      activity: mode === "waiting" ? "waiting" : mode === "read" ? "reading" : phase === "working" ? "working" : "idle",
    }));
    const tasks = (states ?? names.map(() => phase === "working" ? "running" : phase)).map((state, i) => ({
      id: "t" + i, participantId: "p" + i, state, attempts: 1, title: "Sección " + (i + 1),
      brief: "Comprobar jerarquía", criteria: ["Título visible"], dependencies: state === "waiting" ? ["t0"] : [],
      scope: { roots: ["qa" + ((i + offset) % 5)], variables: [], components: [], themes: false },
    }));
    const state = {
      id: "qa-team", target, objective: "Verificar cinco secciones", createdAt, updatedAt: new Date(++clock).toISOString(),
      options: { maxWorkers: 5, maxRounds: 3, maxRetries: 1, timeoutMs: 1200000, maxTokens: 300000, providers: ["codex"] },
      phase, generation, round, ...(tasks.length ? { planRound: round } : {}),
      tasks, participants, decisions: [], messages: [], checkpoint: { changed: 0, reverted: false },
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: false },
    };
    const presence = mode === "none" ? [] : participants.map((p, i) => ({
      ...p, teamId: state.id, participantId: p.id, target, scopeRoots: tasks[i].scope.roots, expiresAt: Date.now() + 15000,
      ...(mode === "read" ? { read: { method: "getNodes", active: true, nodeIds: tasks[i].scope.roots } } : {}),
    }));
    emit({ type: "team:state", state, presence });
  }
  const card = () => document.querySelector('[data-team-id="qa-team"]');
  const counts = () => Object.fromEntries([...card().querySelectorAll("dt")].map(dt => [dt.textContent, Number(dt.nextElementSibling.textContent)]));
  const marks = () => names.every((name, i) =>
    document.querySelector('[data-agent-outline="qa' + i + '"]')?.getBoundingClientRect().width > 0 &&
    document.querySelector('[data-agent-frame="qa' + i + '"]')?.textContent.includes(name + " · Trabajando · Ámbito asignado"));
  // Cronómetro del mismo documento, hasta la mutación DOM correspondiente al evento.
  function measure(change, done) {
    return new Promise((resolve, reject) => {
      if (done()) return reject(Error("La condición ya se cumplía antes del evento"));
      const observer = new MutationObserver(() => {
        if (!done()) return;
        const ms = performance.now() - start;
        observer.disconnect();
        clearTimeout(timer);
        resolve(ms);
      });
      const timer = setTimeout(() => { observer.disconnect(); reject(Error("Sin transición DOM en 2500 ms")); }, 2500);
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      const start = performance.now();
      change();
    });
  }
  window.qaTeam = { blocked, ready: () => !!target, providers, update, counts, marks, measure, card };
}

function stats(ms) {
  const sorted = [...ms].sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(ms.length * .95) - 1];
  const half = (ms.length - 1) / 2;
  return { n: ms.length, median: (sorted[Math.floor(half)] + sorted[Math.ceil(half)]) / 2, p95, max: sorted.at(-1), under100: p95 < 100, ms };
}
function check(condition, message) {
  if (!condition) throw Error(message);
}
async function geometry(locator) {
  return locator.evaluate(el => ({
    panel: document.querySelector("#editor-panel-right .jav-sheet").getBoundingClientRect().width,
    width: el.clientWidth, overflowX: el.scrollWidth - el.clientWidth, height: el.clientHeight,
  }));
}

async function progress({ page, evidence, shot, wait }) {
  const card = page.locator(team);
  await page.evaluate(() => window.qaTeam.update({ phase: "planning", states: [] }));
  await card.getByText("Sin tareas", { exact: true }).waitFor({ timeout });
  const details = card.getByRole("button", { name: /^Detalles/ });
  await details.focus({ timeout });
  await page.evaluate(() => window.qaTeam.update({ phase: "reviewing" }));
  await wait(() => window.qaTeam.card()?.querySelector("dd")?.textContent === "5");
  evidence.review = await page.evaluate(() => window.qaTeam.counts());
  evidence.geometry = await geometry(card);
  evidence.status = await card.getByRole("status").evaluate(el => ({ text: el.textContent, atomic: el.getAttribute("aria-atomic") }));
  await shot("s08-review");
  check(evidence.review.Aprobadas === 0 && evidence.review["Entregadas para revisión"] === 5, "Recuento de entrega");
  check(evidence.status.atomic === "true" && evidence.status.text === "Revisando · ronda 1", "Anuncio de fase");
  evidence.toDomMs = await page.evaluate(async () => {
    const q = window.qaTeam, times = [];
    for (let i = 0; i < 30; i++) {
      const approval = i % 2 === 0;
      times.push(await q.measure(() => q.update({ phase: approval ? "completed" : "reviewing", generation: 2 + i }),
        () => {
          const counts = q.counts();
          return counts.Aprobadas === (approval ? 5 : 0) && counts["Entregadas para revisión"] === (approval ? 0 : 5)
            && q.card().querySelector('[role="status"]').textContent === (approval ? "Completado" : "Revisando") + " · ronda 1";
        }));
    }
    return times;
  }).then(stats);
  evidence.focus = await details.evaluate(el => document.activeElement === el);
  await details.press("Enter", { timeout });
  await card.locator('ol[aria-label="Tareas"] > li').nth(4).waitFor({ timeout });
  await page.evaluate(() => window.qaTeam.update({ generation: 32, round: 2, states: ["blocked", "waiting", "running", "pending", "reviewing"] }));
  await wait(() => window.qaTeam.counts().Bloqueadas === 1);
  evidence.round2 = await page.evaluate(() => window.qaTeam.counts());
  await page.evaluate(() => window.qaTeam.update({ generation: 32, round: 2, phase: "stopped", states: ["blocked", "waiting", "running", "pending", "reviewing"] }));
  await wait(() => window.qaTeam.counts()["En pausa"] === 1);
  evidence.stopped = await page.evaluate(() => window.qaTeam.counts());
  check(evidence.round2["Esperando dependencia"] === 1 && evidence.round2["En curso"] === 1 &&
    evidence.stopped["En curso"] === 0 && Object.values(evidence.stopped).reduce((a, b) => a + b) === 5, "Reparto incorrecto");
  check(evidence.focus && evidence.geometry.panel === 320 && evidence.geometry.overflowX <= 1, "Foco o ancho del equipo");
}

async function follow({ page, evidence, wait, shot }) {
  await page.evaluate(() => window.qaTeam.update({ mode: "scope" }));
  const viewport = page.locator('[aria-label="Canvas de diseño"]');
  const box = await viewport.boundingBox({ timeout });
  const pan = async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, Math.ceil(box.height * 1.5));
    await wait(() => !document.querySelector('[data-agent-outline^="qa"]') &&
      !document.querySelector('[data-team-id] button[aria-pressed="true"]'));
  };
  const selected = page.locator(team + ' button[aria-pressed="true"]');
  const world = page.locator("[data-jav-world]");
  const camera = () => world.evaluate(el => el.style.transform);
  evidence.followed = [];
  for (const [i, name] of names.entries()) {
    const button = page.getByRole("button", { name: "Seguir a " + name, exact: true });
    await button.waitFor({ timeout });
    await pan();
    const before = await camera();
    await button.press("Enter", { timeout });
    await selected.waitFor({ timeout });
    await wait(id => {
      const node = document.querySelector('[data-jav-world] [data-jav-id="' + id + '"]')?.getBoundingClientRect();
      const vp = document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();
      return node && Math.abs(node.x + node.width / 2 - vp.x - vp.width / 2) < 1 &&
        Math.abs(node.y + node.height / 2 - vp.y - vp.height / 2) < 1;
    }, "qa" + i);
    await wait(() => window.qaTeam.marks());
    const after = await camera();
    const label = await selected.getAttribute("aria-label", { timeout });
    const focus = await selected.evaluate(el => document.activeElement === el);
    evidence.followed.push({ name, scope: "qa" + i, before, after, label, focus });
    check(label === "Dejar de seguir a " + name && before !== after && focus, "Seguimiento de " + name);
  }
  await shot("s11-follow");
  evidence.labels = await page.locator("[data-agent-frame]").evaluateAll(nodes => nodes.map(el => ({
    id: el.dataset.agentFrame, label: el.textContent, placement: el.dataset.presenceLabel,
  })));
  check(evidence.labels.length === 5 && await page.locator("[data-agent-scan]").count() === 0, "Presencia sin lecturas");
  await page.keyboard.press("Escape");
  await selected.waitFor({ state: "detached", timeout });
  await page.evaluate(() => window.qaTeam.update({ mode: "read" }));
  await wait(() => document.querySelectorAll("[data-agent-scan]").length === 5);
  await page.evaluate(() => window.qaTeam.update({ mode: "waiting" }));
  await wait(() => !document.querySelector("[data-agent-scan]") &&
    [...document.querySelectorAll("[data-agent-frame]")].filter(el => el.textContent.includes("Esperando")).length === 5);
  evidence.readThenWait = true;
  evidence.toMarksMs = await page.evaluate(async () => {
    const q = window.qaTeam, times = [];
    for (let i = 0; i < 30; i++) {
      await q.measure(() => q.update({}), () => !document.querySelector("[data-agent-outline]"));
      times.push(await q.measure(() => q.update({ mode: "scope" }), q.marks));
    }
    return times;
  }).then(stats);
  await page.getByRole("button", { name: "Seguir a Luna", exact: true }).press("Enter", { timeout });
  await selected.waitFor({ timeout });
  await pan();
  const manual = await camera();
  await page.evaluate(() => window.qaTeam.update({ mode: "scope", offset: 1, round: 2 }));
  await wait(() => window.qaTeam.card().querySelector('[role="status"]').textContent.endsWith("ronda 2"));
  // La animación de seguimiento dura 450 ms. Dar margen para detectar un rebote tardío.
  await page.waitForTimeout(650);
  evidence.manual = { before: manual, after: await camera(), selected: await selected.count() };
  check(evidence.manual.after === manual && !evidence.manual.selected, "La cámara recuperó el seguimiento");
}

async function reviewer({ page, evidence, wait, shot }) {
  const trigger = page.getByRole("button", { name: /^Rol:/ });
  const menu = page.getByRole("menu", { name: "Modo del agente" });
  const route = page.locator(".jav-composer-surface > [role=status]");
  const expectRoute = text => wait(expected => document.querySelector(".jav-composer-surface > [role=status]")?.textContent === expected, text);
  const same = "Diseña Codex · Revisa Codex", other = "Diseña Codex · Revisa Claude";
  evidence.routes = [];
  for (const [available, expected] of [[[], "Codex no disponible"], [["codex"], same], [["codex", "claude"], other]]) {
    await page.evaluate(ids => window.qaTeam.providers(ids), available);
    await expectRoute(expected);
    evidence.routes.push({ available, summary: await route.innerText({ timeout }) });
  }
  evidence.geometry = await geometry(route);
  await trigger.press("Enter", { timeout });
  await menu.waitFor({ timeout });
  const choices = ["Revisar solo con Codex", "Preferir Claude"];
  const options = choices.map(name => menu.getByRole("menuitemradio", { name, exact: true }));
  await options[0].waitFor({ timeout });
  check(await options[1].getAttribute("aria-checked", { timeout }) === "true", "Preferencia implícita");
  await options[0].press("Enter", { timeout });
  await expectRoute(same);
  evidence.focus = await options[0].evaluate(el => el === document.activeElement);
  await shot("s15-reviewer");
  const times = [];
  for (let i = 0; i < 30; i++) {
    const index = (i + 1) % 2;
    const option = options[index];
    // Marcar el clic de teclado en captura, antes de que React cambie el estado.
    await option.evaluate(el => el.addEventListener("click", () => {
      const status = document.querySelector(".jav-composer-surface > [role=status]");
      const old = status.textContent;
      const observer = new MutationObserver(() => {
        if (old === status.textContent) return;
        window.qaTeam.elapsed = performance.now() - start;
        observer.disconnect();
      });
      window.qaTeam.elapsed = null;
      observer.observe(status, { childList: true, subtree: true, characterData: true });
      const start = performance.now();
    }, { capture: true, once: true }));
    await option.press("Enter", { timeout });
    await expectRoute(index ? other : same);
    const elapsed = await page.evaluate(() => window.qaTeam.elapsed);
    check(Number.isFinite(elapsed) && await option.getAttribute("aria-checked", { timeout }) === "true", "Cambio de revisor");
    times.push(elapsed);
  }
  evidence.toDomMs = stats(times);
  evidence.choices = choices;
  await menu.getByRole("button", { name: "Menos rondas de crítica" }).press("Enter", { timeout });
  await expectRoute("Diseña Codex · Sin revisión automática");
  check(await options[0].count() === 0, "Revisor visible con revisión apagada");
  await menu.getByRole("button", { name: "Más rondas de crítica" }).press("Enter", { timeout });
  await expectRoute(same);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden", timeout });
  evidence.restore = await trigger.evaluate(el => el === document.activeElement);
  evidence.trigger = await trigger.getAttribute("aria-label", { timeout });
  await shot("s15-summary");
  check(evidence.trigger.includes(same) && evidence.restore && evidence.focus, "Nombre accesible o foco del revisor");
  check(evidence.geometry.panel === 320 && evidence.geometry.overflowX <= 1, "Desbordamiento del resumen");
}

export async function run({ page, base, out, open }) {
  const results = {};
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout });
  for (const [id, test] of Object.entries({ S08: progress, S11: follow, S15: reviewer })) {
    const evidence = results[id] = { ok: false, screenshots: [],
      limits: "WebKit local, mensajes WS simulados. Sin CLI, proveedor, VoiceOver ni medición de pintura o red." };
    const shot = async name => {
      const file = name + ".png";
      await page.screenshot({ path: out + "/" + file, timeout: 5000 });
      evidence.screenshots.push(file);
    };
    try {
      await open("(" + install.toString() + ")(" + JSON.stringify(names) + ")");
      check(new URL(page.url()).origin === base, "Origen distinto del servidor aislado");
      await wait(() => window.qaTeam?.ready());
      await page.getByRole("tab", { name: "Agente", exact: true }).click({ timeout });
      await page.locator(".jav-composer-surface").waitFor({ timeout });
      await test({ page, evidence, shot, wait });
      evidence.blocked = await page.evaluate(() => window.qaTeam.blocked);
      check(!evidence.blocked.length, "Solicitud inesperada bloqueada");
      check((evidence.toDomMs ?? evidence.toMarksMs).under100, "p95 ≥ 100 ms");
      evidence.ok = true;
    } catch (error) {
      evidence.error = String(error.stack ?? error).split("\n").slice(0, 6).join("\n");
      await shot(id + "-error").catch(() => {});
    }
  }
  return results;
}
