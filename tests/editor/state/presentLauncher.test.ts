import assert from "node:assert/strict";
import { test } from "node:test";
import { registerSession, requestBegin, requestEnd, sessionLoaded, type StartRequest } from "../../../src/editor/state/presentLauncher.ts";

// Estado de módulo: un único test recorre el ciclo completo en orden.
test("arranque pendiente hasta que la sesión se registra; después, síncrono", () => {
  const calls: string[] = [];
  assert.equal(sessionLoaded(), false);
  // Terminar algo que no empezó no hace nada; si había abierto ya la ventana del público, la cierra.
  requestEnd();
  const fake = { closed: false, close: () => void (fake.closed = true) };
  const first = fake as unknown as Window;
  requestBegin({ mode: "slides", presenterView: true, popup: first });
  requestEnd();
  assert.equal(first.closed, true);
  const popup = { closed: false, close() {} } as unknown as Window;
  requestBegin({ mode: "tour", presenterView: true, popup });
  assert.equal(calls.length, 0);

  registerSession({
    begin: (o: StartRequest) => calls.push(`begin:${o.mode}:${o.popup === popup}`),
    end: () => calls.push("end"),
  });
  assert.equal(sessionLoaded(), true);
  assert.deepEqual(calls, ["begin:tour:true"], "solo el último arranque pendiente, con su ventana");

  requestBegin({ mode: "slides", presenterView: false });
  requestEnd();
  assert.deepEqual(calls, ["begin:tour:true", "begin:slides:false", "end"]);
});
