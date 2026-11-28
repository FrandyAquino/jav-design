/*
 * Precarga de `npm test` (fase 4 del plan de rendimiento): `applyOps` comparte las raíces que un lote no toca con
 * el documento de entrada. En pruebas se congelan, así que cualquier mutación de un documento ya confirmado —en
 * `applyOps` o después, sobre su resultado— lanza en vez de corromper el historial en silencio.
 */
import { setFreezeSharedRoots } from "../../src/core/operations/cowDocument.ts";

setFreezeSharedRoots(true);
