import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { MessageChannel } from "node:worker_threads";
import { SNAPSHOT_LIMITS, SnapshotError, type SnapshotView } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import {
  createDecoderSession,
  type DecoderReply,
  serveDecoder,
  type SnapshotDecodeOptions,
  type SnapshotDecoder,
} from "../../../src/server/web/snapshotWorker.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const SRC = join(ROOT, "src");
const WORKER = join(SRC, "server", "web", "snapshotWorker.ts");

const OPTS: SnapshotDecodeOptions = { viewport: { w: 1440, h: 900 }, maxPageHeight: 20_000 };
const enc = new TextEncoder();
const bytesOf = (v: unknown) => enc.encode(JSON.stringify(v)).buffer as ArrayBuffer;
const FAKE_VIEW = { documents: [], stats: { strings: 0, nodes: 0, layouts: 0, textBoxes: 0, dropped: 0 } } as SnapshotView;

/** Decodificador falso que registra lo que recibe. */
function fakeDecoder(over: { plan?: unknown; finish?: (json: string) => string } = {}) {
  const seen: { view: SnapshotView | null; opts: SnapshotDecodeOptions | null; helper: string | null } = { view: null, opts: null, helper: null };
  const decoder: SnapshotDecoder = (view, opts) => {
    seen.view = view;
    seen.opts = opts;
    return {
      plan: (over.plan ?? { svg: [3, 4], topLayer: [9] }) as { svg: number[]; topLayer: number[] },
      finish(json) {
        seen.helper = json;
        return over.finish ? over.finish(json) : '{"v":2}';
      },
    };
  };
  return { decoder, seen };
}

// ─── Importaciones prohibidas (C4, D4) ────────────────────────────────────────────────────────────────────────

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;

/** Todo lo que `entry` importa transitivamente dentro de `src/` y los módulos externos que tocan. */
function importGraph(entry: string): { files: string[]; external: Map<string, string[]> } {
  const files: string[] = [];
  const external = new Map<string, string[]>();
  const queue = [entry];
  const seen = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    files.push(file);
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4]!;
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec);
        assert.ok(existsSync(target), `${relative(ROOT, file)} importa ${spec}, que no existe`);
        queue.push(target);
      } else {
        const list = external.get(spec) ?? [];
        list.push(relative(ROOT, file));
        external.set(spec, list);
      }
    }
  }
  return { files, external };
}

test("snapshotWorker solo importa core y node:worker_threads (también transitivamente)", () => {
  const { files, external } = importGraph(WORKER);
  // Además del propio archivo, solo `core/`: nada de `server/` (ni el pool, ni CDP, ni fuentes).
  const outside = files.filter((f) => f !== WORKER && !f.startsWith(join(SRC, "core") + "/"));
  assert.deepEqual(outside.map((f) => relative(ROOT, f)), []);
  assert.ok(files.some((f) => f.endsWith("snapshotRead.ts")), "el hilo usa el lector hostil");
  // Módulos de Node: solo `worker_threads`, y solo en el punto de entrada.
  const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
  const node = [...external.entries()].filter(([spec]) => spec.startsWith("node:") || builtins.has(spec) || builtins.has(spec.split("/")[0]!));
  assert.deepEqual(node, [["node:worker_threads", ["src/server/web/snapshotWorker.ts"]]]);
  // Nada de E/S por otros caminos: paquetes de red/disco ni acceso al entorno.
  for (const spec of external.keys()) assert.doesNotMatch(spec, /^(?:ws|undici|node-fetch|axios|fs-extra|graceful-fs|chokidar|esbuild)/, spec);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /\bprocess\.(?:env|binding|dlopen)\b/, `${relative(ROOT, f)} no lee el entorno`);
    assert.doesNotMatch(text, /\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/, `${relative(ROOT, f)} no usa la red`);
  }
});

