# Sprint 9.3 · aceptación independiente

2026-11-11, rama `sprint9/estados-interactivos`, HEAD `3940549`, sin staging ni commits.
Implementación Sol medium; revisión y aceptación Astra medium, solo Codex.
Evidencia: [.factory/shots/sprint9-states/acceptance/](../.factory/shots/sprint9-states/acceptance/).
La evidencia anterior del implementador está separada en `implementation/`.

## Aislamiento

Preview T3, perfil incognito, viewport 1280×800, servidor propio 4991 y carpetas temporales
docs/private/fonts/skills/models (`runtime.json`), fuentes offline. Se usó el fixture sintético
`states-fixture.jav`; ningún documento real, perfil o credencial del usuario.

El primer montaje lo copió directamente al disco temporal: carecía de `meta` y guardar produjo
`Cannot set properties of undefined (setting 'updatedAt')`. Se corrigió el montaje importando
por `importDocument`, tal como indicaba el implementador; `import.json` registra la creación de
fechas y documento `estados-qa-importado`. Ese intento no acredita guardar correctamente.

Tras la importación, quitar Focus en el selector y Guardar realmente eliminó el mapping
(`ui-remove-state.json`); reabrir, seleccionar focus y Guardar lo restauró (`before-play.json`).
No se modificó el producto para cambiar el contrato de archivos de disco dentro de este sprint.

## Comprobaciones independientes en Preview

- Seleccionar `states-screen`, Jugar; dos tamaños 160/240 y dos instancias anidadas independientes.
- Hover real sobre Grande: azul `rgb(37,99,235)`, demás instancias conservan su estado.
- Clic real en Grande: MutationObserver observó azul → rojo `rgb(220,38,38)` → azul, sin fabricar
  eventos. Tras salir el puntero, Focus violeta `rgb(124,58,237)`. `pressed-observed.json`.
- Tab lleva a `states-nested-one/Anidada#0`, pinta Focus y mantiene la segunda instancia anidada
  en base. Shift+Tab conserva el orden y permite llegar a Pequeño.
- Enter abre exactamente una capa overlay, `layers:2`, destino `states-overlay`. Otro Enter
  vuelve una vez. `overlay-keyboard.json`. Registro de WebSocket.send: cero mensajes ops durante
  reproducción; `before-play.json` y `after-play.json` idénticos.
- **Fallo encontrado:** el foco DOM inicial en Pequeño no pintaba Focus; base gris. Reproducido
  sin eventos sintéticos, guardado en `initial-focus-red.json`. La nueva aserción del runner falló
  (`initial-red.log`, `initial-red/report.json`).
- Corrección en el efecto de enfoque del reproductor: sincronizar explícitamente el estado local
  al iniciar/restaurar foco. Recheck Preview del fix: Pequeño enfocado y violeta, las otras tres
  instancias base (`initial-focus-green.json`). La regresión cubre también Reiniciar.

Los dos intentos de snapshot durante el recheck devolvieron
`Preview automation snapshot timed out after 15000ms.`. No se atribuyen capturas a esas llamadas.
La evidencia independiente es DOM/pintura/eventos reales; las capturas revisadas proceden del runner.
Los primeros intentos de seleccionar controles antes de terminar su carga diferida fallaron por
ausencia del elemento; se esperó su presencia, sin cambiar producto ni navegador.

## Verificación local

- `npm run typecheck`: PASS (`typecheck-final.log`).
- `npm test`: **3928/3928**, cero fallos/skips, 62,87 s (`suite-final.log`).
- `npx tsx scripts/check-bundle.ts --json`: PASS, **636774/675840 bytes gzip**, margen **39066**;
  sin aumentar límite (`bundle-final.log`).
- Build real de Vite para Preview y runner; no se atribuye al gate de bundle escritura de dist.
- Regresión visual final ejecutable:

```sh
npx tsx scripts/ui-shots.ts --blank-docs --states states-editor-player,states-focus-replacement,states-cleanup,states-slot-links,states-draft-conflict,prototype-editor-player,prototype-invalidation,motion-editor --port 4992 --out .factory/shots/sprint9-states/acceptance/verified-ui
```

**Ocho escenarios PASS**, cero failures y excepciones JS, registro en `verified-ui.log` y `verified-ui/report.json`. Exigen pintura/tamaños,
foco inicial y reiniciado, renderer frame/icono, enlaces de slots, combinación incompleta, conflicto,
up exterior, teclado/autorepeat, overlay único, cero ops y regresión de prototipos/Motion.
No se sustituye esa evidencia por los 108 focalizados anteriores del implementador.
Se inspeccionaron `verified-ui/states-initial-focus.png`, `states-pressed.png` y
`states-inspector-draft.png`: foco violeta/pressed rojo con indicador cian, independencia visual
y controles dentro del panel de 320 px, sin cortes en esas muestras.

## Límites

- Puntero y teclado del runner son CDP real. Pointercancel, lostpointercapture, touch, blur de
  ventana, clic de compatibilidad y rechazo fullscreen se inyectan explícitamente: no acreditan
  hardware táctil ni fullscreen nativo. No se modifican permisos para probarlos.
- HTML estático e interactivo conservan la variante base; el interactivo mantiene enlaces 9.1
  y avisa que hover/pressed/focus de componentes solo funcionan en Jugar. No se afirma paridad HTML.
- Preview es el Chromium/Electron del host, no el paquete Jav. Electron empaquetado, Safari/Firefox,
  segunda pantalla, accesibilidad física y bloqueos externos de Sprint 8 siguen sin acreditar ni dispensar.
- `protected-files.json`: los 15 archivos previos de seguimiento, AGENTS/TASKS y dependencias
  conservaron sus hashes hasta la actualización documental del cierre. No se tocaron adjuntos.
- Pestaña propia cerrada y servidor 4991 detenido; el runner limpia sus procesos. La consulta final
  de listeners y el inventario/hashes de fuentes se conservan en esta carpeta de evidencia.
