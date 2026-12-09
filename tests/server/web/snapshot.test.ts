// Llamadas CDP del extractor v2 y ayudante del mundo aislado (spec 066 · D2, D5, D6, C4, C5). Con un canal CDP falso
// y un DOM falso que registra cualquier escritura en la página. La prueba de humo con Chrome real solo corre si
// `CHROME_PATH` apunta a un ejecutable (perfil temporal aislado de `launchChrome`, sin red: `Page.setDocumentContent`).
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { SNAPSHOT_CAPTURE_PARAMS, SNAPSHOT_LIMITS } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import { CdpClosedError, CdpError, type CdpParams, createRawCdp } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { eagerExpression } from "../../../src/server/web/extract.ts";
import { FONT_CAPTURE_LIMITS } from "../../../src/server/web/fonts.ts";
import {
  HELPER_OBJECT_GROUP,
  HELPER_TIMEOUT_MS,
  INTERRUPT_STEP_MS,
  SnapshotCaptureError,
  captureSnapshotBytes,
  prepareSnapshotSession,
  probeElements,
  runSnapshotHelper,
  sanitizePlan,
  selectorBackendNodeId,
} from "../../../src/server/web/snapshot.ts";
import {
  type SnapshotHelperOutput,
  countExpression,
  helperDeclaration,
  selectorDeclaration,
  snapshotHelperOptions,
} from "../../../src/server/web/snapshotHelper.ts";

// ─── Canal CDP falso ─────────────────────────────────────────────────────────────────────────────────────────────

interface Call {
  method: string;
  params: CdpParams;
  sessionId: string | undefined;
  raw: boolean;
}
type Reply = CdpParams | Uint8Array | Error;

function fakeChannel(handler: (c: Call) => Reply | Promise<Reply>) {
  const calls: Call[] = [];
  const run = async (c: Call) => {
    calls.push(c);
    const r = await handler(c);
    if (r instanceof Error) throw r;
    return r;
  };
  return {
    calls,
    send: async (method: string, params: CdpParams = {}, sessionId?: string) => (await run({ method, params, sessionId, raw: false })) as CdpParams,
    sendRaw: async (method: string, params: CdpParams = {}, sessionId?: string) => (await run({ method, params, sessionId, raw: true })) as Uint8Array,
  };
}

const target = { sessionId: "S1", contextId: 7 };
/** La primera llamada del ayudante: la búsqueda de la capa superior (`findTopLayer`). */
const isDiscovery = (c: Call) => c.method === "Runtime.callFunctionOn" && String(c.params.functionDeclaration).includes("findTopLayer");
const reason = (r: string) => (e: unknown) => e instanceof SnapshotCaptureError && e.reason === r;

// ─── Sondeo ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("probeElements: evalúa en el mundo aislado y devuelve las dos cuentas", async () => {
  const ch = fakeChannel(() => ({ result: { type: "object", value: [1234, 900] } }));
  assert.deepEqual(await probeElements(ch, target), { elements: 1234, comparable: 900 });
  const [c] = ch.calls;
  assert.equal(c!.method, "Runtime.evaluate");
  assert.equal(c!.sessionId, "S1");
  assert.equal(c!.params.contextId, 7, "en el mundo aislado, nunca en el principal");
  assert.equal(c!.params.returnByValue, true);
  assert.match(String(c!.params.expression), /countElements/);
  assert.match(String(c!.params.expression), /\(50000\)/, "tope de SNAPSHOT_LIMITS.maxElements");
});

test("probeElements: más de 50 000 → tooManyElements; errores → cdpError/contract; canal roto se propaga", async () => {
  const max = SNAPSHOT_LIMITS.maxElements;
  await assert.rejects(probeElements(fakeChannel(() => ({ result: { value: [max + 1, 10] } })), target), reason("tooManyElements"));
  assert.deepEqual(await probeElements(fakeChannel(() => ({ result: { value: [max, max] } })), target), { elements: max, comparable: max });
  // La cuenta comparable nunca pasa de la total (dato de la página: se acota).
  assert.deepEqual(await probeElements(fakeChannel(() => ({ result: { value: [10, 99] } })), target), { elements: 10, comparable: 10 });
  await assert.rejects(probeElements(fakeChannel(() => new CdpError("Runtime.evaluate", "x")), target), reason("cdpError"));
  await assert.rejects(probeElements(fakeChannel(() => ({ exceptionDetails: { text: "timeout" } })), target), reason("cdpError"));
  for (const value of ["mucho", -1, 5, [5], [5, -1], [5, 1.5], [5, 1, 2], ["5", 1]]) {
    await assert.rejects(probeElements(fakeChannel(() => ({ result: { value } })), target), reason("contract"), JSON.stringify(value));
  }
  await assert.rejects(probeElements(fakeChannel(() => new CdpClosedError("tooBig", "x")), target), CdpClosedError);
});

// ─── Snapshot ────────────────────────────────────────────────────────────────────────────────────────────────────

test("captureSnapshotBytes: SNAPSHOT_CAPTURE_PARAMS tal cual por sendRaw; devuelve los bytes sin tocar", async () => {
  const bytes = new TextEncoder().encode('{"documents":[],"strings":[]}');
  const ch = fakeChannel(() => bytes);
  assert.equal(await captureSnapshotBytes(ch, "S1"), bytes);
  const [c] = ch.calls;
  assert.equal(c!.raw, true, "nunca por send (sin JSON.parse en el hilo principal)");
  assert.equal(c!.method, "DOMSnapshot.captureSnapshot");
  assert.equal(c!.params, SNAPSHOT_CAPTURE_PARAMS, "el mismo objeto del contrato, sin copiar ni reordenar");
  assert.equal(c!.sessionId, "S1");
});

