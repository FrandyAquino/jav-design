/**
 * Opt-in OpenAI acceptance, never a fixture pass.
 * First build the CURRENT editor: npm run build
 * Then: npx tsx scripts/check-sprint16-live.ts --live [--port 4980] [--ui-launch] [--exercise-controls] [--archive]
 * Own server/documents/private settings/Chrome; existing documents are never opened.
 * --exercise-controls includes a clean server restart after confirmed stop; never crash/power-loss evidence.
 * This deliberately does not build while other agents may be editing the UI.
 */
import assert from "node:assert/strict";
import { exerciseLiveControls } from "./sprint16/liveControls.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assertSafePorts } from "./safePorts.ts";
import { findChrome } from "./benchmark/chrome.ts";
import { LiveBrowser, until } from "./sprint16/liveBrowser.ts";
import {
  clickText,
  prepareUiLaunch,
  openTeamDetails,
  UI_TEAM_LIMITS,
  launchFromUi,
  reconnectTeamUi,
  observedWorkerOverlay,
} from "./sprint16/teamUi.ts";
import type { TeamState, TeamStateEvent } from "../src/core/agents/team.ts";
import type { ChatThread } from "../src/core/agents/chat.ts";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";

assert.ok(
  process.argv.includes("--live"),
  "Usa --live: esta prueba consume Codex real. Compila antes el editor actual.",
);
const root = resolve(import.meta.dirname, "..");
const uiLaunch = process.argv.includes("--ui-launch");
const exerciseControls = process.argv.includes("--exercise-controls");
const archiveAfterRevert = process.argv.includes("--archive");
// La UI (popover «Ejecución») usa valores fijos; solo el MCP deja ajustar rondas, tokens y minutos.
const limits = uiLaunch
  ? { ...UI_TEAM_LIMITS }
  : exerciseControls
    ? { maxRounds: 4, maxTokens: 600000, minutes: 20 }
    : { maxRounds: 2, maxTokens: 300000, minutes: 15 };
const portIndex = process.argv.indexOf("--port");
const port = portIndex < 0 ? 4980 : Number(process.argv[portIndex + 1]);
const debugPort = port + 1000;
assertSafePorts({ server: port, chrome: debugPort });
assert.ok(
  existsSync(join(root, "dist/index.html")),
  "Falta dist/index.html. Compila explícitamente el editor antes de ejecutar.",
);
const out = join(
  root,
  ".factory/sprint16-live",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), "jav-s16-live-"));
const docs = join(temp, "documents");
mkdirSync(docs);
const base = `http://127.0.0.1:${port}`;
const children: ChildProcess[] = [];
const threads = new Map<string, ChatThread>();
const intervals = new Map<
  string,
  {
    threadId: string;
    participantId: string;
    taskId?: string;
    start: number;
    end?: number;
  }
>();
const states: { at: number; state: TeamState }[] = [];
let monitor: WebSocket | undefined,
  browser: LiveBrowser | undefined,
  client: Client | undefined;
let teamId: string | undefined;
let cleaned = false;
let teamArchived = false;
let transport: StdioClientTransport | undefined;
// Never serialize environment or credentials. Redact known secret values from process output too.
const secrets = Object.entries(process.env)
  .filter(
    ([key, value]) =>
      /TOKEN|SECRET|PASSWORD|API_KEY/i.test(key) && value && value.length >= 8,
  )
  .map(([, value]) => value!);
