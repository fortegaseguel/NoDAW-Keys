// Motor de sonido de NoDAW Keys: FluidSynth, mezcla por canal, reverb y protección de salida.
// No depende de Android, así se puede probar en cualquier computador.
#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <map>
#include <mutex>
#include <set>
#include <shared_mutex>
#include <string>
#include <tuple>
#include <vector>
#include <fluidsynth.h>

constexpr int CH = 16, BLK = 256;

/* Reverb de red de retardos (8 líneas). Cada tipo cambia tamaño, duración y brillo. */
class Reverb {
public:
    void start(float rate) { sr = rate; kind = -1; pw = 0; for (auto &l : line) l.assign(size_t(rate * .12f), 0.f); pre.assign(size_t(rate * .05f), 0.f); set(1); }
    void set(int kind) { want.store(kind); }
    void clear() { for (auto &l : line) std::fill(l.begin(), l.end(), 0.f); std::fill(pre.begin(), pre.end(), 0.f); lp.fill(0); energy = 0; }
    /* Suma la reverb de inL/inR en outL/outR. Devuelve sin calcular si no queda nada sonando. */
    void process(const float *inL, const float *inR, float *outL, float *outR, int n, bool feeding) {
        if (int k = want.load(); k != kind) { apply(k); clear(); }
        if (!feeding && energy < 1e-7f) return;
        float peak = 0;
        for (int i = 0; i < n; i++) {
            pre[pw] = (inL[i] + inR[i]) * .5f;
            size_t pr = pw >= preLen ? pw - preLen : pw + pre.size() - preLen;
            const float mid = pre[pr], side = (inL[i] - inR[i]) * .25f;
            if (++pw == pre.size()) pw = 0;
            std::array<float, 8> d{}; float sum = 0;
            for (int k = 0; k < 8; k++) {
                auto &l = line[k]; size_t r = pos[k] >= len[k] ? pos[k] - len[k] : pos[k] + l.size() - len[k];
                lp[k] += (l[r] - lp[k]) * damp; d[k] = lp[k] * fb[k]; sum += d[k];
            }
            sum *= .25f;                                       // matriz de Householder: conserva la energía
            float L = 0, R = 0;
            for (int k = 0; k < 8; k++) {
                auto &l = line[k]; l[pos[k]] = d[k] - sum + mid + ((k & 1) ? side : -side) + 1e-18f;
                if (++pos[k] == l.size()) pos[k] = 0;
                (k & 1 ? R : L) += (k & 2) ? -d[k] : d[k];
            }
            outL[i] = L * level; outR[i] = R * level;
            peak = std::max(peak, std::max(std::fabs(L), std::fabs(R)));
        }
        energy = std::max(peak, energy * .97f);
    }
private:
    void apply(int k) {
        static const float secs[] = {.9f, 2.2f, 4.5f}, bright[] = {.62f, .5f, .4f}, scale[] = {.55f, .85f, 1.f}, lev[] = {.26f, .36f, .36f};
        static const float ms[] = {29.7f, 37.1f, 41.1f, 43.7f, 53.3f, 61.9f, 71.3f, 83.9f};
        kind = k; damp = bright[k]; level = lev[k]; preLen = size_t(sr * .012f);
        for (int i = 0; i < 8; i++) { len[i] = size_t(sr * ms[i] * scale[k] / 1000.f) | 1; pos[i] = 0; fb[i] = std::pow(10.f, -3.f * float(len[i]) / sr / secs[k]); }
    }
    float sr = 48000, damp = .5f, level = .3f, energy = 0; int kind = -1; std::atomic<int> want{1};
    std::array<std::vector<float>, 8> line; std::vector<float> pre;
    std::array<size_t, 8> len{}, pos{}; std::array<float, 8> fb{}, lp{}; size_t pw = 0, preLen = 0;
};