test("captureSnapshotBytes: error de CDP → cdpError; vacío → contract; más del tope → tooBig; canal roto se propaga", async () => {
  await assert.rejects(captureSnapshotBytes(fakeChannel(() => new CdpError("DOMSnapshot.captureSnapshot", "Unknown CSS property")), "S1"), reason("cdpError"));
  await assert.rejects(captureSnapshotBytes(fakeChannel(() => new Uint8Array(0)), "S1"), reason("contract"));
  await assert.rejects(captureSnapshotBytes(fakeChannel(() => new Uint8Array(11)), "S1", 10), reason("tooBig"));
  await assert.rejects(captureSnapshotBytes(fakeChannel(() => new CdpClosedError("tooBig", "x")), "S1"), (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
});

test("prepareSnapshotSession sube solo esa sesión a SNAPSHOT_LIMITS.maxBytes", () => {
  const seen: [string, number | null][] = [];
  prepareSnapshotSession({ setSessionMaxMessage: (s, n) => void seen.push([s, n]) }, "S1");
  assert.deepEqual(seen, [["S1", 32 * 1024 * 1024]]);
});

// ─── Selector ────────────────────────────────────────────────────────────────────────────────────────────────────

test("selectorBackendNodeId: el selector va como argumento, describeNode da el id y el grupo se libera", async () => {
  const ch = fakeChannel((c) => {
    if (c.method === "Runtime.callFunctionOn") return { result: { type: "object", subtype: "node", objectId: "O1" } };
    if (c.method === "DOM.describeNode") return { node: { backendNodeId: 42 } };
    return {};
  });
  const sel = `#a"); alert(1); ("`;
  assert.equal(await selectorBackendNodeId(ch, target, sel), 42);
  const call = ch.calls[0]!;
  assert.equal(call.params.executionContextId, 7);
  assert.deepEqual(call.params.arguments, [{ value: sel }]);
  assert.ok(!String(call.params.functionDeclaration).includes("alert"), "el selector nunca entra en el código");
  assert.deepEqual(ch.calls[1], { method: "DOM.describeNode", params: { objectId: "O1" }, sessionId: "S1", raw: false });
  assert.deepEqual(ch.calls.at(-1)!.params, { objectGroup: HELPER_OBJECT_GROUP });
});

test("selectorBackendNodeId: sin nodo, excepción, id inválido o error de CDP → selectorMap", async () => {
  const cases: ((c: Call) => Reply)[] = [
    () => ({ result: { type: "object", subtype: "null" } }),
    () => ({ exceptionDetails: { text: "SyntaxError" }, result: {} }),
    (c) => (c.method === "DOM.describeNode" ? { node: { backendNodeId: -3 } } : { result: { subtype: "node", objectId: "O" } }),
    (c) => (c.method === "DOM.describeNode" ? new CdpError("DOM.describeNode", "x") : { result: { subtype: "node", objectId: "O" } }),
    () => new CdpError("Runtime.callFunctionOn", "x"),
  ];
  for (const h of cases) await assert.rejects(selectorBackendNodeId(fakeChannel(h), target, "#x"), reason("selectorMap"));
  await assert.rejects(selectorBackendNodeId(fakeChannel(() => new CdpClosedError("closed", "x")), target, "#x"), CdpClosedError);
});

// ─── Objetivos del ayudante ──────────────────────────────────────────────────────────────────────────────────────

test("sanitizePlan: enteros positivos, sin repetir y con sus topes (SVG + capa superior)", () => {
  const svg = [3, 3, -1, 0, 1.5, Number.NaN, 2 ** 40, ...Array.from({ length: SNAPSHOT_LIMITS.maxSvgTargets + 20 }, (_, i) => 100 + i)];
  const plan = sanitizePlan({ svg: svg as number[], topLayer: Array.from({ length: 20 }, (_, i) => i + 1) });
  assert.equal(plan.svg.length, SNAPSHOT_LIMITS.maxSvgTargets);
  assert.equal(plan.svg[0], 3);
  assert.equal(plan.svg[1], 100);
  assert.equal(plan.topLayer.length, SNAPSHOT_LIMITS.maxTopLayerTargets);
  assert.deepEqual(sanitizePlan({ svg: "x" as unknown as number[], topLayer: [] }), { svg: [], topLayer: [], select: [] });
  const many = sanitizePlan({ svg: [], topLayer: [], select: [5, 5, -2, ...Array.from({ length: 100 }, (_, i) => 200 + i)] });
  assert.equal(many.select.length, SNAPSHOT_LIMITS.maxSelectTargets);
  assert.deepEqual(many.select.slice(0, 2), [5, 200]);
});

test("runSnapshotHelper: resolveNode por objetivo en el mundo aislado + UNA callFunctionOn con huecos y grupo liberado", async () => {
  const ch = fakeChannel((c) => {
    if (c.method === "DOM.resolveNode") {
      if (c.params.backendNodeId === 11) return new CdpError("DOM.resolveNode", "No node with given id found");
      return { object: { type: "object", subtype: "node", objectId: `obj-${String(c.params.backendNodeId)}` } };
    }
    if (c.method === "Runtime.callFunctionOn") return { result: { type: "string", value: '{"v":1}' } };
    return {};
  });
  const out = await runSnapshotHelper(ch, target, { svg: [10, 11, 10], topLayer: [20] });
  assert.deepEqual(out, { json: '{"v":1}', resolved: 2, unresolved: 1 });
  const resolves = ch.calls.filter((c) => c.method === "DOM.resolveNode");
  assert.deepEqual(resolves.map((c) => c.params), [
    { backendNodeId: 10, executionContextId: 7, objectGroup: HELPER_OBJECT_GROUP },
    { backendNodeId: 11, executionContextId: 7, objectGroup: HELPER_OBJECT_GROUP },
    { backendNodeId: 20, executionContextId: 7, objectGroup: HELPER_OBJECT_GROUP },
  ]);
  assert.ok(!ch.calls.some((c) => c.method === "DOM.enable"), "sin DOM.enable");
  const calls = ch.calls.filter((c) => c.method === "Runtime.callFunctionOn" && !isDiscovery(c));
  assert.equal(calls.length, 1, "una sola llamada al ayudante");
  const args = calls[0]!.params.arguments as CdpParams[];
  assert.deepEqual(args.slice(1), [{ objectId: "obj-10" }, { value: null }, { objectId: "obj-20" }]);
  assert.deepEqual((args[0]!.value as CdpParams).svg, [10, 11]);
  // La búsqueda de la capa superior no dio un array: se usan los objetivos del plan, sin `topKnown`.
  assert.deepEqual((args[0]!.value as CdpParams).top, [20]);
  assert.equal((args[0]!.value as CdpParams).topKnown, false);
  assert.equal(calls[0]!.params.executionContextId, 7);
  assert.equal(calls[0]!.params.returnByValue, true);
  assert.equal(ch.calls.at(-1)!.method, "Runtime.releaseObjectGroup");
});

test("runSnapshotHelper: los desplegables del plan van por resolveNode detrás de SVG y capa superior", async () => {
  const ch = fakeChannel((c) => {
    if (c.method === "DOM.resolveNode") {
      if (c.params.backendNodeId === 41) return new CdpError("DOM.resolveNode", "No node with given id found");
      return { object: { objectId: `obj-${String(c.params.backendNodeId)}` } };
    }
    if (c.method === "Runtime.callFunctionOn") return { result: { type: "string", value: '{"v":1}' } };
    return {};
  });
  const out = await runSnapshotHelper(ch, target, { svg: [10], topLayer: [20], select: [40, 41, 40] });
  assert.deepEqual(out, { json: '{"v":1}', resolved: 3, unresolved: 1 });
  const call = ch.calls.filter((c) => c.method === "Runtime.callFunctionOn" && !isDiscovery(c))[0]!;
  const args = call.params.arguments as CdpParams[];
  assert.deepEqual(args.slice(1), [{ objectId: "obj-10" }, { objectId: "obj-20" }, { objectId: "obj-40" }, { value: null }]);
  assert.deepEqual((args[0]!.value as CdpParams).select, [40, 41]);
});

test("runSnapshotHelper: plan vacío llama igual (fuentes) y sin resolveNode", async () => {
  const ch = fakeChannel(() => ({ result: { value: '{"v":1}' } }));
  assert.equal((await runSnapshotHelper(ch, target, { svg: [], topLayer: [] })).json, '{"v":1}');
  assert.deepEqual(ch.calls.map((c) => c.method), ["Runtime.callFunctionOn", "Runtime.callFunctionOn", "Runtime.releaseObjectGroup"]);
  assert.ok(isDiscovery(ch.calls[0]!), "primero la capa superior");
});

test("runSnapshotHelper: la capa superior real (array por referencia → getProperties → describeNode) son los objetivos top", async () => {
  const ch = fakeChannel((c) => {
    if (c.method === "Runtime.callFunctionOn" && isDiscovery(c)) return { result: { type: "object", subtype: "array", objectId: "arr" } };
    if (c.method === "Runtime.getProperties") {
      assert.deepEqual(c.params, { objectId: "arr", ownProperties: true });
      return {
        result: [
          { name: "0", value: { type: "object", subtype: "node", objectId: "n0" } },
          { name: "1", value: { type: "object", subtype: "node", objectId: "n1" } },
          { name: "2", value: { type: "object", subtype: "node", objectId: "n2" } },
          { name: "3", value: { type: "string", value: "no es nodo" } },
          { name: "99", value: { type: "object", subtype: "node", objectId: "fuera" } },
          { name: "length", value: { type: "number", value: 4 } },
          { name: "__proto__", value: { type: "object", objectId: "proto" } },
        ],
      };
    }
    if (c.method === "DOM.describeNode") {
      if (c.params.objectId === "n1") return new CdpError("DOM.describeNode", "x");
      // n0 y n2 dan el mismo id: se usa una vez.
      return { node: { backendNodeId: 55 } };
    }
    if (c.method === "DOM.resolveNode") return { object: { objectId: `obj-${String(c.params.backendNodeId)}` } };
    if (c.method === "Runtime.callFunctionOn") return { result: { type: "string", value: '{"v":1}' } };
    return {};
  });
  const out = await runSnapshotHelper(ch, target, { svg: [10], topLayer: [20] });
  assert.deepEqual(out, { json: '{"v":1}', resolved: 2, unresolved: 0 });
  const disc = ch.calls.find(isDiscovery)!;
  assert.equal(disc.params.returnByValue, false);
  assert.equal(disc.params.objectGroup, HELPER_OBJECT_GROUP);
  assert.deepEqual(disc.params.arguments, [{ value: SNAPSHOT_LIMITS.maxTopLayerTargets }, { value: 100_000 }]);
  assert.deepEqual(ch.calls.filter((c) => c.method === "DOM.describeNode").map((c) => c.params.objectId), ["n0", "n1", "n2"], "solo índices < tope y nodos");
  assert.deepEqual(ch.calls.filter((c) => c.method === "DOM.resolveNode").map((c) => c.params.backendNodeId), [10], "el plan de la capa superior ya no se resuelve");
  const call = ch.calls.find((c) => c.method === "Runtime.callFunctionOn" && !isDiscovery(c))!;
  const args = call.params.arguments as CdpParams[];
  assert.deepEqual((args[0]!.value as CdpParams).top, [55], "ids válidos sin repetir");
  assert.equal((args[0]!.value as CdpParams).topKnown, true);
  assert.deepEqual(args.slice(1), [{ objectId: "obj-10" }, { objectId: "n0" }]);
  assert.equal(ch.calls.at(-1)!.method, "Runtime.releaseObjectGroup");
});

test("runSnapshotHelper: un error de CDP o una excepción en la búsqueda de la capa superior no es reserva (usa el plan)", async () => {
  for (const fail of [new CdpError("Runtime.callFunctionOn", "x"), { exceptionDetails: { text: "x" }, result: {} }, { result: { type: "object", subtype: "node", objectId: "x" } }] as Reply[]) {
    const ch = fakeChannel((c) => {
      if (c.method === "Runtime.callFunctionOn" && isDiscovery(c)) return fail;
      if (c.method === "DOM.resolveNode") return { object: { objectId: "o20" } };
      if (c.method === "Runtime.callFunctionOn") return { result: { type: "string", value: '{"v":1}' } };
      return {};
    });
    assert.equal((await runSnapshotHelper(ch, target, { svg: [], topLayer: [20] })).json, '{"v":1}');
    const call = ch.calls.find((c) => c.method === "Runtime.callFunctionOn" && !isDiscovery(c))!;
    assert.equal(((call.params.arguments as CdpParams[])[0]!.value as CdpParams).topKnown, false);
    assert.deepEqual((call.params.arguments as CdpParams[]).slice(1), [{ objectId: "o20" }]);
  }
});

test("runSnapshotHelper: excepción o no cadena → contract; > 4 MB → tooBig; CdpError → cdpError; siempre libera", async () => {
  const mk = (reply: Reply) =>
    fakeChannel((c) => (c.method === "Runtime.callFunctionOn" ? reply : c.method === "DOM.resolveNode" ? { object: { objectId: "o" } } : {}));
  const cases: [Reply, string][] = [
    [{ exceptionDetails: { text: "x" }, result: {} }, "contract"],
    [{ result: { value: 3 } }, "contract"],
    [{ result: { value: "x".repeat(SNAPSHOT_LIMITS.maxHelperChars + 1) } }, "tooBig"],
    [new CdpError("Runtime.callFunctionOn", "x"), "cdpError"],
  ];
  for (const [reply, r] of cases) {
    const ch = mk(reply);
    await assert.rejects(runSnapshotHelper(ch, target, { svg: [1], topLayer: [] }), reason(r));
    assert.equal(ch.calls.at(-1)!.method, "Runtime.releaseObjectGroup");
  }
  const closed = mk(new CdpClosedError("closed", "x"));
  await assert.rejects(runSnapshotHelper(closed, target, { svg: [1], topLayer: [] }), CdpClosedError);
  assert.ok(!closed.calls.some((c) => c.method === "Runtime.terminateExecution"), "un error de CDP o canal roto no corta nada");
});

const never = () => new Promise<never>(() => {});

test("runSnapshotHelper colgado: su propio reloj → cdpError y se corta en la pestaña antes de volver", async () => {
  const ch = fakeChannel((c) => (c.method === "Runtime.callFunctionOn" ? never() : {}));
  const t0 = performance.now();
  await assert.rejects(runSnapshotHelper(ch, target, { svg: [], topLayer: [] }, 30), reason("cdpError"));
  assert.ok(performance.now() - t0 < 30 + INTERRUPT_STEP_MS, "no espera al segundo paso si el corte responde");
  const methods = ch.calls.map((c) => c.method);
  assert.deepEqual(methods, ["Runtime.callFunctionOn", "Runtime.terminateExecution", "Runtime.releaseObjectGroup"]);
  assert.equal(ch.calls[1]!.sessionId, "S1");
  assert.equal(HELPER_TIMEOUT_MS, 5000, "el mismo tiempo que v1 (extractMs)");
});

test("runSnapshotHelper: DOM.resolveNode comparte el reloj; vencido durante la resolución, la llamada final no sale (#8)", async () => {
  // Resolución lenta (60 ms) con un plazo de 10 ms: antes la llamada del ayudante salía igual hacia los 62 ms.
  const ch = fakeChannel(async (c) => {
    if (isDiscovery(c)) return { exceptionDetails: { text: "x" } };
    if (c.method === "DOM.resolveNode") {
      await new Promise((r) => setTimeout(r, 60));
      return { object: { objectId: `o${String(c.params.backendNodeId)}` } };
    }
    if (c.method === "Runtime.callFunctionOn") return { result: { value: "{}" } };
    return {};
  });
  const t0 = performance.now();
  await assert.rejects(runSnapshotHelper(ch, target, { svg: [10], topLayer: [], select: [] }, 10), reason("cdpError"));
  assert.ok(performance.now() - t0 < 50, "vuelve con el reloj, sin esperar a la resolución");
  await new Promise((r) => setTimeout(r, 80));
  const helperCalls = ch.calls.filter((c) => c.method === "Runtime.callFunctionOn" && !isDiscovery(c));
  assert.equal(helperCalls.length, 0, "la llamada final no se envía después del plazo");
  assert.equal(ch.calls.filter((c) => c.method === "Runtime.terminateExecution").length, 0, "no había JavaScript que cortar");
  assert.ok(ch.calls.some((c) => c.method === "Runtime.releaseObjectGroup" && c.params.objectGroup === HELPER_OBJECT_GROUP), "grupo liberado");
});

test("runSnapshotHelper: si el corte no responde (el ayudante ya había terminado), se consume con una evaluación vacía", async () => {
  // El corte queda pendiente hasta que corre la siguiente evaluación (la de relleno), como en Chrome.
  let release: (() => void) | undefined;
  const stop = new Promise<CdpParams>((r) => (release = () => r({})));
  const ch = fakeChannel((c) => {
    if (c.method === "Runtime.callFunctionOn") return never();
    if (c.method === "Runtime.terminateExecution") return stop;
    if (c.method === "Runtime.evaluate") {
      release!();
      return { exceptionDetails: { text: "terminated" } };
    }
    return {};
  });
  await assert.rejects(runSnapshotHelper(ch, target, { svg: [], topLayer: [] }, 10), reason("cdpError"));
  const evaluate = ch.calls.find((c) => c.method === "Runtime.evaluate");
  assert.ok(evaluate, "evaluación de relleno");
  assert.equal(evaluate.params.contextId, 7, "en el mundo aislado");
  assert.equal(evaluate.params.expression, "0");
});

test("runSnapshotHelper: presupuesto de v2 agotado → corta con sendCleanup (fuera del presupuesto)", async () => {
  const budget = new SnapshotCaptureError("cdpError", "v2: tiempo agotado");
  const cleanup: string[] = [];
  const base = fakeChannel((c) => (c.method === "Runtime.callFunctionOn" ? budget : budget));
  const ch = { ...base, sendCleanup: async (method: string) => (cleanup.push(method), {}) };
  await assert.rejects(runSnapshotHelper(ch, target, { svg: [], topLayer: [] }), (e: unknown) => e === budget);
  assert.deepEqual(cleanup, ["Runtime.terminateExecution"]);
});

// ─── DOM falso que registra escrituras ───────────────────────────────────────────────────────────────────────────

const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";
/** Objetos que no son de la página (la copia inerte y sus nodos): se pueden escribir. */
const FREE = Symbol("libre");
/** Métodos que cambian la página (o su estado visible) si se llaman sobre un objeto de la página. */
const MUTATORS = new Set([
  "setAttribute", "removeAttribute", "toggleAttribute", "setAttributeNS", "removeAttributeNS", "appendChild", "removeChild",
  "insertBefore", "replaceChild", "replaceWith", "remove", "append", "prepend", "before", "after", "scrollTo", "scroll",
  "scrollBy", "scrollIntoView", "focus", "blur", "click", "showModal", "show", "close", "showPopover", "hidePopover",
  "togglePopover", "setProperty", "removeProperty", "insertRule", "deleteRule", "replace", "replaceSync", "attachShadow",
  "requestFullscreen", "setSelectionRange", "select", "submit", "reset", "dispatchEvent", "normalize", "importNode",
]);

class El {
  readonly nodeType = 1;
  readonly attrs = new Map<string, string>();
  children: El[] = [];
  parent: El | null = null;
  shadowRoot: { firstElementChild: El | null } | null = null;
  [FREE]?: true;
  constructor(
    readonly localName: string,
    readonly namespaceURI: string,
    readonly computed: Record<string, string> = {},
    readonly pseudo: Record<string, Record<string, string>> = {},
    readonly states: string[] = [],
  ) {}
  add(...kids: El[]): this {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
    return this;
  }
  appendChild(k: El): El {
    this.add(k);
    return k;
  }
  getRootNode(): El {
    return this.parent?.getRootNode() ?? this;
  }
  get firstElementChild(): El | null {
    return this.children[0] ?? null;
  }
  get nextElementSibling(): El | null {
    const sibs = this.parent?.children ?? [];
    return sibs[sibs.indexOf(this) + 1] ?? null;
  }
  querySelectorAll(_sel: string): El[] {
    const out: El[] = [];
    const walk = (e: El) => e.children.forEach((c) => (out.push(c), walk(c)));
    walk(this);
    return out;
  }
  getAttribute(n: string): string | null {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string): void {
    this.attrs.set(n, String(v));
  }
  removeAttribute(n: string): void {
    this.attrs.delete(n);
  }
  hasAttribute(n: string): boolean {
    return this.attrs.has(n);
  }
  get parentElement(): El | null {
    return this.parent;
  }
  getAttributeNames(): string[] {
    return [...this.attrs.keys()];
  }
  get childNodes(): El[] {
    return this.children;
  }
  removeChild(k: El): void {
    this.children = this.children.filter((c) => c !== k);
    k.parent = null;
  }
  remove(): void {
    this.parent?.removeChild(this);
  }
  matches(sel: string): boolean {
    if (sel === ":popover-open" && this.states.includes("sin-popover")) throw new Error("SyntaxError");
    return this.states.includes(sel);
  }
  getBoundingClientRect() {
    return { width: 99, height: 99, left: 0, top: 0 };
  }
}

function copyOf(e: El, deep: boolean): El {
  const c = new El(e.localName, e.namespaceURI, e.computed);
  c[FREE] = true;
  for (const [k, v] of e.attrs) c.attrs.set(k, v);
  if (deep) for (const k of e.children) c.add(copyOf(k, true));
  return c;
}

function serialize(e: El): string {
  const attrs = [...e.attrs].map(([k, v]) => ` ${k}="${v}"`).join("");
  return `<${e.localName}${attrs}>${e.children.map(serialize).join("")}</${e.localName}>`;
}

/** Envuelve un objeto de la página: cualquier escritura o llamada a un método que muta queda en `writes`. */
function guardFactory(writes: string[]) {
  const raw = new WeakMap<object, object>();
  const cache = new WeakMap<object, object>();
  const unwrap = (v: unknown): unknown => (typeof v === "object" && v !== null && raw.has(v) ? raw.get(v) : v);
  const guard = <T>(v: T, path: string): T => {
    if (typeof v !== "object" || v === null || (v as { [FREE]?: true })[FREE]) return v;
    const hit = cache.get(v);
    if (hit) return hit as T;
    const p = new Proxy(v, {
      get(t, prop, _r) {
        const val = Reflect.get(t, prop, t) as unknown;
        const name = String(prop);
        if (typeof val === "function") {
          return (...args: unknown[]) => {
            if (MUTATORS.has(name) && name !== "importNode") return void writes.push(`${path}.${name}()`);
            return guard((val as (...a: unknown[]) => unknown).apply(t, args.map(unwrap)), `${path}.${name}()`);
          };
        }
        return guard(val, `${path}.${name}`);
      },
      set(_t, prop) {
        writes.push(`${path}.${String(prop)} =`);
        return true;
      },
      defineProperty(_t, prop) {
        writes.push(`${path}.${String(prop)} (define)`);
        return true;
      },
      deleteProperty(_t, prop) {
        writes.push(`delete ${path}.${String(prop)}`);
        return true;
      },
    });
    raw.set(p, v);
    cache.set(v, p);
    return p as T;
  };
  return { guard, unwrap };
}

interface FakePage {
  writes: string[];
  context: vm.Context;
  svg: El;
  bigSvg: El;
  modal: El;
  plainDialog: El;
  popover: El;
  html: El;
}

function fakePage(): FakePage {
  const writes: string[] = [];
  const { guard, unwrap } = guardFactory(writes);
  const paint = { fill: "rgb(255, 0, 0)", stroke: "none", strokeWidth: "1px", opacity: "1", color: "rgb(0, 0, 0)", width: "24px", height: "12.346px" };
  const svg = new El("svg", SVG_NS, paint).add(new El("circle", SVG_NS, { ...paint, opacity: "0.5" }), new El("path", SVG_NS, paint));
  svg.attrs.set("class", "icono");
  svg.attrs.set("style", "fill: currentColor");
  svg.children[0]!.attrs.set("class", "c");
  const bigSvg = new El("svg", SVG_NS, paint).add(...Array.from({ length: 5000 }, () => new El("path", SVG_NS, paint)));
  const modal = new El("dialog", HTML_NS, {}, { "::backdrop": { backgroundColor: "rgba(0, 0, 0, 0.4)" } }, [":modal"]);
  const plainDialog = new El("dialog", HTML_NS, {}, { "::backdrop": { backgroundColor: "rgba(9, 9, 9, 1)" } });
  const popover = new El("div", HTML_NS, {}, { "::backdrop": { backgroundColor: "transparent" } }, [":popover-open", "sin-popover-no"]);
  const host = new El("x-card", HTML_NS);
  host.shadowRoot = { firstElementChild: null };
  const shadowKids = [new El("div", HTML_NS), new El("span", HTML_NS)];
  const shadowFrag = new El("#fragment", HTML_NS).add(...shadowKids);
  host.shadowRoot.firstElementChild = shadowFrag.children[0]!;
  const img = new El("img", HTML_NS);
  img.attrs.set("loading", "lazy");
  Object.assign(img, { loading: "lazy" });
  const body = new El("body", HTML_NS).add(svg, bigSvg, modal, plainDialog, popover, host, img);
  const html = new El("html", HTML_NS).add(new El("head", HTML_NS), body);

  const rule = (cssText: string) => ({ type: 5, cssText });
  const sheets = [
    { href: null, cssRules: [rule("@font-face { font-family: A; src: url(a.woff2); }"), { type: 1, cssText: "p {}" }, { type: 4, cssText: "@media", cssRules: [rule("@font-face { font-family: B; src: url(b.woff2); }")] }] },
    {
      href: "https://otro.example/x.css",
      get cssRules(): never {
        throw new Error("SecurityError");
      },
    },
    { href: "https://pagina.example/f.css", cssRules: [rule("@font-face { font-family: C; src: url(c.woff2); }")] },
  ];
  const inert = {
    [FREE]: true as const,
    importNode: (node: unknown, deep: boolean) => copyOf(unwrap(node) as El, deep),
  };
  const document = {
    documentElement: html,
    body,
    baseURI: "https://pagina.example/",
    styleSheets: sheets,
    adoptedStyleSheets: [{ href: null, cssRules: [rule("@font-face { font-family: D; src: url(d.woff2); }")] }],
    implementation: { createDocument: () => inert },
    querySelectorAll: (sel: string) => (sel === "img" ? [img] : []),
    querySelector: () => modal,
  };
  const page = guard(document, "document");
  const getComputedStyle = (el: unknown, pseudoEl?: string) => {
    const e = unwrap(el) as El;
    const values = pseudoEl ? (e.pseudo[pseudoEl] ?? {}) : e.computed;
    return guard({ ...values, getPropertyValue: (key: string) => values[key] ?? "" }, `style(${e.localName}${pseudoEl ?? ""})`);
  };
  const window = guard({ scrollTo: () => {}, innerWidth: 800, scrollY: 0 }, "window");
  class XMLSerializer {
    serializeToString(n: El) {
      return serialize(n);
    }
  }
  const context = vm.createContext({ document: page, window, getComputedStyle, XMLSerializer, scrollTo: () => void writes.push("scrollTo()") });
  return { writes, context, svg: guard(svg, "svg"), bigSvg: guard(bigSvg, "bigSvg"), modal: guard(modal, "modal"), plainDialog: guard(plainDialog, "dialog"), popover: guard(popover, "popover"), html };
}

/** Ejecuta la declaración inyectada en un contexto aislado: si el código usara algo de fuera, fallaría aquí. */
function runHelper(page: FakePage, opts: ReturnType<typeof snapshotHelperOptions>, nodes: unknown[]): SnapshotHelperOutput {
  const fn = vm.runInContext(`(${helperDeclaration()})`, page.context) as (...a: unknown[]) => unknown;
  const out = fn(opts, ...nodes);
  assert.equal(typeof out, "string");
  return JSON.parse(out as string) as SnapshotHelperOutput;
}

test("DOM falso: detecta escrituras (control con el eagerImages de v1, que sí muta)", () => {
  const page = fakePage();
  vm.runInContext(eagerExpression(), page.context);
  assert.ok(page.writes.some((w) => w.includes("loading =")), `esperaba una escritura de loading: ${page.writes.join(", ")}`);
});

test("ayudante: SVG sobre copia inerte, ::backdrop de la capa superior, @font-face; nunca escribe en la página", () => {
  const page = fakePage();
  const opts = snapshotHelperOptions({ svg: [10, 11, 12], topLayer: [20, 21, 22, 23] });
  const out = runHelper(page, opts, [page.svg, page.bigSvg, null, page.modal, page.plainDialog, page.popover, page.svg]);
  assert.deepEqual(page.writes, [], "ni un setter ni un método que mute sobre la página");

  assert.equal(out.v, 1);
  assert.equal(out.svg.length, 1, "el SVG enorme (5001 elementos) se omite; el hueco cuenta como ausente");
  const svg = out.svg[0]!;
  assert.equal(svg.id, 10);
  assert.equal(svg.w, 24);
  assert.equal(svg.h, 12.35, "tamaño de la caja CSS sin girar, a 2 decimales");
  assert.match(svg.xml, /^<svg /);
  assert.match(svg.xml, /fill="rgb\(255, 0, 0\)"/);
  assert.match(svg.xml, /opacity="0.5"/);
  assert.match(svg.xml, /width="24" height="12.35" xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.ok(!/class=|style=/.test(svg.xml), "la copia no lleva clases ni estilos en línea");
  // El original de la página no cambió.
  const original = page.svg as unknown as El;
  assert.equal(original.getAttribute("class"), "icono");
  assert.equal(original.getAttribute("fill"), null);

  assert.deepEqual(out.backdrop, [
    { id: 20, color: "rgba(0, 0, 0, 0.4)" },
    { id: 22, color: "transparent" },
  ], "solo los que están en la capa superior (modal o popover abierto)");
  assert.deepEqual(out.top, [20, 22], "en la capa superior, aunque su fondo sea transparente");

  assert.deepEqual(out.faces.map((f) => f.css), [
    "@font-face { font-family: A; src: url(a.woff2); }",
    "@font-face { font-family: B; src: url(b.woff2); }",
    "@font-face { font-family: C; src: url(c.woff2); }",
    "@font-face { font-family: D; src: url(d.woff2); }",
  ]);
  assert.deepEqual(out.faces.map((f) => f.base), ["https://pagina.example/", "https://pagina.example/", "https://pagina.example/f.css", "https://pagina.example/"]);
  // null en SVG + un SVG pasado como objetivo de capa superior no es «ausente» (es un elemento) ni entra en backdrop.
  assert.equal(out.missing, 1);
});

test("ayudante: topes de @font-face (025) y de caracteres de SVG", () => {
  const page = fakePage();
  const opts = { ...snapshotHelperOptions({ svg: [10], topLayer: [] }), maxFaceRules: 2, maxSvgChars: 50 };
  const out = runHelper(page, opts, [page.svg]);
  assert.equal(out.faces.length, 2);
  assert.equal(out.svg.length, 0, "un SVG de más de maxSvgChars no sale");
  const short = runHelper(page, { ...snapshotHelperOptions({ svg: [], topLayer: [] }), maxFaceChars: 60 }, []);
  assert.equal(short.faces.length, 1, "los caracteres de reglas se cobran con tope");
  assert.deepEqual(page.writes, []);
  // Los topes por defecto son los de la 025 y caben en el tope de la respuesta.
  const d = snapshotHelperOptions({ svg: [], topLayer: [] });
  assert.equal(d.maxFaceRules, FONT_CAPTURE_LIMITS.maxPageRules);
  assert.equal(d.maxFaceChars, FONT_CAPTURE_LIMITS.maxPageRuleChars);
  assert.ok(d.maxSvgTotalChars + d.maxFaceChars < SNAPSHOT_LIMITS.maxHelperChars);
});

test("ayudante: etiqueta de cada desplegable por identidad, leída con su estilo en la misma llamada; nunca escribe", () => {
  const page = fakePage();
  const SEC = "-webkit-text-security";
  // Estilo computado con `getPropertyValue` (lo que usa el ayudante para `-webkit-text-security`).
  const css = (v: Record<string, string> = {}) => ({ ...v, getPropertyValue: (k: string) => v[k] ?? "" }) as unknown as Record<string, string>;
  const option = (text: string, style: Record<string, string> = {}) => Object.assign(new El("option", HTML_NS, css(style)), { textContent: text });
  const select = (options: El[], selectedIndex: number, style: Record<string, string> = {}) => {
    const el = new El("select", HTML_NS, css(style)).add(...options);
    return Object.assign(el, { options, selectedIndex });
  };
  const { guard } = guardFactory(page.writes);
  // 1: protegido por la opción elegida; 2: público (con espacios y saltos); 3: protegido por el select;
  // 4: la página cambió la selección (antes pública) a una protegida; 5: contenido propio protegido; 6: no es select.
  const secret = select([option("Pública"), option("CANARIO-066-OPCION", { [SEC]: "disc" })], 1);
  const pub = select([option("  Hola\n mundo ")], 0);
  const own = select([option("CANARIO-066-SELECT")], 0, { [SEC]: "circle" });
  const changed = select([option("Antes"), option("CANARIO-066-DESPUES", { [SEC]: "square" })], 1);
  const inner = option("x");
  inner.add(new El("b", HTML_NS, css({ [SEC]: "disc" })));
  const rich = select([inner], 0);
  const opts = snapshotHelperOptions({ svg: [], topLayer: [], select: [31, 32, 33, 34, 35, 36, 37] });
  const nodes = [secret, pub, own, changed, rich, new El("div", HTML_NS), null].map((n, i) => (n ? guard(n, `select${i}`) : null));
  const out = runHelper(page, opts, nodes);
  assert.deepEqual(page.writes, [], "solo lee");
  assert.deepEqual(out.select, [
    { id: 31, text: "*", secret: true },
    { id: 32, text: "Hola mundo", secret: false },
    { id: 33, text: "*", secret: true },
    { id: 34, text: "*", secret: true },
    { id: 35, text: "*", secret: true },
  ]);
  assert.equal(out.missing, 2, "un no-select y un hueco no tienen entrada");
  assert.doesNotMatch(JSON.stringify(out), /CANARIO-066/);
  assert.equal("optionSecret" in out, false, "ya no hay un permiso global para toda la página");
});

test("sondeo en el DOM falso: total con sombras abiertas; comparable como v1; corta en max + 1 y no escribe", () => {
  const page = fakePage();
  // Array de otro contexto (vm): se copia para compararlo con deepEqual estricto.
  const count = (max: number) => Array.from(vm.runInContext(countExpression(max), page.context) as number[]);
  // Total: html, head, body, svg(+2), bigSvg(+5000), 2 dialog, popover, x-card(+2 en sombra), img.
  const all = 1 + 1 + 1 + 3 + 5001 + 2 + 1 + 1 + 2 + 1;
  // Comparable (lo que recorre v1): body, los dos svg como hojas (sin sus 5002 hijos), 2 dialog, popover, x-card
  // (sin su sombra), img. Sin html ni head.
  const comparable = 1 + 2 + 2 + 1 + 1 + 1;
  assert.deepEqual(count(100_000), [all, comparable]);
  assert.deepEqual(count(5), [6, 6]);
  assert.deepEqual(page.writes, []);
});

test("sondeo comparable: sin script/style/template/noscript ni su contenido, sin entrar en campos", () => {
  const page = fakePage();
  const body = page.html.children[1]!;
  const script = new El("script", HTML_NS);
  const template = new El("template", HTML_NS).add(new El("div", HTML_NS), new El("div", HTML_NS));
  const noscript = new El("noscript", HTML_NS).add(new El("img", HTML_NS));
  const style = new El("style", HTML_NS);
  const select = new El("select", HTML_NS).add(new El("option", HTML_NS), new El("option", HTML_NS));
  const list = new El("ul", HTML_NS).add(new El("li", HTML_NS), new El("li", HTML_NS));
  body.add(script, template, noscript, style, select, list);
  const [all, comparable] = vm.runInContext(countExpression(100_000), page.context) as [number, number];
  // Total: los 13 nuevos (script, template+2, noscript+1, style, select+2, ul+2).
  assert.equal(all, 1 + 1 + 1 + 3 + 5001 + 2 + 1 + 1 + 2 + 1 + 13);
  // Comparable: + select (hoja) + ul + 2 li.
  assert.equal(comparable, 8 + 4);
});

test("selectorDeclaration es autocontenida y devuelve null con un selector inválido", () => {
  const ctx = vm.createContext({
    document: {
      querySelector: (s: string) => {
        if (s === "((") throw new Error("SyntaxError");
        return { nodeType: 1 };
      },
    },
  });
  const fn = vm.runInContext(`(${selectorDeclaration()})`, ctx) as (s: unknown) => unknown;
  assert.equal(fn("(("), null);
  assert.deepEqual(fn("#a"), { nodeType: 1 });
  assert.equal(fn(42), null);
});

// ─── Humo con Chrome real (opcional) ─────────────────────────────────────────────────────────────────────────────

const chromePath = process.env.CHROME_PATH;
const hasChrome = (() => {
  try {
    return !!chromePath && statSync(chromePath).isFile();
  } catch {
    return false;
  }
})();

test("humo con Chrome real: crudo sin rawFallback, objetivos sin DOM.enable y la página no cambia", { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 }, async () => {
  const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 800, height: 600 } });
  const cdp = createRawCdp(chrome.input, chrome.output);
  const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null ? (v as CdpParams) : {});
  try {
    const infos = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
    const targetId = String(rec(infos.find((t) => rec(t).type === "page")).targetId);
    const sessionId = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    prepareSnapshotSession(cdp, sessionId);
    const s = (m: string, p: CdpParams = {}) => cdp.send(m, p, sessionId);
    await s("Page.enable");
    const frameId = String(rec(rec((await s("Page.getFrameTree")).frameTree).frame).id);
    const html = `<!doctype html><html><head><style>@font-face{font-family:Propia;src:url(data:font/woff2;base64,AAAA)}@media all{@font-face{font-family:Otra;src:url(data:font/woff2;base64,AAAA)}}</style></head><body>
      <svg class="i" width="20" height="10" style="transform:rotate(30deg)"><circle cx="5" cy="5" r="4" class="c"/></svg>
      <dialog id="d" style="position:absolute">hola</dialog><img loading="lazy" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      <script>document.getElementById("d").showModal(); window.__muts = 0; new MutationObserver((m) => (window.__muts += m.length)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });</script></body></html>`;
    await s("Page.setDocumentContent", { frameId, html });
    const world = await s("Page.createIsolatedWorld", { frameId, worldName: "jav-prueba", grantUniveralAccess: false });
    const t = { sessionId, contextId: Number(world.executionContextId) };
    const before = String(rec((await s("Runtime.evaluate", { expression: "document.documentElement.outerHTML", returnByValue: true })).result).value);

    const probed = await probeElements(cdp, t);
    assert.ok(probed.elements >= 6);
    // Comparable (como v1): body, svg (hoja), dialog, img; sin html/head/style/script ni el circle del svg.
    assert.equal(probed.comparable, 4);
    const bytes = await captureSnapshotBytes(cdp, sessionId);
    assert.deepEqual(cdp.rawStats(), { raw: 1, rawFallback: 0 }, "Chrome pone id primero y sessionId al final");
    const snap = JSON.parse(new TextDecoder().decode(bytes)) as { documents: { nodes: { nodeName: number[]; backendNodeId: number[] } }[]; strings: string[] };
    const nodes = snap.documents[0]!.nodes;
    const idOf = (name: string) => nodes.backendNodeId[nodes.nodeName.findIndex((i) => snap.strings[i] === name)]!;
    assert.equal(await selectorBackendNodeId(cdp, t, "#d"), idOf("DIALOG"));
    const helper = await runSnapshotHelper(cdp, t, { svg: [idOf("svg")], topLayer: [idOf("DIALOG")] });
    assert.equal(helper.unresolved, 0);
    const out = JSON.parse(helper.json) as SnapshotHelperOutput;
    assert.equal(out.svg[0]?.id, idOf("svg"));
    assert.equal(out.svg[0]?.w, 20, "caja sin girar aunque tenga rotate()");
    assert.ok(!out.svg[0]!.xml.includes('class="'));
    assert.equal(out.backdrop[0]?.id, idOf("DIALOG"));
    // Modal con `position: absolute` del autor (sigue en la capa superior): la heurística del plan no lo ve, el
    // ayudante lo enumera (`topKnown`) y el decodificador recompone y lo sube al final de la raíz con su fondo.
    assert.deepEqual(out.top, [idOf("DIALOG")]);
    assert.equal(out.topKnown, true);
    const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 } });
    assert.deepEqual(planned.plan.topLayer, []);
    const full = await runSnapshotHelper(cdp, t, planned.plan);
    const root = parseWebTree(finishDecode(planned, full.json)).root;
    assert.equal(root.k, "box");
    const tail = root.k === "box" ? root.children.slice(-2) : [];
    assert.deepEqual(tail.map((c) => (c.k === "box" ? `${c.tag}:${c.abs === true}` : c.k)), ["backdrop:true", "dialog:true"]);
    assert.equal(out.faces.length, 2);

    await s("Runtime.evaluate", { expression: "new Promise((r) => setTimeout(r, 20))", awaitPromise: true });
    const after = String(rec((await s("Runtime.evaluate", { expression: "document.documentElement.outerHTML", returnByValue: true })).result).value);
    const muts = rec((await s("Runtime.evaluate", { expression: "window.__muts", returnByValue: true })).result).value;
    assert.equal(muts, 0, "ninguna mutación del DOM");
    assert.equal(after, before);
  } finally {
    cdp.close();
    await chrome.kill();
  }
});
