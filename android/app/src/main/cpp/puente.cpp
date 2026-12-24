// Une Java con el motor y lo conecta a la salida de audio de baja latencia (Oboe).
#include <jni.h>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include <android/log.h>
#include <oboe/Oboe.h>
#include "motor.h"

#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "NoDAW", __VA_ARGS__)

static Motor motor;

/* Cada teléfono da la vía rápida de audio en condiciones distintas (frecuencia, uso, formato).
   Se prueban todas y se usa la de bloques más cortos. */
struct Via { int rate; oboe::Usage uso; oboe::AudioFormat formato; oboe::AudioApi api; int burst = 0; bool fast = false, excl = false, ok = false;
    double ms() const { return rate ? burst * 1000. / rate : 999; } };

class Salida : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    void defaults(int rate, int burst) { nativeRate = rate; nativeBurst = burst; if (rate > 0) oboe::DefaultStreamValues::SampleRate = rate; if (burst > 0) oboe::DefaultStreamValues::FramesPerBurst = burst; }
    bool open() {
        std::lock_guard<std::mutex> g(m);
        if (stream) return true;
        if (vias.empty()) probe();
        const int i = chosen >= 0 && chosen < int(vias.size()) && vias[chosen].ok ? chosen : best();
        if (i < 0) { LOG("Android no dio ninguna salida de audio"); return false; }
        if (!create(vias[i], stream)) { stream.reset(); return false; }
        const int rate = stream->getSampleRate();
        motor.start(float(rate)); motor.retune(float(rate));
        current = i; apply();
        const oboe::Result r = stream->requestStart();
        LOG("salida: via %d, %d Hz, rafaga %d, buffer %d de %d, %s, %s, %s", i, rate, stream->getFramesPerBurst(), stream->getBufferSizeInFrames(), stream->getBufferCapacityInFrames(),
            oboe::convertToText(stream->getSharingMode()), oboe::convertToText(stream->getPerformanceMode()), oboe::convertToText(stream->getAudioApi()));
        return r == oboe::Result::OK;
    }
    void close() { std::shared_ptr<oboe::AudioStream> s; { std::lock_guard<std::mutex> g(m); s = std::move(stream); stream.reset(); } if (s) { s->stop(); s->close(); } }
    /* -1 = la más rápida */
    bool choose(int i) { close(); { std::lock_guard<std::mutex> g(m); chosen = i; } return open(); }
    int buffer(int n) { std::lock_guard<std::mutex> g(m); wanted = n; apply(); return stream ? stream->getBufferSizeInFrames() : 0; }
    std::string info() {
        std::lock_guard<std::mutex> g(m);
        if (!stream) return "0;0;0;" + std::to_string(int(motor.rate())) + ";0;0;0;0;0;-1;0";
        auto l = stream->calculateLatencyMillis(); auto x = stream->getXRunCount();
        return std::to_string(stream->getFramesPerBurst()) + ";" + std::to_string(stream->getBufferSizeInFrames()) + ";" + std::to_string(stream->getBufferCapacityInFrames()) + ";" +
            std::to_string(stream->getSampleRate()) + ";" + std::to_string(l ? l.value() : 0.) + ";" + std::to_string(x ? x.value() : -1) + ";" + (stream->getSharingMode() == oboe::SharingMode::Exclusive ? "1" : "0") + ";" +
            (stream->getAudioApi() == oboe::AudioApi::AAudio ? "1" : "0") + ";" + (vias[current].fast ? "1" : "0") + ";" + std::to_string(current) + ";" + std::to_string(stream->getDeviceId());
    }
    /* Una línea por vía: número;Hz;ráfaga;rápida;exclusiva;uso;formato;api;elegida */
    std::string list() {
        std::lock_guard<std::mutex> g(m); std::string s; const int b = best();
        for (int i = 0; i < int(vias.size()); i++) { const Via &v = vias[i]; if (!v.ok) continue;
            s += std::to_string(i) + ";" + std::to_string(v.rate) + ";" + std::to_string(v.burst) + ";" + (v.fast ? "1" : "0") + ";" + (v.excl ? "1" : "0") + ";" + (v.uso == oboe::Usage::Game ? "juego" : "música") + ";" +
                (v.formato == oboe::AudioFormat::Float ? "32" : "16") + ";" + (v.api == oboe::AudioApi::AAudio ? "AAudio" : "OpenSL") + ";" + (i == b ? "1" : "0") + "\n"; }
        return s;
    }
    oboe::DataCallbackResult onAudioReady(oboe::AudioStream *s, void *out, int32_t n) override {
        if (s->getFormat() == oboe::AudioFormat::Float) { motor.render(static_cast<float *>(out), n); return oboe::DataCallbackResult::Continue; }
        auto *o = static_cast<int16_t *>(out);
        while (n > 0) { const int k = std::min(n, 512); motor.render(tmp.data(), k); for (int i = 0; i < k * 2; i++) *o++ = int16_t(tmp[i] * 32767.f); n -= k; }
        return oboe::DataCallbackResult::Continue;
    }
    // Pasa al enchufar o sacar audífonos: se vuelven a probar las vías en la salida nueva
    void onErrorAfterClose(oboe::AudioStream *, oboe::Result r) override {
        LOG("la salida cambio: %s", oboe::convertToText(r));
        { std::lock_guard<std::mutex> g(m); stream.reset(); if (chosen < 0) vias.clear(); }
        if (active) open();
    }
    std::atomic<bool> active{false};
