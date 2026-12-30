import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { auditDesign } from "../../../../src/core/agents/designAudit.ts";
import {
  acceptAudit, auditFreshness, boundedTargets, createEnvelope, findingEvidence, freshnessLabel, recallAudit, rememberAudit, resolveTarget, RULE_LABELS,
} from "../../../../src/editor/features/creative/auditNavigation.ts";

function fixture(): JavDocument {
  const doc = starterDocument();
  doc.variables = {};
  doc.pages = [
    { id: "p1", name: "Inicio", children: [{ id: "frame", type: "frame", name: "Oferta", fill: "#ffffff", width: 400, height: 200, children: [
      { id: "gray", type: "text", name: "Título", text: "Café", color: "#999999", fontSize: 16, width: 120, height: 30 },
      { id: "long", type: "text", name: "Largo", text: "Un texto muy largo que no cabe en una caja tan estrecha y baja", fontSize: 16, x: 0, y: 100, width: 40, height: 20, color: "#000000" },
    ] } as JavNode] },
    { id: "p2", name: "Otra", children: [{ id: "far", type: "rect", name: "Lejos", width: 10, height: 10 } as JavNode] },
  ];
  return doc;
}
const renamed = (doc: JavDocument, id: string, name: string): JavDocument => {
  const copy = structuredClone(doc);
  const visit = (nodes: JavNode[]) => { for (const n of nodes) { if (n.id === id) n.name = name; if (n.children) visit(n.children); } };
  for (const p of copy.pages) visit(p.children);
  return copy;
};
const without = (doc: JavDocument, id: string): JavDocument => {
  const copy = structuredClone(doc);
  const visit = (nodes: JavNode[]): JavNode[] => nodes.filter(n => n.id !== id).map(n => n.children ? { ...n, children: visit(n.children) } : n);
  for (const p of copy.pages) p.children = visit(p.children);
  return copy;
};

test("auditoría accionable: contraste y desborde sembrados llegan a su capa con evidencia; el texto queda estimado", () => {
  const doc = fixture();
  const report = auditDesign(doc, { ids: ["frame"] });
  const contrast = report.findings.find(f => f.kind === "contrast")!;
  const overflow = report.findings.find(f => f.kind === "text-overflow")!;
  assert.deepEqual(contrast.nodeIds, ["gray"]);
  assert.match(findingEvidence(contrast)[0]!, /^Contraste \d\.\d\d:1 \(mínimo 4\.5:1\)$/);
  assert.match(findingEvidence(contrast).at(-1)!, /modelo del documento, no sobre el render/);
  assert.equal(overflow.measurement, "estimated");
  assert.match(findingEvidence(overflow).join(" "), /Estimación por caracteres: sin medir el render/);
  assert.equal(RULE_LABELS[overflow.kind], "Texto desbordado");
  const view = { docId: "d1", pageId: "p1", doc, sequence: 4 };
  const env = createEnvelope(view, ["frame"], { revision: "e-4", sequence: 4 })!;
  const r = resolveTarget(env, view, contrast.nodeIds[0]!);
  assert.equal(r.status, "ok");
  assert.ok(r.status === "ok" && r.selectId === "gray" && !r.otherPage && !r.renamed && r.name === "Título");
});

test("auditoría accionable: una respuesta tardía nunca se adjunta a otro documento ni a otra página", () => {
  const doc = fixture();
  const env = createEnvelope({ docId: "d1", pageId: "p1", doc, sequence: 4 }, null, { revision: "e-4", sequence: 4 })!;
  assert.equal(acceptAudit(env, { docId: "d2", pageId: "p1", doc, sequence: 4 }, "e-4"), null);
  assert.equal(acceptAudit(env, { docId: "d1", pageId: "p2", doc, sequence: 4 }, "e-4"), null);
  assert.equal(acceptAudit(env, { docId: "d1", pageId: "p1", doc: null, sequence: null }, "e-4"), null);
});

test("auditoría accionable: solo la revisión analizada por el servidor igual a la confirmada acredita «actual»", () => {
  const doc = fixture();
  const view = { docId: "d1", pageId: "p1", doc, sequence: 4 };
  const env = createEnvelope(view, null, { revision: "e-4", sequence: 4 })!;
  const ok = acceptAudit(env, view, "e-4")!;
  assert.equal(auditFreshness(ok, view), "current");
  // El servidor leyó un commit que el editor aún no tenía: misma secuencia local, otra revisión analizada.
  const newer = acceptAudit(env, view, "e-5")!;
  assert.equal(auditFreshness(newer, view), "unverified");
  assert.match(freshnessLabel("unverified", newer), /Sin verificar/);
  // Respuesta reutilizada sin revisión, o sin confirmación previa: nunca «actual».
  assert.equal(auditFreshness(acceptAudit(env, view, undefined)!, view), "unverified");
  const unconfirmed = createEnvelope(view, null, null)!;
  assert.equal(auditFreshness(acceptAudit(unconfirmed, view, "e-4")!, view), "unverified");
  // Una secuencia posterior o una reconexión sin sincronizar la dejan desactualizada.
  assert.equal(auditFreshness(ok, { ...view, sequence: 5 }), "stale");
  assert.equal(auditFreshness(ok, { ...view, sequence: null }), "stale");
});

