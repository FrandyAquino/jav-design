import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { reactProjectFiles, removeReactProject, typecheckReactProject, variantsFixture, writeReactProject } from "../../../scripts/check-react-export.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { designComponents } from "../../../src/core/handoff/componentMatch.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { inspectComponents } from "../../../src/server/cli/componentInventory.ts";

async function project(t: TestContext, files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "jav-inventory-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    const name = join(root, path);
    await mkdir(dirname(name), { recursive: true });
    await writeFile(name, content);
  }
  return root;
}

const button = { id: "btn", name: "Button", props: [{ id: "label", type: "text" }], axes: [], slots: [] };
const component = 'export function Button(p: {label: string, className?: string}) { return <button className={p.className}>{p.label}</button> }';

test("inspecciona tipos locales, alias de tsconfig y reexports sin ejecutar el código ni leer el entorno", async t => {
  const root = await project(t, {
    "tsconfig.json": `{
      // La configuración es solo datos
      "compilerOptions": { "paths": { "@/*": ["./src/*"] }, "plugins": [{"name": "./plugin.js"}] }
    }`,
    "src/types.ts": 'export interface Label { label: string }; export type Props = Label & { className?: string }',
    "src/ui/action.tsx": `import type { Props } from "@/types";
      throw new Error("CANARIO DE FUENTE")
      export default function Action(p: Props) { return <button className={p.className}>{p.label}</button> }`,
    "src/index.ts": 'export { default as Button } from "@/ui/action"',
    "src/onlyType.ts": 'export type { Button } from "./index"',
    ".env": "CANARIO=secreto",
    "plugin.js": 'require("fs").writeFileSync(__dirname + "/executed", "1")',
    "node_modules/pkg/src/ui.tsx": component,
    "dist/other.tsx": component,
  });
  const explicit = { module: "@/index", export: "Button" };
  const report = await inspectComponents(root, [button, { ...button, id: "other", codeConnect: explicit }], "src/pages/Screen.tsx");
  assert.equal(report.complete, true);
  assert.equal(report.matches[0].status, "compatible");
  assert.deepEqual(report.matches[0].mapping, { module: "../index", export: "Button" });
  assert.equal(report.matches[1].status, "explicit");
  assert.deepEqual(report.matches[1].mapping, explicit);
  assert.doesNotMatch(JSON.stringify(report), /CANARIO|secreto|plugin|node_modules|onlyType/);
  assert.equal(existsSync(join(root, "executed")), false);
  const typed = await inspectComponents(root, [{ ...button, codeConnect: { module: "./onlyType", export: "Button" } }]);
  assert.equal(typed.matches[0].mapping, undefined);
});

test("rechaza un homónimo, un tipo desconocido, un export eliminado y una prop extra obligatoria", async t => {
  const root = await project(t, { "src/a.tsx": component, "src/b.tsx": component });
  const read = async () => (await inspectComponents(root, [button])).matches[0];
  assert.equal((await read()).status, "ambiguous");
  await writeFile(join(root, "src/b.tsx"), component.replace("label: string", "label: string, onSave: () => void"));
  const unique = await read();
  assert.equal(unique.mapping?.module, "./a");
  assert.match(JSON.stringify(unique.alternatives), /onSave/);
  await writeFile(join(root, "src/a.tsx"), "export const Other = 1");
  assert.equal((await read()).status, "incompatible");
  await writeFile(join(root, "src/b.tsx"), component.replace("label: string", "label: UnknownType"));
  assert.equal((await read()).mapping, undefined);
  await writeFile(join(root, "src/b.tsx"), "export const N = 1");
  assert.equal((await read()).status, "missing");
});

test("no sale del proyecto por symlinks de carpeta, archivo, alias o destino ni importa el propio destino", async t => {
  const ext = await project(t, { "private.tsx": component });
  const root = await project(t, {
    "src/Screen.tsx": component,
    "src/real.tsx": component,
    "src/index.ts": 'export { Button } from "./Screen"',
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@private": [join(ext, "private.tsx")] } } }),
  });
  await symlink(ext, join(root, "external"), "dir");
  await symlink(join(ext, "private.tsx"), join(root, "link.tsx"));
  for (const module of ["../external/private", "../link", "@private", "./index", "../../private", "../../project/src/real"]) {
    const result = await inspectComponents(root, [{ ...button, codeConnect: { module, export: "Button" } }]);
    assert.equal(result.matches[0].mapping, undefined, module);
  }
  for (const output of ["../outside.tsx", join(ext, "private.tsx"), "external/Screen.tsx", "link.tsx"]) {
    await assert.rejects(inspectComponents(root, [button], output), /destino/i);
  }
});

