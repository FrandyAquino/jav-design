# Sprint 9.1 · revisión integrada Astra

2026-11-11. Rama `sprint9/prototipos-interactivos`, HEAD `3940549`, cambios sin commit.
Revisión directa del integrador GPT-6 Astra medium, provider Codex; no revisión de otro proveedor.
Alcance: spec 040, archivos propios enumerados en `sprint9-implementation.md` y corrección del borrador.
Los cambios previos de TASKS/Sprint 8 y adjuntos no forman parte del diff revisado.

## Hallazgo corregido

**P2 · El borrador podía reemplazar un enlace concurrente.** `PrototypeSection` guardaba `editing`
como índice de la lista actual. Abrir clic en `qa-nav`, reemplazar desde RPC la lista por hover,
y pulsar Guardar reemplazaba hover con el clic antiguo, sin aviso. Reproducido en Preview con
WS y RPC reales; `draft-race-red.json` conserva el resultado perdido.

Corrección: base serializada de los enlaces al abrir/añadir borrador, comparación con el snapshot
actual justo antes de enviar y aviso conservando el borrador si difiere. Remontaje por documento/id
evita trasladar un borrador a otro documento con IDs coincidentes. No cambia la política general
de concurrencia del servidor ni promete CAS frente a escrituras todavía no recibidas por el editor.

Recheck en Preview: hover preservado, borrador click intacto, aviso observado. Escenario reproducible
`prototype-draft-conflict`: exige contenido exacto, cero ops al guardar obsoleto y aviso/borrador.
Evidencia en [aceptación](sprint9-acceptance.md).

## Cobertura

- Contrato de esquema estricto, límites, permiso de propiedades y excepción acotada al campo prototype;
  IDs/segmentos reservados conservan sus guardas. Fuentes/destinos y validación del lote final.
- Duplicar página/frame, pegar entre documentos, variantes, prefijos de librerías y resolución de
  instancias. Destinos externos se eliminan al copiar; referencias rotas no ejecutan navegación.
- Catálogo MCP, set/get, firma y un undo/redo, read-only, zonas, documento de grupo e importación.
- Sesión efímera, generación de timers, capa activa, historial/overlays acotados, teclado, foco y
  invalidación por snapshot/documento; renderer existente y límites de arquitectura intactos.
- HTML explícito, datos escapados, notas omitidas, misma escena visual, listeners/timers locales y
  advertencia de recursos remotos. Se ejecutó la descarga UI con servidores detenidos.
- Paso de simplicidad: no se añadieron abstracciones, dependencias o refactors ajenos; se mantuvieron
  los tests de contrato y rojo/verde. La separación DOM/React del runtime HTML conserva core puro.
  No se considera equivalencia del runtime acreditada solo por inspección: los escenarios recorren ambos.

## Actionable Findings

Ningún hallazgo bloqueante pendiente tras la corrección. El fallo reproducido arriba está resuelto.
Los límites de plataforma y Escape nativo figuran en aceptación; no se etiquetan como pruebas aprobadas.

## Verdict

Implementación local lista para revisión del usuario, sin commit. Typecheck, 3909 pruebas, cuatro
escenarios de navegador aislado y bundle pasan en el corte final. La revisión usa directamente las
reglas de corrección, estándares, pruebas, contrato API y simplicidad; por la política del proyecto
se hizo en Astra sin duplicar agentes Astra ni enviar código a proveedores externos.
