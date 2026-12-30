import { test } from "node:test";
import assert from "node:assert/strict";
import { submitReceipt } from "../../../src/server/cli/handoff.ts";
import { JavRejected } from "../../../src/server/mcpInstance.ts";

const params = { contextId: "c", run: "r", receipt: {} };

test("recibo CLI: cancelado antes de enviar no llama a Jav", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const outcome = await submitReceipt({ call: async () => { calls++; return {}; } }, params, controller.signal);
  assert.deepEqual(outcome, { status: "not-sent" });
  assert.equal(calls, 0);
});

test("recibo CLI: cancelado con el envío en curso queda incierto, sin reenviar", async () => {
  const controller = new AbortController();
  let calls = 0;
  // Jav ya pudo registrar el recibo: la respuesta se pierde al cancelar.
  const reader = {
    call: (_m: string, _p: Record<string, unknown>, _t?: number, signal?: AbortSignal) => {
      calls++;
      return new Promise<unknown>((_resolve, reject) => signal?.addEventListener("abort", () => reject(Error("Lectura de Jav Design cancelada."))));
    },
  };
  const pending = submitReceipt(reader, params, controller.signal);
  await new Promise((r) => setTimeout(r, 5));
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.status, "uncertain");
  assert.match((outcome as { error: string }).error, /pudo registrarse/);
  assert.equal(calls, 1);
});

test("recibo CLI: conexión perdida tras enviar queda incierta; solo un rechazo de Jav es rechazo", async () => {
  const signal = new AbortController().signal;
  const lost = await submitReceipt({ call: async () => { throw Error("Jav Design no está disponible."); } }, params, signal);
  assert.equal(lost.status, "uncertain");
  const rejected = await submitReceipt({ call: async () => { throw new JavRejected("La comparación no cubre toda la imagen de la referencia."); } }, params, signal);
  assert.deepEqual(rejected, { status: "rejected", error: "La comparación no cubre toda la imagen de la referencia." });
  const recorded = await submitReceipt({ call: async () => ({ status: "recorded", receiptId: "id-1" }) }, params, signal);
  assert.deepEqual(recorded, { status: "recorded", id: "id-1" });
});

test("recibo CLI: cancelar después de registrar no cambia el resultado", async () => {
  const controller = new AbortController();
  const outcome = await submitReceipt({ call: async () => ({ receiptId: "id-2" }) }, params, controller.signal);
  controller.abort();
  assert.deepEqual(outcome, { status: "recorded", id: "id-2" });
});
