# Medidas estáticas y de arranque del servidor (2026-12-06)

App medida: `release/mac-arm64/Jav Design.app` (commit 02a32dc, Electron 44.10.0), Apple M5 10 núcleos, 24 GB, macOS 27.0.1.

## Bundle del editor (`Contents/Resources/editor`)

- Total en disco: 25 MB. `index.html` precarga 33 archivos JS/CSS: 1.956 KB sin comprimir, 614 KB gzip
  (suma de `stat` y `gzip -c | wc -c` de cada `/assets/*.{js,css}` referenciado en `index.html`).
- Mayores: `ort-wasm-simd-threaded.wasm` 13.906 KB (diferido), `figWorker` 2.788 KB (diferido), `index` 1.236 KB (entrada),
  `kits` 715 KB, `src-*` 709 KB, `responsive` 186 KB, `AgentChat` 181 KB, `motion-tokens` 169 KB, `index.css` 151 KB.
- Servidor (`Contents/Resources/server`): `server.mjs` 8.682.061 B (sin minificar), `mcp.mjs` 4.589.932 B.

## Arranque del servidor empaquetado aislado (sin Electron main ni ventana)

Comando (documentos y `JAV_PRIVATE_DIR` temporales, puertos 4961–4965):

```bash
ELECTRON_RUN_AS_NODE=1 JAV_PORT=<p> JAV_DOCS_DIR=<tmp> JAV_PRIVATE_DIR=<tmp0700> JAV_DIST_DIR="<app>/Contents/Resources/editor" \
  "<app>/Contents/MacOS/Jav Design" "<app>/Contents/Resources/server/server.mjs"
# reloj: lanzamiento → primer 200 de /api/health (sondeo cada 5 ms; incluye ~20 ms del reloj en Python)
```

| Corrida | 1 | 2 | 3 | 4 | 5 (con `--cpu-prof`) |
|---|---|---|---|---|---|
| ms hasta `/api/health` | 326 | 306 | 276 | 285 | 348 |

Perfil de la corrida 5 (`.factory/perf/server-startup.cpuprofile`, 332 ms muestreados hasta matar el proceso):
`compileSourceTextModule` 72,2 ms propios (compilar el ESM de 8,7 MB, sin caché de compilación);
`__init` de módulos 71,9 ms inclusivo, de ellos `src/core/library/kits.ts` 48,1 ms; `compileForInternalLoader` 15,4 ms;
GC 10,9 ms; `fsync` 8,7 ms; inactivo (esperas de E/S y temporizadores) 84,2 ms.

## Atribución con sourcemaps

`npx vite build --sourcemap --outDir <scratch>` produce exactamente los mismos nombres con hash que la app empaquetada
(`comm -3` de ambos listados vacío), así que `scripts/perf/attribute.ts` mapea los `.cpuprofile` de producción a `src/`.
Salidas en `docs/perf/evidence/diagnose/attr-*.txt`.
