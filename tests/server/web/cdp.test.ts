import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CdpClosedError, CdpError, MAX_CDP_MESSAGE, isDirectIframeTarget, createCdp } from "../../../src/server/web/cdp.ts";

function pair(options?: Parameters<typeof createCdp>[2]) {
  const input = new PassThrough(); // lo que escribe el cliente (hacia Chrome)
  const output = new PassThrough(); // lo que escribe «Chrome»
  const written: Record<string, unknown>[] = [];
  let buf = "";
  input.on("data", (c: Buffer) => {
    buf += c.toString("utf8");
    let i;
    while ((i = buf.indexOf("\0")) !== -1) {
      written.push(JSON.parse(buf.slice(0, i)) as Record<string, unknown>);
      buf = buf.slice(i + 1);
    }
  });
  return { cdp: createCdp(input, output, options), output, written };
}

const tick = () => new Promise((r) => setImmediate(r));

test("send escribe un marco terminado en \\0 con id, método, params y sessionId", async () => {
  const { cdp, written, output } = pair();
  const p = cdp.send("Page.navigate", { url: "http://localhost:3000/" }, "S1");
  await tick();
  assert.deepEqual(written[0], { id: 1, method: "Page.navigate", params: { url: "http://localhost:3000/" }, sessionId: "S1" });
  output.write(JSON.stringify({ id: 1, result: { frameId: "F" } }) + "\0");
  assert.deepEqual(await p, { frameId: "F" });
});

test("respuestas por id aunque lleguen desordenadas; error de CDP → CdpError", async () => {
  const { cdp, output } = pair();
  const a = cdp.send("A");
  const b = cdp.send("B");
  output.write(JSON.stringify({ id: 2, result: { v: "b" } }) + "\0" + JSON.stringify({ id: 1, error: { code: -32000, message: "nope" } }) + "\0");
  assert.deepEqual(await b, { v: "b" });
  await assert.rejects(a, (e: unknown) => e instanceof CdpError && e.method === "A" && e.message === "nope");
});

test("marcos partidos en varios trozos y varios marcos pegados en uno", async () => {
  const { cdp, output } = pair();
  const seen: unknown[] = [];
  cdp.on("Ev", (params) => seen.push(params.n));
  const msg = (n: number) => JSON.stringify({ method: "Ev", params: { n, txt: "ñandú «x»" } }) + "\0";
  const whole = Buffer.from(msg(1) + msg(2) + msg(3));
  // Cortes en sitios arbitrarios, incluido a mitad de un carácter UTF-8 de varios bytes.
  const cuts = [1, 7, 30, 31, whole.length - 3];
  let prev = 0;
  for (const c of cuts) {
    output.write(whole.subarray(prev, c));
    prev = c;
  }
  output.write(whole.subarray(prev));
  await tick();
  assert.deepEqual(seen, [1, 2, 3]);
});

test("eventos con su sessionId; quitar el oyente funciona", async () => {
  const { cdp, output } = pair();
  const seen: (string | undefined)[] = [];
  const off = cdp.on("Fetch.requestPaused", (_p, sid) => seen.push(sid));
  output.write(JSON.stringify({ method: "Fetch.requestPaused", params: {}, sessionId: "S1" }) + "\0");
  output.write(JSON.stringify({ method: "Fetch.requestPaused", params: {} }) + "\0");
  await tick();
  off();
  output.write(JSON.stringify({ method: "Fetch.requestPaused", params: {}, sessionId: "S2" }) + "\0");
  await tick();
  assert.deepEqual(seen, ["S1", undefined]);
});

test("mensaje entrante de más de 16 MB sin terminar → error fatal y todo lo pendiente falla", async () => {
  const fatal: CdpClosedError[] = [];
  const { cdp, output } = pair({ onFatal: (e) => fatal.push(e) });
  const p = cdp.send("Runtime.evaluate");
  p.catch(() => {});
  const chunk = Buffer.alloc(1024 * 1024, 0x61);
  for (let i = 0; i < 16; i++) output.write(chunk);
  await tick();
  assert.equal(fatal.length, 0, "16 MB justos aún caben");
  output.write(Buffer.from("aa"));
  await tick();
  assert.equal(fatal.length, 1);
  assert.equal(fatal[0]!.reason, "tooBig");
  await assert.rejects(p, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
  assert.equal(cdp.closed(), true);
  await assert.rejects(cdp.send("X"), CdpClosedError);
  assert.equal(MAX_CDP_MESSAGE, 16 * 1024 * 1024);
});

test("un mensaje completo de más del tope también es fatal", async () => {
  const fatal: CdpClosedError[] = [];
  const { output } = pair({ maxMessage: 100, onFatal: (e) => fatal.push(e) });
  output.write(JSON.stringify({ method: "Ev", params: { s: "x".repeat(200) } }) + "\0");
  await tick();
  assert.equal(fatal[0]?.reason, "tooBig");
});

test("JSON roto es fatal; fin del pipe rechaza lo pendiente", async () => {
  const fatal: CdpClosedError[] = [];
  const a = pair({ onFatal: (e) => fatal.push(e) });
  a.output.write("{no es json\0");
  await tick();
  assert.equal(fatal[0]?.reason, "invalid");

  const b = pair({ onFatal: (e) => fatal.push(e) });
  const p = b.cdp.send("Browser.getVersion");
  b.output.end();
  await assert.rejects(p, CdpClosedError);
  assert.equal(fatal[1]?.reason, "closed");
});

test("close() sin error rechaza lo pendiente y no avisa como fatal", async () => {
  const fatal: CdpClosedError[] = [];
  const { cdp } = pair({ onFatal: (e) => fatal.push(e) });
  const p = cdp.send("A");
  cdp.close();
  await assert.rejects(p, CdpClosedError);
  assert.equal(fatal.length, 0);
});

test("el iframe aislado exige el contexto privado y un padre directo comprobado", () => {
  const target = { type: "iframe", targetId: "child", browserContextId: "ctx" };
  const accepts = (fields: Record<string, unknown>) => isDirectIframeTarget({ ...target, ...fields }, "ctx", "page", "frame");
  assert.ok(accepts({ parentFrameId: "frame" }));
  assert.ok(accepts({ parentId: "page" }));
  assert.ok(accepts({ parentId: "page", parentFrameId: "frame" }));
  for (const fields of [{}, { parentId: "other", parentFrameId: "frame" }, { parentId: "page", parentFrameId: "nested" },
    { parentFrameId: "frame", browserContextId: "other" }, { parentId: "page", type: "page" }, { parentId: "page", targetId: "" }]) {
    assert.equal(accepts(fields), false);
  }
});
