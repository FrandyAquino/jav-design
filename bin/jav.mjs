#!/usr/bin/env node
// `jav` desde el repositorio (Sprint 7 · R4): carga las fuentes TypeScript con tsx y ejecuta el CLI.
// El paquete autónomo (sin tsx ni fuentes) lo genera `npx tsx scripts/build-cli.ts` en build/cli/jav.mjs.
import { register } from "tsx/esm/api";

register();
const { runMain } = await import("../src/server/cli/main.ts");
await runMain();
