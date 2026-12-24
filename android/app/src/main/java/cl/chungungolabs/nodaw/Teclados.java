package cl.chungungolabs.nodaw;

import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Escucha todos los teclados MIDI conectados. Las notas van directo al motor; a la pantalla le llega solo un aviso. */
final class Teclados {
    interface Oyente { void cambio(); void notas(String lote); }

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Map<Integer, MidiDevice> abiertos = new LinkedHashMap<>();
    private final Map<Integer, String> nombres = new LinkedHashMap<>();
    private final StringBuilder lote = new StringBuilder();
    private final MidiManager manager;
    private final Oyente oyente;
    private final MidiManager.DeviceCallback aviso = new MidiManager.DeviceCallback() {
        @Override public void onDeviceAdded(MidiDeviceInfo info) { abrir(info); }
        @Override public void onDeviceRemoved(MidiDeviceInfo info) { quitar(info.getId()); }
    };

    Teclados(Context c, Oyente o) {
        oyente = o;
        manager = (MidiManager) c.getSystemService(Context.MIDI_SERVICE);
        if (manager == null) return;
        manager.registerDeviceCallback(aviso, ui);
        for (MidiDeviceInfo i : manager.getDevices()) abrir(i);
    }

    private static String nombre(MidiDeviceInfo i) {
        Bundle p = i.getProperties();
        String n = p.getString(MidiDeviceInfo.PROPERTY_PRODUCT);
        if (n == null || n.isEmpty()) n = p.getString(MidiDeviceInfo.PROPERTY_NAME);
        return n == null || n.isEmpty() ? "Teclado MIDI" : n;
    }

    private void abrir(MidiDeviceInfo info) {
        final int id = info.getId();
        if (info.getOutputPortCount() == 0 || info.getType() == MidiDeviceInfo.TYPE_VIRTUAL || nombres.containsKey(id)) return;
        nombres.put(id, nombre(info));
        manager.openDevice(info, d -> {
            if (d == null || !nombres.containsKey(id)) {
                Log.i("NoDAW", "no se pudo abrir " + nombres.remove(id));
                if (d != null) cerrar(d);
                return;
            }
            abiertos.put(id, d);
            for (int k = 0; k < info.getOutputPortCount(); k++) {
                MidiOutputPort puerto = d.openOutputPort(k);
                if (puerto != null) puerto.connect(new Entrada());
            }
            Log.i("NoDAW", "teclado: " + nombres.get(id));
            oyente.cambio();
        }, ui);
    }

    private void quitar(int id) {
        MidiDevice d = abiertos.remove(id);
        if (nombres.remove(id) == null) return;
        Motor.silencio();                 // que no quede una nota pegada
        if (d != null) cerrar(d);
        oyente.cambio();
    }

    private static void cerrar(MidiDevice d) { try { d.close(); } catch (java.io.IOException e) { Log.i("NoDAW", "al cerrar: " + e); } }

    String lista() {
        JSONArray a = new JSONArray();
        try { for (Integer id : abiertos.keySet()) a.put(new JSONObject().put("id", String.valueOf(id)).put("name", nombres.get(id))); }
        catch (JSONException e) { Log.i("NoDAW", "lista: " + e); }
        return a.toString();
    }

    void cerrarTodo() {
        if (manager == null) return;
        manager.unregisterDeviceCallback(aviso);
        for (MidiDevice d : abiertos.values()) cerrar(d);
        abiertos.clear(); nombres.clear();
    }

    /** Separa los mensajes MIDI de un puerto. Corre en el hilo de MIDI, sin pasar por la pantalla. */
    private final class Entrada extends MidiReceiver {
        private int estado, uno = -1;
        @Override public void onSend(byte[] m, int desde, int n, long t) {
            for (int i = desde; i < desde + n; i++) {
                int b = m[i] & 0xFF;
                if (b >= 0xF8) continue;                            // reloj y sensado activo
                if (b >= 0x80) { estado = b < 0xF0 ? b : 0; uno = -1; continue; }
                if (estado == 0) continue;                          // dentro de un SysEx
                int tipo = estado & 0xF0;
                if (tipo == 0xC0 || tipo == 0xD0) { llega(tipo, b, 0); continue; }
                if (uno < 0) { uno = b; continue; }
                llega(tipo, uno, b); uno = -1;
            }
        }
        private void llega(int tipo, int a, int b) {
            if (tipo == 0xC0) return;                               // los presets se cambian en la app
            Motor.midi(tipo, a, b);
            if (tipo == 0xA0 || tipo == 0xD0 || (tipo == 0xB0 && a != 1 && a != 11 && a != 64 && a != 120 && a != 123)) return;
            synchronized (lote) {
                if (lote.length() == 0) ui.postDelayed(Teclados.this::entregar, 12);
                lote.append(tipo).append(',').append(a).append(',').append(b).append(';');
            }
        }
    }

    private void entregar() {
        String s;
        synchronized (lote) { s = lote.toString(); lote.setLength(0); }
        oyente.notas(s);
    }
}
