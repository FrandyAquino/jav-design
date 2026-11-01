import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { slotPropNames } from "../../../src/core/export/reactSlots.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 030 · D5: slots en el export React (`children` / props con nombre de tipo `ReactNode`). */

function docWith(children: JavNode[], extra: Partial<JavDocument> = {}): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Slots",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
    ...extra,
  } as JavDocument;
}

const compiles = (tsx: string) => transformSync(tsx, { loader: "tsx" });

const row: JavNode = {
  id: "row",
  type: "frame",
  name: "Fila",
  reusable: true,
  x: 0,
  y: 600,
  width: 200,
  height: 32,
  layout: "horizontal",
  children: [{ id: "row-label", type: "text", text: "Fila" }],
};

/** Tarjeta con un título y los slots pedidos (frames vacíos con `slot`). */
function card(slots: { id: string; name?: string }[], texts: JavNode[] = []): JavNode {
  return {
    id: "card",
    type: "frame",
    name: "Tarjeta",
    reusable: true,
    x: 0,
    y: 0,
    width: 320,
    height: 240,
    layout: "vertical",
    gap: 8,
    fill: "#ffffff",
    children: [
      { id: "card-title", type: "text", text: "Título" },
      ...texts,
      ...slots.map((s): JavNode => ({ id: s.id, type: "frame", name: s.name, width: "fill", height: 80, layout: "vertical", gap: 4, slot: {} })),
    ],
  };
}

const screen = (children: JavNode[]): JavNode => ({ id: "screen", type: "frame", name: "Pantalla", x: 400, y: 0, width: 390, height: 600, layout: "vertical", children });

test("un slot: children?: ReactNode, {children} en el componente y la llamada con hijos; compila", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    overrides: { "card-title": { text: "Pedidos" } },
    children: [{ id: "hola", type: "text", text: "Hola", slotOf: "card-body" }],
  };
  const { tsx } = exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]), "screen");
  assert.match(tsx, /^\/\/ Generado[^\n]*\n\/\/ Estilos[^\n]*\nimport type \{ ReactNode \} from "react";\n\n/);
  assert.match(tsx, /export function Tarjeta\(\{ title = "Título", children, className = "[^"]*" \}: \{ title\?: string; children\?: ReactNode; className\?: string \}\)/);
  // El frame slot lleva `{children}` dentro, nunca autocerrado.
  assert.match(tsx, /data-name="Cuerpo">\n\s+\{children\}\n\s+<\/div>/);
  // La llamada: texto como prop y el contenido como hijo, con el layout del slot (vertical → shrink-0, w-max).
  assert.match(tsx, /<Tarjeta title="Pedidos" className="[^"]*">\n\s+<p className="shrink-0 w-max[^"]*">Hola<\/p>\n\s+<\/Tarjeta>/);
  compiles(tsx);
});

test("instancia con slot sin contenido: sin prop y autocerrada; el componente sigue con {children}", () => {
  const inst: JavNode = { id: "c1", type: "instance", ref: "card" };
  const { tsx } = exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]), "screen");
  assert.match(tsx, /<Tarjeta className="[^"]*" \/>/);
  assert.match(tsx, /\{children\}/);
  compiles(tsx);
});

test("dos slots: props con nombre en el componente y como fragmentos JSX en la llamada", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    children: [
      { id: "ok", type: "instance", ref: "row", slotOf: "card-actions" },
      { id: "intro", type: "text", text: "Intro", slotOf: "card-body" },
    ],
  };
  const doc = docWith([card([{ id: "card-body", name: "Cuerpo" }, { id: "card-actions", name: "Acciones" }]), row, screen([inst])]);
  const { tsx } = exportReact(doc, "screen");
  assert.match(tsx, /export function Tarjeta\(\{ title = "Título", cuerpo, acciones, className = "[^"]*" \}: \{ title\?: string; cuerpo\?: ReactNode; acciones\?: ReactNode; className\?: string \}\)/);
  assert.match(tsx, /\{cuerpo\}/);
  assert.match(tsx, /\{acciones\}/);
  assert.match(tsx, /cuerpo=\{<>\n\s+<p [^>]*>Intro<\/p>\n\s+<\/>\}/);
  // Una instancia dentro del contenido es otra llamada (y su componente se exporta).
  assert.match(tsx, /acciones=\{<>\n\s+<Fila className="[^"]*" \/>\n\s+<\/>\}/);
  assert.match(tsx, /export function Fila\(/);
  assert.doesNotMatch(tsx, /<Tarjeta[^>]*\/>/);
  compiles(tsx);
});

test("nombres de slot: choque con una prop de texto, reservado, repetido e inválido", () => {
  const doc = docWith([
    card(
      [
        { id: "s1", name: "Title" },
        { id: "s2", name: "class" },
        { id: "s3", name: "Children" },
        { id: "s4", name: "Cuerpo" },
        { id: "s5", name: "cuerpo" },
        { id: "s6", name: "123" },
      ],
    ),
  ]);
  const { tsx } = exportReact(doc, "card");
  // Exportar el componente suelto no lo convierte en función: sus slots salen como frames vacíos.
  assert.doesNotMatch(tsx, /ReactNode/);
  compiles(tsx);

  const inst: JavNode = { id: "c1", type: "instance", ref: "card", children: [{ id: "t", type: "text", text: "x", slotOf: "s4" }] };
  const doc2 = docWith([...doc.pages[0].children, screen([inst])]);
  const out = exportReact(doc2, "screen").tsx;
  const sig = out.match(/export function Tarjeta\(\{ ([^}]*) \}:/)?.[1] ?? "";
  assert.equal(sig.replace(/ = "[^"]*"/g, ""), "title, titleSlot, classSlot, childrenSlot, cuerpo, cuerpoSlot, jav123, className");
  assert.match(out, /cuerpo=\{<>/);
  compiles(out);
});

test("slotPropNames: un slot es children; varios evitan lo tomado y lo reservado", () => {
  const camel = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_, c: string) => c.toUpperCase());
  assert.deepEqual([...slotPropNames([{ id: "a", name: "Cuerpo", suggested: [] }], new Set(["className"]), camel)], [["a", "children"]]);
  const names = slotPropNames(
    [
      { id: "a", name: "default", suggested: [] },
      { id: "b", name: "key", suggested: [] },
      { id: "c", name: "label", suggested: [] },
      { id: "d", name: "", suggested: [] },
    ],
    new Set(["className", "children", "label"]),
    camel,
  );
  assert.deepEqual([...names.values()], ["defaultSlot", "keySlot", "labelSlot", "d"]);
});

test("instancia no llamable (override de otro hijo): sale expandida con el contenido dentro del slot", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    overrides: { "card-body": { fill: "#eeeeee" } },
    children: [{ id: "hola", type: "text", text: "Hola", slotOf: "card-body" }],
  };
  const { tsx } = exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]), "screen");
  assert.doesNotMatch(tsx, /export function Tarjeta/);
  assert.doesNotMatch(tsx, /ReactNode/);
  assert.match(tsx, /data-name="Cuerpo">\n\s+<p [^>]*>Hola<\/p>/);
  compiles(tsx);
});

