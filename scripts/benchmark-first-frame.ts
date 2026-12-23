/** Envío normal y MCP stdio real, con un CLI local determinista y un documento sintético. */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { blankDocument } from "../src/core/library/starter.ts";
import { findBinary } from "../src/server/agents/cli.ts";
import type { SendDiagnostic } from "../src/editor/services/sendDiagnostics.ts";
import { ROOT, startSession, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";
import { decodePng } from "./web-capture/png.ts";

const arg = (name: string) => { const i = process.argv.indexOf("--" + name); return i < 0 ? undefined : process.argv[i + 1]; };
const modes = ["base", "connect", "write", "render", "move", "read", "noop", "foreign", "offscreen", "hidden", "resync"] as const;
type Mode = typeof modes[number];
const mode = arg("mode") ?? "base";
assert.ok(mode === "matrix" || modes.includes(mode as Mode));
assert.ok(!process.env.JAV_BENCH_DESKTOP, "El benchmark requiere Node y el servidor aislado");
const out = resolve(arg("out") ?? ".factory/prompt-performance/first-frame.json");
const injectedMs = 240;
const canary = "CANARIO_ISSUE_55_PRIVADO";
const fixture = join(ROOT, "scripts/benchmark/sendMcpFixture.mjs");
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

async function run(mode: Mode) {
  const tmp = await mkdtemp(join(tmpdir(), "jav-first-frame-"));
  const marker = join(tmp, "invocations");
  const doc = blankDocument(canary);
  doc.pages[0]!.children = [{ id: "fixture-anchor", name: canary, type: "frame", x: 0, y: 0, layout: "none", clip: true, width: 460, height: 330, fill: "#333333" }];
  if (mode === "move") {
    const anchor = doc.pages[0]!.children[0]!;
    doc.pages[0]!.children.push({ ...anchor, id: "fixture-target", x: 490, children: [] });
    anchor.children = [{ id: "fixture-frame", type: "frame", layout: "none", x: 42, y: 42, width: 145, height: 96, fill: "#d521a8" }];
  }
  let session: Awaited<ReturnType<typeof startSession>> | undefined;
  let foreign: WebSocket | undefined;
  try {
    const cli = join(tmp, "claude");
    await writeFile(cli, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(fixture)} "$@"\n`, { mode: 0o700 });
    await writeFile(join(tmp, "codex"), "#!/bin/sh\nexit 64\n", { mode: 0o700 });
    // Un PATH acotado y HOME temporal impiden heredar credenciales o resolver otra instalación de un CLI.
    const path = `${tmp}:/usr/bin:/bin`;
    const prior = process.env.PATH;
    try { process.env.PATH = path; assert.equal(findBinary("claude"), cli); }
    finally { if (prior === undefined) delete process.env.PATH; else process.env.PATH = prior; }
    session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist"), serverEntry: "scripts/benchmark/sendServerFixture.ts",
      serverEnv: { PATH: path, HOME: tmp, USERPROFILE: tmp, TMPDIR: tmp, JAV_FRAME_FIXTURE_MARKER: marker, JAV_FRAME_FIXTURE_MODE: mode,
        JAV_FRAME_FIXTURE_CONNECT_MS: String(mode === "connect" ? injectedMs : 0),
        JAV_FRAME_FIXTURE_WRITE_MS: String(mode === "write" ? injectedMs : 0) } });
    const { page, port, debugPort } = session;
    assertSafePorts({ server: port, ...(debugPort ? { browser: debugPort } : {}) });
    await session.open(`
      localStorage.setItem('jav.agent.prefs', JSON.stringify({provider:'claude',role:'designer',review:0,notify:false,withSelection:false,captureSelection:false}));
      const Ws = window.WebSocket;
      const raf = window.requestAnimationFrame.bind(window);
      let blockedUntil = 0;
      window.requestAnimationFrame = cb => raf(function deliver(now) { if (now < blockedUntil) { raf(deliver); return; } cb(now); });
      window.WebSocket = class extends Ws {
        send(data) {
          const m = JSON.parse(data);
          if (m.type === 'agent:send') {
            if (m.provider !== 'claude' || m.review !== 0) throw new Error('Solo CLI falso');
            window.fixtureRef = m.ref;
          }
          return super.send(data);
        }
        set onmessage(fn) {
          super.onmessage = !fn ? null : event => {
            const m = JSON.parse(event.data);
            if (m.type === 'doc:delta' && m.diagnostic) {
              if (${mode === "hidden"}) Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
              if (${mode === "render"}) blockedUntil = performance.now() + ${injectedMs};
              if (${mode === "resync"}) {
                m.baseRevision = -1;
                return fn(new MessageEvent('message', { data: JSON.stringify(m) }));
              }
            }
            fn(event);
          };
        }
      };
    `);
    const before = await page.send("Page.captureScreenshot", { format: "png" });
    await page.evaluate(`[...document.querySelectorAll('[role="tab"]')].find(el=>el.textContent.trim()==='Agente').click()`);
    await until(() => page.evaluate(`!!document.querySelector('textarea[aria-label="Mensaje para el agente"]')`));
    await page.evaluate(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').focus()`);
    await page.send("Input.insertText", { text: canary });
    await until(() => page.evaluate(`!!document.querySelector('button[aria-label="Enviar"]:not(:disabled)')`));
    await page.evaluate(`document.querySelector('button[aria-label="Enviar"]').click()`);

    const snapshot = () => page.evaluate<SendDiagnostic | null>(`window.javSendDiagnostics.snapshot().find(d=>d.ref===window.fixtureRef)??null`);
    if (mode === "foreign") {
      await until(async () => (await snapshot())?.visual?.firstRpcMs != null);
      const peer = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}` });
      foreign = peer;
      await new Promise<void>((ok, fail) => { peer.once("open", ok); peer.once("error", fail); });
      foreign.send(JSON.stringify({ type: "ops", ref: "foreign", docId: "benchmark", page: "page-1", ops: [{ op: "insert",
        node: { id: "fixture-foreign", type: "frame", layout: "none", x: 42, y: 42, width: 145, height: 96, fill: "#ab67dd" } }] }));
      await until(() => page.evaluate(`!!document.querySelector('[data-jav-world] [data-jav-id="fixture-foreign"]')`));
    }
    const result = await until(async () => {
      const d = await snapshot();
      return d?.visual && d.visual.status !== "pending" && d.responseObservedMs != null ? d : null;
    }, 12_000);
    const v = result.visual!;
    assert.equal(result.status, "accepted");
    assert.equal(await readFile(marker, "utf8"), "1\n");
    assert.ok(v.processSpawnedMs !== null && result.server?.providerStartupMs != null);
    assert.ok(v.firstRpcMs !== null);
    if (v.committedMs !== null) assert.match(v.headRevision ?? "", /^[a-f0-9]+-[0-9]+$/);
    assert.ok(v.mcpConnectedMs !== null && v.mcpListedMs !== null);
    assert.doesNotMatch(JSON.stringify(result), /CANARIO|fixture-|benchmark|page-1|JAV_DIAGNOSTIC_TURN/);
    let pixelVerified = false;
    if (mode === "read" || mode === "noop" || mode === "foreign") {
      assert.equal(v.status, "no-change");
      assert.equal(v.committedMs, null);
      assert.equal(result.firstEditableFrameMs, undefined);
    } else if (mode === "offscreen" || mode === "hidden" || mode === "resync") {
      assert.equal(v.status, mode === "offscreen" ? "outside-view" : mode);
      assert.ok(v.committedMs !== null);
      assert.equal(result.firstEditableFrameMs, undefined);
      if (mode === "resync") {
        assert.equal(v.appliedMs, null);
        await until(() => page.evaluate(`!!document.querySelector('[data-jav-world] [data-jav-id="fixture-frame"]')`));
        assert.equal((await snapshot())?.firstEditableFrameMs, undefined);
      }
    } else {
      assert.equal(v.status, "observed");
      assert.ok(v.writeRpcStartedMs !== null && v.committedMs !== null && v.publishedMs !== null && v.receivedMs !== null && v.appliedMs !== null);
      assert.ok(v.firstRpcMs <= v.writeRpcStartedMs && v.writeRpcStartedMs <= v.committedMs && v.committedMs <= v.publishedMs);
      assert.ok(result.firstEditableFrameMs! >= v.appliedMs && v.appliedMs >= v.receivedMs);
      if (mode === "connect") assert.ok(v.mcpConnectedMs - result.server.providerStartupMs >= injectedMs - 30);
      if (mode === "write") assert.ok(v.committedMs - v.writeRpcStartedMs >= injectedMs - 10);
      if (mode === "render") assert.ok(result.firstEditableFrameMs! - v.receivedMs >= injectedMs - 10);
      const point = await page.evaluate<{ x: number; y: number }>(`(() => {
        const box = document.querySelector('[data-jav-world] [data-jav-id="fixture-frame"]').getBoundingClientRect();
        return { x: Math.round(box.x + box.width/2), y: Math.round(box.y + box.height/2) };
      })()`);
      const after = await page.send("Page.captureScreenshot", { format: "png" });
      const pixel = (screenshot: { data: string }) => {
        const png = decodePng(Buffer.from(screenshot.data, "base64"));
        const offset = (point.y * png.width + point.x) * 4;
        return [...png.data.slice(offset, offset + 3)];
      };
      assert.deepEqual(pixel(after), [213, 33, 168]);
      assert.notDeepEqual(pixel(before), pixel(after));
      pixelVerified = true;
    }
    assert.deepEqual(page.errors, []);
    return { mode, pixelVerified, result };
  } finally {
    foreign?.close();
    try { await session?.close(); }
    finally { await rm(tmp, { recursive: true, force: true }); }
  }
}

const reports = [];
let completed = false;
await mkdir(dirname(out), { recursive: true });
try {
  for (const scenario of mode === "matrix" ? modes : [mode as Mode]) {
    const report = await run(scenario);
    reports.push(report);
    console.log(JSON.stringify(report));
  }
  completed = true;
} finally {
  await writeFile(out, JSON.stringify({ completed, scenarios: reports }, null, 2));
}
