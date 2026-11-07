import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TIMEOUT_S, formatOfPath, parseArgs } from "../../../src/server/cli/args.ts";
import { CliError, EXIT } from "../../../src/server/cli/errors.ts";

const run = (...argv: string[]) => {
  const r = parseArgs(argv);
  assert.equal(r.kind, "run");
  return (r as Extract<typeof r, { kind: "run" }>).options;
};
const usageError = (argv: string[], match: RegExp) => {
  assert.throws(
    () => parseArgs(argv),
    (e: unknown) => e instanceof CliError && e.code === "usage" && e.exitCode === EXIT.usage && match.test(e.message),
    `debería rechazar: ${argv.join(" ")}`,
  );
};

test("contrato principal: -i -o -p y valores por defecto", () => {
  const o = run("-i", "in.jav", "-o", "out.jav", "-p", "haz una tarjeta");
  assert.equal(o.input, "in.jav");
  assert.equal(o.output, "out.jav");
  assert.equal(o.prompt, "haz una tarjeta");
  assert.equal(o.timeoutMs, DEFAULT_TIMEOUT_S * 1000);
  assert.equal(o.force, false);
  assert.equal(o.json, false);
  assert.equal(o.browser, true);
  assert.equal(o.provider, undefined);
});

test("solo imagen: el formato sale de la extensión y --format debe coincidir", () => {
  assert.equal(run("-i", "a.jav", "--image", "x.PNG").format, "png");
  assert.equal(run("-i", "a.jav", "--image", "x.jpg").format, "jpeg");
  assert.equal(run("-i", "a.jav", "--image", "x.webp").format, "webp");
  assert.equal(run("-i", "a.jav", "--image", "x.pdf").format, "pdf");
  assert.equal(run("-i", "a.jav", "--image", "x.bin", "--format", "jpg").format, "jpeg");
  usageError(["-i", "a.jav", "--image", "x.png", "--format", "pdf"], /no coincide/);
  usageError(["-i", "a.jav", "--image", "x.gif"], /extensión no admitida/);
  usageError(["-i", "a.jav", "--format", "png", "-o", "o.jav"], /--format necesita --image/);
  assert.equal(formatOfPath("noext"), null);
});

test("--opción=valor, --json, --force y timeout", () => {
  const o = run("--input=a.jav", "--image=b.png", "--scale=2", "--json", "-f", "--timeout=30", "--node", "card");
  assert.equal(o.scale, 2);
  assert.equal(o.json, true);
  assert.equal(o.force, true);
  assert.equal(o.timeoutMs, 30_000);
  assert.equal(o.node, "card");
});

test("help y version ganan a todo", () => {
  assert.deepEqual(parseArgs(["-i", "x", "--help"]), { kind: "help" });
  assert.deepEqual(parseArgs(["--version"]), { kind: "version" });
});

test("matriz de errores de uso (código 2)", () => {
  usageError([], /falta -i/);
  usageError(["-o", "o.jav"], /falta -i/);
  usageError(["-i", "a.jav"], /no hay nada que hacer/);
  usageError(["-i", "a.jav", "-p", "x"], /falta -o/);
  usageError(["-i", "a.jav", "-o", "o.png"], /terminar en \.jav/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "   "], /vacío/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "a", "--prompt-file", "f"], /no los dos/);
  usageError(["-i", "a.jav", "-i", "b.jav", "-o", "o.jav"], /más de una vez/);
  usageError(["-i", "-o", "o.jav"], /necesita un valor/);
  usageError(["-i", "a.jav", "-o"], /necesita un valor/);
  usageError(["-i", "a.jav", "-o", "o.jav", "--bogus"], /opción desconocida/);
  usageError(["-i", "a.jav", "-o", "o.jav", "extra"], /argumento inesperado/);
  usageError(["-i", "a.jav", "-o", "o.jav", "--provider", "claude"], /necesita -p/);
  usageError(["-i", "a.jav", "-o", "o.jav", "--require-change"], /necesita -p/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--provider", "gemini"], /claude, codex o api/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--effort", "max"], /low, medium o high/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--provider", "api", "--effort", "low"], /no aplica/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--provider", "codex", "--max-budget-usd", "1"], /solo vale con --provider claude/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--providers-file", "f.json"], /solo vale con --provider api/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "x", "--provider", "api", "--model", "gpt"], /perfil p-/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-t", "1"], /entre 5 y 7200/);
  usageError(["-i", "a.jav", "-o", "o.jav", "-t", "abc"], /entre 5 y 7200/);
  usageError(["-i", "a.jav", "--image", "x.png", "--scale", "9"], /entre 0.25 y 3/);
  usageError(["-i", "a.jav", "-o", "o.jav", "--scale", "2"], /--scale necesita --image/);
  usageError(["-i", "a.jav", "--image", "x.png", "--no-browser"], /no admite --image/);
  usageError(["-i", "a.jav", "-o", "x.jav", "--image", "x.jav", "--format", "png"], /mismo archivo/);
  usageError(["-i", "a\0.jav", "-o", "o.jav"], /ruta no válida/);
  usageError(["-i", "a.jav", "--image", "x.png", "--node", "a b"], /id no válido/);
});

test("-p - (stdin) se admite y otros valores con guion se rechazan", () => {
  assert.equal(run("-i", "a.jav", "-o", "o.jav", "-p", "-").prompt, "-");
  usageError(["-i", "a.jav", "-o", "o.jav", "-p", "--json"], /necesita un valor/);
});

test("api con perfil explícito y presupuesto de Claude", () => {
  const o = run("-i", "a.jav", "-o", "o.jav", "-p", "x", "--provider", "api", "--model", "p-abcdefghij", "--providers-file", "f.json");
  assert.equal(o.model, "p-abcdefghij");
  assert.equal(o.providersFile, "f.json");
  assert.equal(run("-i", "a.jav", "-o", "o.jav", "-p", "x", "--max-budget-usd", "0.5").budgetUsd, 0.5);
});
