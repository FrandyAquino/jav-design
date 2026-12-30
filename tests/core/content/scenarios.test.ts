import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument, starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import {
  applyScenarioOps, validText, createScenario, emptyStore, forgetRoot, MAX_SCENARIOS, MAX_TEXT, parseStore, previewRoot,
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
  const s = ok(createScenario(doc, "card", "Largo", "long"));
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
  assert.equal(validText("<b>a</b>\nb"), true);
  assert.equal(validText("a\u0000b") || validText("a\u202eb") || validText("y".repeat(MAX_TEXT + 1)), false);
  const doc = fixture(), s = ok(createScenario(doc, "card", "<img onerror=x>", "normal"));
  s.texts.title = "<script>alert(1)</script>";
  const html = exportHtml({ ...doc, pages: [{ ...doc.pages[0], children: [previewRoot(doc, "card", s)!] }] });
  assert.ok(!html.includes("<script>alert"), "se escapa al exportar");
});

test("preferencias corruptas, enormes o con claves peligrosas se descartan", () => {
  assert.deepEqual(parseStore("{no json"), emptyStore());
  assert.deepEqual(parseStore("x".repeat(MAX_STORE_CHARS + 1)), emptyStore());
  assert.deepEqual(parseStore(JSON.stringify({ v: 1, roots: { "__proto__": [] } })), emptyStore());
  const doc = fixture(), s = ok(createScenario(doc, "card", "Vale", "empty"));
  const store = putScenario(emptyStore(), "d1", "card", s)!;
  const raw = JSON.parse(serializeStore(store));
  raw.roots["d1\u0000card"].push({ id: 3, name: "mal" }, { ...s, id: "s2", texts: { title: 5 } });
  assert.equal(scenariosFor(parseStore(JSON.stringify(raw)), "d1", "card").length, 1);
});

test("almacén limitado por raíz y separado por documento", () => {
  const doc = fixture();
  let store = emptyStore();
  for (let i = 0; i < MAX_SCENARIOS; i++) store = putScenario(store, "d1", "card", ok(createScenario(doc, "card", `E${i}`, "normal")))!;
  assert.equal(putScenario(store, "d1", "card", ok(createScenario(doc, "card", "extra", "normal"))), null);
  assert.equal(scenariosFor(store, "d2", "card").length, 0, "otro documento no ve los escenarios");
  const first = scenariosFor(store, "d1", "card")[0];
  assert.equal(scenariosFor(removeScenario(store, "d1", "card", first.id), "d1", "card").length, MAX_SCENARIOS - 1);
  assert.equal(scenariosFor(forgetRoot(store, "d1", "card"), "d1", "card").length, 0);
});

test("estado: vigente, aplicado, cambiado o destino borrado; nunca aplicación parcial", () => {
  const doc = fixture(), s = ok(createScenario(doc, "card", "Vacío", "empty"));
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
  const doc = fixture(), s = ok(createScenario(doc, "card", "Error", "error"));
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
  const doc = fixture(), s = ok(createScenario(doc, "card", "Largo", "long"));
  const ops = applyScenarioOps(doc, "card", s)!;
  const raced = fixture(); (raced.pages[0].children[0].children![1] as JavNode).text = "Cambio ajeno";
  assert.throws(() => applyOps(raced, ops), /El texto cambió/);
});

// Revisión de c12ba025: alcance atómico, límite del lote y base exacta.
import { MAX_OPS_PER_BATCH } from "../../../src/core/operations/limits.ts";
import { scopeOf } from "../../../src/core/content/scenarios.ts";

const card = (d: JavDocument) => d.pages[0].children[0];
const ok = (r: ReturnType<typeof createScenario>) => { assert.ok(r && "scenario" in r, JSON.stringify(r)); return r.scenario; };

test("alcance: un texto movido a otra raíz de la misma página rechaza el lote entero", () => {
  const doc = fixture(), s = ok(createScenario(doc, "card", "Largo", "long"));
  const ops = applyScenarioOps(doc, "card", s)!;
  assert.ok(ops.every(op => op.op === "update" && op.expectedScope?.root === "card" && op.expectedScope.page === "p1"));
  const moved = fixture(); const [t] = card(moved).children!.splice(0, 1); moved.pages[0].children[1].children!.push(t);
  assert.throws(() => applyOps(moved, ops), /fuera de su raíz/);
});

test("alcance: raíz borrada, cambiada de tipo, movida de página o texto dentro de una instancia", () => {
  const doc = fixture(), ops = applyScenarioOps(doc, "card", ok(createScenario(doc, "card", "E", "error")))!;
  const gone = fixture(); gone.pages[0].children.shift(); gone.pages[0].children.push({ id: "holder", type: "frame", children: card(fixture()).children!.slice(0, 2).map(n => ({ ...n })) } as JavNode);
  gone.pages[0].children = gone.pages[0].children.filter(n => n.id !== "card");
  assert.throws(() => applyOps(gone, ops), /fuera de su raíz/);
  const otherPage = fixture(); otherPage.pages.push({ id: "p2", name: "Dos", children: [otherPage.pages[0].children.shift()!] });
  assert.throws(() => applyOps(otherPage, ops), /fuera de su raíz/);
  const group = fixture(); (card(group) as { type: string }).type = "group";
  assert.throws(() => applyOps(group, ops), /fuera de su raíz/);
});

