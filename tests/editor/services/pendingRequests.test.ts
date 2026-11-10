import assert from "node:assert/strict";
import { test } from "node:test";
import { createPendingRequests } from "../../../src/editor/services/pendingRequests.ts";

const options = (kind: string, timeoutMs = 1000) => ({ kind, timeoutMs, late: () => new Error(`${kind}: tarde`), lost: () => new Error(`${kind}: perdida`) });

test("la respuesta con el mismo ref y la misma familia cierra la petición; otra familia no", async () => {
  const requests = createPendingRequests(() => "r1");
  const sent: string[] = [];
  const { ref, promise } = requests.start<string>(options("library:list"), (r) => sent.push(r));
  assert.deepEqual(sent, ["r1"]);
  assert.equal(requests.settle(ref, { ok: true, value: "x" }, "library:action"), false);
  assert.equal(requests.settle(ref, { ok: true, value: "hecho" }, "library:list"), true);
  assert.equal(await promise, "hecho");
  assert.equal(requests.size, 0);
});

test("rejectAll rechaza cada petición con su propio error de conexión perdida", async () => {
  let n = 0;
  const requests = createPendingRequests(() => `r${++n}`);
  const a = requests.start(options("fonts"), () => {}).promise;
  const b = requests.start(options("web"), () => {}).promise;
  requests.rejectAll();
  await assert.rejects(a, { message: "fonts: perdida" });
  await assert.rejects(b, { message: "web: perdida" });
  assert.equal(requests.size, 0);
});

test("al vencer el tiempo avisa antes de rechazar; un envío que falla rechaza como conexión perdida", async () => {
  const requests = createPendingRequests(() => "t");
  let warned = false;
  const late = requests.start({ ...options("web", 5), onTimeout: () => (warned = true) }, () => {}).promise;
  await assert.rejects(late, { message: "web: tarde" });
  assert.equal(warned, true);
  const broken = requests.start(options("share"), () => {
    throw new Error("socket cerrado");
  }).promise;
  await assert.rejects(broken, { message: "share: perdida" });
});

test("data solo devuelve lo de una petición pendiente de esa familia", async () => {
  const requests = createPendingRequests(() => "d");
  const { ref, promise } = requests.start({ ...options("library:list"), data: "lib-1" }, () => {});
  assert.equal(requests.data(ref, "library:list"), "lib-1");
  assert.equal(requests.data(ref, "web"), undefined);
  assert.equal(requests.has(ref, "library:list"), true);
  assert.equal(requests.has(ref, "library:action"), false);
  requests.rejectAll();
  assert.equal(requests.data(ref, "library:list"), undefined);
  return assert.rejects(promise);
});
