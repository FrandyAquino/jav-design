import { PIXEL_PAIRS, ROUND_TRIP_STAGES, type PixelPair } from "./roundTripEvidence.ts";

export const VISUAL_REPETITIONS = 5;
export const MAX_REGION_SPREAD = 0.5;
export const LIVE_CASES = ["estado-vivo", "dialogo", "tabla", "imagen-8mib", "imagen-3mib"] as const;
export const LIVE_ITERATIONS = 20;

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const allObjects = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const sha256 = (value: unknown) => typeof value === "string" && /^[\da-f]{64}$/.test(value);
const empty = (value: unknown) => Array.isArray(value) && value.length === 0;

export function nativeReleaseFailures(report: Record<string, unknown>, expectedBuild: string, kind: string, fixturesSha256: string): string[] {
  const failures: string[] = [];
  const metrics = object(report.metrics);
  const provenance = object(report.provenance);
  const manifest = object(object(provenance.build).manifest);
  if (report.fatal !== null || report.failed !== 0 || !empty(report.errors) || !allObjects(report.checks).length)
    failures.push("Comprobaciones nativas fallidas o ausentes");
  if (manifest.buildId !== expectedBuild || object(metrics.runtimeIdentity).buildId !== expectedBuild ||
      provenance.fixturesSha256 !== fixturesSha256 || !sha256(provenance.fontSha256) || !sha256(provenance.electronBinarySha256) ||
      !nonempty(metrics.appBrowser) || !nonempty(report.electron))
    failures.push("Identidad de fuentes, build o runtime incompleta");
  if (kind === "native") {
    if (!report.probe || !finite(metrics.openMs) || !finite(metrics.navigateToStateMs) || object(metrics.viewRectToResize).n !== 20)
      failures.push("Falta la sonda, la captura visible o la medida nativa de la vista");
  } else if (kind === "inspector") {
    const data = object(metrics.inspector);
    const rotated = object(data.rotatedGeometry);
    const bitmap = object(data.bitmap);
    if (data.keyboardExactPath !== true || data.frameHostInvalidated !== true || data.browseLink !== true ||
        data.staleRejected !== true || data.replacedAncestorRejected !== true ||
        String(data.exactVector) !== "14,14" || String(data.previewScales) !== "0.5,0.75,fit" || data.fitWidth !== 768 ||
        !finite(data.fitScale) || data.fitScale <= 0 || data.fitScale >= 1 || !finite(data.dpr) ||
        bitmap.w !== Math.round(14 * data.dpr) || bitmap.h !== Math.round(14 * data.dpr) ||
        !finite(rotated.width) || !finite(rotated.height) || !finite(rotated.visualWidth) ||
        !finite(rotated.importedWidth) || !finite(rotated.importedHeight) || Math.abs(rotated.width - rotated.visualWidth) <= 1 ||
        Math.abs(rotated.width - rotated.importedWidth) > 2 || Math.abs(rotated.height - rotated.importedHeight) > 2)
      failures.push("Inspección, teclado, navegación de marco o reemplazo sin acreditar");
  } else if (kind === "navigation") {
    const data = object(metrics.navigation);
    if (data.precommitSameUrlReload !== true || data.precommitRouteChange !== true || data.precommitCancel !== true || data.receiptRecoveredAfterReconnect !== true ||
        data.stopped !== true || data.retried !== true || data.hydratedWithOpenStream !== true ||
        data.canceled !== true || data.mainStatus !== 404 || data.staleInsertions !== 0 || data.insertedRoots !== 1 || !finite(data.partialFailures) || data.partialFailures < 1)
      failures.push("Navegación, cancelación, reintento y recibo sin acreditar");
  } else if (kind === "full-page") {
    const ui = object(metrics.fullPageDecisionUI);
    const finitePages = allObjects(metrics.fullPage).map(page => page.scroller);
    const partial = allObjects(metrics.fullPagePartial);
    const devices = partial.map(page => page.device);
    for (const page of partial) {
      const lazy = object(page.lazyFast), prepared = object(page.lazyPrepared), canceled = object(page.canceled);
      const virtual = object(page.virtual), infinite = object(page.infinite), panes = object(page.panes);
      const reasons = (sample: Record<string, unknown>) => String(object(sample.coverage).reasons);
      if (lazy.width !== (page.device === "desktop" ? 1440 : 390) || !finite(lazy.rootHeight) ||
          !finite(prepared.maxScroll) || prepared.maxScroll <= 0 || !Array.isArray(canceled.scroll) ||
          !Array.isArray(virtual.importedRows) || !virtual.importedRows.length || !reasons(virtual).includes("virtual") ||
          !reasons(infinite).includes("end") || !finite(infinite.growth) || infinite.growth <= 0 ||
          !Array.isArray(panes.choices) || panes.choices.length !== 2) {
        failures.push(`Cobertura parcial, restauración o dimensiones incompletas: ${String(page.device)}`);
      }
    }
    if (finitePages.join() !== "document,main,body" || devices.join() !== "desktop,mobile" ||
        ui.accepted !== true || ui.nativeEscape !== true || ui.canceled !== true)
      failures.push("Proyección finita/parcial o controles de la barra sin acreditar");
  } else {
    const checkpoints = object(report.checkpoints);
    const comparisons = object(report.comparisons);
    for (const stage of ROUND_TRIP_STAGES) if (!checkpoints[stage]) failures.push(`Falta el checkpoint ${stage}`);
    for (const pair of Object.keys(PIXEL_PAIRS) as PixelPair[]) {
      const diff = object(comparisons[pair]);
      const expected = kind === "page" ? 6 : 4;
      if (!empty(diff.failures) || !finite(diff.score) || diff.tolerance !== 16 || diff.sizeMismatch !== false ||
          allObjects(diff.regions).length !== expected || !finite(diff.pixels) || diff.pixels <= 0 || !finite(diff.different))
        failures.push(`Comparación incompleta o fallida: ${pair}`);
    }
    const site = object(checkpoints.download);
    const before = object(checkpoints["canvas-before"]);
    const edited = object(checkpoints["canvas-edited"]);
    const offline = object(checkpoints.offline);
    const source = object(checkpoints.source);
    const closure = object(offline.closure);
    const undo = object(checkpoints.undo);
    if (!nonempty(site.revision) || site.revision !== site.requestedRevision || site.revision === before.revision ||
        site.revision !== edited.revision || site.node !== edited.rootId || site.node !== before.rootId ||
        site.docId !== edited.docId || site.docId !== before.docId || site.status !== 200 ||
        !sha256(object(site.artifact).sha256) || object(site.artifact).sha256 !== object(offline.artifact).sha256 ||
        !sha256(offline.profile) || offline.profileRemoved !== true || closure.appExited !== true || closure.serverExited !== true ||
        String(closure.portsClosedBeforeOpen) !== "4910,4912,4913" || !empty(offline.remote) || offline.dpr !== 1 ||
        String(offline.viewport) !== `${source.width},${source.height}` || source.colorProfile !== "sRGB" || offline.colorProfile !== "sRGB" ||
        source.scale !== 1 || object(before.png).scale !== 1 || object(edited.png).scale !== 1 ||
        !nonempty(object(offline.browser).product) || undo.insertionUndoSteps !== 1 ||
        !nonempty(undo.afterEditUndo) || !nonempty(undo.afterInsertionUndo) || undo.afterEditUndo === undo.afterInsertionUndo ||
        !Array.isArray(undo.rootsRestored) || undo.rootsRestored.includes(edited.rootId) || !empty(undo.fontsRestored))
      failures.push("Revisión, archivo, reapertura fría o deshacer sin acreditar");
    const missing = object(site.missingFont);
    if (kind === "card" && (missing.status !== 400 || missing.fileCreated !== false))
      failures.push("Falta la prueba negativa de la fuente fuera de caché");
  }
  return failures;
}

