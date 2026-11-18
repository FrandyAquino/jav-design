import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { syncTokensCli } from "../../scripts/sync-tokens.ts";
import { blankDocument } from '../../src/core/library/starter.ts';

test('CLI informa normalizaciones e imports ignorados al validar y escribir',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-token-warnings-'));
  try {
    const document=join(dir,'design.jav'),tokens=join(dir,'globals.css'),out=join(dir,'out.jav');
    await writeFile(document,JSON.stringify(blankDocument('Avisos')));
    await writeFile(tokens,'@import "other.css";\n:root { --gap: 8px; }');
    const args=['--direction','import','--document',document,'--format','css','--tokens',tokens];
    for(const tail of [[],['--out',out]]) {
      const result=await syncTokensCli([...args,...tail]);
      assert.match(result,/px/);assert.match(result,/@import/);
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('CLI rechaza reemplazar la entrada mediante un alias de directorio',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-token-alias-'));
  const alias=`${dir}-alias`;
  try {
    await symlink(dir,alias,'dir');
    const document=join(dir,'design.jav'),tokens=join(dir,'tokens.css');
    const source=JSON.stringify(blankDocument('No reemplazar'));
    await writeFile(document,source);await writeFile(tokens,':root { --gap: 8; }');
    await assert.rejects(syncTokensCli(['--direction','export','--document',document,'--format','css','--out',join(alias,'design.jav'),'--overwrite']),/no puede reemplazar/);
    assert.equal(await readFile(document,'utf8'),source);
    await assert.rejects(syncTokensCli(['--direction','import','--document',document,'--format','css','--tokens',tokens,'--out',join(alias,'tokens.css'),'--overwrite']),/no puede reemplazar/);
    assert.equal(await readFile(tokens,'utf8'),':root { --gap: 8; }');
  } finally {await rm(alias,{force:true});await rm(dir,{recursive:true,force:true});}
});

test("CLI intercambia con un repo temporal y exige sobrescritura explícita", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-tokens-test-"));
  try {
    const document = join(dir, "design.jav"), tokens = join(dir, "globals.css"), out = join(dir, "updated.jav");
    const doc = { format: "jav", version: 2, name: "Tokens", variables: { gap: { type: "number", value: 8 } }, pages: [{ id: "page", name: "Página", children: [] }], meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" } };
    await writeFile(document, JSON.stringify(doc));
    await syncTokensCli(["--direction", "export", "--document", document, "--format", "css", "--out", tokens]);
    assert.match(await readFile(tokens, "utf8"), /--gap: 8/);
    await assert.rejects(syncTokensCli(["--direction", "export", "--document", document, "--format", "css", "--out", tokens]), /ya existe/);
    await writeFile(tokens, (await readFile(tokens, "utf8")).replace("--gap: 8", "--gap: 24"));
    assert.match(await syncTokensCli(["--direction", "import", "--document", document, "--format", "css", "--tokens", tokens]), /sin escribir/);
    await syncTokensCli(["--direction", "import", "--document", document, "--format", "css", "--tokens", tokens, "--out", out]);
    assert.equal(JSON.parse(await readFile(out, "utf8")).variables.gap.value, 24);
    assert.equal(JSON.parse(await readFile(document, "utf8")).variables.gap.value, 8);
    const link = join(dir, "link.css");
    await symlink(tokens, link);
    await assert.rejects(syncTokensCli(["--direction", "export", "--document", document, "--format", "css", "--out", link, "--overwrite"]), /enlace/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
