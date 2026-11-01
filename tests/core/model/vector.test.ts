import assert from "node:assert/strict";
import { test } from "node:test";
import {
  disallowedVectorKeys, isVector, isVectorType, MAX_BOOLEAN_OPERANDS, MAX_COORD, MAX_FLATTEN_VERTICES, MAX_PATH_DATA,
  MAX_PATH_POINTS, MAX_POINT_COUNT, MAX_SUBPATHS, MIN_POINT_COUNT, PATH_KEYS, pathPointTotal, POLYGON_KEYS, STAR_KEYS,
  VECTOR_TYPES, vectorPropProblem,
} from "../../../src/core/model/vector.ts";
import { NODE_TYPES, PROP_KEYS } from "../../../src/core/model/schema.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

test("límites de la spec 020 · D1", () => {
  assert.equal(MAX_SUBPATHS, 100);
  assert.equal(MAX_PATH_POINTS, 5000);
  assert.equal(MAX_COORD, 100_000);
  assert.equal(MAX_PATH_DATA, 200_000);
  assert.equal(MAX_POINT_COUNT, 60);
  assert.equal(MIN_POINT_COUNT, 3);
  assert.equal(MAX_BOOLEAN_OPERANDS, 32);
  assert.equal(MAX_FLATTEN_VERTICES, 50_000);
});

test("tipos de vector en NODE_TYPES y claves por tipo en el esquema", () => {
  for (const t of VECTOR_TYPES) assert.ok((NODE_TYPES as readonly string[]).includes(t));
  assert.ok(isVectorType("star") && !isVectorType("rect") && !isVectorType(undefined));
  assert.ok(isVector({ type: "path" }) && !isVector({ type: "frame" }) && !isVector(null));
  // Toda clave admitida por un vector existe en el esquema.
  for (const key of [...PATH_KEYS, ...POLYGON_KEYS, ...STAR_KEYS]) assert.ok((PROP_KEYS as string[]).includes(key), key);
});

test("vectorPropProblem: claves comunes y propias de cada tipo valen", () => {
  const common = {
    name: "a", x: 1, y: 2, width: 10, height: 0, absolute: true, constraintX: "left", constraintY: "top", minWidth: 1,
    visible: true, locked: false, opacity: 0.5, fill: "#fff", stroke: { color: "#000", width: 1 }, shadow: [], blur: 2,
    backdropBlur: 2, blendMode: "multiply", rotation: 30, flipX: true, flipY: false, strokeCap: "round", strokeJoin: "bevel",
  };
  assert.equal(vectorPropProblem("path", { ...common, paths: [], fillRule: "evenodd", viewBox: [0, 0, 1, 1], startArrow: "line", endArrow: "bar" }), null);
  assert.equal(vectorPropProblem("polygon", { ...common, pointCount: 6, radius: 4 }), null);
  assert.equal(vectorPropProblem("star", { ...common, pointCount: 5, innerRadius: 0.5, radius: "$r" }), null);
  // Estructura y valores nulos (limpiar) no cuentan.
  assert.equal(vectorPropProblem("star", { id: "s", type: "star", as: "x", layout: null, text: undefined }), null);
});

test("vectorPropProblem: claves de otros tipos con el motivo", () => {
  assert.equal(vectorPropProblem("star", { layout: "horizontal" }), 'un star no admite "layout": los vectores no tienen auto layout ni hijos');
  assert.match(vectorPropProblem("path", { text: "hola" })!, /^un path no admite "text"/);
  assert.match(vectorPropProblem("path", { radius: 4 })!, /^un path no admite "radius": un trazado libre no tiene radio de esquina$/);
  assert.match(vectorPropProblem("polygon", { reusable: true })!, /^un polygon no admite "reusable"/);
  assert.match(vectorPropProblem("polygon", { theme: { modo: "oscuro" } })!, /^un polygon no admite "theme"/);
  // Claves de vector en el tipo de vector equivocado.
  assert.equal(vectorPropProblem("polygon", { paths: [] }), '"paths" solo vale en nodos path');
  assert.equal(vectorPropProblem("path", { pointCount: 5 }), '"pointCount" solo vale en nodos polygon y star');
  assert.equal(vectorPropProblem("polygon", { innerRadius: 0.5 }), '"innerRadius" solo vale en nodos star');
});

test("vectorPropProblem: claves de vector en otros tipos", () => {
  assert.equal(vectorPropProblem("rect", { paths: [] }), '"paths" solo vale en nodos path');
  assert.equal(vectorPropProblem("frame", { strokeCap: "round" }), '"strokeCap" solo vale en nodos path, polygon y star');
  assert.equal(vectorPropProblem("text", { viewBox: [0, 0, 1, 1] }), '"viewBox" solo vale en nodos path');
  assert.equal(vectorPropProblem("rect", { fill: "#fff", radius: [1, 2, 3, 4], layout: "none" }), null);
  assert.equal(vectorPropProblem("ellipse", { paths: null }), null);
});

test("vectorPropProblem: W/H numéricos y un solo radio", () => {
  assert.equal(vectorPropProblem("path", { width: "fill" }), 'width: un path necesita un número (no "fill" ni "hug")');
  assert.equal(vectorPropProblem("star", { height: "hug" }), 'height: un star necesita un número (no "fill" ni "hug")');
  assert.equal(vectorPropProblem("polygon", { radius: [1, 2, 3, 4] }), "un polygon admite un solo radio");
  assert.equal(vectorPropProblem("star", { radius: ["$a", 1, 1, 1] }), "un star admite un solo radio");
});

test("disallowedVectorKeys lista todas en orden", () => {
  assert.deepEqual(disallowedVectorKeys("star", { name: "s", layout: "none", width: "fill", radius: [1, 1, 1, 1], paths: [], gap: null }), ["layout", "width", "radius", "paths"]);
  assert.deepEqual(disallowedVectorKeys("rect", { fill: "#fff", strokeJoin: "round" }), ["strokeJoin"]);
  assert.deepEqual(disallowedVectorKeys("path", { id: "p", type: "path", paths: [] }), []);
});

test("pathPointTotal suma los puntos de todos los subtrayectos", () => {
  assert.equal(pathPointTotal([{ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, { points: [{ x: 0, y: 0 }] }]), 3);
  assert.equal(pathPointTotal([]), 0);
});

test("el delta de documento acepta los tipos de vector", () => {
  const base = (children: JavNode[]): JavDocument => ({
    format: "jav", version: 2, name: "t", variables: {},
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  });
  const before = base([]);
  const after = base([
    { id: "p", type: "path", width: 10, height: 10, viewBox: [0, 0, 10, 10], paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] },
    { id: "g", type: "polygon", width: 10, height: 10, pointCount: 6 },
    { id: "s", type: "star", width: 10, height: 10, innerRadius: 0.5 },
  ]);
  assert.deepEqual(applyDocumentDelta(before, createDocumentDelta(before, after)), after);
});