test("límite: una raíz con más textos que el lote no admite escenarios", () => {
  const doc = fixture();
  card(doc).children = Array.from({ length: MAX_OPS_PER_BATCH + 1 }, (_, i) => ({ id: `t${i}`, type: "text", text: `T${i}` }) as JavNode);
  assert.equal(scopeOf(doc, "card")!.tooMany, true);
  assert.match((createScenario(doc, "card", "Largo", "long") as { error: string }).error, /40/);
  card(doc).children!.pop();
  assert.equal(applyScenarioOps(doc, "card", ok(createScenario(doc, "card", "Largo", "long")))!.length, MAX_OPS_PER_BATCH);
});

test("base exacta: CRLF sobrevive a guardar y releer; lo no admitido se rechaza antes de crear", () => {
  const doc = fixture(); (card(doc).children![0] as JavNode).text = "Línea\r\nDos";
  const s = ok(createScenario(doc, "card", "Normal", "normal"));
  assert.equal(s.texts.title, "Línea\r\nDos");
  const back = scenariosFor(parseStore(serializeStore(putScenario(emptyStore(), "d", "card", s)!)), "d", "card")[0];
  assert.deepEqual(back, s);
  assert.equal(scenarioStatus(doc, "card", back).kind, "ready");
  (card(doc).children![0] as JavNode).text = "x".repeat(MAX_TEXT + 1);
  assert.match((createScenario(doc, "card", "Normal", "normal") as { error: string }).error, /Título/);
  (card(doc).children![0] as JavNode).text = "a\u202eb";
  assert.ok("error" in createScenario(doc, "card", "Normal", "normal"));
  const raw = JSON.parse(serializeStore(putScenario(emptyStore(), "d", "card", s)!));
  raw.roots["d\u0000card"][0].baseline.title = "x".repeat(MAX_TEXT + 1);
  assert.equal(scenariosFor(parseStore(JSON.stringify(raw)), "d", "card").length, 0, "se descarta, nunca se recorta");
});

test("instancias excluidas se cuentan para avisar", () => {
  assert.equal(scopeOf(fixture(), "card")!.skipped, 1);
});

test("texto ausente equivale a vacío: el escenario se aplica entero con applyOps real", () => {
  const doc = applyOps(fixture(), [{ op: "insert", parent: "card", node: { id: "bare", type: "text", name: "Sin texto" } }]).doc;
  assert.equal(Object.hasOwn(locateText(doc, "bare"), "text"), false, "el nodo no tiene propiedad text");
  for (const preset of ["long", "error"] as const) {
    const s = ok(createScenario(doc, "card", preset, preset));
    assert.equal(scenarioStatus(doc, "card", s).kind, "ready");
    const next = applyOps(doc, applyScenarioOps(doc, "card", s)!).doc;
    assert.equal(locateText(next, "bare").text, s.texts.bare);
    assert.equal(scenarioStatus(next, "card", s).kind, "applied");
  }
});

test("ausente frente a vacío en concurrencia: equivalentes; un texto real ajeno sigue rechazando", () => {
  const doc = applyOps(fixture(), [{ op: "insert", parent: "card", node: { id: "bare", type: "text" } }]).doc;
  const ops = applyScenarioOps(doc, "card", ok(createScenario(doc, "card", "E", "error")))!;
  const emptied = applyOps(doc, [{ op: "update", id: "bare", props: { text: "" } }]).doc;
  assert.doesNotThrow(() => applyOps(emptied, ops), "ausente → vacío no cambia lo que se ve");
  const filled = applyOps(doc, [{ op: "update", id: "bare", props: { text: "Ajeno" } }]).doc;
  assert.throws(() => applyOps(filled, ops), /El texto cambió/);
  const withEmpty = fixture(); (card(withEmpty).children![0] as JavNode).text = "";
  const ops2 = applyScenarioOps(withEmpty, "card", ok(createScenario(withEmpty, "card", "E", "error")))!;
  const cleared = applyOps(withEmpty, [{ op: "update", id: "title", props: { text: null } }]).doc;
  assert.doesNotThrow(() => applyOps(cleared, ops2), "vacío → ausente también es equivalente");
});

function locateText(d: JavDocument, id: string): JavNode {
  return card(d).children!.find(n => n.id === id)!;
}

test("vista previa y aplicar dejan el mismo formato por tramos", () => {
  const doc = blankDocument("Tramos");
  doc.pages[0]!.children = [{ id: "root", type: "frame", children: [
    { id: "t", type: "text", text: "Hello world", textRuns: [{ start: 6, end: 11, bold: true }] },
    { id: "gone", type: "text", text: "adiós", textRuns: [{ start: 0, end: 5, italic: true }] },
  ] }];
  const made = createScenario(doc, "root", "Largo", "normal");
  assert.ok("scenario" in made);
  const s = { ...made.scenario, texts: { t: "Hello brave world", gone: "" } };
  const preview = previewRoot(doc, "root", s)!.children!;
  const applied = applyOps(doc, applyScenarioOps(doc, "root", s)!).doc.pages[0]!.children[0]!.children!;
  assert.deepEqual(preview.map((n) => [n.text, n.textRuns]), applied.map((n) => [n.text, n.textRuns]));
  assert.deepEqual(preview[0]!.textRuns, [{ start: 12, end: 17, bold: true }]);
  assert.equal(doc.pages[0]!.children[0]!.children![0]!.text, "Hello world");
});
