# NoDAW Keys

Convierte un controlador MIDI vacío en un teclado completo, desde el celular y sin DAW.

**Abrir en Chrome para Android:** https://fortegaseguel.github.io/NoDAW-Keys/

## Cómo se usa

1. Conecta el controlador por USB (adaptador OTG) y la salida de 3,5 mm.
2. Toca **Encender** y acepta el permiso MIDI.
3. Sube los faders para mezclar capas. Un fader en cero duerme su canal y no gasta procesador.
4. Toca el nombre de un canal para cambiar el instrumento o cargar tu propio SF2 o SF3.

## Presets

- Las flechas de las orillas pasan al preset anterior o siguiente. El número y el nombre se ven arriba a la izquierda.
- Los botones 1 a 4 llevan directo a los presets que elijas. Mantén apretado uno para asignarle el preset en uso.
- Toca el número para nombrar, duplicar, ordenar, eliminar o asignar presets.
- Los sonidos de cada canal se guardan solos. Los niveles, los mutes y la reverb se guardan con **Guardar**; si cambias de preset sin guardar, vuelven a como estaban.
- Las notas sostenidas al cambiar terminan con el sonido anterior.

La reverb tiene su propio fader junto al master. Toca su nombre para elegir sala, salón o catedral.

Doble toque en un fader lo deja en 0 dB. En **Ajustes** están la cantidad de canales, la velocidad del audio y la prueba de exigencia.

Tus sonidos se guardan solo en el dispositivo. No funciona en iPhone ni iPad.

## Archivos

- `index.html`, `estilo.css` y `app.js`: la aplicación.
- `prueba.sf2`: cinco sonidos sintetizados para este proyecto (piano, cuerdas, pad, campanas y órgano).
- `spessasynth_lib.js` y `spessasynth_processor.min.js`: motor [spessasynth_lib](https://github.com/spessasus/spessasynth_lib), licencia Apache 2.0 (`LICENSE-spessasynth.txt`).
- `barlow-condensed-*.woff2`: tipografía Barlow Condensed (`LICENSE-barlow.txt`).
