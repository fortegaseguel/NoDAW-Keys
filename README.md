# NoDAW Keys · prueba de latencia

Convierte un controlador MIDI vacío en un teclado completo, desde el celular y sin DAW. Esta es la etapa 1: medir la latencia.

**Abrir en Chrome para Android:** https://fortegaseguel.github.io/NoDAW-Keys/

## Cómo probar

1. Conecta el teclado MIDI por USB (adaptador OTG) y la salida de 3,5 mm.
2. Toca **Encender sonido y MIDI** y acepta el permiso.
3. Toca. Prueba **Mínima**, **Normal** y **Estable**.
4. Enciende capas de a una y usa **Exigir 10 s**.
5. Toca **Copiar resultado**.

Los archivos SF2 se leen en el dispositivo y no se suben. No funciona en iPhone ni iPad.

## Archivos

- `index.html` y `app.js`: la aplicación.
- `prueba.sf2`: dos sonidos sintetizados para este proyecto.
- `spessasynth_lib.js` y `spessasynth_processor.min.js`: motor [spessasynth_lib](https://github.com/spessasus/spessasynth_lib), licencia Apache 2.0 (`LICENSE-spessasynth.txt`).
