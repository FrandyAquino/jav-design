import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeliveryMethod } from "../../../src/server/api/deliveryCall.ts";
import { DeliveryResults, DELIVERY_RESULT_LIMITS as LIMITS } from "../../../src/server/agents/deliveryResults.ts";
import type { DeliveryRead } from "../../../src/server/agents/deliveryVerification.ts";
import { syntheticPng } from "../../helpers/deliveryReuse.ts";

const methods = new Set<DeliveryMethod>(["screenshot", "auditDesign"]);
const snapshot = { docId: "document", revision: "r1", roots: { hero: "fingerprint" } };
const capture: DeliveryRead = { agent: "designer", kind: "screenshot", before: snapshot, after: snapshot, rootIds: ["hero"], ok: true };
const start = (cache: DeliveryResults, owner: string, mode: "producer" | "consumer", method: DeliveryMethod = "screenshot") => {
  const agent = mode === "producer" ? "designer" : "critic";
  const token = cache.begin(owner, agent, methods, mode);
  return cache.authorize(owner, agent, token, method)!;
};
const screenshot = (data = syntheticPng(1, 1)) => ({ data, mimeType: "image/png", width: 1, height: 1, layout: [{ id: "hero" }] });

test("conserva el PNG original y aísla metadata, huellas, documento, ronda y permisos", () => {
  const cache = new DeliveryResults(), producer = start(cache, "own", "producer");
  const image = screenshot();
  for (const key of ["ok", "hash", "doc", "rev"]) producer.remember(key, capture, image);
  producer.remember("preview", { ...capture, preview: true }, image);
  producer.remember("incomplete", capture, screenshot(image.data.slice(0, -16)));
  assert.deepEqual(producer.reuse("ok", snapshot), undefined);
  image.layout[0]!.id = "mutado fuera de caché";
  const other = start(cache, "other", "consumer");
  assert.equal(other.reuse("ok", snapshot), undefined);
  const consumer = start(cache, "own", "consumer");
  assert.equal(producer.current(), false);
  assert.deepEqual(consumer.reuse("ok", snapshot), screenshot());
  assert.equal(consumer.reuse("preview", snapshot), undefined);
  assert.equal(consumer.reuse("incomplete", snapshot), undefined);
  assert.equal(consumer.reuse("hash", { ...snapshot, roots: { hero: "different" } }), undefined);
  assert.equal(consumer.reuse("doc", { ...snapshot, docId: "other" }), undefined);
  assert.equal(consumer.reuse("rev", { ...snapshot, revision: "r2" }), undefined);
  const limited = cache.begin("limited", "critic", new Set(["auditDesign"]), "consumer");
  assert.equal(cache.authorize("limited", "critic", limited, "screenshot"), undefined);
  cache.invalidate(snapshot.docId);
  assert.equal(consumer.reuse("ok", snapshot), undefined);
});

test("limita bytes de imágenes por entrada y en conjunto, y desaloja las más antiguas", () => {
  const cache = new DeliveryResults(), producer = start(cache, "own", "producer");
  const tooBig = screenshot(syntheticPng(1, 1, 5 * 1024 * 1024));
  assert.ok(tooBig.data.length > LIMITS.imageChars);
  producer.remember("huge", capture, tooBig);
  const large = screenshot(syntheticPng(1, 1, 4_220_000));
  assert.ok(large.data.length <= LIMITS.imageChars);
  assert.ok(large.data.length * 3 > LIMITS.bytes);
  for (const key of ["first", "second", "third"]) producer.remember(key, capture, large);
  const consumer = start(cache, "own", "consumer");
  assert.equal(consumer.reuse("huge", snapshot), undefined);
  assert.equal(consumer.reuse("first", snapshot), undefined);
  assert.equal(consumer.reuse("second", snapshot)?.data, large.data);
  assert.equal(consumer.reuse("third", snapshot)?.data, large.data);
  cache.end("own");
  assert.equal(consumer.reuse("third", snapshot), undefined);
  assert.equal(start(cache, "own", "consumer").reuse("third", snapshot), undefined);
});

test("limita cantidad de entradas y excluye auditorías incompletas", () => {
  const cache = new DeliveryResults(), producer = start(cache, "own", "producer", "auditDesign");
  const audited: DeliveryRead = { ...capture, kind: "audit", objectiveDefects: 0, truncated: false };
  for (let i = 0; i <= LIMITS.entries; i++) producer.remember(String(i), audited, { findings: [], summary: { value: i } });
  producer.remember("truncated", { ...audited, truncated: true }, { findings: [] });
  producer.remember("no-counter", { ...audited, objectiveDefects: undefined }, { findings: [] });
  const consumer = start(cache, "own", "consumer", "auditDesign");
  assert.equal(consumer.reuse("0", snapshot), undefined);
  assert.equal(consumer.reuse("truncated", snapshot), undefined);
  assert.equal(consumer.reuse("no-counter", snapshot), undefined);
  assert.deepEqual(consumer.reuse("1", snapshot), { findings: [], summary: { value: 1 } });
});
