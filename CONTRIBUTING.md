# Contribuir a Jav Design

Abre un pull request contra `main`. Si corriges un issue, enlázalo con `Closes #123`, explica la causa e incluye una prueba que reproduzca el fallo antes del arreglo y pase después. Si el fallo requiere una interfaz o un dispositivo real, documenta los pasos y el resultado observado. Usa datos sintéticos y oculta credenciales.

## Antes de enviar

Con Node 24.22.2 y npm, ejecuta `npm ci` y, con `CHROME_PATH` apuntando al ejecutable de Chrome, `npm run ci`. Ese comando cubre la suite general. GitHub añade las comprobaciones de omisiones, dependencias, workflows, extensión, rendimiento, macOS y el límite de advertencias. Comprueba los casos límite del cambio y revisa el diff de los archivos generados. Si modificas el editor, incluye las capturas indicadas en [AGENTS.md](AGENTS.md).

## Qué exige GitHub

`CI obligatoria` reúne cuatro resultados. Un fallo, una cancelación o una omisión impide aprobar la comprobación.

- **Workflows y dependencias** valida Actions con actionlint, comprueba los espacios en blanco con `git diff --check` y audita tanto la raíz como `extension/` frente a la revisión base. Rechaza avisos nuevos de gravedad alta o crítica por paquete, versión y ubicación, incluidos los de desarrollo. Si no se obtiene un informe válido, falla. Cambiar a otra versión todavía afectada cuenta como aviso nuevo.
- **Suite completa** ejecuta tipos, build, pruebas con Chrome y comprobaciones de arquitectura, evaluación de diseño, peso del bundle, lint, tipos de la extensión y empaquetado VSIX. El tope inicial de 166 advertencias corresponde a `f56c5e5b`. Evita añadir avisos aunque otros desaparezcan.
- **Navegador** prueba proyectos con Arc, MCP, exportaciones, selección, arrastre, envío con proveedor simulado y fidelidad y latencia de las capturas. Los [presupuestos de CI](docs/sprints/performance.md) se calibran con ejecuciones anteriores. Los informes sintéticos se conservan 14 días.
- **macOS 26 Intel** ejecuta la prueba específica del sandbox que Linux omite, construye la aplicación x64 y verifica los recursos, el recibo y la firma ad hoc. La validación en Apple Silicon, la publicación y las pruebas de la interfaz en escritorio son pasos independientes.

Actualiza la rama si avanza `main` y resuelve las conversaciones pendientes. Revisa la evidencia de regresión antes de integrar. GitHub comprueba los resultados automáticos, pero la revisión humana determina si se resolvió el problema.

## Mantenimiento

En las reglas de `main` exige PR, conversaciones resueltas, los cuatro trabajos y `CI obligatoria` de GitHub Actions con la rama al día, sin excepciones para los checks. Impide borrar la rama y forzar pushes. Mantén la revisión de los archivos de [CODEOWNERS](.github/CODEOWNERS) separada de los checks para que el administrador pueda integrar sus propios PR verdes.

Si cambian los trabajos, actualiza las dependencias y la lista de resultados de `required` en [ci.yml](.github/workflows/ci.yml). Coordina cualquier cambio de nombre de las cinco comprobaciones con la regla remota. Los PR se ejecutan con permisos de lectura, sin secretos de distribución y sin instalar la aplicación en producción.
