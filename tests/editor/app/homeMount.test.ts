import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { blankDocument } from "../../../src/core/library/starter.ts";

test("Inicio no construye las capas de la precarga y admite un escenario temporal sin abrir el editor", async t => {
  // Este proceso de Node solo mide la composición React. Las hojas y el inspector
  // de color necesitan DOM. Los stores de cliente leen su snapshot actual en SSR.
  const reactAdapter = import.meta.url + "?ssr";
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "react" && context.parentURL?.includes("/src/editor/")) return { url: reactAdapter, shortCircuit: true };
      return next(name, context);
    },
    load(url, context, next) {
      const module = (source: string) => ({ source, format: "module" as const, shortCircuit: true as const });
      if (url === reactAdapter) return module(`
        export * from "react";
        export {default} from "react";
        import {useSyncExternalStore as read} from "react";
        export function useSyncExternalStore(subscribe, snapshot) { return read(subscribe, snapshot, snapshot); }
      `);
      if (url.endsWith(".css")) return module("export default {}");
      if (url.endsWith("/inspector/Inspector.tsx")) return module("export const Inspector = () => null");
      return next(url, context);
    },
  });
  t.after(() => hooks.deregister());
  const { App } = await import("../../../src/editor/app/App.tsx");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  const initial = useEditor.getState();
  const ssrState = useEditor.getInitialState();
  const original = { ...ssrState };
  const globals = globalThis as Record<string, unknown>;
  t.after(() => {
    Object.assign(ssrState, original);
    useEditor.setState(initial, true);
    delete globals.location;
    delete globals.window;
  });
  const doc = blankDocument("Precarga");
  const page = doc.pages[0];
  page.children = [{ id: "marco", type: "frame", width: 120, height: 80, children: [
    { id: "hoja", type: "rect", width: 5, height: 5 },
  ] }];
  useEditor.setState({ docId: "prueba", doc, pageId: page.id, connected: true });
  const render = (search = "") => {
    globals.location = { search };
    // Zustand usa el snapshot inicial durante el renderizado de servidor.
    Object.assign(ssrState, useEditor.getState());
    return renderToString(createElement(App));
  };
  const cold = render();
  assert.match(cold, /data-jav-capture-only/);
  assert.doesNotMatch(cold, /data-jav-world|data-jav-id=|data-jav-stage-world|data-layer-id/);
  useEditor.getState().setStage(page.id);
  const capture = render();
  assert.match(capture, /data-jav-stage-world/);
  assert.match(capture, /data-jav-id="hoja"/);
  assert.doesNotMatch(capture, /data-jav-world/);
  useEditor.getState().setStage(null);
  assert.doesNotMatch(render(), /data-jav-id=/);
  const direct = render("?view=editor");
  assert.match(direct, /data-jav-world/);
  assert.match(direct, /data-jav-id="marco"/);
  assert.doesNotMatch(direct, /data-jav-capture-only/);
  globals.window = Object.assign(new EventTarget(), { parent: {}, location: { search: "?ide=1" } });
  assert.match(render(), /data-jav-world/);
  assert.equal(useEditor.getState().doc, doc);
  assert.deepEqual(useEditor.getState().selection, []);
});
