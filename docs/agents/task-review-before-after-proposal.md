# Propuesta: antes/después visual en «Revisar cambios» (sin implementar)

Estado: propuesta para decisión del propietario. U5 publica solo el resumen de cambios (ids, nombres de capa, nombres de propiedades), la captura del estado actual y la evidencia vigente. Este documento describe qué haría falta para mostrar una imagen anterior al encargo y por qué no entra en U5.

## Por qué no reutilizar el punto de control

`RevertRecord` guarda, por unidad, el valor base y el último del agente para deshacer de forma segura. Reconstruir una imagen «antes» en el editor exigiría enviarle esos valores (textos, rellenos, imágenes) y AGENTS.md lo prohíbe: «El editor nunca recibe valores del punto de control». Además, con ediciones humanas intercaladas, el resultado sería «el documento actual sin las unidades del agente», no el estado histórico real.

## Diseño propuesto: instantáneas visuales acotadas en el servidor

1. **Momento.** Al abrir un encargo (`CheckpointRecorder.open`), antes de su primer commit, el servidor pide al editor dueño una captura de las raíces que el encargo vaya a tocar. Como se desconocen de antemano, la alternativa es capturar en el primer commit propio cada raíz recién tocada usando `prev`, lo que exige renderizar un documento que ya no está en pantalla.
2. **Render.** Sin render en el servidor, la captura depende del editor (`EditorHub.bridge.request`) y de que tenga abierta la revisión `prev`. Un render en Chrome aislado, como `jav_preview_design` (HTML estático sin red ni scripts), es la opción robusta: no depende de la ventana y no envía valores al editor, solo PNG.
3. **Almacenamiento.** PNG por raíz, hasta 640 px de lado y 300 KiB, como máximo 8 raíces por encargo y solo para los 3 encargos visibles por hilo (máx. ≈ 7 MiB por hilo). Se guardaría en `JAV_PRIVATE_DIR` con permisos 0700/0600 y escritura atómica, y se borraría al recortar el punto, deshacer o borrar el hilo.
4. **Entrega.** Un nuevo mensaje del WS del editor, ligado a hilo, punto y `docId`, devuelve el PNG con su revisión de origen. La tarjeta lo rotula «Antes del encargo (revisión X)» junto a «Captura actual».

## Costes y riesgos

- **Disco y privacidad:** las imágenes contienen el diseño y pueden incluir datos sensibles del documento. Deben vivir fuera de `documents/`, excluirse de exportaciones y copias, y borrarse con el hilo. Reiniciar: o se conservan (más disco) o se pierden (histórico sin imagen).
- **Coste del render:** cada encargo añade un render por raíz antes de escribir, con impacto en la latencia del primer cambio visible (`docs/sprints/performance.md`).
- **Seguridad:** el renderer aislado debe seguir C1–C5 (sin red ni scripts, perfil temporal). El PNG es un dato y nunca debe llegar a los agentes.
- **Corrección:** la imagen «antes» corresponde a `prev` del primer commit del encargo. Ediciones humanas anteriores al encargo quedan dentro y eso es correcto. Las ediciones humanas intercaladas no se reflejan en ninguna de las dos imágenes; hay que indicarlo.

## Decisiones pendientes

Render en servidor o en editor, presupuesto de disco, persistencia tras reiniciar y si la comparación debe ofrecer superposición o solo imágenes lado a lado.
