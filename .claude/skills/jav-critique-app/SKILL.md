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
2. **Mira la app real:** `npx tsx scripts/ui-shots.ts` (todos los estados) o `--states a,b` para los afectados. Estados: design, variables, agent-empty, agent-role-menu, agent-model-menu, agent-thread, export-menu, narrow. Si el cambio introduce un estado nuevo, dilo como hallazgo de "falta cobertura" y descríbelo desde el código. Lee cada PNG con la herramienta Read. Si el script sale con errores de JavaScript, eso es severidad alta.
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
8. Accesibilidad: roles/aria, etiquetas, navegación con teclado, objetivos clicables.
9. Copy: español claro, sin jerga interna, verbos concretos.
10. Movimiento: con propósito, tokens de jav-motion, reduced motion.

## Formato de salida
- Lista numerada de lo más grave a lo menos: `[alta|media|baja] dónde (archivo:línea o estado/zona de la captura) — problema — arreglo concreto (clases, px, copy exactos)`.
- alta: roto, inaccesible o contradice la spec · media: se nota y baja la calidad · baja: pulido.
- Sin elogios de relleno, sin consejos genéricos. Máximo ~20 hallazgos; agrupa los repetidos.
- Ruta de las capturas usadas.
- Última línea exacta: `VEREDICTO: APROBADO` (sin altas ni medias) o `VEREDICTO: CAMBIOS`.
