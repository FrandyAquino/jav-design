// QA de la vista integrada. La referencia sale del DOM fuente, antes de la captura.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { walk } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { parseCaptureReadiness } from "../../src/core/editorProtocol.ts";
import { WEB_DEVICES } from "../../src/core/web/devices.ts";
import { PAGE_DECISION_MS, PAGE_PREPARE, readPageCoverage, type PagePartialReason, type PageProposal } from "../../src/core/web/pageCoverage.ts";

type Message = Record<string, unknown>;
type Mode = "lazy" | "panes" | "virtual" | "infinite";
type Page = { eval<T>(expression: string): Promise<T>; close(): void };
interface Source {
  width: number;
  height: number;
  documentHeight: number;
  scroll: [number, number];
  panes: { id: string; scroll: [number, number]; width: number; client: number; extent: number }[];
  focus: string;
  selection: [number, number, string];
  scrollStyles: [string, string][];
  loading: string | null;
  hydrated: string[];
  maxScroll: number;
  growth: number;
  materialized: number;
  scrollPositions: [string, number][];
  rows: { id: string; top: number; height: number }[];
}
interface Context {
  fixture: string;
  origin: string;
  send(message: Message): Promise<{ ref: string }>;
  reply(type: string, ref: string, timeoutMs?: number): Promise<{ m: Message }>;
  lastState(): Promise<Message | undefined>;
  openPage(url: string): Promise<Page>;
}

async function waitFor<T>(label: string, read: () => Promise<T | false>, timeoutMs = 12_000): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const result = await read();
    if (result !== false) return result;
    await delay(25);
  }
  throw new Error("Tiempo agotado: " + label);
}

const readSource = (page: Page) => page.eval<Source>("window.m4Partial.read()");
const startAt = (page: Page, offset: number) => page.eval<Source>(`window.m4Partial.start(${offset})`);

function assertRestored(before: Source, after: Source) {
  assert.deepEqual(after.scroll, before.scroll, "offset del documento");
  assert.deepEqual(after.panes.map(({ id, scroll }) => [id, scroll]), before.panes.map(({ id, scroll }) => [id, scroll]), "offsets de los paneles");
  assert.equal(after.focus, before.focus, "foco de la página fuente");
  assert.deepEqual(after.selection, before.selection, "selección de texto de la página fuente");
  assert.deepEqual(after.scrollStyles, before.scrollStyles, "estilos de scroll y prioridad");
  assert.equal(after.loading, before.loading, "atributo loading del recurso nativo");
}

function assertBoundedTraversal(before: Source, after: Source) {
  assert.ok(after.maxScroll > before.scroll[1], "la preparación debe visitar contenido después del offset inicial");
  const positions = after.scrollPositions.filter(([id]) => id === "").map(([, top]) => top);
  const lastDeparture = positions.findLastIndex((top) => top !== before.scroll[1]);
  assert.ok(lastDeparture >= 0);
  const traversal = [before.scroll[1], ...positions.slice(0, lastDeparture + 1)];
  assert.ok(positions.length <= PAGE_PREPARE.maxSteps + 1, JSON.stringify(positions));
  for (let index = 1; index < traversal.length; index++) {
    assert.ok(Math.abs(traversal[index] - traversal[index - 1]) <= before.height + 2, JSON.stringify(traversal));
  }
  assert.ok(after.maxScroll <= PAGE_PREPARE.maxHeight, JSON.stringify(positions));
}

async function inspectVirtualSource(page: Page) {
  const strips = [await startAt(page, 216), await startAt(page, 1872)];
  const [first, later] = strips;
  assert.equal(first.rows.length, 12);
  assert.equal(later.rows.length, first.rows.length, "la misma cantidad de nodos sirve para diferentes filas");
  assert.ok(first.rows.every(({ id }) => !later.rows.some(row => row.id === id)));
  const logicalTop = first.rows[0].top + first.scroll[1] - Number(first.rows[0].id) * 72;
  for (const { rows, scroll } of strips) {
    for (const { id, top, height } of rows) {
      assert.equal(height, 72);
      assert.ok(Math.abs(top + scroll[1] - logicalTop - Number(id) * 72) <= 2);
    }
  }
  return strips.map(({ scroll, rows }) => ({ offset: scroll[1], firstRow: rows[0].id, lastRow: rows.at(-1)!.id }));
}

