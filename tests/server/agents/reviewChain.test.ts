import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRole, ChatItem, ChatThread } from "../../../src/core/agents/chat.ts";
import { CRITERIA } from "../../../src/core/agents/critique.ts";
import { approvedPlanPrompt, criticTurnPrompt, fixTurnPrompt, reviewPlan, reviewStep } from "../../../src/server/agents/reviewChain.ts";
import { finalAssistant, SUMMARY_MAX } from "../../../src/server/agents/transcript.ts";

// Estas pruebas aíslan el veredicto; la evidencia real se prueba en deliveryVerification y runner.
const thread = (): ChatThread => ({ id: "t1", provider: "claude", model: "", title: "x", status: "running", items: [], sessions: {}, createdAt: "", updatedAt: "", deliveryVerification: { status: "verified", reason: "Lecturas confirmadas por el servidor", roots: [] } });
const add = (t: ChatThread, kind: ChatItem["kind"], text: string, role: AgentRole) => t.items.push({ id: t.items.length + 1, at: "", kind, text, role });
const json = (over: Record<string, unknown> = {}) =>
  "```json\n" + JSON.stringify({ scores: Object.fromEntries(CRITERIA.map((c) => [c, 8])), findings: [], verdict: "APROBADO", ...over }) + "\n```";

test("finalAssistant: solo el mensaje tras la última herramienta, acotado", () => {
  const t = thread();
  add(t, "user", "diseña", "designer");
  add(t, "assistant", "Voy a mirar el estado…", "designer");
  add(t, "tool", "estado", "designer");
  add(t, "assistant", "Ahora construyo el hero.", "designer");
  add(t, "tool", "hero", "designer");
  add(t, "assistant", "Hice el hero (`h1`).", "designer");
  add(t, "assistant", "Decisiones: título 40.", "designer");
  assert.equal(finalAssistant(t, "designer"), "Hice el hero (`h1`).\n\nDecisiones: título 40.");
  add(t, "assistant", "x".repeat(SUMMARY_MAX * 2), "designer");
  const capped = finalAssistant(t, "designer");
  assert.ok(capped.length <= SUMMARY_MAX && capped.endsWith("… [recortado]"));
  // Un turno que acaba en una herramienta: su último texto.
  const u = thread();
  add(u, "assistant", "Construyo.", "designer");
  add(u, "tool", "lote", "designer");
  assert.equal(finalAssistant(u, "designer"), "Construyo.");
});

test("reviewStep: veredicto estructurado aprueba, hallazgos medios piden corrección compacta", () => {
  const plan = reviewPlan("designer", "landing", 2, [])!;
  const t = thread();
  add(t, "assistant", "Hecho.", "designer");
  assert.equal(reviewStep(t, plan, "designer").kind, "critic");

  add(t, "assistant", `1. [media] \`cta\` — botón 28px — 40px\n\n${json({ findings: [{ severity: "media", node: "cta", problem: "botón 28px", fix: "alto 40px" }] })}`, "critic");
  const step = reviewStep(t, plan, "critic");
  assert.equal(step.kind, "fix");
  if (step.kind === "fix") {
    assert.match(step.critique, /\[media\] `cta` — botón 28px → alto 40px/);
    assert.ok(!step.critique.includes("```"));
  }
  // El bloque json no queda visible en el chat.
  assert.ok(!t.items.findLast((i) => i.role === "critic" && i.kind === "assistant")!.text.includes("```"));

  add(t, "assistant", "Corregido.", "designer");
  reviewStep(t, plan, "designer");
  add(t, "assistant", `Todo bien.\n\n${json()}`, "critic");
  assert.equal(reviewStep(t, plan, "critic").kind, "end");
});