/* EQ general paramétrico: bajo, medio y agudo, igual al de la versión web (app.js). Fórmulas RBJ. */
class Ecualizador {
public:
    void start(float rate) { sr = rate; for (int i = 0; i < 3; i++) { hz[i] = wantHz[i].load(); coef(i); } z = {}; }
    void set(int i, float f, float db) { wantHz[i].store(std::min(16000.f, std::max(30.f, f))); want[i].store(std::min(12.f, std::max(-12.f, db))); }
    void process(float *L, float *R, int n) {
        for (int i = 0; i < 3; i++) {
            const float w = want[i].load(std::memory_order_relaxed), f = wantHz[i].load(std::memory_order_relaxed);
            if (hz[i] != f) { hz[i] = std::fabs(f - hz[i]) < 1.f ? f : hz[i] + (f - hz[i]) * .2f; coef(i); }
            if (g[i] != w) { g[i] = std::fabs(w - g[i]) < .05f ? w : g[i] + (w - g[i]) * .2f; coef(i); }   // sin saltos
            if (g[i] == 0) { z[i] = {}; continue; }
            const auto &c = k[i]; auto &s = z[i];
            for (int j = 0; j < n; j++) {
                const float a = L[j], b = R[j], x = c[0] * a + s[0], y = c[0] * b + s[2];
                s[0] = c[1] * a - c[3] * x + s[1]; s[1] = c[2] * a - c[4] * x + 1e-20f;
                s[2] = c[1] * b - c[3] * y + s[3]; s[3] = c[2] * b - c[4] * y + 1e-20f;
                L[j] = x; R[j] = y;
            }
        }
    }
private:
    void coef(int i) {
        const float A = std::pow(10.f, g[i] / 40.f), w = 6.2831853f * hz[i] / sr, c = std::cos(w), a = std::sin(w) / (i == 1 ? 1.6f : 1.4142136f); float b0, b1, b2, a0, a1, a2;
        if (i == 1) { b0 = 1 + a * A; b1 = -2 * c; b2 = 1 - a * A; a0 = 1 + a / A; a1 = -2 * c; a2 = 1 - a / A; }
        else {
            const float q = 2 * std::sqrt(A) * a, s = i ? -1.f : 1.f;   // s: repisa grave o aguda
            b0 = A * ((A + 1) - s * (A - 1) * c + q); b1 = s * 2 * A * ((A - 1) - s * (A + 1) * c); b2 = A * ((A + 1) - s * (A - 1) * c - q);
            a0 = (A + 1) + s * (A - 1) * c + q; a1 = -s * 2 * ((A - 1) + s * (A + 1) * c); a2 = (A + 1) + s * (A - 1) * c - q;
        }
        k[i] = {b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0};
    }
    std::array<std::atomic<float>, 3> want{}, wantHz{100.f, 1000.f, 8000.f}; std::array<float, 3> g{}, hz{}; float sr = 48000;
    std::array<std::array<float, 5>, 3> k{}; std::array<std::array<float, 4>, 3> z{};
};

/* Limitador sin retardo: baja el nivel solo cuando el pico supera el techo. Igual a limitador.js. */
class Limitador {
public:
    void start(float rate) { env = 0; hold = 0; g = 1; rel = std::exp(-1.f / (rate * .15f)); atk = 1.f - std::exp(-1.f / (rate * .0005f)); keep = int(rate * .03f); }
    void process(float *L, float *R, int n) {
        for (int i = 0; i < n; i++) {
            const float p = std::max(std::fabs(L[i]), std::fabs(R[i]));
            if (p >= env) { env = p; hold = keep; } else if (hold) hold--; else env = env * rel + 1e-20f;
            const float t = env > TOP ? TOP / env : 1.f;
            g = t < g ? g + (t - g) * atk : t;
            L[i] = soft(L[i] * g); R[i] = soft(R[i] * g);
        }
    }
private:
    static constexpr float TOP = .85f;
    static float soft(float x) { const float a = std::fabs(x); return a < TOP ? x : std::copysign(TOP + .14f * std::tanh((a - TOP) / .14f), x); }
    float env = 0, g = 1, rel = 0, atk = 0; int hold = 0, keep = 0;
};

class Motor {
public:
    ~Motor() { stop(); }

