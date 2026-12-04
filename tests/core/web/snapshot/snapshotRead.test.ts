import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import {
  SNAPSHOT_KEPT_PSEUDO,
  SNAPSHOT_LIMITS,
  SNAPSHOT_NODE_TYPE,
  SNAPSHOT_STYLES,
  type SnapshotView,
  snapshotStyle,
} from "../../../../src/core/web/snapshot/snapshotTypes.ts";

// Lector del snapshot (spec 066 · F1-T2) contra las respuestas reales grabadas con Chrome
// (`scripts/web-capture/record-snapshots.ts`). Sin navegador ni red: solo los JSON.

const DIR = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
const FILES = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();

interface Recording {
  snapshot: { documents: unknown[]; strings: string[] };
}
function load(file: string): Recording {
  return JSON.parse(readFileSync(join(DIR, file), "utf8")) as Recording;
}
function read(file: string): SnapshotView {
  return readSnapshot(load(file).snapshot);
}
function findNode(view: SnapshotView, pred: (i: number) => boolean): number {
  const n = view.documents[0]!.nodes;
  for (let i = 0; i < n.count; i++) if (pred(i)) return i;
  return -1;
}

test("hay snapshots grabados", () => {
  assert.ok(FILES.length >= 10, `se esperaban ≥ 10 grabaciones, hay ${FILES.length}`);
});

for (const file of FILES) {
  test(`${file}: se lee y los conteos son coherentes`, () => {
    const raw = load(file).snapshot;
    const view = readSnapshot(raw);
    assert.equal(view.documents.length, raw.documents.length);
    assert.equal(view.stats.strings, raw.strings.length);
    assert.equal(view.stats.dropped, 0, "una grabación real no descarta nada");

    let nodes = 0, layouts = 0, boxes = 0;
    for (const doc of view.documents) {
      const { nodes: n, layout: l, textBoxes: t } = doc;
      nodes += n.count;
      layouts += l.count;
      boxes += t.count;
      // Columnas de nodos: misma longitud y orden previo.
      for (const col of [n.parent, n.type, n.backendId, n.name, n.value, n.attrs]) assert.equal(col.length, n.count);
      assert.equal(n.parent[0], -1);
      assert.equal(n.type[0], SNAPSHOT_NODE_TYPE.document);
      for (let i = 1; i < n.count; i++) assert.ok(n.parent[i]! >= 0 && n.parent[i]! < i, `parent[${i}]`);
      for (let i = 0; i < n.count; i++) {
        assert.ok(n.backendId[i]! > 0);
        assert.equal(Object.getPrototypeOf(n.attrs[i]), null, "atributos sin prototipo");
      }
      // Layouts: nodo en rango, primer layout por nodo y filas de estilos completas.
      assert.equal(l.firstOfNode.length, n.count);
      for (const col of [l.node, l.styles, l.bounds, l.text]) assert.equal(col.length, l.count);
      for (let i = 0; i < l.count; i++) {
        const node = l.node[i]!;
        assert.ok(node >= 0 && node < n.count);
        assert.ok(l.firstOfNode[node]! <= i && l.firstOfNode[node]! >= 0);
        assert.equal(l.styles[i]!.length, SNAPSHOT_STYLES.length);
        const b = l.bounds[i]!;
        for (const v of [b.x, b.y, b.w, b.h]) assert.ok(Number.isFinite(v) && Math.abs(v) <= SNAPSHOT_LIMITS.maxCoord);
      }
      assert.ok(l.paintOrder, "se pidió includePaintOrder");
      assert.ok(l.offsetRects && l.clientRects && l.scrollRects, "se pidió includeDOMRects");
      // Tramos: dentro del texto de su layout y agrupados por layout en orden.
      let grouped = 0;
      for (const [li, list] of t.byLayout) {
        grouped += list.length;
        for (let k = 1; k < list.length; k++) assert.ok(list[k]! > list[k - 1]!);
        for (const b of list) assert.equal(t.layout[b], li);
      }
      assert.equal(grouped, t.count);
      for (let i = 0; i < t.count; i++) {
        const text = l.text[t.layout[i]!]!;
        assert.ok(t.start[i]! + t.length[i]! <= text.length);
      }
    }
    assert.deepEqual(
      { nodes: view.stats.nodes, layouts: view.stats.layouts, textBoxes: view.stats.textBoxes },
      { nodes, layouts, textBoxes: boxes },
    );
  });
}

