import assert from "node:assert/strict";
import { test } from "node:test";
import { OVERFLOW_OPTIONS, inheritedOverflow, noteText, overflowNote } from "../../../../src/editor/features/inspector/overflowOptions.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";

const frame = (props: Partial<JavNode>): JavNode => ({ id: "f", type: "frame", layout: "vertical", width: 300, height: 400, ...props });
const text = (node: JavNode, mac = true) => {
  const n = overflowNote(node, mac);
  return n && { kind: n.kind, text: noteText(n) };
};

test("opciones y copy exactos, en el orden del Inspector", () => {
  assert.deepEqual(
    OVERFLOW_OPTIONS.map((o) => [o.value, o.label, o.short]),
    [
      ["visible", "Desbordar: sin recortar", undefined],
      ["hidden", "Desbordar: recortar contenido", undefined],
      ["scroll-y", "Desbordar: scroll vertical", undefined],
      ["scroll-x", "Desbordar: scroll horizontal", undefined],
      ["scroll", "Desbordar: scroll en ambos ejes", "Desbordar: scroll en ambos"],
    ],
  );
});

test("sin scroll no hay nota", () => {
  assert.equal(overflowNote(frame({}), true), null);
  assert.equal(overflowNote(frame({ clip: true }), true), null);
  assert.equal(overflowNote(frame({ overflow: "hidden", height: "hug" }), true), null);
});

test("scroll normal: cómo probarlo (⌥ en Mac, Alt fuera)", () => {
  assert.deepEqual(text(frame({ overflow: "scroll-y" })), { kind: "try", text: "Pruébalo con I (Interactuar) o con ⌥ + rueda." });
  assert.equal(text(frame({ overflow: "scroll" }), false)?.text, "Pruébalo con I (Interactuar) o con Alt + rueda.");
  assert.deepEqual(overflowNote(frame({ overflow: "scroll-x" }), true)?.parts[1], { key: "I" });
});

test("scroll con un eje en «Ajustar»", () => {
  assert.equal(text(frame({ overflow: "scroll-y", height: "hug" }))?.text, "Con alto «Ajustar», el frame crece con su contenido y no hace scroll.");
  assert.equal(text(frame({ overflow: "scroll-x", width: "hug" }))?.text, "Con ancho «Ajustar», el frame crece con su contenido y no hace scroll.");
  assert.equal(text(frame({ overflow: "scroll", width: "hug", height: "hug" }))?.text, "Con ancho y alto «Ajustar», el frame crece con su contenido y no hace scroll.");
  // Solo cuenta el eje que hace scroll.
  assert.equal(text(frame({ overflow: "scroll-y", width: "hug" }))?.kind, "try");
  // Frame con auto layout sin tamaño: «Ajustar» por defecto.
  assert.equal(text({ id: "f", type: "frame", layout: "vertical", overflow: "scroll-y", width: 300 })?.kind, "hug");
});

test("la nota de «Ajustar» gana a la de capas", () => {
  const fill = [{ type: "image", src: "attachment:a", opacity: 0.5 }];
  assert.equal(text(frame({ overflow: "scroll-y", height: "hug", fill: fill as never }))?.kind, "hug");
});

test("relleno en capas: imagen visible con opacidad < 1", () => {
  const layered = (p: object) => frame({ overflow: "scroll-y", fill: [{ type: "image", src: "attachment:a", ...p }] as never });
  assert.deepEqual(text(layered({ opacity: 0.5 })), { kind: "layers", text: "Las imágenes con opacidad del relleno se desplazan con el contenido." });
  assert.equal(text(layered({}))?.kind, "try");
  assert.equal(text(layered({ opacity: 0.5, visible: false }))?.kind, "try");
});

test("inheritedOverflow: lo que pone el componente, sin overrides ni props de la instancia", () => {
  const doc = {
    pages: [
      {
        id: "p",
        children: [
          {
            id: "comp",
            type: "frame",
            reusable: true,
            overflow: "scroll-y",
            children: [{ id: "body", type: "frame", clip: true }, { id: "plain", type: "frame" }],
          },
          { id: "i1", type: "instance", ref: "comp", overflow: "hidden", overrides: { body: { overflow: "scroll" } } },
        ],
      },
    ],
  } as unknown as JavDocument;
  assert.equal(inheritedOverflow(doc, "i1/body"), "hidden");
  assert.equal(inheritedOverflow(doc, "i1/plain"), "visible");
  assert.equal(inheritedOverflow(doc, "i1"), "scroll-y");
  assert.equal(inheritedOverflow(doc, "comp"), "visible");
  assert.equal(inheritedOverflow(doc, "nada/x"), "visible");
});
