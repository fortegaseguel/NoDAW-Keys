import { WorkletSynthesizer } from './spessasynth_lib.js';

const $ = id => document.getElementById(id);
const MODES = [['Mínima', 0], ['Normal', 'interactive'], ['Estable', 0.04]];
const STEP = 24;                 // separación de bancos entre capas: evita choques entre SF2
const NAMES = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
// Cada capa usa su propio canal (0 a 4) y su propio SF2.
const layers = Array.from({ length: 5 }, (_, i) => ({ i, on: i === 0, file: null, name: 'Sonido de prueba', presets: [], pick: i === 1 ? 1 : 0 }));

let ctx, synth, midi, mode = 1, oct = 60, busy = false, wake, waits = [], builtin, stress = 0, cut0 = 0;

const say = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; };

/* ---------- Motor ---------- */
async function bytes(l) {
  if (l.file) return l.file.arrayBuffer();
  builtin ??= await (await fetch('prueba.sf2')).arrayBuffer();
  return builtin.slice(0);
}
async function loadLayer(l) {
  const off = l.i * STEP;
  await synth.soundBankManager.addSoundBank(await bytes(l), 'capa' + l.i, off);
  await new Promise(r => setTimeout(r, 60));
  l.presets = synth.presetList.filter(p => !p.isDrum && p.bankMSB >= off && p.bankMSB < off + STEP)
    .map(p => ({ name: p.name, bank: p.bankMSB, lsb: p.bankLSB, prog: p.program }));
  if (!l.presets.length) throw new Error('El archivo no trae instrumentos melódicos.');
  l.pick = Math.min(l.pick, l.presets.length - 1);
}
function choose(l) {
  const p = l.presets[l.pick];
  if (!p) return;
  quiet(l);
  synth.controllerChange(l.i, 0, p.bank);
  synth.controllerChange(l.i, 32, p.lsb);
  synth.programChange(l.i, p.prog);
}
function quiet(l) {
  synth.controllerChange(l.i, 64, 0);
  synth.controllerChange(l.i, 123, 0);
}
async function boot() {
  if (busy) return;
  busy = true; stress++; $('on').disabled = true;
  document.querySelectorAll('#modes button').forEach(b => b.disabled = true);
  try {
    if (!window.isSecureContext || !window.AudioWorkletNode) throw new Error('Abre esta página por HTTPS en Chrome.');
    say('Cargando sonidos…');
    if (ctx) { synth.destroy(); await ctx.close(); ctx = synth = null; }
    const c = new AudioContext({ latencyHint: MODES[mode][1] });
    ctx = c;
    await c.resume();
    await c.audioWorklet.addModule('spessasynth_processor.min.js');
    synth = new WorkletSynthesizer(c);
    const vol = new GainNode(c, { gain: 0.6 });
    synth.connect(vol); vol.connect(c.destination);
    // La lista de presets queda disponible recién con el primer banco cargado.
    for (const l of layers) {
      try { await loadLayer(l); }
      catch (e) { if (!l.file) throw e; l.file = null; l.name = 'Sonido de prueba'; l.pick = 0; await loadLayer(l); }
    }
    await synth.isReady;
    synth.setSystemParameter('voiceCap', 160);
    layers.forEach(choose);
    draw();
    $('on').hidden = true;
    say('Audio encendido. Toca una nota.'); zero();
    await connect();
  } catch (e) { $('on').hidden = false; say('No se pudo encender: ' + e.message, true); }
  busy = false; $('on').disabled = false;
  document.querySelectorAll('#modes button').forEach(b => b.disabled = false);
}

/* ---------- Notas ---------- */
const active = () => layers.filter(l => l.on);
function send(st, a, b) {
  if (!synth) return;
  for (const l of active()) {
    if (st === 0x90 && b) synth.noteOn(l.i, a, b);
    else if (st === 0x80 || st === 0x90) synth.noteOff(l.i, a);
    else if (st === 0xB0 && [1, 11, 64, 66, 67].includes(a)) synth.controllerChange(l.i, a, b);
    else if (st === 0xB0 && (a === 120 || a === 123)) quiet(l);
    else if (st === 0xE0) synth.pitchWheel(l.i, a | b << 7);
    else if (st === 0xD0) synth.channelPressure(l.i, a);
  }
  if (st === 0x90 && b) $('note').textContent = NAMES[a % 12] + (Math.floor(a / 12) - 1) + ' · fuerza ' + b;
}
function panic() { stress++; if (synth) { layers.forEach(quiet); synth.stopAll(true); } }