test("ni las declaraciones ambientales ni las reexportaciones solo de tipos crean imports de ejecución", async t => {
  const root = await project(t, {
    "src/action.tsx": component,
    "src/types.ts": 'export type { Button } from "./action"',
    "src/barrel.ts": 'export { Button } from "./types"',
    "src/star.ts": 'export type * from "./action"',
    "src/alias.ts": 'import type { Button } from "./action"; export { Button }',
    "src/ambient.ts": "export declare function Button(p: {label: string, className?: string}): React.ReactElement",
    "src/unknown.tsx": 'import type { Base } from "unknown"; interface Props extends Base {label: string; className?: string} export function Button(p: Props) { return <div/> }',
    "src/ok.ts": 'export * from "./action"',
  });
  const ids = ["types", "barrel", "star", "alias", "ambient", "unknown", "ok"];
  const report = await inspectComponents(root, ids.map(id => ({ ...button, id, codeConnect: { module: "./" + id, export: "Button" } })));
  assert.equal(report.complete, true);
  assert.deepEqual(report.matches.filter(m => m.mapping).map(m => m.id), ["ok"]);
});

test("el inventario parcial y las entradas sin contrato no producen decisiones automáticas", async t => {
  const root = await project(t, { "src/a.tsx": component, "src/b.tsx": " ".repeat(1024 * 1024 + 1) });
  const result = await inspectComponents(root, [button]);
  assert.equal(result.complete, false);
  assert.equal(result.matches[0].mapping, undefined);
  assert.ok(result.warnings.length);
  for (const input of [null, [{}], [{ ...button, props: [{ id: "onclick", type: "script" }] }], [button, button]]) {
    await assert.rejects(inspectComponents(root, input), /componentes/i);
  }
});

test("no propone un módulo con dos implementaciones para la misma ruta ni filtra claves de texto arbitrario", async t => {
  const root = await project(t, {
    "src/Button.tsx": component,
    "src/Button.jsx": "export function Button() { return <button/> }",
    "src/stale.tsx": component.replace("label: string", 'label: string, "CANARIO NO PUBLICAR": string'),
  });
  const report = await inspectComponents(root, [button]);
  assert.equal(report.matches[0].mapping, undefined);
  assert.doesNotMatch(JSON.stringify(report), /CANARIO/);
});

test("el mapping del conjunto se compila en React con el botón existente y sin persistirlo", { timeout: 60_000 }, async t => {
  const doc = variantsFixture();
  const screen = locate(doc, "screen")!.node;
  screen.children = [locate(doc, "b-large")!.node];
  locate(doc, "btn-set")!.node.name = "Button";
  const original = JSON.stringify(doc);
  const files = reactProjectFiles(exportReact(doc, "screen"));
  files["src/ui/action.tsx"] = `import type { ComponentType, ReactNode } from "react";
    type Size = "sm" | "md" | "lg";
    interface ButtonProps {
      variant: Size; state: "normal" | "hover" | "desactivado"; label: string; showIcon: boolean;
      icon?: ComponentType<{ className?: string }>; children?: ReactNode; className?: string;
    }
    export default function Action(p: ButtonProps) {
      return <button className={p.className} data-size={p.variant}>{p.label}{p.children}</button>
    }`;
  files["src/ui/index.ts"] = 'export { default as Button } from "./action"';
  const dir = writeReactProject(files);
  t.after(() => removeReactProject(dir));
  const report = await inspectComponents(dir, designComponents(doc, screen), "src/Pantalla.tsx");
  const match = report.matches.find(m => m.id === "btn-set")!;
  assert.equal(match.status, "compatible", JSON.stringify(match));
  assert.deepEqual(match.mapping, { module: "./ui/index", export: "Button", props: { size: "variant" } });
  const copy = cloneDocumentData(doc);
  locate(copy, "btn-set")!.node.codeConnect = match.mapping;
  const out = exportReact(copy, "screen");
  assert.match(out.tsx, /import \{ Button as RepoButton \} from "\.\/ui\/index"/);
  assert.match(out.tsx, /variant=\{size\}/);
  assert.match(out.tsx, /children=\{children\}/);
  assert.doesNotMatch(out.tsx, /bg-\[#4f46e5\]/);
  await writeFile(join(dir, "src", out.name + ".tsx"), out.tsx);
  typecheckReactProject(dir);
  assert.equal(JSON.stringify(doc), original);
});