function redact(text: string) {
  for (const value of secrets) text = text.replaceAll(value, "[REDACTED]");
  return text.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]");
}
function save(name: string, data: unknown) {
  writeFileSync(join(out, name), redact(JSON.stringify(data, null, 2)));
}
function event(data: unknown) {
  appendFileSync(
    join(out, "events.jsonl"),
    redact(JSON.stringify(data)) + "\n",
  );
}
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  monitor?.terminate();
  browser?.close();
  if (transport?.pid) {
    try {
      process.kill(transport.pid, "SIGKILL");
    } catch {}
  }
  for (const child of children.toReversed()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
  rmSync(temp, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
}
process.once("exit", cleanup);
async function shutdown() {
  if (teamId && client && !teamArchived)
    await call("jav_team_stop", { teamId }).catch(() => {});
  await client?.close().catch(() => {});
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill("SIGTERM");
  }
  await until(
    async () =>
      children.every(
        (child) => child.exitCode !== null || child.signalCode !== null,
      ),
    10000,
    "apagado de procesos propios",
  ).catch(() => {});
  cleanup();
}
process.once("SIGINT", () => {
  void shutdown().finally(() => process.exit(130));
});
process.once("SIGTERM", () => {
  void shutdown().finally(() => process.exit(143));
});
async function freePort(value: number) {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(value, "127.0.0.1", resolve);
  });
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
}
async function rpc<T>(
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(`${base}/api/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-jav-client": "sprint16-live",
    },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(20000),
  });
  const data = (await response.json()) as {
    ok: boolean;
    result: T;
    error?: string;
  };
  if (!data.ok) throw new Error(`${method}: ${data.error}`);
  return data.result;
}
type Content = { type: string; text?: string; data?: string };
async function call(
  name: string,
  args: Record<string, unknown> = {},
  expectedError = false,
) {
  const response = (await client!.callTool(
    { name, arguments: args },
    undefined,
    { timeout: 60000 },
  )) as { content: Content[]; isError?: boolean };
  const text = response.content
    .filter((item) => item.type === "text")
    .map((item) => item.text ?? "")
    .join("\n");
  event({
    at: Date.now(),
    type: "harness:mcp",
    name,
    isError: !!response.isError,
    text,
  });
  if (expectedError)
    assert.ok(response.isError, `${name} debía rechazar esta llamada`);
  else assert.ok(!response.isError, `${name}: ${text}`);
  return { ...response, text };
}
async function json<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  return JSON.parse((await call(name, args)).text) as T;
}
async function capture(name: string, docId: string, frameId: string) {
  const response = await call("jav_screenshot", {
    docId,
    id: frameId,
    scale: 1,
  });
  const image = response.content.find((item) => item.type === "image");
  assert.ok(
    image?.data,
    "MCP debe devolver una imagen real del editor conectado",
  );
  const bytes = Buffer.from(image.data, "base64");
  assert.ok(bytes.length > 1000, "Captura vacía");
  writeFileSync(join(out, `${name}.png`), bytes);
}
function flatten(roots: JavNode[]): JavNode[] {
  return roots.flatMap((node) => [node, ...flatten(node.children ?? [])]);
}
const frameId = "s16-existing-frame";
const objective =
  'Actualiza la pantalla existente de Café Aura para la campaña de mañana. En la sección editorial izquierda cambia s16-left-title a "Tu mañana empieza aquí" y s16-left-copy a "Café de origen, recién preparado". En la sección de reserva derecha cambia s16-right-title a "Reserva tu pausa" y s16-right-copy a "Abierto de 7:00 a 19:00". Ambas secciones deben compartir este contrato: títulos color #9a3412 y tamaño 28; textos secundarios color #334155 y tamaño 18. Conserva IDs, posiciones, dimensiones, orden y todos los contenedores existentes; no añadas, borres, muevas ni dupliques nodos. Son dos secciones independientes del mismo frame; coordina su coherencia final. Registra el contrato compartido como decisión y comunica progreso real con jav_team_message desde los trabajadores. Cada trabajador debe solicitar confirmación de conservar las dimensiones mediante jav_team_message kind request ANTES de proponer operaciones; espera la respuesta real del coordinador dirigida a ti y respeta su decisión. Comprueba cada texto y estilo con lectura real y revisa la pantalla con captura antes de aprobar. No uses shell ni red externa.';
try {
  await Promise.all([freePort(port), freePort(debugPort)]);
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) => !key.startsWith("JAV_") && value !== undefined,
    ),
  ) as Record<string, string>;
  const env = {
    ...inherited,
    JAV_PORT: String(port),
    JAV_DOCS_DIR: docs,
    JAV_PRIVATE_DIR: join(temp, "private"),
    JAV_SKILLS_DIR: join(temp, "skills"),
    JAV_FONTS_OFFLINE: "1",
    JAV_INSTANCE_ID: `s16-live-${process.pid}`,
  };
  function spawnServer() {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/server/main.ts"],
      { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
    );
    children.push(child);
    child.on("error", (error) =>
      event({ type: "server:error", pid: child.pid, error: error.message }),
    );
    for (const stream of [child.stdout!, child.stderr!])
      stream.on("data", (data) =>
        appendFileSync(join(out, "server.log"), redact(String(data))),
      );
    return child;
  }
  async function readyServer(child: ChildProcess) {
    await until(
      async () => {
        if (child.exitCode !== null || child.signalCode !== null)
          throw Error(
            `Servidor terminó (${child.exitCode}/${child.signalCode}); revisa server.log`,
          );
        return fetch(`${base}/api/health`, {
          signal: AbortSignal.timeout(1500),
        }).then(
          (response) => response.ok,
          () => false,
        );
      },
      20000,
      "servidor aislado",
    );
  }
  let server = spawnServer();
  await readyServer(server);
  const { id: docId } = await rpc<{ id: string }>("createDocument", {
    name: "Sprint16 equipo OpenAI real",
    template: "blank",
  });
  const { page } = await rpc<{ page: { id: string } }>("getState", { docId });
  const pageId = page.id;
  let monitorSnapshotCount = 0;
  function monitorMessage(raw: unknown) {
    const message = JSON.parse(String(raw)) as
      | TeamStateEvent
      | { type: "agent:thread"; thread: ChatThread }
      | { type: "agents"; threads: ChatThread[] };
    const at = Date.now();
    if (message.type === "team:state") {
      states.push({ at, state: message.state });
      event({ at, ...message });
    }
    if (message.type === "agents") monitorSnapshotCount++;
    const updates =
      message.type === "agents"
        ? message.threads
        : message.type === "agent:thread"
          ? [message.thread]
          : [];
    for (const thread of updates) {
      if (!thread.team) continue;
      threads.set(thread.id, thread);
      event({
        at,
        type: message.type,
        thread: {
          id: thread.id,
          team: thread.team,
          provider: thread.provider,
          settings: thread.settings,
          status: thread.status,
          tools: thread.items.filter((item) => item.kind === "tool"),
        },
      });
      const interval = intervals.get(thread.id);
      if (thread.status === "running" && !interval)
        intervals.set(thread.id, {
          threadId: thread.id,
          participantId: thread.team.participantId,
          taskId: states
            .at(-1)
            ?.state.participants.find(
              (participant) => participant.id === thread.team!.participantId,
            )?.taskId,
          start: at,
        });
      else if (thread.status !== "running" && interval && !interval.end)
        interval.end = at;
    }
  }
  async function connectMonitor() {
    const before = monitorSnapshotCount;
    monitor = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
    monitor.on("error", (error) =>
      event({ type: "monitor:error", error: error.message }),
    );
    monitor.on("message", monitorMessage);
    await once(monitor, "open", { signal: AbortSignal.timeout(10000) });
    await until(
      async () => monitorSnapshotCount > before,
      10000,
      "snapshot real de hilos del nuevo monitor",
    );
  }
  await connectMonitor();
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${join(temp, "chrome")}`,
      "--window-size=1440,1000",
      base,
    ],
    { detached: true, stdio: "ignore" },
  );
  children.push(chrome);
  chrome.on("error", (error) =>
    event({ type: "chrome:error", error: error.message }),
  );
  browser = await LiveBrowser.connect(debugPort);
  await until(
    async () =>
      (
        await (
          await fetch(`${base}/api/health`, {
            signal: AbortSignal.timeout(1500),
          })
        ).json()
      ).editorConnected === true,
    20000,
    "editor real conectado",
  );
  client = new Client({ name: "sprint16-live", version: "1.0" });
  transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/server/mcp.ts"],
    cwd: root,
    env: {
      ...env,
      JAV_MCP_AUTOSTART: "0",
      JAV_AGENT_NAME: "Sprint16 Acceptance",
    },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (data) =>
    appendFileSync(join(out, "mcp.log"), redact(String(data))),
  );
  await client.connect(transport);
  const listed = await client.listTools();
  const toolNames = [
    "launch",
    "status",
    "message",
    "correct",
    "stop",
    "resume",
    "revert",
    "archive",
  ].map((action) => `jav_team_${action}`);
  for (const name of toolNames)
    assert.ok(
      listed.tools.some((tool) => tool.name === name),
      `Paridad MCP: ${name}`,
    );
  save("mcp-tools.json", toolNames);
  await call("jav_batch_design", {
    docId,
    ops: [
      {
        op: "insert",
        node: {
          id: frameId,
          type: "frame",
          name: "Café Aura · pantalla existente",
          x: 40,
          y: 40,
          width: 1000,
          height: 420,
          fill: "#fff7ed",
          children: ["left", "right"].map((side, index) => ({
            id: `s16-${side}`,
            type: "frame",
            name: index ? "Reserva" : "Editorial",
            x: 32 + index * 480,
            y: 40,
            width: 456,
            height: 340,
            fill: "#ffffff",
            radius: 16,
            children: [
              {
                id: `s16-${side}-title`,
                type: "text",
                name: "Título",
                text: index ? "Reserva antigua" : "Mensaje antiguo",
                x: 24,
                y: 48,
                width: 408,
                height: 80,
                fontSize: 24,
                fill: "#111827",
              },
              {
                id: `s16-${side}-copy`,
                type: "text",
                name: "Descripción",
                text: index ? "Horario pendiente" : "Descripción pendiente",
                x: 24,
                y: 160,
                width: 408,
                height: 80,
                fontSize: 16,
                fill: "#64748b",
              },
            ],
          })),
        },
      },
    ],
  });
  const before = await json<{ nodes: JavNode[] }>("jav_get_nodes", {
    docId,
    ids: [frameId],
    depth: 10,
  });
  save("before.json", before);
  await capture("before", docId, frameId);
  let launched: TeamState;
  if (uiLaunch) {
    await prepareUiLaunch(browser, frameId, objective, 2);
    const launchImage = await browser.send("Page.captureScreenshot", {
      format: "png",
    });
    writeFileSync(
      join(out, "ui-launch-form.png"),
      Buffer.from(launchImage.data, "base64"),
    );
    const existing = new Set(states.map((event) => event.state.id));
    await launchFromUi(browser);
    await until(
      async () => {
        const received = states.find(
          (event) =>
            !existing.has(event.state.id) && event.state.target.docId === docId,
        );
        if (received) {
          launched = received.state;
          return true;
        }
        const error = await browser!.evaluate<string | null>(
          `document.querySelector('[role="alert"]')?.textContent ?? null`,
        );
        if (error) throw Error(`Lanzamiento UI: ${error}`);
        return false;
      },
      20000,
      "team:state tras lanzamiento UI real",
    );
  } else
    launched = await json<TeamState>("jav_team_launch", {
      objective,
      target: { docId, pageId, frameId },
      options: {
        providers: ["codex"],
        model: "gpt-6.1-sol",
        effort: "medium",
        maxWorkers: 2,
        maxRounds: limits.maxRounds,
        maxRetries: 1,
        timeoutMs: limits.minutes * 60000,
        maxTokens: limits.maxTokens,
      },
    });
  teamId = launched!.id;
  assert.deepEqual(
    launched!.target,
    { docId, pageId, frameId },
    "Destino UI/MCP fijado al frame existente",
  );
  assert.deepEqual(launched!.options.providers, ["codex"]);
  assert.equal(launched!.options.model, "gpt-6.1-sol");
  assert.equal(launched!.options.effort, "medium");
  assert.equal(launched!.options.maxWorkers, 2);
  assert.equal(launched!.options.maxRounds, limits.maxRounds);
  assert.equal(launched!.options.timeoutMs, limits.minutes * 60000);
  assert.equal(launched!.options.maxTokens, limits.maxTokens);
  console.log(`Equipo ${teamId}: Codex real. Evidencia: ${out}`);
  // External callers cannot impersonate a participant; actual channel success is checked below.
  await call(
    "jav_team_message",
    {
      message: {
        kind: "progress",
        text: "Intento externo que debe rechazarse",
      },
    },
    true,
  );
  for (const action of ["correct", "resume", "revert"])
    await call(
      `jav_team_${action}`,
      {
        teamId,
        expectedGeneration: -1,
        ...(action === "correct" ? { objective } : {}),
      },
      true,
    );
  let final = launched!;
  let overlayObserved = false;
  async function observeOverlay(current: TeamState): Promise<boolean> {
    const overlay = await observedWorkerOverlay(browser!, current);
    if (!overlay) return false;
    assert.equal(overlay.pointerEvents, "none");
    assert.equal(overlay.outsideCanvas, true);
    if (!overlayObserved) {
      const shot = await browser!.send("Page.captureScreenshot", {
        format: "png",
      });
      writeFileSync(
        join(out, "ui-workers-overlapping.png"),
        Buffer.from(shot.data, "base64"),
      );
      save("ui-worker-presence.json", {
        at: Date.now(),
        teamId,
        state: current,
        overlay,
      });
      overlayObserved = true;
    }
    return true;
  }
  async function restartStoppedServer(
    stoppedState: TeamState,
  ): Promise<TeamState> {
    assert.equal(stoppedState.phase, "stopped");
    assert.ok(
      [...threads.values()]
        .filter((t) => t.team?.id === teamId)
        .every((t) => t.status !== "running"),
    );
    const identities = (state: TeamState) =>
      state.participants.map(({ id, name, color, role }) => ({
        id,
        name,
        color,
        role,
      }));
    const expectedIdentities = identities(stoppedState);
    const previousDocument = JSON.parse(
      readFileSync(join(docs, `${docId}.jav`), "utf8"),
    );
    const oldPid = server.pid;
    save("restart.json", {
      kind: "clean-server-restart-after-confirmed-stop",
      stage: "stopping",
      oldPid,
      phase: stoppedState.phase,
      generation: stoppedState.generation,
      identities: expectedIdentities,
    });
    monitor?.terminate();
    assert.ok(
      server.kill("SIGTERM"),
      "SIGTERM enviado exclusivamente al servidor propio",
    );
    await until(
      async () => server.exitCode !== null || server.signalCode !== null,
      15000,
      "salida limpia del servidor detenido",
    );
    assert.equal(server.exitCode, 0, "Servidor debe confirmar apagado limpio");
    await freePort(port);
    server = spawnServer();
    await readyServer(server);
    assert.notEqual(server.pid, oldPid, "El proceso servidor debe ser nuevo");
    await connectMonitor();
    await reconnectTeamUi(browser!, frameId, uiLaunch);
    await capture("after-clean-restart", docId, frameId);
    let restored = await json<TeamState>("jav_team_status", { teamId });
    const quietUntil = Date.now() + 1500;
    await until(
      async () => {
        restored = await json<TeamState>("jav_team_status", { teamId });
        assert.equal(
          restored.phase,
          "stopped",
          "Sin autostart después del reinicio limpio",
        );
        assert.equal(restored.generation, stoppedState.generation);
        assert.deepEqual(restored.target, stoppedState.target);
        assert.deepEqual(
          identities(restored),
          expectedIdentities,
          "IDs, nombres, colores y roles sobreviven al reinicio",
        );
        assert.ok(
          [...threads.values()]
            .filter((t) => t.team?.id === teamId)
            .every((t) => t.status !== "running"),
          "Ningún proveedor arranca automáticamente",
        );
        assert.deepEqual(
          JSON.parse(readFileSync(join(docs, `${docId}.jav`), "utf8")),
          previousDocument,
          "Reinicio no altera el documento",
        );
        return Date.now() >= quietUntil;
      },
      8000,
      "estabilidad sin autostart tras reinicio",
    );
    save("restart.json", {
      ok: true,
      kind: "clean-server-restart-after-confirmed-stop",
      oldPid,
      newPid: server.pid,
      before: stoppedState,
      after: restored,
      identities: expectedIdentities,
      documentUnchanged: true,
      noAutostart: true,
      limitations: ["No acredita caída abrupta ni pérdida de alimentación."],
    });
    return restored;
  }
  if (exerciseControls)
    final = await exerciseLiveControls({
      initial: final,
      objective,
      json,
      threads: () => [...threads.values()],
      snapshot: async () =>
        JSON.parse(readFileSync(join(docs, `${docId}.jav`), "utf8")),
      observeOverlay,
      restartStopped: restartStoppedServer,
      save,
    });
  let lastPhase = "";
  let nextStatusAt = 0;
  await until(
    async () => {
      if ((uiLaunch || exerciseControls) && !overlayObserved) {
        const current = states.at(-1)?.state;
        if (current) await observeOverlay(current);
      }
      if (Date.now() < nextStatusAt) return false;
      nextStatusAt = Date.now() + 1500;
      final = await json<TeamState>("jav_team_status", { teamId });
      if (final.phase !== lastPhase) {
        console.log(
          `Equipo: ${final.phase}; tareas ${final.tasks.map((task) => `${task.id}:${task.state}`).join(", ")}`,
        );
        lastPhase = final.phase;
      }
      return !["planning", "working", "reviewing"].includes(final.phase);
    },
    limits.minutes * 60000 + 30000,
    "equipo real (ver events.jsonl y server.log)",
  );
  save("team-final.json", final);
  if (uiLaunch || exerciseControls)
    assert.ok(
      overlayObserved,
      "La UI debe mostrar al menos dos trabajadores reales en el mismo frame durante ejecución",
    );
  let persistedTeam: { state: TeamState } | undefined;
  await until(
    async () => {
      persistedTeam = JSON.parse(
        readFileSync(join(docs, ".teams", `${teamId}.json`), "utf8"),
      ) as { state: TeamState };
      return persistedTeam.state.phase === final.phase;
    },
    5000,
    "estado final persistido del equipo",
  );
  save("persisted-team-state.json", persistedTeam!.state);
  assert.equal(
    final.phase,
    "completed",
    `Equipo no completado: ${final.error ?? final.summary ?? JSON.stringify(final.tasks)}`,
  );
  const workerTasks = final.tasks.filter((task) => task.state === "completed");
  assert.ok(
    workerTasks.length >= 2,
    "Debe haber dos tareas reales completadas",
  );
  const workerIds = new Set(
    final.participants
      .filter((participant) => participant.role === "worker")
      .map((participant) => participant.id),
  );
  const workerIntervals = [...intervals.values()].filter(
    (interval) => workerIds.has(interval.participantId) && interval.end,
  );
  const overlap = workerIntervals.flatMap((a, i) =>
    workerIntervals.slice(i + 1).flatMap((b) => {
      if (a.participantId === b.participantId) return [];
      const taskA = a.taskId,
        taskB = b.taskId;
      const ms = Math.min(a.end!, b.end!) - Math.max(a.start, b.start);
      return ms > 0 && taskA && taskB && taskA !== taskB
        ? [{ a, b, taskA, taskB, ms }]
        : [];
    }),
  );
  save("intervals.json", { intervals: [...intervals.values()], overlap });
  assert.ok(
    overlap.length,
    "Dos trabajadores de tareas distintas deben solaparse realmente",
  );
  const realThreads = [...threads.values()].filter(
    (thread) => thread.team?.id === teamId,
  );
  assert.ok(
    realThreads.length >= 4,
    "Coordinador, dos trabajadores y revisión deben ejecutar turnos reales",
  );
  for (const thread of realThreads) {
    assert.equal(thread.provider, "codex");
    assert.equal(thread.settings?.model, "gpt-6.1-sol");
    assert.equal(
      thread.settings?.effort,
      "medium",
      "El esfuerzo del proveedor debe ser medium explícito",
    );
  }
  const reviewer = final.participants.find(
    (participant) => participant.role === "reviewer",
  );
  const reviewed = realThreads.find(
    (thread) => thread.id === reviewer?.threadId,
  );
  assert.ok(reviewed, "Falta hilo de revisión real");
  for (const tool of ["jav_get_nodes", "jav_screenshot"])
    assert.ok(
      reviewed.items.some(
        (item) =>
          item.kind === "tool" && item.tool === tool && item.status === "done",
      ),
      `Revisor debe ejecutar ${tool}`,
    );
  assert.ok(final.decisions.length, "Falta contrato compartido");
  for (const id of new Set(
    overlap.flatMap((pair) => [pair.a.participantId, pair.b.participantId]),
  ))
    assert.ok(
      final.messages.some((message) => message.from === id),
      `Trabajador ${id} no comunicó mediante el canal estructurado`,
    );
  const coordinatorIds = new Set(
    launched!.participants.filter((p) => p.role === "coordinator").map((p) => p.id),
  );
  for (const id of new Set(
    overlap.flatMap((pair) => [pair.a.participantId, pair.b.participantId]),
  )) {
    const request = final.messages.find(
      (m) => m.from === id && m.kind === "request",
    );
    assert.ok(request, `Trabajador ${id} debe pedir confirmación del contrato`);
    assert.ok(
      final.messages.some(
        (m) =>
          coordinatorIds.has(m.from) &&
          m.to === id &&
          m.kind === "result" &&
          m.id > request.id,
      ),
      `Coordinador debe responder realmente a ${id} después de su solicitud`,
    );
  }
  const after = await json<{ nodes: JavNode[] }>("jav_get_nodes", {
    docId,
    ids: [frameId],
    depth: 10,
  });
  const initialNodes = flatten(before.nodes),
    resultNodes = flatten(after.nodes);
  assert.deepEqual(
    resultNodes.map((node) => node.id),
    initialNodes.map((node) => node.id),
    "Sin nuevos contenedores ni duplicados",
  );
  const expected = {
    "s16-left-title": "Tu mañana empieza aquí",
    "s16-left-copy": "Café de origen, recién preparado",
    "s16-right-title": "Reserva tu pausa",
    "s16-right-copy": "Abierto de 7:00 a 19:00",
  };
  for (const [id, text] of Object.entries(expected)) {
    const node = resultNodes.find((node) => node.id === id)!;
    assert.equal(node.text, text, id);
    assert.equal(node.fontSize, id.endsWith("title") ? 28 : 18, id);
    assert.equal(
      node.fill?.toLowerCase(),
      id.endsWith("title") ? "#9a3412" : "#334155",
      id,
    );
  }
  for (const original of initialNodes) {
    const node = resultNodes.find((node) => node.id === original.id)!;
    for (const key of ["x", "y", "width", "height"] as const)
      assert.deepEqual(node[key], original[key], `${original.id}.${key}`);
  }
  const persisted = JSON.parse(
    readFileSync(join(docs, `${docId}.jav`), "utf8"),
  ) as JavDocument;
  assert.equal(
    persisted.pages.flatMap((page) => page.children).length,
    1,
    "Un único frame raíz persistido",
  );
  assert.deepEqual(
    flatten(persisted.pages.flatMap((page) => page.children)).map(
      (node) => node.id,
    ),
    initialNodes.map((node) => node.id),
  );
  for (const [id, text] of Object.entries(expected))
    assert.equal(
      flatten(persisted.pages.flatMap((page) => page.children)).find(
        (node) => node.id === id,
      )?.text,
      text,
      `Persistencia ${id}`,
    );
  save("after.json", after);
  save("persisted-document.json", persisted);
  save("threads.json", realThreads);
  await capture("integrated-result", docId, frameId);
  const editorImage = await browser.send("Page.captureScreenshot", {
    format: "png",
  });
  writeFileSync(
    join(out, "editor-result.png"),
    Buffer.from(editorImage.data, "base64"),
  );
  assert.ok(
    (await json<{ teams: TeamState[] }>("jav_team_status")).teams.some(
      (team) => team.id === teamId,
    ),
  );
  // Valid stop/revert are confined to this disposable document AFTER storing accepted output.
  const stopped = await json<TeamState>("jav_team_stop", { teamId });
  assert.equal(stopped.phase, "stopped");
  if (uiLaunch) {
    await openTeamDetails(browser!);
    await until(
      () =>
        browser!.evaluate<boolean>(
          `[...document.querySelectorAll('section[aria-label="Equipo"] button')].some(e=>e.textContent.trim()==='Deshacer encargo'&&!e.disabled)`,
        ),
      10000,
      "Deshacer encargo habilitado",
    );
    await clickText(browser, "Deshacer encargo");
    await until(
      () =>
        browser!.evaluate<boolean>(
          `document.querySelector('section[aria-label="Equipo"]')?.textContent.includes('Conflictos conservados: 0.')===true`,
        ),
      15000,
      "reversión UI confirmada sin conflictos",
    );
    const reverted = await json<TeamState>("jav_team_status", { teamId });
    assert.equal(reverted.checkpoint.reverted, true);
    await until(
      () =>
        browser!.evaluate<boolean>(
          `(()=>{const text=document.querySelector('[data-team-presence]')?.textContent??'';return ${JSON.stringify(final.participants.map(p=>p.name))}.every(name=>!text.includes(name+' ·'));})()`,
        ),
      5000,
      "participantes del equipo retirados tras terminar, sin borrar presencia externa",
    );
  } else {
    const reverted = await json<{ state: TeamState; conflicts: unknown[] }>(
      "jav_team_revert",
      { teamId, expectedGeneration: stopped.generation },
    );
    assert.deepEqual(reverted.conflicts, []);
    assert.equal(reverted.state.checkpoint.reverted, true);
  }
  const restored = await json<{ nodes: JavNode[] }>("jav_get_nodes", {
    docId,
    ids: [frameId],
    depth: 10,
  });
  assert.deepEqual(
    restored.nodes,
    before.nodes,
    "Revertir restaura el diseño inicial",
  );
  if (archiveAfterRevert) {
    const current = await json<TeamState>("jav_team_status", { teamId });
    assert.equal(current.checkpoint.reverted, true);
    const archived = await json<{ archived: string }>("jav_team_archive", {
      teamId,
      expectedGeneration: current.generation,
    });
    assert.equal(archived.archived, teamId);
    assert.ok(
      !(await json<{ teams: TeamState[] }>("jav_team_status")).teams.some(
        (t) => t.id === teamId,
      ),
    );
    teamArchived = true;
    const archiveRecord = JSON.parse(
      readFileSync(join(docs, ".teams", "archive", `${teamId}.json`), "utf8"),
    ) as { state: TeamState; checkpoint: unknown };
    assert.equal(archiveRecord.state.id, teamId);
    assert.equal(archiveRecord.state.checkpoint.reverted, true);
    assert.ok(
      archiveRecord.checkpoint,
      "Checkpoint conservado en archivo privado",
    );
    assert.equal(
      existsSync(join(docs, ".teams", `${teamId}.json`)),
      false,
      "Cupo activo liberado",
    );
    save("archive.json", { ...archived, privateHistory: archiveRecord });
    assert.deepEqual(
      (
        await json<{ nodes: JavNode[] }>("jav_get_nodes", {
          docId,
          ids: [frameId],
          depth: 10,
        })
      ).nodes,
      before.nodes,
      "Archivar no cambia el diseño revertido",
    );
  }
  save("result.json", {
    ok: true,
    docId,
    teamId,
    overlap,
    tools: toolNames,
    successfulControls: [
      "launch",
      "status",
      "message (participants)",
      "stop",
      ...(exerciseControls
        ? ["active stop", "clean server restart", "resume", "correct"]
        : []),
      "revert",
      ...(archiveAfterRevert ? ["archive"] : []),
    ],
    rejectedControls: [
      "external message",
      "stale correct",
      "stale resume",
      "stale revert",
    ],
    exerciseControls,
    archiveAfterRevert,
    launchSurface: uiLaunch ? "UI" : "MCP",
    overlayObserved,
    revertSurface: uiLaunch ? "UI" : "MCP",
    limitations: [
      ...(uiLaunch
        ? []
        : [
            "Launch used MCP; UI launch and visual presence require separate acceptance.",
          ]),
      ...(exerciseControls
        ? [
            "Clean restart after confirmed stop verified; abrupt crash and power loss are not exercised.",
          ]
        : [
            "Successful correction/resume and restart recovery are not exercised here.",
          ]),
    ],
    output: out,
  });
  console.log(
    `ACEPTACIÓN REAL ${uiLaunch ? "UI + MCP" : "MCP"} APROBADA: ${out}`,
  );
} catch (error) {
  save("threads.json", [...threads.values()]);
  if (!existsSync(join(out, "intervals.json")))
    save("intervals.json", {
      intervals: [...intervals.values()],
      acceptanceCompleted: false,
    });
  save("team-states-on-failure.json", states);
  const failedDocId = states.at(-1)?.state.target.docId;
  if (failedDocId && existsSync(join(docs, `${failedDocId}.jav`))) {
    try {
      save(
        "persisted-document-on-failure.json",
        JSON.parse(readFileSync(join(docs, `${failedDocId}.jav`), "utf8")),
      );
    } catch {}
  }
  save("result.json", {
    ok: false,
    teamId,
    error: error instanceof Error ? error.stack : String(error),
    latestState: states.at(-1)?.state,
  });
  throw error;
} finally {
  await shutdown();
}
