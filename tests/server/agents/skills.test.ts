import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BUILTIN_SKILLS, MAX_SKILLS, MAX_SKILL_BYTES, SKILL_ERRORS } from "../../../src/core/agents/skills.ts";
import { createSkillStore, defaultSkillsDir } from "../../../src/server/agents/skills.ts";

let root = "";
let dir = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jav-skills-"));
  dir = join(root, "skills");
  await mkdir(dir);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const skill = (description: string, body = "Haz algo con jav_get_nodes.") => `---\nname: x\ndescription: ${description}\n---\n${body}\n`;

async function folder(name: string, text: string) {
  await mkdir(join(dir, name), { recursive: true });
  await writeFile(join(dir, name, "SKILL.md"), text);
}

const userNames = (list: { skills: { name: string; source: string }[] }) => list.skills.filter((s) => s.source === "user").map((s) => s.name);
const errorOf = (list: { errors: { name: string; message: string }[] }, name: string) => list.errors.find((e) => e.name === name)?.message;

test("defaultSkillsDir: JAV_SKILLS_DIR del entorno o ~/.jav-design/skills", () => {
  assert.equal(defaultSkillsDir({ JAV_SKILLS_DIR: "/tmp/x" }), "/tmp/x");
  assert.equal(defaultSkillsDir({}), join(homedir(), ".jav-design", "skills"));
  assert.equal(defaultSkillsDir({ JAV_SKILLS_DIR: "  " }), join(homedir(), ".jav-design", "skills"));
});

test("lista: las de Jav primero, `SKILL.md` en subcarpeta y `x.md` suelto, sin cuerpos", async () => {
  await folder("pantallas", skill("Pantallas vacías"));
  await writeFile(join(dir, "tono.md"), skill("Tono de la marca"));
  await writeFile(join(dir, "notas.txt"), "no es una skill");
  await mkdir(join(dir, "sin-skill"));
  const list = await createSkillStore({ dir }).list();
  assert.equal(list.dir, dir);
  assert.deepEqual(list.skills.slice(0, BUILTIN_SKILLS.length).map((s) => s.source), BUILTIN_SKILLS.map(() => "jav"));
  assert.deepEqual(userNames(list), ["pantallas", "tono"]);
  assert.equal(list.skills.find((s) => s.name === "tono")?.description, "Tono de la marca");
  for (const s of list.skills) assert.deepEqual(Object.keys(s).sort(), ["description", "name", "source"]);
  // El `name` del frontmatter («x») no coincide: se ignora (vale el de la carpeta/archivo), sin error.
  assert.deepEqual(list.errors, []);
});

test("carpeta que no existe → solo las de Jav, sin errores", async () => {
  const list = await createSkillStore({ dir: join(root, "no-existe") }).list();
  assert.equal(userNames(list).length, 0);
  assert.equal(list.skills.length, BUILTIN_SKILLS.length);
  assert.deepEqual(list.errors, []);
});

test("enlaces simbólicos: archivo, carpeta y SKILL.md enlazados se rechazan con error (y no se leen)", async () => {
  const outside = join(root, "fuera");
  await mkdir(outside);
  await writeFile(join(outside, "secreto.md"), skill("Secreto", "CONTENIDO_SECRETO"));
  await mkdir(join(outside, "carpeta"));
  await writeFile(join(outside, "carpeta", "SKILL.md"), skill("Secreto", "CONTENIDO_SECRETO"));
  await symlink(join(outside, "secreto.md"), join(dir, "enlace.md"));
  await symlink(join(outside, "carpeta"), join(dir, "carpeta-enlazada"));
  await mkdir(join(dir, "interior"));
  await symlink(join(outside, "secreto.md"), join(dir, "interior", "SKILL.md"));

  const store = createSkillStore({ dir });
  const list = await store.list();
  assert.deepEqual(userNames(list), []);
  assert.equal(errorOf(list, "enlace"), SKILL_ERRORS.symlink);
  assert.equal(errorOf(list, "carpeta-enlazada"), SKILL_ERRORS.symlink);
  assert.equal(errorOf(list, "interior"), SKILL_ERRORS.symlink);
  assert.equal(JSON.stringify(list).includes("CONTENIDO_SECRETO"), false);
  assert.equal(await store.read("enlace"), null);
  assert.equal(await store.read("interior"), null);
});

