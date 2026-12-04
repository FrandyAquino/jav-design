// Transporte crudo y tope por sesión del cliente CDP (spec 066 · D6, C4). Sin navegador: «Chrome» es un PassThrough.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { SNAPSHOT_LIMITS } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { CdpClosedError, CdpError, MAX_CDP_MESSAGE, MAX_CDP_SESSION_MESSAGE, createRawCdp } from "../../../src/server/web/cdp.ts";

function pair(options?: Parameters<typeof createRawCdp>[2]) {
  const input = new PassThrough();
  const output = new PassThrough();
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
  const fatal: CdpClosedError[] = [];
  const cdp = createRawCdp(input, output, { ...options, onFatal: (e) => fatal.push(e) });
  return { cdp, output, written, fatal };
}

const tick = () => new Promise((r) => setImmediate(r));
const text = (b: Uint8Array) => new TextDecoder().decode(b);
/** Marco como lo serializa Chrome 158: `id` primero, `sessionId` al final. */
const frame = (id: number, result: unknown, sessionId?: string) =>
  `{"id":${id},"result":${JSON.stringify(result)}${sessionId ? `,"sessionId":${JSON.stringify(sessionId)}` : ""}}\0`;

/** Escribe `whole` partido por `cuts` (posiciones absolutas). */
function writeCut(output: PassThrough, whole: Buffer, cuts: number[]) {
  let prev = 0;
  for (const c of cuts) {
    output.write(whole.subarray(prev, c));
    prev = c;
  }
  output.write(whole.subarray(prev));
}

test("sendRaw: devuelve los bytes del result sin parsear, con un ArrayBuffer propio", async () => {
  const { cdp, output, written } = pair();
  const result = { documents: [{ nodes: { nodeName: [0] } }], strings: ["DIV", "ñandú «x» 🙂"] };
  const p = cdp.sendRaw("DOMSnapshot.captureSnapshot", { computedStyles: ["display"] }, "S1");
  await tick();
  assert.deepEqual(written[0], { id: 1, method: "DOMSnapshot.captureSnapshot", params: { computedStyles: ["display"] }, sessionId: "S1" });
  output.write(frame(1, result, "S1"));
  const bytes = await p;
  assert.equal(text(bytes), JSON.stringify(result), "los bytes son exactamente el result que mandó Chrome");
  assert.equal(bytes.byteOffset, 0);
  assert.equal(bytes.byteLength, bytes.buffer.byteLength, "transferible sin arrastrar el resto del marco");
  assert.deepEqual(cdp.rawStats(), { raw: 1, rawFallback: 0 });
});

test("sendRaw sin sesión (navegador): la cola es solo `}`", async () => {
  const { cdp, output } = pair();
  const p = cdp.sendRaw("Browser.getVersion");
  output.write(frame(1, { product: "HeadlessChrome/158" }));
  assert.equal(text(await p), '{"product":"HeadlessChrome/158"}');
  assert.deepEqual(cdp.rawStats(), { raw: 1, rawFallback: 0 });
});

test("marcos crudos partidos en trozos (también dentro del prefijo y de la cola) y pegados con otros", async () => {
  const { cdp, output } = pair();
  const events: unknown[] = [];
  cdp.on("Ev", (params, sid) => events.push([params.n, sid]));
  const big = { strings: Array.from({ length: 2000 }, (_, i) => `cadena ${i} ñ`) };
  const raw = cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, "S1");
  const normal = cdp.send("Runtime.evaluate", {}, "S1");
  const raw2 = cdp.sendRaw("X", {}, "S2");
  const ev = (n: number) => `{"method":"Ev","params":{"n":${n}},"sessionId":"S1"}\0`;
  const whole = Buffer.from(ev(1) + frame(1, big, "S1") + ev(2) + frame(2, { result: { value: 2 } }, "S1") + frame(3, { a: [1, { b: "}" }] }, "S2") + ev(3));
  const firstRaw = whole.indexOf('{"id":1');
  const tail = whole.indexOf(',"sessionId":"S1"}', firstRaw);
  // Cortes: a mitad del prefijo `{"id":1,"re`, a mitad de un carácter UTF-8, a mitad de la cola `,"sessionId":"S1"}`.
  const nn = whole.indexOf("ñ", firstRaw);
  writeCut(output, whole, [3, firstRaw + 2, firstRaw + 11, nn + 1, tail + 5, tail + 16, whole.length - 4]);
  assert.deepEqual(JSON.parse(text(await raw)), big);
  assert.deepEqual(await normal, { result: { value: 2 } });
  assert.deepEqual(JSON.parse(text(await raw2)), { a: [1, { b: "}" }] });
  await tick();
  assert.deepEqual(events, [[1, "S1"], [2, "S1"], [3, "S1"]]);
  assert.deepEqual(cdp.rawStats(), { raw: 2, rawFallback: 0 });
});

