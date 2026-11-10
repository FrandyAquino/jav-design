# Pasada 8 · Comentarios

Opción elegida: **Comments** (quitar los comentarios que solo repiten el código). **Tests** no se eligió: las pruebas
no se tocaron.

Regla de la skill: un comentario que reformula la implementación solo cambia cuando cambia el código, así que no tiene
razón propia; se quita aunque esté escrito como un «por qué». Se quedan los que hablan de algo de fuera que el código
no puede mostrar (seguridad, specs y decisiones, navegador/Node/Electron/proveedores, contratos de protocolo o de
archivo, unidades y rangos, orden entre módulos, compatibilidad byte a byte) y los de un apaño cuyo problema sigue.

## Resultado

- 171 archivos, ~735 líneas de comentario menos (≈ 4,6 % de las ≈ 16 000), sobre todo separadores de sección que
  repiten los nombres de debajo y JSDoc que repite el nombre o la firma. Por carpeta: `core` 159, `server` 44, `editor`
  339, `scripts` 53 (más las líneas en blanco que quedaban dobles).
- Comentarios huérfanos de pasadas anteriores, quitados: tres en `server/` (uno estaba encima de otra constante) y uno
  en `editor/features/agent/Messages.tsx` (huérfano desde que se dividió el chat).
- Devueltos tras revisar una muestra: `follow` del store («la cámara sigue al agente») y la descripción de `CanvasEmpty`.

## Verificación

- Verificador mecánico (`scratchpad/comments-only.mjs`): compila HEAD y la copia de trabajo de cada archivo cambiado con
  esbuild, que descarta los comentarios, y compara. «171 archivos cambiados; 0 con algo más que comentarios».
  Limitación: esbuild conserva los comentarios entre miembros de una clase o propiedades de un objeto literal, así que
  esos (unos 20 separadores) se dejaron aunque solo repitieran nombres.
- `npm run typecheck` limpio; `npm test` 3727/3727; foto de exportaciones de todos los kits idéntica byte a byte.