function layerText(nodes: JavNode[]) {
  const texts: string[] = [];
  walk(nodes, (node) => { if (node.type === "text") texts.push(node.text ?? ""); });
  return texts;
}

function assertOnce(texts: string[], label: string) {
  assert.equal(texts.filter((text) => text.includes(label)).length, 1, label);
}

function assertCoverage(raw: unknown, reason: PagePartialReason) {
  const coverage = readPageCoverage(raw);
  assert.ok(coverage && coverage.reasons.includes(reason), reason + " · " + JSON.stringify(raw));
  return coverage;
}

export async function checkFullPagePartial({ fixture, origin, send, reply, lastState, openPage }: Context) {
  async function command(body: Message, response: string) {
    return (await reply(response, (await send(body)).ref)).m;
  }
  async function readNodes(depth: number, ids?: string[]) {
    const res = await fetch(origin + "/api/rpc", {
      method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
      body: JSON.stringify({ method: "getNodes", params: { depth, ids } }),
      signal: AbortSignal.timeout(5000),
    });
    assert.ok(res.ok);
    const body = await res.json() as { result: { nodes: JavNode[] } };
    return body.result.nodes;
  }
  const rootIds = async () => (await readNodes(0)).map(({ id }) => id);
  // La misma conexión ya ha enviado tomas desde la barra real.
  let operationSeq = Date.now();
  let visit = 0;
  async function withSource<T>(mode: Mode, run: (page: Page, generation: number) => Promise<T>) {
    const previous = parseCaptureReadiness((await lastState())?.readiness)?.generation ?? -1;
    const url = fixture + "/m4-partial.html?mode=" + mode + "&visit=" + ++visit;
    assert.equal((await command({ type: "capture:navigate", url }, "capture:navigated")).ok, true);
    const page = await openPage(url);
    try {
      const readiness = await waitFor("documento fuente preparado", async () => {
        const state = parseCaptureReadiness((await lastState())?.readiness);
        return state && state.generation > previous && state.usable && (state.phase === "ready" || state.phase === "partial") &&
          await page.eval<boolean>("!!window.m4Partial") ? state : false;
      });
      return await run(page, readiness.generation);
    } finally {
      page.close();
    }
  }
  const begin = (expectedGeneration: number, extra: Message = {}) => send({
    type: "capture:take", region: "page", componentize: false, delayMs: 0,
    expectedGeneration, operationId: randomUUID(), operationSeq: ++operationSeq, ...extra,
  });
  const done = async (ref: string) => (await reply("capture:done", ref, 35_000)).m;
  const cancel = async (ref: string) => send({ type: "capture:cancel", ref });
  async function propose(ref: string, reason: PagePartialReason): Promise<PageProposal> {
    const result = await done(ref);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.id, undefined, "la propuesta aún no tiene una raíz");
    const proposal = result.proposal as Partial<PageProposal> | undefined;
    assert.ok(typeof proposal?.id === "string" && proposal.id.length > 0, JSON.stringify(result));
    const { id, decisionMs } = proposal;
    assert.ok(typeof decisionMs === "number" && decisionMs > 0 && decisionMs <= PAGE_DECISION_MS);
    return { id, decisionMs, coverage: assertCoverage(proposal.coverage, reason) };
  }
  const decide = async (id: string, accept: boolean) => done((await send({ type: "capture:decide", id, accept })).ref);
  async function checkInsertion(baseline: string[], result: Message) {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(typeof result.id, "string", JSON.stringify(result));
    const id = String(result.id);
    const after = await rootIds();
    assert.equal(after.length, baseline.length + 1);
    assert.deepEqual(after.filter((root) => root !== id), baseline);
    const [root] = await readNodes(24, [id]);
    assert.equal(root?.type, "frame");
    await send({ type: "undo" });
    await waitFor("un deshacer quita la única inserción", async () => (await rootIds()).length === baseline.length);
    assert.deepEqual(await rootIds(), baseline);
    return root;
  }

  assert.equal((await command({ type: "capture:open" }, "capture:opened")).ok, true);
  await waitFor("vista nativa abierta", async () => {
    const state = await lastState();
    return state?.state === "open" && state.embedded === true;
  });
  await send({ type: "capture:viewRect", x: 100, y: 100, w: 800, h: 600 });
  const results = [];
  for (const device of ["desktop", "mobile"] as const) {
    assert.equal((await command({ type: "capture:device", device }, "capture:deviceChanged")).ok, true);
    const lazyFast = await withSource("lazy", async (page, generation) => {
      const before = await startAt(page, 216);
      assert.equal(before.width, WEB_DEVICES[device].width);
      assert.equal(before.height, WEB_DEVICES[device].height);
      assert.equal(before.focus, "focus");
      assert.deepEqual(before.selection, [0, 8, "Cabecera"]);
      assert.equal(before.loading, "lazy");
      assert.ok(!before.hydrated.includes("006"));
      const baseline = await rootIds();
      const root = await checkInsertion(baseline, await done((await begin(generation)).ref));
      const after = await readSource(page);
      assertRestored(before, after);
      assert.deepEqual(after.scrollPositions, [], "la captura rápida no debe hacer scroll");
      assert.ok(!after.hydrated.includes("006"));
      assertOnce(layerText([root]), "Pie finito M4");
      return { width: before.width, height: before.height, hydrated: after.hydrated, rootHeight: root.height };
    });
    const canceled = await withSource("infinite", async (page, generation) => {
      const before = await startAt(page, 216);
      const baseline = await rootIds();
      const { ref } = await begin(generation, { prepareOffscreen: true });
      await waitFor("primer desplazamiento de la preparación", async () => {
        const source = await readSource(page);
        return source.scroll[1] !== before.scroll[1] && source.scrollPositions.length > 0;
      }, 4000);
      await cancel(ref);
      const result = await done(ref);
      assert.equal(result.ok, false, JSON.stringify(result));
      assert.equal(result.code, "canceled", JSON.stringify(result));
      const after = await waitFor("restauración tras cancelar", async () => {
        const source = await readSource(page);
        return source.scroll[1] === before.scroll[1] ? source : false;
      });
      assertRestored(before, after);
      assert.deepEqual(await rootIds(), baseline);
      return { scroll: before.scroll, scrollEvents: after.scrollPositions.length };
    });
    const lazyPrepared = await withSource("lazy", async (page, generation) => {
      const before = await startAt(page, 216);
      const baseline = await rootIds();
      const root = await checkInsertion(baseline, await done((await begin(generation, { prepareOffscreen: true })).ref));
      const after = await readSource(page);
      assertRestored(before, after);
      assertBoundedTraversal(before, after);
      assert.ok(!before.hydrated.includes("006") && after.hydrated.includes("006"));
      const texts = layerText([root]);
      assertOnce(texts, "Cabecera M4");
      assertOnce(texts, "Contenido diferido 006");
      assertOnce(texts, "Pie finito M4");
      assert.ok(Math.abs(Number(root.height) - after.documentHeight) <= 2);
      return { hydrated: after.hydrated, maxScroll: after.maxScroll, rootHeight: root.height };
    });
    const panes = await withSource("panes", async (page, generation) => {
      const before = await startAt(page, 0);
      assert.deepEqual(before.panes.map(({ scroll }) => scroll), [[0, 460], [0, 940]]);
      assert.equal(before.documentHeight, before.height);
      const baseline = await rootIds();
      const proposal = await propose((await begin(generation)).ref, "panes");
      const dimensions = before.panes.map(({ width: w, client: h, extent }) => ({ w, h, extent }));
      const byExtent = <T extends { extent: number }>(a: T, b: T) => a.extent - b.extent;
      assert.deepEqual([...proposal.coverage.panes].sort(byExtent), dimensions.sort(byExtent));
      assert.equal(proposal.coverage.steps, 0);
      assert.deepEqual(await rootIds(), baseline);
      assertRestored(before, await readSource(page));
      const root = await checkInsertion(baseline, await done((await begin(generation, { proposalId: proposal.id, pane: 0 })).ref));
      const texts = layerText([root]);
      assert.equal(texts.filter((text) => /Panel (izquierdo|derecho) 017/.test(text)).length, 1, JSON.stringify(texts));
      assertRestored(before, await readSource(page));
      return { choices: proposal.coverage.panes, pageHeight: root.height };
    });
    const virtual = await withSource("virtual", async (page, generation) => {
      const strips = await inspectVirtualSource(page);
      const before = await startAt(page, 216);
      const baseline = await rootIds();
      const proposal = await propose((await begin(generation, { prepareOffscreen: true })).ref, "virtual");
      assert.equal(proposal.coverage.start, before.scroll[1]);
      assert.ok(proposal.coverage.end < proposal.coverage.extent);
      assert.equal(proposal.coverage.extent, before.documentHeight);
      assert.deepEqual(await rootIds(), baseline);
      const root = await checkInsertion(baseline, await decide(proposal.id, true));
      const texts = layerText([root]);
      assertOnce(texts, "Cabecera virtual M4");
      const found = texts.flatMap((text) => [...text.matchAll(/Fila virtual (\d{3})/g)].map((match) => match[1]));
      const mounted = new Set(before.rows.map(({ id }) => id));
      assert.ok(found.length > 0 && found.every((id) => mounted.has(id)), JSON.stringify(found));
      assert.equal(new Set(found).size, found.length, "sin filas inventadas o duplicadas");
      assertRestored(before, await readSource(page));
      return { strips, coverage: proposal.coverage, importedRows: found };
    });
    const infinite = await withSource("infinite", async (page, generation) => {
      const before = await startAt(page, 216);
      const baseline = await rootIds();
      const available = await propose((await begin(generation)).ref, "end");
      assert.equal(available.coverage.steps, 0);
      assert.deepEqual(await rootIds(), baseline);
      const declined = await decide(available.id, false);
      assert.equal(declined.ok, false);
      assert.equal(declined.code, "canceled");
      assert.equal((await decide(available.id, true)).ok, false, "la aceptación tardía no recupera una propuesta descartada");
      assert.deepEqual(await rootIds(), baseline);

      const proposal = await propose((await begin(generation, { prepareOffscreen: true })).ref, "end");
      assert.notEqual(available.id, proposal.id);
      const after = await readSource(page);
      assertRestored(before, after);
      assertBoundedTraversal(before, after);
      assert.ok(after.documentHeight > before.documentHeight && after.growth > before.growth);
      assert.ok(proposal.coverage.steps > 0 && proposal.coverage.steps <= PAGE_PREPARE.maxSteps);
      assert.ok(proposal.coverage.end < proposal.coverage.extent);
      assert.deepEqual(await rootIds(), baseline);
      const root = await checkInsertion(baseline, await decide(proposal.id, true));
      const texts = layerText([root]);
      assertOnce(texts, "Entrada continua 000");
      assertOnce(texts, "Entrada continua 008");
      assert.equal((await decide(proposal.id, true)).ok, false, "una segunda aceptación no vuelve a insertar");
      assert.deepEqual(await rootIds(), baseline);
      assertRestored(before, await readSource(page));
      return { coverage: proposal.coverage, scrollEvents: after.scrollPositions.length, growth: after.growth };
    });
    results.push({ device, lazyFast, canceled, lazyPrepared, panes, virtual, infinite });
  }
  return results;
}
