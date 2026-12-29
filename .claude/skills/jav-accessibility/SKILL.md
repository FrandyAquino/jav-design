---
name: jav-accessibility
description: Referencia de accesibilidad real de flujos del editor Jav Design (teclado, foco, semántica, contraste, reduced motion) con límites de la evidencia. Úsalo cuando revises o rompas un flujo del chrome y necesites la lista completa de comprobaciones; el resumen vive en jav-critique-app.
user-invocable: false
---

# jav-accessibility

1. Lee AGENTS.md, DESIGN.md y [specialists.md](../../../docs/design/specialists.md). Acota flujos y estado inicial reproducible.
2. Recorre Tab/Shift+Tab, Enter/Espacio, flechas donde corresponda y Escape. Verifica cierre de la capa superior y retorno al disparador, incluyendo menús anidados.
3. Comprueba nombres accesibles de iconos, aria-expanded/selected/pressed/disabled, asociación label/input, errores y status. Disabled debe impedir acción; aria-disabled por sí solo no la bloquea (el manejador debe ignorarla, como `IconButton` del Inspector). No pongas `disabled` nativo en un botón que puede tener el foco al deshabilitarse: el foco cae en `<body>`.
4. Prueba diálogos modales, foco inicial, fondo inerte y recuperación tras cierre o error. No confundas dialog no modal con modal.
5. Mide contraste efectivo AA: texto normal 4.5:1, texto grande 3:1, componentes/foco 3:1 donde corresponda. Documenta excepciones de WCAG y estados inactivos en vez de aplicar ratios indiscriminadamente.
6. Comprueba áreas de objetivo de 24 CSS px o separación/excepción equivalente, panel estrecho, texto largo, zoom de interfaz y ambas apariencias.
7. Ejecuta movimiento reducido por SO y por preferencias; revisa cancelación e interrupción de entrada repetida. Marca lector de pantalla NO VERIFICADO si no se probó realmente.

Reporte por hallazgo: severidad, flujo/archivo, reproducción, evidencia, criterio, arreglo mínimo. No emitir certificación global desde un subconjunto.

