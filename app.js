import { WorkletSynthesizer } from './spessasynth_lib.js';

const $ = id => document.getElementById(id);
const MODES = [['Mínima', 0], ['Normal', 'interactive'], ['Estable', 0.04]];
const STEP = 24;                 // separación de bancos entre canales: evita choques entre SF2
const NAMES = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const COLORS = ['#ff6a5c', '#ffc857', '#74dcc4', '#6db8ff', '#c79bff'];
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
let saved = {};
try { saved = JSON.parse(localStorage.nodaw || '{}'); } catch { /* sin guardado */ }
const layers = COLORS.map((c, i) => {
  const s = saved.ch?.[i] || {};
  return { i, c, pos: s.pos ?? (i ? 0 : ZERO), mute: !!s.mute, pad: s.pad ?? (i === 1 || i === 2), want: s.want ?? BUILTIN[i], file: null, presets: [], pick: 0, g: 0, awake: false };
});
const master = { c: '#fff', pos: saved.master ?? ZERO, mute: false, master: true };
const strips = [...layers, master];
let mode = saved.mode ?? 1, nch = saved.nch === 5 ? 5 : 4;
let ctx, synth, out1, midi, busy = false, oct = 48, waits = [], builtin, stress = 0, cut0 = 0, had = 0, last = 'sin hacer', editing = null;
const held = new Map(); let pedal = 0; const sus = new Map();
const save = () => { try { localStorage.nodaw = JSON.stringify({ mode, nch, master: master.pos, ch: layers.map(({ pos, mute, pad, want }) => ({ pos, mute, pad, want })) }); } catch { /* sin guardado */ } };
const say = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; };

/* Archivos SF2 del usuario, guardados en el dispositivo */
const db = new Promise(r => { try { const q = indexedDB.open('nodaw', 1); q.onupgradeneeded = () => q.result.createObjectStore('sf'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); } catch { r(null); } });
const idb = async (m, fn) => { const d = await db; if (!d) return null; return new Promise((r, x) => { const t = d.transaction('sf', m), q = fn(t.objectStore('sf')); t.oncomplete = () => r(q.result); t.onabort = t.onerror = () => x(t.error); }); };

/* ---------- Motor ---------- */
async function bytes(l) {
  if (l.file) return l.file.arrayBuffer();
  builtin ??= await (await fetch('prueba.sf2?v=2')).arrayBuffer();
  return builtin.slice(0);
}
async function loadLayer(l) {
  const off = l.i * STEP, data = await bytes(l);
  let done; const changed = new Promise(r => { done = r; setTimeout(r, 1500); });
  synth.eventHandler.addEvent('presetListChange', 'carga', () => done());
  await synth.soundBankManager.addSoundBank(data, 'canal' + l.i, off);
  await changed;
  synth.eventHandler.removeEvent('presetListChange', 'carga');
  l.presets = synth.presetList.filter(p => !p.isDrum && p.bankMSB >= off && p.bankMSB < off + STEP)
    .map(p => ({ name: p.name, bank: p.bankMSB, lsb: p.bankLSB, prog: p.program }));
  if (!l.presets.length) throw new Error('No trae instrumentos melódicos.');
  l.pick = Math.max(0, l.presets.findIndex(p => p.name === l.want));
}
function choose(l) {
  const p = l.presets[l.pick];
  if (!p) return;
  synth.controllerChange(l.i, 0, p.bank);
  synth.controllerChange(l.i, 32, p.lsb);
  synth.programChange(l.i, p.prog);
}
const cutOff = l => { synth.controllerChange(l.i, 64, 0); synth.controllerChange(l.i, 120, 0); };
const setGain = (l, g) => { l.g = g; synth.midiChannels[l.i].setSystemParameter('gain', g); };

/* Capa dormida: con el fader en cero (o en mute) no recibe notas ni gasta voces */
function wake(l) {
  l.awake = true;
  if (!synth) return;
  synth.controllerChange(l.i, 64, pedal);
  if (l.pad) for (const [n, v] of new Map([...sus, ...held])) synth.noteOn(l.i, n, v);
}
const target = l => l.mute || l.i >= nch ? 0 : toGain(l.pos);
function ramps() {               // suaviza los movimientos y duerme al llegar a cero
  if (synth && !busy) for (const l of layers) {
    const t = target(l);
    if (t > 0 && !l.awake) wake(l);
    if (l.g !== t) setGain(l, Math.abs(t - l.g) < .004 ? t : l.g + (t - l.g) * .4);
    if (t === 0 && l.g === 0 && l.awake) { l.awake = false; cutOff(l); }
  }
  if (out1) out1.gain.setTargetAtTime(master.mute ? 0 : toGain(master.pos) * .55, ctx.currentTime, .015);
}

