/**
 * Configuración de Claude Code del repo (.claude/agents, .claude/skills, .claude/settings.json): frontmatter
 * completo, descripciones con disparador, skills que existen y rutas del repo que existen. Una skill que
 * apunta a un archivo movido enseña a los agentes un sistema que ya no está.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const AGENTS_DIR = join(ROOT, ".claude", "agents");
const SKILLS_DIR = join(ROOT, ".claude", "skills");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : name.endsWith(".md") ? [path] : [];
  });
}

/** Frontmatter YAML simple (clave: valor y listas `  - x`), suficiente para agentes y skills. */
function frontmatter(text: string): { fields: Record<string, string>; lists: Record<string, string[]> } | null {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let current: string | null = null;
  for (const line of m[1]!.split("\n")) {
    const item = /^\s+-\s*(.+)$/.exec(line);
    if (item && current) {
      (lists[current] ??= []).push(item[1]!.trim());
      continue;
    }
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) {
      current = kv[1]!;
      fields[current] = kv[2]!.replace(/^"(.*)"$/, "$1").trim();
    }
  }
  return { fields, lists };
}

const agents = readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".md")).map((f) => ({ file: join(AGENTS_DIR, f), name: f.replace(/\.md$/, "") }));
const skillFiles = walk(SKILLS_DIR);
const skillNames = new Set(readdirSync(SKILLS_DIR).filter((d) => existsSync(join(SKILLS_DIR, d, "SKILL.md"))));

test("cada agente tiene nombre, descripción con disparador («Úsalo…») y skills que existen", () => {
  assert.ok(agents.length > 0);
  for (const { file, name } of agents) {
    const fm = frontmatter(readFileSync(file, "utf8"));
    assert.ok(fm, `${name}: sin frontmatter`);
    assert.equal(fm.fields.name, name, `${name}: el name no coincide con el archivo`);
    assert.ok(fm.fields.description && fm.fields.description.length > 40, `${name}: descripción vacía o corta`);
    assert.match(fm.fields.description!, /Úsalo/, `${name}: la descripción no dice cuándo usarlo`);
    assert.ok(fm.fields.tools, `${name}: sin tools (la fábrica lo trataría como editor)`);
    for (const skill of fm.lists.skills ?? []) assert.ok(skillNames.has(skill), `${name}: la skill ${skill} no existe`);
  }
});

test("cada skill tiene nombre igual a su carpeta y descripción con disparador", () => {
  for (const name of skillNames) {
    const fm = frontmatter(readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8"));
    assert.ok(fm, `${name}: sin frontmatter`);
    assert.equal(fm.fields.name, name);
    assert.match(fm.fields.description ?? "", /Úsalo/, `${name}: la descripción no dice cuándo usarla`);
  }
});

test("las skills que se precargan en revisores son concisas (el detalle va en references/)", () => {
  for (const name of ["jav-app-ui", "jav-app-ux", "jav-critique-app", "jav-motion"]) {
    const words = readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8").split(/\s+/).length;
    assert.ok(words <= 2600, `${name}: ${words} palabras`);
  }
});

test("la fábrica y su skill nombran solo agentes que existen", () => {
  const names = new Set(agents.map((a) => a.name));
  const sources = [readFileSync(join(ROOT, "scripts", "factory", "policy.ts"), "utf8"), readFileSync(join(SKILLS_DIR, "jav-factory", "SKILL.md"), "utf8"), readFileSync(join(ROOT, "CLAUDE.md"), "utf8")];
  for (const text of sources) for (const m of text.matchAll(/\bjav-[a-z-]+-(?:writer|designer|engineer|critic|reviewer|breaker|director|analyst|auditor|architect)\b|\bjav-qa\b/g)) assert.ok(names.has(m[0]), `agente inexistente: ${m[0]}`);
});

/** Marcadores de plantilla o ejemplos que no son rutas reales. */
const PLACEHOLDERS = new Set(["docs/specs/NNN-slug.md", "docs/specs/NNN.md", "src/a/b.ts", "tests/a/b.test.ts", "scripts/x.ts", "tests/scripts/x.test.ts", "src/x.ts", "tests/core/a.test.ts"]);
/** Prefijos de ruta que se resuelven contra el repo o, sin `src/`, contra src/ y src/editor/ (convención de las skills). */
const REPO_PATH = /^(?:src|scripts|docs|tests|desktop|design-system|features|ui|state|services|lib|app|core|server)\//;

function pathExists(token: string): boolean {
  const clean = token.replace(/:\d+(?:-\d+)?$/, "").replace(/[.,;)]+$/, "");
  return [ROOT, join(ROOT, "src"), join(ROOT, "src", "editor")].some((base) => existsSync(join(base, clean)));
}

