import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { DEFAULT_CODE_OPTIONS, exportCode } from "../../../src/core/export/code.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact, exportReactMany } from "../../../src/core/export/exportReact.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";
const JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
const HOSTILE = '"><script>alert(1)</script>';

/**
 * Documento pequeño: un componente «Chip» con un texto, y dos pantallas que lo usan (con imagen e icono la
 * primera). Todo a mano, sin pasar por ops.
 */
function smallDoc(extra?: (doc: JavDocument) => void): JavDocument {
  const doc = blankDocument("Prueba código");
  const chip: JavNode = {
    id: "chip", type: "frame", name: "Chip", reusable: true, x: 2000, y: 0, layout: "horizontal", padding: 8, fill: "$jav.violet",
    children: [{ id: "chip-label", type: "text", text: "Hola", color: "#ffffff" }],
  };
  const home: JavNode = {
    id: "home", type: "frame", name: "Inicio", x: 0, y: 0, width: 400, height: 300, layout: "vertical", gap: 12, fill: "#ffffff",
    children: [
      { id: "home-title", type: "text", name: "Título", text: "Bienvenida" },
      { id: "home-chip", type: "instance", ref: "chip", overrides: { "chip-label": { text: "Uno" } } },
      { id: "home-photo", type: "image", name: "Foto héroe", width: 120, height: 80, src: PNG },
      { id: "home-icon", type: "icon", icon: "arrow-right", width: 16, height: 16 },
    ],
  };
  const about: JavNode = {
    id: "about", type: "frame", name: "Acerca", x: 0, y: 600, width: 400, height: 200, layout: "vertical",
    children: [{ id: "about-chip", type: "instance", ref: "chip" }],
  };
  doc.pages[0].children.push(chip, home, about);
  extra?.(doc);
  return doc;
}

const tsxOk = (tsx: string) => assert.doesNotThrow(() => transformSync(tsx, { loader: "tsx" }));

test("solo la descarga HTML optativa de un frame fijo ajusta la composición al ancho", () => {
  const doc = blankDocument("Ajuste de descarga");
  const page = doc.pages[0]!;
  page.children = [
    { id: "fixed", type: "frame", width: 430, height: 240 },
    { id: "fill", type: "frame", width: "fill", height: 240 },
    { id: "hug", type: "frame", width: "hug", height: 240 },
    { id: "responsive", type: "frame", width: 430, height: 240, responsive: { enabled: true }, breakpoints: { tablet: { width: 350 } } },
  ];
  const fit = (target: Parameters<typeof exportHtml>[1]) => exportHtml(doc, target, undefined, undefined, { fitFrame: true });
  const wrapper = /container-type:inline-size/;
  assert.match(fit("fixed"), /zoom:min\(1, tan\(atan2\(100cqw, 430px\)\)\)/);
  assert.doesNotMatch(exportHtml(doc, "fixed"), wrapper);
  assert.doesNotMatch(fit({ page: page.id }), wrapper);
  for (const id of ["fill", "hug", "responsive"]) assert.equal(fit(id), exportHtml(doc, id));
  assert.match(fit("responsive"), /@media \(width < 768px\)/);
});

test("opciones por defecto del contrato", () => {
  assert.deepEqual(DEFAULT_CODE_OPTIONS, { fullDocument: false, assets: true, layerAttrs: "none" });
});

test("react-tailwind: un id es exportReact; fragmento sin la línea de uso del tema", () => {
  const doc = smallDoc();
  const ref = exportReact(doc, "home");
  const full = exportCode(doc, { ids: ["home"] }, "react-tailwind", { fullDocument: true });
  assert.equal(full.code, ref.tsx);
  assert.equal(full.css, ref.css);
  assert.equal(full.language, "tsx");
  assert.equal(full.filename, "Inicio.tsx");
  assert.deepEqual(full.warnings, []);
  const frag = exportCode(doc, { ids: ["home"] }, "react-tailwind");
  assert.doesNotMatch(frag.code, /\/\/ Estilos:/);
  assert.equal(frag.code, ref.tsx.replace(/^\/\/ Estilos:.*\n/m, ""));
  tsxOk(frag.code);
});

