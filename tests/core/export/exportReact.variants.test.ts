import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { swapAlias } from "../../../src/core/export/reactProps.ts";
import { FIXTURE_VARIANTS, variantsFixture } from "../../../scripts/check-react-export.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 031 · D9: un conjunto de variantes = una función con props tipadas; componentes con propiedades. */

const compiles = (tsx: string) => transformSync(tsx, { loader: "tsx" });
const exported = (doc: JavDocument = variantsFixture()) => exportReact(doc, "screen").tsx;
/** Cuerpo de la función exportada `name` (hasta el cierre en columna 0). */
const fn = (tsx: string, name: string) => {
  const start = tsx.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, `falta la función ${name}`);
  return tsx.slice(start, tsx.indexOf("\n}\n", start) + 2);
};
const node = (doc: JavDocument, id: string) => locate(doc, id)!.node;

test("firma del conjunto: ejes como unión de literales, defaults de la predeterminada, ComponentType, slot y className sin default", () => {
  const tsx = exported();
  assert.match(tsx, /^\/\/ Generado[^\n]*\n\/\/ Estilos[^\n]*\nimport type \{ ComponentType, ReactNode \} from "react";\nimport \{ ArrowRight, Heart \} from "lucide-react";\n\n/);
  assert.ok(
    tsx.includes(
      'export function Boton({ size = "md", state = "normal", label = "Comprar", showIcon = true, icon: IconSwap = IconoFlecha, children, className }: ' +
        '{ size?: "sm" | "md" | "lg"; state?: "normal" | "hover" | "desactivado"; label?: string; showIcon?: boolean; icon?: ComponentType<{ className?: string }>; children?: ReactNode; className?: string }) {',
    ),
  );
  // El default del intercambio registra y exporta la función de su componente.
  assert.match(tsx, /export function IconoFlecha\(\{ className = "relative w-\[16px\] h-\[16px\]" \}/);
  compiles(tsx);
});

test("una rama if por variante no predeterminada y return final con la predeterminada; className ?? su caja", () => {
  const body = fn(exported(), "Boton");
  const ifs = [...body.matchAll(/^  if \((.*)\) return \($/gm)].map((m) => m[1]);
  assert.deepEqual(ifs, FIXTURE_VARIANTS.slice(1).map(([s, st]) => `size === "${s}" && state === "${st}"`));
  assert.equal(body.match(/^  return \($/gm)?.length, 1);
  const boxes = [...body.matchAll(/\$\{className \?\? "([^"]*)"\}/g)].map((m) => m[1]);
  assert.deepEqual(boxes, ["relative w-[120px] h-[32px]", "relative w-[168px] h-[48px]", "relative w-[140px] h-[40px]", "relative w-[140px] h-[40px]", "relative w-[140px] h-[40px]"]);
  // La predeterminada (md · normal) es la del return final.
  const last = body.slice(body.lastIndexOf("  return ("));
  assert.match(last, /bg-\[#4f46e5\][^"]*\$\{className \?\? "relative w-\[140px\] h-\[40px\]"\}/);
});

test("capas vinculadas: {label}, {showIcon && <IconSwap …/>} y el slot «Acciones» como children", () => {
  const body = fn(exported(), "Boton");
  assert.equal(body.match(/>\{label\}<\/p>/g)?.length, 5);
  assert.equal(body.match(/\{showIcon && <IconSwap className="shrink-0 w-\[16px\] h-\[16px\] relative" \/>\}/g)?.length, 5);
  assert.equal(body.match(/data-name="Acciones">\n\s+\{children\}\n/g)?.length, 5);
  // El texto de la capa solo es el default de la firma, no un literal en el cuerpo.
  assert.doesNotMatch(body.slice(body.indexOf("\n")), /Comprar/);
  // Nombres de capa nunca como código: el de la capa («Icono») no aparece fuera de un literal.
  assert.doesNotMatch(body, /<Icono\b/);
});

test("componente suelto con propiedades: textos sin vínculo siguen como props automáticas; booleana con {showBadge && (…)}", () => {
  const body = fn(exported(), "Tarjeta");
  assert.match(body, /^export function Tarjeta\(\{ title = "Título", text = "Nuevo", showBadge = true, className = "relative w-\[280px\]" \}: \{ title\?: string; text\?: string; showBadge\?: boolean; className\?: string \}\)/);
  assert.match(body, /\n      \{showBadge && \(\n        <div className="[^"]*" data-name="Insignia">\n          <p [^>]*>\{text\}<\/p>\n        <\/div>\n      \)\}\n/);
});

test("llamadas: ejes no predeterminados, propValues, override de texto vinculado que gana; no llamable expandida", () => {
  const screen = fn(exported(), "Pantalla");
  assert.match(screen, /\n      <Boton className="shrink-0 w-\[140px\] h-\[40px\]" \/>\n/);
  assert.match(screen, /<Boton size="lg" className="[^"]*">\n\s+<p [^>]*>Extra<\/p>\n\s+<\/Boton>/);
  assert.match(screen, /<Boton label="Pagar" className=/);
  assert.match(screen, /<Boton size="sm" showIcon=\{false\} className=/);
  assert.match(screen, /<Boton state="hover" icon=\{IconoCorazon\} className=/);
  // El override del texto vinculado gana a propValues (D7) y sale una sola vez.
  assert.match(screen, /<Boton state="desactivado" label="Pagar ya" className=/);
  assert.doesNotMatch(screen, /label="Pagar" label=/);
  assert.match(screen, /<Tarjeta title="Resumen" showBadge=\{false\} className=/);
  assert.match(screen, /<Etiqueta className=/);
  // Con `opacity` propia no es llamada: se expande (y los vínculos los pinta expandInstance).
  assert.match(screen, /<div className="[^"]*opacity-\[0\.8\][^"]*" data-name="Expandida">/);
  assert.equal(screen.match(/<Boton\b/g)?.length, 6);
});

test("instancia con overrides que no son de texto vinculado: expandida, no llamada", () => {
  const doc = variantsFixture();
  node(doc, "b-default").overrides = { "btn-md-normal-label": { fill: "#ff0000" } };
  const screen = fn(exported(doc), "Pantalla");
  assert.match(screen, /data-name="Predeterminada"/);
  assert.equal(screen.match(/<Boton\b/g)?.length, 5);
});

test("alias de intercambio: si choca con una función exportada, …Swap2", () => {
  const doc = variantsFixture();
  node(doc, "ico-arrow").name = "Icon Swap";
  const tsx = exported(doc);
  assert.match(tsx, /export function IconSwap\(/);
  assert.match(tsx, /icon: IconSwap2 = IconSwap,/);
  assert.match(tsx, /\{showIcon && <IconSwap2 className=/);
  compiles(tsx);
  const taken = new Set(["IconSwap", "IconSwap2"]);
  assert.equal(swapAlias("Icon", taken), "IconSwap3");
  assert.ok(taken.has("IconSwap3"));
});

test("valores y textos solo como literales: comillas y </script> escapados; transpila", () => {
  const doc = variantsFixture();
  const set = node(doc, "btn-set");
  set.variantSet!.axes[1].values = ['nor"mal', "hover", "desactivado"];
  for (const c of set.children!) if (c.variant?.state === "normal") c.variant.state = 'nor"mal';
  set.componentProps![0] = { id: "label", name: "Etiqueta", type: "text", default: 'Comprar "ya" </script>' };
  node(doc, "b-text").propValues = { label: 'Di "hola" </script>\n' };
  const tsx = exported(doc);
  assert.ok(tsx.includes('state = "nor\\"mal"'));
  assert.ok(tsx.includes('state?: "nor\\"mal" | "hover" | "desactivado"'));
  assert.ok(tsx.includes('if (size === "sm" && state === "nor\\"mal") return ('));
  assert.ok(tsx.includes('label = "Comprar \\"ya\\" </script>"'));
  assert.ok(tsx.includes('<Boton label={"Di \\"hola\\" </script>\\n"} className='));
  compiles(tsx);
});

test("ids no exportables (documento manipulado) no llegan al código: la propiedad no sale y la capa se pinta con su valor", () => {
  const doc = variantsFixture();
  const card = node(doc, "card");
  card.componentProps = [{ id: "class", name: "Mala", type: "boolean", default: true }];
  node(doc, "card-badge").bind = { visible: "class" };
  const tsx = exported(doc);
  assert.doesNotMatch(tsx, /\bclass =|\{class &&/);
  // Sin propiedades exportables, Tarjeta vuelve a salir como siempre.
  assert.match(fn(tsx, "Tarjeta"), /^export function Tarjeta\(\{ title = "Título", text = "Nuevo", className = "relative w-\[280px\]" \}/);
  compiles(tsx);
});

test("eje con id reservado: el conjunto no sale como función y cada variante sale como componente de siempre", () => {
  const doc = variantsFixture();
  const set = node(doc, "btn-set");
  set.variantSet!.axes[0].id = "default";
  for (const c of set.children!) c.variant = { default: c.variant!.size, state: c.variant!.state };
  const tsx = exported(doc);
  assert.doesNotMatch(tsx, /export function Boton\(/);
  assert.match(tsx, /export function BotonMdNormal\(/);
  compiles(tsx);
});

// ── No regresión: un documento sin variantes ni propiedades sale byte a byte igual que en c0ed5d2 ──

function legacyDoc(): JavDocument {
  const now = "2026-11-03T00:00:00.000Z";
  const chip: JavNode = { id: "chip", type: "frame", name: "Chip", reusable: true, x: 0, y: 0, width: "hug", height: 24, layout: "horizontal", gap: 4, padding: [2, 8], radius: 12, fill: "#eef2ff",
    children: [{ id: "chip-icon", type: "icon", icon: "star", width: 12, height: 12 }, { id: "chip-label", type: "text", text: "Nuevo", fontSize: 12, fill: "#3730a3" }] };
  const card: JavNode = { id: "card", type: "frame", name: "Tarjeta", reusable: true, x: 0, y: 100, width: 280, height: "hug", layout: "vertical", gap: 8, padding: 16, radius: 8, fill: "#ffffff", stroke: { color: "#e5e7eb", width: 1 },
    children: [
      { id: "card-title", type: "text", text: "Título \"x\"", fontSize: 16, fontWeight: 600 },
      { id: "card-chip", type: "instance", ref: "chip" },
      { id: "card-body", type: "frame", name: "Cuerpo", width: "fill", height: 60, layout: "vertical", slot: {} },
    ] };
  const screen: JavNode = { id: "screen", type: "frame", name: "Pantalla", x: 400, y: 0, width: 390, height: 600, layout: "vertical", gap: 12, padding: 16, fill: "#f8fafc",
    children: [
      { id: "i1", type: "instance", ref: "card", overrides: { "card-title": { text: "Pedidos </script>" } }, children: [{ id: "i1-t", type: "text", text: "Hola", slotOf: "card-body" }] },
      { id: "i2", type: "instance", ref: "card", overrides: { "card-title": { fill: "#ff0000" } } },
      { id: "i3", type: "instance", ref: "chip", width: 100 },
      { id: "t1", type: "text", text: "Fin" },
    ] };
  return { format: "jav", version: 2, name: "Legado", variables: {}, pages: [{ id: "p1", name: "Página", children: [chip, card, screen] }], meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now } } as JavDocument;
}

/** Salida de `exportReact(legacyDoc(), "screen").tsx` tomada en c0ed5d2, antes de la spec 031. */
const LEGACY_TSX = [
  "// Generado por Jav Design · Legado · Pantalla",
  "// Estilos: Tailwind CSS v4. Importa legado.theme.css en tu CSS global, después de @import \"tailwindcss\".",
  "import type { ReactNode } from \"react\";",
  "import { Star } from \"lucide-react\";",
  "",
  "export function Tarjeta({ title = \"Título \\\"x\\\"\", children, className = \"relative w-[280px]\" }: { title?: string; children?: ReactNode; className?: string }) {",
  "  return (",
  "    <div className={`flex flex-col items-start gap-2 p-4 bg-[#ffffff] rounded-[8px] inset-ring inset-ring-[#e5e7eb] ${className}`}>",
  "      <p className=\"shrink-0 w-max text-[16px] font-semibold leading-[1.4] text-[#111111] whitespace-pre wrap-anywhere\">{title}</p>",
  "      <Chip className=\"shrink-0 w-fit h-[24px]\" />",
  "      <div className=\"shrink-0 self-stretch h-[60px] flex flex-col items-start\" data-name=\"Cuerpo\">",
  "        {children}",
  "      </div>",
  "    </div>",
  "  );",
  "}",
  "",
  "export function Chip({ label = \"Nuevo\", className = \"relative w-fit h-[24px]\" }: { label?: string; className?: string }) {",
  "  return (",
  "    <div className={`flex flex-row items-start gap-1 py-0.5 px-2 bg-[#eef2ff] rounded-[12px] ${className}`}>",
  "      <Star className=\"shrink-0 size-[12px] text-[currentColor]\" aria-hidden />",
  "      <p className=\"shrink-0 w-max text-[12px] leading-[1.4] text-[#3730a3] whitespace-pre wrap-anywhere\">{label}</p>",
  "    </div>",
  "  );",
  "}",
  "",
  "export function Pantalla() {",
  "  return (",
  "    <div className=\"relative w-[390px] h-[600px] flex flex-col items-start gap-3 p-4 bg-[#f8fafc]\" data-name=\"Pantalla\">",
  "      <Tarjeta title=\"Pedidos </script>\" className=\"shrink-0 w-[280px]\">",
  "        <p className=\"shrink-0 w-max text-[16px] leading-[1.4] text-[#111111] whitespace-pre wrap-anywhere\">Hola</p>",
  "      </Tarjeta>",
  "      <div className=\"shrink-0 w-[280px] flex flex-col items-start gap-2 p-4 bg-[#ffffff] rounded-[8px] inset-ring inset-ring-[#e5e7eb]\" data-name=\"Tarjeta\">",
  "        <p className=\"shrink-0 w-max text-[16px] font-semibold leading-[1.4] text-[#ff0000] whitespace-pre wrap-anywhere\">Título \"x\"</p>",
  "        <div className=\"shrink-0 w-fit h-[24px] flex flex-row items-start gap-1 py-0.5 px-2 bg-[#eef2ff] rounded-[12px]\" data-name=\"Chip\">",
  "          <Star className=\"shrink-0 size-[12px] text-[currentColor]\" aria-hidden />",
  "          <p className=\"shrink-0 w-max text-[12px] leading-[1.4] text-[#3730a3] whitespace-pre wrap-anywhere\">Nuevo</p>",
  "        </div>",
  "        <div className=\"shrink-0 self-stretch h-[60px] flex flex-col items-start\" data-name=\"Cuerpo\" />",
  "      </div>",
  "      <Chip className=\"shrink-0 w-[100px] h-[24px]\" />",
  "      <p className=\"shrink-0 w-max text-[16px] leading-[1.4] text-[#111111] whitespace-pre wrap-anywhere\">Fin</p>",
  "    </div>",
  "  );",
  "}",
  "",
].join("\n");

test("componente sin props: salida idéntica a la de antes de la spec 031 (instantánea)", () => {
  assert.equal(exportReact(legacyDoc(), "screen").tsx, LEGACY_TSX);
});