async function boot() {
  if (busy) return;
  busy = true; stress++; $('on').disabled = true; $('smsg').textContent = 'Cargando sonidos…';
  modeButtons();
  try {
    if (!isSecureContext || !window.AudioWorkletNode) throw new Error('Abre esta página por HTTPS en Chrome.');
    if (ctx) { synth?.destroy(); await ctx.close(); ctx = synth = out1 = null; }
    const c = ctx = new AudioContext({ latencyHint: MODES[mode][1] });
    await c.resume();
    await c.audioWorklet.addModule('spessasynth_processor.min.js');
    synth = new WorkletSynthesizer(c);
    // Protección sin retardo: lineal hasta 0,8 y curva suave después
    const pre = new GainNode(c, { gain: 0 }), half = new GainNode(c, { gain: .25 }), curve = new Float32Array(4097);
    for (let i = 0; i < 4097; i++) { const x = (i / 2048 - 1) * 4, a = Math.abs(x); curve[i] = Math.sign(x) * (a < .8 ? a : .8 + .19 * Math.tanh((a - .8) / .19)); }
    const soft = new WaveShaperNode(c, { curve });
    synth.connect(pre); pre.connect(half); half.connect(soft); soft.connect(c.destination);
    out1 = pre; master.an = meter(c); pre.connect(master.an);
    for (const l of layers) {
      if (!l.file) { const f = await idb('readonly', s => s.get(l.i)).catch(() => null); if (f) l.file = f; }
      try { await loadLayer(l); }
      catch (e) { if (!l.file) throw e; l.file = null; l.want = BUILTIN[l.i]; await loadLayer(l); }
      l.an = meter(c); synth.connectChannel(l.an, l.i);
    }
    await synth.isReady;
    synth.setSystemParameter('voiceCap', 160);
    for (const l of layers) { choose(l); l.awake = false; setGain(l, 0); }
    names(); $('start').hidden = true; say(''); zero();
    busy = false;
    await connect();
  } catch (e) { $('start').hidden = false; $('smsg').textContent = 'No se pudo encender: ' + e.message; }
  busy = false; $('on').disabled = false; modeButtons();
}
const meter = c => new AnalyserNode(c, { fftSize: 1024 });

/* ---------- Notas ---------- */
function send(st, a, b) {
  const on = st === 0x90 && b, off = st === 0x80 || (st === 0x90 && !b);
  if (on) { held.set(a, b); sus.delete(a); }
  if (off) { if (pedal >= 64 && held.has(a)) sus.set(a, held.get(a)); held.delete(a); }
  if (st === 0xB0 && a === 64) { pedal = b; if (b < 64) sus.clear(); }
  if (st === 0xB0 && (a === 120 || a === 123)) { held.clear(); sus.clear(); }
  if (!synth) return;
  for (const l of layers) {
    if (!l.awake) continue;
    if (on) synth.noteOn(l.i, a, b);
    else if (off) synth.noteOff(l.i, a);
    else if (st === 0xB0 && [1, 11, 64, 66, 67, 120, 123].includes(a)) synth.controllerChange(l.i, a, b);
    else if (st === 0xD0) synth.channelPressure(l.i, a);
  }
  // La inflexión se envía a todos, para que una capa despierte afinada
  if (st === 0xE0) layers.forEach(l => synth.pitchWheel(l.i, a | b << 7));
  if (on) $('note').textContent = NAMES[a % 12] + (Math.floor(a / 12) - 1);
}
function panic() { stress++; held.clear(); sus.clear(); pedal = 0; if (synth) { layers.forEach(cutOff); synth.stopAll(true); } }

/* ---------- MIDI ---------- */
async function connect() {
  if (!navigator.requestMIDIAccess) return say('Este navegador no soporta MIDI. Usa Chrome en Android.', true);
  if (!midi) {
    try { midi = await navigator.requestMIDIAccess({ sysex: false }); }
    catch { return say('Falta el permiso MIDI: actívalo en los ajustes del sitio y recarga.', true); }
    midi.onstatechange = scan;
  }
  scan();
}
function scan() {
  const ins = [...midi.inputs.values()].filter(p => p.state === 'connected');
  ins.forEach(p => { p.onmidimessage = onMidi; });
  if (ins.length < had) panic();
  had = ins.length;
  $('dev').textContent = ins.length ? ins.map(p => p.name || 'Teclado MIDI').join(', ') : 'Sin teclado';
  $('dev').className = ins.length ? '' : 'off';
}
function onMidi(e) {
  const [s, a = 0, b = 0] = e.data;
  if (s >= 0xF0) return;
  send(s & 0xF0, a, b);
  if ((s & 0xF0) === 0x90 && b) { waits.push(Math.max(0, performance.now() - e.timeStamp)); if (waits.length > 50) waits.shift(); }
}

