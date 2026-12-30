import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadUrl, missingSummary, parsePreflight, preflightUrl, staleReason } from "../../../../src/editor/features/export/reactPackageModel.ts";
import type { ReactPackagePreflight } from "../../../../src/core/export/reactPackage.ts";

const target = { docId: "doc a", nodeId: "hero&x", nodeName: "Hero" };
const pre = { docId: "doc a", revision: "e-3", root: { id: "hero&x", name: "Hero" }, fileName: "hero-react.zip", bytes: 10, files: [], dependencies: {}, devDependencies: {}, fonts: { google: [], embedded: [], missing: [] }, assets: { included: [], placeholder: null, missing: [], missingTruncated: false, omittedTokens: [] }, limits: [], limitsTruncated: false, warnings: [] } satisfies ReactPackagePreflight;

test("URLs fix document, layer and reviewed revision, encoded", () => {
  assert.equal(preflightUrl(target), "/api/export?format=react-package&preflight=1&docId=doc%20a&node=hero%26x");
  assert.equal(downloadUrl(target, "e-3"), "/api/export?format=react-package&docId=doc%20a&node=hero%26x&revision=e-3");
});

test("stale: another document, deleted layer or newer snapshot block the download", () => {
  assert.equal(staleReason(pre, { docId: "doc a", changed: false, hasNode: true }), null);
  assert.match(staleReason(pre, { docId: "otro", changed: false, hasNode: true })!, /documento/);
  assert.match(staleReason(pre, { docId: "doc a", changed: false, hasNode: false })!, /capa/);
  assert.match(staleReason(pre, { docId: "doc a", changed: true, hasNode: true })!, /Revisa de nuevo/);
});

test("parsePreflight rejects malformed server bodies", () => {
  assert.deepEqual(parsePreflight({ ok: true, preflight: pre }), pre);
  for (const bad of [null, {}, { ok: false, preflight: pre }, { ok: true, preflight: { ...pre, revision: 3 } }, { ok: true, preflight: { ...pre, files: null } }]) assert.equal(parsePreflight(bad), null);
});

test("missingSummary names category and layer, never addresses, and marks truncation", () => {
  const text = missingSummary([{ category: "remote", layer: "foto" }, { category: "variable", layer: "$enlace" }], true);
  assert.match(text, /foto \(remota\)/);
  assert.match(text, /\$enlace \(variable\)/);
  assert.match(text, /2\+/);
});
