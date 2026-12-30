// Spec 031 · D10: compila de verdad la exportación React de variantes y propiedades (tsc estricto + Vite + Tailwind v4).
// Spec 033 · D9: además una pantalla con iconos de las tres familias (Lucide, Material en línea, Phosphor de
// `@phosphor-icons/react` del node_modules del repo) y las demos de los kits Folio, Pulso y Brote, en un segundo proyecto.
// U1: además el paquete React (.zip) de variantes + tokens + Code Connect y de iconos, tal cual se entrega
// (su package.json, tsconfig y vite.config.ts), con el node_modules del repo enlazado: sin red ni instalación.
// Uso: npx tsx scripts/check-react-export.ts [--keep]. Sale con 1 si algo falla.
// Solo escribe en un `mkdtemp` del sistema (lo borra en `finally` salvo `--keep`); `tsc` se lanza con `spawnSync`,
// sin shell y con argumentos fijos. `variantsFixture` y `buildReactProject` los usa también `ui-shots` (variants-export).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exportReact, type ReactExport } from "../src/core/export/exportReact.ts";
import { buildReactPackage, type ReactPackage } from "../src/core/export/reactPackage.ts";
import { kitById, kitDocument } from "../src/core/library/kits.ts";
import { locate } from "../src/core/model/tree.ts";
import { iconRefsIn } from "../src/core/render/iconRefs.ts";
import { ensureIconCatalogs, loadIconGlyph, preloadIconGlyphs } from "../src/core/render/iconSets.ts";
import type { IconSetId, JavDocument, JavNode } from "../src/core/model/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SIZES = { sm: { w: 120, h: 32, font: 12 }, md: { w: 140, h: 40, font: 14 }, lg: { w: 168, h: 48, font: 16 } } as const;
const FILLS = { normal: "#4f46e5", hover: "#4338ca", desactivado: "#a5b4fc" } as const;
/** Variantes del conjunto «Botón», en orden de capas: la primera es la predeterminada. */
export const FIXTURE_VARIANTS = [
  ["md", "normal"],
  ["sm", "normal"],
  ["lg", "normal"],
  ["md", "hover"],
  ["md", "desactivado"],
] as const;

const iconComponent = (id: string, name: string, icon: string, y: number): JavNode => ({
  id,
  type: "frame",
  name,
  reusable: true,
  x: 0,
  y,
  width: 16,
  height: 16,
  children: [{ id: `${id}-glyph`, type: "icon", icon, x: 0, y: 0, width: 16, height: 16, fill: "#ffffff" }],
});

function variant(size: keyof typeof SIZES, state: keyof typeof FILLS): JavNode {
  const id = `btn-${size}-${state}`;
  const s = SIZES[size];
  return {
    id,
    type: "frame",
    name: `Botón ${size} ${state}`,
    reusable: true,
    variant: { size, state },
    width: s.w,
    height: s.h,
    layout: "horizontal",
    align: "center",
    justify: "center",
    gap: 8,
    padding: [0, 12],
    radius: 8,
    fill: FILLS[state],
    children: [
      { id: `${id}-icon`, type: "instance", name: "Icono", ref: "ico-arrow", bind: { ref: "icon", visible: "showIcon" } },
      { id: `${id}-label`, type: "text", name: "Etiqueta", text: "Comprar", fontSize: s.font, fontWeight: 600, fill: "#ffffff", bind: { text: "label" } },
      { id: `${id}-actions`, type: "frame", name: "Acciones", width: "hug", height: "hug", layout: "horizontal", gap: 4, slot: {} },
    ],
  };
}

/**
 * Conjunto «Botón» (ejes `size` sm/md/lg y `state` normal/hover/desactivado, 5 variantes; props `label` texto,
 * `showIcon` booleana e `icon` intercambio con 2 preferidos; slot «Acciones»), «Tarjeta» con una booleana, «Etiqueta»
 * sin props y una «Pantalla» con instancias que cubren predeterminada, otra variante, texto, booleana a `false`,
 * intercambio, un override que gana y una instancia no llamable (expandida).
 */
