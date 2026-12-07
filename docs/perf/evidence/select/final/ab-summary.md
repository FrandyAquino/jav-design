ERROR branch-r1-10000 Error: CDP timeout: Page.navigate
    at Timeout._onTimeout (/Users/frandyaquino/jav-design/.claude/worktrees/laughing-driscoll-2df8f7/scripts/benchmark/desktopSession.ts:63:61)
    at listOnTimeout (
| tamaño | escenario | síncrono p50 master → rama | latencia p50 master → rama | asentado p50 master → rama | rondas |
|---|---|---|---|---|---|
| 1000 | select | 1.6 → 0.6 | 13.4 → 10 | 23.8 → 32.1 | 3/3 |
| 1000 | select-root | 1.6 → 0.5 | 17.9 → 9.9 | 24.9 → 33.7 | 3/3 |
| 1000 | shift-select | 1.5 → 0.4 | 12.1 → 8.9 | 24.9 → 33.2 | 3/3 |
| 1000 | hover | 0.5 → 0.2 | 7.5 → 7.5 | — | 3/3 |
| 1000 | drag | 0.6 → 0.6 | 7.9 → 7.9 | — | 3/3 |
| 10000 | select | 2.1 → 0.5 | 23 → 9.4 | 27.7 → 33.6 | 3/2 |
| 10000 | select-root | 2.2 → 0.5 | 18 → 13.3 | 26.4 → 35.4 | 3/2 |
| 10000 | shift-select | 2.1 → 0.5 | 15.4 → 10.4 | 24.9 → 34.0 | 3/2 |
| 10000 | hover | 0.6 → 0.2 | 8 → 8.1 | — | 3/2 |
| 10000 | drag | 0.8 → 0.9 | 8.5 → 8.7 | — | 3/2 |
| 50000 | select | 2.1 → 0.9 | 19.6 → 14.8 | 25.4 → 34.9 | 3/3 |
| 50000 | select-root | 3.6 → 0.7 | 20 → 10.1 | 26.4 → 34.5 | 3/3 |
| 50000 | shift-select | 3.5 → 1.4 | 19.2 → 17.3 | 25.3 → 41.6 | 3/3 |
| 50000 | hover | 0.8 → 0.3 | 8.6 → 8.5 | — | 3/3 |
| 50000 | drag | 1.6 → 1.7 | 9.3 → 9.5 | — | 3/3 |

branch carga inicio→fin por corrida: 25.1→31.1, 11.2→14.1, 10→15.9, 10.7→8.4, 6.7→8.5, 7.5→10, 8.5→8, 8.4→7.1
master carga inicio→fin por corrida: 8→8.9, 31.1→39.5, 15.7→10.7, 13.8→10.4, 6→25.1, 8.5→7.5, 10→9.8, 9.1→9.1, 7.1→6.7
