import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread, CheckpointInfo } from "../../../../src/core/agents/chat.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { acceptanceKey, acceptanceView, createLatestGate, globalText, reviewFreshnessKey, reviewModel } from "../../../../src/editor/features/agent/taskReviewModel.ts";

const doc = {
  version: 2, name: "Landing",
  pages: [
    { id: "p1", name: "Inicio", children: [{ type: "frame", id: "hero", name: "Hero" }, { type: "frame", id: "pie", name: "Pie" }] },
    { id: "p2", name: "Otra", children: [{ type: "frame", id: "ajena", name: "Ajena" }] },
  ],
} as unknown as JavDocument;

const later = { you: 0, sameAgent: 0, other: 0 };
const cp = (over: Partial<CheckpointInfo> = {}): CheckpointInfo => ({
  id: "c1", itemId: 1, docId: "d1", docName: "Landing", changed: 4, state: "ready",
  review: { roots: [{ id: "hero" }, { id: "pie" }], laterCommits: 0, laterEdits: later }, ...over,
});
const thread = (over: Partial<ChatThread> = {}): ChatThread => ({
  id: "t1", provider: "claude", model: "m", title: "x", status: "idle", items: [], sessions: {},
  checkpoints: [cp()], ...over,
} as ChatThread);
const ctx = { doc, docId: "d1" };
const verified = (roots: string[], status: "verified" | "unverified" | "stale" = "verified") =>
  ({ status, reason: "r", roots: roots.map((rootId) => ({ docId: "d1", rootId, revision: "e-3", captured: true, audited: status === "verified" })) });

test("dos raíces vigentes con evidencia correlacionada exacta", () => {
  const m = reviewModel(thread({ deliveryVerification: verified(["hero", "pie"]) }), cp(), ctx);
  assert.equal(m.historical, null);
  assert.deepEqual(m.roots.map((r) => [r.id, r.name, r.state]), [["hero", "Hero", "present"], ["pie", "Pie", "present"]]);
  assert.equal(m.evidence.kind, "current");
  assert.equal(m.canAccept, true);
});

test("evidencia de otras raíces o de otro documento no se atribuye al encargo", () => {
  assert.equal(reviewModel(thread({ deliveryVerification: verified(["hero", "ajena"]) }), cp(), ctx).evidence.kind, "none");
  assert.equal(reviewModel(thread({ deliveryVerification: verified(["hero"]) }), cp(), ctx).evidence.kind, "none");
  const other = { ...verified(["hero", "pie"]), roots: verified(["hero", "pie"]).roots.map((r) => ({ ...r, docId: "d2" })) };
  assert.equal(reviewModel(thread({ deliveryVerification: other }), cp(), ctx).evidence.kind, "none");
});

test("la evidencia del hilo solo vale para su encargo más reciente", () => {
  const older = cp({ id: "c0", itemId: 0 });
  const t = thread({ checkpoints: [older, cp()], deliveryVerification: verified(["hero", "pie"]) });
  assert.equal(reviewModel(t, older, ctx).evidence.kind, "none");
});

test("captura vieja o pendiente: nunca se presenta como actual", () => {
  assert.equal(reviewModel(thread({ deliveryVerification: verified(["hero", "pie"], "stale") }), cp(), ctx).evidence.kind, "stale");
  const m = reviewModel(thread({ deliveryVerification: verified(["hero", "pie"], "unverified") }), cp(), ctx);
  assert.equal(m.evidence.kind, "missing");
  assert.match(m.evidence.text, /Auditorías: 0 de 2/);
});

test("propuesta no aplicada (equipo, not-required) no aporta evidencia ni raíces aplicadas", () => {
  const t = thread({ deliveryVerification: { status: "not-required", reason: "propuesta", roots: [] } });
  const m = reviewModel(t, cp({ review: { roots: [], laterCommits: 0, laterEdits: later } }), ctx);
  assert.equal(m.evidence.kind, "none");
  assert.equal(m.roots.length, 0);
});

test("encargo fallido con commits: se revisa lo aplicado y se avisa del error, sin entrega", () => {
  const m = reviewModel(thread({ status: "error", deliveryVerification: verified(["hero", "pie"]) }), cp(), ctx);
  assert.match(m.notice ?? "", /error/);
  assert.equal(m.evidence.kind, "none");
});

test("cambios humanos posteriores: histórico, sin aceptar, con comparación nueva", () => {
  const m = reviewModel(thread(), cp({ review: { roots: [{ id: "hero" }], laterCommits: 2, laterEdits: { you: 1, sameAgent: 0, other: 0 } } }), ctx);
  assert.match(m.historical ?? "", /cambió después/);
  assert.equal(m.canAccept, false);
  assert.match(m.interference ?? "", /1 unidad.*«Tú»/);
});

