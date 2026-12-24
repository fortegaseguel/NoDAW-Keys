import { host, native, NativeSynth, meter as nativeMeter, status, refresh, paths, loadSound, copyFile } from './nativo.js';
const { WorkletSynthesizer } = native ? {} : await import('./spessasynth_lib.js');

const $ = id => document.getElementById(id);
let BLOCK = 128, MAXBUF = 2048;  // el buffer se ajusta en bloques de 128 muestras
const BANKS = 112;               // espacio de bancos MIDI que se reparten los SF2 cargados
// Tres grupos de canales: al cambiar de preset, las notas sostenidas terminan en el grupo anterior.
// Se salta el canal 10 (índice 9), reservado a percusión.
const GROUPS = [[0, 1, 2, 3, 4], [10, 11, 12, 13, 14], [5, 6, 7, 8, 15]];
const label = t => t === 'Organo' ? 'Órgano' : t;
const NAMES = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const COLORS = ['#ff6a5c', '#ffc857', '#74dcc4', '#6db8ff', '#c79bff'];
const HUES = [['Coral', '#ff6a5c'], ['Naranjo', '#ff9f45'], ['Amarillo', '#ffd24d'], ['Verde', '#8fd14f'], ['Menta', '#4fd1b5'], ['Azul', '#5aa9ff'], ['Violeta', '#a98bff'], ['Rosado', '#ff8fc7']];
const BANKN = 100, ABC = 'ABCD';  // presets del 00 al 99, cada uno con cuatro variantes
// Cada variante vive en un puesto fijo: slot = preset * 4 + variante
const BUILTIN = ['Piano', 'Cuerdas', 'Pad', 'Campanas', 'Organo'];

/* Escala del fader: posición 0..1 a decibeles */
const SCALE = [[0, -60], [.06, -48], [.28, -24], [.5, -12], [.65, -6], [.8, 0], [1, 6]];
const toDb = p => {
  if (p <= 0) return -Infinity;
  const i = SCALE.findIndex(s => p <= s[0]), [a, x] = SCALE[i - 1], [b, y] = SCALE[i];
  return x + (y - x) * (p - a) / (b - a);
};
const toGain = p => p <= 0 ? 0 : 10 ** (toDb(p) / 20);
const ZERO = .8;

/* ---------- Estado ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const chan = (want, pos = 0) => ({ snd: 'inc', want, pos, mute: false });
const none = () => ({ snd: null, want: '', pos: 0, mute: false });   // canal vacío
const scene = (name, ch, rev = { pos: .6, mute: false }, vol = { pos: .8, mute: false }) => ({ id: uid(), name, ch, rev: { ...rev }, vol: { ...vol } });
const ROOMS = [['Room', .9, .4], ['Hall', 2.2, .3], ['Cathedral', 4.5, .22]];   // nombre, duración en segundos, brillo
const factory = () => [
  scene('Piano y cuerdas', [chan('Piano', .8), chan('Cuerdas', .55), chan('Pad'), chan('Campanas'), chan('Organo')]),
  scene('Pad y campanas', [chan('Pad', .8), chan('Campanas', .6), chan('Cuerdas'), chan('Piano'), chan('Organo')]),
  scene('Órgano', [chan('Organo', .8), chan('Cuerdas'), chan('Pad'), chan('Campanas'), chan('Piano')]),
  scene('Capas completas', [chan('Piano', .8), chan('Cuerdas', .62), chan('Pad', .62), chan('Campanas', .45), chan('Organo')]),
];
let S = null, old = null;
try { S = JSON.parse(localStorage.nodaw2 || 'null'); old = JSON.parse(localStorage.nodaw || 'null'); } catch { /* sin guardado */ }
if (!S?.scenes?.length) {
  S = { mode: old?.mode, nch: old?.nch ?? 4, master: old?.master ?? .8, scenes: factory() };
  // Conserva la mezcla armada en la versión anterior como primer preset
  if (old?.ch) S.scenes.unshift(scene('Mi mezcla', old.ch.map((c, i) => ({ ...chan(c.want || BUILTIN[i], c.pos ?? 0), mute: !!c.mute }))));
  S.names = { 0: 'Demo' }; S.cur = S.scenes[0].id;
} else old = null;
// El master es el volumen de cada preset (antes era uno solo para todos)
S.scenes.forEach(x => { x.rev ??= { pos: .6, mute: false }; x.vol ??= { pos: S.master ?? .8, mute: false }; });
// Cada preset vive en un número fijo y tiene un color
if (S.scenes.some(x => x.slot == null)) S.scenes.forEach((x, i) => { x.slot = i; x.hue = [0, 5, 2, 4, 6, 1, 7, 3][i % 8]; });
const sort = () => S.scenes.sort((a, b) => a.slot - b.slot);
sort();
const at = n => S.scenes.find(x => x.slot === n);
const two = n => String(n).padStart(2, '0');
const code = slot => two(slot >> 2) + ' ' + ABC[slot & 3];
const byId = id => S.scenes.find(x => x.id === id);
const cur = () => byId(S.cur) || S.scenes[0];
const num = sc => code(sc.slot);
S.names ??= {};                            // nombre de cada preset; el de las variantes va en cada una
if (S.quick) {                             // antes los pads eran accesos sueltos: pasan a ser las variantes del preset 00
  S.quick.forEach((id, k) => { const x = byId(id), y = at(k); if (!x) return; if (y) y.slot = x.slot; x.slot = k; });
  delete S.quick; sort();
}
const bank = () => cur().slot >> 2, mates = b => [0, 1, 2, 3].map(k => at(b * 4 + k));

const layers = COLORS.map((c, i) => ({ i, c, ...cur().ch[i], inst: null, g: 0, awake: false }));
const master = { c: '#fff', ...cur().vol, master: true };
const rev = { c: '#ff9fd0', ...cur().rev, fx: true };
const strips = [...layers, rev, master];
let room = S.room ?? 1;
// Buffer de audio en muestras; null = automático. Convierte los tres niveles de la versión anterior.
let bsize = S.buf !== undefined ? S.buf : ({ 0: 128, 2: 1920 })[S.mode] ?? null, applied = bsize, nch = [3, 4, 5].includes(S.nch) ? S.nch : 4;
let ctx, synth, out1, midi, busy = false, oct = 48, waits = [], builtin, stress = 0, cut0 = 0, last = 'sin hacer', editing = null;
let grp = 0; const tails = new Map();      // grupos anteriores que todavía suenan: cuándo se dejaron y con qué nivel
const TRAIL = 2200;              // al cambiar de preset, lo anterior se desvanece en estos milisegundos, como los trails de una pedalera
const held = new Map(), sus = new Map(), ctl = {}; let pedal = 0, bend = 8192;
const save = () => { S.buf = bsize; S.nch = nch; S.room = room; try { localStorage.nodaw2 = JSON.stringify(S); } catch { /* sin guardado */ } };
let sayT = 0;
const say = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; clearTimeout(sayT); if (t && !err) sayT = setTimeout(() => say(''), 3500); };

/* ---------- Sonidos del usuario, guardados en el dispositivo ---------- */
const db = new Promise(r => { try {
  const q = indexedDB.open('nodaw', 2);
  q.onupgradeneeded = () => { for (const n of ['sf', 'files']) if (!q.result.objectStoreNames.contains(n)) q.result.createObjectStore(n); };
  q.onsuccess = () => r(q.result); q.onerror = q.onblocked = () => r(null);
} catch { r(null); } });
const idb = async (store, m, fn) => { const d = await db; if (!d) throw new Error('Sin almacenamiento'); return new Promise((r, x) => { const t = d.transaction(store, m), q = fn(t.objectStore(store)); t.oncomplete = () => r(q.result); t.onabort = t.onerror = () => x(t.error); }); };
const files = new Map();                   // id -> { name, file }
async function loadLibrary() {
  if (files.size) return;
  try {
    const [k, v] = [await idb('files', 'readonly', s => s.getAllKeys()), await idb('files', 'readonly', s => s.getAll())];
    k.forEach((id, i) => { if (!native || host.hasFile(id)) files.set(id, v[i]); });
    if (old?.ch) for (let i = 0; i < 5; i++) {       // sonidos de la versión anterior
      const f = await idb('sf', 'readonly', s => s.get(i));
      if (f) { const id = await addFile(f); S.scenes[0].ch[i].snd = id; if (S.cur === S.scenes[0].id) layers[i].snd = id; }
    }
    old = null; save();
  } catch { /* sin almacenamiento: solo sonidos incluidos */ }
}
async function addFile(file) {
  for (const [id, f] of files) if (f.name === file.name && f.file.size === file.size) return id;
  const id = 'f' + uid(), rec = { name: file.name, file };
  if (native) {                            // el archivo vive en la carpeta de la app; aquí queda solo su ficha
    if (!await copyFile(id, file, p => { $('chm').textContent = `Guardando ${file.name}… ${Math.round(p * 100)} %`; })) throw new Error('No se pudo guardar en el teléfono. Revisa el espacio libre.');
    rec.file = { size: file.size };
  }
  files.set(id, rec);
  try { await idb('files', 'readwrite', s => s.put(rec, id)); rec.kept = true; navigator.storage?.persist?.(); } catch { rec.kept = false; }
  return id;
}
/* Lee solo los encabezados del SF2: valida el archivo y dice cuántos bancos ocupa */
async function bankSpan(blob) {
  const rd = async (a, n) => new DataView(await blob.slice(a, a + n).arrayBuffer());
  const tag = (d, o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
  const h = blob.size > 12 ? await rd(0, 12) : null;
  if (!h || tag(h, 0) !== 'RIFF' || tag(h, 8) !== 'sfbk') throw new Error('No es un SF2 o SF3.');
  for (let p = 12; p + 12 <= blob.size;) {
    const c = await rd(p, 12), size = c.getUint32(4, true);
    if (tag(c, 0) === 'LIST' && tag(c, 8) === 'pdta') {
      const d = await rd(p + 12, size - 4);
      for (let q = 0; q + 8 <= d.byteLength;) {
        const n = d.getUint32(q + 4, true);
        if (tag(d, q) === 'phdr') {
          let m = -1;
          for (let i = 0; i < n / 38 - 1; i++) { const b = d.getUint16(q + 8 + i * 38 + 22, true); if (b < BANKS && b > m) m = b; }
          if (m < 0) throw new Error('No trae instrumentos melódicos.');
          return m + 1;
        }
        q += 8 + n + (n & 1);
      }
    }
    p += 8 + size + (size & 1);
  }
  throw new Error('El archivo está incompleto.');
}

/* ---------- Reverb ---------- */
let eqs = [], bus, conv, revOut, lastRev, lastOut, revOn = false, revT = 0;
function impulse(c, [, secs, bright]) {    // ruido estéreo que decae y se oscurece, como una sala
  const n = Math.round(c.sampleRate * secs), pre = Math.round(c.sampleRate * .012), b = new AudioBuffer({ length: n + pre, numberOfChannels: 2, sampleRate: c.sampleRate });
  for (let k = 0; k < 2; k++) {
    const d = b.getChannelData(k); let x = 9871 + k * 7919, lp = 0;
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      const t = i / n; lp += ((x / 0x3fffffff - 1) - lp) * (bright * (1 - .75 * t) + .03);
      d[i + pre] = lp * Math.exp(-6.9 * t) * Math.min(1, i / 300);
    }
  }
  return b;
}
function setRoom(k) { room = k; if (native) host.room(k); else if (ctx && revOut) { bus.disconnect(); conv?.disconnect(); conv = new ConvolverNode(ctx, { buffer: impulse(ctx, ROOMS[k]) }); conv.connect(revOut); revOn = false; } save(); }
function rampRev() {                       // con el fader en cero, la reverb se desconecta y no gasta
  const g = rev.mute ? 0 : toGain(rev.pos), now = performance.now();
  if (native) { if (lastRev !== g) host.reverb((lastRev = g) * 1.6); return; }
  if (revOut.last !== g) { revOut.last = g; revOut.gain.setTargetAtTime(g * 1.6, ctx.currentTime, .02); }
  if (g) { revT = now; if (!revOn) { bus.connect(conv); revOn = true; } } else if (revOn && now - revT > 300) { bus.disconnect(); revOn = false; }
}

