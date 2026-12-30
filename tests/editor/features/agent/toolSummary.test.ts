import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem } from "../../../../src/core/agents/chat.ts";
import { elapsedText, liveStep, toolGroupSummary, toolSeconds } from "../../../../src/editor/features/agent/toolSummary.ts";

let n = 0;
const tool = (tool: string, text = "", status: ChatItem["status"] = "done", at = "2026-01-01T10:00:00Z"): ChatItem => ({ id: ++n, kind: "tool", tool, text, status, at });

test("toolGroupSummary: capas, capturas y consultas en una línea humana", () => {
  const items = [
    tool("jav_get_state"),
    tool("jav_batch_design", "Cabecera · 30 capas"),
    tool("jav_batch_design", "Dibujando… 12 capas"),
    tool("jav_screenshot"),
    tool("jav_screenshot"),
    tool("jav_screenshot"),
  ];
  assert.equal(toolGroupSummary(items).line, "Dibujó 42 capas · 3 capturas");
  assert.equal(toolGroupSummary([tool("jav_batch_design", "Cabecera · 7 ops")]).line, "Hizo 7 cambios");
  assert.equal(toolGroupSummary([tool("jav_set_variables")]).line, "Editó 1 vez");
  assert.equal(toolGroupSummary([tool("jav_get_state"), tool("jav_get_nodes")]).line, "Revisó el documento (2 consultas)");
  assert.equal(toolGroupSummary([tool("Bash")]).line, "1 paso");
});

test("toolGroupSummary: cuenta errores, sin confirmar y si sigue en marcha", () => {
  const s = toolGroupSummary([tool("jav_batch_design", "x", "error"), tool("jav_screenshot", "", "unconfirmed"), tool("jav_get_state", "", "running")]);
  assert.deepEqual([s.failed, s.unconfirmed, s.running, s.allFailed], [1, 1, true, false]);
  const all = toolGroupSummary([tool("jav_batch_design", "Reservas · Error", "error")]);
  assert.deepEqual([all.line, all.allFailed], ["Un paso falló", true]);
  assert.equal(toolGroupSummary([tool("jav_batch_design", "", "error"), tool("jav_screenshot", "", "error")]).line, "2 pasos fallaron");
});

test("toolSeconds: del primer al último paso, o hasta ahora si sigue alguno", () => {
  const a = tool("jav_get_state", "", "done", "2026-01-01T10:00:00Z");
  const b = tool("jav_screenshot", "", "done", "2026-01-01T10:00:18Z");
  assert.equal(toolSeconds([a, b]), 18);
  const running = tool("jav_batch_design", "", "running", "2026-01-01T10:00:05Z");
  assert.equal(toolSeconds([a, running], Date.parse("2026-01-01T10:01:05Z")), 65);
  assert.equal(toolSeconds([{ ...a, at: "" }]), null);
  assert.equal(elapsedText(null), "");
  assert.equal(elapsedText(18), "18s");
});

test("liveStep: respeta el gerundio del servidor y si no, lo escribe en humano", () => {
  assert.equal(liveStep({ tool: "jav_batch_design", text: "Dibujando… 12 capas" }), "Dibujando… 12 capas");
  assert.equal(liveStep({ tool: "jav_batch_design", text: "La cabecera · 12 ops" }), "Dibujando la cabecera…");
  assert.equal(liveStep({ tool: "jav_batch_design", text: "12 ops" }), "Dibujando…");
  assert.equal(liveStep({ tool: "jav_batch_design", text: "fo5ha6" }), "Dibujando…");
  assert.equal(liveStep({ tool: "jav_screenshot", text: "" }), "Haciendo una captura…");
  assert.equal(liveStep({ tool: "jav_get_nodes", text: "" }), "Mirando el documento…");
});
