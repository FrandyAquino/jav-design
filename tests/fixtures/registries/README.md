# Registries reproducibles

Bytes descargados el 20-11-2026. `sources.json` fija URL, SHA-256 y procedencia; los archivos LICENSE conservan la licencia MIT y atribución de cada proyecto. Los elementos no necesariamente declaran licencia en su JSON: no se modifica su contenido para añadirla.

- Oficial shadcn: catálogo completo (471 elementos), button, badge y skeleton.
- Kibo: catálogo completo (41 elementos), announcement compuesto con dependencia simple badge oficial.
- MagicUI: catálogo completo (260 elementos), shimmer-button (CSS/animación) y magic-card (motion/hooks).
- Esquemas oficiales registry.json y registry-item.json, con hashes fijados en spec 063.

Los catálogos publicados contienen `registry:example` y, en shadcn, `registry:internal`, aunque el enum del esquema instalable no los incluye. El lector los conserva como tipos explícitos; el conversor decide compatibilidad, sin convertirlos implícitamente en UI compatible.

Estos fixtures no prueban ejecución real del proveedor ni fidelidad de conversión. El cliente seguro real consultó los tres catálogos y resolvió Kibo announcement → badge oficial el 20-11-2026. No se ejecutó código del proveedor durante esa consulta.
