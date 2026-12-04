// Secuencia de v2 contra un cliente CDP real sobre PassThrough (spec 066 · D6, C4): el tope de 32 MB de la sesión
// del snapshot nunca se queda puesto para la reserva v1, y una respuesta tardía del snapshot se descarta sin copia.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { type CdpClosedError, createRawCdp } from "../../../src/server/web/cdp.ts";
import type { SnapshotDecoderJob } from "../../../src/server/web/decoderPool.ts";
import { extractV2, fallbackReasonOf } from "../../../src/server/web/extractV2.ts";

const SESSION = "SNAP";
type Snap = "error" | "hang";

/** «Chrome» que contesta el sondeo y, al snapshot, con un error de CDP o nada (`hang`). */
function chrome(snap: Snap) {
  const input = new PassThrough();
  const output = new PassThrough();
  const fatal: CdpClosedError[] = [];
  // Tope del cliente pequeño (100 B) para no mover megabytes: la sesión del snapshot sube a 32 MB.
  const client = createRawCdp(input, output, { maxMessage: 100, onFatal: (e) => fatal.push(e) });
  const ids: Record<string, number> = {};
  let buf = "";
  input.on("data", (c: Buffer) => {
    buf += c.toString("utf8");
    let i;
    while ((i = buf.indexOf("\0")) !== -1) {
      const msg = JSON.parse(buf.slice(0, i)) as { id: number; method: string };
      buf = buf.slice(i + 1);
      ids[msg.method] = msg.id;
      if (msg.method === "Runtime.evaluate" && ids.probed === undefined) {
        ids.probed = 1;
        output.write(`{"id":${msg.id},"result":{"result":{"value":[10,8]}},"sessionId":"${SESSION}"}\0`);
      } else if (msg.method === "DOMSnapshot.captureSnapshot" && snap === "error") {
        output.write(`{"id":${msg.id},"error":{"message":"falló"},"sessionId":"${SESSION}"}\0`);
      }
    }
  });
  return { client, output, fatal, ids };
}

function fakeJob(): SnapshotDecoderJob & { closes: number } {
  const job = {
    closes: 0,
    ready: Promise.resolve(true),
    startupMs: 0,
    closed: false,
    plan: () => Promise.reject(new Error("no debe llamarse")),
    tree: () => Promise.reject(new Error("no debe llamarse")),
    close: async () => {
      job.closes += 1;
    },
  };
  return job;
}

const run = (c: ReturnType<typeof chrome>, job: SnapshotDecoderJob, budgetMs: number) =>
  extractV2({
    client: c.client,
    target: { sessionId: SESSION, contextId: 1 },
    job,
    selector: null,
    viewport: { w: 800, h: 600 },
    budgetMs,
    guard: (p) => p,
    ms: {},
  });

const tick = () => new Promise((r) => setImmediate(r));
/** Respuesta de `size` bytes a la petición `id` de la sesión del snapshot. */
const reply = (id: number, size: number) => {
  const head = `{"id":${id},"result":{"s":"`;
  const tail = `"},"sessionId":"${SESSION}"}`;
  return `${head}${"x".repeat(size - head.length - tail.length)}${tail}\0`;
};

/** La reserva v1 manda `Runtime.evaluate` por la misma sesión: con el tope de vuelta en 100 B, 500 B es fatal. */
async function assertSessionBackToClientLimit(c: ReturnType<typeof chrome>) {
  const v1 = c.client.send("Runtime.evaluate", { v1: true }, SESSION);
  v1.catch(() => {});
  await tick();
  c.output.write(reply(c.ids["Runtime.evaluate"]!, 500));
  await assert.rejects(v1, (e: unknown) => (e as CdpClosedError).reason === "tooBig");
  assert.equal(c.fatal[0]?.reason, "tooBig");
}

test("error de CDP en el snapshot: reserva cdpError y la sesión vuelve al tope del cliente", async () => {
  const c = chrome("error");
  const job = fakeJob();
  await assert.rejects(run(c, job, 2000), (e: unknown) => fallbackReasonOf(e) === "cdpError");
  assert.equal(job.closes, 1);
  assert.equal(c.fatal.length, 0);
  await assertSessionBackToClientLimit(c);
});

test("snapshot con el tiempo agotado: la respuesta tardía se descarta sin copia ni error fatal; la sesión vuelve a su tope", async () => {
  const c = chrome("hang");
  await assert.rejects(run(c, fakeJob(), 50), (e: unknown) => fallbackReasonOf(e) === "cdpError");
  // Llega tarde una respuesta mayor que el tope del cliente (pero ≤ 32 MB): la petición abandonada conserva su tope.
  c.output.write(reply(c.ids["DOMSnapshot.captureSnapshot"]!, 5000));
  await tick();
  assert.equal(c.fatal.length, 0, "la respuesta tardía no mata el canal (la reserva v1 sigue viva)");
  assert.deepEqual(c.client.rawStats(), { raw: 0, rawFallback: 0 }, "ni se copió ni se parseó");
  await assertSessionBackToClientLimit(c);
});
