import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement, useRef } from "react";
import { renderToString } from "react-dom/server";
import { blankDocument } from "../../../../src/core/library/starter.ts";

test("Canvas recupera el árbol exacto por selección, texto, parches, presencia y materialización", async t => {
  const adapter = import.meta.url + "?ssr";
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "react" && context.parentURL?.includes("/src/editor/")) return { url: adapter, shortCircuit: true };
      return next(name, context);
    },
    load(url, context, next) {
      const module = (source: string) => ({ source, format: "module" as const, shortCircuit: true as const });
      if (url === adapter) return module(`
        export * from "react";
        export {default} from "react";
        import {useSyncExternalStore as read} from "react";
        export function useSyncExternalStore(subscribe, snapshot) { return read(subscribe, snapshot, snapshot); }
      `);
      if (url.endsWith(".css")) return module("export default {}");
      return next(url, context);
    },
  });
  t.after(() => hooks.deregister());
  const { useRootCulling } = await import("../../../../src/editor/features/canvas/useRootCulling.ts");
  const { Canvas } = await import("../../../../src/editor/features/canvas/Canvas.tsx");
  const { useEditor } = await import("../../../../src/editor/state/store.ts");
  const { withMaterialized } = await import("../../../../src/editor/lib/canvasMount.ts");
  const doc = blankDocument("Prueba");
  const page = doc.pages[0];
  page.children = ["a","b"].map((id,i) => ({
    id, type:"frame", x:i*500, width:240, height:200, clip:true, children:Array.from({length:9},(_,j)=>({
      id:id+j, type:"text", x:8, y:4+j*20, fontSize:14, text:"Fila " + j,
    })),
  }));
  const initial = useEditor.getInitialState(), before = {...initial}, saved = useEditor.getState();
  t.after(() => { Object.assign(initial,before); useEditor.setState(saved,true); });
  const camera = {zoom:0.05,x:0,y:0};
  useEditor.setState({ doc, docId:"doc", pageId:page.id, camera, connected:true });
  const render = (extra: Partial<typeof initial> = {}) => {
    Object.assign(initial,useEditor.getState(),extra);
    return renderToString(createElement(Canvas));
  };
  function Scope({ active }: { active: boolean }) {
    const viewport = useRef<HTMLDivElement>(null);
    const { pinned } = useRootCulling(viewport, page.children, true, active ? "a" : null);
    return [...pinned].join(",");
  }
  const scope = (active:boolean, selection:string[]) => {
    Object.assign(initial,useEditor.getState(),{selection});
    return renderToString(createElement(Scope,{active}));
  };
  assert.equal(scope(true, ["a0"]), "a");
  assert.equal(scope(true, []), "a", "el ámbito sobrevive al retraer la selección hasta cero");
  assert.equal(scope(true, ["a1"]), "a");
  assert.equal(scope(false, []), "");
  const normal = render({camera:{...camera,zoom:1}});
  const far = render();
  assert.equal(far.match(/data-jav-overview="text"/g)?.length,2);
  assert.doesNotMatch(far,/data-jav-id="a0"/);
  assert.match(normal,/data-jav-id="a0"/);
  assert.doesNotMatch(normal,/data-jav-overview/);
  for (const extra of [{ selection:["a0"] }, { editingText:"a0" }, { patches:{a0:{x:50}} },
    { presence:{who:{docId:"doc",agent:"Agente",at:Date.now(),nodeIds:["a0"],action:"Mirando"}} }]) {
    const detailed = render(extra);
    assert.match(detailed,/data-jav-id="a1"/);
    assert.doesNotMatch(detailed,/data-jav-id="b1"/);
  }
  assert.match(render({hover:"b2"}),/data-jav-id="b2"/);
  assert.doesNotMatch(render({hover:"a"}),/data-jav-id="a1"/);
  await withMaterialized({ids:["a1"]}, () => {
    const detail = render();
    assert.match(detail,/data-jav-id="a1"/);
    assert.doesNotMatch(detail,/data-jav-id="b1"/);
  });
  await withMaterialized({region:{x:0,y:0,w:240,h:200}}, () => assert.doesNotMatch(render(),/data-jav-overview/));
  await withMaterialized({full:true}, () => {
    const full = render();
    assert.doesNotMatch(full,/data-jav-overview/);
    assert.equal(full.match(/data-jav-id="[ab]\d"/g)?.length,18);
  });
  assert.equal(render().match(/data-jav-overview="text"/g)?.length,2);
  assert.doesNotMatch(render({tool:"interact"}),/data-jav-overview/);
});