/* ---------- Mezclador ---------- */
const el = (t, c, p) => { const e = document.createElement(t); if (c) e.className = c; p?.append(e); return e; };
for (const s of strips) {
  const ch = s.el = el('section', 'ch' + (s.master ? ' master' : ''), $('mix'));
  ch.style.setProperty('--c', s.c);
  const nm = el(s.master ? 'div' : 'button', 'nm', ch); s.nm = el('span', '', nm);
  s.nm.textContent = s.master ? 'Master' : s.want.replace('Organo', 'Órgano');
  if (!s.master) nm.onclick = () => openCh(s);
  const bd = el('div', 'bd', ch); s.bar = el('i', '', el('div', 'mt', bd));
  const fd = s.fd = el('div', 'fd', bd), sc = el('div', 'sc', bd);
  for (const [p, t] of [[1, '6'], [.8, '0'], [.65, '6'], [.5, '12'], [.28, '24'], [0, '∞']]) {
    el('u', p === .8 ? 'z' : '', fd).style.setProperty('--p', p);
    const x = el('span', '', sc); x.textContent = t; x.style.setProperty('--p', p);
  }
  s.cap = el('div', 'cap', fd); s.db = el('div', 'db', ch);
  s.mu = el('button', 'mu', ch); s.mu.textContent = 'Mute';
  s.mu.onclick = () => { s.mute = !s.mute; paint(s); ramps(); save(); };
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
    drag = null; save();
  };
  fd.onkeydown = e => {
    const d = { ArrowUp: .02, ArrowRight: .02, ArrowDown: -.02, ArrowLeft: -.02, PageUp: .1, PageDown: -.1 }[e.key];
    if (d) set(s, s.pos + d); else if (e.key === 'Home') set(s, 0); else if (e.key === 'End') set(s, 1); else return;
    e.preventDefault(); save();
  };
  s.lv = 0; paint(s);
}
function set(s, p) { s.pos = p < .012 ? 0 : Math.min(1, p); if (Math.abs(s.pos - ZERO) < .008) s.pos = ZERO; paint(s); }
function paint(s) {
  const d = toDb(s.pos), t = s.mute ? 'Mute' : s.pos ? (d > .05 ? '+' : '') + d.toFixed(1).replace('-0.0', '0.0').replace('.', ',') : 'Off';
  s.cap.style.bottom = `calc(${s.pos} * (100% - var(--cap)))`;
  s.db.textContent = t; s.mu.setAttribute('aria-pressed', s.mute);
  s.el.classList.toggle('zz', s.mute || !s.pos);
  s.fd.setAttribute('aria-valuenow', Math.round(s.pos * 100)); s.fd.setAttribute('aria-valuetext', t);
  s.fd.setAttribute('aria-label', 'Volumen ' + s.nm.textContent); s.mu.setAttribute('aria-label', 'Mute ' + s.nm.textContent);
}
const names = () => layers.forEach(l => { l.nm.textContent = (l.presets[l.pick]?.name || l.want).replace(/^Organo$/, 'Órgano'); paint(l); });

