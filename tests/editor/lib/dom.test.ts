import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { boundsOf, linearMatrixOf, linearOfTransform, measureSubtree, orientedRect, rootElements, type Mat2 } from "../../../src/editor/lib/dom.ts";

/** Elemento falso: lo justo que usan las medidas de `dom.ts`. */
interface Fake {
  attrs: Record<string, string>;
  transform: string;
  rect: { left: number; top: number; width: number; height: number };
  offsetWidth: number;
  offsetHeight: number;
  parentElement: Fake | null;
  hasAttribute(name: string): boolean;
  closest(selector: string): Fake | null;
  getBoundingClientRect(): DOMRect;
}

function fake(attrs: Record<string, string>, rect: Fake["rect"], size: [number, number], transform = "none", parent: Fake | null = null): Fake {
  const el: Fake = {
    attrs,
    transform,
    rect,
    offsetWidth: size[0],
    offsetHeight: size[1],
    parentElement: parent,
    hasAttribute: (name) => name in el.attrs,
    closest(selector) {
      const names = selector.split(",").map((s) => s.trim().replace(/^\[|\]$/g, ""));
      for (let cur: Fake | null = el; cur; cur = cur.parentElement) if (names.some((n) => cur!.hasAttribute(n))) return cur;
      return null;
    },
    getBoundingClientRect: () => ({ ...el.rect, right: el.rect.left + el.rect.width, bottom: el.rect.top + el.rect.height, x: el.rect.left, y: el.rect.top }) as DOMRect,
  };
  return el;
}

const g = globalThis as unknown as Record<string, unknown>;
const saved = { getComputedStyle: g.getComputedStyle, document: g.document, CSS: g.CSS };
afterEach(() => Object.assign(g, saved));

function install(nodes: Record<string, Fake>) {
  g.getComputedStyle = (el: Fake) => ({ transform: el.transform });
  g.CSS = { escape: (s: string) => s };
  const world = Object.values(nodes).find((n) => n.hasAttribute("data-jav-world"));
  g.document = {
    querySelector: (sel: string) => (sel === "[data-jav-world]" ? world : null),
  };
  if (world) (world as unknown as { querySelector: (s: string) => Fake | null }).querySelector = (sel: string) => {
    const id = /data-jav-id="([^"]+)"/.exec(sel)?.[1];
    return (id && nodes[id]) || null;
  };
}