test("huérfanos: no se exportan ni en la llamada ni expandidos", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    children: [{ id: "perdido", type: "text", text: "Perdido", slotOf: "no-existe" }],
  };
  const doc = docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]);
  const { tsx } = exportReact(doc, "screen");
  assert.doesNotMatch(tsx, /Perdido/);
  assert.match(tsx, /<Tarjeta className="[^"]*" \/>/);
  compiles(tsx);
});

test("contenido con texto peligroso: escapado como cualquier texto", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    children: [{ id: "mal", type: "text", text: "</Tarjeta>{alert(1)}", slotOf: "card-body" }],
  };
  const { tsx } = exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]), "screen");
  assert.match(tsx, /\{"<\/Tarjeta>\{alert\(1\)\}"\}/);
  compiles(tsx);
});

test("enlaces: un enlace del contenido dentro de una llamada que ya está dentro de un <a> se omite", () => {
  const inst: JavNode = {
    id: "c1",
    type: "instance",
    ref: "card",
    children: [{ id: "ver", type: "text", text: "Ver", href: "https://jav.design/b", slotOf: "card-body" }],
  };
  const linked: JavNode = { ...screen([inst]), href: "https://jav.design/a" };
  const { tsx } = exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), linked]), "screen");
  assert.match(tsx, /href="https:\/\/jav\.design\/a"/);
  assert.doesNotMatch(tsx, /jav\.design\/b/);
  assert.match(tsx, /enlace omitido: dentro de otro enlace/);
  compiles(tsx);
  // Sin enlace fuera, el del contenido sale.
  assert.match(exportReact(docWith([card([{ id: "card-body", name: "Cuerpo" }]), screen([inst])]), "screen").tsx, /href="https:\/\/jav\.design\/b"/);
});

test("sin slots: sin import de React ni props nuevas (como antes)", () => {
  const plain = card([]);
  const inst: JavNode = { id: "c1", type: "instance", ref: "card", overrides: { "card-title": { text: "Hola" } } };
  const { tsx } = exportReact(docWith([plain, screen([inst])]), "screen");
  assert.doesNotMatch(tsx, /ReactNode|from "react"/);
  assert.match(tsx, /export function Tarjeta\(\{ title = "Título", className = "[^"]*" \}: \{ title\?: string; className\?: string \}\)/);
  assert.match(tsx, /<Tarjeta title="Hola" className="[^"]*" \/>/);
  compiles(tsx);
});

test("exportar contenido suelto: hereda los modos del slot (tema del componente)", () => {
  const doc = docWith(
    [
      { ...card([{ id: "card-body", name: "Cuerpo" }]), theme: { modo: "oscuro" } },
      screen([{ id: "c1", type: "instance", ref: "card", children: [{ id: "hola", type: "text", text: "Hola", color: "$ink", slotOf: "card-body" }] }]),
    ],
    {
      themes: [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }],
      variables: { ink: { type: "color", value: "#000000", axis: "modo", values: { oscuro: "#ffffff" } } },
    },
  );
  const { tsx } = exportReact(doc, "hola");
  // La raíz exportada marca el modo heredado del slot (oscuro), no el de la pantalla (claro).
  assert.match(tsx, /data-theme-modo="oscuro"/);
  compiles(tsx);
});