/* ---------- Motor ---------- */
const pool = new Map();                    // sonidos cargados: id -> { off, span, size, presets, t }
const budget = (navigator.deviceMemory || 4) * 60 * 1048576;
const soundBlob = async id => id === 'inc' ? (builtin ??= await (await fetch('prueba.sf2?v=2')).blob()) : files.get(id)?.file;
const needs = sc => new Set(sc.ch.map(c => c.snd).filter(Boolean));
function gap(span) {
  let o = 0;
  for (const r of [...pool.values()].sort((a, b) => a.off - b.off)) { if (r.off - o >= span) return o; o = r.off + r.span; }
  return BANKS - o >= span ? o : -1;
}
/* Deja un sonido cargado en el motor. Si falta espacio, saca el que lleva más tiempo sin uso. */
async function ensure(id, keep, optional) {
  const have = pool.get(id);
  if (have) { have.t = performance.now(); return true; }
  if (native) {
    const presets = loadSound(id);
    if (!presets.length) throw new Error('No se pudo leer el sonido.');
    pool.set(id, { presets, size: files.get(id)?.file.size || 0, t: performance.now() });
    return true;
  }
  const blob = await soundBlob(id);
  if (!blob) throw new Error('El sonido ya no está en el dispositivo.');
  const span = await bankSpan(blob);
  const used = () => [...pool.values()].reduce((n, x) => n + x.size, 0);
  let off;
  while ((off = gap(span)) < 0 || (used() + blob.size > budget && pool.size > 1)) {
    if (optional) return false;
    const out = [...pool].filter(([k]) => k !== 'inc' && !keep.has(k)).sort((a, b) => a[1].t - b[1].t)[0];
    if (!out) { if (off >= 0) break; throw new Error('Este preset usa demasiados bancos a la vez.'); }
    pool.delete(out[0]); await synth.soundBankManager.deleteSoundBank(out[0]);
  }
  let done; const changed = new Promise(r => { done = r; setTimeout(r, 1500); });
  synth.eventHandler.addEvent('presetListChange', 'carga', () => done());
  await synth.soundBankManager.addSoundBank(await blob.arrayBuffer(), id, off);
  await changed;
  synth.eventHandler.removeEvent('presetListChange', 'carga');
  const presets = synth.presetList.filter(p => !p.isDrum && p.bankMSB >= off && p.bankMSB < off + span)
    .map(p => ({ name: p.name, bank: p.bankMSB, lsb: p.bankLSB, prog: p.program }));
  if (!presets.length) { await synth.soundBankManager.deleteSoundBank(id); throw new Error('No trae instrumentos melódicos.'); }
  pool.set(id, { off, span, size: blob.size, presets, t: performance.now() });
  layers.forEach(choose);                  // cargar un banco puede reasignar los canales
  return true;
}
const ch = l => GROUPS[grp][l.i];
const find = l => { const p = pool.get(l.snd)?.presets; return p ? p.find(x => x.name === l.want) || p[0] : null; };
function choose(l) {
  const p = l.inst = find(l);
  if (!p) return;
  if (native) return void host.program(ch(l), l.snd, p.bank, p.prog);
  synth.controllerChange(ch(l), 0, p.bank);
  synth.controllerChange(ch(l), 32, p.lsb);
  synth.programChange(ch(l), p.prog);
}
const cutCh = c => { synth.controllerChange(c, 64, 0); synth.controllerChange(c, 120, 0); };
const cutOff = l => cutCh(ch(l));
const setGain = (l, g) => { l.g = g; synth.midiChannels[ch(l)].setSystemParameter('gain', g); };
const sync = l => { synth.controllerChange(ch(l), 1, ctl[1] ?? 0); synth.controllerChange(ch(l), 11, ctl[11] ?? 127); synth.controllerChange(ch(l), 64, pedal); synth.pitchWheel(ch(l), bend); };

/* Capa dormida: con el fader en cero (o en mute) no recibe notas ni gasta voces */
function wake(l) {
  l.awake = true;
  if (!synth) return;
  sync(l);
  for (const [n, v] of new Map([...sus, ...held])) synth.noteOn(ch(l), n, v);
}
// Solo: si hay algún canal en solo, los demás callan. Es momentáneo, no se guarda en el preset.
const soloing = () => layers.some(l => l.solo && l.i < nch);
const heard = l => !!l.snd && !l.mute && l.i < nch && (l.solo || !soloing());
// El master va dentro de cada canal: así lo que quedó sonando del preset anterior conserva su volumen
const volume = () => master.mute ? 0 : toGain(master.pos);
const target = l => heard(l) ? toGain(l.pos) * volume() : 0;
function ramps() {               // suaviza los movimientos y duerme al llegar a cero
  if (synth && !busy) for (const l of layers) {
    const t = target(l);
    if (t > 0 && !l.awake) wake(l);
    if (l.g !== t) setGain(l, Math.abs(t - l.g) < .004 ? t : l.g + (t - l.g) * .4);
    if (t === 0 && l.g === 0 && l.awake) { l.awake = false; cutOff(l); }
  }
  if (synth) for (const [g, x] of tails) {   // se apaga de a poco aunque las teclas sigan apretadas
    const k = 1 - (performance.now() - x.t) / TRAIL;
    GROUPS[g].forEach((c, i) => { if (x.g[i]) synth.midiChannels[c].setSystemParameter('gain', k > 0 ? x.g[i] * k * k : 0); });
    if (k < -.05) { GROUPS[g].forEach(cutCh); tails.delete(g); }
  }
  if ((revOut || (native && synth)) && !busy) rampRev();
  const o = master.mute ? 0 : BASE * 10 ** (S.level / 20);
  if (native && synth && lastOut !== o) host.out(lastOut = o);
  routeSync();
  if (out1 && out1.last !== o) { out1.last = o; out1.gain.setTargetAtTime(o, ctx.currentTime, .015); }
}