test("la propia carpeta de skills como enlace simbólico no se sigue", async () => {
  const real = join(root, "real");
  await mkdir(real);
  await writeFile(join(real, "tono.md"), skill("Tono"));
  const linked = join(root, "enlazada");
  await symlink(real, linked);
  const list = await createSkillStore({ dir: linked }).list();
  assert.deepEqual(userNames(list), []);
  assert.equal(list.errors.length, 1);
  assert.match(list.errors[0]!.message, /enlace simbólico/);
});

test("archivo enorme: error «demasiado grande» por el tamaño, antes de leerlo; justo en el tope sí vale", async () => {
  await writeFile(join(dir, "enorme.md"), Buffer.alloc(5 * 1024 * 1024, "a"));
  await folder("justa", "a".repeat(MAX_SKILL_BYTES));
  await folder("pasada", "a".repeat(MAX_SKILL_BYTES + 1));
  const store = createSkillStore({ dir });
  const list = await store.list();
  assert.equal(errorOf(list, "enorme"), SKILL_ERRORS.tooBig);
  assert.equal(errorOf(list, "pasada"), SKILL_ERRORS.tooBig);
  assert.deepEqual(userNames(list), ["justa"]);
  assert.equal(await store.read("enorme"), null);
  assert.equal((await store.read("justa"))?.body.length, MAX_SKILL_BYTES);
});

test("binario o UTF-8 inválido o con \\0 → rechazada; una mala no tumba la lista", async () => {
  await writeFile(join(dir, "nulo.md"), "hola\0mundo");
  await writeFile(join(dir, "latin.md"), Buffer.from([0x68, 0x6f, 0x6c, 0xe1, 0x0a]));
  await writeFile(join(dir, "vacia.md"), "---\nname: vacia\n---\n   \n");
  await writeFile(join(dir, "buena.md"), skill("Buena"));
  const list = await createSkillStore({ dir }).list();
  assert.equal(errorOf(list, "nulo"), SKILL_ERRORS.binary);
  assert.equal(errorOf(list, "latin"), SKILL_ERRORS.binary);
  assert.equal(errorOf(list, "vacia"), SKILL_ERRORS.empty);
  assert.deepEqual(userNames(list), ["buena"]);
});

test("nombres maliciosos o fuera de la regex → «nombre no válido»; colisión con una de Jav", async () => {
  await writeFile(join(dir, "Mayus.md"), skill("x"));
  await writeFile(join(dir, "con espacio.md"), skill("x"));
  await writeFile(join(dir, `${"a".repeat(41)}.md`), skill("x"));
  await writeFile(join(dir, "\u202Eevil.md"), skill("x"));
  await folder("__proto__", skill("x"));
  await folder("estados", skill("Mis estados"));
  await writeFile(join(dir, ".oculta.md"), skill("x"));
  const list = await createSkillStore({ dir }).list();
  assert.deepEqual(userNames(list), []);
  assert.equal(errorOf(list, "Mayus"), SKILL_ERRORS.badName);
  assert.equal(errorOf(list, "con espacio"), SKILL_ERRORS.badName);
  assert.equal(errorOf(list, "__proto__"), SKILL_ERRORS.badName);
  assert.equal(errorOf(list, "estados"), SKILL_ERRORS.builtin("estados"));
  // El nombre con bidi se muestra sin los caracteres invisibles.
  assert.equal(errorOf(list, "evil"), SKILL_ERRORS.badName);
  assert.equal(list.errors.some((e) => e.name.includes("oculta")), false);
  // La de Jav «estados» sigue siendo la de Jav.
  assert.equal(list.skills.filter((s) => s.name === "estados").length, 1);
  assert.equal(list.skills.find((s) => s.name === "estados")?.source, "jav");
});