private:
    bool create(const Via &v, std::shared_ptr<oboe::AudioStream> &s) {
        oboe::AudioStreamBuilder b;
        b.setDirection(oboe::Direction::Output)->setPerformanceMode(oboe::PerformanceMode::LowLatency)->setSharingMode(oboe::SharingMode::Exclusive)
            ->setFormat(v.formato)->setChannelCount(2)->setUsage(v.uso)->setContentType(oboe::ContentType::Music)->setAudioApi(v.api)
            ->setDataCallback(this)->setErrorCallback(this);
        if (v.rate) b.setSampleRate(v.rate);
        return b.openStream(s) == oboe::Result::OK;
    }
    void probe() {
        using U = oboe::Usage; using Fm = oboe::AudioFormat; using A = oboe::AudioApi;
        std::vector<int> rates{nativeRate > 0 ? nativeRate : 48000};
        for (int r : {48000, 44100}) if (r != rates[0]) rates.push_back(r);
        std::vector<Via> all;
        if (oboe::AudioStreamBuilder::isAAudioRecommended()) for (int r : rates) for (U u : {U::Game, U::Media}) for (Fm f : {Fm::Float, Fm::I16}) all.push_back({r, u, f, A::AAudio});
        for (U u : {U::Game, U::Media}) all.push_back({rates[0], u, Fm::I16, A::OpenSLES});
        for (Via &v : all) {
            std::shared_ptr<oboe::AudioStream> s;
            if (create(v, s) && s) {
                v.ok = true; v.rate = s->getSampleRate(); v.burst = s->getFramesPerBurst(); v.excl = s->getSharingMode() == oboe::SharingMode::Exclusive;
                // OpenSL no informa si le dieron la vía rápida, así que no se da por hecha
                v.fast = v.api == A::AAudio && s->getPerformanceMode() == oboe::PerformanceMode::LowLatency;
                s->close();
            }
            LOG("via %d: %s %d Hz, rafaga %d (%.1f ms), %s%s", int(&v - all.data()), v.api == A::AAudio ? "AAudio" : "OpenSL", v.rate, v.burst, v.ms(), v.fast ? "rapida" : "normal", v.excl ? ", exclusiva" : "");
        }
        vias = all;
    }
    int best() const {
        int b = -1; auto score = [](const Via &v) { return v.ms() + (v.excl ? 0 : 1) + (v.fast ? 0 : 6) + (v.api == oboe::AudioApi::AAudio ? 0 : 2); };
        for (int i = 0; i < int(vias.size()); i++) if (vias[i].ok && (b < 0 || score(vias[i]) < score(vias[b]) - .01)) b = i;
        return b;
    }
    void apply() { if (stream) stream->setBufferSizeInFrames(wanted > 0 ? wanted : stream->getFramesPerBurst() * 2); }
    std::mutex m; std::shared_ptr<oboe::AudioStream> stream; std::vector<Via> vias; std::array<float, 1024> tmp{};
    int nativeRate = 0, nativeBurst = 0, wanted = 0, chosen = -1, current = -1;
};
static Salida salida;

