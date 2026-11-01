import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, CheckpointInfo } from "../../../../src/core/agents/chat.ts";
import {
  changedLine,
  changedText,
  checkpointAnchors,
  conflictTip,
  revertBlock,
  revertLabel,
  revertToast,
  revertedLine,
} from "../../../../src/editor/features/agent/checkpointModel.ts";

const cp = (id: string, itemId: number, extra: Partial<CheckpointInfo> = {}): CheckpointInfo => ({
  id,
  itemId,
  docId: "d1",
  docName: "Landing",
  changed: 12,
  state: "ready",
  ...extra,
});
const item = (id: number, kind: ChatItem["kind"]): ChatItem => ({ id, kind, text: "x", at: "2026-10-31T00:00:00.000Z" });
const nova = { agentName: "Nova" };
const ok = { running: false, activeDocId: "d1", connected: true, pending: false };

test("changedText: capas en singular y plural; desglose si llega", () => {
  assert.equal(changedText({ changed: 12 }), "12 capas");
  assert.equal(changedText({ changed: 1 }), "1 capa");
  assert.equal(changedText({ changed: 3, nodes: 0, variables: 3 }), "3 variables");
  assert.equal(changedText({ changed: 15, nodes: 12, variables: 3 }), "12 capas y 3 variables");
  assert.equal(changedLine(nova, { changed: 12 }), "Nova cambió 12 capas en este encargo");
  assert.equal(changedLine({}, { changed: 1 }), "El agente cambió 1 capa en este encargo");
  assert.equal(revertLabel(nova), "Deshacer lo que hizo Nova");
});

test("checkpointAnchors: barra tras el último mensaje del encargo, antes del siguiente de la persona", () => {
  const items = [item(1, "user"), item(2, "assistant"), item(3, "tool"), item(4, "user"), item(5, "assistant"), item(6, "user")];
  const a = checkpointAnchors(items, [cp("c1", 1), cp("c2", 4), cp("c3", 6)]);
  assert.deepEqual([...a.entries()].map(([k, v]) => [k, v.map((c) => c.id)]), [[3, ["c1"]], [5, ["c2"]], [6, ["c3"]]]);
});

test("checkpointAnchors: abiertos, sin cambios o sin mensaje no pintan; solo los 3 últimos encargos", () => {
  const items = [1, 2, 3, 4, 5].map((id) => item(id, "user"));
  const a = checkpointAnchors(items, [cp("c1", 1), cp("c2", 2), cp("c3", 3), cp("c4", 4), cp("c5", 5, { state: "open" }), cp("c9", 99)]);
  assert.deepEqual([...a.keys()], [2, 3, 4]);
  assert.equal(checkpointAnchors(items, [cp("c0", 1, { changed: 0 })]).size, 0);
  assert.equal(checkpointAnchors(items, [cp("cb", 1, { changed: 0, tooBig: true })]).size, 1);
  assert.equal(checkpointAnchors(items, undefined).size, 0);
});

test("checkpointAnchors: un encargo con dos documentos lleva dos barras seguidas", () => {
  const a = checkpointAnchors([item(1, "user"), item(2, "assistant")], [cp("c1", 1), cp("c2", 1, { docId: "d2" })]);
  assert.deepEqual(a.get(2)!.map((c) => c.id), ["c1", "c2"]);
});

test("revertBlock: motivos en orden y null cuando se puede", () => {
  assert.equal(revertBlock(nova, cp("c", 1), ok), null);
  assert.equal(revertBlock(nova, cp("c", 1), { ...ok, running: true }), "Detén a Nova para deshacer su trabajo");
  assert.equal(revertBlock(nova, cp("c", 1, { state: "open" }), ok), "Detén a Nova para deshacer su trabajo");
  assert.equal(revertBlock(nova, cp("c", 1), { ...ok, activeDocId: "d2" }), "Abre «Landing» para deshacer este encargo");
  assert.equal(revertBlock(nova, cp("c", 1, { tooBig: true }), { ...ok, running: true }), "Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z");
  assert.equal(revertBlock(nova, cp("c", 1, { changed: 0 }), ok), "Este encargo no cambió nada que deshacer");
  assert.equal(revertBlock(nova, cp("c", 1, { state: "reverted" }), ok), "Ya deshiciste este encargo");
  assert.equal(revertBlock(nova, cp("c", 1), { ...ok, connected: false }), "Sin conexión");
  assert.equal(revertBlock(nova, cp("c", 1), { ...ok, pending: true }), "Deshaciendo…");
});

test("textos del resultado: aviso, barra deshecha y tip de conflictos", () => {
  const c = (n: number) => ({ id: `n${n}`, name: `Capa ${n}`, reason: "la cambiaste después" });
  assert.equal(revertToast(nova, { changed: 12 }, { conflicts: [] }), "Deshiciste lo que hizo Nova (12 capas)");
  assert.equal(revertToast(nova, { changed: 12 }, { conflicts: [c(1), c(2)] }), "Deshiciste lo que hizo Nova salvo 2 capas que cambiaron después");
  assert.equal(revertToast(nova, { changed: 12 }, { conflicts: [c(1)] }), "Deshiciste lo que hizo Nova salvo 1 capa que cambió después");
  assert.equal(revertedLine({ changed: 12 }, null), "Deshecho · 12 capas");
  assert.equal(revertedLine({ changed: 12 }, []), "Deshecho · 12 capas");
  assert.equal(revertedLine({ changed: 12 }, [c(1), c(2)]), "Deshecho · 2 capas se quedaron como estaban");
  assert.equal(revertedLine({ changed: 12 }, [c(1)]), "Deshecho · 1 capa se quedó como estaba");
  assert.equal(conflictTip([]), null);
  assert.equal(conflictTip([c(1)]), "Capa 1: la cambiaste después");
  const tip = conflictTip([1, 2, 3, 4, 5, 6, 7].map(c))!;
  assert.equal(tip.split("\n").length, 6);
  assert.equal(tip.split("\n").at(-1), "y 2 más");
});