test("reviewStep: sin json, una negación no aprueba y la crítica pasa acotada", () => {
  const plan = reviewPlan("designer", "x", 1, [])!;
  const t = thread();
  add(t, "assistant", "Hecho.", "designer");
  reviewStep(t, plan, "designer");
  add(t, "assistant", `no puedo dar VEREDICTO: APROBADO ${"y".repeat(20_000)}`, "critic");
  const step = reviewStep(t, plan, "critic");
  assert.equal(step.kind, "fix");
  if (step.kind === "fix") assert.ok(fixTurnPrompt(step.critique).length < 7_000);

  const old = reviewPlan("designer", "x", 1, [])!;
  const v = thread();
  add(v, "assistant", "Hecho.", "designer");
  reviewStep(v, old, "designer");
  add(v, "assistant", "1. [baja] x — y\nVEREDICTO: APROBADO", "critic");
  assert.equal(reviewStep(v, old, "critic").kind, "end", "hilos antiguos siguen aprobando");
});

test("reviewStep: un bloque borrador en la narración no aprueba; sin json se avisa en el hilo", () => {
  const plan = reviewPlan("designer", "x", 1, [])!;
  const t = thread();
  add(t, "assistant", "Hecho.", "designer");
  reviewStep(t, plan, "designer");
  add(t, "assistant", `Borrador:\n${json()}`, "critic");
  add(t, "tool", "captura", "critic");
  add(t, "assistant", "Tras medir, el CTA no llega a 44px. VEREDICTO: CAMBIOS", "critic");
  assert.equal(reviewStep(t, plan, "critic").kind, "fix");
  assert.ok(t.items.some((i) => i.kind === "status" && /no trajo el bloque json/.test(i.text)));

  const v = thread();
  const p2 = reviewPlan("designer", "x", 1, [])!;
  add(v, "assistant", "Hecho.", "designer");
  reviewStep(v, p2, "designer");
  add(v, "assistant", "- [alta] hero recortado", "critic");
  add(v, "tool", "captura", "critic");
  add(v, "assistant", `Listo.\n${json()}`, "critic");
  assert.equal(reviewStep(v, p2, "critic").kind, "fix", "las marcas de la narración bloquean");
});

test("criticTurnPrompt exige verificar con herramientas y el bloque json", () => {
  const ctx = { docId: "d1", docName: "App", selection: [] };
  const text = criticTurnPrompt(ctx, reviewPlan("designer", "landing", 1, [])!, "Hice el hero.", undefined);
  for (const t of ["jav_screenshot", "scale 2", "jav_get_nodes", "jav_audit_design", "jav_get_text_fit", "```json", '"verdict"', "VEREDICTO: APROBADO o VEREDICTO: CAMBIOS"]) assert.ok(text.includes(t), t);
});

/** Hilo con el diseñador terminado y el plan en la ronda del Crítico. */
function critiqued() {
  const p = reviewPlan("designer", "landing", 2, [])!;
  const t = thread();
  add(t, "assistant", "Hecho.", "designer");
  reviewStep(t, p, "designer");
  return Object.assign(t, { plan: p });
}

test("reviewStep: una mención en prosa de [alta]/[media] no bloquea; un hallazgo listado sí", () => {
  const t = critiqued();
  add(t, "assistant", "No quedan problemas [alta] ni [media]: todo medido.", "critic");
  add(t, "assistant", `Revisado.\n\n${json()}`, "critic");
  assert.equal(reviewStep(t, t.plan, "critic").kind, "end");
  const v = critiqued();
  add(v, "assistant", "1. [media] `cta` — 28px", "critic");
  add(v, "assistant", `Revisado.\n\n${json()}`, "critic");
  assert.equal(reviewStep(v, v.plan, "critic").kind, "fix");
});

test("reviewStep: un campo raro no tira el bloque (severidad «info», nota «8/10»)", () => {
  const t = critiqued();
  add(t, "assistant", `Bien.\n\n${json({ scores: Object.fromEntries(CRITERIA.map((c) => [c, "8/10"])), findings: [{ severity: "info", problem: "x" }] })}\nVEREDICTO: APROBADO`, "critic");
  assert.equal(reviewStep(t, t.plan, "critic").kind, "end");
  assert.ok(!t.items.some((i) => i.kind === "status" && /no trajo/.test(i.text)));
});

