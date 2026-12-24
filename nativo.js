// En la app Android el sonido y el MIDI los maneja el motor nativo. Aquí se imita la parte de la
// Web Audio API que usa la interfaz, para que app.js funcione igual en el navegador y en la app.
export const host = globalThis.NoDAWHost ?? null;
export const native = !!host;

let st = { burst: 0, buf: 0, cap: 0, rate: 48000, lat: 0, cuts: 0, fast: false, path: -1, dev: 0, exclusive: false, aaudio: false, load: 0, voices: 0, ch: Array(16).fill(0) };
export function refresh() {
  const [burst, buf, cap, rate, lat, cuts, ex, aa, fast, path, dev, load, voices, ch] = host.status().split(';');
  st = { burst: +burst, buf: +buf, cap: +cap, rate: +rate || 48000, lat: +lat, cuts: +cuts, fast: fast === '1', path: +path, dev: +dev, exclusive: ex === '1', aaudio: aa === '1', load: +load, voices: +voices, ch: ch.split(',').map(Number) };
  return st;
}
export const status = () => st;
if (native) setInterval(refresh, 200);

/* Medidores: 16 canales, 16 = reverb, 17 = salida */
let lv = [], at = -1;
export const meter = which => ({
  getFloatTimeDomainData(b) {
    const now = performance.now();
    if (now - at > 20) { lv = host.meters().split(',').map(Number); at = now; }
    b.fill(0); b[0] = lv[typeof which === 'function' ? which() : which] || 0;
  },
});

export class NativeSynth {
  midiChannels = Array.from({ length: 16 }, (_, c) => ({ get voiceCount() { return st.ch[c]; }, setSystemParameter: (_, g) => host.gain(c, g) }));
  get voiceCount() { return st.voices; }
  noteOn(c, n, v) { host.direct(c, 0x90, n, v); }
  noteOff(c, n) { host.direct(c, 0x80, n, 0); }
  controllerChange(c, k, v) { host.direct(c, 0xB0, k, v); }
  pitchWheel(c, v) { host.direct(c, 0xE0, v & 127, v >> 7); }
  stopAll() { host.silence(); }
  connectChannel() {}
  disconnectChannel() {}
}

/* Vías de audio que ofrece el teléfono */
export const paths = () => host.paths().split('\n').filter(Boolean).map(l => {
  const [i, rate, burst, fast, ex, use, bits, api, best] = l.split(';'), ms = (burst / rate * 1000).toFixed(1).replace('.', ',');
  return { i: +i, best: best === '1', key: [api, rate, use, bits].join(), text: `${ms} ms${ex === '1' ? ', exclusiva' : ''}${fast === '1' ? ', rápida' : ''} · ${api} ${use} ${rate / 1000} kHz ${bits} bits` };
});

/* Instrumentos de un sonido ya copiado al dispositivo */
export const loadSound = id => host.load(id).split('\n').filter(Boolean).map(l => { const [bank, prog, name] = l.split('\t'); return { name: name.trim() || `Instrumento ${+prog + 1}`, bank: +bank, prog: +prog }; });

/* Copia un archivo del usuario a la carpeta de la app, de a 1 MB */
export async function copyFile(id, file, progress) {
  if (!host.fileStart(id)) return false;
  const STEP = 1 << 20;
  for (let p = 0; p < file.size; p += STEP) {
    const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(file.slice(p, p + STEP)); }).catch(() => null);
    if (b64 == null) { host.fileEnd(id, false); return false; }
    if (!host.fileAdd(id, b64)) return false;
    progress?.(Math.min(1, (p + STEP) / file.size));
  }
  return host.fileEnd(id, true);
}
