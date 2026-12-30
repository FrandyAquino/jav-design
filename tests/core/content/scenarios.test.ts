import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import {
  applyScenarioOps, cleanText, createScenario, emptyStore, forgetRoot, MAX_SCENARIOS, MAX_TEXT, parseStore, previewRoot,
  presetText, putScenario, removeScenario, scenarioStatus, scenariosFor, serializeStore, textTargets, MAX_STORE_CHARS,
} from "../../../src/core/content/scenarios.ts";

function fixture(): JavDocument {
  const doc = starterDocument();
  doc.variables = {};
  doc.pages = [{ id: "p1", name: "Inicio", children: [{ id: "card", type: "frame", name: "Tarjeta", width: 400, height: 200, children: [
    { id: "title", type: "text", name: "Título", text: "Café de la casa", width: 200, height: 30 },
    { id: "body", type: "text", name: "Cuerpo", text: "Una taza", width: 200, height: 30, y: 40 },
    { id: "inst", type: "instance", ref: "missing", name: "Instancia" },
  ] } as JavNode, { id: "other", type: "frame", name: "Otra", children: [{ id: "o-t", type: "text", text: "Ajeno" }] } as JavNode] }];
  return doc;
}

test("los destinos son los textos propios de la raíz, sin entrar en instancias", () => {
  assert.deepEqual(textTargets(fixture(), "card")?.map(t => t.id), ["title", "body"]);
  assert.equal(textTargets(fixture(), "title"), null, "solo raíces");
  assert.equal(textTargets(fixture(), "nada"), null);
});

test("previsualizar no cambia el documento ni su exportación", () => {
  const doc = fixture();
  const before = JSON.stringify(doc), html = exportHtml(doc);
  const s = createScenario(doc, "card", "Largo", "long")!;
  const root = previewRoot(doc, "card", s)!;
  assert.equal((root.children![0] as JavNode).text, s.texts.title);
  assert.notEqual(s.texts.title, "Café de la casa");
  assert.equal(JSON.stringify(doc), before);
  assert.equal(exportHtml(doc), html);
});

test("los presets cubren normal, largo, vacío y error con límites", () => {
  assert.equal(presetText("normal", "Hola"), "Hola");
  assert.equal(presetText("empty", "Hola"), "");
  assert.match(presetText("error", "Hola"), /Error/);
  assert.ok(presetText("long", "x".repeat(MAX_TEXT)).length <= MAX_TEXT);
  assert.ok(presetText("long", "Hola").length > 12);
});

test("el texto es plano y acotado: sin controles, sin interpretar HTML", () => {
  assert.equal(cleanText("<b>a</b>\u0000\u202e\nb"), "<b>a</b>\nb");
  assert.equal(cleanText("y".repeat(MAX_TEXT + 50)).length, MAX_TEXT);
  const doc = fixture(), s = createScenario(doc, "card", "<img onerror=x>", "normal")!;
  s.texts.title = cleanText("<script>alert(1)</script>");
  const html = exportHtml({ ...doc, pages: [{ ...doc.pages[0], children: [previewRoot(doc, "card", s)!] }] });
  assert.ok(!html.includes("<script>alert"), "se escapa al exportar");
});

test("preferencias corruptas, enormes o con claves peligrosas se descartan", () => {
  assert.deepEqual(parseStore("{no json"), emptyStore());
  assert.deepEqual(parseStore("x".repeat(MAX_STORE_CHARS + 1)), emptyStore());
  assert.deepEqual(parseStore(JSON.stringify({ v: 1, roots: { "__proto__": [] } })), emptyStore());
  const doc = fixture(), s = createScenario(doc, "card", "Vale", "empty")!;
  const store = putScenario(emptyStore(), "d1", "card", s)!;
  const raw = JSON.parse(serializeStore(store));
  raw.roots["d1\u0000card"].push({ id: 3, name: "mal" }, { ...s, id: "s2", texts: { title: 5 } });
  assert.equal(scenariosFor(parseStore(JSON.stringify(raw)), "d1", "card").length, 1);
});

test("almacén limitado por raíz y separado por documento", () => {
  const doc = fixture();
  let store = emptyStore();
  for (let i = 0; i < MAX_SCENARIOS; i++) store = putScenario(store, "d1", "card", createScenario(doc, "card", `E${i}`, "normal")!)!;
  assert.equal(putScenario(store, "d1", "card", createScenario(doc, "card", "extra", "normal")!), null);
  assert.equal(scenariosFor(store, "d2", "card").length, 0, "otro documento no ve los escenarios");
  const first = scenariosFor(store, "d1", "card")[0];
  assert.equal(scenariosFor(removeScenario(store, "d1", "card", first.id), "d1", "card").length, MAX_SCENARIOS - 1);
  assert.equal(scenariosFor(forgetRoot(store, "d1", "card"), "d1", "card").length, 0);
});

test("estado: vigente, aplicado, cambiado o destino borrado; nunca aplicación parcial", () => {
  const doc = fixture(), s = createScenario(doc, "card", "Vacío", "empty")!;
  assert.deepEqual(scenarioStatus(doc, "card", s), { kind: "ready" });
  const changed = fixture(); (changed.pages[0].children[0].children![1] as JavNode).text = "Otro";
  assert.deepEqual(scenarioStatus(changed, "card", s), { kind: "stale", changed: ["body"], missing: [] });
  assert.equal(applyScenarioOps(changed, "card", s), null);
  const gone = fixture(); gone.pages[0].children[0].children!.splice(0, 1);
  assert.deepEqual(scenarioStatus(gone, "card", s), { kind: "stale", changed: [], missing: ["title"] });
  assert.equal(applyScenarioOps(gone, "card", s), null);
  const noRoot = fixture(); noRoot.pages[0].children.shift();
  assert.deepEqual(scenarioStatus(noRoot, "card", s), { kind: "missing-root" });
});

test("aplicar es un único lote atómico que deshace al original", () => {
  const doc = fixture(), s = createScenario(doc, "card", "Error", "error")!;
  const ops = applyScenarioOps(doc, "card", s)!;
  assert.equal(ops.length, 2);
  assert.ok(ops.every(op => op.op === "update"));
  const next = applyOps(doc, ops).doc;
  assert.equal(scenarioStatus(next, "card", s).kind, "applied");
  assert.equal((next.pages[0].children[0].children![0] as JavNode).text, s.texts.title);
  assert.equal((doc.pages[0].children[0].children![0] as JavNode).text, "Café de la casa", "el original sigue intacto para deshacer");
  assert.equal(applyScenarioOps(next, "card", s), null, "ya aplicado no repite");
});

test("el servidor rechaza el lote entero si un texto cambió entre confirmar y aplicar", () => {
  const doc = fixture(), s = createScenario(doc, "card", "Largo", "long")!;
  const ops = applyScenarioOps(doc, "card", s)!;
  const raced = fixture(); (raced.pages[0].children[0].children![1] as JavNode).text = "Cambio ajeno";
  assert.throws(() => applyOps(raced, ops), /El texto cambió/);
});