/** Rechazo de una respuesta cruda sin la forma exacta: `CdpError` (reserva v1), nunca bytes re-serializados. */
const rawShape = (method: string) => (e: unknown) => e instanceof CdpError && e.method === method && e.message === "respuesta cruda con una forma inesperada";

test("prefijo distinto de `{\"id\":N,` → CdpError (rawFallback), sin re-serializar el result; el canal sigue vivo", async () => {
  const { cdp, output, fatal } = pair();
  const a = cdp.sendRaw("A", {}, "S1");
  const b = cdp.sendRaw("B", {}, "S1");
  const c = cdp.sendRaw("C");
  // `result` antes que `id`, espacios tras la llave y una cola con `sessionId` en otro sitio.
  output.write(`{"result":{"x":1},"id":1,"sessionId":"S1"}\0`);
  output.write(`{ "id":2, "result": {"y": 2}, "sessionId":"S1"}\0`);
  output.write(`{"id":3,"sessionId":"S0","result":{"z":3}}\0`);
  await assert.rejects(a, rawShape("A"));
  await assert.rejects(b, rawShape("B"));
  await assert.rejects(c, rawShape("C"));
  assert.deepEqual(cdp.rawStats(), { raw: 0, rawFallback: 3 });
  // El canal no se rompe: la reserva v1 sigue por él.
  assert.equal(fatal.length, 0);
  const next = cdp.send("Runtime.evaluate", {}, "S1");
  output.write(frame(4, { result: { value: 1 } }, "S1"));
  assert.deepEqual(await next, { result: { value: 1 } });
});

test("cola inesperada: otra sesión al final o result que no es objeto → CdpError sin parsear el marco", async () => {
  const { cdp, output } = pair();
  const a = cdp.sendRaw("A", {}, "S1");
  const b = cdp.sendRaw("B", {}, "S1");
  output.write(frame(1, { x: 1 }, "OTRA"));
  output.write(`{"id":2,"result":[1,2],"sessionId":"S1"}\0`);
  await assert.rejects(a, rawShape("A"));
  await assert.rejects(b, rawShape("B"));
  assert.deepEqual(cdp.rawStats(), { raw: 0, rawFallback: 2 });
  // Con el prefijo reconocido ni siquiera se parsea: un marco con el prefijo y JSON roto no mata el canal.
  const c = pair();
  const d = c.cdp.sendRaw("D", {}, "S1");
  c.output.write(`{"id":1,"result":{"roto":,"sessionId":"OTRA"}\0`);
  await assert.rejects(d, rawShape("D"));
  assert.equal(c.fatal.length, 0);
});

test("error de CDP en sendRaw → CdpError, igual que send", async () => {
  const { cdp, output } = pair();
  const p = cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, "S1");
  output.write(`{"id":1,"error":{"code":-32000,"message":"Unknown CSS property"},"sessionId":"S1"}\0`);
  await assert.rejects(p, (e: unknown) => e instanceof CdpError && e.method === "DOMSnapshot.captureSnapshot" && e.message === "Unknown CSS property");
});

/** Marco de respuesta de exactamente `size` bytes (sin el `\0`) para la sesión dada. */
function frameOfSize(id: number, sessionId: string, size: number): Buffer {
  const head = `{"id":${id},"result":{"s":"`;
  const tail = `"},"sessionId":"${sessionId}"}`;
  const out = Buffer.alloc(size + 1, 0x61);
  out.write(head, 0, "latin1");
  out.write(tail, size - tail.length, "latin1");
  out[size] = 0;
  return out;
}

