/** Intercambio explícito con el repo; nunca ejecuta archivos ni carga configuración del proyecto de destino. */
import { constants } from "node:fs";
import { link, lstat, open, realpath, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { exportTokens, parseTokens, planTokenImport, TOKEN_TEXT_LIMIT, type TokenFormat } from "../src/core/handoff/tokenSync.ts";
import { validateDocument } from "../src/core/model/schema.ts";
import { applyVariablesPatch } from "../src/core/model/themes.ts";

const HELP = `Uso: npx tsx scripts/sync-tokens.ts --direction export|import --document diseño.jav --format css|style-dictionary|w3c [--tokens globals.css] [--out archivo] [--overwrite]
Sin --out, valida y muestra un resumen sin escribir. Import requiere --tokens.
Con --out crea un archivo nuevo; --overwrite permite reemplazar una salida existente.
Al importar conserva variables que no figuran en el archivo. Cierra Jav antes de reemplazar un .jav abierto.`;

/** Resuelve alias de directorios sin seguir un enlace en el archivo final. */
async function filePath(path: string): Promise<string> {
  const absolute = resolve(path);
  return resolve(await realpath(dirname(absolute)), basename(absolute));
}

async function sameFile(left: string, right: string): Promise<boolean> {
  if (left === right) return true;
  try {
    const [a,b] = await Promise.all([lstat(left),lstat(right)]);
    return a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

async function readRegular(path: string, max: number): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > max) throw new Error(`Archivo no regular o demasiado grande: ${path}`);
    const bytes = Buffer.alloc(Math.min(info.size + 1, max + 1));
    let at = 0;
    while (at < bytes.length) {
      const { bytesRead } = await file.read(bytes, at, bytes.length - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    const after = await file.stat();
    if (at !== info.size || at > max || after.size !== info.size || after.mtimeMs !== info.mtimeMs) throw new Error(`El archivo cambió mientras se leía: ${path}`);
    return bytes.subarray(0, at).toString("utf8");
  } finally { await file.close(); }
}

async function writeOutput(path: string, content: string, overwrite: boolean, expected?: string): Promise<void> {
  let previous: string | null = null;
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("La salida debe ser un archivo regular, sin enlace simbólico");
    if (!overwrite) throw new Error("La salida ya existe; usa --overwrite para reemplazarla explícitamente");
    previous = await readRegular(path, 50 * 1024 * 1024);
  } catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
  if (expected !== undefined && previous !== expected) throw new Error("La salida cambió desde la lectura inicial; no se reemplazó");
  const temp = resolve(dirname(path), `.jav-tokens-${randomUUID()}.tmp`);
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(content, "utf8"); await file.sync(); await file.close();
    if (previous === null) {
      // link publica el archivo completo y falla si otro escritor creó el destino mientras tanto.
      await link(temp,path);
    } else {
      if (await readRegular(path, 50 * 1024 * 1024) !== previous) throw new Error("La salida cambió durante la operación; no se reemplazó");
      await rename(temp, path);
    }
  } finally { await file.close().catch(() => undefined); await unlink(temp).catch(() => undefined); }
}

export async function syncTokensCli(args: string[]): Promise<string> {
  const { values } = parseArgs({ args, options: {
    direction: { type: "string" }, document: { type: "string" }, tokens: { type: "string" },
    format: { type: "string" }, out: { type: "string" }, overwrite: { type: "boolean", default: false }, help: { type: "boolean" },
  } });
  if (values.help) return HELP;
  if (!values.document || !["import", "export"].includes(values.direction ?? "") || !["css", "style-dictionary", "w3c"].includes(values.format ?? "")) throw new Error(HELP);
  const format = values.format as TokenFormat;
  const sourcePath = await filePath(values.document);
  const outPath = values.out ? await filePath(values.out) : undefined;
  const overwritesDocument = outPath ? await sameFile(sourcePath,outPath) : false;
  const source = await readRegular(sourcePath, 50 * 1024 * 1024);
  const doc = validateDocument(JSON.parse(source), sourcePath);
  let content: string, summary: string;
  let warnings: string[] = [];
  if (values.direction === "export") {
    content = exportTokens(doc, format);
    summary = `${Object.keys(doc.variables).length} tokens exportados (${format})`;
    if (overwritesDocument) throw new Error("La exportación de tokens no puede reemplazar el documento .jav");
  } else {
    if (!values.tokens) throw new Error("Importar exige --tokens archivo");
    const tokenPath = await filePath(values.tokens);
    const bundle = parseTokens(await readRegular(tokenPath, TOKEN_TEXT_LIMIT), format);
    const plan = planTokenImport(doc, bundle);
    warnings = plan.warnings;
    const result = applyVariablesPatch(doc, plan.patch).doc;
    validateDocument(result);
    content = JSON.stringify(result, null, 2) + "\n";
    summary = `${plan.added.length} nuevas, ${plan.changed.length} reemplazadas, ${plan.unchanged.length} sin cambios; ${plan.changedThemes.length} ejes modificados`;
    if (outPath && await sameFile(outPath,tokenPath)) throw new Error("La importación no puede reemplazar el archivo de tokens");
  }
  const notice = warnings.map(warning => `\nAviso: ${warning}`).join('');
  if (!outPath) return `${summary}. Validado, sin escribir.${notice}`;
  if (await readRegular(sourcePath, 50 * 1024 * 1024) !== source) throw new Error("El documento cambió durante la operación; repite la revisión");
  await writeOutput(outPath, content, values.overwrite, overwritesDocument ? source : undefined);
  return `${summary}. Guardado en ${outPath}.${notice}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncTokensCli(process.argv.slice(2)).then(message => console.log(message), error => {
    console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
  });
}
