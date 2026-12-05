// Medida sin aplanar (spec 066 · F3-T8): los ganchos solo cambian la línea que decide el aplanado y fallan en voz alta si
// no la encuentran; con ellos, el hilo real del decodificador deja los envoltorios. Sin navegador ni red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { createDecoderPool, type DecoderPool } from "../../../src/server/web/decoderPool.ts";
import { simplifyWebTree } from "../../../src/core/web/webSimplify.ts";
import { parseWebTree, WEB_LIMITS, type WebNode, type WebTree } from "../../../src/core/web/webTree.ts";
import { noSimplifyPool } from "../../../scripts/web-capture/runner.ts";
import { isSimplifyTarget, load, NO_SIMPLIFY_TARGET, NoSimplifyPatchError, patchSimplifySource } from "../../../scripts/web-capture/noSimplifyHooks.ts";

const ROOT = join(import.meta.dirname, "../../..");
const DECODE = join(ROOT, NO_SIMPLIFY_TARGET);
const source = readFileSync(DECODE, "utf8");

test("patchSimplifySource: cambia exactamente la expresión de `simplifies` en snapshotDecode.ts", () => {
  const out = patchSimplifySource(source);
  assert.doesNotMatch(out, /opts\.simplify\s*!==\s*false/);
  assert.match(out, /const simplifies = \(opts: DecodeOptions\): boolean => false;/);
  assert.equal(out.length, source.length - "opts.simplify !== false".length + "false".length);
});

test("patchSimplifySource: sin la expresión o con dos, falla (nunca mide en silencio un árbol aplanado)", () => {
  assert.throws(() => patchSimplifySource("const x = 1;"), NoSimplifyPatchError);
  assert.throws(() => patchSimplifySource("a(opts.simplify !== false); b(opts.simplify !== false);"), NoSimplifyPatchError);
});

test("load: solo toca snapshotDecode.ts (texto o bytes) y deja pasar lo demás", async () => {
  const target = pathToFileURL(DECODE).href;
  assert.ok(isSimplifyTarget(target));
  assert.ok(isSimplifyTarget(`${target}?tsx-namespace=1`));
  assert.equal(isSimplifyTarget(pathToFileURL(join(ROOT, "src/core/web/webSimplify.ts")).href), false);
  assert.equal(isSimplifyTarget("no es una url"), false);

  const other = { format: "module", source: "opts.simplify !== false" };
  assert.equal(await load("file:///x/otro.ts", {}, () => other), other);
  const asText = await load(target, {}, () => ({ format: "module", source }));
  assert.doesNotMatch(String(asText.source), /opts\.simplify\s*!==\s*false/);
  const asBytes = await load(target, {}, () => ({ format: "module", source: new TextEncoder().encode(source) }));
  assert.equal(asBytes.source, asText.source);
  await assert.rejects(load(target, {}, () => ({ format: "module", source: null })), NoSimplifyPatchError);
});

/** Decodifica una grabación de la fase 1 en el hilo real del pool. */
async function decodeWith(pool: DecoderPool, name: string): Promise<WebTree> {
  const r = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/web-capture/snapshots", `${name}.json`), "utf8")) as {
    snapshot: unknown;
    helper: unknown;
    meta: { viewport: { w: number; h: number } };
  };
  const job = pool.start();
  try {
    assert.equal(await job.ready, true, "el hilo arranca");
    await job.plan(new TextEncoder().encode(JSON.stringify(r.snapshot)), { viewport: r.meta.viewport, maxPageHeight: WEB_LIMITS.maxPageHeight });
    return parseWebTree(await job.tree(JSON.stringify(r.helper ?? null)));
  } finally {
    await job.close();
  }
}

const count = (n: WebNode): number => 1 + (n.k === "box" ? n.children.reduce((s, c) => s + count(c), 0) : 0);

test("noSimplifyPool: el hilo real decodifica sin aplanar (estado-vivo: un envoltorio más) y el de siempre aplana", { timeout: 60_000 }, async () => {
  const on = await decodeWith(createDecoderPool(), "estado-vivo");
  const off = await decodeWith(noSimplifyPool(), "estado-vivo");
  assert.equal(simplifyWebTree(on).flattened, 0, "con aplanado no queda nada por aplanar");
  const pending = simplifyWebTree(off).flattened;
  assert.ok(pending > 0, "sin aplanar quedan envoltorios");
  assert.equal(count(off.root) - count(on.root), pending);
});
