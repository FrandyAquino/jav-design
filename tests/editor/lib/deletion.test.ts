import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import {
  chunkOps,
  confirmHint,
  confirmMessage,
  deletedMessage,
  deleteOps,
  needsConfirm,
  planDeletion,
  trimName,
} from "../../../src/editor/lib/deletion.ts";

const frame = (id: string, name: string, children: JavNode[] = []): JavNode => ({ id, type: "frame", name, x: 0, y: 0, width: 100, height: 100, children });
const rect = (id: string, name?: string): JavNode => ({ id, type: "rect", ...(name ? { name } : {}), width: 10, height: 10 });

function fixture(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Prueba",
    variables: {},
    pages: [
      {
        id: "p1",
        name: "Página 1",
        children: [
          frame("login", "Login", [rect("title", "Título"), rect("btn"), rect("hint", "Pista")]),
          frame("home", "Home", [frame("card", "Tarjeta", [rect("img", "Imagen")])]),
          frame("settings", "Ajustes"),
          rect("loose", "Suelto"),
        ],
      },
      { id: "p2", name: "Página 2", children: [frame("other", "Otra")] },
    ],
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  };
}

test("borrado: padre e hijo seleccionados → solo el padre, con sus descendientes en la cuenta", () => {
  const plan = planDeletion(fixture(), ["card", "home", "img"], "p1")!;
  assert.deepEqual(plan.ids, ["home"]);
  assert.equal(plan.nodes, 3);
  assert.equal(plan.screens, 1);
});

test("borrado: ignora ids de instancia, inexistentes, repetidos y de otras páginas", () => {
  const doc = fixture();
  assert.equal(planDeletion(doc, ["inst/child", "nope", "other"], "p1"), null);
  assert.deepEqual(planDeletion(doc, ["btn", "btn"], "p1")!.ids, ["btn"]);
  // Página desconocida (aún no llegó el doc): no filtra.
  assert.deepEqual(planDeletion(doc, ["other"], "zzz")!.ids, ["other"]);
});

test("borrado: restore son insert (no undo) con padre, página e índice, por índice ascendente", () => {
  const doc = fixture();
  const plan = planDeletion(doc, ["hint", "title", "settings"], "p1")!;
  assert.ok(plan.restore.every((op) => op.op === "insert"));
  assert.deepEqual(
    plan.restore.map((op) => (op.op === "insert" ? [op.parent, op.page, op.index, (op.node as JavNode).id] : null)),
    [
      [null, "p1", 2, "settings"],
      ["login", "p1", 0, "title"],
      ["login", "p1", 2, "hint"],
    ],
  );
  // El clon no comparte referencias con el documento.
  const restored = plan.restore[0];
  assert.ok(restored.op === "insert" && restored.node !== doc.pages[0].children[2]);

  const deleted = applyOps(doc, deleteOps(plan)).doc;
  const back = applyOps(deleted, plan.restore).doc;
  assert.deepEqual(back.pages, doc.pages);
});

test("borrado: restaurar sigue funcionando si un agente cambió algo después", () => {
  const doc = fixture();
  const plan = planDeletion(doc, ["login"], "p1")!;
  let next = applyOps(doc, deleteOps(plan)).doc;
  next = applyOps(next, [{ op: "update", id: "home", props: { name: "Inicio" } }]).doc;
  next = applyOps(next, plan.restore).doc;
  assert.equal(next.pages[0].children[0].id, "login");
  assert.equal(next.pages[0].children[1].name, "Inicio");
});

