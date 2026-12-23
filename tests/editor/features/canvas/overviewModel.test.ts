import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { overviewOf, largePage } from "../../../../src/editor/features/canvas/overviewModel.ts";
import { openedPreview, preciseStack, preciseTarget, registerPreview, releasePreviews, revealMarqueeScope } from "../../../../src/editor/features/canvas/overviewHit.ts";
import { NodeView } from "../../../../src/editor/features/canvas/NodeView.tsx";

const frame = (children: JavNode[]): JavNode => ({
  id: "root", type: "frame", width: 240, height: 200, clip: true, children,
});
const rows = (): JavNode[] => Array.from({ length: 9 }, (_, i) => ({
  type: "text", id: "t" + i, x: 8, y: 4 + i * 20, text: "Fila " + i, fontSize: 14, color: "#123456",
}));
const cells = (n: number): JavNode[] => Array.from({ length: n }, (_, i) => ({
  type: "rect", id: "r" + i, x: (i % 10) * 100, y: Math.floor(i / 10) * 40, width: 90, height: 30, fill: "#123456",
}));
const render = (node: JavNode, overview?: boolean) => renderToStaticMarkup(createElement(NodeView, { node, parentLayout: "root", overview }));

test("la vista lejana conserva todas las filas y la ruta normal recupera cada id, incluso tras una edición", () => {
  const children = rows(), root = frame(children);
  const before = render(root);
  const preview = render(root, true);
  assert.equal((before.match(/data-jav-id=/g) ?? []).length, 10);
  assert.equal((preview.match(/data-jav-id=/g) ?? []).length, 1);
  assert.ok(preview.includes(children.map(n => n.text).join("\n")));
  assert.match(preview, /line-height:20px/);
  assert.match(preview, /overflow:hidden/);
  assert.equal(render(root, false), before);
  assert.equal(overviewOf(root), overviewOf(root));
  const changed = frame(children.map(n => n.id === "t4" ? { ...n, text: "Revisión" } : n));
  assert.match(render(changed, true), /Revisión/);
  assert.doesNotMatch(render(root, true), /Revisión/);
});

test("no compacta layout intrínseco, scroll, capas vivas, texto multilínea, variables ni geometría dudosa", () => {
  for (const patch of [
    {layout:"vertical"}, {layout:"horizontal"}, {rotation:15}, {flipX:true}, {width:"hug"}, {height:"fill"},
    {width:NaN}, {maxWidth:40}, {clip:false}, {overflow:"scroll-y"}, {blur:2}, {backdropBlur:4}, {mask:true},
    {shadow:{x:2,y:1,blur:3,color:"#fff"}}, {padding:4}, {reusable:true}, {href:"https://example.invalid"},
  ] as Partial<JavNode>[]) assert.equal(overviewOf({ ...frame(rows()), ...patch }), null);
  for (const patch of [
    {type:"image"}, {type:"instance"}, {x:10}, {y:40}, {fontSize:32}, {fontFamily:"Inter"},
    {color:"$acento"}, {text:"dos\nfilas"}, {visible:false}, {maxLines:1}, {rotation:1}, {width:50},
    {opacity:0.5}, {fontSize:"$size"}, {letterSpacing:1}, {textDecoration:"underline"},
  ] as Partial<JavNode>[]) {
    const children = rows();
    children[4] = { ...children[4], ...patch };
    assert.equal(overviewOf(frame(children)), null);
  }
  const themed = rows().map(n => ({...n,color:"$acento"}));
  assert.equal(overviewOf(frame(themed)),null);
  const rotated = {...frame([frame(rows())]), rotation:15};
  assert.doesNotMatch(render(rotated, true), /data-jav-overview/);
});

test("10.000 rectángulos conservan posiciones y tamaños por lote, sin mezclar transparencias ni efectos", () => {
  const children = cells(10000);
  const root = { ...frame(children), width: 1000, height: 40000 };
  assert.ok(largePage([root]));
  const batches = overviewOf(root);
  assert.ok(Array.isArray(batches));
  assert.equal(batches.length,79);
  assert.deepEqual(batches.flatMap(b => b.nodes), children);
  for (const batch of batches) {
    assert.ok(batch.nodes.length <= 128);
    const commands = [...batch.path.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-(\d+)Z/g)];
    assert.equal(commands.length, batch.nodes.length);
    commands.forEach((m,i) => {
      const cell = batch.nodes[i];
      assert.deepEqual([batch.x + Number(m[1]),batch.y + Number(m[2]),Number(m[3]),Number(m[4]),Number(m[5])],
        [cell.x,cell.y,cell.width,cell.height,cell.width]);
    });
  }
  const markup = render(root,true);
  assert.equal((markup.match(/<path /g) ?? []).length,79);
  for (const patch of [{fill:"#1234"},{fill:"#fff"},{width:"fill"},{opacity:0.3},{radius:4},{type:"ellipse"}] as Partial<JavNode>[]) {
    assert.equal(overviewOf(frame([{ ...children[0], ...patch }, ...children.slice(1,9)])), null);
  }
});

test("el primer impacto restaura las hojas superpuestas y el recuadro abre todos sus hermanos", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  const element = (id: string) => ({getAttribute: () => id}) as unknown as Element;
  const first = element("first"), second = element("second"), proxy = element(""), other = element("");
  let a = true, b = false, c = false;
  const clean = [
    openedPreview(open => {a = open;}, [{id:"first",type:"rect"}]),
    registerPreview(proxy, open => {b = open;}),
    registerPreview(other, open => {c = open;}),
  ];
  t.after(() => {
    clean.forEach(f => f());
    if (old) Object.defineProperty(globalThis,"document",old);
    else Reflect.deleteProperty(globalThis,"document");
  });
  Object.defineProperty(globalThis, "document", { configurable:true, value: {
    elementsFromPoint: () => [b ? second : proxy, ...(a ? [first] : [])],
  }});
  assert.equal(preciseTarget(proxy,10,10),second);
  assert.deepEqual(preciseStack(10,10), [second,first]);
  assert.equal(c,false);
  revealMarqueeScope({querySelectorAll:()=>[other]} as unknown as Element);
  assert.equal(c,true);
  releasePreviews();
  assert.ok(!a);
});