export function variantsFixture(): JavDocument {
  const now = "2026-11-03T00:00:00.000Z";
  const set: JavNode = {
    id: "btn-set",
    type: "frame",
    name: "Botón",
    x: 0,
    y: 0,
    width: "hug",
    height: "hug",
    layout: "horizontal",
    gap: 24,
    padding: 24,
    variantSet: {
      axes: [
        { id: "size", name: "Tamaño", values: ["sm", "md", "lg"] },
        { id: "state", name: "Estado", values: ["normal", "hover", "desactivado"] },
      ],
    },
    componentProps: [
      { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
      { id: "showIcon", name: "Icono", type: "boolean", default: true },
      { id: "icon", name: "Icono intercambiable", type: "swap", default: "ico-arrow", preferred: ["ico-arrow", "ico-heart"] },
    ],
    children: FIXTURE_VARIANTS.map(([size, state]) => variant(size, state)),
  };
  const card: JavNode = {
    id: "card",
    type: "frame",
    name: "Tarjeta",
    reusable: true,
    x: 0,
    y: 200,
    width: 280,
    height: "hug",
    layout: "vertical",
    gap: 8,
    padding: 16,
    radius: 12,
    fill: "#ffffff",
    componentProps: [{ id: "showBadge", name: "Insignia", type: "boolean", default: true }],
    children: [
      { id: "card-title", type: "text", text: "Título", fontSize: 16, fontWeight: 600, fill: "#111827" },
      {
        id: "card-badge",
        type: "frame",
        name: "Insignia",
        width: "hug",
        height: "hug",
        padding: [2, 8],
        radius: 10,
        fill: "#dcfce7",
        layout: "horizontal",
        bind: { visible: "showBadge" },
        children: [{ id: "card-badge-text", type: "text", text: "Nuevo", fontSize: 11, fill: "#166534" }],
      },
    ],
  };
  const tag: JavNode = {
    id: "tag",
    type: "frame",
    name: "Etiqueta",
    reusable: true,
    x: 0,
    y: 320,
    width: "hug",
    height: 22,
    layout: "horizontal",
    padding: [2, 8],
    radius: 11,
    fill: "#fef3c7",
    children: [{ id: "tag-text", type: "text", text: "Beta", fontSize: 11, fill: "#92400e" }],
  };
  const screen: JavNode = {
    id: "screen",
    type: "frame",
    name: "Pantalla",
    x: 900,
    y: 0,
    width: 390,
    height: 760,
    layout: "vertical",
    gap: 12,
    padding: 24,
    fill: "#f8fafc",
    children: [
      { id: "b-default", type: "instance", name: "Predeterminada", ref: "btn-md-normal" },
      {
        id: "b-large",
        type: "instance",
        name: "Grande",
        ref: "btn-lg-normal",
        children: [{ id: "b-large-extra", type: "text", text: "Extra", fontSize: 11, fill: "#ffffff", slotOf: "btn-lg-normal-actions" }],
      },
      { id: "b-text", type: "instance", name: "Pagar", ref: "btn-md-normal", propValues: { label: "Pagar" } },
      { id: "b-noicon", type: "instance", name: "Sin icono", ref: "btn-sm-normal", propValues: { showIcon: false } },
      { id: "b-swap", type: "instance", name: "Corazón", ref: "btn-md-hover", propValues: { icon: "ico-heart" } },
      {
        id: "b-override",
        type: "instance",
        name: "Override",
        ref: "btn-md-desactivado",
        propValues: { label: "Pagar" },
        overrides: { "btn-md-desactivado-label": { text: "Pagar ya" } },
      },
      { id: "b-expanded", type: "instance", name: "Expandida", ref: "btn-md-normal", opacity: 0.8, propValues: { label: "Ver más" } },
      { id: "c-card", type: "instance", name: "Tarjeta", ref: "card", propValues: { showBadge: false }, overrides: { "card-title": { text: "Resumen" } } },
      { id: "c-card2", type: "instance", name: "Tarjeta nueva", ref: "card" },
      { id: "c-tag", type: "instance", name: "Etiqueta", ref: "tag" },
    ],
  };
  return {
    format: "jav",
    version: 2,
    name: "Variantes",
    variables: {},
    pages: [
      {
        id: "p1",
        name: "Página",
        children: [iconComponent("ico-arrow", "Icono flecha", "arrow-right", 120), iconComponent("ico-heart", "Icono corazón", "heart", 150), set, card, tag, screen],
      },
    ],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

/** Clases que el CSS compilado tiene que contener (una por variante como mínimo) y textos que tiene que llevar el JS. */
export const FIXTURE_CLASSES = ["w-[120px]", "w-[140px]", "w-[168px]", "h-[32px]", "h-[48px]", "bg-[#4f46e5]", "bg-[#4338ca]", "bg-[#a5b4fc]", "bg-[#dcfce7]", "bg-[#fef3c7]"];
export const FIXTURE_TEXTS = ["Comprar", "Pagar", "Pagar ya", "Extra", "Resumen", "Nuevo", "Beta", "Ver más"];

// ── Iconos de las tres familias y demos de los kits (spec 033) ─────────

/** Ocho conceptos por familia (los de `icons-canvas` en ui-shots): casa, buscar, ajustes, usuario, corazón, estrella, campana, papelera. */
export const ICON_ROWS: Record<IconSetId, string[]> = {
  lucide: ["house", "search", "settings", "user", "heart", "star", "bell", "trash-2"],
  material: ["home", "search", "settings", "person", "favorite", "star", "notifications", "delete"],
  phosphor: ["house", "magnifying-glass", "gear", "user", "heart", "star", "bell", "trash"],
};

/** Pantalla con una fila por familia (24 px, color oscuro); Phosphor incluye un nombre inexistente (→ `question`). */
export function iconsFixture(): JavDocument {
  const now = "2026-11-03T00:00:00.000Z";
  const row = (set: IconSetId, names: string[]): JavNode => ({
    id: `ico-row-${set}`,
    type: "frame",
    name: `Fila ${set}`,
    width: "hug",
    height: "hug",
    layout: "horizontal",
    gap: 12,
    children: names.map((icon, i) => ({
      id: `ico-${set}-${i}`,
      type: "icon",
      icon,
      ...(set === "lucide" ? {} : { iconSet: set }),
      width: 24,
      height: 24,
      color: "#1f2937",
    })) as JavNode[],
  });
  const screen: JavNode = {
    id: "icons-screen",
    type: "frame",
    name: "Iconos",
    x: 0,
    y: 0,
    width: 360,
    height: "hug",
    layout: "vertical",
    gap: 16,
    padding: 24,
    fill: "#ffffff",
    children: [row("lucide", ICON_ROWS.lucide), row("material", ICON_ROWS.material), row("phosphor", [...ICON_ROWS.phosphor, "no-existe-nunca"])],
  };
  return {
    format: "jav",
    version: 2,
    name: "Iconos",
    variables: {},
    pages: [{ id: "p1", name: "Página", children: [screen] }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

/** Kits propios cuya demo se compila (spec 033 · D13). */
export const OWN_KIT_IDS = ["folio", "pulso", "brote"] as const;

/** Exportación React de un nodo con sus iconos precargados (como el RPC). */
export async function exportWithIcons(doc: JavDocument, nodeId: string): Promise<ReactExport> {
  await ensureIconCatalogs();
  const node = locate(doc, nodeId)?.node;
  if (!node) throw new Error(`nodo "${nodeId}" no existe`);
  return exportReact(doc, nodeId, undefined, await preloadIconGlyphs(iconRefsIn(doc, [node])));
}

/** Demo de un kit propio exportada; null si el kit aún es un stub sin demo con componentes (se avisa y se reintenta). */
export async function kitDemoExport(kitId: string): Promise<ReactExport | null> {
  const kit = kitById(kitId);
  if (!kit) return null;
  return exportWithIcons(kitDocument(kitId, kit.name), kit.demo.id);
}

/** Proyecto con varios `.tsx` (uno por exportación): `main.tsx` los pinta uno debajo de otro. */
export function multiProjectFiles(exps: ReactExport[]): Record<string, string> {
  const files: Record<string, string> = {};
  const names = new Set<string>();
  for (const exp of exps) {
    if (names.has(exp.name)) throw new Error(`dos exportaciones se llaman ${exp.name}`);
    names.add(exp.name);
    Object.assign(files, reactProjectFiles(exp));
    files[`src/${exp.themeFile}`] = exp.css;
  }
  files["src/index.css"] =
    `@import "tailwindcss";\n${[...new Set(exps.map((e) => e.themeFile))].map((f) => `@import "./${f}";`).join("\n")}\nbody { margin: 0; font-family: system-ui, sans-serif; }\n`;
  files["src/main.tsx"] =
    `import "./index.css";\nimport { createRoot } from "react-dom/client";\n` +
    exps.map((e) => `import { ${e.name} } from "./${e.name}";\n`).join("") +
    `\ncreateRoot(document.getElementById("root")!).render(\n  <div id="shot" style={{ width: "fit-content" }}>\n` +
    exps.map((e) => `    <${e.name} />\n`).join("") +
    `  </div>,\n);\n`;
  return files;
}

const TSCONFIG = {
  compilerOptions: {
    target: "ES2023",
    lib: ["ES2023", "DOM", "DOM.Iterable"],
    module: "ESNext",
    moduleResolution: "bundler",
    jsx: "react-jsx",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    verbatimModuleSyntax: true,
    isolatedModules: true,
    types: [],
  },
  include: ["src"],
};

/** Archivos de un proyecto Vite + React + Tailwind v4 que pinta `exp` (el `.tsx` va en `src/<name>.tsx`). */
export function reactProjectFiles(exp: ReactExport): Record<string, string> {
  return {
    [`src/${exp.name}.tsx`]: exp.tsx,
    [`src/${exp.themeFile}`]: exp.css,
    "src/index.css": `@import "tailwindcss";\n@import "./${exp.themeFile}";\nbody { margin: 0; font-family: system-ui, sans-serif; }\n`,
    "src/main.tsx":
      `import "./index.css";\nimport { createRoot } from "react-dom/client";\nimport { ${exp.name} } from "./${exp.name}";\n\n` +
      `createRoot(document.getElementById("root")!).render(<div id="shot" style={{ width: "fit-content" }}><${exp.name} /></div>);\n`,
    "src/env.d.ts": `declare module "*.css";\n`,
    "index.html": `<!doctype html><html lang="es"><head><meta charset="utf-8" /><title>check-react-export</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n`,
    "tsconfig.json": `${JSON.stringify(TSCONFIG, null, 2)}\n`,
  };
}

/** Escribe `files` (rutas relativas, sin `..`) en un directorio nuevo de `tmpdir()` con `node_modules` del repo enlazado. */
export function writeReactProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "jav-react-"));
  for (const [rel, content] of Object.entries(files)) {
    const path = resolve(dir, rel);
    if (!path.startsWith(dir + sep)) throw new Error(`ruta fuera del proyecto: ${rel}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  // El proyecto temporal usa las dependencias del repo (react, lucide-react, tailwindcss, vite, typescript).
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}

/** `tsc -p <dir>` (binario del repo, sin shell). Lanza un Error con la salida si no compila. */
export function typecheckReactProject(dir: string): void {
  const run = spawnSync(join(ROOT, "node_modules", ".bin", "tsc"), ["-p", join(dir, "tsconfig.json")], { cwd: dir, encoding: "utf8", timeout: 120_000 });
  if (run.error) throw new Error(`tsc no arrancó: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`tsc falló (${run.status}):\n${run.stdout}${run.stderr}`);
}

export const removeReactProject = (dir: string) => rmSync(dir, { recursive: true, force: true });

/**
 * Escribe el proyecto, pasa `tsc` estricto y `vite build` (API, `@vitejs/plugin-react` + `@tailwindcss/vite`) y
 * devuelve el CSS y el JS compilados. Quien llama borra `dir` (`removeReactProject`); si falla, se borra aquí salvo
 * `keep`.
 */
export async function buildReactProject(files: Record<string, string>, options: { keep?: boolean } = {}): Promise<{ dir: string; dist: string; css: string; js: string }> {
  const dir = writeReactProject(files);
  try {
    typecheckReactProject(dir);
    const { build } = await import("vite");
    const react = (await import("@vitejs/plugin-react")).default;
    const tailwind = (await import("@tailwindcss/vite")).default;
    const dist = join(dir, "dist");
    await build({ root: dir, configFile: false, logLevel: "warn", plugins: [react(), tailwind()], build: { outDir: dist, emptyOutDir: true } });
    const assets = join(dist, "assets");
    const read = (ext: string) =>
      readdirSync(assets)
        .filter((f) => f.endsWith(ext))
        .map((f) => readFileSync(join(assets, f), "utf8"))
        .join("\n");
    return { dir, dist, css: read(".css"), js: read(".js") };
  } catch (error) {
    if (!options.keep) removeReactProject(dir);
    else console.error(`proyecto conservado en ${dir}`);
    throw error;
  }
}

/**
 * U1: escribe el paquete tal cual (archivos de texto y binarios), enlaza el node_modules del repo y compila con el
 * `tsconfig.json` y el `vite.config.ts` que trae el propio paquete. Devuelve el directorio y el CSS/JS compilados.
 */
export async function buildDeliveredPackage(pkg: ReactPackage, options: { keep?: boolean } = {}): Promise<{ dir: string; css: string; js: string }> {
  const dir = mkdtempSync(join(tmpdir(), "jav-react-pkg-"));
  try {
    for (const f of pkg.files) {
      const path = resolve(dir, f.path);
      if (!path.startsWith(dir + sep)) throw new Error(`ruta fuera del paquete: ${f.path}`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.data);
    }
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    typecheckReactProject(dir);
    const { build } = await import("vite");
    const dist = join(dir, "dist");
    await build({ root: dir, configFile: join(dir, "vite.config.ts"), logLevel: "warn", build: { outDir: dist, emptyOutDir: true } });
    const assets = join(dist, "assets");
    const read = (ext: string) => readdirSync(assets).filter((f) => f.endsWith(ext)).map((f) => readFileSync(join(assets, f), "utf8")).join("\n");
    return { dir, css: read(".css"), js: read(".js") };
  } catch (error) {
    if (!options.keep) removeReactProject(dir);
    else console.error(`paquete conservado en ${dir}`);
    throw error;
  }
}

const PKG_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PKG_PNG_DARK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

/** Variantes con un token y el botón conectado por Code Connect a un módulo que el paquete NO trae. */
export function packageFixture(): JavDocument {
  const doc = variantsFixture();
  doc.variables["marca"] = { type: "color", value: "#4f46e5" };
  const set = doc.pages[0]!.children.find((n) => n.id === "btn-set");
  if (set) set.codeConnect = { module: "@/components/ui/button", export: "Button" };
  const screen = locate(doc, "screen")?.node;
  if (screen) {
    screen.fill = "$marca";
    // Imágenes por variable (con modos y alias), literal y de relleno: el tema las lleva como rutas del paquete y
    // Vite no debe interpretarlas como módulos CSS.
    screen.children = [
      ...(screen.children ?? []),
      { id: "pkg-foto", type: "image", name: "Foto", src: "$foto", width: 16, height: 16 },
      { id: "pkg-literal", type: "image", name: "Literal", src: PKG_PNG_DARK, width: 16, height: 16 },
      { id: "pkg-relleno", type: "frame", name: "Relleno", width: 16, height: 16, fill: [{ type: "image", src: "$alias-foto" }] as unknown as JavNode["fill"] },
      { id: "pkg-texto", type: "text", name: "Texto", text: "Consulta ./assets/foto.png" },
    ];
  }
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }] as unknown as JavDocument["themes"];
  doc.variables["foto"] = { type: "string", axis: "modo", value: PKG_PNG, values: { oscuro: PKG_PNG_DARK } } as unknown as JavDocument["variables"][string];
  doc.variables["alias-foto"] = { type: "string", value: "$foto" };
  doc.variables["sin-usar"] = { type: "string", value: PKG_PNG_DARK };
  return doc;
}

/** Selector CSS escapado de una clase de Tailwind (`w-[120px]` → `.w-\[120px\]`). */
export const classSelector = (cls: string) => `.${cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)}`;

async function main(): Promise<number> {
  const keep = process.argv.includes("--keep");
  const exp = exportReact(variantsFixture(), "screen");
  let dir: string | null = null;
  const failures: string[] = [];
  const check = (ok: boolean, label: string) => {
    console.log(`${ok ? "✓" : "✗"} ${label}`);
    if (!ok) failures.push(label);
  };
  try {
    const started = Date.now();
    const built = await buildReactProject(reactProjectFiles(exp), { keep });
    dir = built.dir;
    console.log(`✓ tsc estricto y vite build (${Date.now() - started} ms) en ${built.dir}`);
    check(/export function Boton\(\{ size = "md", state = "normal", label = "Comprar", showIcon = true, icon: IconSwap = IconoFlecha, children, className \}/.test(exp.tsx), "el TSX tiene la función Boton con props tipadas");
    for (const cls of FIXTURE_CLASSES) check(built.css.includes(classSelector(cls)), `el CSS compilado tiene ${cls}`);
    for (const text of FIXTURE_TEXTS) check(built.js.includes(text), `el JS compilado tiene «${text}»`);
    check(/["'`]arrow-right["'`]/.test(built.js) && /["'`]heart["'`]/.test(built.js), "el JS compilado tiene los iconos arrow-right y heart");
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.error(`✗ ${failures[failures.length - 1]}`);
  } finally {
    if (dir && !keep) removeReactProject(dir);
    else if (dir) console.log(`proyecto conservado en ${dir}`);
  }

  // Spec 033: iconos de las tres familias y demos de Folio, Pulso y Brote.
  let iconsDir: string | null = null;
  try {
    const icons = await exportWithIcons(iconsFixture(), "icons-screen");
    const demos: ReactExport[] = [];
    for (const id of OWN_KIT_IDS) {
      const demo = await kitDemoExport(id);
      check(demo !== null, `el kit ${id} existe y exporta su demo`);
      if (demo) demos.push(demo);
    }
    const started = Date.now();
    const built = await buildReactProject(multiProjectFiles([icons, ...demos]), { keep });
    iconsDir = built.dir;
    console.log(`✓ tsc estricto y vite build de iconos + ${demos.map((d) => d.name).join(", ")} (${Date.now() - started} ms)`);
    check(/^import \{ [^}]*\bHouse\b[^}]* \} from "lucide-react";$/m.test(icons.tsx), "el TSX de iconos importa Lucide de lucide-react");
    check(/^import \{ [^}]*\bHouseIcon\b[^}]*\bQuestionIcon\b[^}]* \} from "@phosphor-icons\/react";$/m.test(icons.tsx), "el TSX de iconos importa Phosphor (con la reserva QuestionIcon)");
    check(/function MaterialHome\(props: SVGProps<SVGSVGElement>\)/.test(icons.tsx), "el TSX de iconos tiene la función en línea MaterialHome");
    const home = await loadIconGlyph("material", "home");
    check(!!home && built.js.includes(home.paths[0]), "el JS compilado tiene el trazado de Material home");
    check(/["'`]house["'`]/.test(built.js), "el JS compilado tiene el icono Lucide house");
    // `@phosphor-icons/react` entra de verdad: su contexto de peso por defecto («regular») y su trazado de la casa.
    check(built.js.includes("regular") && /M219\.31,108\.68/.test(built.js), "el JS compilado usa @phosphor-icons/react (HouseIcon regular)");
    const folio = demos.find((d) => /phosphor-icons/.test(d.tsx));
    const pulso = demos.find((d) => /function Material/.test(d.tsx));
    check(!!folio, "la demo de Folio usa @phosphor-icons/react");
    check(!!pulso, "la demo de Pulso lleva funciones Material en línea");
    for (const d of demos) check(/export function \w+\(\{ variante = /.test(d.tsx), `la demo ${d.name} exporta su botón con variantes`);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.error(`✗ ${failures[failures.length - 1]}`);
  } finally {
    if (iconsDir && !keep) removeReactProject(iconsDir);
    else if (iconsDir) console.log(`proyecto conservado en ${iconsDir}`);
  }
  // U1: paquetes entregados (variantes + tokens + Code Connect, e iconos de las tres familias).
  for (const [label, make] of [
    ["variantes, tokens y Code Connect", async () => buildReactPackage(packageFixture(), "screen", { docId: "check", revision: "1" })],
    ["iconos", async () => { const doc = iconsFixture(); await ensureIconCatalogs(); const root = locate(doc, "icons-screen")!.node; return buildReactPackage(doc, "icons-screen", { docId: "check", revision: "1" }, await preloadIconGlyphs(iconRefsIn(doc, [root]))); }],
  ] as const) {
    let pkgDir: string | null = null;
    try {
      const pkg = await make();
      const started = Date.now();
      const built = await buildDeliveredPackage(pkg, { keep });
      pkgDir = built.dir;
      console.log(`✓ paquete React (${label}): tsc estricto y vite build con su propia configuración (${Date.now() - started} ms)`);
      const entry = pkg.files.find((f) => f.path === pkg.manifest.entry)!.data as string;
      check(!/@\/components\//.test(entry), `el paquete (${label}) no importa módulos del repositorio`);
      check(pkg.files.some((f) => f.path === "jav-package.json") && pkg.files.some((f) => f.path === "README.md"), `el paquete (${label}) trae manifiesto y README`);
      if (label.startsWith("variantes")) {
        check(built.css.includes("--color-marca"), "el CSS compilado del paquete tiene el token marca");
        // Efectivas: la literal y el modo predeterminado de $foto (también vía $alias-foto); el modo oscuro no lo lee el código.
        const included = pkg.manifest.assets.included;
        check(included.length === 2 && included.every((p) => entry.includes(p.slice("public/".length))), `el paquete entrega exactamente las imágenes que usa el TSX: ${included.join(", ")}`);
        check(!pkg.files.some((f) => typeof f.data === "string" && /data:image\//.test(f.data)), "ningún archivo de texto del paquete lleva imágenes en base64");
        check(pkg.manifest.assets.omittedTokens.includes("$sin-usar"), "la variable de imagen sin usar se declara omitida");
        check(built.js.includes("Consulta ./assets/foto.png"), "el texto con una ruta llega intacto al JS compilado");
        check(/\.\/assets\//.test(built.js) || /\.\/assets\//.test(built.css), "las rutas de imagen siguen relativas a la página tras compilar");
        for (const text of FIXTURE_TEXTS) check(built.js.includes(text), `el JS compilado del paquete tiene «${text}»`);
      } else check(/["'`]house["'`]/.test(built.js), "el JS compilado del paquete de iconos tiene Lucide house");
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      console.error(`✗ ${failures[failures.length - 1]}`);
    } finally {
      if (pkgDir && !keep) removeReactProject(pkgDir);
      else if (pkgDir) console.log(`paquete conservado en ${pkgDir}`);
    }
  }
  console.log(failures.length ? `\n${failures.length} fallos` : "\ncheck-react-export: todo bien");
  return failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