/* ---------- MIDI ---------- */
async function connect() {
  if (!navigator.requestMIDIAccess) { say('Audio listo, pero este navegador no soporta MIDI. Usa Chrome en Android.', true); return; }
  if (!midi) {
    try { midi = await navigator.requestMIDIAccess({ sysex: false }); }
    catch { say('Audio listo, pero falta el permiso MIDI. Actívalo en los ajustes del sitio y recarga.', true); return; }
    midi.onstatechange = scan;
  }
  scan();
}
let had = 0;
function scan() {
  const ins = [...midi.inputs.values()].filter(p => p.state === 'connected');
  ins.forEach(p => { p.onmidimessage = onMidi; });
  if (ins.length < had) panic();
  had = ins.length;
  $('dev').textContent = ins.length ? ins.map(p => p.name || 'Teclado MIDI').join(', ') : 'Sin conectar';
}
function onMidi(e) {
  const [s, a = 0, b = 0] = e.data;
  if (s >= 0xF0) return;
  send(s & 0xF0, a, b);
  if ((s & 0xF0) === 0x90 && b) { waits.push(Math.max(0, performance.now() - e.timeStamp)); if (waits.length > 50) waits.shift(); }
}

/* ---------- Pantalla ---------- */
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const out = () => ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 : null;
function cuts() {
  const s = ctx?.playbackStats;
  return s && typeof s.underrunEvents === 'number' ? s.underrunEvents : null;
}
// Cargar sonidos puede provocar cortes propios: el contador parte después.
const zero = () => setTimeout(() => { cut0 = cuts() || 0; }, 700);
setInterval(() => {
  if (!ctx) return;
  const o = out(), w = median(waits), c = cuts();
  $('lat').textContent = o ? Math.round(o + (w || 0)) : '–';
  $('wait').textContent = w == null ? '–' : w.toFixed(1) + ' ms';
  $('voc').textContent = synth ? synth.voiceCount : 0;
  $('cut').textContent = c == null ? 'De oído' : Math.max(0, c - cut0);
}, 250);

MODES.forEach(([t], i) => {
  const b = document.createElement('button');
  b.textContent = t; b.setAttribute('aria-pressed', i === mode);
  b.onclick = () => { if (busy) return; mode = i; [...$('modes').children].forEach((x, j) => x.setAttribute('aria-pressed', j === i)); if (ctx) boot(); };
  $('modes').append(b);
});

function draw() {
  $('layers').replaceChildren(...layers.map(l => {
    const row = document.createElement('div'); row.className = 'layer';
    const b = document.createElement('button');
    b.textContent = l.on ? 'Suena' : 'Off'; b.setAttribute('aria-pressed', l.on); b.setAttribute('aria-label', 'Capa ' + (l.i + 1));
    b.onclick = () => { l.on = !l.on; if (!l.on && synth) quiet(l); b.textContent = l.on ? 'Suena' : 'Off'; b.setAttribute('aria-pressed', l.on); };
    const s = document.createElement('select'); s.setAttribute('aria-label', 'Instrumento de la capa ' + (l.i + 1));
    if (l.presets.length) l.presets.forEach((p, k) => s.add(new Option(p.name, k, false, k === l.pick)));
    else { s.add(new Option(l.name)); s.disabled = true; }
    s.onchange = () => { l.pick = +s.value; choose(l); };
    const f = document.createElement('label'); f.className = 'file';
    const inp = document.createElement('input'); inp.type = 'file'; inp.setAttribute('aria-label', 'Cargar SF2 en la capa ' + (l.i + 1));
    const t = document.createElement('span'); t.textContent = 'Cargar';
    inp.onchange = () => pickFile(l, inp.files[0]);
    f.append(inp, t); row.append(b, s, f); return row;
  }));
}
async function pickFile(l, file) {
  if (!file || busy) return;
  if (!synth) { say('Primero enciende el sonido.', true); return; }
  busy = true;
  const prev = { file: l.file, name: l.name, pick: l.pick };
  say(`Cargando ${file.name} (${(file.size / 1048576).toFixed(1)} MB)…`);
  quiet(l);
  Object.assign(l, { file, name: file.name, pick: 0 });
  try { await loadLayer(l); l.on = true; choose(l); say(`${file.name}: ${l.presets.length} instrumento(s) en la capa ${l.i + 1}.`); }
  catch (e) {
    Object.assign(l, prev);
    try { await loadLayer(l); choose(l); } catch { /* se recupera al reiniciar el audio */ }
    say(`No se pudo leer ${file.name}. Debe ser SF2 o SF3. ${e.message || ''}`, true);
  }
  // Cambiar un banco puede reasignar los otros canales: se vuelven a fijar.
  layers.filter(x => x !== l).forEach(choose);
  busy = false; draw(); zero();
}