test("criticTurnPrompt revisa el frame raíz y clasifica el alcance de cada hallazgo", () => {
  const ctx = { docId: "d", docName: "D", selection: [] };
  const text = criticTurnPrompt(ctx, reviewPlan("designer", "Cambia solo el botón", 1, [])!, "", undefined);
  for (const t of ["frame raíz que contiene cada capa", "jav_audit_design sobre esos frames raíz", "dentro o fuera del alcance", "(preexistente, fuera del encargo)", "conserva su gravedad real"]) assert.ok(text.includes(t), t);
});

test("los turnos de plan aprobado y corrección también exigen evidencia de raíz", () => {
  assert.match(approvedPlanPrompt(""), /puedes agrupar secciones compatibles.*Captura secciones si necesitas detalle.*captura y audita las raíces modificadas/);
  assert.match(fixTurnPrompt("texto cortado"), /Repite jav_screenshot y jav_audit_design de las raíces afectadas después de corregir/);
});

test('reviewStep: una aprobación textual sin evidencia actual no se certifica ni provoca escrituras', () => {
  for (const evidence of [undefined, { status: 'unverified' as const, reason: 'Falta captura', roots: [] }, { status: 'stale' as const, reason: 'Cambio concurrente', roots: [] }]) {
    const t = thread(), plan = reviewPlan('designer', 'x', 3, [])!;
    t.deliveryVerification = evidence;
    add(t, 'assistant', json(), 'critic');
    assert.equal(reviewStep(t, plan, 'critic').kind, 'end');
    assert.equal(t.reviewLeft, undefined);
    assert.ok(t.items.some(item => item.text.includes('Revisión sin certificar')));
    assert.ok(!t.items.some(item => item.text === 'El Crítico aprobó el diseño'));
  }
});

test('reviewStep: auditoría con incidencias existentes no dispara correcciones fuera del encargo', () => {
  const t = thread(), plan = reviewPlan('designer', 'Cambiar solo copy', 3, [])!;
  t.deliveryVerification = { status: 'unverified', reason: 'Defectos estáticos sin atribución al encargo', roots: [], hasObjectiveDefects: true };
  add(t, 'assistant', json({ findings: [{ severity: 'media', node: 'otro', problem: 'Contraste existente', fix: 'Cambiar todo el tema' }], verdict: 'CAMBIOS' }), 'critic');
  assert.equal(reviewStep(t, plan, 'critic').kind, 'end');
});


test("la crítica oculta JSON repartido en varios bloques finales sin tocar narración anterior", () => {
  for (const split of [false, true]) {
    const t = critiqued();
    add(t, "assistant", "Nota anterior a la herramienta.", "critic");
    const narration = t.items.at(-1)!;
    add(t, "tool", "captura", "critic");
    const block = json();
    if (split) {
      const cut = block.indexOf(',"findings"');
      add(t, "assistant", `Hallazgos verificados.\n${block.slice(0, cut + 1)}`, "critic");
      add(t, "assistant", block.slice(cut + 1), "critic");
    } else add(t, "assistant", `Hallazgos verificados.\n${block}`, "critic");
    add(t, "assistant", "VEREDICTO: APROBADO", "critic");
    const lastId = t.items.at(-1)!.id;
    assert.equal(reviewStep(t, t.plan, "critic").kind, "end");
    const visible = t.items.filter(item => item.kind === "assistant").map(item => item.text).join("\n");
    assert.doesNotMatch(visible, /"scores"|```/);
    assert.match(visible, /Hallazgos verificados/);
    assert.match(visible, /VEREDICTO: APROBADO/);
    assert.equal(narration.text, "Nota anterior a la herramienta.");
    assert.ok(t.items.some(item => item.id === lastId && item.kind === "assistant"));
  }
});