test("sesión del snapshot a 32 MB: un marco de 32 MB justos sale crudo", async () => {
  const { cdp, output, fatal } = pair();
  cdp.setSessionMaxMessage("SNAP", SNAPSHOT_LIMITS.maxBytes);
  const p = cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, "SNAP");
  const whole = frameOfSize(1, "SNAP", SNAPSHOT_LIMITS.maxBytes);
  // En trozos de 64 KB, como llegan por el pipe.
  for (let i = 0; i < whole.length; i += 65536) output.write(whole.subarray(i, i + 65536));
  const bytes = await p;
  assert.equal(fatal.length, 0);
  assert.equal(bytes.byteLength, SNAPSHOT_LIMITS.maxBytes - '{"id":1,"result":'.length - ',"sessionId":"SNAP"}'.length);
  assert.deepEqual(cdp.rawStats(), { raw: 1, rawFallback: 0 });
});

test("32 MB + 1 en la sesión del snapshot → tooBig fatal (sin reserva) y lo pendiente falla", async () => {
  const { cdp, output, fatal } = pair();
  cdp.setSessionMaxMessage("SNAP", SNAPSHOT_LIMITS.maxBytes);
  const p = cdp.sendRaw("DOMSnapshot.captureSnapshot", {}, "SNAP");
  const other = cdp.send("Page.enable", {}, "S1");
  other.catch(() => {});
  const whole = frameOfSize(1, "SNAP", SNAPSHOT_LIMITS.maxBytes + 1);
  for (let i = 0; i < whole.length; i += 65536) output.write(whole.subarray(i, i + 65536));
  await assert.rejects(p, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
  await assert.rejects(other, CdpClosedError);
  assert.equal(fatal.length, 1);
  assert.equal(fatal[0]!.reason, "tooBig");
  assert.equal(cdp.closed(), true);
});

test("32 MB + 1 sin terminar también corta sin esperar al resto", async () => {
  const { cdp, output, fatal } = pair();
  cdp.setSessionMaxMessage("SNAP", SNAPSHOT_LIMITS.maxBytes);
  const p = cdp.sendRaw("X", {}, "SNAP");
  p.catch(() => {});
  const chunk = Buffer.alloc(1024 * 1024, 0x61);
  for (let i = 0; i < 32; i++) output.write(chunk);
  await tick();
  assert.equal(fatal.length, 0, "32 MB justos aún caben");
  output.write(Buffer.from("a"));
  await tick();
  assert.equal(fatal[0]?.reason, "tooBig");
});

test("un tope de sesión no afecta a otra sesión ni a los eventos", async () => {
  // Topes pequeños para no mover megabytes: cliente 100 B, sesión «GRANDE» 1000 B.
  const reply = (id: number, sid: string) => frameOfSize(id, sid, 500);

  const a = pair({ maxMessage: 100 });
  a.cdp.setSessionMaxMessage("GRANDE", 1000);
  const ok = a.cdp.sendRaw("X", {}, "GRANDE");
  a.output.write(reply(1, "GRANDE"));
  assert.equal((await ok).byteLength, 500 - '{"id":1,"result":'.length - ',"sessionId":"GRANDE"}'.length);
  const okNormal = a.cdp.send("Y", {}, "GRANDE");
  a.output.write(reply(2, "GRANDE"));
  assert.ok((await okNormal).s, "send normal en la misma sesión también usa su tope");
  assert.equal(a.fatal.length, 0);

  const b = pair({ maxMessage: 100 });
  b.cdp.setSessionMaxMessage("GRANDE", 1000);
  const small = b.cdp.sendRaw("X", {}, "CHICA");
  small.catch(() => {});
  b.output.write(reply(1, "CHICA"));
  await assert.rejects(small, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
  assert.equal(b.fatal[0]?.reason, "tooBig");

  const c = pair({ maxMessage: 100 });
  c.cdp.setSessionMaxMessage("GRANDE", 1000);
  const seen: unknown[] = [];
  c.cdp.on("Ev", (p) => seen.push(p));
  c.output.write(`{"method":"Ev","params":{"s":"${"x".repeat(450)}"},"sessionId":"GRANDE"}\0`);
  await tick();
  assert.equal(seen.length, 0, "los eventos siguen con el tope del cliente");
  assert.equal(c.fatal[0]?.reason, "tooBig");

  const d = pair({ maxMessage: 100 });
  d.cdp.setSessionMaxMessage("GRANDE", 1000);
  d.cdp.setSessionMaxMessage("GRANDE", null);
  const back = d.cdp.sendRaw("X", {}, "GRANDE");
  back.catch(() => {});
  d.output.write(reply(1, "GRANDE"));
  await assert.rejects(back, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
});

test("respuesta grande sin prefijo reconocible: su tope es el de la sesión de su petición", async () => {
  const a = pair({ maxMessage: 100 });
  a.cdp.setSessionMaxMessage("GRANDE", 1000);
  const p = a.cdp.sendRaw("X", {}, "GRANDE");
  a.output.write(`{"result":{"s":"${"x".repeat(400)}"},"id":1,"sessionId":"GRANDE"}\0`);
  await assert.rejects(p, rawShape("X"));
  assert.equal(a.fatal.length, 0, "dentro del tope de su sesión: no es fatal");
  assert.deepEqual(a.cdp.rawStats(), { raw: 0, rawFallback: 1 });

  const b = pair({ maxMessage: 100 });
  b.cdp.setSessionMaxMessage("GRANDE", 1000);
  const q = b.cdp.sendRaw("X", {}, "OTRA");
  q.catch(() => {});
  b.output.write(`{"result":{"s":"${"x".repeat(400)}"},"id":1,"sessionId":"OTRA"}\0`);
  await assert.rejects(q, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");
});

test("setSessionMaxMessage valida: ≤ 32 MB, entero positivo, sesión no vacía; el tope por defecto sigue en 16 MB", () => {
  const { cdp } = pair();
  assert.equal(MAX_CDP_MESSAGE, 16 * 1024 * 1024);
  assert.equal(MAX_CDP_SESSION_MESSAGE, SNAPSHOT_LIMITS.maxBytes);
  assert.throws(() => cdp.setSessionMaxMessage("S", MAX_CDP_SESSION_MESSAGE + 1), RangeError);
  assert.throws(() => cdp.setSessionMaxMessage("S", 0), RangeError);
  assert.throws(() => cdp.setSessionMaxMessage("S", 1.5), RangeError);
  assert.throws(() => cdp.setSessionMaxMessage("", 10), TypeError);
  cdp.setSessionMaxMessage("S", MAX_CDP_SESSION_MESSAGE);
});

test("sendRaw con el canal cerrado rechaza; close() rechaza las crudas pendientes", async () => {
  const { cdp } = pair();
  const p = cdp.sendRaw("A", {}, "S1");
  cdp.close();
  await assert.rejects(p, CdpClosedError);
  await assert.rejects(cdp.sendRaw("B"), CdpClosedError);
});

test("sendRaw abandonada por su signal: rechaza ya, la respuesta tardía conserva su tope y se descarta sin copia", async () => {
  const a = pair({ maxMessage: 100 });
  a.cdp.setSessionMaxMessage("GRANDE", 1000);
  const ctl = new AbortController();
  const p = a.cdp.sendRaw("X", {}, "GRANDE", { signal: ctl.signal });
  // El tope de la sesión vuelve al del cliente con la petición en vuelo: no afecta a esa petición.
  a.cdp.setSessionMaxMessage("GRANDE", null);
  const why = new Error("abandonada");
  ctl.abort(why);
  await assert.rejects(p, (e: unknown) => e === why);
  // Respuesta tardía de 500 B (> 100 del cliente, ≤ 1000 de su petición), partida en trozos sin terminar.
  const late = frameOfSize(1, "GRANDE", 500);
  writeCut(a.output, late, [200, 400]);
  await tick();
  assert.equal(a.fatal.length, 0);
  assert.deepEqual(a.cdp.rawStats(), { raw: 0, rawFallback: 0 });
  // Ya no queda nada con tope alto: una nueva petición de la sesión vuelve a los 100 B.
  const next = a.cdp.sendRaw("Y", {}, "GRANDE");
  next.catch(() => {});
  a.output.write(frameOfSize(2, "GRANDE", 500));
  await assert.rejects(next, (e: unknown) => e instanceof CdpClosedError && e.reason === "tooBig");

  // Abortar después de resolver no hace nada; un signal ya abortado rechaza sin enviar.
  const b = pair();
  const ctl2 = new AbortController();
  const q = b.cdp.sendRaw("Z", {}, "S1", { signal: ctl2.signal });
  b.output.write(frame(1, { ok: true }, "S1"));
  assert.equal(text(await q), '{"ok":true}');
  ctl2.abort();
  await assert.rejects(b.cdp.sendRaw("Z", {}, "S1", { signal: ctl2.signal }));
});
