import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact, exportHtmlTailwind } from "../../../src/core/export/exportReact.ts";
import { exportCode } from "../../../src/core/export/code.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { variantsFixture, reactProjectFiles, writeReactProject, typecheckReactProject, removeReactProject } from "../../../scripts/check-react-export.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

function fixture(): JavDocument {
  return { format: "jav", version: 2, name: "Repo", variables: {}, meta: { createdWith: "Jav Design", createdAt: "2026-11-18", updatedAt: "2026-11-18" }, pages: [{ id: "p", name: "P", children: [
    { id: "button", name: "Button", type: "frame", reusable: true, layout: "horizontal", width: 120, height: 40,
      codeConnect: { module: "@/ui/button", export: "Button", props: { label: "title", enabled: "active" }, slots: { Acciones: "footer" } },
      componentProps: [{ id: "label", name: "Texto", type: "text", default: "Hola" }, { id: "enabled", name: "Activo", type: "boolean", default: true }],
      children: [{ id: "label", type: "text", text: "Hola", bind: { text: "label" } }, { id: "actions", name: "Acciones", type: "frame", slot: {} }] },
    { id: "screen", type: "frame", children: [{ id: "inst", type: "instance", ref: "button", propValues: { label: "Guardar", enabled: false }, children: [{ id: "extra", type: "text", text: "Extra", slotOf: "actions" }] }] },
  ] }] };
}

test("React importa el componente del repo y adapta propiedades y slots con sus defaults", () => {
  const result = exportReact(fixture(), "screen");
  assert.match(result.tsx, /import \{ Button as RepoButton \} from "@\/ui\/button"/);
  assert.match(result.tsx, /<RepoButton title=\{label\} active=\{enabled\} footer=\{children\} className=\{className\}/);
  assert.match(result.tsx, /label = "Hola", enabled = true/);
  assert.match(result.tsx, /label="Guardar" enabled=\{false\}/);
  assert.match(result.tsx, /Extra/);
  assert.deepEqual(result.warnings, []);
  transformSync(result.tsx, { loader: "tsx" });
});

test("HTML no importa ni usa el componente externo", () => {
  const out = exportHtmlTailwind(fixture(), { ids: ["screen"] });
  assert.doesNotMatch(out.html, /RepoButton|@\/ui\/button/);
  assert.match(out.html, /Guardar/);
});

test("un override visual no representable conserva diseño y genera aviso", () => {
  const doc = fixture();
  doc.pages[0].children[1].children![0].overrides = { label: { color: "#ff0000" } };
  const result = exportReact(doc, "screen");
  assert.match(result.tsx, /text-\[#ff0000\]/);
  assert.ok(result.warnings.some(w => w.includes("Code Connect") && w.includes("inst")));
});

test("exportar el propio componente respeta su conexión", () => {
  const doc = fixture();
  doc.pages[0].children[0].codeConnect!.export = "default";
  const out = exportReact(doc, "button");
  assert.match(out.tsx, /import RepoButton\d* from "@\/ui\/button"/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("variantes, defaults, slots y componentes de intercambio compilan con un repo tipado", { timeout: 60000 }, () => {
  const doc = variantsFixture();
  locate(doc, "btn-set")!.node.codeConnect = { module: "./RepoButton", export: "default", props: { size: "variant" }, slots: { Acciones: "footer" } };
  const out = exportReact(doc, "screen");
  assert.match(out.tsx, /variant=\{size\}/);
  assert.match(out.tsx, /footer=\{children\}/);
  assert.match(out.tsx, /icon=\{IconSwap\}/);
  assert.match(exportReact(doc, "btn-set").tsx, /from "\.\/RepoButton"/);
  const files = reactProjectFiles(out);
  files["src/RepoButton.tsx"] = `import type { ComponentType, ReactNode } from "react";
export default function Button(props: { variant?: "sm"|"md"|"lg"; state?: "normal"|"hover"|"desactivado"; label?: string; showIcon?: boolean; icon?: ComponentType<{className?:string}>; footer?:ReactNode;className?:string }) { return <button className={props.className}>{props.label}{props.footer}</button>; }
`;
  const dir = writeReactProject(files);
  try { typecheckReactProject(dir); } finally { removeReactProject(dir); }
});

test("un mapeo obsoleto informa y conserva el componente generado", () => {
  const doc = fixture();
  doc.pages[0].children[0].codeConnect!.props = { missing: "title" };
  const out = exportReact(doc, "screen");
  assert.ok(out.warnings.some(w => w.includes("ya no existe")));
  assert.doesNotMatch(out.tsx, /from "@\/ui\/button"/);
  assert.match(out.tsx, /enabled=\{false\}/);
});

test("los temas propios no se pierden al conectar un componente", () => {
  const doc = fixture();
  doc.themes = [{ id: "mode", name: "Tema", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }];
  doc.pages[0].children[0].theme = { mode: "dark" };
  const out = exportReact(doc, "screen");
  assert.ok(out.warnings.some(w => w.includes("temas propios")));
  assert.match(out.tsx, /data-theme-mode="dark"/);
  assert.doesNotMatch(out.tsx, /from "@\/ui\/button"/);
});

test("responsive conserva la proyección visual y avisa cuando Code Connect no puede representar perfiles", () => {
  const doc = fixture();
  const screen = doc.pages[0].children[1];
  screen.responsive = { enabled: true };
  screen.width = 1440; screen.height = 600;
  screen.children![0].breakpoints = { mobile: { width: 200 } };
  const result = exportReact(doc, "screen");
  assert.doesNotMatch(result.tsx, /from "@\/ui\/button"/);
  assert.match(result.css, /width < 768px/);
  assert.ok(result.warnings.some(w => /Code Connect/.test(w) && /responsive/i.test(w)));
  const panel = exportCode(doc, { ids: ["screen"] }, "react-tailwind");
  assert.ok(panel.warnings.some(w => /CSS complementario/.test(w)));
  assert.ok(panel.warnings.some(w => /Code Connect/.test(w)));
  doc.pages[0].children[0].responsive = { enabled: true };
  const component = exportReact(doc, "button");
  assert.doesNotMatch(component.tsx, /from "@\/ui\/button"/);
  assert.ok(component.warnings.some(w => /Code Connect/.test(w)));
});
