import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CliError } from "../../../src/server/cli/errors.ts";
import { checkOutput, currentHash, readInput, readPromptFile, sha256, writeAtomic } from "../../../src/server/cli/files.ts";

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-clitest-files-"));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const isCode = (code: string, re?: RegExp) => (e: unknown) => e instanceof CliError && e.code === code && (!re || re.test(e.message));

async function makeInput(name = "in.jav", text = '{"format":"jav"}') {
  const p = join(dir, name);
  await writeFile(p, text);
  return { path: p, input: await readInput(p) };
}

test("entrada: falta, carpeta, vacía, demasiado grande → código input", async () => {
  await assert.rejects(readInput(join(dir, "nope.jav")), isCode("input", /no existe/));
  await mkdir(join(dir, "folder.jav"));
  await assert.rejects(readInput(join(dir, "folder.jav")), isCode("input", /no es un archivo regular|carpeta/));
  await writeFile(join(dir, "empty.jav"), "");
  await assert.rejects(readInput(join(dir, "empty.jav")), isCode("input", /vacío/));
  await writeFile(join(dir, "big.jav"), Buffer.alloc(2048, 32));
  await assert.rejects(readInput(join(dir, "big.jav"), 1024), isCode("input", /máximo es 1024/));
  const ok = await readInput(join(dir, "big.jav"), 4096);
  assert.equal(ok.bytes.length, 2048);
  assert.equal(ok.sha256, sha256(Buffer.alloc(2048, 32)));
});

test("salida: misma ruta, enlace duro, enlace simbólico y ruta real de la entrada se rechazan siempre (también con --force)", async () => {
  const { path, input } = await makeInput("protected.jav");
  const original = await readFile(path);
  for (const force of [false, true]) {
    await assert.rejects(checkOutput(path, input, force, "salida"), isCode("output", /mismo archivo/));
    await assert.rejects(checkOutput(join(dir, ".", "protected.jav"), input, force, "salida"), isCode("output", /mismo archivo/));
  }
  const hard = join(dir, "hard.jav");
  await link(path, hard);
  await assert.rejects(checkOutput(hard, input, true, "salida"), isCode("output", /enlace duro/));
  const sym = join(dir, "sym.jav");
  await symlink(path, sym);
  await assert.rejects(checkOutput(sym, input, true, "salida"), isCode("output", /enlace simbólico/));
  // Carpeta enlazada: la ruta real coincide con la entrada.
  const linkedDir = join(dir, "linked");
  await symlink(dir, linkedDir);
  await assert.rejects(checkOutput(join(linkedDir, "protected.jav"), input, true, "salida"), isCode("output", /mismo archivo|enlace duro/));
  // Nada de esto tocó la entrada.
  assert.deepEqual(await readFile(path), original);
});

test("salida: existe sin --force, carpeta inexistente, no regular", async () => {
  const { input } = await makeInput("in2.jav");
  await writeFile(join(dir, "exists.jav"), "old");
  await assert.rejects(checkOutput(join(dir, "exists.jav"), input, false, "salida"), isCode("output", /ya existe; usa --force/));
  const t = await checkOutput(join(dir, "exists.jav"), input, true, "salida");
  assert.equal(t.existed, true);
  await assert.rejects(checkOutput(join(dir, "missing-dir", "o.jav"), input, false, "salida"), isCode("output", /carpeta de destino no existe/));
  await mkdir(join(dir, "adir.jav"));
  await assert.rejects(checkOutput(join(dir, "adir.jav"), input, true, "salida"), isCode("output", /no es un archivo regular/));
});

test("writeAtomic: crea, no pisa sin --force (también si el nombre aparece durante el trabajo) y reemplaza con --force", async () => {
  const { input } = await makeInput("in3.jav");
  const target = await checkOutput(join(dir, "new.jav"), input, false, "salida");
  const w = await writeAtomic(target, Buffer.from("uno"), input, false, "salida");
  assert.equal(await readFile(w.path, "utf8"), "uno");
  assert.equal(w.sha256, sha256("uno"));
  // Carrera: otro proceso crea el nombre entre la comprobación inicial y la publicación.
  const raced = await checkOutput(join(dir, "raced.jav"), input, false, "salida");
  await writeFile(join(dir, "raced.jav"), "de otro");
  await assert.rejects(writeAtomic(raced, Buffer.from("mío"), input, false, "salida"), isCode("output", /ya existe|apareció/));
  assert.equal(await readFile(join(dir, "raced.jav"), "utf8"), "de otro");
  // --force reemplaza el nombre sin escribir dentro del inodo anterior.
  const keeper = join(dir, "keeper.jav");
  await link(join(dir, "raced.jav"), keeper);
  const forced = await checkOutput(join(dir, "raced.jav"), input, true, "salida");
  await writeAtomic(forced, Buffer.from("nuevo"), input, true, "salida");
  assert.equal(await readFile(join(dir, "raced.jav"), "utf8"), "nuevo");
  assert.equal(await readFile(keeper, "utf8"), "de otro");
  // Ningún temporal queda en la carpeta.
  assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith(".jav-tmp")), []);
});

test("writeAtomic: si la salida pasa a ser la entrada (enlace duro) antes de publicar, no se escribe", async () => {
  const { path, input } = await makeInput("in4.jav", "entrada intacta");
  const target = await checkOutput(join(dir, "late.jav"), input, true, "salida");
  await link(path, join(dir, "late.jav"));
  await assert.rejects(writeAtomic(target, Buffer.from("x"), input, true, "salida"), isCode("output", /entrada/));
  assert.equal(await readFile(path, "utf8"), "entrada intacta");
  assert.equal(await currentHash(path), input.sha256);
  assert.equal((await stat(path)).nlink, 2);
});

test("--prompt-file: UTF-8 válido y no vacío", async () => {
  await writeFile(join(dir, "p.txt"), "haz una tarjeta ñ");
  assert.equal(await readPromptFile(join(dir, "p.txt")), "haz una tarjeta ñ");
  await writeFile(join(dir, "bad.txt"), Buffer.from([0xff, 0xfe, 0x00]));
  await assert.rejects(readPromptFile(join(dir, "bad.txt")), isCode("usage", /UTF-8/));
  await writeFile(join(dir, "blank.txt"), "  \n");
  await assert.rejects(readPromptFile(join(dir, "blank.txt")), isCode("usage", /vacío/));
});
