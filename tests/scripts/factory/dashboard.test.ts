import assert from "node:assert/strict";
import { test } from "node:test";
import { renderDashboard } from "../../../scripts/factory/dashboard.ts";
import { reduce, type EventBody, type FactoryEvent } from "../../../scripts/factory/model.ts";

function job(id: string, request: string, bodies: EventBody[] = []) {
  const created: EventBody = {
    type: "job.created",
    data: { request, workflow: "feature", source: "github:acme/web#1", base: "a".repeat(40), branch: "master", candidate: "c0", dirtyAtStart: [], policyVersion: "1", brainSnapshot: "s", maxRepairs: 2, requireSpecApproval: true },
  };
  return reduce(id, [created, ...bodies].map((b, i) => ({ seq: i + 1, id: `e${i}`, at: "2026-10-29T10:00:00Z", actor: "director", ...b }) as FactoryEvent));
}

test("el panel escapa todo el texto de terceros y no ejecuta nada", () => {
  const evil = job("20261029-100000-aaaa", `<img src=x onerror=alert(1)> "hola" & <script>robar()</script>`, [
    { type: "review.recorded", data: { lane: "security", agent: "a", provider: "claude", model: "m", candidate: "c", verdict: "changes", findings: [{ fingerprint: "f", lane: "security", severity: "high", title: "<b>xss</b>", file: "src/a.ts", line: "<i>9</i>" as unknown as number, detail: "" }], artifact: "x" } },
  ]);
  const html = renderDashboard([evil]);
  // También campos que deberían ser números (line) por si el registro viene manipulado.
  assert.ok(!html.includes("<script>robar") && !html.includes("<img src=x") && !html.includes("<b>xss</b>") && !html.includes("<i>9</i>"));
  assert.ok(html.includes("&lt;script&gt;robar()&lt;/script&gt;") && html.includes("&lt;b&gt;xss&lt;/b&gt;"));
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.ok(!/<script/i.test(html.replace(/&lt;script/g, "")));
});

test("el panel señala lo que espera a una persona y los registros ilegibles", () => {
  const waiting = job("20261029-110000-bbbb", "Cambio", [
    { type: "state.changed", data: { from: "RECEIVED", to: "TRIAGING", reason: "" } },
    { type: "state.changed", data: { from: "TRIAGING", to: "IMPLEMENTING", reason: "" } },
    { type: "state.changed", data: { from: "IMPLEMENTING", to: "VERIFYING", reason: "" } },
    { type: "state.changed", data: { from: "VERIFYING", to: "REVIEWING", reason: "" } },
    { type: "state.changed", data: { from: "REVIEWING", to: "CONSOLIDATING", reason: "" } },
    { type: "state.changed", data: { from: "CONSOLIDATING", to: "AWAITING_DELIVERY_APPROVAL", reason: "" } },
  ]);
  const html = renderDashboard([job("20261029-090000-cccc", "Viejo"), waiting], ["20261029-080000-dead"]);
  assert.match(html, /approve 20261029-110000-bbbb delivery/);
  assert.match(html, /No se pudo leer el registro de: 20261029-080000-dead/);
  assert.ok(html.indexOf("20261029-110000-bbbb") < html.indexOf("20261029-090000-cccc"), "el más reciente primero");
});

test("el comando de aprobación sale del gate de cada estado de espera", () => {
  const to = (states: string[]): EventBody[] =>
    states.slice(1).map((s, i) => ({ type: "state.changed", data: { from: states[i], to: s, reason: "" } }) as EventBody);
  const scope = job("20261029-120000-dddd", "Alcance", to(["RECEIVED", "TRIAGING", "AWAITING_SCOPE_APPROVAL"]));
  const spec = job("20261029-120001-eeee", "Spec", [
    ...to(["RECEIVED", "TRIAGING", "SPECIFYING"]),
    { type: "artifact.added", data: { kind: "spec", path: "docs/specs/1.md", sha256: "s", version: 1 } },
    ...to(["SPECIFYING", "AWAITING_SPEC_APPROVAL"]),
  ]);
  const html = renderDashboard([scope, spec]);
  assert.match(html, /approve 20261029-120000-dddd scope/);
  assert.match(html, /approve 20261029-120001-eeee spec/);
});
