import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact, themeCss } from "../../../src/core/export/exportReact.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { MISSING_COLOR } from "../../../src/core/render/resolve.ts";
import { isSafeColor, isSafeFont, isSafeIdent, isSafeSrc } from "../../../src/core/model/safe.ts";
import { parseVariable, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { nodeStyle } from "../../../src/core/render/style.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

// Cargas útiles de la auditoría de seguridad 2026-10-28 (PoC de inyección en el TSX exportado).
const EVIL_FILL = 'red"onMouseEnter={()=>fetch("//e")}x="';
const EVIL_ICON = 'A};fetch("//e");import{B';
const EVIL_TEMPLATE = "red`+${fetch('//e')}+`";

test("los validadores aceptan valores normales y rechazan inyecciones", () => {
  for (const ok of ["#5B4BFF", "$jav.violet", "transparent", "rgb(10 20 30 / 50%)", "oklch(0.7 0.1 250)", "linear-gradient(135deg, #5b4bff 0%, #ff7a45 100%)"]) {
    assert.ok(isSafeColor(ok), ok);
  }
  for (const bad of [EVIL_FILL, EVIL_TEMPLATE, "red;position:fixed", "linear-gradient(red,red),url(//evil.com/x)", "url(https://evil)", "red}body{x:y"]) {
    assert.ok(!isSafeColor(bad), bad);
  }
  assert.ok(isSafeIdent("arrow-right") && isSafeIdent("Space Grotesk"));
  assert.ok(!isSafeIdent(EVIL_ICON) && !isSafeIdent('Inter", x: "y'));
  assert.ok(isSafeSrc("https://images.example.com/a.png") && isSafeSrc("data:image/png;base64,iVBORw0KGgo=") && isSafeSrc("img/hero.png"));
  for (const bad of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "//evil.com/a.png", 'https://e.com/a.png"onerror="x']) {
    assert.ok(!isSafeSrc(bad), bad);
  }
});

test("las ops rechazan valores maliciosos, también dentro de overrides de instancias", () => {
  const doc = starterDocument();
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { type: "rect", fill: EVIL_FILL } }]), /color inválido/);
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { type: "icon", icon: EVIL_ICON } }]), /icono inválido/);
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { type: "image", src: "javascript:alert(1)" } }]), /src inválido/);
  assert.throws(
    () => applyOps(doc, [{ op: "insert", node: { type: "instance", ref: "jav-button", overrides: { "btn-label": { color: EVIL_TEMPLATE } } } }]),
    /color inválido/,
  );
  assert.throws(() => parseVariable({ type: "color", value: "red;}body{display:none" }, "x"), /color inválido/);
  assert.throws(() => parseVariable({ type: "string", value: "a}b" }, "x"), /texto inválido/);
});

test("un .jav manipulado no pasa la validación al cargarse", () => {
  const doc = structuredClone(starterDocument());
  (doc.pages[0]!.children[0]!.children![0] as { fill?: string }).fill = EVIL_FILL;
  assert.throws(() => validateDocument(doc, "malo.jav"), /malo\.jav\.pages\[0\]\.children\[0\]\.children\[0\].*color inválido/);
  doc.pages[0]!.children[0]!.children![0]!.fill = "#fff";
  validateDocument(doc);
});

/** Documento crudo que se salta la validación: comprueba la defensa en el punto de salida. */
function evilDocument(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: 'Doc "malo"',
    variables: { mala: { type: "color", value: "red;}x{y:z" } },
    meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
    pages: [{ id: "page-1", name: "Página 1", children: [
      {
        id: "root",
        type: "frame",
        name: 'Botón "Pro" & `${x}`',
        width: 200,
        height: 100,
        layout: "vertical",
        fill: EVIL_FILL,
        children: [
          { id: "t", type: "text", text: "Hola {mundo} `${x}`", color: EVIL_TEMPLATE, fontFamily: 'Inter";}body{' },
          { id: "i", type: "icon", icon: EVIL_ICON, width: 16, height: 16 },
          { id: "img", type: "image", name: 'a"b', src: "javascript:alert(1)", width: 10, height: 10 },
        ],
      },
    ] }],
  } as JavDocument;
}

