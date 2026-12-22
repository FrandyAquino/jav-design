import assert from "node:assert/strict";
import { test } from "node:test";
import { auditFindings } from "../../../scripts/ci/dependencies.ts";

const lock = (version: string) => JSON.stringify({ packages: { "": {}, "node_modules/a": { version } } });
const report = (source: number, severity = "high") => ({
  auditReportVersion: 2,
  vulnerabilities: {
    a: { via: [{ severity, source }], nodes: ["node_modules/a"] },
    consumer: { via: ["a"], nodes: ["node_modules/consumer"] },
  },
});

test("un aviso reemplazado por otro o en una versión distinta también es nuevo", () => {
  const previous = auditFindings(report(1), lock("1"));
  assert.equal(previous.size, 1);
  assert.deepEqual(auditFindings(report(1), lock("1")), previous);
  assert.notDeepEqual(auditFindings(report(2), lock("1")), previous);
  assert.notDeepEqual(auditFindings(report(1), lock("2")), previous);
  assert.equal(auditFindings(report(3, "critical"), lock("1")).size, 1);
  assert.equal(auditFindings(report(4, "moderate"), lock("1")).size, 0);
});

test("un error del registro o un aviso incompleto no pasan como auditoría limpia", () => {
  const base = lock("1");
  const empty = { auditReportVersion: 2, vulnerabilities: {} };
  assert.equal(auditFindings(empty, base).size, 0);
  assert.throws(() => auditFindings({ ...empty, error: "red" }, base));
  assert.throws(() => auditFindings({ ...empty, vulnerabilities: { a: {} } }, base));
  assert.throws(() => auditFindings(report(1), '{"packages":{"":{}}}'));
  assert.throws(() => auditFindings({ ...empty, vulnerabilities: { b: { via: ["missing"], nodes: ["b"] } } }, base));
});