    bool start(float rate) {
        std::unique_lock<std::shared_mutex> g(life);
        return synth || create(rate);
    }
    /* Cambia la frecuencia de muestreo. Solo con la salida cerrada: FluidSynth exige crear el sintetizador
       de nuevo, así que se vuelven a cargar los archivos y se restaura el instrumento de cada canal. */
    bool retune(float rate) {
        std::unique_lock<std::shared_mutex> g(life);
        if (!synth || rate == sr) return synth != nullptr;
        destroy();
        if (!create(rate)) return false;
        fonts.clear();
        for (auto &[id, path] : paths) { const int sf = fluid_synth_sfload(synth, path.c_str(), 0); if (sf != FLUID_FAILED) fonts[id] = sf; }
        for (auto &[id, b, n] : pins) if (auto f = fonts.find(id); f != fonts.end()) fluid_synth_pin_preset(synth, f->second, b, n);
        for (auto &[c, x] : progs) if (auto f = fonts.find(std::get<0>(x)); f != fonts.end()) fluid_synth_program_select(synth, c, f->second, std::get<1>(x), std::get<2>(x));
        return true;
    }
    void stop() {
        std::unique_lock<std::shared_mutex> g(life);
        destroy(); fonts.clear(); paths.clear(); pins.clear(); progs.clear();
    }
private:
    using Lock = std::shared_lock<std::shared_mutex>;          // todo lo que usa el sintetizador, salvo render
    void destroy() {
        ready.store(false);
        if (synth) delete_fluid_synth(synth);
        if (settings) delete_fluid_settings(settings);
        synth = nullptr; settings = nullptr;
    }
    bool create(float rate) {
        sr = rate;
        settings = new_fluid_settings();
        fluid_settings_setnum(settings, "synth.sample-rate", rate);
        fluid_settings_setint(settings, "synth.audio-channels", CH);
        fluid_settings_setint(settings, "synth.audio-groups", CH);
        fluid_settings_setint(settings, "synth.polyphony", 192);
        fluid_settings_setint(settings, "synth.reverb.active", 0);
        fluid_settings_setint(settings, "synth.chorus.active", 0);
        fluid_settings_setint(settings, "synth.dynamic-sample-loading", 1);  // solo carga los instrumentos en uso
        fluid_settings_setint(settings, "synth.lock-memory", 0);
        fluid_settings_setint(settings, "synth.min-note-length", 30);
        fluid_settings_setnum(settings, "synth.gain", LEVEL);
        synth = new_fluid_synth(settings);
        if (!synth) return false;
        for (int c = 0; c < CH; c++) fluid_synth_set_channel_type(synth, c, CHANNEL_TYPE_MELODIC);
        k = 1.f - std::exp(-1.f / (rate * .004f));
        reverb.start(rate); eq.start(rate); lim.start(rate);
        ready.store(true);
        return true;
    }
public:

    /* ---- Sonidos ---- */
    /* Carga un SF2 y entrega sus instrumentos melódicos: "banco\tprograma\tnombre\n" */
    std::string load(const std::string &id, const std::string &path) {
        Lock g(life);
        if (!synth) return "";
        auto f = fonts.find(id);
        int sf = f != fonts.end() ? f->second : fluid_synth_sfload(synth, path.c_str(), 0);
        if (sf == FLUID_FAILED) return "";
        fonts[id] = sf; paths[id] = path;
        std::string out;
        if (fluid_sfont_t *s = fluid_synth_get_sfont_by_id(synth, sf)) {
            fluid_sfont_iteration_start(s);
            while (fluid_preset_t *p = fluid_sfont_iteration_next(s)) {
                int b = fluid_preset_get_banknum(p);
                if (b >= 128) continue;                        // 128 es percusión
                std::string name = fluid_preset_get_name(p);
                for (char &c : name) if (c == '\t' || c == '\n' || c == '\r') c = ' ';
                out += std::to_string(b) + "\t" + std::to_string(fluid_preset_get_num(p)) + "\t" + name + "\n";
            }
        }
        return out;
    }
    void unload(const std::string &id) { Lock g(life); auto f = fonts.find(id); if (synth && f != fonts.end()) { fluid_synth_sfunload(synth, f->second, 0); fonts.erase(f); }
        paths.erase(id);
        for (auto i = pins.begin(); i != pins.end();) i = std::get<0>(*i) == id ? pins.erase(i) : std::next(i);
        for (auto i = progs.begin(); i != progs.end();) i = std::get<0>(i->second) == id ? progs.erase(i) : std::next(i);
    }
    /* Deja un instrumento listo en memoria, para que cambiar de preset no tenga que leer el archivo */
    bool pin(const std::string &id, int bank, int prog) {
        Lock g(life); auto f = fonts.find(id);
        if (!synth || f == fonts.end() || fluid_synth_pin_preset(synth, f->second, bank, prog) != FLUID_OK) return false;
        pins.insert({id, bank, prog}); return true;
    }
    bool program(int c, const std::string &id, int bank, int prog) {
        Lock g(life); auto f = fonts.find(id);
        if (!synth || f == fonts.end() || fluid_synth_program_select(synth, c, f->second, bank, prog) != FLUID_OK) return false;
        progs[c] = {id, bank, prog}; return true;
    }

