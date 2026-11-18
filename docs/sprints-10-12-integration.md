# Integración de Sprints 10, 11 y 12

2026-11-18. Integración local autorizada por el usuario, coordinada con los responsables de ambos worktrees y realizada únicamente con modelos OpenAI. No se ejecutó Sprint 10.4 ni trabajo de sprints posteriores.

## Historial integrado

- Sprint 9: `d0cd813`, incluido al avanzar desde el cierre anterior de master.
- Sprint 10.1–10.3: checkpoint `0bced3b`; responsive, sitio local y código aislado, junto con evidencia previa preservada.
- Sprint 11: `4a600f9`, `0da66a5`, `3410bf7`; merge `c6c05fd`.
- Sprint 12: `6e5ec2c`, `a1ad478`, `ca6e633`; merge `3514b3e`.
- Correcciones coordinadas: tokens `fb1765a`, copias `1e995f9`, y contratos/exportación/comentarios `5f29627`. Integradas por los merges `5cbba8c` y `34a898e`.

Los commits originales permanecen en el historial. Los adjuntos locales de `documents/.attachments/` y el recurso preexistente `assets/icon.png` se conservaron fuera de Git, sin moverlos ni modificarlos.

## Contratos reconciliados

- Se conservan `responsive`, `code`, metadatos dev, Code Connect y comentarios conversacionales. Las guardas esperadas y las respuestas `ops:result` y `code:result` permanecen separadas y confirmadas por el servidor.
- React de un frame responsive conserva el árbol visual y CSS de todos los perfiles. Cuando Code Connect no puede representar esa proyección, emite un aviso explícito y no importa silenciosamente un componente incompatible. Se combinan avisos, CSS, fuentes y recursos de ambos exportadores.
- Los conjuntos de variantes son definiciones de componentes, no viewports ejecutables de código.
- La exportación de tokens excluye `brand.guide.*`; su importación o uso como alias se rechaza. Los tokens `style.*` siguen siendo editables. Los prefijos solapados se convierten en hojas estándar con nombre original explícito y aliases reversibles. Los grupos llamados `value` o `type` siguen siendo grupos, sin perder tokens ni aceptar tipos no soportados.
- Las copias de formatos son estáticas: no conservan código ejecutable ni perfiles responsive desactualizados. Se retira Code Connect al despromover una raíz, manteniendo conexiones válidas en componentes/conjuntos; se conserva la anotación dev y se elimina la aprobación dev anterior. La localización de un snapshot React se rechaza claramente; los resultados nativos de generadores sí se copian como nodos editables.
- Un resultado de código conserva comentarios de la raíz, deja huérfanos los de hijos eliminados y respeta respuestas humanas al revertir un checkpoint. Un comentario nuevo invalida una sesión de código conforme a la revisión fijada.
- Los pins de comentarios se vuelven a medir al cambiar o salir de un perfil responsive, sin volver a materializar raíces por cada pan/zoom.

## Verificación integrada

- `npm run typecheck`: aprobado.
- `npm test`: **4081/4081**, cero fallos, cancelaciones u omisiones.
- **12 escenarios UI** aprobados, sin errores de JavaScript: responsive/comentarios cruzados, código/teclado/cola/cancelación, sitio estático, modo dev, historial, comentarios y herramientas IA.
- Exportación React compilada de verdad con Vite/Tailwind: aprobada.
- Bundle inicial: **648533/675840 bytes gzip**; no se modificó el límite.
- Compilaciones de escritorio, CLI y VSIX: aprobadas.
- Codex real sobre este árbol: boceto, guía de marca, contenido, copia inglesa, formato, auditoría y respuesta/resolución de comentario aprobados. Evidencia: `.factory/sprint12-live/2026-11-18T16-10-13-535Z`.
- Revisión de integración OpenAI: dos hallazgos confirmados (grupos `value` y pins responsive), reproducidos y corregidos con pruebas rojo/verde. No se presentan las revisiones separadas de cada sprint como prueba del conjunto.

Evidencia consolidada en `.factory/shots/sprints-integration/`: reporte UI, capturas, logs, bundle, recibo de revisión y cierre de hallazgos. Todos los documentos, procesos y servidores de QA fueron aislados; no se modificaron documentos reales.

## Límites

Este cierre acredita la integración local y sus comprobaciones. No equivale a certificación nativa de Electron/Safari/Firefox ni a despliegue remoto. Los bloqueos externos previos del Sprint 8 y los límites de los formatos/exportaciones permanecen documentados. El repositorio no tiene remoto configurado; `master` se actualiza localmente.
