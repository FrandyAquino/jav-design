# Sprint 9.2 · revisión integrada Astra

2026-11-11. Revisión directa GPT-6 Astra medium, provider Codex, sobre `sprint9/motion`, HEAD
`3940549` más WIP. Scope: spec 041 y contribución enumerada en `sprint9-motion-implementation-result.json`.
9.1 es la base local preservada; no se revisó como si fuera una nueva implementación de 9.2.

## Cobertura

- Esquema estricto, dominios numéricos/color/tiempo, límites por pista y total; evaluación pura,
  extremos, hold y easing cuadrático; remapeo en duplicación/pegado/librerías e instancias sin herencia.
- Validación sobre batch final y referencias borradas inertes. Persistencia/importación/undo/redo.
- RPC set/get/export, comparación `expected` dentro de BATCH_GUARD, firma, zonas, read-only/grupo,
  catálogo y permisos; exportación sin rutas en el renderer y escritura mediante sandbox MCP.
- Timeline/preview efímeros, borrador, guardado propio/concurrente, cancelación por documento/revisión,
  RAF, foco y edición de keyframes; renderer existente y montaje mediante factory registrado en App.
- WebCodecs/muxers, validación previa de códec y dimensiones, timestamps/duración, GIF y native/raster
  Lottie; salida acotada, cancelación de esperas y limpieza de encoder/DOM/cupo.
- Tests, escenarios reales y archivos de salida contrastados por el integrador. No se confunde
  magic/JSON válido con reproducción: MP4/WebM/GIF/Lottie se decodificaron y midieron por píxeles.

## Actionable Findings

Sin defectos bloqueantes confirmados en este corte. No se requirieron cambios adicionales al producto
durante la aceptación independiente. La prueba inicial de vídeo HTTP del integrador no permitía seek:
el tiempo observado regresaba a cero. Los mismos bytes cargados en Blob sí buscan y reproducen los
fotogramas correctos. Se corrigió exclusivamente el fixture de QA, conservando la evidencia inicial.

La consola de Preview observó avisos CSP `base-uri 'none'` durante rasterización: el helper previo
`html-to-image/src/util.ts:resolveUrl` crea un elemento base en un documento auxiliar. No se relajó CSP,
no hubo pérdida visual en los fixtures verificados y no se declara consola vacía. La captura de todas
las fuentes/imágenes posibles no está certificada por estos fixtures; es un límite de cobertura explícito.

## Simplicidad y riesgos residuales

La solución reutiliza NodeView, batch, puente, raster y validación de exportación existentes. No introduce
servidor externo, ffmpeg global, captura de pantalla ni otro motor de diseño. Los codificadores son
dependencias diferidas; el runtime no importa lottie-web para reproducir el editor. Se conservaron los
tests y sus pruebas de resultado, sin refactors ajenos a 9.2.

No se hizo un barrido de rendimiento al presupuesto máximo. El subconjunto Lottie editable es limitado;
la alternativa raster se comunica. GIF pierde transparencia y cuantiza color/tiempo. Códecs dependientes
del navegador se verifican antes de comenzar. Plataformas no ejecutadas siguen sin aprobación.

## Verdict

Lista la implementación local para revisión del usuario, sin staging ni commit. Typecheck, 3919 pruebas,
bundle y siete escenarios aislados pasan. Preview independiente acredita UI y las cuatro descargas.
La revisión se realizó en el integrador Astra, conforme a la política de no duplicar otro Astra;
no hubo revisión de otro proveedor ni se le atribuye independencia entre modelos.
