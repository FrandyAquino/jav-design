// Identifica el editor servido, el main ejecutado y el árbol de fuentes del servidor de desarrollo.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { hashTree, readBuildManifest, sourceIdentity } from "../desktopBuild.ts";

const receiptPath = (root: string) => join(root, "build", "desktop", "capture-build.json");

export function captureBuildIdentity(root: string) {
  const directory = join(root, "build", "desktop");
  const manifest = readBuildManifest(join(directory, "build-identity.json"));
  const source = sourceIdentity(root);
  if (manifest.sourceHash !== source.sourceHash || manifest.commit !== source.commit)
    throw new Error("El build de captura pertenece a otras fuentes. Compila sin --skip-build.");
  const hashes = {
    main: hashTree(join(directory, "main.cjs")),
    editor: hashTree(join(root, "dist")),
    server: hashTree(join(directory, "server")),
  };
  if (!isDeepStrictEqual(hashes, manifest.hashes))
    throw new Error("El editor o los bundles no coinciden con su manifiesto. Compila sin --skip-build.");
  return { manifest, source, hashes };
}

export function buildCaptureApp(root: string) {
  const start = sourceIdentity(root);
  for (const [script, ...args] of [["vite", "build"], ["tsx", "scripts/build-desktop.ts"]]) {
    execFileSync(process.execPath, [join(root, "node_modules", ".bin", script!), ...args], {
      cwd: root, stdio: "inherit", timeout: 300_000,
    });
  }
  const identity = captureBuildIdentity(root);
  if (identity.source.sourceHash !== start.sourceHash || identity.source.commit !== start.commit)
    throw new Error("Las fuentes cambiaron entre el inicio de Vite y el build de escritorio.");
  // El manifiesto común también se puede generar ejecutando build-desktop sobre un dist anterior.
  // Este recibo solo se emite cuando ambos builds se ejecutan sobre las mismas fuentes.
  writeFileSync(receiptPath(root), JSON.stringify(identity.manifest) + "\n", { mode: 0o600 });
  return identity;
}

export function verifiedCaptureBuild(root: string) {
  const identity = captureBuildIdentity(root);
  let receipt: unknown;
  try { receipt = JSON.parse(readFileSync(receiptPath(root), "utf8")); }
  catch (error) { throw new Error("Falta el recibo de compilación de captura. Ejecuta la calificación sin --skip-build.", { cause: error }); }
  if (!isDeepStrictEqual(receipt, identity.manifest))
    throw new Error("El recibo de captura no corresponde al build actual. Compila sin --skip-build.");
  return identity;
}
