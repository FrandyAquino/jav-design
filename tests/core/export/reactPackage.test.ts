import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { test } from "node:test";
import { buildReactPackage, isSafePackagePath, reactPackagePreflight, REACT_PACKAGE_MAX_ASSETS, REACT_PACKAGE_MAX_MISSING, ReactPackageError, utf8Length, type ReactPackage } from "../../../src/core/export/reactPackage.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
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

test("package: only reachable local images are included as files", () => {
  const doc = fixture(
    [{ id: "img", type: "image", name: "Foto", src: PNG, width: 10, height: 10 }],
    [{ id: "other", type: "image", name: "Ajena", src: PNG.replace("AAAAAEl", "AAAAAEm"), width: 10, height: 10 }],
  );
  const pkg = buildReactPackage(doc, "screen", ID);
  const assets = pkg.files.filter((f) => f.path.startsWith("public/assets/"));
  assert.equal(assets.length, 1);
  assert.ok(assets[0]!.data instanceof Uint8Array && (assets[0]!.data as Uint8Array)[1] === 0x50);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.ok(tsx.includes(`/${assets[0]!.path.slice("public/".length)}`));
  assert.ok(!tsx.includes("data:image"));
  assert.deepEqual(pkg.manifest.assets.missing, []);
  assert.equal(pkg.manifest.assets.placeholder, null);
});

test("package: an image fully replaced by instance overrides is not delivered; the override image is", () => {
  const doc = fixture([{ id: "solo", type: "instance", ref: "card", overrides: { "card-img": { src: IMG4 } } }], [
    { id: "card", type: "frame", name: "Card", reusable: true, width: 10, height: 10, children: [{ id: "card-img", type: "image", name: "original", src: IMG3, width: 5, height: 5 }] },
  ] as unknown as JavNode[]);
  const pkg = buildReactPackage(doc, "screen", ID);
  const paths = assetPaths(pkg);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.equal(paths.length, 1, `solo la imagen del override: ${paths}`);
  assert.ok(tsx.includes(paths[0]!.slice("public/".length)));
});

