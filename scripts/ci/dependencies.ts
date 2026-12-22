import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Comparamos avisos concretos, no el total. Arreglar uno no da permiso para introducir otro.
export function auditFindings(report: unknown, lock: string): Set<string> {
  const { packages } = JSON.parse(lock) as { packages: Record<string, { version: string }> };
  const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  assert(record(packages) && record(packages[""]), "Falta el inventario del lockfile");
  assert(record(report) && !report.error && report.auditReportVersion === 2 && record(report.vulnerabilities), "npm audit no devolvió un informe válido");
  const found = new Set<string>();
  for (const [name, issue] of Object.entries(report.vulnerabilities)) {
    assert(record(issue) && Array.isArray(issue.via) && issue.via.length && Array.isArray(issue.nodes) && issue.nodes.length, "Aviso incompleto");
    const nodes: unknown[] = issue.nodes;
    const causes: unknown[] = issue.via;
    for (const via of causes) {
      // Los nombres de paquetes apuntan a otro registro del mismo informe.
      if (typeof via === "string") {
        assert(Object.hasOwn(report.vulnerabilities, via), "Falta un aviso transitivo");
        continue;
      }
      assert(record(via) && Number.isSafeInteger(via.source) && typeof via.severity === "string", "Aviso inválido");
      if (via.severity !== "high" && via.severity !== "critical") continue;
      for (const path of nodes) {
        assert(typeof path === "string" && typeof packages[path]?.version === "string", "Dependencia ausente en el lockfile");
        found.add(JSON.stringify([name, packages[path].version, path, via.severity, via.source]));
      }
    }
  }
  return found;
}

function audit(manifest: string, lock: string): Set<string> {
  // No ejecutar scripts del PR ni leer su .npmrc en este trabajo.
  const cwd = mkdtempSync(join(tmpdir(), "jav-audit-"));
  try {
    writeFileSync(join(cwd, "package.json"), manifest);
    writeFileSync(join(cwd, "package-lock.json"), lock);
    const result = spawnSync("npm", ["audit", "--package-lock-only", "--ignore-scripts", "--json", "--fetch-retries=1", "--registry=https://registry.npmjs.org"], {
      cwd, encoding: "utf8", timeout: 90_000, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    assert(result.status === 0 || result.status === 1, "No se pudo ejecutar npm audit");
    return auditFindings(JSON.parse(result.stdout), lock);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const base = process.argv[2];
  assert.match(base, /^[0-9a-f]{40}$/);
  const readBase = (file: string) => execFileSync("git", ["show", `${base}:${file}`], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  for (const dir of [".", "extension"]) {
    const manifest = join(dir, "package.json"), lockfile = join(dir, "package-lock.json");
    const previous = readBase(manifest), previousLock = readBase(lockfile);
    const current = readFileSync(manifest, "utf8"), lock = readFileSync(lockfile, "utf8");
    const known = audit(previous, previousLock);
    const findings = current === previous && lock === previousLock ? known : audit(current, lock);
    const added = [...findings].filter(issue => !known.has(issue));
    console.log(`${lockfile} — avisos altos o críticos por instalación en la base ${known.size}, en el cambio ${findings.size}, nuevos ${added.length}`);
    for (const issue of added) console.error("Aviso nuevo", issue);
    if (added.length) process.exitCode = 1;
  }
}
