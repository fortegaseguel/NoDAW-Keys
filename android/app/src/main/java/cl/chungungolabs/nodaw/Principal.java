package cl.chungungolabs.nodaw;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;

/** Pantalla única: muestra la interfaz web y le entrega el motor nativo. */
public final class Principal extends Activity {
    private static final String SITIO = "appassets.androidplatform.net";
    private static final Map<String, String> TIPOS = Map.of("html", "text/html", "css", "text/css", "js", "text/javascript", "svg", "image/svg+xml", "woff2", "font/woff2");
    private WebView web;
    private Teclados teclados;
    private ValueCallback<Uri[]> eleccion;
    private long atras;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        if ("ranchu".equals(android.os.Build.HARDWARE)) WebView.setWebContentsDebuggingEnabled(true);   // solo en el emulador de pruebas
        web = new WebView(this);
        web.setBackgroundColor(0xFF17111B);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        Motor.equipo(numero(am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)), numero(am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)));
        Motor.abrir();
        teclados = new Teclados(this, new Teclados.Oyente() {
            @Override public void cambio() { js("globalThis.__nd?.('dev')"); }
            @Override public void notas(String s) { js("globalThis.__nd?.('midi','" + s + "')"); }
        });
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Puente(this, () -> teclados.lista()), "NoDAWHost");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return servir(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (SITIO.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (ActivityNotFoundException e) { Log.i("NoDAW", "sin navegador"); }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.i("NoDAWweb", m.messageLevel() + " " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")"); return true; }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (eleccion != null) eleccion.onReceiveValue(null);
                eleccion = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, 1); } catch (ActivityNotFoundException e) { eleccion = null; return false; }
                return true;
            }
        });
        web.loadUrl("https://" + SITIO + "/index.html");
    }

    /** Entrega los archivos de la interfaz que vienen dentro de la app. No sale nada a internet. */
    private WebResourceResponse servir(Uri u) {
        String p = u.getPath() == null ? "" : u.getPath().substring(1), ext = p.substring(p.lastIndexOf('.') + 1);
        if (SITIO.equals(u.getHost()) && p.matches("[A-Za-z0-9._-]+")) {
            try { return new WebResourceResponse(TIPOS.getOrDefault(ext, "application/octet-stream"), TIPOS.containsKey(ext) && !ext.equals("woff2") ? "utf-8" : null, getAssets().open(p)); }
            catch (IOException e) { Log.i("NoDAW", "no existe " + p); }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "No", null, new ByteArrayInputStream(new byte[0]));
    }

    private static int numero(String s) { try { return s == null ? 0 : Integer.parseInt(s); } catch (NumberFormatException e) { return 0; } }

    private void js(String codigo) { if (web != null) web.evaluateJavascript(codigo, null); }

    @Override protected void onActivityResult(int code, int result, Intent d) {
        super.onActivityResult(code, result, d);
        if (code != 1 || eleccion == null) return;
        Uri[] r = null;
        if (result == RESULT_OK && d != null) {
            if (d.getClipData() != null) { r = new Uri[d.getClipData().getItemCount()]; for (int i = 0; i < r.length; i++) r[i] = d.getClipData().getItemAt(i).getUri(); }
            else if (d.getData() != null) r = new Uri[]{d.getData()};
        }
        eleccion.onReceiveValue(r);
        eleccion = null;
    }

    /* El audio se suelta al salir de la app y vuelve al regresar */
    @Override protected void onStart() { super.onStart(); Motor.abrir(); }
    @Override protected void onStop() { Motor.cerrar(); super.onStop(); }
    @Override protected void onDestroy() { teclados.cerrarTodo(); web.destroy(); web = null; super.onDestroy(); }

    @SuppressWarnings("deprecation")
    @Override public void onWindowFocusChanged(boolean foco) {
        super.onWindowFocusChanged(foco);
        if (foco) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /* Atrás cierra la ventana abierta; para salir hay que tocarlo dos veces, así no se corta en vivo por accidente */
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        web.evaluateJavascript("globalThis.__back?.()", r -> {
            if ("true".equals(r)) return;
            if (System.currentTimeMillis() - atras < 2000) { finish(); return; }
            atras = System.currentTimeMillis();
            Toast.makeText(this, "Toca atrás otra vez para salir", Toast.LENGTH_SHORT).show();
        });
    }
}
