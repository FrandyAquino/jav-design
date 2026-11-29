/**
 * Estado real del repositorio para la fábrica: candidato (commit + huella de lo no confirmado),
 * archivos cambiados respecto a la base y huella del "cerebro" (guías, agentes y skills).
 * Solo lee: git se invoca con arreglos de argumentos, sin shell, y nunca toca índice ni ramas.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Live } from "./policy.ts";

function git(root: string, args: string[]): string {
  // quotepath=off: rutas no ASCII tal cual, para que la política las reconozca.
  return execFileSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

export function head(root: string): string {
  return git(root, ["rev-parse", "HEAD"]).trim();
}

export function branch(root: string): string {
  return git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
}

function untracked(root: string): string[] {
  return git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
}

const MAX_HASHED = 50 * 1024 * 1024;

/** Contenido de un archivo sin seguimiento: solo archivos regulares (un enlace a /dev/zero o una FIFO colgaría). */
function readRegular(path: string): Buffer | null {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) return Buffer.from(`symlink`);
    if (!st.isFile() || st.size > MAX_HASHED) return Buffer.from(`no-regular:${st.size}:${st.mtimeMs}`);
    return readFileSync(path);
  } catch {
    return null;
  }
}

/** Archivos con cambios sin confirmar (incluidos los nuevos): lo que había antes de empezar. */
export function dirtyFiles(root: string): string[] {
  const tracked = git(root, ["diff", "--name-only", "--no-renames", "HEAD"]).split("\n").filter(Boolean);
  return [...new Set([...tracked, ...untracked(root)])].sort();
}

/**
 * Candidato que se verifica y revisa: el commit si el árbol está limpio; si no, commit + huella de
 * todo lo no confirmado. Cualquier edición posterior cambia el candidato e invalida recibos y revisiones.
 */
export function candidate(root: string): string {
  const sha = head(root);
  const hash = createHash("sha256");
  const diff = git(root, ["diff", "--binary", "HEAD"]);
  hash.update(diff);
  const extra = untracked(root).sort();
  for (const file of extra) {
    hash.update(`\0${file}\0`);
    const content = readRegular(join(root, file));
    if (content) hash.update(content);
  }
  return diff.length > 0 || extra.length > 0 ? `${sha.slice(0, 12)}+${hash.digest("hex").slice(0, 12)}` : sha.slice(0, 12);
}

export function live(root: string, base: string): Live {
  // --no-renames: un archivo movido cuenta por su ruta de origen y la de destino.
  const tracked = git(root, ["diff", "--name-only", "--no-renames", base]).split("\n").filter(Boolean);
  const extra = untracked(root);
  let diffLines = 0;
  for (const row of git(root, ["diff", "--numstat", "--no-renames", base]).split("\n")) {
    const [add, del] = row.split("\t");
    diffLines += (Number(add) || 0) + (Number(del) || 0);
  }
  for (const file of extra) {
    diffLines += readRegular(join(root, file))?.toString("utf8").split("\n").length ?? 0;
  }
  return { candidate: candidate(root), files: [...new Set([...tracked, ...extra])].sort(), diffLines, root };
}

/** Archivos que nunca deben viajar en un parche aunque no estén ignorados. */
export function isSecretPath(file: string): boolean {
  return /(^|\/)\.env(rc|\..*)?$|\.(pem|key|p12|p8|pfx|jks|keystore|token|tfstate)$|(^|\/)id_(rsa|ed25519|ecdsa)$|(^|\/)\.(npmrc|netrc|pypirc|git-credentials|htpasswd|dev\.vars)$|(^|\/)\.(aws|kube|docker)\/|(^|\/)(credentials|secrets)[^/]*$|service-account[^/]*\.json$/i.test(file);
}

