---
name: jav-critique-app
description: Rúbrica y procedimiento para criticar la interfaz del editor Jav Design con capturas reales (scripts/ui-shots.ts) — jerarquía, layout, tipografía, color, consistencia, estados, accesibilidad, copy y movimiento — con hallazgos por severidad y veredicto. Úsalo para revisar cambios de UI/UX antes de darlos por buenos.
user-invocable: false
---

# Criticar la UI de Jav Design

## Alcance y evidencia

Aplica el contrato de `docs/design/specialists.md` y la dirección vigente de `DESIGN.md` / `docs/design/ui-refactor.md`. Declara superficies, estados, tema, runtime y revisión inspeccionados; enumera lo no verificado. Un veredicto solo cubre ese alcance. Revisión independiente significa que otro responsable examina el resultado, no que el implementador repite una rúbrica. Las referencias de movimiento exigen observación temporal; no conviertas capturas o una lectura de CSS en prueba de comportamiento real.

## Procedimiento
1. **Contexto:** lee la spec (si hay) y `git diff --stat` / `git diff` de los archivos de `src/editor`. Sabes qué cambió y qué se pretendía.
2. **Mira la app real.** En `review-run` la fábrica te da una carpeta de capturas del candidato (`ui-shots` ya pasó) y la lista de recibos: léelas con Read y **no ejecutes nada** (no tienes shell; los recibos son la evidencia de typecheck, pruebas y build). Solo en una sesión interactiva con Bash ejecuta `npx tsx scripts/ui-shots.ts --states a,b` para los estados afectados (la lista por área está en `jav-app-ui/references/shots-and-icons.md`). Si cambia `src/editor` y no hay capturas ni forma de tomarlas, es un hallazgo `[media]` de cobertura ausente. En una auditoría sin capturas, revisa desde el código y declara la cobertura visual NO VERIFICADO. Si `ui-shots` sale con errores de JavaScript, eso es severidad alta.
3. **Mide en el código** lo que no se ve: clases, tamaños, estados hover/focus/disabled, aria, reduced motion.
4. **Compara** contra las skills jav-app-ui, jav-app-ux y jav-motion.

## Rúbrica (en este orden)
1. Funciona y cumple la spec; no rompe otros estados (capturas de estados no tocados incluidas).
2. Jerarquía: qué domina; elementos que compiten; acción primaria clara.
3. Layout: alineación a ejes comunes, espaciado en escala 4/8, alturas de control consistentes, nada cortado a anchos mínimos.
4. Tipografía: tamaños fuera de escala o < 11 px, pesos sin propósito, truncados sin `title`.
5. Color y contraste: AA, hex sueltos, acento usado de más, colores de rol coherentes.
6. Consistencia: mismos patrones para lo mismo (menús → Popover, campos → fields.tsx).
7. Estados: vacío, cargando, error, deshabilitado, hover, foco de teclado, selección.
8. Accesibilidad (resumen de `jav-accessibility`): Tab/Mayús+Tab, Enter/Espacio, flechas y Escape por capas con foco devuelto al disparador; nombre accesible en iconos y `aria-expanded/selected/pressed/disabled` coherentes (`aria-disabled` solo no bloquea la acción); modal con foco inicial y fondo inerte, distinto de un popover no modal; contraste AA medido sobre la superficie efectiva en ambos temas (texto 4.5:1, grande y no-texto 3:1); objetivos de 24 px o separación equivalente. Lector de pantalla real: NO VERIFICADO si no se probó.
9. Copy: español claro, sin jerga interna, verbos concretos.
10. Movimiento: con propósito, `src/editor/ui/arc/motion-tokens.ts` y tokens de jav-motion, reduced motion (SO y preferencia de Jav).
11. Ruido y estética genérica (antes `jav-anti-slop`): decoración sin semántica (tarjetas dentro de paneles, badges redundantes, varios acentos, gradientes/blur sin motivo, radios o sombras inconsistentes); densidad útil (filas visibles, truncado, ancho de etiquetas, alineación de iconos, proporción chrome/canvas; compacto no es ilegible); mismas acciones con el mismo componente y feedback. Si se repite, el arreglo va al token o la primitiva, no a un selector global. Nunca propongas quitar funciones, etiquetas, foco o estados para limpiar una captura, ni opiniones vagas («hacerlo premium»): región + captura + coste para la tarea + corrección mínima.

## Formato de salida
- Lista numerada de lo más grave a lo menos: `[alta|media|baja] dónde (archivo:línea o estado/zona de la captura) — problema — arreglo concreto (clases, px, copy exactos)`.
- alta: roto, inaccesible o contradice la spec · media: se nota y baja la calidad · baja: pulido.
- Sin elogios de relleno, sin consejos genéricos. Máximo ~20 hallazgos; agrupa los repetidos.
- Ruta de las capturas usadas.
- No uses otras escalas (P0–P3, «crítico», emojis): la fábrica solo lee `[alta|media|baja]` y un hallazgo con otro formato cuenta como medio.
- Última línea exacta: `VEREDICTO: APROBADO` (sin altas ni medias) o `VEREDICTO: CAMBIOS`.
