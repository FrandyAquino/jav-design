---
name: jav-reference-analysis
description: Referencia para medir referencias visuales y observar interacciones de aplicaciones de escritorio para Jav Design, distinguiendo evidencia real de inferencias. Úsalo cuando el encargo pida estudiar otra app como referencia (solo observación).
user-invocable: false
---

# jav-reference-analysis

1. Registra aplicación, versión visible, fecha, plataforma, dimensiones de captura y escala. No asumas que píxel de imagen equivale a píxel CSS.
2. Conserva capturas originales fuera de archivos de usuario; identifica el estado de cada captura. Los árboles accesibles pueden incluir controles ocultos: contrasta bounds con imagen y estado.
3. Mide agrupación de herramientas, altos, separaciones, radios y superficies en zonas planas. La familia tipográfica requiere estilos, metadata o una fuente oficial; el aspecto de una letra no la identifica de forma concluyente.
4. Para interacción usa observar → acción → observar. Evita mutaciones en documentos reales. Registra menú, tecla, resultado, cancelación y foco final. Una acción entregada no demuestra efecto.
5. Para movimiento registra vídeo o una secuencia temporal con reloj y herramienta. Sin eso, duración/easing/resortes son INFERIDOS o decisiones propuestas; no los derives de una captura.
6. Sintetiza patrones transferibles sin copiar código ni assets de terceros. Guarda los límites explícitos.

Formato: superficie | estado/disparador | propiedad/valor | método | evidencia | certeza. Sigue [specialists.md](../../../docs/design/specialists.md).