let ctxRate = 0;
/* En la app las notas van directo del teclado al motor: hay que decirle qué canales suenan */
let routed = '';
function routeSync() {
  if (!native || !synth) return;
  let live = 0, tail = 0;
  for (const l of layers) if (l.awake) live |= 1 << ch(l);
  for (const g of tails.keys()) for (const c of GROUPS[g]) tail |= 1 << c;
  const k = live + '/' + tail;
  if (k !== routed) { routed = k; host.route(live, tail); }
}
const breathe = () => new Promise(r => setTimeout(r));   // deja que la pantalla se actualice
async function bootNative() {
  if (busy) return;
  busy = true; $('on').disabled = true; $('smsg').textContent = 'Cargando sonidos…'; await breathe();
  try {
    const s = refresh();
    if (!s.burst) throw new Error('Android no entregó una salida de audio. Cierra otras apps de sonido y vuelve a intentar.');
    synth = new NativeSynth();
    if (S.path) { const x = paths().find(q => q.key === S.path); if (x) { host.path(x.i); Object.assign(s, refresh()); } }
    ctx = { state: 'running', sampleRate: s.rate, resume() {} };
    ctxRate = s.rate; BLOCK = s.burst; MAXBUF = Math.max(s.burst * 4, Math.min(s.cap, 4096));
    host.buffer(bsize || 0); setRoom(room); setEq();
    layers.forEach(l => { l.an = nativeMeter(() => ch(l)); }); rev.an = nativeMeter(16); master.an = nativeMeter(17);
    await ensure('inc'); await loadLibrary();
    // Deja en memoria los instrumentos de los presets, partiendo por el actual y los pads
    const order = [...new Set([cur(), ...mates(bank()).filter(Boolean), ...S.scenes])];
    const list = order.flatMap(sc => sc.ch.filter(c => c.snd)), sizes = new Map(), limit = (navigator.deviceMemory || 4) * 150 * 1048576;
    let k = 0;
    for (const c of list) {
      $('smsg').textContent = `Cargando sonidos ${++k} de ${list.length}…`; await breathe();
      try {
        await ensure(c.snd);
        const p = pool.get(c.snd); sizes.set(c.snd, p.size);
        const q = p.presets.find(x => x.name === c.want) || p.presets[0];
        if ([...sizes.values()].reduce((a, b) => a + b, 0) < limit) host.pin(c.snd, q.bank, q.prog);
      } catch { /* se avisa al usar ese preset */ }
    }
    for (const l of layers) { repair(l); choose(l); l.awake = false; setGain(l, 0); }
    names(); $('start').hidden = true; busy = false; zero();
    await connect();
  } catch (e) { synth = null; $('smsg').textContent = 'No se pudo encender: ' + e.message; }
  busy = false; $('on').disabled = false; modeButtons();
}
async function boot() {
  if (native) return bootNative();
  if (busy) return;
  busy = true; applied = bsize; stress++; $('on').disabled = true; $('smsg').textContent = 'Cargando sonidos…';
  modeButtons();
  try {
    if (!isSecureContext || !window.AudioWorkletNode) throw new Error('Abre esta página por HTTPS en Chrome.');
    if (ctx) { synth?.destroy(); await ctx.close(); ctx = synth = out1 = revOut = null; pool.clear(); tails.clear(); grp = 0; }
    const c = ctx = new AudioContext({ latencyHint: bsize ? bsize / (ctxRate || 48000) : 'interactive' });
    // Otra app o una llamada puede detener el audio
    c.onstatechange = () => { if (c !== ctx || busy || document.hidden || c.state === 'running') return; notice(true, 'El audio se detuvo', 'Toca aquí para reanudarlo.'); };
    ctxRate = c.sampleRate;
    await c.resume();
    await c.audioWorklet.addModule('spessasynth_processor.min.js');
    synth = new WorkletSynthesizer(c);
    await c.audioWorklet.addModule('limitador.js?v=1');
    const pre = new GainNode(c, { gain: 0 }), lim = new AudioWorkletNode(c, 'limitador', { outputChannelCount: [2] });
    synth.connect(pre);
    eqs = EQ.map(([, type], i) => new BiquadFilterNode(c, { type, frequency: S.eq[i][0], Q: EQQ, gain: 0 }));
    const post = eqs.reduce((a, n) => a.connect(n), pre); setEq(); post.connect(lim); lim.connect(c.destination);
    out1 = pre; master.an = meter(c); lim.connect(master.an);
    bus = new GainNode(c);
    revOut = new GainNode(c, { gain: 0 }); revOut.connect(pre); rev.an = meter(c); revOut.connect(rev.an);
    for (const n of GROUPS.flat()) synth.connectChannel(bus, n);
    conv = null; setRoom(room);
    await ensure('inc', new Set());
    await synth.isReady;
    synth.setSystemParameter('voiceCap', 160);
    synth.setSystemParameter('reverbGain', 0);   // solo suena la reverb del mezclador
    await loadLibrary();
    // Se carga todo lo que quepa antes de tocar: leer un SF2 grande en vivo puede cortar el audio
    const i = S.scenes.indexOf(cur()), n = S.scenes.length;
    const order = [cur(), S.scenes[(i + 1) % n], S.scenes[(i + n - 1) % n], ...mates(bank()).filter(Boolean), ...S.scenes];
    const ids = [...new Set(order.flatMap(x => [...needs(x)]))].filter(x => x !== 'inc'), must = needs(cur());
    let k = 0;
    for (const id of ids) {
      $('smsg').textContent = `Cargando sonidos ${++k} de ${ids.length}…`;
      try { await ensure(id, must, !must.has(id)); } catch { /* se avisa al usar ese preset */ }
    }
    for (const l of layers) { l.an = meter(c); synth.connectChannel(l.an, ch(l)); repair(l); choose(l); l.awake = false; setGain(l, 0); }
    names(); $('start').hidden = true; zero();
    busy = false;
    await connect();
  } catch (e) { $('start').hidden = false; $('smsg').textContent = 'No se pudo encender: ' + e.message; }
  busy = false; $('on').disabled = false; modeButtons();
  if (ctx && synth && applied !== bsize) boot();     // se movió el control mientras reiniciaba
}
const meter = c => new AnalyserNode(c, { fftSize: 1024 });
function repair(l) {                       // sonido perdido: deja el canal vacío y avisa
  if (!l.snd || pool.has(l.snd)) return;
  l.snd = null; l.want = '';
  say(`Canal ${l.i + 1}: no se pudo cargar su sonido.`, true);
}

