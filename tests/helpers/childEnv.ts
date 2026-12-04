/**
 * Entorno de los procesos hijo que las pruebas lanzan con `tsx` y un entorno mínimo (MCP por stdio). `tsx/cli` abre
 * su canal IPC y su caché en `os.tmpdir()`: sin TMPDIR caerían en /tmp, que el sandbox de la fábrica veta (y que
 * comparten otras ejecuciones). Se hereda solo el TMPDIR del padre (el temporal propio dentro del sandbox): no es un
 * secreto ni configuración del servidor.
 */
export function tsxChildEnv(): Record<string, string> {
  return process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {};
}
