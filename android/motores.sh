#!/usr/bin/env bash
# Descarga Oboe y compila FluidSynth para Android. Uso: ANDROID_NDK=/ruta/al/ndk ./motores.sh
set -euo pipefail
cd "$(dirname "$0")"
FLUID=v2.6.4; OBOE=1.11.2
mkdir -p motores && cd motores
[ -d fluidsynth ] || git clone -q --depth 1 -b $FLUID https://github.com/FluidSynth/fluidsynth
git -C fluidsynth submodule update -q --init --depth 1 gcem
[ -d oboe ] || git clone -q --depth 1 -b $OBOE https://github.com/google/oboe
for ABI in arm64-v8a armeabi-v7a x86_64; do
  cmake -G Ninja -S fluidsynth -B build-$ABI -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI=$ABI -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_shared -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_SHARED_LINKER_FLAGS="-Wl,-z,max-page-size=16384" -Dosal=cpp11 -Denable-floats=ON -Denable-threads=ON \
    -Denable-opensles=OFF -Denable-oboe=OFF -Denable-aufile=OFF -Denable-ipv6=OFF -Denable-ladspa=OFF -Denable-libsndfile=OFF \
    -Denable-network=OFF -Denable-oss=OFF -Denable-sdl3=OFF -Denable-readline=OFF -Denable-openmp=OFF -Denable-native-dls=OFF \
    -Denable-signalsmith=OFF -Denable-dbus=OFF -Denable-jack=OFF -Denable-alsa=OFF -Denable-pulseaudio=OFF -Denable-pipewire=OFF -Denable-systemd=OFF
  cmake --build build-$ABI --target libfluidsynth
  mkdir -p ../app/src/main/jniLibs/$ABI
  cp -L "$(find build-$ABI/src -name 'libfluidsynth.so' | head -1)" ../app/src/main/jniLibs/$ABI/
done
rm -rf include && mkdir include && cp -r fluidsynth/include/fluidsynth include/
cp build-arm64-v8a/include/fluidsynth.h include/ && cp build-arm64-v8a/include/fluidsynth/* include/fluidsynth/