test("borrado: etiquetas para 1, 2 y 3+ capas y pantallas", () => {
  const doc = fixture();
  assert.equal(deletedMessage(planDeletion(doc, ["login"], "p1")!), "Borraste «Login»");
  assert.equal(deletedMessage(planDeletion(doc, ["login", "home"], "p1")!), "Borraste «Login» y «Home»");
  assert.equal(deletedMessage(planDeletion(doc, ["login", "home", "settings"], "p1")!), "Borraste 3 pantallas");
  assert.equal(deletedMessage(planDeletion(doc, ["login", "home", "loose"], "p1")!), "Borraste 3 capas");
  assert.equal(deletedMessage(planDeletion(doc, ["login"], "p1")!, true), "Cortaste «Login»");
  assert.equal(deletedMessage(planDeletion(doc, ["title", "btn", "hint"], "p1")!, true), "Cortaste 3 capas");
  // Sin nombre: el tipo en español.
  assert.equal(deletedMessage(planDeletion(doc, ["btn"], "p1")!), "Borraste «Rectángulo»");
});

test("borrado: nombres recortados a 32 con «…» y completos en names", () => {
  const long = "Pantalla de bienvenida con un nombre larguísimo";
  const doc = fixture();
  doc.pages[0].children[0].name = long;
  const plan = planDeletion(doc, ["login"], "p1")!;
  assert.deepEqual(plan.names, [long]);
  const shown = plan.label.slice(1, -1);
  assert.equal(Array.from(shown).length <= 32, true);
  assert.ok(shown.endsWith("…"));
  assert.equal(trimName("Corto"), "Corto");
  assert.equal(trimName("x".repeat(32)), "x".repeat(32));
  assert.equal(trimName("x".repeat(33)), `${"x".repeat(31)}…`);
});

test("borrado: confirma con 2+ pantallas o 300+ nodos", () => {
  const doc = fixture();
  assert.equal(needsConfirm(planDeletion(doc, ["login"], "p1")!), false);
  assert.equal(needsConfirm(planDeletion(doc, ["login", "loose"], "p1")!), false);
  const two = planDeletion(doc, ["login", "home"], "p1")!;
  assert.equal(needsConfirm(two), true);
  assert.equal(confirmMessage(two), "¿Borrar «Login» y «Home» (7 capas)?");
  assert.equal(confirmMessage(planDeletion(doc, ["login", "home", "settings"], "p1")!), "¿Borrar 3 pantallas (8 capas)?");

  const big = (n: number) => {
    const d = fixture();
    d.pages[0].children[0].children = Array.from({ length: n }, (_, i) => rect(`r${i}`));
    return planDeletion(d, ["login"], "p1")!;
  };
  assert.equal(big(298).nodes, 299);
  assert.equal(needsConfirm(big(298)), false);
  assert.equal(needsConfirm(big(299)), true);
  assert.equal(confirmMessage(big(341)), "¿Borrar «Login» (342 capas)?");
});

test("borrado: pista de confirmación según plataforma", () => {
  assert.equal(confirmHint(true), "Pulsa `⌫` otra vez para confirmar");
  assert.equal(confirmHint(false), "Pulsa `Supr` otra vez para confirmar");
});

test("borrado: 3+ capas que no son pantallas no repiten «capas» en la confirmación", () => {
  const doc = fixture();
  const plan = planDeletion(doc, ["title", "btn", "hint"], "p1")!;
  assert.equal(plan.label, "3 capas");
  assert.equal(confirmMessage(plan), "¿Borrar 3 capas con 3 elementos?");
});

test("borrado: chunkOps respeta el máximo de ops y de nodos creados sin cambiar el orden", () => {
  const dels = Array.from({ length: 95 }, (_, i) => ({ op: "delete" as const, id: `n${i}` }));
  const chunks = chunkOps(dels, 40);
  assert.deepEqual(chunks.map((c) => c.length), [40, 40, 15]);
  assert.deepEqual(chunks.flat(), dels);
  const ins = (kids: number) => ({ op: "insert" as const, parent: null, node: frame(`f${kids}`, "F", Array.from({ length: kids }, (_, i) => rect(`k${kids}-${i}`))) });
  // 3 inserts de 5 nodos con tope 10: 2 + 1.
  assert.deepEqual(chunkOps([ins(4), ins(4), ins(4)], 40, 10).map((c) => c.length), [2, 1]);
  assert.deepEqual(chunkOps([]), []);
});