const buf = new Float32Array(1024);
function frame() {
  ramps();
  for (const s of strips) {
    let pk = 0;
    if (s.an && (s.master || s.awake)) { s.an.getFloatTimeDomainData(buf); for (const v of buf) { const a = v < 0 ? -v : v; if (a > pk) pk = a; } }
    s.lv = Math.max(pk, s.lv * .88);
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
}
function fill() {
  const l = editing;
  $('cht').textContent = 'Canal ' + (l.i + 1) + (l.file ? ' · ' + l.file.name : '');
  $('ins').replaceChildren(...l.presets.map((p, k) => new Option(p.name, k, false, k === l.pick)));
  $('padm').checked = l.pad; $('rst').hidden = !l.file;
}
$('ins').onchange = e => { const l = editing; l.pick = +e.target.value; l.want = l.presets[l.pick].name; cutOff(l); choose(l); if (l.awake) wake(l); names(); save(); };
$('padm').onchange = e => { editing.pad = e.target.checked; save(); };
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) swap(editing, f); };
$('rst').onclick = () => swap(editing, null);
async function swap(l, file) {
  if (busy) return;
  busy = true; $('ins').disabled = true;
  const prev = { file: l.file, want: l.want };
  $('chm').textContent = file ? `Cargando ${file.name} (${(file.size / 1048576).toFixed(1)} MB)…` : 'Cargando…';
  cutOff(l); l.file = file; l.want = file ? '' : BUILTIN[l.i];
  try {
    await loadLayer(l); l.want = l.presets[l.pick].name;
    $('chm').textContent = l.presets.length === 1 ? 'Listo: 1 instrumento.' : `Listo: ${l.presets.length} instrumentos.`;
    if (file) navigator.storage?.persist?.();
    try { await idb('readwrite', s => file ? s.put(file, l.i) : s.delete(l.i)); }
    catch { $('chm').textContent += ' No cabe en el almacenamiento: habrá que cargarlo de nuevo al volver.'; }
  } catch (e) {
    Object.assign(l, prev);
    try { await loadLayer(l); } catch { /* se recupera al reiniciar el audio */ }
    $('chm').textContent = `No se pudo leer ${file?.name || 'el sonido'}. Debe ser SF2 o SF3.`;
  }
  layers.forEach(choose);        // cambiar un banco puede reasignar los otros canales
  busy = false; $('ins').disabled = false; fill(); names(); save(); zero();
}

/* ---------- Ajustes y medición ---------- */
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const outMs = () => ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 : null;
function cuts() { const s = ctx?.playbackStats; return s && typeof s.underrunEvents === 'number' ? s.underrunEvents : null; }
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
function modeButtons() {
  $('modes').replaceChildren(...MODES.map(([t], i) => {
    const b = document.createElement('button'); b.textContent = t; b.disabled = busy; b.setAttribute('aria-pressed', i === mode);
    b.onclick = () => { if (busy || i === mode) return; mode = i; save(); if (ctx) boot(); else modeButtons(); };
    return b;
  }));
}
modeButtons();
function channels() {
  $('mix').style.setProperty('--n', nch);
  layers.forEach(l => { l.el.hidden = l.i >= nch; });
  $('nch').replaceChildren(...[4, 5].map(n => {
    const b = document.createElement('button'); b.textContent = n + ' + master'; b.setAttribute('aria-pressed', n === nch);
    b.onclick = () => { nch = n; channels(); save(); };
    return b;
  }));
}
channels();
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
  return $('out').value = ['NODAW KEYS: PRUEBA DE LATENCIA', 'Modo: ' + MODES[mode][0], 'Salida estimada: ' + (o ? o.toFixed(1) + ' ms' : 'sin dato'),
    'Espera MIDI: ' + (w == null ? 'sin dato' : w.toFixed(1) + ' ms'), 'Audio: ' + (ctx ? ctx.sampleRate + ' Hz' : 'apagado'),
    'Exigencia: ' + last, 'Teclado: ' + $('dev').textContent, 'Navegador: ' + navigator.userAgent].join('\n');
}
$('copy').onclick = async () => { const t = report(); try { await navigator.clipboard.writeText(t); $('copy').textContent = 'Copiado'; setTimeout(() => { $('copy').textContent = 'Copiar resultado'; }, 1500); } catch { $('out').select(); } };
// Pantalla completa y horizontal, aunque el giro automático esté apagado (Chrome en Android)
const wide = async () => { try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); await screen.orientation?.lock?.('landscape'); } catch { /* opcional */ } };
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : wide();
$('bset').onclick = () => $('dset').showModal();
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
  $('keys').replaceChildren(...ks);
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
$('bkeys').onclick = () => { const s = $('kb').hidden; $('kb').hidden = !s; document.body.classList.toggle('k', s); $('bkeys').setAttribute('aria-pressed', s); };
$('dn').onclick = () => { oct = Math.max(24, oct - 12); };
$('up').onclick = () => { oct = Math.min(84, oct + 12); };
drawKeys();

const awake = async () => { try { await navigator.wakeLock?.request('screen'); } catch { /* opcional */ } };
document.addEventListener('visibilitychange', () => { if (document.hidden) panic(); else if (ctx) { ctx.resume(); awake(); } });
document.addEventListener('contextmenu', e => e.preventDefault());
$('on').onclick = () => { if (matchMedia('(pointer: coarse)').matches) wide(); awake(); boot(); };
