# Jav Design · marca suministrada

`jav-design-logo-source.png` conserva el PNG RGBA enviado por el usuario el 28 de noviembre de 2026. No se redibujó ni sustituyó su símbolo.

Para los iconos se recortó el espacio transparente con el bounding box del canal alfa mayor que 1: `(86, 147, 1122, 1140)`. Se centró el resultado en un cuadrado con un 88% de ocupación y se redujo mediante Lanczos, conservando el alfa.

- `desktop/AppIcon.icon/`: icono de Icon Composer de la app de macOS (`icon.json` con relleno grafito y `Assets/logo.png`, el logo al 74 % de un lienzo 1024). electron-builder lo compila con `actool` (Xcode 26) a `Assets.car` + `CFBundleIconName` y genera el `.icns`. macOS 26 encierra en una placa gris (y recorta) cualquier icono `.icns` clásico, aunque tenga forma de squircle: sin este `.icon` el logo sale cortado en el Dock.
- `desktop/icon.png`: 1024×1024 para Windows/Linux y el Dock en desarrollo. Generado con `make-app-icon.py` (Pillow): placa squircle grafito de 824 px con el logo al 80 %.
- Tras reinstalar la app, el Dock puede seguir mostrando el icono viejo: borra `$(getconf DARWIN_USER_CACHE_DIR)com.apple.dock.iconcache` y `killall Dock`.
- `assets/icon.png`: copia de identidad del proyecto, 1024×1024.
- `src/editor/public/brand/jav-design-{16,32,64,128,180,256,512}.png`: favicon, chrome, estado de conexión, Inicio y chat. La interfaz pequeña descarga la variante de 64 px (~8 KiB), no el original de 1 MiB.

Los nombres antiguos de iconos que ya existían (`icon-dark-*`, `icon-light-*`) se actualizaron por compatibilidad. El wordmark azul «Jav» anterior se retiró; el README del repositorio muestra este logo. Las referencias activas del editor utilizan los nombres nuevos para evitar mostrar el recurso anterior desde caché. Google Sans Flex sigue siendo la tipografía del chrome; las fuentes de los documentos son independientes.
