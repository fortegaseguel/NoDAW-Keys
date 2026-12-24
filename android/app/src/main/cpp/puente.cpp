// Une Java con el motor y lo conecta a la salida de audio de baja latencia (Oboe).
#include <jni.h>
#include <memory>
#include <mutex>
#include <string>
#include <android/log.h>
#include <oboe/Oboe.h>
#include "motor.h"

#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "NoDAW", __VA_ARGS__)

static Motor motor;

class Salida : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    bool open() {
        std::lock_guard<std::mutex> g(m);
        if (stream) return true;
        oboe::AudioStreamBuilder b;
        b.setDirection(oboe::Direction::Output)->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(oboe::SharingMode::Exclusive)->setFormat(oboe::AudioFormat::Float)->setFormatConversionAllowed(true)
            ->setChannelCount(2)->setUsage(oboe::Usage::Game)->setContentType(oboe::ContentType::Music)
            ->setDataCallback(this)->setErrorCallback(this);
        // El motor queda afinado a la primera frecuencia; si la nueva salida usa otra, Oboe convierte
        if (rate) b.setSampleRate(rate)->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium);
        oboe::Result r = b.openStream(stream);
        if (r != oboe::Result::OK) { LOG("no se pudo abrir la salida: %s", oboe::convertToText(r)); stream.reset(); return false; }
        if (!rate) rate = stream->getSampleRate();
        motor.start(float(rate));
        apply();
        r = stream->requestStart();
        LOG("salida: %d Hz, rafaga %d, buffer %d de %d, %s, %s", rate, stream->getFramesPerBurst(), stream->getBufferSizeInFrames(), stream->getBufferCapacityInFrames(),
            oboe::convertToText(stream->getSharingMode()), oboe::convertToText(stream->getAudioApi()));
        return r == oboe::Result::OK;
    }
    void close() { std::shared_ptr<oboe::AudioStream> s; { std::lock_guard<std::mutex> g(m); s = std::move(stream); stream.reset(); } if (s) { s->stop(); s->close(); } }
    int buffer(int n) { std::lock_guard<std::mutex> g(m); wanted = n; apply(); return stream ? stream->getBufferSizeInFrames() : 0; }
    std::string info() {
        std::lock_guard<std::mutex> g(m);
        if (!stream) return "0;0;0;" + std::to_string(rate) + ";0;0;0;0";
        auto l = stream->calculateLatencyMillis(); auto x = stream->getXRunCount();
        if (l) lat = lat ? lat * .8 + l.value() * .2 : l.value();
        return std::to_string(stream->getFramesPerBurst()) + ";" + std::to_string(stream->getBufferSizeInFrames()) + ";" + std::to_string(stream->getBufferCapacityInFrames()) + ";" +
            std::to_string(rate) + ";" + std::to_string(lat) + ";" + std::to_string(x ? x.value() : -1) + ";" + (stream->getSharingMode() == oboe::SharingMode::Exclusive ? "1" : "0") + ";" + (stream->getAudioApi() == oboe::AudioApi::AAudio ? "1" : "0");
    }
    oboe::DataCallbackResult onAudioReady(oboe::AudioStream *, void *out, int32_t n) override { motor.render(static_cast<float *>(out), n); return oboe::DataCallbackResult::Continue; }
    // Pasa al enchufar o sacar audífonos: se abre de nuevo en la salida que corresponda
    void onErrorAfterClose(oboe::AudioStream *, oboe::Result r) override { LOG("la salida cambio: %s", oboe::convertToText(r)); { std::lock_guard<std::mutex> g(m); stream.reset(); lat = 0; } if (active) open(); }
    std::atomic<bool> active{false};
private:
    void apply() { if (stream) stream->setBufferSizeInFrames(wanted > 0 ? wanted : stream->getFramesPerBurst() * 2); }
    std::mutex m; std::shared_ptr<oboe::AudioStream> stream; int rate = 0, wanted = 0; double lat = 0;
};
static Salida salida;

static std::string str(JNIEnv *e, jstring s) { const char *c = e->GetStringUTFChars(s, nullptr); std::string r(c ? c : ""); if (c) e->ReleaseStringUTFChars(s, c); return r; }
/* Los nombres de un SF2 pueden traer bytes que no son UTF-8 y NewStringUTF fallaría */
static jstring text(JNIEnv *e, const std::string &s) { std::u16string u; u.reserve(s.size()); for (unsigned char c : s) u += char16_t(c); return e->NewString(reinterpret_cast<const jchar *>(u.data()), jsize(u.size())); }

#define F(ret, name) extern "C" JNIEXPORT ret JNICALL Java_cl_chungungolabs_nodaw_Motor_##name
F(jboolean, abrir)(JNIEnv *, jclass) { salida.active = true; return salida.open(); }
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
F(void, general)(JNIEnv *, jclass, jfloat g) { motor.master(g); }
F(jstring, medidores)(JNIEnv *e, jclass) { std::string s; char t[24]; for (int i = 0; i < CH + 2; i++) { snprintf(t, sizeof t, i ? ",%.5f" : "%.5f", motor.meter(i)); s += t; } return text(e, s); }
F(jstring, estado)(JNIEnv *e, jclass) {
    int per[CH] = {}; const int n = motor.voices(per);
    std::string s = salida.info() + ";" + std::to_string(int(motor.load() + .5f)) + ";" + std::to_string(n) + ";";
    for (int c = 0; c < CH; c++) s += (c ? "," : "") + std::to_string(per[c]);
    return text(e, s);
}