test("exportReact y exportHtml sin opciones no cambian", () => {
  const doc = smallDoc();
  assert.equal(exportReact(doc, "home", {}).tsx, exportReact(doc, "home").tsx);
  assert.equal(exportReact(doc, "home", { layerAttrs: "none", assets: true }).tsx, exportReact(doc, "home").tsx);
  assert.equal(exportCode(doc, { ids: ["home"] }, "html-css", { fullDocument: true }).code, exportHtml(doc, "home"));
  assert.equal(exportCode(doc, { page: doc.pages[0].id }, "html-css", { fullDocument: true }).code, exportHtml(doc, { page: doc.pages[0].id }));
});

test("exportReactMany: dos frames que comparten un componente lo escriben una sola vez", () => {
  const doc = smallDoc();
  const out = exportReactMany(doc, { ids: ["home", "about"] });
  assert.equal(out.tsx.match(/export function Chip\(/g)?.length, 1);
  assert.match(out.tsx, /export function Inicio\(\)/);
  assert.match(out.tsx, /export function Acerca\(\)/);
  assert.match(out.tsx, /<Chip label="Uno"/);
  assert.match(out.tsx, /import \{ ArrowRight \} from "lucide-react";/);
  assert.equal(out.name, "Inicio");
  tsxOk(out.tsx);
  const code = exportCode(doc, { ids: ["home", "about"] }, "react-tailwind");
  assert.equal(code.code.match(/export function Chip\(/g)?.length, 1);
  assert.equal(code.filename, "Inicio.tsx");
});

test("exportReactMany: nombres únicos entre raíces, componentes y página", () => {
  const doc = smallDoc((d) => {
    const about = d.pages[0].children.find((n) => n.id === "about")!;
    about.name = "Inicio";
    d.pages[0].name = "Chip";
  });
  const out = exportReactMany(doc, { page: doc.pages[0].id });
  // Raíces primero (Chip, Inicio, Inicio2), después la página (Chip2) y los componentes ya registrados por su raíz.
  for (const fn of ["Chip", "Inicio", "Inicio2", "Chip2"]) assert.equal(out.tsx.match(new RegExp(`export function ${fn}\\(`, "g"))?.length, 1, fn);
  assert.equal(out.name, "Chip2");
  tsxOk(out.tsx);
});

test("exportReactMany por página: una función por raíz y la de la página en columna, de arriba abajo", () => {
  const doc = smallDoc();
  const out = exportReactMany(doc, { page: "Página 1" });
  const page = out.tsx.slice(out.tsx.indexOf("export function Pagina1()"));
  assert.match(page, /<div className="flex flex-col items-start gap-10">/);
  // `chip` y `home` están en y = 0 (chip más a la derecha) y `about` en y = 600.
  const at = (fn: string) => page.indexOf(`<${fn} />`);
  assert.ok(at("Inicio") >= 0 && at("Inicio") < at("Chip") && at("Chip") < at("Acerca"));
  assert.equal(out.name, "Pagina1");
  tsxOk(out.tsx);
});

test("exportReactMany: errores claros", () => {
  const doc = smallDoc();
  assert.throws(() => exportReactMany(doc, { ids: ["home", "nada"] }), /nodo "nada" no existe/);
  assert.throws(() => exportReactMany(doc, { ids: [] }), /al menos un id/);
  assert.throws(() => exportReactMany(doc, { page: "No existe" }), /página "No existe" no existe/);
  const empty = smallDoc((d) => d.pages.push({ id: "p-vacia", name: "Vacía", children: [] }));
  assert.throws(() => exportReactMany(empty, { page: "p-vacia" }), /está vacía/);
  assert.throws(() => exportCode(doc, { ids: ["nada"] }, "html-tailwind"), /no existe/);
});

test("html-css: fragmento sin doctype ni scripts, en flujo; varios uno detrás de otro", () => {
  const doc = smallDoc();
  const frag = exportCode(doc, { ids: ["home"] }, "html-css");
  assert.equal(frag.language, "html");
  assert.equal(frag.filename, "Inicio.html");
  assert.equal(frag.css, undefined);
  assert.doesNotMatch(frag.code, /<!doctype|<head|<script|<body/i);
  assert.match(frag.code, /^<div style="[^"]*"[^>]* data-name="Inicio">/);
  assert.doesNotMatch(frag.code.split("\n")[0], /position:absolute/);
  const many = exportCode(doc, { ids: ["home", "about"] }, "html-css");
  assert.match(many.code, /^<div style="display:flex;flex-direction:column/);
  assert.ok(many.code.indexOf('data-name="Inicio"') < many.code.indexOf('data-name="Acerca"'));
  assert.equal(many.filename, "Prueba-código.html");
  const manyFull = exportCode(doc, { ids: ["home", "about"] }, "html-css", { fullDocument: true });
  assert.match(manyFull.code, /^<!doctype html>/);
  assert.match(manyFull.code, /data-name="Inicio"[\s\S]*data-name="Acerca"/);
  assert.match(manyFull.code, /lucide\.createIcons/);
});

test("html-tailwind: fragmento con class=, sin funciones de componente, iconos data-lucide y tema en css", () => {
  const doc = smallDoc();
  const out = exportCode(doc, { ids: ["home"] }, "html-tailwind");
  assert.equal(out.language, "html");
  assert.doesNotMatch(out.code, /className|<!doctype|<script|<Chip|export function|\{\/\*/);
  assert.match(out.code, /^<div class="relative w-\[400px\] h-\[300px\] flex flex-col items-start gap-3 bg-\[#ffffff\]"/);
  // La instancia se expande en línea, con el texto de su override.
  assert.match(out.code, /<div class="[^"]*bg-jav-violet[^"]*"[^>]*>\n\s*<p class="[^"]*">Uno<\/p>/);
  assert.match(out.code, /<i data-lucide="arrow-right" style="width:100%;height:100%"><\/i>/);
  // U12: sin `alt` explícito, `alt=""` previo y nunca el nombre «Foto héroe».
  assert.match(out.code, /<img src="data:image\/png;base64,[^"]+" alt="" class="[^"]*object-cover[^"]*">/);
  assert.doesNotMatch(out.code, /alt="Foto/);
  assert.doesNotMatch(out.code, /\/>/);
  assert.match(out.css ?? "", /@theme \{/);
  assert.equal(out.filename, "Inicio.html");
});

test("html-tailwind: documento completo con Tailwind del navegador fijo, @theme en text/tailwindcss y Lucide", () => {
  const doc = smallDoc();
  const out = exportCode(doc, { page: doc.pages[0].id }, "html-tailwind", { fullDocument: true });
  assert.match(out.code, /^<!doctype html>/);
  assert.match(out.code, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@tailwindcss\/browser@4\.1\.11\/dist\/index\.global\.js" integrity="sha384-[A-Za-z0-9+\/=]+" crossorigin="anonymous"><\/script>/);
  assert.match(out.code, /<style type="text\/tailwindcss">\n\/\* Tokens[\s\S]*@theme \{[\s\S]*<\/style>/);
  assert.match(out.code, /fonts\.googleapis\.com\/css2\?family=Inter/);
  assert.match(out.code, /unpkg\.com\/lucide@[^"]+" integrity="sha384-/);
  assert.match(out.code, /<div class="flex flex-col items-start gap-10">/);
  assert.equal(out.css, undefined);
  assert.equal(out.filename, "Página-1.html");
});

test("assets: false cambia cada data: por ./assets/<nombre>.<ext> únicos y avisa; http(s) se queda", () => {
  const doc = smallDoc((d) => {
    const home = d.pages[0].children.find((n) => n.id === "home")!;
    home.children!.push(
      { id: "home-photo2", type: "image", name: "Foto héroe", width: 10, height: 10, src: JPG },
      { id: "home-same", type: "image", name: "Otra", width: 10, height: 10, src: PNG },
      { id: "home-remote", type: "image", name: "Remota", width: 10, height: 10, src: "https://example.com/a.png" },
      { id: "home-hostil", type: "image", name: "../../etc/passwd", width: 10, height: 10, src: "data:image/webp;base64,UklGRg==" },
    );
  });
  for (const format of ["react-tailwind", "html-tailwind", "html-css"] as const) {
    const out = exportCode(doc, { ids: ["home"] }, format, { assets: false });
    assert.doesNotMatch(out.code, /data:image/, format);
    assert.match(out.code, /\.\/assets\/foto-heroe\.png/, format);
    assert.match(out.code, /\.\/assets\/foto-heroe\.jpg/, format);
    assert.match(out.code, /\.\/assets\/etc-passwd\.webp/, format);
    assert.match(out.code, /https:\/\/example\.com\/a\.png/, format);
    // La misma imagen, un solo archivo.
    assert.deepEqual(out.warnings, ["Copia estas 3 imágenes en ./assets/: foto-heroe.png, foto-heroe.jpg, etc-passwd.webp"], format);
  }
  // Con assets (por defecto) todo sigue en línea y sin avisos; el documento original no cambia.
  const inline = exportCode(doc, { ids: ["home"] }, "html-css");
  assert.match(inline.code, /data:image\/png/);
  assert.deepEqual(inline.warnings, []);
  assert.equal((doc.pages[0].children.find((n) => n.id === "home")!.children![2] as JavNode).src, PNG);
});

test("assets: false solo avisa de las imágenes que usa el código exportado, no de todo el documento", () => {
  const doc = smallDoc((d) => {
    const about = d.pages[0].children.find((n) => n.id === "about")!;
    about.children!.push({ id: "about-photo", type: "image", name: "Otra página", width: 10, height: 10, src: JPG });
  });
  for (const format of ["react-tailwind", "html-tailwind", "html-css"] as const) {
    const out = exportCode(doc, { ids: ["home"] }, format, { assets: false });
    assert.deepEqual(out.warnings, ["Copia esta imagen en ./assets/: foto-heroe.png"], format);
  }
});

test("assets: false también en rellenos de imagen y en variables", () => {
  const doc = smallDoc((d) => {
    d.variables["img.hero"] = { type: "string", value: PNG };
    const home = d.pages[0].children.find((n) => n.id === "home")!;
    home.children!.push({ id: "home-var", type: "image", name: "Var", width: 10, height: 10, src: "$img.hero" });
  });
  const out = exportCode(doc, { ids: ["home"] }, "html-css", { assets: false });
  assert.doesNotMatch(out.code, /data:image/);
  assert.equal(out.warnings.length, 1);
});

test("layerAttrs: names y ids en los tres formatos, escapados", () => {
  const doc = smallDoc((d) => {
    const home = d.pages[0].children.find((n) => n.id === "home")!;
    home.name = HOSTILE;
    (home.children![0] as JavNode).name = HOSTILE;
  });
  for (const format of ["html-tailwind", "html-css"] as const) {
    const names = exportCode(doc, { ids: ["home"] }, format, { layerAttrs: "names" });
    assert.doesNotMatch(names.code, /<script>/, format);
    assert.match(names.code, /data-layer="&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;"/, format);
    const ids = exportCode(doc, { ids: ["home"] }, format, { layerAttrs: "ids" });
    assert.match(ids.code, /data-jav-id="home"/, format);
    assert.match(ids.code, /data-jav-id="home-title"/, format);
    assert.doesNotMatch(ids.code, /data-layer=/, format);
    const none = exportCode(doc, { ids: ["home"] }, format);
    assert.doesNotMatch(none.code, /data-layer=|data-jav-id=/, format);
  }
  const jsx = exportCode(doc, { ids: ["home"] }, "react-tailwind", { layerAttrs: "names" });
  assert.match(jsx.code, /data-layer=\{"\\"><script>alert\(1\)<\/script>"\}/);
  // Dentro del componente compartido; sin nombre, el id.
  assert.match(jsx.code, /data-layer="Chip"/);
  assert.match(jsx.code, /data-layer="chip-label"/);
  tsxOk(jsx.code);
  const jsxIds = exportCode(doc, { ids: ["home", "about"] }, "react-tailwind", { layerAttrs: "ids" });
  assert.match(jsxIds.code, /data-jav-id="home-title"/);
  assert.match(jsxIds.code, /data-jav-id="chip-label"/);
  tsxOk(jsxIds.code);
});

test("nombres hostiles: textos, documento y página escapados en HTML; archivo sin rutas", () => {
  const doc = smallDoc((d) => {
    d.name = `x</style><script>alert(1)</script>`;
    const home = d.pages[0].children.find((n) => n.id === "home")!;
    (home.children![0] as JavNode).text = HOSTILE;
    home.name = "../../secreto";
  });
  for (const format of ["html-tailwind", "html-css"] as const) {
    const full = exportCode(doc, { ids: ["home"] }, format, { fullDocument: true });
    // El nombre del documento va al `<title>` escapado y al comentario del tema sin poder cerrar el `<style>`.
    assert.doesNotMatch(full.code, /<\/style><script>/, format);
    assert.match(full.code, /<title>x&lt;\/style&gt;&lt;script&gt;/, format);
    assert.match(full.code, /<(p|div) [^>]*>&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/(p|div)>/, format);
    assert.equal(full.filename, "secreto.html", format);
  }
  const react = exportCode(doc, { ids: ["home"] }, "react-tailwind");
  assert.match(react.code, /\{"\\"><script>alert\(1\)<\/script>"\}/);
  assert.equal(react.filename, "Secreto.tsx");
  tsxOk(react.code);
});
