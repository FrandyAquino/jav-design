import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { createMcpClient, JavRejected, mcpDirectory, mcpProfile } from "../mcpInstance.ts";
import { privateDirOf } from "../assets/settings.ts";
import { sandboxed } from "../storage/exports.ts";
import { readInput } from "./files.ts";
import { CliError, EXIT } from "./errors.ts";
import { current, materializeAssets, type LocalReader } from "./handoffAssets.ts";
import { compareDesign, type DesignComparison, type DesignReference } from "./compareDesign.ts";
import { sha256 } from "./files.ts";
import { RECEIPT_LIMITS, type ReceiptInput } from "../../core/handoff/receipts.ts";

const help = [
  "jav handoff inspect <ruta-relativa.tsx>  (components por stdin)",
  "jav handoff adapt <contextId> <ruta-relativa.tsx>",
  "jav handoff assets <contextId> <carpeta-nueva> --export  (assets por stdin)",
  "jav handoff reference <contextId> <ancho>",
  "jav handoff compare <contextId> <ancho> <imagen.png> <medidas.json> <carpeta-nueva>",
];

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new CliError("input", "Se esperaba JSON válido.");
  }
}

async function input() {
  if (process.stdin.isTTY) throw new CliError("usage", "Pasa la lista JSON por stdin.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const raw of process.stdin) {
    const chunk = Buffer.from(raw);
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new CliError("input", "La lista excede 2 MiB.");
    chunks.push(chunk);
  }
  return parse(Buffer.concat(chunks));
}

/** Resumen para Jav (U3): cifras, huellas e ids de capa. Ni rutas, ni texto, ni imágenes. */
export function receiptOf(report: DesignComparison, referenceSha256: string): ReceiptInput {
  const failed = report.regions?.filter((r) => r.failed).map((r) => r.name) ?? [];
  // Veredicto de la medición del proyecto (no un nodo): se renombra para no confundirlo con el desbordamiento de capas.
  const { overflow: overflowed, clipped } = report;
  return {
    status: report.status,
    viewportWidth: report.viewportWidth,
    referenceSha256,
    ...(report.actualSha256 && { actualSha256: report.actualSha256 }),
    ...(report.score !== undefined && { score: report.score }),
    ...(report.different !== undefined && { different: report.different }),
    ...(report.pixels !== undefined && { pixels: report.pixels }),
    ...(report.regions && { regions: { checked: report.regions.length, failed: failed.length } }),
    ...(failed.length && { failedRegions: failed.slice(0, RECEIPT_LIMITS.failedRegions) }),
    ...(overflowed !== undefined && { overflowed }),
    ...(clipped !== undefined && { clipped }),
    referenceSize: report.referenceSize,
    ...(report.actualSize && { actualSize: report.actualSize }),
  };
}

/**
 * Resultado del envío del recibo. `uncertain`: se cortó la conexión o se canceló con el envío en curso, y Jav pudo
 * registrarlo; nunca se afirma que no exista ni se reenvía solo. Solo una respuesta de rechazo de Jav es `rejected`.
 */
export type ReceiptOutcome =
  | { status: "not-sent" }
  | { status: "recorded"; id?: string }
  | { status: "rejected"; error: string }
  | { status: "uncertain"; error: string };

export async function submitReceipt(reader: LocalReader, params: Record<string, unknown>, signal: AbortSignal): Promise<ReceiptOutcome> {
  if (signal.aborted) return { status: "not-sent" };
  try {
    const result = await reader.call("getDesignContext", params, 30_000, signal);
    return { status: "recorded", id: (result as { receiptId?: string } | null)?.receiptId };
  } catch (error) {
    if (error instanceof JavRejected) return { status: "rejected", error: error.message.slice(0, 200) };
    return { status: "uncertain", error: "La comparación pudo registrarse. Revisa el panel Dev de Jav antes de repetirla." };
  }
}