const close = (a: Mat2, b: Mat2) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} ≈ ${b}`));
const c30 = Math.cos(Math.PI / 6);
const rot30 = `matrix(${c30}, 0.5, -0.5, ${c30}, 0, 0)`;

test("linearOfTransform lee matrix y matrix3d; lo demás es identidad", () => {
  assert.deepEqual(linearOfTransform("none"), [1, 0, 0, 1]);
  assert.deepEqual(linearOfTransform("matrix(-1, 0, 0, 1, 0, 0)"), [-1, 0, 0, 1]);
  assert.deepEqual(linearOfTransform("matrix3d(0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 6, 0, 1)"), [0, 1, -1, 0]);
  assert.deepEqual(linearOfTransform("rotate(30deg)"), [1, 0, 0, 1]);
});

test("linearMatrixOf multiplica la cadena de nodos y deja fuera el mundo (zoom)", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "matrix(2, 0, 0, 2, 10, 10)");
  const wrapper = fake({}, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "matrix(0, 1, -1, 0, 0, 0)", world);
  const root = fake({ "data-jav-id": "root" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], rot30, wrapper);
  const child = fake({ "data-jav-id": "child" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "matrix(-1, 0, 0, 1, 0, 0)", root);
  install({ world, root, child });
  close(linearMatrixOf(child as unknown as Element), [-c30, -0.5, -0.5, c30]); // R(30)·S(−1,1)
  close(linearMatrixOf(root as unknown as Element), [c30, 0.5, -0.5, c30]);
});

test("linearMatrixOf sin transformaciones es la identidad", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "matrix(3, 0, 0, 3, 0, 0)");
  const a = fake({ "data-jav-id": "a" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "none", world);
  install({ world, a });
  assert.deepEqual(linearMatrixOf(a as unknown as Element), [1, 0, 0, 1]);
});

test("orientedRect: centro del AABB, tamaño sin transformar con zoom y matriz", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0]);
  // 100×50 girado 90° con zoom 2 → AABB de 100×200 en pantalla.
  const a = fake({ "data-jav-id": "a" }, { left: 110, top: 20, width: 100, height: 200 }, [100, 50], "matrix(0, 1, -1, 0, 0, 0)", world);
  install({ world, a });
  const r = orientedRect(a as unknown as HTMLElement, { left: 10, top: 20 } as DOMRect, 2);
  assert.deepEqual({ cx: r.cx, cy: r.cy, w: r.w, h: r.h }, { cx: 150, cy: 100, w: 200, h: 100 });
  close(r.m, [0, 1, -1, 0]);
});

test("boundsOf añade inner solo con transformación en la cadena", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0]);
  const frame = fake({ "data-jav-id": "frame" }, { left: 0, top: 0, width: 400, height: 400 }, [400, 400], "none", world);
  const plain = fake({ "data-jav-id": "plain" }, { left: 10, top: 20, width: 30, height: 40 }, [30, 40], "none", frame);
  // 100×50 en (50, 60) girado 90°: AABB 50×100 centrada en (100, 85).
  const rotated = fake({ "data-jav-id": "rotated" }, { left: 75, top: 35, width: 50, height: 100 }, [100, 50], "matrix(0, 1, -1, 0, 0, 0)", frame);
  install({ world, frame, plain, rotated });
  const b = boundsOf(["plain", "rotated", "missing"], 1);
  assert.deepEqual(b.plain, { x: 10, y: 20, w: 30, h: 40 });
  assert.deepEqual(b.rotated, { x: 75, y: 35, w: 50, h: 100, inner: { x: 50, y: 60, w: 100, h: 50 } });
  assert.equal("missing" in b, false);
});

test("boundsOf con el padre girado da inner en el sistema local del padre", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0]);
  // Frame 200×100 en (0, 0) girado 90°: en pantalla, AABB 100×200 centrada en (100, 50).
  const frame = fake({ "data-jav-id": "frame" }, { left: 50, top: -50, width: 100, height: 200 }, [200, 100], "matrix(0, 1, -1, 0, 0, 0)", world);
  // Hijo 20×10 en local (10, 10) → centro local (20, 15) → en pantalla: c + R90·(20−100, 15−50) = (100+35, 50−80).
  const kid = fake({ "data-jav-id": "kid" }, { left: 130, top: -40, width: 10, height: 20 }, [20, 10], "none", frame);
  install({ world, frame, kid });
  const b = boundsOf(["kid"], 1).kid;
  assert.ok(b.inner);
  assert.ok(Math.abs(b.inner.x - 10) < 1e-9 && Math.abs(b.inner.y - 10) < 1e-9, JSON.stringify(b.inner));
  assert.deepEqual([b.inner.w, b.inner.h], [20, 10]);
});

test("measureSubtree: offsetWidth/Height de cada descendiente, sin la raíz ni internos de instancia", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0]);
  const root = fake({ "data-jav-id": "root" }, { left: 0, top: 0, width: 0, height: 0 }, [400, 300], "none", world);
  const a = fake({ "data-jav-id": "a" }, { left: 0, top: 0, width: 0, height: 0 }, [40, 20], "none", root);
  const inst = fake({ "data-jav-id": "inst" }, { left: 0, top: 0, width: 0, height: 0 }, [100, 50], "none", root);
  const inner = fake({ "data-jav-id": "inst/x" }, { left: 0, top: 0, width: 0, height: 0 }, [10, 10], "none", inst);
  install({ world, root, a, inst, inner });
  const withAttr = (f: Fake) => Object.assign(f, { getAttribute: (n: string) => f.attrs[n] ?? null });
  (root as unknown as { querySelectorAll: (s: string) => Fake[] }).querySelectorAll = () => [a, inst, inner].map(withAttr);
  assert.deepEqual(measureSubtree("root"), { a: { w: 40, h: 20 }, inst: { w: 100, h: 50 } });
  assert.deepEqual(measureSubtree("nope"), {});
});

test("measureSubtree: salta los ocultos (offsetParent null), que medirían 0", () => {
  const world = fake({ "data-jav-world": "" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0]);
  const root = fake({ "data-jav-id": "root" }, { left: 0, top: 0, width: 0, height: 0 }, [400, 300], "none", world);
  const shown = fake({ "data-jav-id": "shown" }, { left: 0, top: 0, width: 0, height: 0 }, [40, 20], "none", root);
  const hidden = Object.assign(fake({ "data-jav-id": "hidden" }, { left: 0, top: 0, width: 0, height: 0 }, [0, 0], "none", root), { offsetParent: null });
  install({ world, root, shown, hidden });
  const withAttr = (f: Fake) => Object.assign(f, { getAttribute: (n: string) => f.attrs[n] ?? null });
  (root as unknown as { querySelectorAll: (s: string) => Fake[] }).querySelectorAll = () => [shown, hidden].map(withAttr);
  assert.deepEqual(measureSubtree("root"), { shown: { w: 40, h: 20 } });
});

/** Árbol falso mínimo para `rootElements`: hijos y atributos, recorrido en orden de documento como `querySelector`. */
interface TreeEl {
  attrs: Record<string, string>;
  children: TreeEl[];
  getAttribute(name: string): string | null;
}
const treeEl = (attrs: Record<string, string>, children: TreeEl[] = []): TreeEl => ({ attrs, children, getAttribute: (n) => attrs[n] ?? null });
function firstById(root: TreeEl, id: string): TreeEl | null {
  for (const child of root.children) {
    if (child.getAttribute("data-jav-id") === id) return child;
    const deep = firstById(child, id);
    if (deep) return deep;
  }
  return null;
}

test("rootElements da, para cada raíz, el mismo elemento que la búsqueda en orden de documento", () => {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let round = 0; round < 50; round++) {
    let n = 0;
    const build = (depth: number): TreeEl[] =>
      Array.from({ length: 1 + Math.floor(rand() * 4) }, () => {
        const id = `n${round}-${n++}`;
        const kids = depth < 3 && rand() > 0.4 ? build(depth + 1) : [];
        // Internos de instancia (`inst/hijo`) y envoltorios sin id, como en el lienzo real.
        if (rand() > 0.8) kids.push(treeEl({ "data-jav-id": `${id}/btn-label` }));
        if (rand() > 0.85) kids.push(treeEl({ class: "wrapper" }, [treeEl({ "data-jav-id": `w${round}-${n++}` })]));
        return treeEl({ "data-jav-id": id }, kids);
      });
    const roots = build(0);
    const world = treeEl({ "data-jav-world": "" }, [...roots, treeEl({ class: "decor" })]);
    const map = rootElements(world as unknown as Element);
    assert.equal(map.size, roots.length);
    for (const root of roots) {
      const id = root.getAttribute("data-jav-id")!;
      assert.equal(map.get(id), firstById(world, id), id);
    }
  }
});

test("rootElements: sin mundo, vacío; lo que no es raíz no aparece (el Overlay recurre a nodeEl)", () => {
  assert.equal(rootElements(null).size, 0);
  const deep = treeEl({ "data-jav-id": "deep" });
  const world = treeEl({ "data-jav-world": "" }, [treeEl({ "data-jav-id": "a" }, [deep])]);
  const map = rootElements(world as unknown as Element);
  assert.equal(map.get("a"), world.children[0]);
  assert.equal(map.has("deep"), false);
});
