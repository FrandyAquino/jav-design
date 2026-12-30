import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReactPackage, isSafePackagePath, reactPackagePreflight, REACT_PACKAGE_MAX_ASSETS, ReactPackageError, type ReactPackage } from "../../../src/core/export/reactPackage.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ID = { docId: "doc-a", revision: "7" };

function fixture(children: JavNode[], extra: JavNode[] = []): JavDocument {
  const doc = blankDocument("Mi Documento");
  doc.pages[0]!.children.push({ id: "screen", type: "frame", name: "Pantalla Reserva", width: 400, height: 300, children }, ...extra);
  return doc;
}
const file = (pkg: ReactPackage, path: string) => {
  const f = pkg.files.find((x) => x.path === path);
  assert.ok(f, `falta ${path}`);
  return f.data;
};
const textOf = (pkg: ReactPackage, path: string) => file(pkg, path) as string;

test("package: self-describing files, manifest with identity and safe deterministic names", () => {
  const doc = fixture([{ id: "t", type: "text", text: "Hola" }]);
  doc.variables["brand"] = { type: "color", value: "#ff0000" };
  const a = buildReactPackage(doc, "screen", ID), b = buildReactPackage(doc, "screen", ID);
  assert.deepEqual(a.files.map((f) => f.path), b.files.map((f) => f.path));
  assert.equal(a.fileName, "pantalla-reserva-react.zip");
  for (const p of ["src/PantallaReserva.tsx", "src/index.css", "src/main.tsx", "index.html", "vite.config.ts", "tsconfig.json", "package.json", "README.md", "jav-package.json"]) file(a, p);
  for (const f of a.files) assert.ok(isSafePackagePath(f.path), f.path);
  const m = JSON.parse(textOf(a, "jav-package.json"));
  assert.equal(m.format, "jav-react-package");
  assert.equal(m.version, 1);
  assert.deepEqual(m.document, { id: "doc-a", name: "Mi Documento", revision: "7" });
  assert.deepEqual(m.root, { id: "screen", name: "Pantalla Reserva" });
  // Tema completo: también las variables que la raíz no usa.
  assert.match(textOf(a, m.theme), /--color-brand/);
  assert.match(textOf(a, "README.md"), /componente \*\*visual\*\*/);
  assert.match(textOf(a, "README.md"), /Diferencias con «React \+ Tailwind \(\.tsx\)»/);
  const pkg = JSON.parse(textOf(a, "package.json"));
  assert.deepEqual(Object.keys(pkg.dependencies), ["react", "react-dom"]);
  assert.ok(pkg.devDependencies.vite && pkg.devDependencies["@tailwindcss/vite"]);
});

test("package: prototype links, states, motion and code layers are disclosed in preflight and manifest", () => {
  const doc = fixture([
    { id: "go", type: "frame", width: 80, height: 30, prototype: [{ trigger: "click", action: "navigate", targetId: "next" }], code: { kind: "react", source: "export default function X(){return null}" } },
  ], [{ id: "next", type: "frame", width: 10, height: 10 }]);
  doc.pages[0]!.children[0]!.motion = { durationMs: 100, fps: 30, tracks: [] } as unknown as JavNode["motion"];
  const pkg = buildReactPackage(doc, "screen", ID);
  const pre = reactPackagePreflight(pkg);
  const feats = pre.limits.map((l) => l.feature);
  for (const f of ["links", "motion", "code"]) assert.ok(feats.includes(f), f);
  assert.deepEqual(JSON.parse(textOf(pkg, "jav-package.json")).limits.map((l: { feature: string }) => l.feature), feats);
  assert.match(textOf(pkg, "README.md"), /Enlaces del prototipo/);
  // El preflight no lleva contenidos, solo nombres y tamaños.
  assert.ok(!JSON.stringify(pre).includes("export default function X"));
  assert.equal(pre.revision, "7");
  assert.equal(pre.docId, "doc-a");
});

