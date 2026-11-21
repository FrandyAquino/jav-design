# Ediciones, nodos y renders · 2026-11-20

Ampliación sobre `a8c2c45`, con tres agentes OpenAI en paralelo y coordinación central. Se distinguen operaciones solicitadas, IDs tocados por validación, cambios efectivos, suscripciones y renders reales. No se editaron documentos de usuario.

## Qué estaba pasando

En un documento sintético de 1.107 nodos, un resize de 50 hijos y su contenedor produce 51 patches. Para conservar el límite de operaciones y un solo deshacer, se convierten en un reemplazo del subárbol: `changed` enumera 1.001 IDs para validación, pero solo 51 cambian semánticamente y en el cliente. Una edición ordinaria cambia un nodo y la identidad de su ancestro; no equivale a repintar todos los descendientes.

Se conserva `changed` por compatibilidad y seguridad. Los lotes formados exclusivamente por reemplazos calculan `effectiveChanged` cuando difiere, y actividad/presencia usan los IDs efectivos. Los lotes mixtos y movimientos conservan los IDs originales: un movimiento se representa en el orden del padre, no necesariamente en los atributos del nodo movido. Esto reduce señales visuales sobre nodos intactos, sin debilitar permisos, zonas ni validadores.

## Cambios medidos

Fixture de 10.000 nodos dentro de una raíz; diez usan una variable. Chrome, cinco muestras de CPU por escenario sin instrumentación de fibras; conteo de renders en otra ejecución con tres muestras.

| Acción | Renders antes | Después | CPU mediana antes → después |
|---|---:|---:|---:|
| Variable sin uso | 10.001 | 0 | 47,89 → 11,94 ms |
| Variable usada por diez nodos | 10.001 | 10 | 49,31 → 15,97 ms |
| Edición local | 2 | 2 | 16,52 → 16,00 ms |
| Edición de raíz | 1 | 1 | 22,76 → 22,41 ms |
| Edición de otra página | 0 | 0 | 8,69 → 8,33 ms |
| Tema global | 10.001 | 10.001 | 107,81 → 115,46 ms |

El beneficio medido se concentra en variables: aproximadamente 75 % y 68 % menos CPU. No se atribuye una mejora a diferencias pequeñas de edición local. El tema global mantiene propagación por contexto y su muestra fue un 7 % más lenta; no se presenta como optimizado. Estas cifras son cargas sintéticas, no latencia del proveedor de IA ni una garantía para todo documento.

- Recursos por nodo siguen aliases en todos los modos, referencias ausentes, pinturas anidadas y máscaras. Un cambio ajeno conserva identidad; no se devuelve un documento obsoleto.
- Patches y edición de texto notifican por ID. Un listener por nodo recibe 1 callback para un patch y 2 al cambiar el nodo editado. NodeView tiene dos listeners: 2/4 callbacks, más consumidores de máscara. Son callbacks, no renders.
- Constraints evita medir hijos con dimensiones numéricas: 1.000 llamadas a `sizeOf` pasan a 0. Grupos y tamaños no numéricos conservan la medición necesaria.
- Un batch sin cambio semántico valida todas las guardas y confirma por identidad. No añade undo, no borra redo, no guarda ni genera checkpoint/actividad. Publica el mismo documento para que los clientes limpien los patches provisionales; sigue existiendo transporte y recorrido de selectores. Solo se ignora el timestamp automático al comparar.

## Verificación y límites

Typecheck y suite completa: **4.266 pruebas aprobadas**, cero fallos, canceladas u omitidas, concurrencia 4. Revisión independiente de dependencias del renderer y del no-op; corregida la omisión de movimientos en actividad antes del cierre.

Electron macOS arm64 empaquetado reproduce exactamente los conteos 2/1/0/0/10/10.001 en tres muestras. Los tiempos instrumentados nativos no acreditan una mejora de CPU. Ocho escenarios UI cubren aliases, temas heredados, instancias y máscaras; la exportación comprueba cuatro cajas ±1 px y ocho muestras de color en canvas, HTML y React compilado.

Las pruebas nuevas cubren paridad entre recursos completos/proyectados para gradientes, pathText y tablas; aliases/modos; retirada y reconexión de suscriptores; no-op con redo; guardas asíncronas y CAS; ack por delta vacío seguido de un delta real con revisiones correctas. Bundle inicial: 467.444/675.840 bytes gzip, sin elevar el límite.

El servidor aún clona el documento completo en `applyOps` para la transacción mutable y atómica. El culling sigue por raíces y un cambio global de tema aún afecta el árbol completo. No se añadió virtualización arbitraria de hijos ni se alteró el contrato de mutabilidad de core. El nuevo no-op se aplica a `batch`; otros métodos de escritura conservan su comportamiento. En documentos de librería compartida, el ack puede activar la notificación existente de librería, limitada en frecuencia.

El cálculo adicional del delta para un reemplazo de 1.001 nodos costó 0,55 ms de mediana en 50 muestras calientes, frente a 1,99 ms de `applyOps`. Es un coste adicional para una señal de actividad correcta, no una aceleración del batch. Una actualización ordinaria evita ese cálculo adicional.

Evidencia seleccionada en [node-fanout-evidence](node-fanout-evidence/); registros completos, capturas y builds en `.context/node-fanout/`. App: `release/mac-arm64/Jav Design.app`; sin publicación remota ni sustitución de instalaciones en `/Applications`.
