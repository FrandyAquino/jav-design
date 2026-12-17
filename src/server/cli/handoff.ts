import { resolve } from "node:path";
import { z } from "zod";
import { createMcpClient, mcpDirectory, mcpProfile } from "../mcpInstance.ts";
import { privateDirOf } from "../assets/settings.ts";
import { sandboxed } from "../storage/exports.ts";
import { readInput } from "./files.ts";
import { CliError, EXIT } from "./errors.ts";
import { current, materializeAssets } from "./handoffAssets.ts";
import { compareDesign, type DesignReference } from "./compareDesign.ts";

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
  const { reference, image } = (await reader.call("getDesignContext", {
    contextId,
    reference: true,
    viewportWidth: Number(arg),
  })) as { reference: DesignReference; image: string };
  if (!reference || !image || reference.contextId !== contextId) throw new CliError("render", "Referencia no disponible.");
  if (action === "reference") return { reference };
  const png = await readInput(pngPath!);
  const manifest = await readInput(manifestPath!, 1024 * 1024);
  return compareDesign(Buffer.from(image, "base64"), png.bytes, reference, parse(manifest.bytes), resolve(outDir!), {
    signal,
    revalidate: () => current(reader, contextId).catch(() => false),
  });
}

export async function runHandoff(argv: readonly string[]): Promise<number> {
  const controller = new AbortController();
  const cancel = () => controller.abort(EXIT.sigint);
  const terminate = () => controller.abort(EXIT.sigterm);
  process.once("SIGINT", cancel);
  process.once("SIGTERM", terminate);
  try {
    const result = await execute(argv, controller.signal);
    controller.signal.throwIfAborted();
    const exitCode = "status" in result && result.status !== "match" ? EXIT.render : EXIT.ok;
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
