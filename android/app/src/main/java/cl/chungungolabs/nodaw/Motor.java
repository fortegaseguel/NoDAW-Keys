package cl.chungungolabs.nodaw;

/** Motor de sonido en C++ (ver cpp/motor.h). */
final class Motor {
    static { System.loadLibrary("fluidsynth"); System.loadLibrary("nodaw"); }
    private Motor() {}
    static native boolean abrir();
    static native void cerrar();
    /** Frecuencia y bloque propios del teléfono, para acertar con la vía rápida. */
    static native void equipo(int hz, int bloque);
    static native String vias();
    static native boolean via(int numero);
    static native int buffer(int muestras);
    static native String cargar(String id, String ruta);
    static native void descargar(String id);
    static native boolean fijar(String id, int banco, int programa);
    static native boolean programa(int canal, String id, int banco, int programa);
    static native void ruta(int activos, int anteriores);
    static native void midi(int estado, int a, int b);
    static native void directo(int canal, int estado, int a, int b);
    static native void silencio();
    static native void nivel(int canal, float g);
    static native void reverb(float g);
    static native void sala(int tipo);
    static native void ecualizar(int banda, float hz, float db);
    static native void general(float g);
    static native String medidores();
    static native String estado();
}