test("toda ruta del repo citada en agentes y skills existe (también docs/sprints)", () => {
  const missing: string[] = [];
  for (const file of [...agents.map((a) => a.file), ...skillFiles]) {
    const text = readFileSync(file, "utf8");
    const where = relative(ROOT, file);
    for (const m of text.matchAll(/`([^`\s]+)`/g)) {
      const token = m[1]!;
      if (!REPO_PATH.test(token) || PLACEHOLDERS.has(token) || /[*{}<>$…|]|NNN|\.\.\./.test(token)) continue;
      // Una ruta con un nombre de función detrás (`archivo.ts · función`) llega partida: vale el archivo.
      if (!pathExists(token)) missing.push(`${where}: ${token}`);
    }
    // Enlaces Markdown relativos.
    for (const m of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      const target = m[1]!;
      if (/^[a-z]+:/i.test(target)) continue;
      if (!existsSync(resolve(dirname(file), target))) missing.push(`${where}: enlace ${target}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("settings.json: el agente no escribe el registro ni firma por la persona; el hook de Stop solo hace typecheck", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, ".claude", "settings.json"), "utf8")) as {
    permissions: { deny: string[] };
    hooks: { Stop: { hooks: { type: string; command: string; timeout?: number }[] }[] };
  };
  for (const rule of ["Edit(/.factory/jobs/**)", "Write(/.factory/jobs/**)", "Bash(npx tsx scripts/factory.ts approve:*)", "Bash(npx tsx scripts/factory.ts grant:*)", "Bash(npx tsx scripts/factory.ts trust:*)"]) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  const hook = settings.hooks.Stop[0]!.hooks[0]!;
  assert.equal(hook.type, "command");
  assert.match(hook.command, /git diff --quiet HEAD -- src tests scripts desktop/);
  assert.match(hook.command, /npm run -s typecheck/);
  assert.match(hook.command, /exit 2/);
  assert.match(hook.command, /stop_hook_active/);
  assert.doesNotMatch(hook.command, /npm (run )?test/);
});

test("hook de Stop: con stop_hook_active en cualquier formato sale enseguida y nunca encadena otra parada", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, ".claude", "settings.json"), "utf8")) as { hooks: { Stop: { hooks: { command: string }[] }[] } };
  const command = settings.hooks.Stop[0]!.hooks[0]!.command;
  // Carpeta vacía sin git: si el guard fallara, intentaría typecheck y saldría con 2.
  const dir = mkdtempSync(join(tmpdir(), "jav-stop-hook-"));
  try {
    const run = (input: string, path = process.env.PATH) => spawnSync("sh", ["-c", command], { input, encoding: "utf8", env: { PATH: path, CLAUDE_PROJECT_DIR: dir }, timeout: 20_000 });
    for (const input of ['{"stop_hook_active":true}', '{\n  "session_id": "s",\n  "stop_hook_active" :  true\n}']) assert.equal(run(input).status, 0, input);
    // Sin node en el PATH (o JSON roto), el respaldo con grep también lo detecta.
    assert.equal(run('{"stop_hook_active":\ttrue', "/usr/bin:/bin").status, 0);
    assert.equal(run('{"stop_hook_active": true}', "/usr/bin:/bin").status, 0);
    // Un texto que solo menciona la clave dentro de otra cadena no cuenta como activo.
    assert.equal(run('{"stop_hook_active":false,"last":"\\"stop_hook_active\\": true"}').status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