static std::string str(JNIEnv *e, jstring s) { const char *c = e->GetStringUTFChars(s, nullptr); std::string r(c ? c : ""); if (c) e->ReleaseStringUTFChars(s, c); return r; }
/* Los nombres de un SF2 pueden traer bytes que no son UTF-8 y NewStringUTF fallaría */
static jstring text(JNIEnv *e, const std::string &s) { std::u16string u; u.reserve(s.size()); for (unsigned char c : s) u += char16_t(c); return e->NewString(reinterpret_cast<const jchar *>(u.data()), jsize(u.size())); }

#define F(ret, name) extern "C" JNIEXPORT ret JNICALL Java_cl_chungungolabs_nodaw_Motor_##name
F(jboolean, abrir)(JNIEnv *, jclass) { salida.active = true; return salida.open(); }
F(void, equipo)(JNIEnv *, jclass, jint rate, jint burst) { salida.defaults(rate, burst); }
F(jstring, vias)(JNIEnv *e, jclass) { return text(e, salida.list()); }
F(jboolean, via)(JNIEnv *, jclass, jint i) { return salida.choose(i); }
F(void, cerrar)(JNIEnv *, jclass) { salida.active = false; motor.silence(); salida.close(); }
F(jint, buffer)(JNIEnv *, jclass, jint n) { return salida.buffer(n); }
F(jstring, cargar)(JNIEnv *e, jclass, jstring id, jstring path) { return text(e, motor.load(str(e, id), str(e, path))); }
F(void, descargar)(JNIEnv *e, jclass, jstring id) { motor.unload(str(e, id)); }
F(jboolean, fijar)(JNIEnv *e, jclass, jstring id, jint b, jint p) { return motor.pin(str(e, id), b, p); }
F(jboolean, programa)(JNIEnv *e, jclass, jint c, jstring id, jint b, jint p) { return c >= 0 && c < CH && motor.program(c, str(e, id), b, p); }
F(void, ruta)(JNIEnv *, jclass, jint live, jint tail) { motor.route(live, tail); }
F(void, midi)(JNIEnv *, jclass, jint s, jint a, jint b) { motor.midi(s, a & 127, b & 127); }
F(void, directo)(JNIEnv *, jclass, jint c, jint s, jint a, jint b) { if (c >= 0 && c < CH) motor.direct(c, s, a & 127, b & 127); }
F(void, silencio)(JNIEnv *, jclass) { motor.silence(); }
F(void, nivel)(JNIEnv *, jclass, jint c, jfloat g) { if (c >= 0 && c < CH) motor.gain(c, g); }
F(void, reverb)(JNIEnv *, jclass, jfloat g) { motor.reverbGain(g); }
F(void, sala)(JNIEnv *, jclass, jint k) { if (k >= 0 && k < 3) motor.room(k); }
F(void, ecualizar)(JNIEnv *, jclass, jint i, jfloat hz, jfloat db) { if (i >= 0 && i < 3) motor.equalizer(i, hz, db); }
F(void, general)(JNIEnv *, jclass, jfloat g) { motor.master(g); }
F(jstring, medidores)(JNIEnv *e, jclass) { std::string s; char t[24]; for (int i = 0; i < CH + 2; i++) { snprintf(t, sizeof t, i ? ",%.5f" : "%.5f", motor.meter(i)); s += t; } return text(e, s); }
F(jstring, estado)(JNIEnv *e, jclass) {
    int per[CH] = {}; const int n = motor.voices(per);
    std::string s = salida.info() + ";" + std::to_string(int(motor.load() + .5f)) + ";" + std::to_string(n) + ";";
    for (int c = 0; c < CH; c++) s += (c ? "," : "") + std::to_string(per[c]);
    return text(e, s);
}
