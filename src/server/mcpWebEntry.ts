// Entrada privada para Node. El perfil, la firma y los permisos siguen siendo los del turno.
import { registerHooks } from "node:module";
import { verifiedMcp } from "./mcpWeb.ts";

const bytes = verifiedMcp(process.argv[2] ?? "");
if (bytes) {
  const url = new URL("../../build/mcp.mjs", import.meta.url).href;
  // Entregar los mismos bytes que se verificaron aunque otro build reemplace el archivo.
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === url ? { url, shortCircuit: true } : next(specifier, context);
    },
    load(specifier, context, next) {
      if (specifier !== url) return next(specifier, context);
      return { format: "module", source: bytes, shortCircuit: true };
    },
  });
  try { await import(url); } finally { hooks.deregister(); }
} else {
  await import(import.meta.resolve("tsx"));
  await import("./mcp.ts");
}