test("la fila de estilos vacía del documento se normaliza a todo \"\"", () => {
  const view = read("grid.json");
  const l = view.documents[0]!.layout;
  // El layout 0 es el del documento: Chrome lo manda con `[]`.
  assert.equal(l.node[0], 0);
  assert.equal(l.styles[0]!.length, SNAPSHOT_STYLES.length);
  assert.ok(l.styles[0]!.every((s) => s === ""));
  assert.equal(snapshotStyle(l, 0, "display"), "");
  // Los demás layouts con estilo propio traen valores reales.
  const body = l.firstOfNode[findNode(view, (i) => view.documents[0]!.nodes.name[i] === "BODY")]!;
  assert.equal(snapshotStyle(l, body, "display"), "block");
});

test("los textos de los tramos son subcadenas del texto de su layout", () => {
  const view = read("tabla.json");
  const { layout: l, textBoxes: t } = view.documents[0]!;
  assert.ok(t.count > 100);
  const joined = [...t.byLayout].map(([li, list]) => list.map((b) => l.text[li]!.slice(t.start[b]!, t.start[b]! + t.length[b]!)).join(""));
  assert.ok(joined.some((s) => s.trim().length > 0));
});

test("datos raros accesibles: sombra, pseudo-elementos, campos y contexto de apilamiento", () => {
  const shadow = read("shadow.json").documents[0]!;
  assert.ok(shadow.nodes.shadowRootType.size > 0);
  for (const [i, kind] of shadow.nodes.shadowRootType) {
    assert.ok(i >= 0 && i < shadow.nodes.count);
    assert.ok(["open", "closed", "user-agent"].includes(kind));
  }

  const pseudo = read("pseudo.json").documents[0]!;
  const kinds = new Set(pseudo.nodes.pseudoType.values());
  for (const k of SNAPSHOT_KEPT_PSEUDO) assert.ok(kinds.has(k), `falta ::${k}`);

  const form = read("formulario.json").documents[0]!;
  const rare = form.nodes.inputValue.size + form.nodes.textValue.size + form.nodes.inputChecked.size + form.nodes.optionSelected.size;
  assert.ok(rare > 0, "el formulario trae valores vivos");
  for (const i of form.nodes.inputValue.keys()) assert.equal(form.nodes.name[i], "INPUT");

  assert.ok(shadow.layout.stackingContexts.has(0), "el layout raíz es contexto de apilamiento");
});

test("los atributos se leen como objetos sin prototipo", () => {
  const view = read("formulario.json");
  const n = view.documents[0]!.nodes;
  const input = findNode(view, (i) => n.name[i] === "INPUT" && n.attrs[i]!.type !== undefined);
  assert.ok(input > 0);
  assert.equal(typeof n.attrs[input]!.type, "string");
  assert.equal(Object.getPrototypeOf(n.attrs[input]), null);
  // Un nodo sin atributos comparte el objeto vacío congelado.
  assert.ok(Object.isFrozen(n.attrs[0]));
});

test("el documento conserva url, scroll y tamaño de contenido", () => {
  const vivo = read("estado-vivo.json").documents[0]!;
  const origen = read("estado-vivo.origen.json").documents[0]!;
  assert.ok(vivo.url.length > 0);
  assert.ok(vivo.scroll.y > 0, "se grabó con scroll");
  assert.equal(origen.scroll.y, 0);
  assert.ok(vivo.content.w > 0 && vivo.content.h > 0);
});
