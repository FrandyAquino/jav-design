import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { deepTargetPath, layersUnder } from "../../../../src/editor/features/canvas/deepSelect.ts";
import { isLocked } from "../../../../src/editor/lib/doc.ts";

/** Principal › Key figures › Tarjeta › Cifra, con un velo bloqueado encima de la tarjeta y otra tarjeta solapada. */
function fixture(): JavDocument {
  const doc = blankDocument("Selección profunda");
  doc.pages[0]!.children = [
    {
      id: "main", type: "frame", name: "Principal", children: [
        { id: "figures", type: "frame", name: "Key figures", children: [
          { id: "card", type: "frame", name: "Tarjeta", children: [{ id: "figure", type: "text", name: "Cifra", text: "1.204" }] },
          { id: "card-b", type: "frame", name: "Tarjeta B", children: [] },
        ] },
        { id: "veil", type: "rect", name: "Velo", locked: true },
      ],
    },
  ];
  return doc;
}

// Pila de impactos en el punto: el velo bloqueado encima, luego la cifra y las dos tarjetas solapadas.
const HITS = [
  ["main", "veil"],
  ["main", "figures", "card", "figure"],
  ["main", "figures", "card-b"],
  ["main", "figures", "card"],
];

test("⌘clic atraviesa una capa bloqueada y elige la capa visible más profunda de debajo", () => {
  const doc = fixture();
  assert.deepEqual(deepTargetPath(doc, HITS), ["main", "figures", "card", "figure"]);
  // Sin nada elegible debajo, el contenedor elegible de la bloqueada (como un clic normal).
  assert.deepEqual(deepTargetPath(doc, [["main", "veil"]]), ["main"]);
});

test("la ruta y «Seleccionar capa» nombran a los hijos de instancia por su nombre, no por su id interno", () => {
  const doc = fixture();
  doc.pages[0]!.children.push(
    { id: "btn", type: "frame", name: "Botón", reusable: true, children: [{ id: "btn-label", type: "text", name: "Etiqueta", text: "Ok" }] },
    { id: "inst", type: "instance", name: "Botón enviar", ref: "btn" },
  );
  assert.deepEqual(layersUnder(doc, [["inst", "inst/btn-label"]]).layers.map((l) => l.name), ["Botón enviar", "Etiqueta"]);
});

test("dentro de una instancia, ⌘clic sigue la regla de bloqueo del editor (isLocked), no una propia", () => {
  const doc = fixture();
  doc.pages[0]!.children.push(
    { id: "btn", type: "frame", name: "Botón", reusable: true, children: [{ id: "btn-label", type: "text", name: "Etiqueta", text: "Ok", locked: true }] },
    { id: "inst", type: "instance", name: "Botón enviar", ref: "btn", locked: true },
  );
  // Instancia bloqueada: ni ella ni su contenido se eligen, igual que con un clic normal.
  assert.deepEqual(deepTargetPath(doc, [["inst", "inst/btn-label"]]), []);
  // Un hijo de instancia sigue lo que diga isLocked (hoy no hereda el bloqueo del componente).
  const open = { ...doc, pages: doc.pages.map((p) => ({ ...p, children: p.children.map((n) => (n.id === "inst" ? { ...n, locked: false } : n)) })) };
  assert.equal(deepTargetPath(open, [["inst", "inst/btn-label"]]).length === 2, !isLocked(open, "inst/btn-label"));
});

test("«Seleccionar capa» lista en árbol las capas bajo el puntero, también las tapadas, sin las bloqueadas", () => {
  const { layers: items, more } = layersUnder(fixture(), HITS);
  assert.equal(more, 0);
  // Las que no caben se cuentan, no se pierden en silencio.
  assert.deepEqual(layersUnder(fixture(), HITS, 2), { layers: items.slice(0, 2), more: 3 });
  assert.deepEqual(items.map((l) => [l.name, l.depth]), [
    ["Principal", 0],
    ["Key figures", 1],
    ["Tarjeta", 2],
    ["Cifra", 3],
    ["Tarjeta B", 2],
  ]);
});
