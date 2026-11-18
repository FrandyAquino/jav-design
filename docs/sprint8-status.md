# Sprint 8 · cierre local

Implementación entregada en **c36caac**, rama `sprint8/presentar`, el 2026-11-11. Se cierra el trabajo local
solicitado; las comprobaciones externas enumeradas abajo permanecen abiertas, sin atribuirles una aprobación
ni una dispensa. No se ha hecho push ni publicación.

## Entrega

Presentador y público, notas/temporizador, zoom/paneo/tour, láser/dibujo/foco, transiciones y Smart Animate;
plantillas y decks desde brief con agentes; PPTX con textos y formas editables, notas opt-in y avisos de raster.
Se corrigieron la cancelación indebida de transiciones, la cola bloqueada al cancelar y los rasters transparentes.

## Evidencia aceptada

- **3.897/3.897** pruebas y typecheck aprobados en la última ejecución del integrador; cero fallos/skips.
- Bundle inicial **675.812/675.840 bytes gzip**, margen 28 bytes; no se elevaron los topes.
- [Navegador real](sprint8-acceptance.md): transiciones/público, plantillas/textos largos, notas y PPTX real.
- [Codex real](sprint8-live-acceptance.md): gpt-6.1-sol/medium, cuatro slides en 28,25 s, un lote/un undo;
  PPTX con cuatro slides, 27 formas nativas y 17 bloques de texto, sin imágenes. Cambio de revisión durante raster
  aborta sin descarga, limpia y permite reexportar 60 rasters visibles.
- [Electron empaquetado](sprint8-desktop-acceptance.md): macOS arm64, smoke general y de presentación aprobados;
  público about:blank/jav-audience único, sincronización, fullscreen de audiencia y editor en modo de una ventana,
  dos PPTX con seis formas nativas y dos textos cada uno; notas opt-in y validadores OOXML aprobados.
- Paquete local `release/mac-arm64/Jav Design.app`, firma ad hoc verificada. SHA256 de app.asar:
  `33f247de57a20e11b52dbae43f768c53975f134b301b37503219665d71dda5cc`.

El integrador contrastó logs, artefactos, hashes y capturas. Las pruebas reales complementan los dobles de DOM;
el raster que nunca resuelve conserva cobertura simulada, no se presenta como avería real observada.

## Seguimiento externo

Estado comprobado el 2026-11-11; **bloqueado, no aprobado ni dispensado**:

- PowerPoint: no está instalado y la persona confirmó que no dispone de licencia para probar edición real.
- Segunda pantalla/proyector: macOS detecta solo la pantalla interna y la persona confirmó que no está disponible.
- F del editor con público abierto y foco físico: Accesibilidad continúa denegada; la persona no puede habilitarla ahora.
- Safari 27.0.1: WebDriver rechaza la sesión hasta habilitar «Allow remote automation» en los ajustes de Safari.
- Firefox 160.0: binario oficial firmado por Mozilla, descargado a un directorio temporal; falla antes de abrir el editor con
  `Operation not permitted` y `Could not find profile folder`. No se desactivó sandbox ni se eludió la restricción.

La matriz real de Safari/Firefox está **UNRUN**. Entorno, fixtures, errores exactos y pasos para reanudar en
[sprint8-cross-browser-acceptance.md](sprint8-cross-browser-acceptance.md). Build, typecheck y 3.897 pruebas pasan,
pero no sustituyen la aceptación en estos navegadores. Servidores/drivers propios detenidos y DMG desmontado.

El fullscreen de una ventana y el del público sí pasaron en Electron. OOXML válido y objetos editables en XML
no prueban fidelidad de Office. No se instalaron aplicaciones globalmente, cambiaron permisos ni debilitó seguridad.

El cierre local no es una certificación de estos entornos. Sus tareas siguen abiertas en TASKS.md.
Los adjuntos de `documents/` y la planificación previa del Sprint 16 quedan fuera de los commits de este sprint.
