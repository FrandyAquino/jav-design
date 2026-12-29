// Punto de entrada de `jav` (Sprint 7 · R4). Contrato de salida:
//   --json → stdout lleva EXACTAMENTE un objeto JSON (una línea) con `ok`, `exitCode` y el resto del resultado;
//            todo diagnóstico va a stderr (o a ninguna parte con --quiet).
//   sin --json → resumen legible en stdout; diagnósticos en stderr.
// El código de salida es el de `errors.ts · EXIT`. SIGINT/SIGTERM limpian (Chrome, servidor, temporales) y salen
// con 130/143; una segunda señal fuerza la salida.
import { parseArgs, USAGE } from "./args.ts";
import { CliError, EXIT, errorText } from "./errors.ts";
import { type CliResult, runCli } from "./run.ts";

export const CLI_VERSION = "0.1.0";

export function renderHuman(r: CliResult): string {
  if (!r.ok) return `jav: error (${r.error?.code ?? "internal"}): ${r.error?.message ?? "desconocido"}`;
  const lines: string[] = [];
  if (r.agent) lines.push(`agente: ${r.agent.provider}${r.agent.model ? ` · ${r.agent.model}` : ""} · ${r.document?.changed ? "documento cambiado" : "sin cambios"}`);
  if (r.output) lines.push(`documento: ${r.output.path} (${r.output.bytes} bytes, sha256 ${r.output.sha256.slice(0, 16)}…)`);
  if (r.image) lines.push(`imagen: ${r.image.path} (${r.image.format}${r.image.width ? ` ${r.image.width}×${r.image.height}` : ""}, ${r.image.bytes} bytes)`);
  if (r.input) lines.push(`entrada intacta: ${r.input.unchanged ? "sí" : "NO"} (sha256 ${r.input.sha256.slice(0, 16)}…)`);
  for (const w of r.warnings) lines.push(`aviso: ${w}`);
  return lines.join("\n");
}

export async function main(argv: readonly string[]): Promise<number> {
  if (argv[0] === "check") return (await import("./check.ts")).runCheck(argv.slice(1));
  if (argv[0] === "handoff") return (await import("./handoff.ts")).runHandoff(argv.slice(1));
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    const err = e instanceof CliError ? e : new CliError("usage", errorText(e));
    const json = argv.includes("--json");
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, exitCode: err.exitCode, error: { code: err.code, message: err.message } })}\n`);
    else process.stderr.write(`jav: ${err.message}\n\n${USAGE}\n`);
    return err.exitCode;
  }
  if (parsed.kind === "help") {
    process.stdout.write(`${USAGE}\n`);
    return EXIT.ok;
  }
  if (parsed.kind === "version") {
    process.stdout.write(`jav ${CLI_VERSION}\n`);
    return EXIT.ok;
  }
  const { options } = parsed;
  const log = (m: string) => {
    if (!options.quiet) process.stderr.write(`jav: ${m}\n`);
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new CliError("timeout", `se agotó el tiempo (${Math.round(options.timeoutMs / 1000)} s)`)), options.timeoutMs);
  let signals = 0;
  const onSignal = (sig: "SIGINT" | "SIGTERM") => {
    signals += 1;
    if (signals > 1) process.exit(sig === "SIGINT" ? EXIT.sigint : EXIT.sigterm);
    log(`${sig}: limpiando…`);
    controller.abort(new CliError(sig === "SIGINT" ? "sigint" : "sigterm", `interrumpido (${sig})`));
  };
  const onInt = () => onSignal("SIGINT");
  const onTerm = () => onSignal("SIGTERM");
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);
  let result: CliResult;
  try {
    result = await runCli({ options, env: process.env, signal: controller.signal, log });
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
  }
  if (options.json) process.stdout.write(`${JSON.stringify(result)}\n`);
  else if (result.ok) process.stdout.write(`${renderHuman(result)}\n`);
  else process.stderr.write(`${renderHuman(result)}\n`);
  if (result.cleanup && (result.cleanup.alive.length || !result.cleanup.tempRemoved)) log("aviso: la limpieza no fue completa (ver cleanup en --json)");
  return result.exitCode;
}

const drain = (stream: NodeJS.WriteStream) => new Promise<void>((r) => stream.write("", () => r()));

/** Llamado por `bin/jav.mjs` y por el paquete de `build-cli.ts`. */
export async function runMain(): Promise<void> {
  let code: number;
  try {
    code = await main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`jav: error interno: ${errorText(e)}\n`);
    code = EXIT.internal;
  }
  // Salida explícita (ningún temporizador o socket olvidado deja el proceso vivo en CI), pero después de vaciar
  // stdout/stderr: en macOS y Windows escribir en una tubería es asíncrono y `exit` cortaría el JSON.
  await Promise.all([drain(process.stdout), drain(process.stderr)]);
  process.exit(code);
}
