# Analíticas de enlaces compartidos

El propietario puede crear un snapshot con analíticas opcionales y consultar aperturas consentidas y tiempo visible aproximado por frame raíz visible (sin notas). Los enlaces siguen siendo locales; los HTML descargados no registran actividad.

La vista con analíticas es un envoltorio de confianza separado del diseño. Antes de empezar muestra el aviso y pide «Ver y compartir estadísticas»; también permite abrir la copia sin analíticas. Cada frame se presenta en un iframe `srcdoc` sandbox sin permisos, con el CSP inerte del snapshot. Solo el envoltorio ejecuta un script fijo autorizado por nonce. Nunca se ejecuta contenido del diseño.

El servidor conserva agregados por snapshot en archivos privados y sesiones efímeras acotadas. No guarda identidades, IP, cookies ni sesiones en disco. Una apertura significa una sesión consentida, no una persona única. El tiempo se estima mediante pulsos mientras la ventana tiene foco y está visible, un solo frame a la vez, limitado además por el reloj monotónico del servidor. Secuencias duplicadas o antiguas no suman. El cierre puede perder el último pulso; pestañas suspendidas no acumulan tiempo ilimitado.

Las rutas públicas solo aceptan eventos para un enlace activo y nunca devuelven agregados. Requieren Origin exacto y JSON; revocar elimina estadísticas, frames y sesiones. La consulta de métricas permanece en el WebSocket del editor. No cambian los permisos de agentes ni el bind local.

Límites: 100 frames, 40 MiB sumando sus HTML, 512 sesiones simultáneas, 30 minutos por sesión, un pulso de máximo 5 segundos, agregados numéricos saturados. Archivo original y descargas conservan el contrato previo sin scripts. Los errores de lectura, persistencia o revocación se muestran y no se presentan como métricas válidas.

Verificación: almacenamiento temporal real y reinicio; sesiones/duplicados/tiempo/foco/revocación; HTTP Origin y rutas; aislamiento de diseño hostil y descarga inerte; UI de cero, carga, error y datos.

## Recursos incorporados del diseño

El contenedor permite únicamente `data:` en `img-src` y `font-src`, porque el iframe `srcdoc` hereda su política además de la CSP inerte del snapshot. No permite recursos de imagen o fuente de red. El iframe conserva `sandbox=""`, sin scripts ni mismo origen. La QA real comprueba una imagen SVG incorporada y una WOFF2 de Inter cargada, además del rechazo de scripts y la opacidad desde el contenedor.
