**Novedades de la 0.1.4:** cada preset (00 a 99) tiene cuatro variantes, A, B, C y D, que son los pads de arriba. Las flechas cambian de preset. Incluye el EQ paramétrico de tres puntos y los nombres Room, Hall y Cathedral. Tus presets anteriores se agrupan de a cuatro, partiendo por los que tenías en los pads. En Ajustes ahora puedes usar 3, 4 o 5 canales.

Misma pantalla que la versión web, con el sonido y el MIDI manejados directo por Android para bajar la latencia.

**Instalar:** descarga el archivo `.apk` desde el teléfono, ábrelo y permite instalar apps de este origen. Requiere Android 8 o superior.

**Qué cambia frente a la web**
- Motor FluidSynth con salida Oboe de baja latencia.
- Las notas del teclado van directo al motor, sin pasar por la pantalla.
- El buffer se ajusta en vivo, sin reiniciar el audio.
- Los volúmenes de los presets se pueden comparar yendo y viniendo, y se guardan todos juntos.

Probada en Android 12, 14 y 15 emulados. En un teléfono real con Android 13 funcionó, aunque por la vía normal de audio; esta versión busca la rápida. En una prueba con Android 14, el sistema cerró la app mientras estaba en segundo plano.

**Límites de esta versión**
- Acepta SF2, todavía no SF3.
- Los presets y sonidos cargados en Chrome no se traspasan: hay que cargarlos de nuevo.
- Está firmada con una llave de prueba. La versión definitiva se instalará como una app aparte.

Licencias: FluidSynth (LGPL 2.1, enlazada como biblioteca aparte), Oboe (Apache 2.0), Barlow Condensed (OFL). Se compila con `android/motores.sh` y el flujo `APK` de este repositorio.