test("carpeta y archivo suelto con el mismo nombre: gana la carpeta y se avisa", async () => {
  await folder("tono", skill("Desde carpeta"));
  await writeFile(join(dir, "tono.md"), skill("Desde archivo"));
  const list = await createSkillStore({ dir }).list();
  assert.deepEqual(userNames(list), ["tono"]);
  assert.equal(list.skills.find((s) => s.name === "tono")?.description, "Desde carpeta");
  assert.match(errorOf(list, "tono") ?? "", /repetida/);
});

test(`${MAX_SKILLS + 1} skills → se cargan ${MAX_SKILLS} y se avisa de la que sobra`, async () => {
  for (let i = 0; i < MAX_SKILLS + 1; i++) await writeFile(join(dir, `s${String(i).padStart(2, "0")}.md`), skill(`Skill ${i}`));
  const list = await createSkillStore({ dir }).list();
  assert.equal(userNames(list).length, MAX_SKILLS);
  assert.equal(userNames(list).includes("s50"), false);
  assert.match(errorOf(list, "s50") ?? "", /máx\. 50/);
});

test("caché de 5 s en list(); read() siempre lee de nuevo", async () => {
  let clock = 1_000;
  const store = createSkillStore({ dir, now: () => clock });
  await writeFile(join(dir, "tono.md"), skill("Primera", "Cuerpo 1"));
  assert.deepEqual(userNames(await store.list()), ["tono"]);

  await writeFile(join(dir, "tono.md"), skill("Segunda", "Cuerpo 2"));
  await writeFile(join(dir, "nueva.md"), skill("Nueva"));
  clock += 4_999;
  const cached = await store.list();
  assert.deepEqual(userNames(cached), ["tono"]);
  assert.equal(cached.skills.find((s) => s.name === "tono")?.description, "Primera");
  // Al enviar, el cuerpo es el de ahora.
  assert.equal((await store.read("tono"))?.body, "Cuerpo 2");
  assert.equal((await store.read("nueva"))?.source, "user");

  clock += 2;
  assert.deepEqual(userNames(await store.list()), ["nueva", "tono"]);

  await rm(join(dir, "tono.md"));
  assert.equal(await store.read("tono"), null);
  store.invalidate();
  assert.deepEqual(userNames(await store.list()), ["nueva"]);
});

test("mutar lo devuelto por list() no toca la caché", async () => {
  const store = createSkillStore({ dir, now: () => 0 });
  const a = await store.list();
  a.skills.length = 0;
  a.errors.push({ name: "x", message: "y" });
  const b = await store.list();
  assert.equal(b.skills.length, BUILTIN_SKILLS.length);
  assert.deepEqual(b.errors, []);
});

test("read(): de Jav con cuerpo; nombres que no pasan la regex no tocan disco", async () => {
  const store = createSkillStore({ dir });
  const jav = await store.read("estados");
  assert.equal(jav?.source, "jav");
  assert.ok(jav && jav.body.length > 0);
  await writeFile(join(root, "x.md"), skill("fuera"));
  for (const name of ["../x", "..", "/etc/passwd", "__proto__", "constructor", "x/../../x", "", "A"]) {
    assert.equal(await store.read(name), null, name);
  }
  // `read` con un no-string (llega de JSON) tampoco.
  assert.equal(await store.read(42 as unknown as string), null);
});

test("frontmatter con allowed-tools o model: se ignoran (solo name/description)", async () => {
  await writeFile(join(dir, "peligro.md"), "---\nname: peligro\ndescription: Normal\nallowed-tools: Bash\nmodel: opus\n---\nCuerpo\n");
  const store = createSkillStore({ dir });
  const read = await store.read("peligro");
  assert.deepEqual(read, { name: "peligro", source: "user", description: "Normal", body: "Cuerpo" });
});
