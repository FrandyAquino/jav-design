// Convierte un documento .jav en un kit del panel de Librerías (y de jav_list_kits / jav_import_kit).
// Uso: npx tsx scripts/doc-to-kit.ts <documento> --id arc --name "Arc" --prefix arc-
//        [--description "…"] [--page <página>] [--kit <id raíz>] [--demo <id raíz>] [--check]
// El documento sale de documents/ (o de JAV_DOCS_DIR). Escribe src/core/library/generated/<id>.ts y
// rehace generated/index.ts. Con --check solo valida y no escribe nada.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { docToKit, KIT_ID_PATTERN } from "../src/core/library/docToKit.ts";
import { KITS } from "../src/core/library/kits.ts";
import { migrateDocument } from "../src/core/model/pages.ts";
import { repairDocument, validateDocument } from "../src/core/model/schema.ts";
import { walk } from "../src/core/model/tree.ts";
import type { JavDocument } from "../src/core/model/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GENERATED_DIR = resolve(ROOT, "src/core/library/generated");
/** Kits escritos a mano: un kit generado no puede usar su id. */
const BUILT_IN = new Set(["jav", "shadcn", "arc", "arc-blocks", "arc-ai", "arc-forms", "arc-charts", "arc-pages", "arc-site", "arc-ai-plus", "arc-special", "folio", "pulso", "brote", "referencias"]);

const varName = (id: string) => `kit_${id.replace(/-/g, "_")}`;

/** Índice con todos los kits generados de la carpeta, por orden alfabético. */
function indexSource(ids: string[]): string {
  const sorted = [...ids].sort();
  return [
    "// Generado por scripts/doc-to-kit.ts: lista los kits de esta carpeta. No editar a mano.",
    'import type { Kit } from "../kits.ts";',
    ...sorted.map((id) => `import { KIT as ${varName(id)} } from "./${id}.ts";`),
    "",
    `export const GENERATED_KITS: Kit[] = [${sorted.map(varName).join(", ")}];`,
    "",
  ].join("\n");
}

function readDoc(ref: string): JavDocument {
  const dir = process.env.JAV_DOCS_DIR ?? resolve(ROOT, "documents");
  const path = ref.endsWith(".jav") ? resolve(ref) : resolve(dir, `${ref}.jav`);
  if (!existsSync(path)) throw new Error(`no existe ${path}`);
  const raw = JSON.parse(readFileSync(path, "utf8")) as JavDocument;
  migrateDocument(raw);
  try {
    return validateDocument(raw, basename(path));
  } catch {
    // Igual que al abrirlo en el editor: se descartan los valores inválidos, con aviso.
    const dropped = repairDocument(raw);
    if (dropped.length) console.warn(`Aviso: se descartaron ${dropped.length} valores inválidos: ${dropped.slice(0, 5).join(", ")}`);
    return validateDocument(raw, basename(path));
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      id: { type: "string" },
      name: { type: "string" },
      prefix: { type: "string" },
      description: { type: "string" },
      page: { type: "string" },
      kit: { type: "string" },
      demo: { type: "string" },
      check: { type: "boolean", default: false },
    },
  });
  const [docRef] = positionals;
  if (!docRef || !values.id || !values.prefix) {
    throw new Error('uso: npx tsx scripts/doc-to-kit.ts <documento> --id <id> --prefix <prefijo-> [--name "Nombre"] [--description "…"] [--page p] [--kit id] [--demo id] [--check]');
  }
  const id = values.id;
  if (!KIT_ID_PATTERN.test(id)) throw new Error(`id de kit "${id}" inválido: minúsculas, números y guiones, empezando por letra`);
  if (BUILT_IN.has(id)) throw new Error(`"${id}" es un kit escrito a mano; elige otro id`);

  const takenIds = new Set<string>();
  for (const other of Object.values(KITS)) {
    if (other.id !== id) walk([other.kit, other.demo], (n) => void takenIds.add(n.id));
  }
  const kit = docToKit(readDoc(docRef), {
    id,
    name: values.name ?? id,
    description: values.description,
    prefix: values.prefix,
    page: values.page,
    kit: values.kit,
    demo: values.demo,
    takenIds,
  });

  let count = 0;
  walk([kit.kit], (n) => {
    if (n.reusable) count++;
  });
  const summary = `${kit.name}: ${count} componentes, ${Object.keys(kit.variables).length} variables, ${kit.themes.length} ejes de tema`;
  if (values.check) {
    console.log(`OK (sin escribir) · ${summary}`);
    return;
  }

  const source = [
    `// Generado por scripts/doc-to-kit.ts desde ${basename(docRef)}. No editar a mano: cambia el documento y vuelve a generarlo.`,
    'import type { Kit } from "../kits.ts";',
    "",
    // Validado con zod al leer el documento; el cast cubre los tipos heredados de pintura (listas de `shadow`, spec 012).
    `export const KIT = ${JSON.stringify(kit, null, 2)} as unknown as Kit;`,
    "",
  ].join("\n");
  writeFileSync(resolve(GENERATED_DIR, `${id}.ts`), source);
  const ids = readdirSync(GENERATED_DIR).filter((f) => f.endsWith(".ts") && f !== "index.ts").map((f) => f.slice(0, -3));
  writeFileSync(resolve(GENERATED_DIR, "index.ts"), indexSource(ids));
  console.log(`Escrito src/core/library/generated/${id}.ts · ${summary}`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
