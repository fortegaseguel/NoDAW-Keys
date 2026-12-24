# NoDAW Keys

Convierte un controlador MIDI vacío en un teclado completo, desde el celular y sin DAW.

**Abrir en Chrome para Android:** https://fortegaseguel.github.io/NoDAW-Keys/

## Cómo se usa

1. Conecta el controlador por USB (adaptador OTG) y la salida de 3,5 mm.
2. Toca **Encender** y acepta el permiso MIDI.
3. Sube los faders para mezclar capas. Un fader en cero duerme su canal y no gasta procesador.
4. Toca el nombre de un canal para cambiar el instrumento o cargar tu propio SF2 o SF3.

## Presets y pads

- Hay 100 posiciones, del 00 al 99. Las flechas de las orillas recorren las que están en uso.
- Para crear uno: toca el número, elige una posición vacía, **Nuevo preset**, y carga un sonido en cada canal desde ese mismo panel. Puedes elegir varios archivos a la vez.
- Los 4 pads de arriba cargan un preset completo con un toque. Mantén apretado un pad para elegir cuál carga, o arrástralo sobre otro para cambiar el orden.
- Toca el número para abrir la lista: ahí nombras, eliges color, copias, eliminas y arrastras presets a otro número. Para asignar, elige un preset y toca el pad donde lo quieres.
- Arrastra el nombre de un canal sobre otro para intercambiarlos.
- Los sonidos de cada canal se guardan solos. Los niveles, los mutes, la reverb y el volumen se guardan con **Guardar**. **Solo** es momentáneo.
- Las notas sostenidas al cambiar terminan con el sonido anterior.
- **Parar notas** apaga de golpe todas las notas, por si una queda pegada.

El fader **Volumen** es el de cada preset: sirve para emparejar de oído los presets entre sí. Mientras comparas, los volúmenes que muevas se conservan al ir y volver entre presets (el pad muestra un punto blanco); **Guardar** los guarda todos juntos. Al cerrar la app sin guardar, se descartan. El volumen general se ajusta en el dispositivo o en la mesa.

La reverb tiene su propio fader junto al volumen. Toca su nombre para elegir sala, salón o catedral.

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

Para compilarla: `ANDROID_NDK=/ruta/al/ndk android/motores.sh` y luego `gradle -p android assembleRelease`. GitHub lo hace solo con cada cambio.