export function repeatedVisualEvidence(reports: readonly Record<string, unknown>[]) {
  const failures: string[] = [];
  const measures: Record<string, { min: number; max: number; n: number }> = {};
  const identities = new Set<string>();
  const profiles = new Set<unknown>();
  if (reports.length !== VISUAL_REPETITIONS) failures.push(`Muestras visuales ${reports.length}/${VISUAL_REPETITIONS}`);
  for (const report of reports) {
    const checkpoints = object(report.checkpoints);
    const source = object(checkpoints.source);
    const offline = object(checkpoints.offline);
    profiles.add(offline.profile);
    identities.add(JSON.stringify([report.electron, object(report.metrics).appBrowser, object(report.provenance).electronBinarySha256,
      object(report.provenance).fontSha256, source.width, source.height, source.dpr, source.colorProfile, source.scale,
      object(offline.browser).product, offline.chromePath, offline.dpr, offline.viewport]));
  }
  if (profiles.size !== reports.length || [...profiles].some(profile => !sha256(profile))) failures.push("Los perfiles fríos deben ser observables y distintos");
  if (identities.size !== 1) failures.push("Las muestras cambiaron de viewport, DPR, renderer, perfil de color o fuente");
  for (const pair of Object.keys(PIXEL_PAIRS) as PixelPair[]) {
    const samples = new Map<string, number[]>();
    for (const report of reports) {
      const diff = object(object(report.comparisons)[pair]);
      for (const { name, score } of [{ name: "total", score: diff.score }, ...allObjects(diff.regions)]) {
        if (!nonempty(name) || !finite(score)) continue;
        const scores = samples.get(name) ?? [];
        scores.push(score);
        samples.set(name, scores);
      }
    }
    for (const [region, scores] of samples) {
      const min = Math.min(...scores), max = Math.max(...scores);
      const label = `${pair}/${region}`;
      measures[label] = { min, max, n: scores.length };
      if (scores.length !== VISUAL_REPETITIONS || max - min > MAX_REGION_SPREAD)
        failures.push(`${label}: ${scores.length} muestras, variación ${(max - min).toFixed(3)} pp`);
    }
    if (!samples.size) failures.push(`Sin puntuaciones: ${pair}`);
  }
  return { measurements: measures, failures };
}

