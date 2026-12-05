/**
 * Registra `noSimplifyHooks.ts` (spec 066 · F3-T8). Se carga con `--import` después de `tsx`; ver ese archivo.
 * Solo herramientas de desarrollo.
 */
import { register } from "node:module";

register(new URL("./noSimplifyHooks.ts", import.meta.url));
