import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, JavOpError, type Op } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const LIB = "lib-abcdefghij";
const LOCK = "«Botón» es de la librería «Kit Marca»: edítalo en su documento de origen";
const PAGE_LOCK = "la página «Librería · Kit Marca» guarda la librería «Kit Marca»: no se puede cambiar a mano";

function consumer(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "App",
    variables: {},
    libraries: [{ id: LIB, docId: "kit-marca", name: "Kit Marca", prefix: "labcd_", page: "libpage", variables: "keep", syncedAt: "2026-01-01T00:00:00.000Z" }],
    pages: [
      { id: "home", name: "Inicio", children: [{ id: "use-1", type: "instance", ref: "labcd_set-md" }, { id: "solo", type: "rect", name: "Suelto" }] },
      {
        id: "libpage",
        name: "Librería · Kit Marca",
        library: LIB,
        children: [
          {
            id: "labcd_set",
            type: "frame",
            name: "Botón",
            locked: true,
            libraryRef: { lib: LIB, id: "set", hash: "0123456789abcdef" },
            variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md"] }] },
            componentProps: [{ id: "label", name: "Texto", type: "text", default: "OK" }],
            children: [
              { id: "labcd_set-sm", type: "frame", name: "sm", reusable: true, variant: { size: "sm" }, children: [{ id: "labcd_sm-label", type: "text", text: "OK", bind: { text: "label" } }] },
              { id: "labcd_set-md", type: "frame", name: "md", reusable: true, variant: { size: "md" }, children: [{ id: "labcd_md-label", type: "text", text: "OK", bind: { text: "label" } }] },
            ],
          },
        ],
      },
    ],
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  } as JavDocument;
}

const rejects = (ops: Op[], index: number, message: string) =>
  assert.throws(
    () => applyOps(consumer(), ops),
    (e: unknown) => e instanceof JavOpError && e.opIndex === index && e.message.endsWith(message),
  );

test("applyOps: las copias de librería son de solo lectura (textos de D4)", () => {
  rejects([{ op: "update", id: "labcd_set", props: { x: 10 } }], 0, LOCK);
  rejects([{ op: "update", id: "labcd_sm-label", props: { text: "Hola" } }], 0, "«labcd_sm-label» es de la librería «Kit Marca»: edítalo en su documento de origen");
  rejects([{ op: "update", id: "solo", props: { x: 1 } }, { op: "delete", id: "labcd_set-md" }], 1, "«Botón» es de la librería «Kit Marca»: edítalo en su documento de origen");
  rejects([{ op: "move", id: "labcd_set", page: "home" }], 0, LOCK);
  rejects([{ op: "move", id: "solo", parent: "labcd_set-sm" }], 0, "«Suelto» es de la librería «Kit Marca»: edítalo en su documento de origen");
  assert.throws(() => applyOps(consumer(), [{ op: "insert", parent: "labcd_set-sm", node: { type: "rect" } }]), (e: unknown) => e instanceof JavOpError && / es de la librería «Kit Marca»: edítalo en su documento de origen$/.test(e.message));
  rejects([{ op: "renamePage", page: "libpage", name: "Otra" }], 0, PAGE_LOCK);
  rejects([{ op: "updatePage", page: "libpage", props: { background: "#ffffff" } }], 0, PAGE_LOCK);
  rejects([{ op: "movePage", page: "libpage", index: 0 }], 0, PAGE_LOCK);
  rejects([{ op: "duplicatePage", page: "libpage" }], 0, PAGE_LOCK);
  rejects([{ op: "deletePage", page: "libpage" }], 0, PAGE_LOCK);
});

test("applyOps: las instancias de copias siguen editables (override, setInstance, propiedades)", () => {
  const r1 = applyOps(consumer(), [{ op: "update", id: "use-1/labcd_md-label", props: { color: "#ff0000" } }]);
  assert.deepEqual(locate(r1.doc, "use-1")!.node.overrides, { "labcd_md-label": { color: "#ff0000" } });
  const r2 = applyOps(consumer(), [{ op: "setInstance", id: "use-1", variant: { size: "sm" }, props: { label: "Comprar" } }]);
  const inst = locate(r2.doc, "use-1")!.node;
  assert.equal(inst.ref, "labcd_set-sm");
  assert.deepEqual(inst.propValues, { label: "Comprar" });
  const r3 = applyOps(consumer(), [{ op: "insert", page: "home", node: { type: "instance", ref: "labcd_set-sm" } }]);
  assert.equal(r3.doc.pages[0].children.length, 3);
});

test("applyOps: duplicar una copia a otra página vale y no queda en la librería", () => {
  const r = applyOps(consumer(), [{ op: "duplicate", id: "labcd_set", page: "home" }]);
  assert.equal(r.doc.pages[1].children.length, 1);
  assert.equal(r.doc.pages[0].children.length, 3);
});

test("applyOps: documento sin librerías, sin cambios de comportamiento", () => {
  const doc = consumer();
  delete doc.libraries;
  delete doc.pages[1].library;
  delete doc.pages[1].children[0].libraryRef;
  assert.doesNotThrow(() => applyOps(doc, [{ op: "update", id: "labcd_set", props: { x: 10 } }, { op: "renamePage", page: "libpage", name: "Otra" }]));
});
