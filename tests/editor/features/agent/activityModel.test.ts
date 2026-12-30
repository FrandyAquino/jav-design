import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityCounts, activityKind, authorLabel, descriptionParts, filterActivity, groupByDay, sessionSummary, summaryLine,
} from "../../../../src/editor/features/agent/activityModel.ts";

const at = (h: number, m: number, s = 0, day = 15) => new Date(2026, 11, day, h, m, s).toISOString();
const entry = (summary: string, time: string, agent = "Tú") => ({ summary, at: time, agent });

test("activityKind: el chip sale del verbo, también tras «ó» (sin \\b ASCII)", () => {
  assert.deepEqual(activityKind("insertó frame «Frame» en el canvas"), { label: "Crear", icon: "create", category: "create", text: "insertó frame «Frame» en el canvas" });
  assert.equal(activityKind("borró frame «Frame»").label, "Borrar");
  assert.equal(activityKind("borró frame «Frame»").category, "delete");
  assert.equal(activityKind("movió frame «a» al canvas").label, "Mover");
  assert.equal(activityKind("cambió el borde de frame «div»").label, "Borde");
  assert.equal(activityKind("cambió el relleno de frame «div»").label, "Relleno");
  assert.equal(activityKind("cambió el tamaño de letra de texto «t»").label, "Texto");
  assert.equal(activityKind("cambió el ancho y el alto de frame «div»").label, "Tamaño");
  assert.equal(activityKind("Deshacer").category, "history");
  assert.equal(activityKind("algo que no reconozco").label, "Editar");
});

test("activityKind: solo posición es mover; posición y otra cosa no", () => {
  assert.equal(activityKind("cambió la posición X y la posición Y de frame «div»").label, "Mover");
  assert.equal(activityKind("cambió la posición X de frame «div»").label, "Mover");
  assert.equal(activityKind("cambió la posición X y el ancho de frame «div»").label, "Editar");
  assert.equal(activityKind("cambió la posición X y la posición Y de frame «div»").text, "cambió X e Y de frame «div»");
  assert.equal(activityKind("cambió la posición Y de frame «div»").text, "cambió Y de frame «div»");
});

test("activityKind: la intención es el chip y la familia sale del verbo", () => {
  const k = activityKind("Pegar de Pen · insertó frame «div» con 11 nodos en el canvas");
  assert.equal(k.label, "Pegar de Pen");
  assert.equal(k.icon, "paste");
  assert.equal(k.category, "create");
  assert.equal(k.text, "insertó frame «div» con 11 nodos en el canvas");
  // Un «·» que no precede a un verbo conocido no es una intención.
  assert.equal(activityKind("Kit Folio · algo").label, "Kit");
  assert.equal(activityKind("Una intención larguísima que no cabe en el chip · borró frame «x»").label.length, 24);
});

test("descriptionParts destaca lo que va entre comillas", () => {
  assert.deepEqual(descriptionParts("cambió el borde de frame «div»"), [
    { text: "cambió el borde de frame ", strong: false },
    { text: "«div»", strong: true },
  ]);
  assert.deepEqual(descriptionParts("sin comillas"), [{ text: "sin comillas", strong: false }]);
});

test("filtro y contadores por actor del servidor; la etiqueta «Persona» sigue siendo de la firma del editor", () => {
  const list = [{ ...entry("borró x", at(10, 0)), actor: "human" as const }, { ...entry("borró y", at(10, 1), "Lía"), actor: "agent" as const }, { ...entry("borró z", at(10, 2)), actor: "human" as const }];
  assert.deepEqual(activityCounts(list), { all: 3, people: 2, agents: 1 });
  assert.equal(filterActivity(list, "agents").length, 1);
  assert.equal(filterActivity(list, "people").length, 2);
  assert.equal(authorLabel("Tú"), "Persona");
  assert.equal(authorLabel("Lía"), "Lía");
});

test("groupByDay: días locales con rango de horas (el más reciente primero)", () => {
  const now = new Date(2026, 11, 15, 18, 0).getTime();
  const days = groupByDay([entry("a", at(15, 43, 58)), entry("b", at(15, 34, 35)), entry("c", at(9, 0, 0, 14))], now);
  assert.equal(days.length, 2);
  assert.equal(days[0]!.label, "Hoy · 15 dic");
  assert.equal(days[0]!.range, "15:34 – 15:43");
  assert.equal(days[1]!.label, "Ayer · 14 dic");
  assert.equal(days[1]!.range, "09:00");
});

test("sessionSummary: crear y pegar comparten familia; a igual número manda lo más reciente", () => {
  const list = [
    entry("insertó frame «Frame» en el canvas", at(15, 34, 35)),
    entry("cambió la posición X y la posición Y de frame «Frame»", at(15, 34, 38)),
    entry("Pegar de Pen · insertó frame «div» con 258 nodos en el canvas", at(15, 35, 3)),
    entry("borró frame «Frame»", at(15, 35, 5)),
    entry("cambió la posición X y la posición Y de frame «div»", at(15, 35, 10)),
    entry("cambió el borde de frame «div»", at(15, 43, 56)),
    entry("cambió el borde de frame «div»", at(15, 43, 58)),
  ];
  const s = sessionSummary(list);
  assert.equal(s.total, 7);
  assert.equal(s.minutes, 9);
  assert.deepEqual(s.slices.map((x) => `${x.label} ${x.count}`), ["Borde 2", "Mover 2", "Crear y pegar 2", "Borrar 1"]);
  assert.equal(summaryLine(s.total, s.minutes), "7 cambios · 9 min");
  assert.equal(summaryLine(1, 0), "1 cambio · menos de 1 min");
  assert.equal(summaryLine(40, 65), "40 cambios · 1 h 5 min");
});
