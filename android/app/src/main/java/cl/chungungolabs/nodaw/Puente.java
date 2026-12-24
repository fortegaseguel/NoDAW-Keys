package cl.chungungolabs.nodaw;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;

/** Lo que la interfaz web puede pedirle a la app. */
final class Puente {
    private final Context app;
    private final Supplier<String> teclados;
    private final File carpeta;
    private final Map<String, OutputStream> abiertos = new HashMap<>();

    Puente(Context c, Supplier<String> t) { app = c.getApplicationContext(); teclados = t; carpeta = new File(app.getFilesDir(), "sonidos"); carpeta.mkdirs(); }

    private File archivo(String id) { if (!id.matches("[a-z0-9]{1,40}")) throw new IllegalArgumentException("id"); return new File(carpeta, id + ".sf2"); }

    @JavascriptInterface public String version() { return BuildInfo.nombre(app); }
    @JavascriptInterface public String devices() { return teclados.get(); }

    @JavascriptInterface public String load(String id) {
        File f = archivo(id);
        if (id.equals("inc")) copiarIncluido(f);
        long t = System.currentTimeMillis();
        String s = f.isFile() ? Motor.cargar(id, f.getPath()) : "";
        Log.i("NoDAW", "sonido " + id + ": " + f.length() / 1024 + " KB en " + (System.currentTimeMillis() - t) + " ms, " + (s.isEmpty() ? "no se pudo leer" : s.split("\n").length + " instrumentos"));
        return s;
    }
    private void copiarIncluido(File f) {
        try (InputStream in = app.getAssets().open("prueba.sf2"); OutputStream out = new FileOutputStream(f)) {
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        } catch (IOException e) { Log.e("NoDAW", "sonido incluido", e); }
    }
    @JavascriptInterface public void unload(String id) { Motor.descargar(id); }
    @JavascriptInterface public boolean pin(String id, int b, int p) { return Motor.fijar(id, b, p); }
    @JavascriptInterface public boolean program(int c, String id, int b, int p) { return Motor.programa(c, id, b, p); }

    @JavascriptInterface public void midi(int s, int a, int b) { Motor.midi(s, a, b); }
    @JavascriptInterface public void direct(int c, int s, int a, int b) { Motor.directo(c, s, a, b); }
    @JavascriptInterface public void route(int live, int tail) { Motor.ruta(live, tail); }
    @JavascriptInterface public void silence() { Motor.silencio(); }
    @JavascriptInterface public void gain(int c, double g) { Motor.nivel(c, (float) g); }
    @JavascriptInterface public void reverb(double g) { Motor.reverb((float) g); }
    @JavascriptInterface public void out(double g) { Motor.general((float) g); }
    @JavascriptInterface public void eq(int i, double hz, double db) { Motor.ecualizar(i, (float) hz, (float) db); }
    @JavascriptInterface public void room(int k) { Motor.sala(k); }
    @JavascriptInterface public String meters() { return Motor.medidores(); }
    @JavascriptInterface public String status() { return Motor.estado(); }
    @JavascriptInterface public String paths() { return Motor.vias(); }
    @JavascriptInterface public boolean path(int i) { return Motor.via(i); }
    /** Por dónde sale el sonido: sirve para avisar si es Bluetooth, que agrega mucho retardo. */
    @JavascriptInterface public String output(int id) {
        for (AudioDeviceInfo d : ((AudioManager) app.getSystemService(Context.AUDIO_SERVICE)).getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (d.getId() == id) switch (d.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "parlante";
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: case AudioDeviceInfo.TYPE_WIRED_HEADSET: case AudioDeviceInfo.TYPE_LINE_ANALOG: return "jack";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: case 26: case 27: return "Bluetooth";
            case AudioDeviceInfo.TYPE_USB_DEVICE: case AudioDeviceInfo.TYPE_USB_HEADSET: case AudioDeviceInfo.TYPE_USB_ACCESSORY: return "USB";
            default: return "tipo " + d.getType();
        }
        return "";
    }
    @JavascriptInterface public int buffer(int n) { return Motor.buffer(n); }

    /* Copia de un SF2 elegido por el usuario, por partes */
    @JavascriptInterface public boolean hasFile(String id) { return archivo(id).isFile(); }
    @JavascriptInterface public boolean fileStart(String id) {
        try { abiertos.put(id, new FileOutputStream(new File(carpeta, archivo(id).getName() + ".parte"))); return true; }
        catch (IOException e) { Log.e("NoDAW", "copiar", e); return false; }
    }
    @JavascriptInterface public boolean fileAdd(String id, String b64) {
        try { OutputStream o = abiertos.get(id); if (o == null) return false; o.write(Base64.decode(b64, Base64.DEFAULT)); return true; }
        catch (IOException e) { Log.e("NoDAW", "copiar", e); fileEnd(id, false); return false; }
    }
    @JavascriptInterface public boolean fileEnd(String id, boolean ok) {
        File parte = new File(carpeta, archivo(id).getName() + ".parte");
        try (OutputStream o = abiertos.remove(id)) { if (o != null) o.flush(); } catch (IOException e) { ok = false; }
        if (ok && parte.renameTo(archivo(id))) return true;
        parte.delete();
        return false;
    }
    @JavascriptInterface public void fileDelete(String id) { if (!id.equals("inc")) archivo(id).delete(); }
}