test("package: only reachable local images are included; remote and unknown are listed as missing", () => {
  const doc = fixture(
    [
      { id: "img", type: "image", name: "Foto", src: PNG, width: 10, height: 10 },
      { id: "remote", type: "image", src: "https://example.com/x.png?token=secreto", width: 10, height: 10 },
    ],
    [{ id: "other", type: "image", name: "Ajena", src: PNG.replace("AAAAAEl", "AAAAAEm"), width: 10, height: 10 }],
  );
  const pkg = buildReactPackage(doc, "screen", ID);
  const assets = pkg.files.filter((f) => f.path.startsWith("public/assets/"));
  assert.equal(assets.length, 1);
  assert.ok(assets[0]!.data instanceof Uint8Array && (assets[0]!.data as Uint8Array)[1] === 0x50);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.ok(tsx.includes(`/${assets[0]!.path.slice("public/".length)}`));
  assert.ok(!tsx.includes("data:image"));
  const m = JSON.parse(textOf(pkg, "jav-package.json"));
  assert.deepEqual(m.assets.missing, ["https://example.com/x.png"]);
  assert.ok(!textOf(pkg, "jav-package.json").includes("secreto"));
});

test("package: Code Connect never imports repository modules", () => {
  const doc = fixture([{ id: "inst", type: "instance", ref: "btn" }], [
    { id: "btn", type: "frame", reusable: true, name: "Boton", width: 40, height: 20, codeConnect: { module: "@/components/ui/button", export: "Button" }, children: [] },
  ]);
  const pkg = buildReactPackage(doc, "screen", ID);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.ok(!tsx.includes("@/components/ui/button"));
  assert.match(tsx, /function Boton/);
  assert.ok(pkg.manifest.warnings.some((w) => /Code Connect/.test(w)));
  assert.ok(pkg.manifest.limits.some((l) => l.feature === "codeConnect"));
  // El documento original no cambia.
  assert.ok(doc.pages[0]!.children[1]!.codeConnect);
});

test("package: icon libraries become explicit dependencies only when used", () => {
  const doc = fixture([{ id: "i", type: "icon", icon: "house", width: 16, height: 16 }]);
  const pkg = JSON.parse(textOf(buildReactPackage(doc, "screen", ID), "package.json"));
  assert.ok(pkg.dependencies["lucide-react"]);
  assert.equal(pkg.dependencies["@phosphor-icons/react"], undefined);
});

test("package: fonts are disclosed without fetching; Google linked, Inter missing", () => {
  const doc = fixture([{ id: "a", type: "text", text: "x", fontFamily: "Roboto" }, { id: "b", type: "text", text: "y" }]);
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.deepEqual(pkg.manifest.fonts.google, ["Roboto"]);
  assert.ok(pkg.manifest.fonts.missing.includes("Inter"));
  assert.match(textOf(pkg, "index.html"), /fonts\.googleapis\.com/);
});

test("package: missing root and limits fail before building", () => {
  const doc = fixture([]);
  assert.throws(() => buildReactPackage(doc, "nope", ID), ReactPackageError);
  assert.throws(() => buildReactPackage(doc, "screen/child", ID), ReactPackageError);
  const many = fixture(Array.from({ length: REACT_PACKAGE_MAX_ASSETS + 1 }, (_, i) => ({ id: `im${i}`, type: "image" as const, name: `im${i}`, src: `data:image/png;base64,${btoa(String(i).padEnd(8, "x"))}`, width: 1, height: 1 })));
  assert.throws(() => buildReactPackage(many, "screen", ID), /máximo/);
});

test("safe package paths reject traversal and absolute names", () => {
  for (const bad of ["../x", "/x", "a/../b", "a\\b", ".env", "a//b", "a/./b"]) assert.equal(isSafePackagePath(bad), false, bad);
  assert.equal(isSafePackagePath("public/assets/foto-2.png"), true);
});
