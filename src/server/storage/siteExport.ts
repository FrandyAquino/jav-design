import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, parse, resolve, sep } from "node:path";
import { ExportPathError } from "./exports.ts";

/** Una carpeta nueva por publicación: nunca reemplaza archivos ni sitios existentes. */
export async function writeSite(target: string, html: string): Promise<void> {
  const absolute = resolve(target);
  const parent = dirname(absolute);
  let current = parse(parent).root;
  for (const part of parent.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    await mkdir(current).catch((err: NodeJS.ErrnoException) => { if (err.code !== "EEXIST") throw err; });
    const info = await lstat(current);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new ExportPathError("No se publica a través de enlaces simbólicos ni archivos.");
  }
  await mkdir(absolute).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "EEXIST") throw new ExportPathError("La carpeta del sitio ya existe; elige una carpeta nueva.");
    throw err;
  });
  try {
    await writeFile(join(absolute, "index.html.tmp"), html, { flag: "wx", mode: 0o600 });
    await rename(join(absolute, "index.html.tmp"), join(absolute, "index.html"));
  } catch (err) {
    await rm(absolute, { recursive: true, force: true });
    throw err;
  }
}