/** Parche completo respecto a la base, con archivos nuevos, sin tocar el índice. */
export function patch(root: string, base: string): string {
  // Los que parecen secretos quedan fuera aunque estén versionados.
  const tracked = git(root, ["diff", "--name-only", "--no-renames", base]).split("\n").filter((f) => f && !isSecretPath(f));
  let out = tracked.length ? git(root, ["diff", "--binary", "--no-renames", base, "--", ...tracked]) : "";
  for (const file of untracked(root)) {
    if (isSecretPath(file) || !lstatSync(join(root, file)).isFile()) continue;
    // --no-index sale con 1 cuando hay diferencias: es lo esperado.
    const r = spawnSync("git", ["diff", "--no-index", "--binary", "--", "/dev/null", file], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    out += r.stdout;
  }
  return out;
}

/**
 * Archivos que forman las reglas de la fábrica: guías, agentes, skills, el propio orquestador y lo que decide
 * qué ejecutan sus comprobaciones (scripts de `package.json`, ayudantes de pruebas y las pruebas de la fábrica).
 */
const BRAIN_FILE = /^(AGENTS\.md|CLAUDE\.md|package\.json|\.claude\/settings[^/]*\.json|scripts\/factory-improve\.sh|scripts\/factory-eval\.ts|scripts\/factory\.ts|scripts\/factory\/[^/]+\.ts|tests\/helpers\/.+|tests\/scripts\/factory\/.+|\.claude\/agents\/[^/]+\.md|\.claude\/skills\/[^/]+\/(?:SKILL\.md|references\/[^/]+\.md))$/;

/**
 * Huella de las reglas. Con `ref`, la del commit (así un cambio sin confirmar previo a `new` no entra en la
 * base); sin él, la del árbol de trabajo. Si difieren al decidir, la entrega pide persona.
 */
export function brainSnapshot(root: string, ref?: string): string {
  const files = ref
    ? git(root, ["ls-tree", "-r", "--name-only", ref]).split("\n").filter((f) => BRAIN_FILE.test(f))
    : [...git(root, ["ls-files", "-z"]).split("\0"), ...untracked(root)].filter((f) => BRAIN_FILE.test(f) && existsSync(join(root, f)));
  const hash = createHash("sha256");
  for (const file of [...new Set(files)].sort()) {
    const content = ref ? execFileSync("git", ["show", `${ref}:${file}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 }) : readFileSync(join(root, file));
    hash.update(`\0${file}\0`).update(content);
  }
  return hash.digest("hex").slice(0, 12);
}

export type AgentInfo = { name: string; model: string; readOnly: boolean; body: string; skills: { name: string; body: string }[] };

/** Lee el registro de agentes que ya existe (.claude/agents): no hay un segundo registro. */
export function agentInfo(root: string, name: string): AgentInfo | null {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  const path = join(root, ".claude", "agents", `${name}.md`);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, "utf8");
  const frontMatch = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  const front = frontMatch?.[1] ?? "";
  // [ \t]* y no \s*: con `tools:` vacío, \s* cruzaría a la línea siguiente.
  const field = (key: string) => new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(front)?.[1]?.trim() ?? "";
  // Normaliza `[Read, Edit]` y comillas: si no, `"Edit]"` no contaría como Edit (fallo en abierto).
  const tools = field("tools").replace(/[[\]"']/g, "").split(",").map((t) => t.trim()).filter(Boolean);
  const denied = field("disallowedTools").split(",").map((t) => t.trim());
  // Sin `tools:` el agente hereda todas las herramientas: cuenta como editor.
  const canEdit = ["Edit", "Write", "NotebookEdit"].some((t) => (!tools.length || tools.includes(t)) && !denied.includes(t));
  // Skills de la lista `skills:` en YAML (`  - nombre`), para dárselas a un proveedor que no las carga solo.
  const skillNames = /^skills:[ \t]*\n((?:[ \t]+-[ \t]*[\w-]+[ \t]*\n?)+)/m.exec(front)?.[1]?.match(/[\w-]+/g) ?? [];
  const skills = skillNames
    .filter((s) => /^[a-z0-9-]+$/.test(s) && existsSync(join(root, ".claude", "skills", s, "SKILL.md")))
    .map((s) => ({ name: s, body: readFileSync(join(root, ".claude", "skills", s, "SKILL.md"), "utf8").replace(/^---\n[\s\S]*?\n---\n?/, "") }));
  return { name, model: field("model") || "inherit", readOnly: !canEdit, body: raw.slice(frontMatch?.[0].length ?? 0), skills };
}