async function execute(argv: readonly string[], signal: AbortSignal) {
  const [action, contextId, arg, pngPath, manifestPath, outDir] = argv;
  if (!action || action === "--help") return { help };
  if (sandboxed() || process.env.JAV_ALLOWED_TOOLS !== undefined)
    throw new CliError("usage", "Este comando requiere el cliente externo.");
  if (action === "inspect" && argv.length === 2) {
    const { inspectComponents } = await import("./componentInventory.ts");
    return inspectComponents(process.cwd(), await input(), contextId);
  }
  if (!contextId || !z.uuid().safeParse(contextId).success || !arg) throw new CliError("usage", "Revisa jav handoff --help.");
  const dir = mcpDirectory(privateDirOf(process.env), process.versions.electron ? "desktop" : "cli", process.env.JAV_PRIVATE_DIR);
  const reader = createMcpClient(mcpProfile(dir));
  if (action === "adapt" && argv.length === 3) {
    const { inspectComponents } = await import("./componentInventory.ts");
    const { components } = (await reader.call("getDesignContext", { contextId, inventory: true })) as { components: unknown };
    const inventory = await inspectComponents(process.cwd(), components, arg);
    signal.throwIfAborted();
    const bindings = inventory.matches.map(({ id, mapping }) => ({ id, mapping: mapping ?? null }));
    const adapted = await reader.call("getDesignContext", { contextId, bindings });
    return { inventory, adapted };
  }
  if (action === "assets" && argv.length === 4 && pngPath === "--export") {
    return materializeAssets(reader, contextId, await input(), process.cwd(), arg, signal);
  }
  if (
    !/^\d{1,4}$/.test(arg) ||
    Number(arg) < 1 ||
    Number(arg) > 4000 ||
    !((action === "reference" && argv.length === 3) || (action === "compare" && argv.length === 6))
  ) {
    throw new CliError("usage", "Revisa jav handoff --help y el ancho en píxeles CSS.");
  }
  // Correlación de esta ejecución: el recibo solo vale para la referencia que obtuvo este mismo proceso.
  const run = randomUUID();
  const { reference, image } = (await reader.call("getDesignContext", {
    contextId,
    run,
    reference: true,
    viewportWidth: Number(arg),
  })) as { reference: DesignReference; image: string };
  if (!reference || !image || reference.contextId !== contextId) throw new CliError("render", "Referencia no disponible.");
  if (action === "reference") return { reference };
  const png = await readInput(pngPath!);
  const manifest = await readInput(manifestPath!, 1024 * 1024);
  const referencePng = Buffer.from(image, "base64");
  const report = await compareDesign(referencePng, png.bytes, reference, parse(manifest.bytes), resolve(outDir!), {
    signal,
    revalidate: () => current(reader, contextId).catch(() => false),
  });
  // El recibo se registra por el mismo canal autorizado; si Jav lo rechaza, el informe local sigue siendo válido.
  const receipt = await submitReceipt(reader, { contextId, run, receipt: receiptOf(report, sha256(referencePng)) }, signal);
  return { ...report, receipt };
}

export async function runHandoff(argv: readonly string[]): Promise<number> {
  const controller = new AbortController();
  const cancel = () => controller.abort(EXIT.sigint);
  const terminate = () => controller.abort(EXIT.sigterm);
  process.once("SIGINT", cancel);
  process.once("SIGTERM", terminate);
  try {
    const result = await execute(argv, controller.signal);
    // Con un recibo ya enviado, la cancelación no oculta su resultado (registrado, rechazado o incierto).
    const aborted = controller.signal.aborted;
    if (aborted && !("receipt" in result && result.receipt.status !== "not-sent")) controller.signal.throwIfAborted();
    const exitCode = aborted
      ? controller.signal.reason === EXIT.sigterm ? EXIT.sigterm : EXIT.sigint
      : "status" in result && result.status !== "match" ? EXIT.render : EXIT.ok;
    process.stdout.write(JSON.stringify({ ok: exitCode === 0, exitCode, ...result }) + "\n");
    return exitCode;
  } catch (err) {
    const exitCode = controller.signal.aborted
      ? controller.signal.reason === EXIT.sigterm
        ? EXIT.sigterm
        : EXIT.sigint
      : err instanceof CliError
        ? err.exitCode
        : EXIT.runtime;
    const message = err instanceof Error && !("path" in err) ? err.message.slice(0, 300) : "No se pudo completar la entrega local.";
    process.stdout.write(JSON.stringify({ ok: false, exitCode, error: message }) + "\n");
    return exitCode;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", terminate);
  }
}
