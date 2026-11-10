import { JAV_FIXED_PORTS } from "../src/core/web/urlPolicy.ts";

/**
 * Puertos de los scripts que arrancan un servidor, Chrome o fixtures aislados: nunca uno de Jav (el servidor real, el
 * de las pruebas del chat o Vite), o la prueba hablaría con tus documentos reales. Se comprueban todos los que el
 * script va a abrir, también los derivados (`--port 4173` daría a Chrome el 5173).
 */
export function unsafePort(ports: Record<string, number>): string | null {
  for (const [name, port] of Object.entries(ports)) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return `${name} no es un puerto válido (${port}): usa uno entre 1024 y 65535.`;
    if (JAV_FIXED_PORTS.includes(port)) return `${name} sería ${port}, un puerto de Jav (${JAV_FIXED_PORTS.join(", ")}): elige otro --port.`;
  }
  return null;
}

/** Sale con 2 y el motivo si algún puerto no sirve. */
export function assertSafePorts(ports: Record<string, number>): void {
  const problem = unsafePort(ports);
  if (problem) {
    console.error(problem);
    process.exit(2);
  }
}
