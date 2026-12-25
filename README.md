# NoDAW Keys

Convierte un controlador MIDI vacío en un teclado completo, desde el celular y sin DAW.

**Abrir en Chrome para Android:** https://fortegaseguel.github.io/NoDAW-Keys/

## Cómo se usa

1. Conecta el controlador por USB (adaptador OTG) y la salida de 3,5 mm.
2. Toca **Encender** y acepta el permiso MIDI.
3. Sube los faders para mezclar capas. Un fader en cero duerme su canal y no gasta procesador.
4. Toca el nombre de un canal para cambiar el instrumento o cargar tu propio SF2 o SF3.

## Presets y pads

- Hay 100 presets, del 00 al 99, y cada uno tiene cuatro variantes: A, B, C y D. Los 4 pads de arriba cargan las variantes del preset actual.
- Las flechas de las orillas pasan al preset vecino y conservan la variante. Si no existe, cargan la primera disponible.
- Para crear: toca el número, elige un puesto libre y **Crear variante**. Ahí mismo nombras, eliges color y cargas los sonidos.
- Mantén apretado un pad para editarlo, o arrástralo sobre otro para cambiar el orden. En la lista puedes mover variantes, o el preset completo desde su número.
- Arrastra el nombre de un canal sobre otro para intercambiarlos.
- Los sonidos de cada canal se guardan solos. Los niveles, los mutes, la reverb y el volumen se guardan con **Guardar**. **Solo** es momentáneo.
- Al cambiar, lo anterior se desvanece en unos 2 segundos, como los trails de una pedalera.
- **Stop** apaga de golpe todas las notas, por si una queda pegada.

El fader **Volumen** es el de cada variante: sirve para emparejar de oído las variantes entre sí. Mientras comparas, los volúmenes que muevas se conservan al ir y volver entre ellas (el pad muestra un punto blanco); **Guardar** los guarda todos juntos. Al cerrar la app sin guardar, se descartan. El botón **EQ** abre el ecualizador paramétrico de tres puntos y el nivel general, que valen para todos los presets.

La reverb tiene su propio fader junto al volumen. Toca su nombre para elegir Room, Hall o Cathedral.

El nombre del teclado conectado se ve bajo el preset. Si se desconecta, aparece un aviso rojo, se apagan las notas y se reconecta solo al volver el cable.

Doble toque en un fader lo deja en 0 dB. En **Ajustes** están la cantidad de canales, la latencia (tamaño del buffer) y la prueba de exigencia.

Tus sonidos se guardan solo en el dispositivo. No funciona en iPhone ni iPad.

## Archivos

- `index.html`, `estilo.css` y `app.js`: la aplicación.
- `prueba.sf2`: cinco sonidos sintetizados para este proyecto (piano, cuerdas, pad, campanas y órgano).
- `spessasynth_lib.js` y `spessasynth_processor.min.js`: motor [spessasynth_lib](https://github.com/spessasus/spessasynth_lib), licencia Apache 2.0 (`LICENSE-spessasynth.txt`).
- `barlow-condensed-*.woff2`: tipografía Barlow Condensed (`LICENSE-barlow.txt`).

## App para Android

Hay una APK de prueba, con menos latencia, en [Releases](https://github.com/fortegaseguel/NoDAW-Keys/releases). El código está en `android/` y usa los mismos archivos de la interfaz.

> ⚠️ **Es una versión de prueba, no la definitiva.** Descárgala solo desde los Releases de este repositorio y usa la más reciente; las anteriores quedan como historial.
>
> Está firmada con una llave de prueba que es pública (`android/prueba.jks`). Por eso la firma **no demuestra quién hizo la APK**: no instales copias que lleguen por otros sitios, mensajes o grupos. La versión definitiva tendrá una llave privada y se instalará como una app aparte.

Para compilarla: `ANDROID_NDK=/ruta/al/ndk android/motores.sh` y luego `gradle -p android assembleRelease`. GitHub lo hace solo con cada cambio.

## Licencias

`LICENSE-barlow.txt` (OFL 1.1) cubre solo la tipografía Barlow Condensed y `LICENSE-spessasynth.txt` (Apache 2.0) solo el motor de sonido de la versión web. Ninguna de las dos se aplica al resto del proyecto, que por ahora no tiene una licencia propia publicada.