/* ---------- EQ general ---------- */
/* Paramétrico de tres puntos sobre toda la salida, después de la reverb. El motor nativo usa el mismo (motor.h). */
const EQ = [['Bajo', 'lowshelf', 40, 500], ['Medio', 'peaking', 150, 6000], ['Agudo', 'highshelf', 2000, 14000]];   // nombre, tipo, rango en Hz
const EQQ = .8, EQC = ['#ff6a5c', '#ffd24d', '#6db8ff'];
const CURVES = [['Plano', [[100, 0], [1000, 0], [8000, 0]]], ['Más cuerpo', [[120, 5], [300, 3], [8000, 0]]], ['Más power', [[100, 7], [2500, 3], [8000, 3]]], ['Más brillo', [[100, 0], [2500, 2], [8000, 5]]]];
if (S.eq?.length === 4 && typeof S.eq[0] === 'number') {   // EQ de cuatro bandas de la versión anterior
  const [lo, body, pres, hi] = S.eq, mid = Math.abs(pres) > Math.abs(body) ? [2500, pres] : [250, body];
  S.eq = [[100, lo], mid, [8000, hi]];
}
if (S.eq?.length !== 3) S.eq = CURVES[0][1].map(x => [...x]);
S.eqOn ??= true;
S.level ??= 0;                             // nivel general en dB, aparte del volumen de cada preset
const BASE = 2.2;                          // con 0 dB, un acorde llega cerca del techo del limitador
function setEq() {
  S.eq.forEach(([f, v], i) => {
    const g = S.eqOn ? v : 0;
    if (native) host.eq(i, f, g); else if (eqs[i]) { eqs[i].gain.setTargetAtTime(g, ctx.currentTime, .02); eqs[i].frequency.setTargetAtTime(f, ctx.currentTime, .02); }
  });
}
function eqChanged() { if (synth) setEq(); drawEq(); }
/* Ganancia en dB de una banda a la frecuencia f (fórmulas RBJ) */
function bandDb(i, f) {
  const [f0, g] = S.eq[i]; if (!g) return 0;
  const A = 10 ** (g / 40), w0 = 2 * Math.PI * f0 / 48000, c = Math.cos(w0), al = Math.sin(w0) / (i === 1 ? 2 * EQQ : Math.SQRT2);
  let b, a;
  if (i === 1) { b = [1 + al * A, -2 * c, 1 - al * A]; a = [1 + al / A, -2 * c, 1 - al / A]; }
  else {
    const q = 2 * Math.sqrt(A) * al, s = i ? -1 : 1;
    b = [A * (A + 1 - s * (A - 1) * c + q), s * 2 * A * (A - 1 - s * (A + 1) * c), A * (A + 1 - s * (A - 1) * c - q)];
    a = [A + 1 + s * (A - 1) * c + q, -s * 2 * (A - 1 + s * (A + 1) * c), A + 1 + s * (A - 1) * c - q];
  }
  const w = 2 * Math.PI * f / 48000, mag = ([x, y, z]) => (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(mag(b) / mag(a));
}
const EQLO = 30, EQHI = 18000, EQDB = 15;  // límites del gráfico
const eqX = f => Math.log(f / EQLO) / Math.log(EQHI / EQLO) * 100, eqY = g => 50 - g / EQDB * 50;
const hzText = f => f < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(1).replace('.0', '').replace('.', ',')} kHz`;
const dbText = g => (g > 0 ? '+' : g < 0 ? '−' : '') + String(Math.abs(g)).replace('.', ',') + ' dB';
function drawEq() {
  const flat = S.eq.every(x => !x[1]);
  $('beq').setAttribute('aria-pressed', S.eqOn && !flat);
  $('eqon').setAttribute('aria-pressed', S.eqOn); $('eqon').textContent = S.eqOn ? 'Activado' : 'Apagado';
  $('eqg').classList.toggle('byp', !S.eqOn);
  let d = '';
  for (let k = 0; k <= 100; k++) { const f = EQLO * (EQHI / EQLO) ** (k / 100); d += `${k ? 'L' : 'M'}${k} ${Math.max(0, Math.min(100, eqY(bandDb(0, f) + bandDb(1, f) + bandDb(2, f)))).toFixed(2)}`; }
  $('eqline').setAttribute('d', d); $('eqfill').setAttribute('d', d + 'L100 50L0 50Z');
  S.eq.forEach(([f, g], i) => {
    const h = $('eqg').querySelectorAll('.pt')[i], t = `${hzText(f)}, ${dbText(g)}`;
    h.style.left = eqX(f) + '%'; h.style.top = eqY(g) + '%'; h.setAttribute('aria-valuenow', g); h.setAttribute('aria-valuetext', t);
    $('eqr').children[i].querySelector('span').textContent = `${hzText(f)}  ${dbText(g)}`;
  });
  $('lvl').querySelector('input').value = S.level; $('lvl').querySelector('output').textContent = dbText(S.level);
  [...$('eqp').children].forEach((b, k) => b.setAttribute('aria-pressed', CURVES[k][1].join() === S.eq.join()));
}

/* ---------- Presets ---------- */
/* Volúmenes en prueba: se conservan al ir y volver entre presets, hasta tocar Guardar o cerrar la app */
const trial = new Map();
const same = (a, b) => Math.abs(a.pos - b.pos) < .001 && !a.mute === !b.mute;
function keepTrial() { const c = cur(); if (same(master, c.vol)) trial.delete(c.id); else trial.set(c.id, { pos: master.pos, mute: master.mute }); }
let wantId = null, going = false;
async function go(id) {
  if (!byId(id)) return;
  wantId = id;
  if (going || busy) return;
  going = true;
  try { while (wantId) { const x = wantId; wantId = null; await change(byId(x)); } } finally { going = false; }
}
async function change(sc) {
  if (!sc) return;
  if (sc.id === S.cur) { layers.forEach(l => { l.pos = sc.ch[l.i].pos; l.mute = sc.ch[l.i].mute; paint(l); }); Object.assign(rev, sc.rev); Object.assign(master, sc.vol); trial.delete(sc.id); paint(rev); paint(master); return head(); }
  if (synth) {
    const keep = new Set([...needs(sc), ...layers.map(l => l.snd)]), miss = [...needs(sc)].filter(x => !pool.has(x));
    if (miss.length) say(`Cargando ${sc.name}…`);
    for (const x of miss) try { await ensure(x, keep); } catch { /* repair() avisa */ }
    if (miss.length) say('');
    needs(sc).forEach(x => { const q = pool.get(x); if (q) q.t = performance.now(); });
    if (wantId) return;                    // llegó otro cambio mientras cargaba
    tails.set(grp, { t: performance.now(), g: layers.map(l => l.g) });
    layers.forEach(l => synth.disconnectChannel(l.an, ch(l)));
    grp = (grp + 1) % GROUPS.length;
    if (tails.delete(grp)) GROUPS[grp].forEach(cutCh);
  }
  keepTrial();
  S.cur = sc.id; Object.assign(rev, sc.rev); Object.assign(master, trial.get(sc.id) || sc.vol); paint(rev); paint(master);
  layers.forEach(l => { l.solo = false; });
  for (const l of layers) {
    Object.assign(l, sc.ch[l.i]);
    if (synth) {
      repair(l); choose(l); sync(l);
      synth.connectChannel(l.an, ch(l));
      setGain(l, target(l)); l.awake = l.g > 0; l.lv = 0;
    }
  }
  routeSync();
  names(); save();
}
/* Flechas: van al preset vecino en uso y conservan la variante si existe */
function step(d) {
  const from = (byId(wantId) || cur()).slot, all = [...new Set(S.scenes.map(x => x.slot >> 2))], i = all.indexOf(from >> 2);
  if (all.length < 2) return say('Por ahora solo hay un preset. Toca su número para crear otro.');
  const m = mates(all[(i + d + all.length) % all.length]); go((m[from & 3] || m.find(Boolean)).id);
}
/* Los sonidos se guardan solos; los niveles y mutes, solo con Guardar */
const keepSound = l => { const c = cur().ch[l.i]; c.snd = l.snd; c.want = l.want; save(); };
const dirty = () => [...strips].some(l => { const c = l.fx ? cur().rev : l.master ? cur().vol : cur().ch[l.i]; return Math.abs(c.pos - l.pos) > .001 || c.mute !== l.mute; });
function store() { layers.forEach(l => { const c = cur().ch[l.i]; c.pos = l.pos; c.mute = l.mute; }); cur().rev = { pos: rev.pos, mute: rev.mute }; cur().vol = { pos: master.pos, mute: master.mute };
  trial.delete(cur().id); const n = trial.size;
  for (const [id, v] of trial) { const x = byId(id); if (x) x.vol = v; }
  trial.clear(); save(); head();
  say(n ? `Guardado ${num(cur())} y el volumen de ${n} variante${n > 1 ? 's' : ''} más.` : `Niveles guardados en ${num(cur())}.`);
}

/* ---------- Notas ---------- */
function send(st, a, b, played) {            // played: el motor nativo ya la tocó
  const on = st === 0x90 && b, off = st === 0x80 || (st === 0x90 && !b);
  if (on) { held.set(a, b); sus.delete(a); }
  if (off) { if (pedal >= 64 && held.has(a)) sus.set(a, held.get(a)); held.delete(a); }
  if (st === 0xB0 && a === 64) { pedal = b; if (b < 64) sus.clear(); }
  if (st === 0xB0 && (a === 120 || a === 123)) { held.clear(); sus.clear(); }
  if (st === 0xB0 && (a === 1 || a === 11)) ctl[a] = b;
  if (st === 0xE0) bend = a | b << 7;
  if (st < 0xA0 || st === 0xB0) dots();
  if (!synth) return;
  if (native) {
    if (!played) host.midi(st, a, b);
    if (on) $('note').textContent = NAMES[a % 12] + (Math.floor(a / 12) - 1);
    return;
  }
  for (const l of layers) {
    if (!l.awake) continue;
    if (on) synth.noteOn(ch(l), a, b);
    else if (off) synth.noteOff(ch(l), a);
    else if (st === 0xB0 && [1, 11, 64, 66, 67, 120, 123].includes(a)) synth.controllerChange(ch(l), a, b);
    else if (st === 0xD0) synth.channelPressure(ch(l), a);
    else if (st === 0xE0) synth.pitchWheel(ch(l), bend);
  }
  // Lo que quedó sonando del preset anterior solo recibe el término de las notas y el pedal
  if (off || (st === 0xB0 && [64, 120, 123].includes(a))) for (const g of tails.keys()) for (const c of GROUPS[g]) { if (off) synth.noteOff(c, a); else synth.controllerChange(c, a, b); }
  if (on) $('note').textContent = NAMES[a % 12] + (Math.floor(a / 12) - 1);
}
function panic() { stress++; held.clear(); sus.clear(); pedal = 0; dots(); if (synth) { GROUPS.flat().forEach(cutCh); synth.stopAll(true); } }

/* ---------- MIDI ---------- */
async function connect() {
  if (native) {
    const read = () => { midi = { inputs: new Map(JSON.parse(host.devices()).map(d => [d.id, { ...d, state: 'connected' }])) }; scan(); };
    globalThis.__nd = (what, data) => { if (what === 'dev') read(); else for (const m of data.split(';')) if (m) { const [s, a, b] = m.split(','); send(+s, +a, +b, true); } };
    return read();
  }
  if (!navigator.requestMIDIAccess) return say('Este navegador no soporta MIDI. Usa Chrome en Android.', true);
  if (!midi) {
    try { midi = await navigator.requestMIDIAccess({ sysex: false }); }
    catch { return say('Falta el permiso MIDI: actívalo en los ajustes del sitio y recarga.', true); }
    midi.onstatechange = scan;
  }
  scan();
}
/* Conexión del teclado: avisa si se pierde y se recupera sola al volver */
const known = new Map();                   // id -> nombre de lo que está conectado
const lost = new Set(); let alertT = 0;
const title = names => { const all = [...new Set(names)], own = all.filter(x => !/midi through/i.test(x)), n = own.length ? own : all; return n[0] + (n.length > 1 ? ` y ${n.length - 1} más` : ''); };
const plugged = access => [...access.inputs.values()].filter(p => p.state === 'connected');
function scan() {
  const ins = plugged(midi), now = new Set(ins.map(p => p.id ?? p.name));
  ins.forEach(p => { p.onmidimessage = onMidi; });
  let gone = false, back = false;
  for (const [id, name] of known) if (!now.has(id)) { known.delete(id); lost.add(name); gone = true; }
  for (const p of ins) { const id = p.id ?? p.name; if (!known.has(id)) { const name = p.name || 'Teclado MIDI'; known.set(id, name); lost.delete(name); back = true; } }
  if (gone) panic();                       // evita que quede una nota pegada
  $('dev').textContent = ins.length ? title(known.values()) : lost.size ? 'Desconectado' : 'Sin teclado';
  $('dev').className = ins.length ? '' : 'off'; $('dev2').textContent = $('dev').textContent;
  clearTimeout(alertT);                    // un teclado puede tener varios puertos: se avisa una sola vez
  alertT = setTimeout(() => {
    if (lost.size) { if (gone || !$('alert').classList.contains('bad')) navigator.vibrate?.([120, 80, 120]); notice(true, `Se desconectó ${title(lost)}`, 'Revisa el cable. Se reconecta solo.'); }
    else if (back) notice(false, `${title(known.values())} conectado`, '');
  }, 250);
}
let noticeT = 0;
function notice(bad, text, more) {
  const a = $('alert'); clearTimeout(noticeT);
  $('alertt').textContent = text; $('alertm').textContent = more; a.className = (bad ? 'bad' : 'good') + ' show';
  document.body.classList.toggle('down', bad);
  if (a.popover) { if (a.matches(':popover-open')) a.hidePopover(); a.showPopover(); }   // sobre cualquier ventana abierta
  if (!bad) noticeT = setTimeout(quiet1, 2500);
}
function quiet1() { document.body.classList.remove('down'); const a = $('alert'); a.classList.remove('show'); if (a.popover && a.matches(':popover-open')) a.hidePopover(); }
if ('popover' in HTMLElement.prototype) $('alert').popover = 'manual';
$('alert').onclick = () => { lost.clear(); quiet1(); if (ctx?.state !== 'running') ctx?.resume(); };
/* Revisión propia cada 3 segundos, por si el navegador no informa el cambio */
let checking = false;
setInterval(async () => {
  if (native || !midi || checking || document.hidden) return;
  checking = true;
  try {
    const fresh = await navigator.requestMIDIAccess({ sysex: false }), ids = a => plugged(a).map(p => p.id ?? p.name).sort().join();
    if (ids(fresh) !== [...known.keys()].sort().join()) {
      midi.onstatechange = null; for (const p of midi.inputs.values()) p.onmidimessage = null;   // sin esto llegaría cada nota dos veces
      midi = fresh; midi.onstatechange = scan; scan();
    }
  } catch { /* se reintenta en la próxima vuelta */ }
  checking = false;
}, 3000);
function onMidi(e) {
  const [s, a = 0, b = 0] = e.data;
  if (s >= 0xF0) return;
  send(s & 0xF0, a, b);
  if ((s & 0xF0) === 0x90 && b) { waits.push(Math.max(0, performance.now() - e.timeStamp)); if (waits.length > 50) waits.shift(); }
}

/* ---------- Mezclador ---------- */
const el = (t, c, p) => { const e = document.createElement(t); if (c) e.className = c; p?.append(e); return e; };
for (const s of strips) {
  const st = s.el = el('section', 'ch' + (s.master || s.fx ? ' master' : ''), $('mix'));
  st.style.setProperty('--c', s.c);
  const nm = el(s.master ? 'div' : 'button', 'nm', st); s.nm = el('span', '', nm);
  s.nm.textContent = s.master ? 'Volumen' : s.fx ? 'Reverb' : label(s.want);
  if (s.fx) nm.onclick = () => $('drev').showModal(); else if (!s.master) nm.onclick = () => openCh(s);
  const bd = el('div', 'bd', st); s.bar = el('i', '', el('div', 'mt', bd));
  const fd = s.fd = el('div', 'fd', bd), sc = el('div', 'sc', bd);
  for (const [p, t] of [[1, '6'], [.8, '0'], [.65, '6'], [.5, '12'], [.28, '24'], [0, '∞']]) {
    el('u', p === .8 ? 'z' : '', fd).style.setProperty('--p', p);
    const x = el('span', '', sc); x.textContent = t; x.style.setProperty('--p', p);
  }
  s.cap = el('div', 'cap', fd); s.db = el('div', 'db', st);
  const ms = el('div', 'ms', st); s.mu = el('button', 'mu', ms); s.mu.textContent = 'Mute';
  // Mute y Solo se excluyen en un mismo canal: activar uno apaga el otro
  s.mu.onclick = () => { s.mute = !s.mute; if (s.mute && s.solo) s.solo = false; strips.forEach(paint); ramps(); save(); head(); };
  if (s.master) { const b = el('button', 'mu eq', ms); b.id = 'beq'; b.textContent = 'EQ'; b.onclick = () => { drawEq(); $('deq').showModal(); }; }
  if (!s.master && !s.fx) {
    s.so = el('button', 'mu so', ms); s.so.textContent = 'Solo';
    s.so.onclick = () => { s.solo = !s.solo; if (s.solo) s.mute = false; layers.forEach(paint); ramps(); head(); };
  }
  Object.entries({ role: 'slider', tabindex: 0, 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-valuemax': 100 }).forEach(a => fd.setAttribute(...a));
  // Arrastre relativo: tocar el fader nunca hace saltar el volumen
  let drag = null, tap = 0;
  fd.onpointerdown = e => {
    e.preventDefault(); fd.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, y: e.clientY, p: s.pos, h: fd.clientHeight - s.cap.offsetHeight, moved: false };
  };
  fd.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    if (Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
    if (drag.moved) set(s, drag.p + (drag.y - e.clientY) / drag.h);
  };
  fd.onpointerup = fd.onpointercancel = e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved && e.type === 'pointerup') { if (e.timeStamp - tap < 350) { set(s, ZERO); tap = 0; } else tap = e.timeStamp; }
    drag = null; save(); head();
  };
  fd.onkeydown = e => {
    const d = { ArrowUp: .02, ArrowRight: .02, ArrowDown: -.02, ArrowLeft: -.02, PageUp: .1, PageDown: -.1 }[e.key];
    if (d) set(s, s.pos + d); else if (e.key === 'Home') set(s, 0); else if (e.key === 'End') set(s, 1); else return;
    e.preventDefault(); save(); head();
  };
  s.lv = 0; paint(s);
}
function set(s, p) { s.pos = p < .012 ? 0 : Math.min(1, p); if (Math.abs(s.pos - ZERO) < .008) s.pos = ZERO; paint(s); }
function paint(s) {
  const d = toDb(s.pos), t = s.mute ? 'Mute' : s.pos ? (d > .05 ? '+' : '') + d.toFixed(1).replace('-0.0', '0.0').replace('.', ',') : 'Off';
  s.cap.style.bottom = `calc(${s.pos} * (100% - var(--cap)))`;
  s.db.textContent = t; s.mu.setAttribute('aria-pressed', s.mute);
  s.el.classList.toggle('zz', !s.pos || (s.so ? !heard(s) : s.mute));
  if (s.so) { s.so.setAttribute('aria-pressed', !!s.solo); s.so.setAttribute('aria-label', 'Solo ' + s.nm.textContent); }
  s.fd.setAttribute('aria-valuenow', Math.round(s.pos * 100)); s.fd.setAttribute('aria-valuetext', t);
  s.fd.setAttribute('aria-label', s.master ? 'Volumen del preset' : 'Volumen ' + s.nm.textContent); s.mu.setAttribute('aria-label', 'Mute ' + s.nm.textContent);
}
/* Puntos del EQ: a los lados cambia la frecuencia, arriba y abajo la ganancia. Dos toques lo dejan en 0. */
EQ.forEach(([name, , lo, hi], i) => {
  const h = el('div', 'pt', $('eqg')), r = el('p', '', $('eqr')); h.textContent = name[0];
  for (const x of [h, r]) x.style.setProperty('--c', EQC[i]);
  el('b', '', r).textContent = name; el('span', '', r);
  Object.entries({ role: 'slider', tabindex: 0, 'aria-label': name, 'aria-valuemin': -12, 'aria-valuemax': 12 }).forEach(x => h.setAttribute(...x));
  const put = (f, g) => {
    f = Math.min(hi, Math.max(lo, f)); g = Math.min(12, Math.max(-12, g));
    S.eq[i] = [f < 1000 ? Math.round(f / 5) * 5 : Math.round(f / 100) * 100, Math.abs(g) < .7 ? 0 : Math.round(g * 2) / 2];
    S.eqOn = true; eqChanged();
  };
  let drag = null, tap = 0;
  h.onpointerdown = e => { e.preventDefault(); h.focus({ preventScroll: true }); h.setPointerCapture(e.pointerId); const b = $('eqg').getBoundingClientRect(); drag = { id: e.pointerId, x: e.clientX, y: e.clientY, f: S.eq[i][0], g: S.eq[i][1], b, moved: false }; };
  h.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) put(drag.f * (EQHI / EQLO) ** (dx / drag.b.width), drag.g - dy / drag.b.height * 2 * EQDB);
  };
  h.onpointerup = h.onpointercancel = e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved && e.type === 'pointerup') { if (e.timeStamp - tap < 350) { put(S.eq[i][0], 0); tap = 0; } else tap = e.timeStamp; }
    drag = null; save();
  };
  h.onkeydown = e => {
    const [f, g] = S.eq[i], k = { ArrowUp: [f, g + 1], ArrowDown: [f, g - 1], ArrowRight: [f * 1.1 + 3, g], ArrowLeft: [f / 1.1 - 3, g] }[e.key];
    if (k) { e.preventDefault(); put(...k); save(); }
  };
});
CURVES.forEach(([t, g]) => { const b = el('button', '', $('eqp')); b.textContent = t; b.onclick = () => { S.eq = g.map(x => [...x]); S.eqOn = true; eqChanged(); save(); }; });
$('lvl').querySelector('input').oninput = e => { S.level = +e.target.value; save(); drawEq(); };
$('eqon').onclick = () => { S.eqOn = !S.eqOn; eqChanged(); save(); };
drawEq();
const names = () => { layers.forEach(l => { l.nm.textContent = l.snd ? label(l.inst?.name || l.want) : '+ Sonido'; paint(l); }); head(); };

/* ---------- Arrastrar y soltar ---------- */
/* Con el dedo: mantener apretado un instante levanta la pieza. Un toque normal sigue siendo un toque. */
let lifted = null;
addEventListener('touchmove', e => { if (lifted) e.preventDefault(); }, { passive: false });
/* hold: qué hacer si se mantiene apretado sin mover */
function draggable(node, sel, drop, hold) {
  let t = 0, t2 = 0, far = false, x0, y0, id = null, skip = false, ghost, over, dx, dy, y = 0;
  const lift = () => {
    lifted = node; skip = true; navigator.vibrate?.(15);
    const b = node.getBoundingClientRect(); ghost = node.cloneNode(true); ghost.removeAttribute('id');
    ghost.classList.add('ghost'); ghost.style.width = b.width + 'px'; ghost.style.height = b.height + 'px'; dx = x0 - b.left; dy = y0 - b.top;
    ghost.style.setProperty('--q', b.width + 'px');
    ghost.style.setProperty('--c', getComputedStyle(node).getPropertyValue('--c'));
    (node.closest('dialog') || document.body).append(ghost); node.classList.add('lift'); place(x0, y0); edge();
  };
  const place = (x, yy) => {
    y = yy; ghost.style.left = x - dx + 'px'; ghost.style.top = yy - dy + 'px';
    const o = document.elementFromPoint(x, yy)?.closest(sel); const n = o && o !== node ? o : null;
    if (n !== over) { over?.classList.remove('over'); over = n; n?.classList.add('over'); }
  };
  const edge = () => {                     // acercarse al borde de la lista la desplaza
    if (!lifted || lifted !== node) return;
    const g = node.closest('dialog') && $('slots'), b = g?.getBoundingClientRect();
    if (b && over?.dataset.slot != null) { if (y > b.bottom - 34) g.scrollTop += 7; else if (y < b.top + 34) g.scrollTop -= 7; }
    requestAnimationFrame(edge);
  };
  const end = (e, ok) => {
    if (e.pointerId !== id) return;
    clearTimeout(t); clearTimeout(t2); id = null;
    if (lifted !== node) return;
    lifted = null; ghost.remove(); node.classList.remove('lift'); over?.classList.remove('over');
    const o = over; over = null; if (hold && !far) { if (e.type !== 'pointercancel') hold(); } else if (ok) drop(o);
  };
  node.addEventListener('pointerdown', e => {
    skip = far = false; if (id != null || e.button) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY;
    if (e.pointerType !== 'mouse') t = setTimeout(lift, 280);
    if (hold) t2 = setTimeout(() => { if (!far && id != null) { if (lifted !== node) skip = true; if (lifted === node) end({ pointerId: id, type: 'hold' }, false); else { id = null; hold(); } } }, 650);
  });
  addEventListener('pointermove', e => {
    if (!node.isConnected || e.pointerId !== id) return;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) > 9) far = true;
    if (lifted === node) return place(e.clientX, e.clientY);
    if (far) { clearTimeout(t2); if (e.pointerType === 'mouse') { lift(); place(e.clientX, e.clientY); } else { clearTimeout(t); id = null; } }
  }, { signal: node.gone?.signal });
  addEventListener('pointerup', e => end(e, true), { signal: node.gone?.signal });
  addEventListener('pointercancel', e => end(e, false), { signal: node.gone?.signal });
  node.addEventListener('click', e => { if (skip) { skip = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}

/* ---------- Barra de presets ---------- */
const hue = sc => HUES[sc?.hue ?? 0][1];
/* Lleva un preset o variante a otro puesto; si está ocupado, se intercambian */
function moveTo(from, to) { const x = at(from), y = at(to); if (x) x.slot = to; if (y) y.slot = from; sort(); save(); head(); }
let quickGone;
/* Pads: las cuatro variantes del preset actual */
function drawQuick() {
  quickGone?.abort(); quickGone = new AbortController();
  const b0 = bank() * 4;
  $('quick').replaceChildren(...mates(bank()).map((q, k) => {
    const b = el('button', 'q' + (q ? '' : ' free')); b.dataset.q = k; b.gone = quickGone;
    el('b', '', b).textContent = ABC[k]; el('span', '', b).textContent = q ? q.name : 'Libre';
    b.style.setProperty('--c', q ? hue(q) : '#5b4a62'); b.setAttribute('aria-pressed', q === cur());
    b.setAttribute('aria-label', `Variante ${ABC[k]}: ` + (q ? q.name : 'libre'));
    b.onclick = () => { if (q) go(q.id); else openPre(b0 + k); };
    if (q) draggable(b, '.q', o => { if (o) moveTo(b0 + k, b0 + +o.dataset.q); }, () => openPre(b0 + k));
    return b;
  }));
}
let drawn = '';
function head() {
  const c = cur();
  $('num').textContent = two(bank()); $('cname').textContent = S.names[bank()] || c.name; $('num').style.color = hue(c);
  const ms = mates(bank()), wait = ms.map(x => !!x && (x === c ? !same(master, c.vol) : trial.has(x.id)));
  const count = [...trial.keys()].filter(id => id !== c.id && byId(id)).length + (dirty() ? 1 : 0);
  $('store').disabled = !count; $('store').textContent = count > 1 ? `Guardar ${count}` : 'Guardar';
  const key = JSON.stringify([S.cur, ms.map(q => q && [q.slot, q.name, q.hue])]);
  if (key !== drawn && !lifted) { drawn = key; drawQuick(); }
  [...$('quick').children].forEach((b, k) => b.classList.toggle('pend', wait[k]));
}
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1); $('store').onclick = store;

/* Botón que pide un segundo toque antes de borrar */
function twice(b, text, fn) {
  let t = 0; b.textContent = text;
  b.onclick = () => { if (t) { clearTimeout(t); t = 0; b.textContent = text; fn(); } else { b.textContent = '¿Seguro? Toca otra vez'; t = setTimeout(() => { t = 0; b.textContent = text; }, 2500); } };
}

/* ---------- Ventana de presets: una fila por preset, con sus cuatro variantes ---------- */
let pick = 0, slotGone;
function openPre(slot) { pick = typeof slot === 'number' ? slot : cur().slot; $('dset').close(); $('dpre').showModal(); list(); $('slots').querySelector('.on')?.scrollIntoView({ block: 'center' }); }
function list() {
  slotGone?.abort(); slotGone = new AbortController();
  const top = $('slots').scrollTop, sc = at(pick), B = pick >> 2, L = ABC[pick & 3], here = bank(), map = new Map(S.scenes.map(x => [x.slot, x]));
  $('slots').replaceChildren(...Array.from({ length: BANKN }, (_, n) => {
    const m = [0, 1, 2, 3].map(k => map.get(n * 4 + k)), used = m.some(Boolean);
    const h = el('button', 'bk' + (used ? '' : ' free') + (n === here ? ' now' : '')); h.textContent = two(n); h.dataset.bank = n; h.gone = slotGone;
    h.setAttribute('aria-label', 'Preset ' + two(n) + (S.names[n] ? ' ' + S.names[n] : ''));
    h.onclick = async () => { const x = m[pick & 3] || m.find(Boolean); pick = x ? x.slot : n * 4; if (x) await go(x.id); list(); };
    if (used) draggable(h, '.bk', o => {     // mueve el preset completo
      if (!o) return;
      const t = +o.dataset.bank; for (const x of S.scenes) { const b = x.slot >> 2; if (b === n) x.slot += (t - n) * 4; else if (b === t) x.slot += (n - t) * 4; }
      [S.names[n], S.names[t]] = [S.names[t], S.names[n]]; sort(); pick = t * 4 + (pick & 3); if (!at(pick)) pick = mates(t).find(Boolean).slot; save(); head(); list();
    });
    return [h, ...m.map((x, k) => {
      const q = n * 4 + k, b = el('button', 'sl' + (x ? '' : ' free') + (q === pick ? ' on' : '')); b.dataset.slot = q; b.gone = slotGone;
      if (x) b.style.setProperty('--c', hue(x));
      el('b', '', b).textContent = ABC[k]; el('span', '', b).textContent = x ? x.name : '';
      b.setAttribute('aria-label', code(q) + ' ' + (x ? x.name : 'libre'));
      b.onclick = async () => { pick = q; if (x) await go(x.id); list(); };
      if (x) draggable(b, '.sl', o => { if (!o) return; const to = +o.dataset.slot; moveTo(q, to); pick = to; list(); });
      return b;
    })];
  }).flat());
  $('slots').scrollTop = top;
  $('bt').textContent = 'Preset ' + two(B); $('vt').textContent = 'Variante ' + L + (sc ? '' : ' (libre)');
  if (document.activeElement !== $('bname')) $('bname').value = S.names[B] || '';
  $('pused').hidden = !sc; $('pfree').hidden = !!sc;
  if (!sc) { $('pcopy').textContent = `Copiar aquí "${cur().name}"`; return; }
  if (document.activeElement !== $('pname')) $('pname').value = sc.name;
  $('pch').replaceChildren(...sc.ch.slice(0, nch).map((c, i) => {
    const b = el('button', c.snd ? '' : 'free'); b.style.setProperty('--c', COLORS[i]);
    el('b', '', b).textContent = i + 1; el('span', '', b).textContent = c.snd ? label(c.want) : 'Cargar sonido';
    b.onclick = async () => { if (sc !== cur()) await go(sc.id); openCh(layers[i]); };
    return b;
  }));
  $('hues').replaceChildren(...HUES.map(([t, c], k) => { const b = el('button'); b.style.setProperty('--c', c); b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', sc.hue === k); b.onclick = () => { sc.hue = k; save(); head(); list(); }; return b; }));
  $('pdel').disabled = S.scenes.length < 2;
}
$('bname').oninput = e => { const t = e.target.value.trim(); if (t) S.names[pick >> 2] = t; else delete S.names[pick >> 2]; save(); head(); };
async function create(name, chs, rv, h, vol) {
  const x = Object.assign(scene(name, chs, rv, vol), { slot: pick, hue: h });
  S.scenes.push(x); sort(); save(); await go(x.id); head(); list();
}
$('dch').addEventListener('close', () => { if ($('dpre').open) list(); });
$('bcur').onclick = $('bpre').onclick = () => openPre();
$('pname').oninput = e => { const x = at(pick); if (!x) return; x.name = e.target.value.trim() || 'Sin nombre'; save(); head(); $('slots').querySelector(`[data-slot="${pick}"] span`).textContent = x.name; };
$('pnew').onclick = () => create('Variante ' + ABC[pick & 3], COLORS.map(none), undefined, [0, 5, 2, 4][pick & 3]);
$('pcopy').onclick = () => create(cur().name, layers.map(grab), { pos: rev.pos, mute: rev.mute }, cur().hue, { pos: master.pos, mute: master.mute });
twice($('pdel'), 'Eliminar variante', async () => {
  const c = at(pick); if (!c || S.scenes.length < 2) return;
  if (c === cur()) { const i = S.scenes.indexOf(c); await go((S.scenes[i + 1] || S.scenes[i - 1]).id); if (cur() === c) return; }
  S.scenes.splice(S.scenes.indexOf(c), 1); if (!mates(pick >> 2).some(Boolean)) delete S.names[pick >> 2];
  save(); head(); list();
});

/* Arrastrar el nombre de un canal sobre otro los intercambia */
const grab = ({ snd, want, pos, mute }) => ({ snd, want, pos, mute });
function swapCh(i, j) {
  if (busy || going) return;
  const c = cur().ch, a = layers[i], b = layers[j], t = grab(a);
  [c[i], c[j]] = [c[j], c[i]]; [a.solo, b.solo] = [b.solo, a.solo]; Object.assign(a, grab(b)); Object.assign(b, t);
  if (synth) for (const l of [a, b]) { cutOff(l); choose(l); sync(l); setGain(l, target(l)); l.awake = l.g > 0; }
  names(); save();
}
layers.forEach(l => { l.el.dataset.ch = l.i; draggable(l.nm.parentNode, '.ch[data-ch]', o => { if (o && +o.dataset.ch !== l.i) swapCh(l.i, +o.dataset.ch); }); });

const buf = new Float32Array(1024);
let odd = false;
function frame() {
  ramps();
  odd = !odd;
  if (odd) return void requestAnimationFrame(frame);
  for (const s of strips) {
    let pk = 0;
    if (s.an && (s.master || s.fx || s.awake)) { s.an.getFloatTimeDomainData(buf); for (const v of buf) { const a = v < 0 ? -v : v; if (a > pk) pk = a; } }
    if (!s.master) pk /= volume() || 1;     // el medidor del canal muestra su nivel antes del master
    s.lv = Math.max(pk, s.lv * .77);
    const h = s.lv < .001 ? 0 : Math.min(1, 1 + 20 * Math.log10(s.lv) / 54), q = Math.round((1 - Math.max(0, h)) * 100);
    if (q !== s.q) { s.q = q; s.bar.style.clipPath = `inset(${q}% 0 0)`; }
  }
  requestAnimationFrame(frame);
}
frame();

/* ---------- Ventana del canal ---------- */
function openCh(l) {
  if (!synth) return;
  editing = l; $('chm').textContent = ''; fill(); $('dch').showModal();
  $('sl').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
}
/* Una sola lista: primero los sonidos propios y después los incluidos. Tocar uno lo pone en el canal. */
function fill() {
  const l = editing, box = $('sl'), top = box.scrollTop;
  $('cht').textContent = `Canal ${l.i + 1}`; $('chp').textContent = `${num(cur())} ${cur().name}`;
  box.style.setProperty('--c', l.c); box.replaceChildren();
  const row = (to, name, on, fn, more) => {
    const b = el('button', '', to); el('span', '', b).textContent = name; if (more) el('small', '', b).textContent = more;
    b.setAttribute('aria-pressed', on); b.onclick = fn; return b;
  };
  if (files.size) el('h3', '', box).textContent = 'Mis sonidos';
  for (const [id, f] of files) {
    const on = l.snd === id, ps = on ? pool.get(id)?.presets || [] : [], many = ps.length > 1, name = f.name.replace(/\.sf[23]$/i, '');
    const b = row(box, name, on, () => { if (!on) use(l, id); }, many ? `${ps.length} instrumentos, elige uno` : '');
    if (!many) continue;                   // un archivo con varios instrumentos se abre ahí mismo
    b.classList.add('open'); const g = el('div', 'ins', box);
    for (const p of ps) row(g, p.name, p === l.inst, () => use(l, id, p.name));
  }
  el('h3', '', box).textContent = 'Incluidos en la app';
  for (const n of BUILTIN) row(box, label(n), l.snd === 'inc' && l.want === n, () => use(l, 'inc', n));
  $('chx').hidden = !l.snd; box.scrollTop = top;
}
$('chx').onclick = () => use(editing, null);
function rooms() {
  $('rooms').replaceChildren(...ROOMS.map(([t], k) => { const b = el('button'); b.textContent = t; b.setAttribute('aria-pressed', k === room); b.onclick = () => { setRoom(k); rooms(); }; return b; }));
}
rooms();
$('file').onchange = async e => {
  const all = [...e.target.files], ids = [], bad = []; e.target.value = '';
  if (!all.length || busy) return;
  for (const f of all) {
    $('chm').textContent = `Guardando ${f.name}…`;
    try { await bankSpan(f); ids.push(await addFile(f)); } catch (x) { bad.push(`${f.name}: ${x.message}`); }
  }
  const lost = ids.some(id => files.get(id).kept === false);
  if (ids.length) await use(editing, ids[0]); else $('chm').textContent = '';
  if (ids.length > 1) $('chm').textContent += ids.length === 2 ? ' El otro archivo quedó en la lista.' : ` Los otros ${ids.length - 1} quedaron en la lista.`;
  if (bad.length) $('chm').textContent += ` No se pudo leer ${bad.join(' ')}`;
  if (lost) $('chm').textContent += ' No cabe en el almacenamiento: habrá que cargarlo de nuevo al volver.';
};
async function use(l, id, want = l.want) {
  if (busy || going) return false;
  if (!id) {                               // vaciar el canal
    if (synth) cutOff(l);
    Object.assign(l, none()); l.inst = null; Object.assign(cur().ch[l.i], none());
    $('chm').textContent = ''; fill(); names(); save(); return true;
  }
  busy = true; $('sl').inert = true;
  const f = files.get(id); let ok = false;
  $('chm').textContent = f && !pool.has(id) ? `Cargando ${f.name} (${(f.file.size / 1048576).toFixed(1).replace('.', ',')} MB)…` : '';
  try {
    await ensure(id, new Set([id, ...layers.filter(x => x !== l).map(x => x.snd)]));
    cutOff(l); l.snd = id; const ps = pool.get(id).presets;
    l.want = (ps.find(p => p.name === want) || ps[0]).name;
    if (!l.pos) l.pos = cur().ch[l.i].pos = ZERO;      // que se oiga apenas se carga
    layers.forEach(choose); keepSound(l); ok = true;
    $('chm').textContent = '';
  } catch (e) { $('chm').textContent = 'No se pudo cargar. ' + e.message; }
  busy = false; $('sl').inert = false; fill(); names(); zero();
  return ok;
}
/* Biblioteca: ver y borrar los sonidos propios */
function library() {
  $('lib').replaceChildren(...[...files].map(([id, f]) => {
    const n = S.scenes.filter(sc => needs(sc).has(id)).length, li = el('li');
    const t = el('span', '', li); t.textContent = f.name;
    el('small', '', t).textContent = `${(f.file.size / 1048576).toFixed(1).replace('.', ',')} MB · ${n ? `en ${n} variante${n > 1 ? 's' : ''}` : 'sin uso'}`;
    twice(el('button', '', li), 'Borrar', async () => {
      if (busy || going) return;
      S.scenes.forEach(sc => sc.ch.forEach(c => { if (c.snd === id) Object.assign(c, none()); }));
      layers.forEach(l => { if (l.snd === id) { if (synth) cutOff(l); Object.assign(l, none()); l.inst = null; } });
      files.delete(id); if (native) { host.unload(id); host.fileDelete(id); pool.delete(id); } else if (pool.delete(id)) await synth.soundBankManager.deleteSoundBank(id).catch(() => {});
      if (synth) layers.forEach(choose);
      await idb('files', 'readwrite', s => s.delete(id)).catch(() => {});
      names(); save(); library();
    });
    return li;
  }));
  $('nolib').hidden = files.size > 0;
}

/* ---------- Ajustes y medición ---------- */
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const outMs = () => native ? status().lat : ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 : null;
function cuts() { if (native) { const c = status().cuts; return c < 0 ? null : c; } const s = ctx?.playbackStats; return s && typeof s.underrunEvents === 'number' ? s.underrunEvents : null; }
// Cargar sonidos puede provocar cortes propios: el contador parte después
const zero = () => setTimeout(() => { cut0 = cuts() || 0; }, 700);
setInterval(() => {
  if (!ctx || !$('dset').open) return;
  const o = outMs(), w = median(waits), c = cuts();
  $('lat').textContent = o ? Math.round(o + (w || 0)) + ' ms' : '–';
  $('wait').textContent = w == null ? '–' : w.toFixed(1).replace('.', ',') + ' ms';
  $('voc').textContent = synth ? synth.voiceCount : 0;
  $('cut').textContent = c == null ? 'De oído' : Math.max(0, c - cut0);
}, 250);
/* Control de buffer, como en un driver ASIO: menos muestras responde antes, más muestras evita crujidos */
const realBuf = () => native ? status().buf : ctx ? Math.round((ctx.baseLatency || 0) * ctx.sampleRate) : 0;
const msOf = n => (n / (ctxRate || 48000) * 1000).toFixed(1).replace('.', ',') + ' ms';
function modeButtons() {
  $('buf').min = $('buf').step = BLOCK; $('buf').max = MAXBUF;
  const real = realBuf(), n = bsize ?? Math.min(MAXBUF, Math.max(BLOCK, Math.round((real || 512) / BLOCK) * BLOCK));
  $('buf').value = n;
  $('bufv').textContent = bsize ? `${n} muestras · ${msOf(n)}` : 'Automático';
  $('bufr').textContent = busy && ctx ? 'Reiniciando el audio…' : real ? `El equipo está usando ${real} muestras (${msOf(real)}).` : '';
  $('bauto').setAttribute('aria-pressed', !bsize);
}
let bufT = 0;
/* Vía de audio: la app elige la más rápida, pero se puede comparar de oído */
function drawPaths() {
  if (!native) return;
  const list = paths(), best = list.find(x => x.best);
  $('path').replaceChildren(new Option(`Automática: ${best?.text ?? ''}`, '', false, !S.path), ...list.map(x => new Option(x.text, x.key, false, x.key === S.path)));
  const s = refresh(), out = host.output(s.dev);
  $('pathm').textContent = out === 'Bluetooth' ? 'Estás saliendo por Bluetooth, que agrega mucho retardo. Usa el jack.' : s.fast || s.exclusive ? 'Tienes la vía rápida de Android.' : 'Android está dando la vía normal. Prueba apagando Dolby Atmos o las mejoras de sonido del teléfono.';
}
$('path').onchange = e => {
  S.path = e.target.value || null; save(); panic();
  const x = paths().find(q => q.key === S.path); host.path(x ? x.i : -1);
  const s = refresh(); ctxRate = s.rate; BLOCK = s.burst || BLOCK; MAXBUF = Math.max(BLOCK * 4, Math.min(s.cap, 4096));
  if (bsize) host.buffer(bsize); refresh(); modeButtons(); drawPaths(); zero();
};
function setBuf(n, wait) {
  bsize = n && Math.min(MAXBUF, Math.max(BLOCK, n)); save();
  if (native) { host.buffer(bsize || 0); refresh(); applied = bsize; return modeButtons(); }   // sin reiniciar
  modeButtons();
  clearTimeout(bufT); bufT = setTimeout(() => { if (ctx && bsize !== applied) boot(); }, wait);
}
$('buf').oninput = e => setBuf(+e.target.value, 600);
$('bdn').onclick = () => setBuf(+$('buf').value - BLOCK, 600);
$('bup').onclick = () => setBuf(+$('buf').value + BLOCK, 600);
$('bauto').onclick = () => setBuf(null, 0);
modeButtons();
function channels() {
  $('mix').style.setProperty('--n', nch);
  layers.forEach(l => { l.el.hidden = l.i >= nch; });
  $('nch').replaceChildren(...[3, 4, 5].map(n => {
    const b = document.createElement('button'); b.textContent = n + ' canales'; b.setAttribute('aria-pressed', n === nch);
    b.onclick = () => { nch = n; channels(); layers.forEach(paint); save(); head(); };
    return b;
  }));
}
channels(); names();
/* Carga pesada: acordes de 8 notas con pedal durante 10 segundos */
$('load').onclick = async () => {
  if (!synth) return;
  const me = ++stress, c0 = cuts(), n = layers.filter(l => l.awake).length; let peak = 0;
  $('load').textContent = 'Exigiendo…';
  send(0xB0, 64, 127);
  for (let i = 0; i < 20 && me === stress; i++) {
    const ns = [36, 43, 48, 52, 55, 60, 64, 67].map(x => x + [0, 5, 7, 2][i % 4]);
    ns.forEach(x => send(0x90, x, 90));
    await new Promise(r => setTimeout(r, 420));
    if (me !== stress) break;
    peak = Math.max(peak, synth?.voiceCount || 0);
    ns.forEach(x => send(0x80, x, 0));
    if (i % 4 === 3) { send(0xB0, 64, 0); send(0xB0, 64, 127); }
    await new Promise(r => setTimeout(r, 80));
  }
  $('load').textContent = 'Exigir 10 s';
  if (me !== stress) return;
  send(0xB0, 64, 0);
  const c1 = cuts();
  last = `${n} canales, hasta ${peak} voces, cortes: ${c1 == null ? 'de oído' : c1 - (c0 || 0)}`;
  report();
};
function report() {
  const w = median(waits), o = outMs();
  $('out').hidden = false;
  return $('out').value = ['NODAW KEYS: PRUEBA DE LATENCIA', 'Buffer: ' + (bsize ? bsize + ' muestras' : 'automático') + `, real ${realBuf()}`, 'Salida estimada: ' + (o ? o.toFixed(1) + ' ms' : 'sin dato'),
    'Espera MIDI: ' + (native ? 'directo al motor' : w == null ? 'sin dato' : w.toFixed(1) + ' ms'), 'Audio: ' + (ctx ? ctx.sampleRate + ' Hz' : 'apagado'),
    'Exigencia: ' + last, 'Teclado: ' + $('dev').textContent, ...(native ? [`APK ${host.version()}: ráfaga ${status().burst}, ${status().exclusive ? 'exclusivo' : 'compartido'}, ${status().fast ? 'vía rápida' : 'vía normal'}, CPU ${status().load} %, sale por ${host.output(status().dev) || '?'}`, 'Vías: ' + paths().map(x => (x.i === status().path ? '>' : '') + x.text).join(' | ')] : []), 'Navegador: ' + navigator.userAgent].join('\n');
}
$('copy').onclick = async () => { const t = report(); try { await navigator.clipboard.writeText(t); $('copy').textContent = 'Copiado'; setTimeout(() => { $('copy').textContent = 'Copiar resultado'; }, 1500); } catch { $('out').select(); } };
// Pantalla completa y horizontal, aunque el giro automático esté apagado (Chrome en Android)
const wide = async () => { if (native) return; try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); await screen.orientation?.lock?.('landscape'); } catch { /* opcional */ } };
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : wide();
$('bset').onclick = () => { library(); modeButtons(); drawPaths(); $('dset').showModal(); };
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('panic').onclick = panic;

/* ---------- Teclado en pantalla, multitáctil ---------- */
const ptr = new Map();
function drawKeys() {
  const w = innerWidth > 640 ? 15 : 8, W = [0, 2, 4, 5, 7, 9, 11], ks = [];
  for (let i = 0; i < w; i++) {
    const n = Math.floor(i / 7) * 12 + W[i % 7], k = document.createElement('div'); k.dataset.n = n; ks.push(k);
    if (![2, 6].includes(i % 7) && i < w - 1) { const b = document.createElement('div'); b.className = 'b'; b.dataset.n = n + 1; b.style.cssText = `width:${62 / w}%;left:${(i + 1 - .31) * 100 / w}%`; ks.push(b); }
  }
  $('keys').replaceChildren(...ks); dots();
}
/* Punto rojo sobre cada nota que suena; más tenue si la sostiene solo el pedal */
function dots() {
  if ($('kb').hidden) return;
  let lo = false, hi = false; const end = Math.max(...[...$('keys').children].map(k => oct + +k.dataset.n));
  for (const n of held.keys()) { if (n < oct) lo = true; else if (n > end) hi = true; }
  for (const k of $('keys').children) { const n = oct + +k.dataset.n; k.classList.toggle('on', held.has(n)); k.classList.toggle('ped', !held.has(n) && sus.has(n)); }
  $('dn').classList.toggle('on', lo); $('up').classList.toggle('on', hi);   // hay notas fuera de la vista
}
const move = e => {
  const was = ptr.get(e.pointerId);
  if (e.type === 'pointermove' && !was) return;
  const k = document.elementFromPoint(e.clientX, e.clientY), n = k?.parentNode === $('keys') ? oct + +k.dataset.n : null;
  if (was && was.n === n) return;
  if (was?.n != null) { send(0x80, was.n, 0); was.k.classList.remove('d'); }
  ptr.set(e.pointerId, { n, k });
  if (n != null) { send(0x90, n, 100); k.classList.add('d'); }
};
$('keys').addEventListener('pointerdown', e => { e.preventDefault(); move(e); });
addEventListener('pointermove', move);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => {
  const p = ptr.get(e.pointerId); if (!p) return;
  if (p.n != null) { send(0x80, p.n, 0); p.k.classList.remove('d'); }
  ptr.delete(e.pointerId);
});
let kw = innerWidth > 640;
addEventListener('resize', () => { if (kw !== innerWidth > 640) { kw = !kw; drawKeys(); } });
$('bkeys').onclick = () => { const s = $('kb').hidden; $('kb').hidden = !s; document.body.classList.toggle('k', s); $('bkeys').setAttribute('aria-pressed', s); dots(); };
$('dn').onclick = () => { oct = Math.max(24, oct - 12); dots(); };
$('up').onclick = () => { oct = Math.min(84, oct + 12); dots(); };
drawKeys();

const awake = async () => { if (native) return; try { await navigator.wakeLock?.request('screen'); } catch { /* opcional */ } };
document.addEventListener('visibilitychange', () => { if (document.hidden) panic(); else if (ctx) { ctx.resume(); awake(); } });
document.addEventListener('contextmenu', e => e.preventDefault());
if (native) {
  document.querySelector('.file span').lastChild.data = 'Subir sonido (SF2)';
  $('full').hidden = true; $('pathbox').hidden = false; $('wait').parentNode.hidden = true; $('bufhelp').textContent = 'A la izquierda responde antes. Si escuchas crujidos, súbelo de a un punto hasta que desaparezcan.';
  $('ver').textContent = `Versión ${host.version()} para Android. Motor: `; $('eng').textContent = 'FluidSynth y Oboe'; $('eng').href = 'https://github.com/fortegaseguel/NoDAW-Keys';
  globalThis.__back = () => { const d = [...document.querySelectorAll('dialog[open]')].pop(); d?.close(); return !!d; };
}
$('on').onclick = () => { if (matchMedia('(pointer: coarse)').matches) wide(); awake(); boot(); };