/* Teclado en pantalla, una octava, multitáctil */
const keys = [];
for (let n = 0; n <= 12; n++) {
  const k = document.createElement('div'), black = [1, 3, 6, 8, 10].includes(n);
  if (black) { k.className = 'b'; k.style.left = ({ 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 })[n] * 12.5 - 4 + '%'; }
  k.dataset.n = n; keys.push(k); $('keys').append(k);
}
const ptr = new Map();
const move = e => {
  if (e.type === 'pointermove' && !ptr.has(e.pointerId)) return;
  const el = document.elementFromPoint(e.clientX, e.clientY), n = el?.parentNode === $('keys') ? oct + +el.dataset.n : null, was = ptr.get(e.pointerId);
  if (was?.n === n && was) return;
  if (was?.n != null) { send(0x80, was.n, 0); was.el.classList.remove('d'); }
  ptr.set(e.pointerId, { n, el });
  if (n != null) { send(0x90, n, 100); el.classList.add('d'); }
};
$('keys').addEventListener('pointerdown', e => { e.preventDefault(); if (!ctx) say('Primero enciende el sonido.', true); move(e); });
addEventListener('pointermove', move);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => {
  const p = ptr.get(e.pointerId); if (!p) return;
  if (p.n != null) { send(0x80, p.n, 0); p.el.classList.remove('d'); }
  ptr.delete(e.pointerId);
});
$('dn').onclick = () => { if (oct > 24) oct -= 12; };
$('up').onclick = () => { if (oct < 96) oct += 12; };
$('panic').onclick = panic;

/* Carga pesada: acordes de 8 notas con pedal durante 10 segundos */
$('load').onclick = async () => {
  if (!synth) { say('Primero enciende el sonido.', true); return; }
  const me = ++stress, c0 = cuts(); let peak = 0;
  say(`Exigiendo ${active().length} capa(s): escucha si hay chasquidos…`);
  send(0xB0, 64, 127);
  for (let i = 0; i < 20 && me === stress; i++) {
    const ns = [36, 43, 48, 52, 55, 60, 64, 67].map(n => n + [0, 5, 7, 2][i % 4]);
    ns.forEach(n => send(0x90, n, 90));
    await new Promise(r => setTimeout(r, 420));
    if (me !== stress) return;
    peak = Math.max(peak, synth?.voiceCount || 0);
    ns.forEach(n => send(0x80, n, 0));
    if (i % 4 === 3) { send(0xB0, 64, 0); send(0xB0, 64, 127); }
    await new Promise(r => setTimeout(r, 80));
  }
  if (me !== stress) return;
  send(0xB0, 64, 0);
  const c1 = cuts();
  last = `${active().length} capas, hasta ${peak} voces, ${c1 == null ? 'cortes: de oído' : (c1 - (c0 || 0)) + ' cortes'}`;
  say('Prueba lista: ' + last + '.');
};
let last = 'sin hacer';

$('copy').onclick = async () => {
  const w = median(waits), o = out();
  const t = ['NODAW KEYS: PRUEBA DE LATENCIA', 'Modo: ' + MODES[mode][0], 'Salida estimada: ' + (o ? o.toFixed(1) + ' ms' : 'sin dato'),
    'Espera MIDI: ' + (w == null ? 'sin dato' : w.toFixed(1) + ' ms'), 'Audio: ' + (ctx ? ctx.sampleRate + ' Hz' : 'apagado'),
    'Exigencia: ' + last, 'Teclado: ' + $('dev').textContent, 'Navegador: ' + navigator.userAgent].join('\n');
  $('out').hidden = false; $('out').value = t;
  try { await navigator.clipboard.writeText(t); say('Resultado copiado.'); } catch { $('out').select(); say('Cópialo desde el cuadro.'); }
};

/* Pantalla encendida y retorno desde segundo plano */
const awake = async () => { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* opcional */ } };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) panic(); else if (ctx) { ctx.resume(); awake(); }
});
$('on').onclick = () => { awake(); boot(); };
draw();
