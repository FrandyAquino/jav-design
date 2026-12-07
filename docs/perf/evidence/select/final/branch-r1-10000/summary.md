# Resultados ultrareview · 2026-12-07T16:48:39.488Z

- Hardware: Apple M5, 10 núcleos, 24 GB · macOS 27.0.1 (26A434)
- Pantallas: Chipset Model: Apple M5 · Display Type: Built-in Liquid Retina XDR Display · Resolution: 3024 x 1964 Retina
- App: /private/tmp/claude-501/s/144034033388/scratchpad/apps/final.app/Contents/MacOS/Jav Design · recibo commit 725fd63 (dirty false) · Electron 44.10.0
- Carga media al empezar 39.2 / 21.4 / 22 · al terminar 15.7 / 20.1 / 21.6
- Corridas por tamaño: 1 · arranques en frío: 0

## Latencia por interacción (ms, p50 / p95; mediana entre corridas)

| Interacción | métrica | 10.000 nodos |
|---|---|---|
| abrir documento | navegación→mundo pintado | — () |

## Frames durante gestos continuos (ms entre rAF, p50 / p95 / frames > 16,7 ms)

| Gesto | 10000 |
|---|---|

## Descomposición: cola (timeStamp → despacho) · despacho síncrono (manejadores + render de React) (ms, p50 / p95)

| Interacción | 10000 |
|---|---|

## Memoria (RSS MB por proceso; mediana entre corridas)

| Tamaño | momento | main | renderer | gpu | server | utility | total | heap JS usado MB | nodos DOM vivos |
|---|---|---|---|---|---|---|---|---|---|

## Montaje y otros datos por tamaño (corrida 0)

- 10000: error Error: CDP timeout: Page.navigate
    at Timeout._onTimeout (/Users/frandyaquino/jav-design/.claude/worktrees/laughing-driscoll-2df8f7/scripts/benchmark/desktopSession.ts:63:61)
    at listOnTimeout (node:internal/timers:685:17)
    at process.processTimers (node:internal/timers:618:7)
