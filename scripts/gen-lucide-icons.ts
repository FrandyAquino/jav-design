// Genera src/core/render/lucideIcons.gen.ts con la lista de iconos de lucide-react instalada.
// Uso: npx tsx scripts/gen-lucide-icons.ts
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_PATH = resolve(ROOT, "node_modules/lucide-react/dist/esm/dynamicIconImports.mjs");
export const PACKAGE_PATH = resolve(ROOT, "node_modules/lucide-react/package.json");
export const OUTPUT_PATH = resolve(ROOT, "src/core/render/lucideIcons.gen.ts");

export interface LucideData {
  version: string;
  icons: string[]; // nombres canónicos kebab, ordenados
  aliases: Record<string, string>; // alias kebab → canónico
}

/** Lee las entradas `"nombre": () => import('./icons/archivo.mjs')` de dynamicIconImports.mjs. */
export function parseDynamicImports(source: string, version: string): LucideData {
  const entry = /"([a-z0-9-]+)":\s*\(\)\s*=>\s*import\(\s*['"]\.\/icons\/([a-z0-9-]+)\.mjs['"]\s*\)/g;
  const icons = new Set<string>();
  const aliases: Record<string, string> = {};
  let count = 0;
  for (const m of source.matchAll(entry)) {
    count++;
    const [, name, file] = m;
    if (name === file) icons.add(name);
    else aliases[name] = file;
  }
  if (count === 0) throw new Error("No se encontró ningún icono en dynamicIconImports.mjs: ¿cambió su formato?");
  for (const [alias, target] of Object.entries(aliases)) {
    if (!icons.has(target)) throw new Error(`El alias "${alias}" apunta a "${target}", que no es un icono canónico.`);
  }
  const sortedAliases: Record<string, string> = {};
  for (const key of Object.keys(aliases).sort()) sortedAliases[key] = aliases[key];
  return { version, icons: [...icons].sort(), aliases: sortedAliases };
}

export function readInstalledLucide(): LucideData {
  const version = (JSON.parse(readFileSync(PACKAGE_PATH, "utf8")) as { version: string }).version;
  return parseDynamicImports(readFileSync(SOURCE_PATH, "utf8"), version);
}

export function renderModule(data: LucideData): string {
  const lines = [
    `// Generado por scripts/gen-lucide-icons.ts desde lucide-react ${data.version}. No editar a mano.`,
    "",
    `export const LUCIDE_VERSION = ${JSON.stringify(data.version)};`,
    "",
    "/** Nombres canónicos (kebab-case) de los iconos de Lucide. */",
    "export const LUCIDE_ICONS: readonly string[] = [",
    ...data.icons.map((n) => `  ${JSON.stringify(n)},`),
    "];",
    "",
    "/** Alias de Lucide (kebab-case) → nombre canónico. */",
    "export const LUCIDE_ALIASES: Readonly<Record<string, string>> = {",
    ...Object.entries(data.aliases).map(([a, c]) => `  ${JSON.stringify(a)}: ${JSON.stringify(c)},`),
    "};",
    "",
  ];
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const data = readInstalledLucide();
  writeFileSync(OUTPUT_PATH, renderModule(data));
  console.log(`lucideIcons.gen.ts: ${data.icons.length} iconos y ${Object.keys(data.aliases).length} alias de lucide-react ${data.version}.`);
}