test("la prueba de importaciones detecta un módulo prohibido", () => {
  // Autocomprobación del extractor de importaciones con las formas que usa el repo.
  const sample = 'import { readFile } from "node:fs";\nimport x from "node:net";\nconst c = await import("node:child_process");\nexport { y } from "./z.ts";\n';
  const specs = [...sample.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
  assert.deepEqual(specs, ["node:fs", "node:net", "node:child_process", "./z.ts"]);
});

// ─── Sesión (protocolo, sin hilo) ─────────────────────────────────────────────────────────────────────────────

test("decode → plan y helper → tree con un decodificador inyectado", () => {
  const { decoder, seen } = fakeDecoder();
  const s = createDecoderSession({ decoder, read: () => FAKE_VIEW });
  const plan = s.handle({ type: "decode", bytes: bytesOf({ documents: [] }), opts: { ...OPTS, selectorBackendId: 7 } });
  assert.deepEqual(plan, { type: "plan", targets: { svg: [3, 4], topLayer: [9], select: [] } });
  assert.equal(seen.view, FAKE_VIEW);
  assert.deepEqual(seen.opts, { ...OPTS, selectorBackendId: 7 });
  assert.deepEqual(s.handle({ type: "helper", json: '{"v":1}' }), { type: "tree", json: '{"v":2}' });
  assert.equal(seen.helper, '{"v":1}');
  // Un trabajo por hilo: después, todo es `contract`.
  assert.deepEqual(s.handle({ type: "decode", bytes: bytesOf({}), opts: OPTS }), { type: "error", code: "contract" });
});

test("el lector recibe el JSON de los bytes; usa readSnapshot por defecto", () => {
  let got: unknown = null;
  const { decoder } = fakeDecoder();
  const s = createDecoderSession({ decoder, read: (raw) => ((got = raw), FAKE_VIEW) });
  s.handle({ type: "decode", bytes: bytesOf({ documents: [], strings: ["á"] }), opts: OPTS });
  assert.deepEqual(got, { documents: [], strings: ["á"] });
  // Lector real: una respuesta sin documentos es `contract`.
  const real = createDecoderSession({ decoder });
  assert.deepEqual(real.handle({ type: "decode", bytes: bytesOf({ documents: [], strings: [] }), opts: OPTS }), { type: "error", code: "contract" });
});

test("con un snapshot grabado, el lector real entrega la vista al decodificador", () => {
  const recording = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/web-capture/snapshots/grid.json"), "utf8")) as { snapshot: unknown };
  const { decoder, seen } = fakeDecoder();
  const s = createDecoderSession({ decoder });
  const reply = s.handle({ type: "decode", bytes: bytesOf(recording.snapshot), opts: OPTS });
  assert.equal(reply.type, "plan");
  assert.ok(seen.view && seen.view.documents.length >= 1 && seen.view.stats.nodes > 0);
});

test("entradas malas del hilo principal → contract; sobre el tope → tooBig", () => {
  const cases: [unknown, DecoderReply][] = [
    [null, { type: "error", code: "contract" }],
    [{ type: "helper", json: "{}" }, { type: "error", code: "contract" }], // fuera de orden
    [{ type: "decode", bytes: new Uint8Array(4), opts: OPTS }, { type: "error", code: "contract" }], // no es ArrayBuffer
    [{ type: "decode", bytes: bytesOf({}), opts: { viewport: { w: 0, h: 10 }, maxPageHeight: 10 } }, { type: "error", code: "contract" }],
    [{ type: "decode", bytes: bytesOf({}), opts: { ...OPTS, selectorBackendId: -1 } }, { type: "error", code: "contract" }],
    [{ type: "decode", bytes: bytesOf({}), opts: { ...OPTS, maxPageHeight: Number.NaN } }, { type: "error", code: "contract" }],
    [{ type: "decode", bytes: new Uint8Array([0xff, 0xfe, 0x7b]).buffer, opts: OPTS }, { type: "error", code: "contract" }], // UTF-8 roto
    [{ type: "decode", bytes: enc.encode("{nope").buffer, opts: OPTS }, { type: "error", code: "contract" }],
    [{ type: "decode", bytes: new ArrayBuffer(SNAPSHOT_LIMITS.maxBytes + 1), opts: OPTS }, { type: "error", code: "tooBig" }],
  ];
  for (const [msg, want] of cases) {
    const { decoder } = fakeDecoder();
    assert.deepEqual(createDecoderSession({ decoder, read: () => FAKE_VIEW }).handle(msg), want);
  }
});

test("errores del lector y del decodificador salen como código, nunca con su texto", () => {
  const CANARY = "CANARIO-066";
  const fromRead = (err: unknown) =>
    createDecoderSession({ decoder: fakeDecoder().decoder, read: () => { throw err; } }).handle({ type: "decode", bytes: bytesOf({}), opts: OPTS });
  assert.deepEqual(fromRead(new SnapshotError("tooBig", CANARY)), { type: "error", code: "tooBig" });
  assert.deepEqual(fromRead(new RangeError(CANARY)), { type: "error", code: "contract" });

  const throwing: SnapshotDecoder = () => { throw new Error(CANARY); };
  assert.deepEqual(createDecoderSession({ decoder: throwing, read: () => FAKE_VIEW }).handle({ type: "decode", bytes: bytesOf({}), opts: OPTS }), { type: "error", code: "invalid" });

  const finishWith = (finish: (j: string) => string) => {
    const s = createDecoderSession({ decoder: fakeDecoder({ finish }).decoder, read: () => FAKE_VIEW });
    s.handle({ type: "decode", bytes: bytesOf({}), opts: OPTS });
    return s;
  };
  assert.deepEqual(finishWith(() => { throw new SnapshotError("empty", CANARY); }).handle({ type: "helper", json: "{}" }), { type: "error", code: "empty" });
  assert.deepEqual(finishWith(() => { throw new TypeError(CANARY); }).handle({ type: "helper", json: "{}" }), { type: "error", code: "invalid" });
  assert.deepEqual(finishWith(() => "x".repeat(SNAPSHOT_LIMITS.maxTreeChars + 1)).handle({ type: "helper", json: "{}" }), { type: "error", code: "tooBig" });
  assert.deepEqual(finishWith(() => "{}").handle({ type: "helper", json: "x".repeat(SNAPSHOT_LIMITS.maxHelperChars + 1) }), { type: "error", code: "tooBig" });
  assert.deepEqual(finishWith(() => "{}").handle({ type: "helper", json: 5 }), { type: "error", code: "contract" });
});

test("el plan sale limpio: enteros positivos, sin repetir y con sus topes", () => {
  const svg = [1, 1, -2, 0, 2.5, "3", Number.NaN, 2 ** 40, ...Array.from({ length: SNAPSHOT_LIMITS.maxSvgTargets + 20 }, (_, i) => i + 10)];
  const { decoder } = fakeDecoder({ plan: { svg, topLayer: Array.from({ length: 20 }, (_, i) => i + 1), select: [7, 7, -1, ...Array.from({ length: 100 }, (_, i) => i + 200)] } });
  const reply = createDecoderSession({ decoder, read: () => FAKE_VIEW }).handle({ type: "decode", bytes: bytesOf({}), opts: OPTS });
  assert.equal(reply.type, "plan");
  if (reply.type !== "plan") return;
  assert.equal(reply.targets.svg.length, SNAPSHOT_LIMITS.maxSvgTargets);
  assert.deepEqual(reply.targets.svg.slice(0, 3), [1, 10, 11]);
  assert.equal(reply.targets.topLayer.length, SNAPSHOT_LIMITS.maxTopLayerTargets);
  assert.equal(reply.targets.select.length, SNAPSHOT_LIMITS.maxSelectTargets);
  assert.deepEqual(reply.targets.select.slice(0, 2), [7, 200]);
  // Un plan que no es objeto es un fallo del decodificador: `invalid`.
  const notObject: SnapshotDecoder = () => ({ plan: 7 as unknown as { svg: number[]; topLayer: number[] }, finish: () => "{}" });
  assert.deepEqual(createDecoderSession({ decoder: notObject, read: () => FAKE_VIEW }).handle({ type: "decode", bytes: bytesOf({}), opts: OPTS }), { type: "error", code: "invalid" });
});

test("serveDecoder: protocolo por un puerto real con bytes transferidos; cierra al terminar", async () => {
  const { port1, port2 } = new MessageChannel();
  const { decoder, seen } = fakeDecoder();
  serveDecoder(port2, { decoder, read: (raw) => ((seen.helper = JSON.stringify(raw)), FAKE_VIEW) });
  const replies: unknown[] = [];
  const next = () => new Promise<unknown>((r) => port1.once("message", (m) => (replies.push(m), r(m))));
  const buf = bytesOf({ hola: 1 });
  port1.postMessage({ type: "decode", bytes: buf, opts: OPTS }, [buf]);
  assert.equal(buf.byteLength, 0, "el ArrayBuffer del llamador queda desprendido");
  assert.deepEqual(await next(), { type: "plan", targets: { svg: [3, 4], topLayer: [9], select: [] } });
  assert.equal(seen.helper, '{"hola":1}');
  port1.postMessage({ type: "helper", json: "{}" });
  assert.deepEqual(await next(), { type: "tree", json: '{"v":2}' });
  await new Promise<void>((r) => port1.once("close", () => r()));
  port1.close();
});
