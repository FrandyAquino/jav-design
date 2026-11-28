import { compile } from "zod";
import { installNodeHeadCompiler } from "../../core/model/schema.ts";

/**
 * Fase 5 · el servidor valida nodos (abrir documentos, ops) con el esquema de nodo compilado de Zod 4.5+
 * (`z.compile`: código generado con `new Function`; ≈ 25 % menos al validar un documento grande). Mismos resultados y
 * mismos errores: ante una entrada que el camino compilado no acepta, Zod la vuelve a pasar por el parser de siempre,
 * que es quien da los mensajes (prueba diferencial en `tests/server/storage/compiledSchemas.test.ts`). Sin `strict`,
 * si el esquema no se pudiera compilar Zod devuelve el original.
 *
 * Compilar cuesta ≈ 35 ms una vez, así que no se hace al arrancar: `DocStore` lo pide la primera vez que abre un
 * documento grande (`COMPILE_FROM_CHARS`). El editor nunca importa este módulo (CSP sin `unsafe-eval`, tope del bundle).
 */
let installed = false;

/** Documentos de ≥ 1 MB (≈ 3.000 nodos): validarlos cuesta ya ≥ 20 ms y compilar se amortiza en la primera apertura. */
export const COMPILE_FROM_CHARS = 1024 * 1024;

export function ensureCompiledNodeSchema(): void {
  if (installed) return;
  installed = true;
  installNodeHeadCompiler((schema) => compile(schema));
}