test("auditoría accionable: revisión nueva, renombre, borrado, otra página y otro documento", () => {
  const doc = fixture();
  const view = { docId: "d1", pageId: "p1", doc, sequence: 4 };
  const env = acceptAudit(createEnvelope(view, null, { revision: "e-4", sequence: 4 })!, view, "e-4")!;
  assert.equal(auditFreshness(env, view), "current");
  const next = renamed(doc, "gray", "Titular");
  const nextView = { ...view, doc: next, sequence: 5 };
  assert.equal(auditFreshness(env, nextView), "stale");
  const r = resolveTarget(env, nextView, "gray");
  assert.ok(r.status === "ok" && r.renamed && r.previousName === "Título" && r.name === "Titular");
  const gone = resolveTarget(env, { ...view, doc: without(doc, "gray") }, "gray");
  assert.deepEqual(gone, { status: "missing", id: "gray", previousName: "Título" });
  const far = resolveTarget(env, view, "far");
  assert.ok(far.status === "ok" && far.otherPage && far.pageId === "p2" && far.pageName === "Otra");
  assert.deepEqual(resolveTarget(env, { docId: "d2", pageId: "p1", doc, sequence: 4 }, "gray"), { status: "foreign", id: "gray" });
  assert.equal(auditFreshness(env, { docId: "d2", pageId: "p1", doc, sequence: 4 }), "foreign");
});

test("auditoría accionable: un homónimo no sustituye a la capa borrada", () => {
  const doc = fixture();
  const env = createEnvelope({ docId: "d1", pageId: "p1", doc, sequence: 1 }, null, null)!;
  const twin = without(doc, "gray");
  twin.pages[0]!.children[0]!.children!.push({ id: "gray-2", type: "text", name: "Título", text: "Café", width: 10, height: 10 } as JavNode);
  assert.equal(resolveTarget(env, { docId: "d1", pageId: "p1", doc: twin, sequence: 2 }, "gray").status, "missing");
});

test("auditoría accionable: lista de capas acotada y sin duplicados; el informe recordado es del documento abierto", () => {
  const ids = Array.from({ length: 20 }, (_, i) => `n${i % 15}`);
  assert.deepEqual(boundedTargets(ids), { shown: ["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7"], hidden: 7 });
  const doc = fixture();
  const env = createEnvelope({ docId: "d1", pageId: "p1", doc, sequence: 1 }, ["frame"], null)!;
  rememberAudit({ envelope: env, report: auditDesign(doc), lastTarget: "gray" });
  assert.equal(recallAudit("d1")?.lastTarget, "gray");
  assert.equal(recallAudit("d2"), null);
  assert.equal(recallAudit("d1"), null);
});

test("auditoría accionable: una capa interna de instancia conserva su ruta exacta para seleccionar y centrar", () => {
  const doc = fixture();
  doc.pages[0]!.children.push(
    { id: "cmp", type: "frame", reusable: true, name: "Botón", fill: "#ffffff", width: 120, height: 32, x: 600, children: [{ id: "cmp-label", type: "text", name: "Etiqueta", text: "OK", color: "#cccccc", fontSize: 14, width: 60, height: 20 }] } as JavNode,
    { id: "inst", type: "instance", ref: "cmp", name: "Botón 1", x: 600, y: 100 } as JavNode,
  );
  const view = { docId: "d1", pageId: "p1", doc, sequence: 1 };
  const env = createEnvelope(view, null, null)!;
  const r = resolveTarget(env, view, "inst/cmp-label");
  assert.ok(r.status === "ok", JSON.stringify(r));
  assert.equal(r.selectId, "inst/cmp-label");
  assert.equal(r.viaInstance, true);
  assert.equal(r.name, "Etiqueta");
  assert.equal(r.instanceName, "Botón 1");
});

test("auditoría accionable: tras reinicio o reconexión, la misma secuencia numérica con otro snapshot no vuelve a «actual»", () => {
  const doc = fixture();
  const view = { docId: "d1", pageId: "p1", doc, sequence: 4 };
  const ok = acceptAudit(createEnvelope(view, null, { revision: "e1-4", sequence: 4 })!, view, "e1-4")!;
  assert.equal(auditFreshness(ok, view), "current");
  assert.equal(auditFreshness(ok, { ...view, sequence: null }), "stale");
  // El servidor reinició y repite la secuencia 4 con otro contenido: el snapshot es otro objeto.
  const restarted = { ...view, doc: renamed(doc, "gray", "Otro"), sequence: 4 };
  assert.equal(auditFreshness(ok, restarted), "stale");
  // Incluso con el mismo contenido, un snapshot nuevo no reacredita sin volver a confirmar.
  assert.equal(auditFreshness(ok, { ...view, doc: structuredClone(doc), sequence: 4 }), "stale");
});
