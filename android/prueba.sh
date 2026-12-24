#!/usr/bin/env bash
# Instala la APK en un emulador, la enciende, toca unas teclas y revisa que suene sin errores.
set -uo pipefail
mkdir -p prueba; APP=cl.chungungolabs.nodaw.prueba
adb install -r salida/*.apk || exit 1
adb shell settings put global window_animation_scale 0
adb logcat -c
adb shell am start -W -n $APP/cl.chungungolabs.nodaw.Principal
ver() { adb shell uiautomator dump /sdcard/v.xml > /dev/null 2>&1; adb pull -q /sdcard/v.xml prueba/v.xml > /dev/null; }
# toca el elemento cuyo texto o descripción es $1
tocar() { ver; local p; p=$(python3 - "$1" <<'P'
import re,sys
for n in re.findall(r'<node [^>]*>',open('prueba/v.xml',encoding='utf-8').read()):
    if f'text="{sys.argv[1]}"' in n or f'content-desc="{sys.argv[1]}"' in n:
        a,b,c,d=map(int,re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',n).groups()); print((a+c)//2,(b+d)//2); break
P
); [ -n "$p" ] && adb shell input tap $p && echo "toque: $1 ($p)" || echo "no encontré: $1"; }
foto() { adb exec-out screencap -p > "prueba/$1.png"; }
for i in $(seq 1 20); do ver; grep -q Encender prueba/v.xml && break; sleep 3; done
foto 1-inicio; tocar Encender
for i in $(seq 1 20); do sleep 2; ver; grep -q 'Mute Piano' prueba/v.xml && break; done
sleep 2; foto 2-mezclador
tocar Teclas; sleep 1
S=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1); A=${S%x*}; B=${S#*x}; W=$((A>B?A:B)); H=$((A>B?B:A))
adb shell input swipe $((W/2)) $((H*95/100)) $((W/2)) $((H*95/100)) 1500 & sleep 1; foto 3-tocando; wait
tocar Ajustes; sleep 1; foto 4-ajustes; ver; cp prueba/v.xml prueba/ajustes.xml
adb shell input keyevent BACK; sleep 1; tocar 'Preset siguiente'; sleep 1; foto 5-siguiente
adb shell input keyevent HOME; sleep 2; adb shell am start -W -n $APP/cl.chungungolabs.nodaw.Principal; sleep 3; foto 6-regreso
adb logcat -d > prueba/logcat.txt
grep -E ' (NoDAW|NoDAWweb|fluidsynth) *:' prueba/logcat.txt | tail -60
echo "--- fallos"; grep -E 'FATAL EXCEPTION|Fatal signal|UnsatisfiedLink|NoDAWweb: ERROR' prueba/logcat.txt && exit 1
adb shell pidof $APP || { echo 'la app se cerró'; exit 1; }
grep -q 'salida: ' prueba/logcat.txt || { echo 'no se abrió el audio'; exit 1; }
grep -q 'sonido inc: .* 5 instrumentos' prueba/logcat.txt || { echo 'no cargó los sonidos'; exit 1; }
python3 - <<'P'
import re
t=open('prueba/ajustes.xml',encoding='utf-8').read(); print([x for x in re.findall(r'(?:text|content-desc)="([^"]+)"',t)][:60])
P
echo listo
