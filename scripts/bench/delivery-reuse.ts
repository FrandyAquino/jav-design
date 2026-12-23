import assert from "node:assert/strict";
import { APPROVED, AUDIT, deliveryFixture, SHOT } from "../../tests/helpers/deliveryReuse.ts";
import { environment, summarize } from "./stats.ts";

const iterations = Number(process.argv[2] ?? 32);
if (!Number.isSafeInteger(iterations) || iterations < 20) throw new Error("Usa al menos 20 repeticiones por escenario.");
const scenarios = [
  { name: "vigente/control", changed: false, reuse: false },
  { name: "vigente/reuso", changed: false, reuse: true },
  { name: "cambio/control", changed: true, reuse: false },
  { name: "cambio/reuso", changed: true, reuse: true },
] as const;
const fixture = await deliveryFixture({ rasterSize: 390 });
const reports = scenarios.map(() => ({ verificationMs: [] as number[], verdictMs: [] as number[],
  renders: 0, audits: 0, logicalScreenshots: 0, logicalAudits: 0 }));
let threadId: string | undefined;

try {
  // Tres pares de calentamiento, seguidos de las muestras. Alternar el orden reduce sesgos de calentamiento y GC.
  for (let i = -3; i < iterations; i++) for (let j = 0; j < scenarios.length; j++) {
    const index = (j + i + scenarios.length) % scenarios.length;
    const { changed, reuse } = scenarios[index]!;
    const target = reuse ? fixture.rpc : fixture.control;
    await fixture.edit("Tú", "hero", 390);
    await fixture.edit("Tú", "other", 390);
    const physicalBefore = { ...fixture.state.physical };
    const logicalBefore = fixture.reads.length;
    const start = performance.now();
    const designer = await fixture.begin({ threadId });
    threadId = designer.thread.id;
    await fixture.edit(designer.agent, "hero", 391);
    const startedDesignReads = performance.now();
    const png = await fixture.read(designer, "screenshot", SHOT, target);
    const audit = await fixture.read(designer, "auditDesign", AUDIT, target);
    const designerMs = performance.now() - startedDesignReads;
    if (changed) await fixture.edit("Tú", "other", 391);
    const critic = await fixture.finish(designer);
    assert.equal(critic.role, "critic");
    const startedCriticReads = performance.now();
    const criticPng = await fixture.read(critic, "screenshot", SHOT, target);
    const criticAudit = await fixture.read(critic, "auditDesign", AUDIT, target);
    const criticMs = performance.now() - startedCriticReads;
    await fixture.finish(critic, APPROVED);
    const verdictMs = performance.now() - start;
    assert.equal(critic.thread.items.at(-1)?.text, "El Crítico aprobó el diseño");
    if (!changed) {
      assert.deepEqual(criticPng, png);
      assert.deepEqual(criticAudit, audit);
    }
    const renders = fixture.state.physical.screenshot - physicalBefore.screenshot;
    const audits = fixture.state.physical.auditDesign - physicalBefore.auditDesign;
    const logical = fixture.reads.slice(logicalBefore);
    const logicalScreenshots = logical.filter(read => read.ok && read.kind === "screenshot").length;
    const logicalAudits = logical.filter(read => read.ok && read.kind === "audit").length;
    assert.equal(logicalScreenshots, 2);
    assert.equal(logicalAudits, 2);
    assert.equal(renders, reuse && !changed ? 1 : 2);
    assert.equal(audits, renders);
    if (i < 0) continue;
    const report = reports[index]!;
    report.verificationMs.push(designerMs + criticMs);
    report.verdictMs.push(verdictMs);
    report.renders += renders;
    report.audits += audits;
    report.logicalScreenshots += logicalScreenshots;
    report.logicalAudits += logicalAudits;
  }
} finally { await fixture.close(); }

console.log(JSON.stringify({
  environment: environment(), iterations, warmupPerScenario: 3,
  renderer: "Raster RGB de 780×780 y codificación PNG con zlib; runner y auditor reales, CLI y bridge simulados",
  results: reports.map(({ verificationMs, verdictMs, ...counts }, i) => ({
    scenario: scenarios[i]!.name, ...counts,
    verificationMs: summarize(verificationMs), verdictMs: summarize(verdictMs),
  })),
}, null, 2));
