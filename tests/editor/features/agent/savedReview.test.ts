import assert from "node:assert/strict";
import { test } from "node:test";
import { API_PROVIDER, MAX_QUEUE, PROVIDERS, type QueuedMessage } from "../../../../src/core/agents/chat.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import { composerPrefs } from "../../../../src/editor/features/agent/composerThread.ts";
import { emptySuggestions, emptyWelcome } from "../../../../src/editor/features/agent/emptyChatModel.ts";
import { planAllowed, settingsToSend } from "../../../../src/editor/features/agent/modes.ts";
import { loadPrefs } from "../../../../src/editor/features/agent/prefs.ts";
import { queueView } from "../../../../src/editor/features/agent/queueModel.ts";
import { reviewRoute } from "../../../../src/editor/features/agent/reviewRoute.ts";
import { planReviewRoute, queuedReviewRoute } from "../../../../src/editor/features/agent/savedReview.ts";

const both = PROVIDERS.map(p => ({ ...p, available: true }));
const pendingPlan = { ready: true, role: "designer", rounds: 1, task: "Plan" } as const;
const codex = { provider: "codex", model: "", pendingPlan } as const;
const message: QueuedMessage = {
  id: "q1", role: "designer", settings: defaultSettings("codex"), review: 1, text: "X", withSelection: false, at: "",
};

test("aprobar toma las rondas y la preferencia del plan aunque el borrador haya cambiado", () => {
  const original = { ...defaultSettings("codex"), plan: true };
  const next = { ...original, criticProvider: "same" as const };
  assert.equal(reviewRoute("codex", next, both, 1).summary, "Diseña Codex · Revisa Codex");
  assert.equal(planReviewRoute({ ...codex, settings: original }, both)?.summary, "Diseña Codex · Revisa Claude");
  assert.equal(planReviewRoute(codex, both)?.summary, "Diseña Codex · Revisa Claude");
  assert.equal(planReviewRoute({ ...codex, settings: next }, both)?.summary, "Diseña Codex · Revisa Codex");
  assert.equal(planReviewRoute({ ...codex, pendingPlan: { ...pendingPlan, rounds: 0 } }, both)?.summary, "Diseña Codex · Sin revisión automática");
  assert.equal(planReviewRoute({ ...codex, model: "desconocido" }, both)?.available, false);
  assert.equal(planReviewRoute({ ...codex, pendingPlan: { ...pendingPlan, ready: false } }, both), null);
});

test("reanudar muestra la ruta de cada mensaje, incluida una interrupción restituida", () => {
  const queue = Array.from({ length: MAX_QUEUE + 1 }, (_, i) => ({ ...message, id: `q${i}` }));
  queue[0]!.settings = { ...message.settings, criticProvider: "same" };
  queue[2]!.role = "critic";
  queue[3]!.review = 0;
  const view = queueView({ queue, queuePaused: true })!;
  assert.equal(view.rows.length, queue.length);
  assert.deepEqual(view.rows.map(r => queuedReviewRoute(codex, r.item, both).summary), [
    "Diseña Codex · Revisa Codex", "Diseña Codex · Revisa Claude", "Solo revisión · Codex",
    "Diseña Codex · Sin revisión automática", "Diseña Codex · Revisa Claude", "Diseña Codex · Revisa Claude",
  ]);
});

test("si cambia el destino API, ni el plan ni la cola ofrecen el nuevo destino como si fuera el original", () => {
  const settings = { ...defaultSettings("api"), model: "p-aaaaaaaaaa", apiTarget: "a".repeat(64) };
  const thread = { provider: "api", settings, model: settings.model, pendingPlan } as const;
  const providers = [{ ...API_PROVIDER, available: true, models: [{ id: settings.model, label: "Codex", hint: "Otro destino", apiTarget: "b".repeat(64) }] }];
  assert.equal(planReviewRoute(thread, providers)?.available, false);
  assert.equal(queuedReviewRoute(thread, { ...message, settings }, providers).available, false);
});

test("la presentación usa el Diseñador sin rondas y conserva el plan en opciones y envío, incluso con Crítico guardado", () => {
  const saved = { ...loadPrefs(), role: "critic" as const, review: 2, provider: "codex" as const };
  saved.settings = { ...saved.settings, codex: { ...defaultSettings("codex"), plan: true } };
  const draft = composerPrefs(saved, undefined, true);
  assert.equal(draft.role, "designer");
  assert.equal(draft.review, 0);
  assert.equal(draft.withSelection, false);
  assert.equal(planAllowed(draft.settings.codex, draft.role), true);
  assert.equal(settingsToSend(draft.settings.codex, draft.role).plan, true);
  assert.equal(emptyWelcome(draft.role, false).ideas, "designer");
  assert.equal(saved.role, "critic");
  assert.equal(saved.review, 2);
  assert.equal(composerPrefs(saved, undefined, false), saved);
});

test("la bienvenida de solo lectura propone consultas sin anunciar diseño ni crítico automático", () => {
  const welcome = emptyWelcome("designer", true);
  assert.equal(welcome.mode, "Solo lectura · Sin revisión automática");
  assert.doesNotMatch(welcome.title + welcome.description, /diseñamos|construye|crítico/i);
  const ideas = emptySuggestions({ kind: "one", role: "designer", name: "Ficha", frame: true }, welcome.ideas);
  assert.ok(ideas.length);
  for (const idea of ideas) assert.doesNotMatch(idea.prompt, /añade|crea|corrige/i);
});

test("los elementos API anteriores a la huella no se reasignan automáticamente", () => {
  const settings = { ...defaultSettings("api"), model: "p-aaaaaaaaaa" };
  const thread = { provider:"api", settings, model:settings.model, pendingPlan } as const;
  const providers = [{ ...API_PROVIDER, available:true, models:[{ id:settings.model, label:"Abierto", hint:"Servidor nuevo", apiTarget:"b".repeat(64) }] }];
  assert.equal(planReviewRoute(thread,providers)?.available,false);
  assert.equal(queuedReviewRoute(thread,{...message,settings},providers).available,false);
});
