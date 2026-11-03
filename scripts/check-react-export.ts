// Spec 031 · D10: compila de verdad la exportación React de variantes y propiedades (tsc estricto + Vite + Tailwind v4).
// Uso: npx tsx scripts/check-react-export.ts [--keep]. Sale con 1 si algo falla.
// Solo escribe en un `mkdtemp` del sistema (lo borra en `finally` salvo `--keep`); `tsc` se lanza con `spawnSync`,
// sin shell y con argumentos fijos. `variantsFixture` y `buildReactProject` los usa también `ui-shots` (variants-export).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exportReact, type ReactExport } from "../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ── Documento de prueba ───────────────────────────────────────────────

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

// ── Proyecto temporal ─────────────────────────────────────────────────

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

/** Selector CSS escapado de una clase de Tailwind (`w-[120px]` → `.w-\[120px\]`). */
export const classSelector = (cls: string) => `.${cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)}`;

// ── Ejecución ─────────────────────────────────────────────────────────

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
  console.log(failures.length ? `\n${failures.length} fallos` : "\ncheck-react-export: todo bien");
  return failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
