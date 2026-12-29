import assert from "node:assert/strict";
import { test } from "node:test";
import { installOptions, installPlan, receiptProblem, runningInstalled } from "../../scripts/desktopInstall.ts";

test("desktop:install exige nombrar el canal, también producción", () => {
  assert.throws(() => installOptions([]), /--channel/);
  assert.throws(() => installOptions(["--dest", "/tmp/x"]), /--channel/);
  assert.deepEqual(installOptions(["--channel", "nightly"]), { channel: "nightly", dest: "/Applications", help: false });
  assert.deepEqual(installOptions(["--channel", "production", "--dest", "/tmp/apps/"]), { channel: "production", dest: "/tmp/apps", help: false });
  assert.throws(() => installOptions(["--channel", "nightly", "--dest", "relativa"]));
  assert.throws(() => installOptions(["--channel", "nightly", "--force"]));
});

test("el plan solo nombra la app de su canal", () => {
  const n = installPlan("nightly", "/Applications", "1");
  assert.equal(n.target, "/Applications/Jav Design Nightly.app");
  assert.equal(n.staging, "/Applications/.Jav Design Nightly.app.installing-1");
  assert.equal(n.previous, "/Applications/.Jav Design Nightly.app.previous-1");
  assert.equal(installPlan("production", "/Applications", "1").target, "/Applications/Jav Design.app");
});

test("la app del otro canal abierta no bloquea; la del mismo sí", () => {
  const rows = [
    { pid: 1, parent: 0, started: "", command: "/Applications/Jav Design.app/Contents/MacOS/Jav Design" },
    { pid: 2, parent: 0, started: "", command: "/Applications/Jav Design Nightly.app/Contents/MacOS/Jav Design Nightly" },
  ];
  assert.deepEqual(runningInstalled(rows, "/Applications/Jav Design Nightly.app").map((r) => r.pid), [2]);
  assert.deepEqual(runningInstalled(rows, "/Applications/Jav Design.app").map((r) => r.pid), [1]);
});

test("el recibo debe ser del canal, del artefacto y con firma nativa", () => {
  const expected = { channel: "nightly" as const, artifact: "/r/a.app", buildId: "b", artifactHash: "h" };
  const ok = { channel: "nightly", artifact: "/r/a.app", buildId: "b", artifactHash: "h", signingVerified: true, cross: false, os: "mac" };
  assert.equal(receiptProblem(ok, expected), null);
  assert.match(receiptProblem({ ...ok, channel: undefined }, expected)!, /production/);
  assert.ok(receiptProblem({ ...ok, artifactHash: "x" }, expected));
  assert.ok(receiptProblem({ ...ok, signingVerified: false }, expected));
  assert.ok(receiptProblem({ ...ok, cross: true }, expected));
  assert.ok(receiptProblem({ ...ok, buildId: "c" }, expected));
});