test("el TSX exportado sigue siendo válido y no contiene código inyectado", () => {
  const out = exportReact(evilDocument(), "root");
  // Debe compilar: una comilla en un nombre ya no rompe la sintaxis.
  transformSync(out.tsx, { loader: "tsx" });
  assert.doesNotMatch(out.tsx, /onMouseEnter|fetch\(|import\{B|javascript:/);
  assert.match(out.tsx, /data-name=\{"Botón \\"Pro\\" & `\$\{x\}`"\}/);
  // El icono malicioso queda reducido a un identificador inofensivo (solo letras y números).
  assert.match(out.tsx, /import \{ [A-Za-z0-9]+ \} from "lucide-react"/);
  // El valor de la variable no puede cerrar la declaración ni abrir reglas nuevas.
  assert.match(themeCss(evilDocument()), /--color-mala: [^;{}\n]*;\n/);
});

test("el canvas y el HTML exportado no insertan valores inseguros", () => {
  const doc = evilDocument();
  const root = doc.pages[0]!.children[0]!;
  assert.equal(nodeStyle(doc, root, "root").background, MISSING_COLOR);
  const text = nodeStyle(doc, root.children![0]!, "vertical");
  assert.equal(text.color, MISSING_COLOR);
  assert.match(String(text.fontFamily), /^"Inter",/);
  assert.equal(nodeStyle(doc, root.children![2]!, "vertical").backgroundImage, undefined);
  const html = exportHtml(doc);
  assert.doesNotMatch(html, /onMouseEnter|javascript:|style="[^"]*body\{/);
});

test("los nombres no escapan de los comentarios del TSX ni del tema", () => {
  const doc = evilDocument();
  doc.name = "a */ body{display:none} /*\nimport fs from 'fs'";
  doc.pages[0]!.children[0]!.name = "b\nimport fs from 'fs'; fs.rmSync('/')\n//";
  const out = exportReact(doc, "root");
  transformSync(out.tsx, { loader: "tsx" });
  assert.doesNotMatch(out.tsx, /^import fs/m);
  assert.equal(out.css.split("*/").length, 2, "solo el cierre del propio comentario");
});

test("fuentes con punto válidas y documentos antiguos se reparan en vez de no abrir", () => {
  assert.ok(isSafeFont("Inter 4.0") && isSafeFont("SF Pro Display"));
  const doc = structuredClone(starterDocument());
  const node = doc.pages[0]!.children[0]!.children![0]!;
  (node as { fill?: string }).fill = EVIL_FILL;
  doc.variables.rota = { type: "color", value: "red;}" };
  const dropped = repairDocument(doc);
  assert.deepEqual(dropped.sort(), [`${node.id}.fill`, "$rota"].sort());
  validateDocument(doc);
});

test("ids y nombres de tema: lista blanca para selectores CSS y atributos", async () => {
  const { isSafeThemeId, isSafeThemeName } = await import("../../../src/core/model/safe.ts");
  for (const ok of ["modo", "oscuro", "alto-contraste", "m-2", "a".repeat(32)]) assert.ok(isSafeThemeId(ok), ok);
  for (const bad of ["", "Modo", "2x", "-a", "a_b", "a b", 'a"]', "a".repeat(33), "constructor", "prototype", "__proto__", 3]) {
    assert.ok(!isSafeThemeId(bad), String(bad));
  }
  for (const ok of ["Claro", "Alto contraste", "  Móvil  ", "x".repeat(32)]) assert.ok(isSafeThemeName(ok), ok);
  for (const bad of ["", "   ", "x".repeat(33), "a<b", "a{b}", "a`b", "a\\b", "a\nb", 7]) assert.ok(!isSafeThemeName(bad), String(bad));
});

test("isSafeHref: lista blanca de esquemas", async () => {
  const { isSafeHref } = await import("../../../src/core/model/safe.ts");
  for (const ok of ["https://jav.design/a?b=1#c", "http://x.io", "mailto:hola@jav.design", "tel:+34 600 00 00 00", "#precios", "/docs/inicio", "/"]) {
    assert.ok(isSafeHref(ok), ok);
  }
  for (const bad of [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>", "//evil.com", "https://x.io/\"onclick=1",
    "https://x.io/'a", "https://x.io/`a", "ftp://x.io", "", " https://x.io", "#", "tel:12", `https://x.io/${"a".repeat(2000)}`,
  ]) {
    assert.ok(!isSafeHref(bad), bad);
  }
  assert.ok(!isSafeHref(42));
});

test("isSafeFontFile: nombres saneados", async () => {
  const { isSafeFontFile } = await import("../../../src/core/model/safe.ts");
  assert.ok(isSafeFontFile("AcmeSans-Bold.woff2"));
  assert.ok(isSafeFontFile("Acme Sans (2).ttf"));
  for (const bad of ["", "a/b.ttf", "a\\b.ttf", "a\nb.ttf", "a*/b.ttf", "x".repeat(81), " a.ttf", 'a".ttf', "a{b}.ttf"]) {
    assert.ok(!isSafeFontFile(bad), JSON.stringify(bad));
  }
});

test("isSafeStopColor acepta colores y rechaza degradados y url(", async () => {
  const { isSafeStopColor } = await import("../../../src/core/model/safe.ts");
  for (const ok of ["#fff", "rgba(0,0,0,0.5)", "oklch(0.7 0.1 200)", "$jav.violet", "transparent"]) assert.ok(isSafeStopColor(ok), ok);
  for (const bad of ["linear-gradient(#000, #fff)", "radial-gradient(#000, #fff)", "url(x)", "rgb(url(x))"]) assert.ok(!isSafeStopColor(bad), bad);
});