test("checkpoint restaurado: histórico, sin raíces inventadas, sin relanzar", () => {
  const m = reviewModel(thread(), cp({ review: { roots: [], laterCommits: 0, laterEdits: later, restored: true } }), ctx);
  assert.match(m.historical ?? "", /reiniciar/);
  assert.equal(m.canAccept, false);
  assert.equal(m.roots.length, 0);
});

test("deshecho, servidor antiguo, otro documento y raíz desaparecida", () => {
  assert.match(reviewModel(thread(), cp({ state: "reverted" }), ctx).historical ?? "", /deshiciste/);
  assert.match(reviewModel(thread(), cp({ review: undefined }), ctx).historical ?? "", /no envía/);
  const away = reviewModel(thread(), cp({ review: { roots: [{ id: "hero" }, { id: "x", removed: true }], laterCommits: 0, laterEdits: later } }), { ...ctx, docId: "d2" });
  assert.equal(away.canSelect, false);
  // Con otro documento abierto no se afirma que la raíz exista: queda desconocida; la eliminada lo sigue diciendo.
  assert.deepEqual(away.roots.map((r) => r.state), ["unknown", "removed"]);
  const gone = reviewModel(thread(), cp({ review: { roots: [{ id: "nada" }, { id: "x", removed: true }], laterCommits: 0, laterEdits: later } }), ctx);
  assert.deepEqual(gone.roots.map((r) => r.state), ["missing", "removed"]);
});

test("un encargo abierto o trabajando no se puede aceptar", () => {
  assert.equal(reviewModel(thread({ status: "running" }), cp(), ctx).canAccept, false);
  assert.equal(reviewModel(thread(), cp({ state: "open" }), ctx).canAccept, false);
});

test("clave de aceptación ligada al punto, documento e hilo exactos", () => {
  assert.equal(acceptanceKey("t1", cp()), "jav.taskReview.v1:t1:d1:c1");
});

test("la aceptación local se anula cuando el encargo deja de estar vigente", () => {
  const vigente = reviewModel(thread(), cp(), ctx);
  assert.equal(acceptanceView(null, "k", vigente), "none");
  assert.equal(acceptanceView("k", "k", vigente), "accepted");
  // Aceptada con otro resumen (commit posterior) o valor antiguo «1»: anulada.
  assert.equal(acceptanceView("k", "k2", vigente), "invalidated");
  assert.equal(acceptanceView("1", "k", vigente), "invalidated");
  const despues = reviewModel(thread(), cp({ review: { roots: [{ id: "hero" }], laterCommits: 1, laterEdits: later } }), ctx);
  assert.equal(acceptanceView("k", "k", despues), "invalidated");
  assert.equal(acceptanceView("k", "k", reviewModel(thread(), cp({ state: "reverted" }), ctx)), "invalidated");
  assert.equal(acceptanceView("k", "k", reviewModel(thread(), cp({ review: { roots: [], laterCommits: 0, laterEdits: later, restored: true } }), ctx)), "invalidated");
});

test("la aceptación es de un encargo exacto: otro punto, hilo o documento no la comparte", () => {
  const keys = new Set([acceptanceKey("t1", cp()), acceptanceKey("t2", cp()), acceptanceKey("t1", cp({ id: "c2" })), acceptanceKey("t1", cp({ docId: "d2" }))]);
  assert.equal(keys.size, 4);
});

test("auditoría completa con incidencias no se presenta como «faltan comprobaciones»", () => {
  const v = { status: "unverified" as const, reason: "r", hasObjectiveDefects: true as const, roots: ["hero", "pie"].map((rootId) => ({ docId: "d1", rootId, revision: "e-3", captured: true, audited: true })) };
  const m = reviewModel(thread({ deliveryVerification: v }), cp(), ctx);
  assert.equal(m.evidence.kind, "findings");
  assert.match(m.evidence.text, /completas con incidencias.*Capturas: 2 de 2 · Auditorías: 2 de 2/);
  const partial = { ...v, roots: v.roots.map((r, i) => (i ? { ...r, audited: false } : r)) };
  assert.equal(reviewModel(thread({ deliveryVerification: partial }), cp(), ctx).evidence.kind, "missing");
});

test("cambios globales: sin raíces propias, la evidencia de raíces afectadas vale y se dice por qué", () => {
  const global = { variables: 2, themes: 0, pages: 0, components: 0 };
  const onlyVars = cp({ review: { roots: [], laterCommits: 0, laterEdits: later, global } });
  const m = reviewModel(thread({ checkpoints: [onlyVars], deliveryVerification: verified(["hero", "pie"]) }), onlyVars, ctx);
  assert.equal(m.evidence.kind, "current");
  assert.match(m.evidence.text, /2 raíces afectadas por cambios globales/);
  assert.match(globalText(onlyVars) ?? "", /2 variables o guías/);
  // Sin cambios globales, raíces comprobadas de más siguen sin atribuirse.
  const plain = cp({ review: { roots: [{ id: "hero" }], laterCommits: 0, laterEdits: later } });
  assert.equal(reviewModel(thread({ checkpoints: [plain], deliveryVerification: verified(["hero", "pie"]) }), plain, ctx).evidence.kind, "none");
  // Una raíz aplicada sin comprobar nunca se cubre con las globales.
  const missingOwn = cp({ review: { roots: [{ id: "otra" }], laterCommits: 0, laterEdits: later, global } });
  assert.equal(reviewModel(thread({ checkpoints: [missingOwn], deliveryVerification: verified(["hero"]) }), missingOwn, ctx).evidence.kind, "none");
});