export function liveReleaseFailures(report: Record<string, unknown>): string[] {
  const cases = allObjects(report.cases);
  if (!empty(report.integrity) || !empty(report.thresholds) || cases.length !== LIVE_CASES.length ||
      object(report.environment).informationalBudgets !== false || !report.c6 || !report.session)
    return ["Integridad, umbrales o controles de captura en vivo incompletos"];
  return LIVE_CASES.flatMap(name => {
    const actual = cases.find(row => row.case === name);
    const metrics = [object(actual?.ghostMs), object(actual?.doneMs), object(actual?.blockMaxGapMs)];
    return actual?.iterations === LIVE_ITERATIONS && actual.firstTake &&
      metrics.every(m => m.n === LIVE_ITERATIONS && finite(m.p50) && finite(m.p95)) ? [] : [`${name}: faltan 20 medidas en caliente y la primera toma`];
  });
}

export function benchmarkReleaseFailures(report: Record<string, unknown>, rows: readonly number[], iterations: number, warmup: number): string[] {
  const results = allObjects(report.results);
  const config = object(report.config);
  const modes = ["v1", "v2", "auto"];
  const failures: string[] = [];
  if (results.length !== rows.length * modes.length || config.interrupted !== false || config.iterations !== iterations || config.warmup !== warmup)
    failures.push("Banco de extracción: faltan casos o la corrida se interrumpió");
  for (const count of rows) for (const mode of modes) {
    const label = `tabla@${count} · ${mode}`;
    const matches = results.filter(row => row.case === `tabla@${count}` && row.extractor === mode);
    const [row] = matches;
    if (matches.length !== 1 || !row || object(row.requests).onlyLoopback !== true || !Array.isArray(row.failures)) {
      failures.push(`${label}: muestra ausente, duplicada o fuera de loopback`);
      continue;
    }
    const total = object(row.totalMs);
    const extract = object(row.extract);
    if (count === 10000 && mode === "v2") {
      const refused = allObjects(row.failures);
      const expected = Array.from({ length: iterations + warmup }, (_, index) => index - warmup);
      const actual = refused.map(item => item.iteration).sort((a, b) => Number(a) - Number(b));
      if (total.n !== 0 || refused.some(item => item.code !== "tooComplex") || actual.join() !== expected.join())
        failures.push(`${label}: la extracción forzada debe rechazar cada muestra con tooComplex`);
      continue;
    }
    const plannedFallback = mode === "auto" && (count === 2000 ? "preferV1" : count === 10000 ? "tooManyElements" : null);
    const expectedExtractor = mode === "auto" ? (plannedFallback ? "v1" : "v2") : mode;
    const produced = object(extract.produced);
    const fallbacks = object(extract.fallbacks);
    if (!empty(row.failures) || total.n !== iterations || !finite(total.p50) || !finite(total.p95) || produced[expectedExtractor] !== iterations ||
        Object.keys(produced).length !== 1 || (plannedFallback ? fallbacks[plannedFallback] !== iterations : Object.keys(fallbacks).length !== 0))
      failures.push(`${label}: muestra exitosa o reserva esperada sin acreditar`);
  }
  return failures;
}
