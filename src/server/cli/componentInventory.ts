import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { matchComponent, MAX_DESIGN_COMPONENTS, type ComponentMatch } from "../../core/handoff/componentMatch.ts";
import { codeConnectProblem, type CodeConnectDef } from "../../core/model/codeConnect.ts";
import { MAX_AXIS_VALUES, MAX_VARIANT_AXES } from "../../core/model/componentVariants.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { projectExports } from "./componentTypes.ts";
import { CliError } from "./errors.ts";

const MAX_FILES = 2048;
const MAX_ENTRIES = 20_000;
const MAX_SOURCE = 1024 * 1024;
const MAX_BYTES = 16 * MAX_SOURCE;
const MAX_MS = 8_000;
const excluded = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "target", "release"]);
const source = /\.[jt]sx?$/;
const generated = /\.(?:d|gen|generated|spec|test|stories|min)\.[jt]sx?$/;
const field = z.string().regex(/^[a-zA-Z_$][\w$]{0,127}$/);
const components = z.array(z.object({
  id: z.string().refine(isNodeIdParam),
  name: z.string().min(1).max(128),
  props: z.array(z.object({ id: field, type: z.enum(["text", "boolean", "swap"]) })).max(256),
  axes: z.array(z.object({ id: field, values: z.array(z.string().min(1).max(128)).min(1).max(MAX_AXIS_VALUES) })).max(MAX_VARIANT_AXES),
  slots: z.array(z.object({ name: z.string().min(1).max(128), prop: field })).max(64),
  codeConnect: z.custom<CodeConnectDef>(v => !codeConnectProblem(v)).nullish(),
  reasons: z.array(z.string().max(256)).max(16).optional(),
})).max(MAX_DESIGN_COMPONENTS);

export interface ComponentInventory {
  files: number;
  bytes: number;
  complete: boolean;
  warnings: string[];
  matches: ComponentMatch[];
}

async function checkDestination(root: string, output: string) {
  const parts = output.split(/[\\/]/);
  const invalid = new CliError("usage", "Usa un destino React relativo al proyecto y sin enlaces simbólicos.");
  if (isAbsolute(output) || !/\.[jt]sx$/.test(output) || output.includes("\0") || parts.includes("..")) throw invalid;
  let current = root;
  for (const part of parts) {
    if (!part || part === ".") continue;
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || (current === resolve(root, output) ? !info.isFile() : !info.isDirectory())) throw invalid;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") break;
      throw invalid;
    }
  }
  return relative(root, resolve(root, output)).split(sep).join("/");
}

/** El parser recibe copias en memoria. Nunca se le entrega el sistema de archivos del proyecto. */
async function readSources(root: string, output: string, report: ComponentInventory, checkTime: () => void) {
  const files = new Map<string, string>();
  const stems = new Set<string>();
  const collisions = new Set<string>();
  const pending = [root];
  let entries = 0;
  const limit = new CliError("input", "Se superó el límite de archivos o bytes. Inspecciona un proyecto más pequeño.");
  while (pending.length) {
    const dir = pending.pop()!;
    if (await realpath(dir) !== dir) throw new CliError("input", "La carpeta de origen cambió durante la inspección.");
    for await (const entry of await opendir(dir)) {
      checkTime();
      if (++entries > MAX_ENTRIES) throw limit;
      if (entry.name.startsWith(".") || excluded.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { pending.push(full); continue; }
      const name = relative(root, full).split(sep).join("/");
      if (name !== "tsconfig.json" && (!source.test(name) || generated.test(name))) continue;
      // Un import sin extensión puede resolver otro archivo o un enlace según el empaquetador.
      const stem = name.replace(source, "");
      if (stems.has(stem)) collisions.add(stem);
      stems.add(stem);
      if (!entry.isFile() || name === output) continue;
      if (files.size >= MAX_FILES) throw limit;
      const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await handle.stat();
        if (!info.isFile() || await realpath(full) !== full) throw new CliError("input", "La fuente cambió durante la inspección.");
        if (info.size > MAX_SOURCE || report.bytes + info.size > MAX_BYTES) throw limit;
        const data = Buffer.alloc(info.size + 1);
        let offset = 0;
        while (offset < data.length) {
          const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        if (offset !== info.size) throw new CliError("input", "La fuente cambió de tamaño durante la inspección.");
        files.set(name, new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, offset)));
        report.bytes += offset;
        report.files++;
      } finally {
        await handle.close();
      }
    }
  }
  if (collisions.size) {
    report.warnings.push("Se omitieron módulos con varias extensiones o enlaces para la misma ruta.");
    for (const name of files.keys()) if (collisions.has(name.replace(source, ""))) files.delete(name);
  }
  return files;
}

/** Solo para la CLI del cliente autorizado. Ni el documento ni stdin eligen qué carpeta se recorre. */
export async function inspectComponents(root: string, candidates: unknown, output = "src/Screen.tsx"): Promise<ComponentInventory> {
  const parsed = components.safeParse(candidates);
  if (!parsed.success || new Set(parsed.data.map(c => c.id)).size !== parsed.data.length) {
    throw new CliError("input", "Se esperaba la lista de componentes del contexto, con identificadores únicos.");
  }
  const report: ComponentInventory = { files: 0, bytes: 0, complete: true, warnings: [], matches: [] };
  const project = await realpath(root).catch(() => { throw new CliError("usage", "No se pudo abrir el proyecto."); });
  const target = await checkDestination(project, output);
  if (!parsed.data.length) return report;
  const deadline = performance.now() + MAX_MS;
  const checkTime = () => {
    if (performance.now() > deadline) throw new CliError("timeout", "Se agotó el tiempo del inventario de componentes.");
  };
  try {
    const files = await readSources(project, target, report, checkTime);
    const symbols = await projectExports(files, project.split(sep).join("/"), target, parsed.data, checkTime);
    await checkDestination(project, output);
    report.matches = parsed.data.map(c => { checkTime(); return matchComponent(c, symbols); });
    checkTime();
  } catch (err) {
    // Un barrido parcial podría ocultar un segundo componente compatible.
    const message = err instanceof CliError ? err.message : "No se pudo completar el análisis estático del proyecto.";
    report.complete = false;
    report.warnings.push(message);
    report.matches = parsed.data.map(({ id }) => ({ id, status: "suggestion", reasons: [message], alternatives: [] }));
  }
  return report;
}
