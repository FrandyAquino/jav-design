# Variantes de la estrella (10k, fit-pan / fit-zoom)

Latencia evento → frame p50 / p95 (ms). Mediana de las rondas intercaladas; la carga media de 1 min al inicio de cada corrida va en la última columna (otras sesiones compilaban y probaban: 6–40). `m-*` = build de `master` (57b3b87) con CSS inyectado; `nosvg` y `novb` = builds empaquetados con los parches de esta carpeta. La ronda 1 de `nosvg` falló por timeout de CDP (carga 40).

| variante | fit-pan p50 / p95 | fit-zoom p50 / p95 | corridas | carga al inicio |
|---|---|---|---|---|
| m-base | 70.2 / 104.0 | 91.2 / 118.0 | 3 | 6.01, 10.44, 7.11 |
| m-star | 52.9 / 77.8 | 77.3 / 101.9 | 3 | 26.29, 8.22, 10.51 |
| m-svgnone | 66.7 / 100.9 | 85.5 / 120.5 | 3 | 32.57, 8.24, 9.55 |
| m-hitnone | 68.1 / 100.0 | 90.3 / 117.4 | 3 | 39.21, 6.61, 11.02 |
| nosvg | 62.2 / 94.7 | 80.9 / 104.7 | 2 | 8.01, 9.36 |
| novb | 66.4 / 101.6 | 89.3 / 119.0 | 3 | 11.83, 7.98, 8.32 |

| variante | ronda | fit-pan | fit-zoom | carga |
|---|---|---|---|---|
| m-base | 1 | 77 / 108.2 | 108.7 / 175.4 | 6.01 |
| m-star | 1 | 70.8 / 114 | 99.1 / 135.4 | 26.29 |
| m-svgnone | 1 | 71.3 / 100.9 | 85.5 / 123.3 | 32.57 |
| m-hitnone | 1 | 73 / 105.8 | 103.6 / 175.2 | 39.21 |
| nosvg | 1 | — / — | — / — | 40.13 |
| novb | 1 | 62.4 / 95.5 | 88.6 / 119 | 11.83 |
| m-base | 2 | 70.2 / 104 | 86.2 / 110.8 | 10.44 |
| m-star | 2 | 52.9 / 77.8 | 77.3 / 101.9 | 8.22 |
| m-svgnone | 2 | 66.7 / 106.8 | 78.9 / 120.5 | 8.24 |
| m-hitnone | 2 | 67 / 100 | 90.3 / 117.4 | 6.61 |
| nosvg | 2 | 62.2 / 97.5 | 85.6 / 109.3 | 8.01 |
| novb | 2 | 71.7 / 104.9 | 89.3 / 114 | 7.98 |
| m-base | 3 | 63.4 / 95.7 | 91.2 / 118 | 7.11 |
| m-star | 3 | 50.4 / 72.7 | 71.3 / 96.2 | 10.51 |
| m-svgnone | 3 | 63.2 / 95.1 | 86 / 108.9 | 9.55 |
| m-hitnone | 3 | 68.1 / 95.1 | 85 / 112.8 | 11.02 |
| nosvg | 3 | 62.3 / 91.9 | 76.3 / 100 | 9.36 |
| novb | 3 | 66.4 / 101.6 | 90.6 / 126.7 | 8.32 |