test("alcance de entrega parcial: nunca «completas» ni «actuales», aunque las filas publicadas lo estén", () => {
  const rows = Array.from({ length: 256 }, (_, i) => ({ docId: "d1", rootId: i ? `r${i}` : "hero", revision: "e-3", captured: true, audited: true }));
  const global = { variables: 1, themes: 0, pages: 0, components: 0 };
  const big = cp({ review: { roots: [{ id: "hero" }], laterCommits: 0, laterEdits: later, global } });
  const flagged = { status: "unverified" as const, reason: "La entrega supera el límite de raíces verificables", hasObjectiveDefects: true as const, scopeIncomplete: true as const, roots: rows };
  const m = reviewModel(thread({ checkpoints: [big], deliveryVerification: flagged }), big, ctx);
  assert.equal(m.evidence.kind, "missing");
  assert.match(m.evidence.text, /supera el límite.*256/);
  // Evidencia antigua sin la marca: una lista en el tope sin `verified` también es parcial.
  const { scopeIncomplete: _drop, ...old } = flagged;
  assert.equal(reviewModel(thread({ checkpoints: [big], deliveryVerification: old }), big, ctx).evidence.kind, "missing");
  // Un valor que no es exactamente `true` no cuenta como marca, pero el tope sigue protegiendo.
  assert.equal(reviewModel(thread({ checkpoints: [big], deliveryVerification: { ...old, scopeIncomplete: "sí" as unknown as true } }), big, ctx).evidence.kind, "missing");
});

test("componente anidado: evidencia del catálogo y de la pantalla que lo usa vale como cambio global", () => {
  const c = cp({ review: { roots: [{ id: "hero" }], laterCommits: 0, laterEdits: later, global: { variables: 0, themes: 0, pages: 0, components: 1 } } });
  const m = reviewModel(thread({ checkpoints: [c], deliveryVerification: verified(["hero", "pie"]) }), c, ctx);
  assert.equal(m.evidence.kind, "current");
  assert.match(m.evidence.text, /1 raíz afectada por cambios globales/);
});

test("frescura: cualquier commit del documento del encargo cambia la clave aunque los recuentos no cambien", () => {
  const t = thread();
  const a = reviewFreshnessKey(t, cp(), { docId: "d1", revision: 7 });
  assert.notEqual(a, reviewFreshnessKey(t, cp(), { docId: "d1", revision: 8 }));
  // Con otro documento abierto la revisión ajena no cuenta, pero sí la interferencia y el estado del punto.
  assert.equal(reviewFreshnessKey(t, cp(), { docId: "d2", revision: 1 }), reviewFreshnessKey(t, cp(), { docId: "d2", revision: 2 }));
  assert.notEqual(reviewFreshnessKey(t, cp(), { docId: "d2", revision: 1 }), reviewFreshnessKey(t, cp({ review: { roots: [{ id: "hero" }, { id: "pie" }], laterCommits: 0, laterEdits: { you: 1, sameAgent: 0, other: 0 } } }), { docId: "d2", revision: 1 }));
  assert.notEqual(a, reviewFreshnessKey(t, cp({ state: "reverted" }), { docId: "d1", revision: 7 }));
});

test("puerta de la última petición: una sola en vuelo, ráfagas fundidas y respuestas viejas descartadas", async () => {
  const calls: string[] = [];
  const resolvers = new Map<string, (v: string) => void>();
  const applied: string[] = [];
  const gate = createLatestGate<string>((k) => { calls.push(k); return new Promise((r) => resolvers.set(k, r)); }, (k, v) => applied.push(`${k}=${v}`), () => {});
  gate.request("k1");
  gate.request("k2");
  gate.request("k3");
  assert.deepEqual(calls, ["k1"]);
  resolvers.get("k1")!("viejo");
  await new Promise((r) => setTimeout(r, 0));
  // k1 se descarta y k2 nunca se pide: solo la última clave.
  assert.deepEqual(applied, []);
  assert.deepEqual(calls, ["k1", "k3"]);
  resolvers.get("k3")!("nuevo");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(applied, ["k3=nuevo"]);
  gate.request("k3");
  assert.deepEqual(calls, ["k1", "k3"]);
  gate.dispose();
  gate.request("k4");
  assert.deepEqual(calls, ["k1", "k3", "k4"].slice(0, 2));
});