    /* ---- Notas ---- */
    /* live: canales que reciben notas nuevas. tail: canales del preset anterior, que solo reciben el término. */
    void route(int live, int tail) { this->live.store(live); this->tail.store(tail); }
    void midi(int st, int a, int b) {
        Lock g(life);
        if (!ready.load()) return;
        const int kind = st & 0xF0, on = live.load(), off = on | tail.load();
        const bool end = kind == 0x80 || (kind == 0x90 && !b);
        for (int c = 0; c < CH; c++) {
            const bool L = on >> c & 1, T = off >> c & 1;
            if (end) { if (T) fluid_synth_noteoff(synth, c, a); }
            else if (kind == 0x90) { if (L) fluid_synth_noteon(synth, c, a, b); }
            else if (kind == 0xB0) {
                if (a == 64 || a == 123) { if (T) fluid_synth_cc(synth, c, a, b); }
                else if (a == 120) { if (T) fluid_synth_all_sounds_off(synth, c); }
                else if (L && (a == 1 || a == 11 || a == 66 || a == 67)) fluid_synth_cc(synth, c, a, b);
            }
            else if (kind == 0xD0) { if (L) fluid_synth_channel_pressure(synth, c, a); }
            else if (kind == 0xE0) { if (L) fluid_synth_pitch_bend(synth, c, a | b << 7); }
        }
    }
    void direct(int c, int st, int a, int b) {                 // a un solo canal, para despertar capas
        Lock g(life);
        if (!ready.load()) return;
        if (st == 0x90) fluid_synth_noteon(synth, c, a, b);
        else if (st == 0x80) fluid_synth_noteoff(synth, c, a);
        else if (st == 0xE0) fluid_synth_pitch_bend(synth, c, a | b << 7);
        else if (st == 0xB0) { if (a == 120) fluid_synth_all_sounds_off(synth, c); else fluid_synth_cc(synth, c, a, b); }
    }
    void silence() { Lock g(life); if (ready.load()) silenceAll(); }

    /* ---- Mezcla ---- */
    void gain(int c, float g) { want[c].store(g); }
    void reverbGain(float g) { wantRev.store(g); }
    void master(float g) { wantOut.store(g); }
    void equalizer(int i, float hz, float db) { eq.set(i, hz, db); }
    void room(int r) { reverb.set(r); }