test("package: fonts of every emitted variant are disclosed and linked", () => {
  const doc = fixture([{ id: "iv", type: "instance", ref: "v-a" }], [
    { id: "vset", type: "frame", name: "Btn", variantSet: { axes: [{ id: "e", name: "E", values: ["a", "b"] }] }, children: [
      { id: "v-a", type: "frame", name: "A", reusable: true, variant: { e: "a" }, width: 10, height: 10, children: [{ id: "va-t", type: "text", text: "a" }] },
      { id: "v-b", type: "frame", name: "B", reusable: true, variant: { e: "b" }, width: 10, height: 10, children: [{ id: "vb-t", type: "text", text: "b", fontFamily: "Roboto" }] },
    ] },
  ] as unknown as JavNode[]);
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.match(textOf(pkg, "src/PantallaReserva.tsx"), /font-roboto/);
  assert.deepEqual(pkg.manifest.fonts.google, ["Roboto"]);
  assert.match(textOf(pkg, "index.html"), /fonts\.googleapis\.com[^"]*Roboto/);
});

/** Base64 de cada imagen entregada (sin el marcador): compara contenido, no nombres. */
const deliveredData = (pkg: ReactPackage) => pkg.files
  .filter((f) => f.path.startsWith("public/assets/") && f.path !== pkg.manifest.assets.placeholder)
  .map((f) => Buffer.from(f.data as Uint8Array).toString("base64")).sort();
const b64 = (dataUrl: string) => Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64").toString("base64");

test("review: an image fill inherited from the component root survives an instance text override", () => {
  const A = "data:image/png;base64,iVBORw0KGgoAAAAC";
  const doc = fixture([{ id: "inst", type: "instance", ref: "card", overrides: { t: { fontSize: 20 } } }], [
    { id: "card", name: "Card", type: "frame", reusable: true, width: 10, height: 10, fill: [{ type: "image", src: A }], children: [{ id: "t", type: "text", text: "hello" }] },
  ] as unknown as JavNode[]);
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.ok(!base64In(pkg), "sin data:image en el TSX ni en el tema");
  assert.deepEqual(deliveredData(pkg), [b64(A)]);
  const ref = assetPaths(pkg)[0]!.slice("public/".length);
  assert.ok(textOf(pkg, "src/PantallaReserva.tsx").includes(ref));
});

test("review: nested overrides follow effective precedence; only the outer image ships", () => {
  const A = "data:image/png;base64,iVBORw0KGgoAAAAC", B = "data:image/png;base64,iVBORw0KGgoAAAAD";
  const doc = fixture([{ id: "outer", type: "instance", ref: "holder", overrides: { "inner/img": { src: B } } }], [
    { id: "holder", type: "frame", reusable: true, width: 20, height: 20, children: [{ id: "inner", type: "instance", ref: "card", overrides: { img: { src: A } } }] },
    { id: "card", type: "frame", reusable: true, width: 10, height: 10, children: [{ id: "img", type: "image", src: A, width: 5, height: 5 }] },
  ] as unknown as JavNode[]);
  const pkg = buildReactPackage(doc, "screen", ID);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  for (const p of assetPaths(pkg)) assert.ok(tsx.includes(p.slice("public/".length)) || textOf(pkg, pkg.manifest.theme).includes(p.slice("public/".length)), `${p} sin referencia`);
  assert.ok(deliveredData(pkg).includes(b64(B)));
  assert.ok(!base64In(pkg));
});

test("review: a text variable holding an image in an unselected layer ships no bytes", () => {
  const doc = fixture([], [{ id: "other", type: "text", text: "$photo" }]);
  doc.variables["photo"] = { type: "string", value: "data:image/png;base64,iVBORw0KGgoAAAAC" };
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.deepEqual(deliveredData(pkg), []);
  assert.ok(!base64In(pkg));
  assert.deepEqual(pkg.manifest.assets.omittedTokens, ["$photo"]);
});

/** Documento que pasa `validateDocument`, como los que guarda el servidor. */
function validFixture(children: JavNode[], extra: JavNode[] = [], vars: JavDocument["variables"] = {}): JavDocument {
  const doc = blankDocument("Review");
  doc.variables = vars;
  doc.pages[0]!.children = [{ id: "screen", name: "Screen", type: "frame", width: 100, height: 100, children }, ...extra];
  return validateDocument(doc);
}
const VALID_IMG = "data:image/png;base64,iVBORw0KGgoAAAAC";

test("validated: a $variable resolving to an attachment gets the placeholder and is reported, never src=\"\"", () => {
  const pkg = buildReactPackage(validFixture([{ id: "img", type: "image", src: "$photo", width: 10, height: 10 }], [], { photo: { type: "string", value: "attachment:photo" } }), "screen", ID);
  const tsx = file(pkg, pkg.manifest.entry) as string;
  assert.ok(!/src=""/.test(tsx), "sin src vacío");
  assert.equal(pkg.manifest.assets.placeholder, "public/assets/jav-sin-recurso.png");
  assert.ok(tsx.includes("./assets/jav-sin-recurso.png"));
  assert.deepEqual(pkg.manifest.assets.missing, [{ category: "variable", layer: "img" }]);
  assert.match(textOf(pkg, "README.md"), /img/);
});

test("validated: an unrelated responsive frame's image fill is not shipped for an empty selected root", () => {
  const pkg = buildReactPackage(validFixture([], [{ id: "other", type: "frame", width: 100, height: 100, responsive: { enabled: true }, fill: [{ type: "image", src: VALID_IMG }] } as unknown as JavNode]), "screen", ID);
  assert.deepEqual(pkg.manifest.assets.included, []);
  assert.deepEqual(assetPaths(pkg), []);
  assert.ok(!base64In(pkg));
});

test("validated: fonts outside the selected root are neither listed nor linked", () => {
  const pkg = buildReactPackage(validFixture([], [{ id: "other", type: "text", text: "Outside", fontFamily: "Roboto" }]), "screen", ID);
  assert.deepEqual(pkg.manifest.fonts, { google: [], embedded: [], missing: [] });
  assert.ok(!textOf(pkg, "index.html").includes("fonts.googleapis.com"));
});

test("validated: a responsive selected root still ships its own image and uses no base64", () => {
  const pkg = buildReactPackage(validFixture([{ id: "pic", type: "image", name: "pic", src: VALID_IMG, width: 10, height: 10 }], []), "screen", ID);
  assert.deepEqual(assetPaths(pkg), ["public/assets/pic.png"]);
  assert.ok(!base64In(pkg));
});

test("validated: a responsive selected root maps its own image fill in the responsive CSS too", () => {
  const doc = blankDocument("Review");
  doc.pages[0]!.children = [{ id: "screen", name: "Screen", type: "frame", width: 100, height: 100, responsive: { enabled: true }, fill: [{ type: "image", src: VALID_IMG }], children: [] } as unknown as JavNode];
  const pkg = buildReactPackage(validateDocument(doc), "screen", ID);
  assert.equal(assetPaths(pkg).length, 1);
  assert.ok(!base64In(pkg), "ni el TSX ni el CSS responsive llevan base64");
  const ref = assetPaths(pkg)[0]!.slice("public/".length);
  assert.ok((textOf(pkg, pkg.manifest.entry) + textOf(pkg, pkg.manifest.theme)).includes(ref));
});

test("validated: a rejected image variable (direct or aliased) never leaves its address in any delivered text file", () => {
  const doc = validFixture(
    [{ id: "a", type: "image", src: "$photo", width: 10, height: 10 }, { id: "b", type: "image", src: "$alias", width: 10, height: 10 }],
    [],
    { photo: { type: "string", value: "attachment:photo-secreto" }, alias: { type: "string", value: "$destino" }, destino: { type: "string", value: "attachment:destino-secreto" } },
  );
  const pkg = buildReactPackage(doc, "screen", ID);
  for (const f of pkg.files) if (typeof f.data === "string") assert.ok(!/attachment:|secreto/.test(f.data), `${f.path} conserva la dirección`);
  assert.ok(!JSON.stringify(reactPackagePreflight(pkg)).includes("secreto"));
  assert.ok(/--photo: "\.\/assets\/jav-sin-recurso\.png"/.test(textOf(pkg, pkg.manifest.theme)), "el tema conserva la clave con el marcador");
  assert.deepEqual(pkg.manifest.assets.missing.map((m) => `${m.category}:${m.layer}`).sort(), ["variable:a", "variable:b"]);
});

test("validated: a variable used as image and as text keeps its text value and warns", () => {
  const doc = validFixture(
    [{ id: "img", type: "image", src: "$mixta", width: 10, height: 10 }, { id: "t", type: "text", text: "$mixta" }],
    [],
    { mixta: { type: "string", value: "attachment:visible" } },
  );
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.ok(textOf(pkg, pkg.manifest.theme).includes("attachment:visible"), "el texto del documento se conserva en el tema");
  assert.ok(!/src="attachment:/.test(textOf(pkg, pkg.manifest.entry)), "la imagen no apunta a la dirección");
  assert.ok(pkg.manifest.warnings.some((w) => w.includes("$mixta")), "avisa del uso mixto");
  assert.match(textOf(pkg, "README.md"), /\$mixta/);
});

const FACE = (family: string, data: string, weight = 400) => ({ family, weight, style: "normal" as const, format: "woff2" as const, data });

test("validated: only custom fonts the emitted code uses are embedded; unused font bytes are absent", () => {
  const doc = blankDocument("Review");
  doc.fonts = { "f-000000000001": FACE("Acme Sans", "d09GMgAAQUNNRQ=="), "f-000000000002": FACE("Otra Propia", "d09GMgAAT1RSQQ==") } as unknown as JavDocument["fonts"];
  doc.pages[0]!.children = [{ id: "screen", name: "Screen", type: "frame", width: 100, height: 100, children: [] }];
  const empty = buildReactPackage(validateDocument(doc), "screen", ID);
  const emptyTheme = textOf(empty, empty.manifest.theme);
  assert.ok(!emptyTheme.includes("d09GMgAAQUNNRQ==") && !emptyTheme.includes("@font-face"), "raíz vacía: sin bytes de fuentes");
  assert.deepEqual(empty.manifest.fonts.embedded, []);

  // Una variante no seleccionada y un override usan las fuentes: su código va en el archivo, así que se incrustan.
  doc.pages[0]!.children = [
    { id: "screen", name: "Screen", type: "frame", width: 100, height: 100, children: [
      { id: "iv", type: "instance", ref: "v-a" },
      { id: "ov", type: "instance", ref: "card", overrides: { "card-t": { fontFamily: "Otra Propia" } } },
    ] },
    { id: "vset", type: "frame", name: "Btn", variantSet: { axes: [{ id: "e", name: "E", values: ["a", "b"] }] }, children: [
      { id: "v-a", type: "frame", name: "A", reusable: true, variant: { e: "a" }, width: 10, height: 10, children: [{ id: "va-t", type: "text", text: "a" }] },
      { id: "v-b", type: "frame", name: "B", reusable: true, variant: { e: "b" }, width: 10, height: 10, children: [{ id: "vb-t", type: "text", text: "b", fontFamily: "Acme Sans" }] },
    ] },
    { id: "card", type: "frame", name: "Card", reusable: true, width: 10, height: 10, children: [{ id: "card-t", type: "text", text: "c" }] },
  ] as unknown as JavNode[];
  const used = buildReactPackage(validateDocument(doc), "screen", ID);
  const theme = textOf(used, used.manifest.theme);
  assert.ok(theme.includes("d09GMgAAQUNNRQ==") && theme.includes("d09GMgAAT1RSQQ=="), "las dos caras usadas se incrustan");
  assert.deepEqual(used.manifest.fonts.embedded, ["Acme Sans", "Otra Propia"]);
  assert.equal(used.manifest.files.find((f) => f.path === used.manifest.theme)!.bytes, utf8Length(theme), "el manifiesto cuenta el tema entregado");
  assert.ok(used.bytes > empty.bytes);
});

const SECRET_URL = "https://usuario:clave@cdn.secreto.example/ruta-privada/a.png?token=SECRETO#frag";
const LEAKS = ["SECRETO", "ruta-privada", "cdn.secreto.example", "usuario:clave", "./local-privado.png", "attachment:adj", "blob:", "file:"];
/** Todo lo entregado: archivos de texto, binarios como latin1 y la revisión previa. */
const everythingDelivered = (pkg: ReactPackage) =>
  [...pkg.files.map((f) => (typeof f.data === "string" ? f.data : Buffer.from(f.data).toString("latin1"))), JSON.stringify(reactPackagePreflight(pkg))].join("\n");

test("package: no resource or link URL reaches any delivered file; placeholders and categories are disclosed", () => {
  const doc = fixture([
    { id: "remote", type: "image", name: "Remota", src: SECRET_URL, width: 10, height: 10 },
    { id: "fillimg", type: "frame", width: 10, height: 10, fill: [{ type: "image", src: SECRET_URL }] as unknown as JavNode["fill"] },
    { id: "adj", type: "image", src: "attachment:adj-123", width: 10, height: 10 },
    { id: "rel", type: "image", src: "./local-privado.png", width: 10, height: 10 },
    { id: "blob", type: "image", src: "blob:http://x/1", width: 10, height: 10 },
    { id: "link", type: "text", text: "Ir", href: SECRET_URL },
    { id: "inst", type: "instance", ref: "card", overrides: { "card-img": { src: SECRET_URL } } },
    { id: "varimg", type: "image", src: "$foto", width: 10, height: 10 },
    { id: "aliasimg", type: "image", src: "$alias", width: 10, height: 10 },
  ], [
    { id: "card", type: "frame", reusable: true, width: 20, height: 20, children: [{ id: "card-img", type: "image", src: PNG, width: 5, height: 5 }] },
    { id: "unrelated", type: "image", src: SECRET_URL.replace("a.png", "b.png"), width: 5, height: 5 },
  ]);
  // Variables usadas SOLO como imagen: su valor remoto se sustituye también en el tema.
  doc.variables["foto"] = { type: "string", value: SECRET_URL };
  doc.variables["alias"] = { type: "string", value: "$destino" };
  doc.variables["destino"] = { type: "string", value: SECRET_URL.replace("a.png", "c.png") };
  const pkg = buildReactPackage(doc, "screen", ID);
  const all = everythingDelivered(pkg);
  for (const leak of LEAKS) assert.ok(!all.includes(leak), `se filtra ${leak}`);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.ok(!/src=""/.test(tsx), "nunca src vacío");
  const ph = pkg.manifest.assets.placeholder;
  assert.ok(ph && pkg.files.some((f) => f.path === ph), "marcador transparente incluido");
  assert.ok(tsx.includes(`/${ph!.slice("public/".length)}`));
  const missing = pkg.manifest.assets.missing.map((m) => `${m.category}:${m.layer}`).sort();
  assert.deepEqual(missing, ["attachment:adj", "local:rel", "other:blob", "remote:fillimg", "remote:inst", "remote:remote", "variable:aliasimg", "variable:varimg"]);
  assert.equal(pkg.manifest.assets.missingTruncated, false);
  // Los enlaces se omiten y se declaran.
  assert.ok(pkg.manifest.limits.some((l) => l.feature === "hrefs" && l.support === "none"));
  assert.match(textOf(pkg, "README.md"), /Enlaces web de capas/);
});

const IMG2 = "data:image/png;base64,iVBORw0KGgoAAAAB";

test("package: an image variable delivers the value the generated code uses; a remote mode is never emitted as an address", () => {
  const doc = fixture([{ id: "ph", type: "image", name: "Foto", src: "$photo", width: 10, height: 10 }, { id: "mx", type: "image", name: "Mixta", src: "$mixta", width: 10, height: 10 }]);
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }] as unknown as JavDocument["themes"];
  doc.variables["photo"] = { type: "string", axis: "modo", value: PNG, values: { oscuro: IMG2 } } as unknown as JavDocument["variables"][string];
  doc.variables["mixta"] = { type: "string", axis: "modo", value: SECRET_URL, values: { oscuro: PNG } } as unknown as JavDocument["variables"][string];
  const pkg = buildReactPackage(doc, "screen", ID);
  const all = everythingDelivered(pkg);
  for (const leak of LEAKS) assert.ok(!all.includes(leak), `se filtra ${leak}`);
  // El TSX usa el valor del modo predeterminado: esa imagen se entrega; la del otro modo no la lee el código generado.
  assert.deepEqual(deliveredData(pkg), [b64(PNG)]);
  assert.ok(!base64In(pkg), "el tema no lleva imágenes en base64");
  assert.deepEqual(pkg.manifest.assets.missing, [{ category: "variable", layer: "mx" }]);
  assert.deepEqual(pkg.manifest.assets.omittedTokens, ["$mixta", "$photo"]);
});

test("package: ordinary text variables are delivered unchanged and never reported", () => {
  const doc = fixture([{ id: "t", type: "text", text: "$horario" }]);
  doc.variables["horario"] = { type: "string", value: "Horario: 9 a 5" };
  doc.variables["sep"] = { type: "string", value: "A // B" };
  doc.variables["web"] = { type: "string", value: "https://example.com/contacto" };
  const pkg = buildReactPackage(doc, "screen", ID);
  const theme = textOf(pkg, pkg.manifest.theme);
  for (const v of ["Horario: 9 a 5", "A // B", "https://example.com/contacto"]) assert.ok(theme.includes(v), `conserva «${v}»`);
  assert.deepEqual(pkg.manifest.assets.missing, []);
  assert.equal(pkg.manifest.assets.placeholder, null);
});

test("package: a variable used both as image and as text keeps its text; the image gets the placeholder and a warning", () => {
  const doc = fixture([{ id: "t", type: "text", text: "$ambos" }, { id: "im", type: "image", src: "$ambos", width: 5, height: 5 }]);
  doc.variables["ambos"] = { type: "string", value: "https://example.com/visible.png" };
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.ok(textOf(pkg, pkg.manifest.theme).includes("https://example.com/visible.png"), "el texto del documento se conserva");
  assert.ok(!/src=\{?["'`]https:/.test(textOf(pkg, "src/PantallaReserva.tsx")), "ninguna imagen apunta a la dirección");
  assert.deepEqual(pkg.manifest.assets.missing, [{ category: "variable", layer: "im" }]);
  assert.ok(pkg.manifest.warnings.some((w) => w.includes("$ambos")));
});

test("package: broken or cyclic image variables get the placeholder", () => {
  const doc = fixture([{ id: "c", type: "image", src: "$a", width: 5, height: 5 }, { id: "m", type: "image", src: "$nada", width: 5, height: 5 }]);
  doc.variables["a"] = { type: "string", value: "$b" };
  doc.variables["b"] = { type: "string", value: "$a" };
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.deepEqual(pkg.manifest.assets.missing.map((m) => `${m.category}:${m.layer}`).sort(), ["variable:c", "variable:m"]);
});

test("placeholder is a real 1×1 RGBA PNG with alpha 0", () => {
  const doc = fixture([{ id: "r", type: "image", src: "https://x.example/a.png", width: 1, height: 1 }]);
  const pkg = buildReactPackage(doc, "screen", ID);
  const png = Buffer.from(file(pkg, pkg.manifest.assets.placeholder!) as Uint8Array);
  assert.equal(png.readUInt32BE(16), 1); assert.equal(png.readUInt32BE(20), 1);
  assert.equal(png[24], 8); assert.equal(png[25], 6);
  const idat = png.indexOf("IDAT");
  const len = png.readUInt32BE(idat - 4);
  assert.deepEqual([...inflateSync(png.subarray(idat + 4, idat + 4 + len))], [0, 0, 0, 0, 0]);
});

const IMG3 = "data:image/png;base64,iVBORw0KGgoAAAAC";
const IMG4 = "data:image/png;base64,iVBORw0KGgoAAAAD";
const assetPaths = (pkg: ReactPackage) => pkg.files.filter((f) => f.path.startsWith("public/assets/")).map((f) => f.path).sort();
const base64In = (pkg: ReactPackage) => pkg.files.some((f) => typeof f.data === "string" && /data:image\/png;base64/.test(f.data));

test("package: empty root with an unused image variable delivers no asset bytes; the token key stays", () => {
  const doc = fixture([]);
  doc.variables["unused"] = { type: "string", value: IMG3 };
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.ok(!assetPaths(pkg).some((p) => p.includes("unused")), "sin public/assets/unused.png");
  assert.ok(!base64In(pkg), "sin base64 en ningún archivo");
  assert.match(textOf(pkg, pkg.manifest.theme), /--unused/);
  assert.deepEqual(pkg.manifest.assets.omittedTokens, ["$unused"]);
  assert.match(textOf(pkg, "README.md"), /\$unused/);
});

test("package: visible text equal to an asset path is delivered exactly", () => {
  const doc = fixture([
    { id: "logo", type: "image", name: "logo", src: PNG, width: 10, height: 10 },
    { id: "t1", type: "text", text: "Consulta ./assets/logo.png" },
    { id: "t2", type: "text", text: "$ruta" },
  ]);
  doc.variables["ruta"] = { type: "string", value: "/assets/x.png y ./assets/logo.png" };
  const pkg = buildReactPackage(doc, "screen", ID);
  const tsx = textOf(pkg, "src/PantallaReserva.tsx");
  assert.ok(tsx.includes("Consulta ./assets/logo.png"), "el texto no cambia");
  assert.ok(textOf(pkg, pkg.manifest.theme).includes("/assets/x.png y ./assets/logo.png"), "la variable de texto no cambia");
  assert.deepEqual(assetPaths(pkg), ["public/assets/logo.png"]);
  assert.match(tsx, /src="\.\/assets\/logo\.png"/);
});

test("package: variant sets, overrides and aliased mode variables deliver exactly the reachable images", () => {
  const doc = fixture([
    { id: "inst", type: "instance", ref: "v-a" },
    { id: "ov", type: "instance", ref: "card", overrides: { "card-img": { src: IMG4 } } },
    { id: "al", type: "image", name: "alias", src: "$alias", width: 5, height: 5 },
  ], [
    { id: "vset", type: "frame", name: "Botón", variantSet: { axes: [{ id: "estado", name: "Estado", values: ["a", "b"] }] }, children: [
      { id: "v-a", type: "frame", name: "A", reusable: true, variant: { estado: "a" }, width: 10, height: 10, children: [{ id: "v-a-img", type: "image", name: "va", src: PNG, width: 5, height: 5 }] },
      { id: "v-b", type: "frame", name: "B", reusable: true, variant: { estado: "b" }, width: 10, height: 10, children: [{ id: "v-b-img", type: "image", name: "vb", src: IMG2, width: 5, height: 5 }] },
    ] },
    { id: "card", type: "frame", name: "Card", reusable: true, width: 10, height: 10, children: [{ id: "card-img", type: "image", name: "ci", src: IMG3, width: 5, height: 5 }] },
    { id: "ajeno", type: "frame", name: "Ajeno", reusable: true, width: 10, height: 10, children: [{ id: "ajeno-img", type: "image", name: "ajeno", src: "data:image/png;base64,iVBORw0KGgoAAAAE", width: 5, height: 5 }] },
  ] as unknown as JavNode[]);
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }] as unknown as JavDocument["themes"];
  doc.variables["alias"] = { type: "string", value: "$destino" };
  doc.variables["destino"] = { type: "string", axis: "modo", value: "data:image/png;base64,iVBORw0KGgoAAAAF", values: { oscuro: "data:image/png;base64,iVBORw0KGgoAAAAG" } } as unknown as JavDocument["variables"][string];
  const pkg = buildReactPackage(doc, "screen", ID);
  const paths = assetPaths(pkg);
  const all = pkg.files.filter((f) => typeof f.data === "string").map((f) => f.data).join("\n");
  // Las dos variantes (el código incluye ambas), la imagen del override (no la original de Card, sustituida en su única
  // instancia), el modo predeterminado del alias y nada del componente ajeno.
  assert.deepEqual(deliveredData(pkg), [b64(PNG), b64(IMG2), b64(IMG4), b64("data:image/png;base64,iVBORw0KGgoAAAAF")].sort());
  for (const p of paths) assert.ok(all.includes(p.slice("public/".length)), `${p} se referencia`);
  assert.ok(!base64In(pkg));
  assert.deepEqual(pkg.manifest.assets.missing, []);
});

test("package: text, names or other properties equal to a component id never ship that component's images", () => {
  const doc = fixture([
    { id: "t", type: "text", name: "ajeno", text: "ajeno" },
    { id: "f", type: "frame", name: "card", width: 4, height: 4, alt: "ajeno" } as unknown as JavNode,
    { id: "real", type: "instance", ref: "card" },
    { id: "sw", type: "instance", ref: "holder", propValues: { icono: "icono-b", rotulo: "ajeno" } },
  ], [
    { id: "ajeno", type: "frame", name: "Ajeno", reusable: true, width: 10, height: 10, children: [{ id: "ajeno-img", type: "image", name: "ajeno", src: "data:image/png;base64,iVBORw0KGgoAAAAE", width: 5, height: 5 }] },
    { id: "card", type: "frame", name: "Card", reusable: true, width: 10, height: 10, children: [{ id: "card-img", type: "image", name: "tarjeta", src: IMG3, width: 5, height: 5 }] },
    { id: "holder", type: "frame", name: "Holder", reusable: true, width: 10, height: 10,
      componentProps: [{ id: "icono", name: "Icono", type: "swap", default: "icono-a", preferred: ["icono-c"] }, { id: "rotulo", name: "Rótulo", type: "text", default: "x" }],
      children: [{ id: "holder-slot", type: "instance", ref: "icono-a", bind: { ref: "icono" } }] },
    { id: "icono-a", type: "frame", name: "IA", reusable: true, width: 4, height: 4, children: [{ id: "ia-img", type: "image", name: "ia", src: IMG4, width: 4, height: 4 }] },
    { id: "icono-b", type: "frame", name: "IB", reusable: true, width: 4, height: 4, children: [{ id: "ib-img", type: "image", name: "ib", src: "data:image/png;base64,iVBORw0KGgoAAAAH", width: 4, height: 4 }] },
    { id: "icono-c", type: "frame", name: "IC", reusable: true, width: 4, height: 4, children: [{ id: "ic-img", type: "image", name: "ic", src: "data:image/png;base64,iVBORw0KGgoAAAAI", width: 4, height: 4 }] },
  ] as unknown as JavNode[]);
  const pkg = buildReactPackage(doc, "screen", ID);
  const paths = assetPaths(pkg);
  assert.ok(!paths.some((p) => p.includes("ajeno")), `el componente nombrado solo en texto no se entrega: ${paths}`);
  // Referencias reales que el código generado usa: instancia, valor de intercambio elegido y el predeterminado.
  for (const name of ["tarjeta", "ib", "ia"]) assert.ok(paths.some((p) => p.includes(`/${name}`)), `entrega ${name}: ${paths}`);
  // Un candidato «preferido» que nadie elige no se genera: tampoco su imagen.
  assert.ok(!paths.some((p) => p.includes("/ic")), `el preferido no elegido no se entrega: ${paths}`);
  assert.ok(textOf(pkg, "src/PantallaReserva.tsx").includes("ajeno"), "el texto del usuario se conserva");
});

test("package: missing references are bounded and truncation is reported", () => {
  const doc = fixture(Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, type: "image" as const, src: `https://x.example/${i}.png`, width: 1, height: 1 })));
  const pkg = buildReactPackage(doc, "screen", ID);
  assert.equal(pkg.manifest.assets.missing.length, REACT_PACKAGE_MAX_MISSING);
  assert.equal(pkg.manifest.assets.missingTruncated, true);
  assert.match(textOf(pkg, "README.md"), /lista se cortó/);
});

test("package: byte budget is consumed before decoding; invalid base64 is rejected before decoding", () => {
  let decoded = 0;
  const decode = (b64: string) => { decoded++; return new Uint8Array(b64.length); };
  const big = `data:image/png;base64,${"A".repeat(4000)}`;
  assert.throws(() => buildReactPackage(fixture([{ id: "b", type: "image", name: "b", src: big, width: 1, height: 1 }]), "screen", ID, undefined, { maxBytes: 2000, decode }), /supera/);
  assert.equal(decoded, 0);
  assert.throws(() => buildReactPackage(fixture([{ id: "b", type: "image", name: "b", src: "data:image/png;base64,AAA=A", width: 1, height: 1 }]), "screen", ID, undefined, { decode }), /imagen/);
  assert.equal(decoded, 0);
  assert.equal(utf8Length("aé€😀"), 1 + 2 + 3 + 4);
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
