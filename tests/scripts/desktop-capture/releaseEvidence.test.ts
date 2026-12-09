import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { captureBuildIdentity, verifiedCaptureBuild } from "../../../scripts/desktop-capture/buildEvidence.ts";
import { benchmarkReleaseFailures, nativeReleaseFailures, repeatedVisualEvidence, VISUAL_REPETITIONS } from "../../../scripts/desktop-capture/releaseReport.ts";
import { compareRoundTrip, pixelFailures, regionWitnessFailures } from "../../../scripts/desktop-capture/roundTripEvidence.ts";
import { hashTree, sourceIdentity } from "../../../scripts/desktopBuild.ts";
import { encodePng } from "../../../scripts/web-capture/png.ts";

test("el incumplimiento local conserva su máscara y no se pierde en la media global", async t => {
  const out = await mkdtemp(join(tmpdir(), "m6-pixels-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const data = new Uint8Array(20 * 20 * 4).fill(255);
  const png = () => encodePng({ width: 20, height: 20, data });
  await writeFile(join(out, "source.png"), png());
  data.set([0, 0, 0, 255]);
  await writeFile(join(out, "canvas-before.png"), png());
  const icon = { name: "icono", box: { x: 0, y: 0, width: 1, height: 1 } };
  const result = await compareRoundTrip(out, "sourceToCanvas", [icon], { icono: 95 });
  assert.equal(result.score, 99.75);
  assert.equal(result.different, 1);
  assert.equal(result.regions[0]?.different, 1);
  assert.deepEqual(result.failures, ["Región icono: 0 < 95"]);
  assert.ok((await readFile(join(out, result.diffFile))).length > 0);
  assert.match(pixelFailures(result, 95, { inexistente: 90 }).join(), /Región ausente/);
  await assert.rejects(compareRoundTrip(out, "editedToSite", [], {}), { code: "ENOENT" });
});

test("un agregado verde no acredita un recorrido nativo sin etapas, revisión y reapertura", () => {
  const failures = nativeReleaseFailures({ fatal: null, failed: 0, errors: [], checks: [{ ok: true }] }, "build", "card", "fixture");
  assert.ok(failures.includes("Falta el checkpoint offline"));
  assert.ok(failures.includes("Comparación incompleta o fallida: sourceToCanvas"));
  assert.ok(failures.includes("Revisión, archivo, reapertura fría o deshacer sin acreditar"));
});

test("cinco muestras completas y del mismo renderer son necesarias para evaluar variación", () => {
  const sample = (score: number, dpr = 2, profile = 99) => ({
    electron: "44",
    checkpoints: { source: { width: 539, height: 600, dpr }, offline: { dpr: 1, profile: profile.toString(16).padStart(64, "0"), browser: { product: "Chrome" } } },
    comparisons: { sourceToCanvas: { score, regions: [{ name: "icono", score }] }, editedToSite: { score: 99 } },
  });
  const stable = Array.from({ length: VISUAL_REPETITIONS }, (_, i) => sample(98, 2, i));
  assert.deepEqual(repeatedVisualEvidence(stable).failures, []);
  assert.match(repeatedVisualEvidence(stable.slice(1)).failures.join(), /Muestras visuales 4\/5/);
  assert.match(repeatedVisualEvidence([...stable.slice(1), sample(97)]).failures.join(), /sourceToCanvas\/icono: 5 muestras, variación 1/);
  assert.match(repeatedVisualEvidence([...stable.slice(1), sample(98, 1)]).failures.join(), /DPR/);
});

test("un manifiesto sin recibo de Vite o con dist modificado se rechaza", async t => {
  const root = await mkdtemp(join(tmpdir(), "m6-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const build = join(root, "build", "desktop");
  const dist = join(root, "dist");
  const src = join(root, "src");
  await Promise.all([mkdir(join(build, "server"), { recursive: true }), mkdir(dist), mkdir(src)]);
  await Promise.all([
    writeFile(join(src, "server.ts"), "export {};"),
    writeFile(join(dist, "index.html"), "<p>editor</p>"),
    writeFile(join(build, "main.cjs"), "main"),
    writeFile(join(build, "server", "server.mjs"), "server"),
  ]);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init");
  git("add", "src");
  git("-c", "user.name=M6", "-c", "user.email=m6@example.invalid", "commit", "-m", "fixture");
  const manifest = {
    schema: 1, buildId: "a".repeat(64), ...sourceIdentity(root),
    hashes: { editor: hashTree(dist), main: hashTree(join(build, "main.cjs")), server: hashTree(join(build, "server")) },
  };
  await writeFile(join(build, "build-identity.json"), JSON.stringify(manifest));
  assert.equal(captureBuildIdentity(root).manifest.buildId, manifest.buildId);
  assert.throws(() => verifiedCaptureBuild(root), /Falta el recibo/);
  await writeFile(join(build, "capture-build.json"), JSON.stringify(manifest));
  assert.equal(verifiedCaptureBuild(root).manifest.buildId, manifest.buildId);
  await writeFile(join(dist, "index.html"), "<p>editor antiguo</p>");
  assert.throws(() => verifiedCaptureBuild(root), /no coinciden con su manifiesto/);
  await writeFile(join(src, "server.ts"), "export const changed = true;");
  assert.throws(() => verifiedCaptureBuild(root), /otras fuentes/);
});

test("la negativa tooComplex solo se acepta con muestras completas y la reserva auto probada", () => {
  const config = { interrupted: false, iterations: 2, warmup: 1 };
  const totalMs = { n: 2, p50: 20, p95: 24 };
  const common = { case: "tabla@10000", requests: { onlyLoopback: true }, totalMs, failures: [] };
  const results = [
    { ...common, extractor: "v1", extract: { produced: { v1: 2 }, fallbacks: {} } },
    { ...common, extractor: "v2", totalMs: { n: 0 }, failures: [-1, 0, 1].map(iteration => ({ code: "tooComplex", iteration })) },
    { ...common, extractor: "auto", extract: { produced: { v1: 2 }, fallbacks: { tooManyElements: 2 } } },
  ];
  assert.deepEqual(benchmarkReleaseFailures({ config, results }, [10000], 2, 1), []);
  assert.match(benchmarkReleaseFailures({ config, results: results.slice(0, 2) }, [10000], 2, 1).join(), /auto: muestra ausente/);
  const refusal = { ...results[1], failures: [{ code: "timeout", iteration: -1 }] };
  assert.match(benchmarkReleaseFailures({ config, results: [results[0], refusal, results[2]] }, [10000], 2, 1).join(), /cada muestra con tooComplex/);
});

test("una caja de interés que pinta fuera de la muestra invalida la puntuación de esa región", () => {
  const icon = { name: "icono", box: { x: 4, y: 4, width: 15, height: 15 } };
  assert.deepEqual(regionWitnessFailures([icon], { icono: { x: 5, y: 5, width: 12, height: 12 } }, 100, 100), []);
  assert.match(regionWitnessFailures([icon], { icono: { x: 40, y: 40, width: 12, height: 12 } }, 100, 100).join(), /no cubre/);
  assert.match(regionWitnessFailures([icon], {}, 100, 100).join(), /Sin caja medida/);
});