    /* Genera audio estéreo intercalado. Corre en el hilo de audio: sin memoria nueva ni esperas. */
    void render(float *out, int frames) {
        if (!ready.load()) { std::fill(out, out + frames * 2, 0.f); return; }
        while (frames > 0) {
            const int n = std::min(frames, BLK);
            std::array<float *, CH * 2> p;
            for (int i = 0; i < CH * 2; i++) { p[i] = dry[i].data(); std::fill_n(p[i], n, 0.f); }
            fluid_synth_process(synth, n, 0, nullptr, CH * 2, p.data());
            std::fill_n(mixL.data(), n, 0.f); std::fill_n(mixR.data(), n, 0.f);
            for (int c = 0; c < CH; c++) {
                const float *l = p[c * 2], *r = p[c * 2 + 1], w = want[c].load(std::memory_order_relaxed);
                float g = cur[c], pk = 0;
                for (int i = 0; i < n; i++) { g += (w - g) * k; const float a = l[i] * g, b = r[i] * g; mixL[i] += a; mixR[i] += b; pk = std::max(pk, std::max(std::fabs(a), std::fabs(b))); }
                cur[c] = std::fabs(g) < 1e-6f ? 0.f : g; hit(c, pk);
            }
            std::fill_n(wetL.data(), n, 0.f); std::fill_n(wetR.data(), n, 0.f);
            const float rw = wantRev.load(std::memory_order_relaxed), ow = wantOut.load(std::memory_order_relaxed);
            if (rw > 0 || curRev > 1e-5f) reverb.process(mixL.data(), mixR.data(), wetL.data(), wetR.data(), n, true);
            float rp = 0, op = 0;
            for (int i = 0; i < n; i++) {
                curRev += (rw - curRev) * k; curOut += (ow - curOut) * k;
                const float a = wetL[i] * curRev, b = wetR[i] * curRev;
                rp = std::max(rp, std::max(std::fabs(a), std::fabs(b)));
                mixL[i] = (mixL[i] + a) * curOut; mixR[i] = (mixR[i] + b) * curOut;
            }
            eq.process(mixL.data(), mixR.data(), n); lim.process(mixL.data(), mixR.data(), n);
            for (int i = 0; i < n; i++) {
                out[i * 2] = mixL[i]; out[i * 2 + 1] = mixR[i];
                op = std::max(op, std::max(std::fabs(mixL[i]), std::fabs(mixR[i])));
            }
            if (rw == 0 && curRev < 1e-5f && curRev > 0) { curRev = 0; reverb.clear(); }
            hit(CH, rp); hit(CH + 1, op);
            out += n * 2; frames -= n;
        }
    }
    /* Mayor nivel desde la última lectura: 16 canales, reverb y salida */
    float meter(int i) { return peak[i].exchange(0.f); }

    int voices(int *perChannel) {
        Lock g(life);
        if (!ready.load()) return 0;
        std::array<fluid_voice_t *, 257> v{}; int n = 0;
        fluid_synth_get_voicelist(synth, v.data(), 256, -1);
        for (; n < 256 && v[n]; n++) if (perChannel) { int c = fluid_voice_get_channel(v[n]); if (c >= 0 && c < CH) perChannel[c]++; }
        return n;
    }
    float load() { Lock g(life); return ready.load() ? float(fluid_synth_get_cpu_load(synth)) : 0.f; }
    float rate() const { return sr; }

    static constexpr float LEVEL = .5f;                        // iguala el volumen de la versión web
private:
    void silenceAll() { for (int c = 0; c < CH; c++) { fluid_synth_cc(synth, c, 64, 0); fluid_synth_all_sounds_off(synth, c); } }
    void hit(int i, float v) { float o = peak[i].load(std::memory_order_relaxed); while (v > o && !peak[i].compare_exchange_weak(o, v)) {} }

    fluid_settings_t *settings = nullptr; fluid_synth_t *synth = nullptr;
    std::shared_mutex life; std::atomic<bool> ready{false}; std::map<std::string, int> fonts;
    std::map<std::string, std::string> paths; std::set<std::tuple<std::string, int, int>> pins; std::map<int, std::tuple<std::string, int, int>> progs;
    std::atomic<int> live{0}, tail{0};
    std::array<std::atomic<float>, CH> want{}; std::array<float, CH> cur{};
    std::atomic<float> wantRev{0}, wantOut{2.2f}; float curRev = 0, curOut = 0, k = .01f, sr = 48000;
    std::array<std::atomic<float>, CH + 2> peak{};
    std::array<std::array<float, BLK>, CH * 2> dry{}; std::array<float, BLK> mixL{}, mixR{}, wetL{}, wetR{};
    Reverb reverb; Ecualizador eq; Limitador lim;
};
