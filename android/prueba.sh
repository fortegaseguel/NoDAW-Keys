#!/usr/bin/env bash
# Instala la APK en un emulador y la prueba por dentro (ver prueba.mjs).
set -uo pipefail
mkdir -p prueba; APP=cl.chungungolabs.nodaw.prueba; A="timeout 60 adb"
$A install -r salida/*.apk || exit 1
$A logcat -c
$A shell am start -W -n $APP/cl.chungungolabs.nodaw.Principal
sleep 8; PID=$($A shell pidof $APP | tr -d '\r'); echo "proceso: $PID"
$A forward tcp:9222 localabstract:webview_devtools_remote_$PID
timeout 180 node android/prueba.mjs; R=$?
$A shell input keyevent HOME; sleep 2; $A shell am start -W -n $APP/cl.chungungolabs.nodaw.Principal; sleep 3
timeout 60 node android/prueba.mjs regreso || R=1
$A logcat -d > prueba/logcat.txt
grep -E ' (NoDAW|NoDAWweb|fluidsynth) *:' prueba/logcat.txt | tail -50
echo '--- fallos'; grep -E 'FATAL EXCEPTION|Fatal signal|UnsatisfiedLink|NoDAWweb: ERROR' -A12 prueba/logcat.txt && R=1
[ "$($A shell pidof $APP | tr -d '\r')" = "$PID" ] || { echo 'la app se cerró'; R=1; }
exit $R
