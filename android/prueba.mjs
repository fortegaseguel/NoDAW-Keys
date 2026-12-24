// Prueba la app por dentro, a través de las herramientas de desarrollo del WebView (solo abiertas en el emulador).
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const wait = t => new Promise(r => setTimeout(r, t));
let page;
for (let i = 0; i < 20 && !page; i++) { page = (await fetch('http://localhost:9222/json').then(r => r.json()).catch(() => [])).find(x => x.type === 'page'); if (!page) await wait(1500); }
if (!page) { console.log('no se pudo entrar al WebView'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, x) => { ws.onopen = r; ws.onerror = x; });
let n = 0; const wall = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); wall.get(m.id)?.(m); };
const ev = f => new Promise((r, x) => { const id = ++n; wall.set(id, m => m.result?.exceptionDetails ? x(new Error(m.result.exceptionDetails.exception?.description)) : r(m.result?.result?.value)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(${f})()`, awaitPromise: true, returnByValue: true, userGesture: true } })); });
const photo = name => { try { writeFileSync(`prueba/${name}.png`, execSync('timeout 40 adb exec-out screencap -p', { maxBuffer: 5e7 })); } catch { console.log('sin foto ' + name); } };
let bad = 0; const ok = (what, v, extra = '') => { console.log(`${v ? 'bien' : 'MAL '}  ${what} ${extra}`); if (!v) bad++; };
const peak = () => ev(async () => { const a = Array(18).fill(0); for (let i = 0; i < 12; i++) { NoDAWHost.meters().split(',').forEach((x, k) => { a[k] = Math.max(a[k], +x); }); await new Promise(r => setTimeout(r, 50)); } return a; });
const st = () => ev(() => NoDAWHost.status());

if (process.argv[2] === 'regreso') {
  if (!(await ev(() => document.getElementById('start').hidden))) {
    await ev(() => document.getElementById('on').click());
    for (let i = 0; i < 40 && !(await ev(() => document.getElementById('start').hidden)); i++) await wait(500);
    ok('reabre en el último preset', await ev(() => document.querySelector('#quick [aria-pressed=true] b').textContent === 'B'));
    await wait(600);
  }
  await ev(() => NoDAWHost.midi(0x90, 60, 100)); await wait(400);
  const p = await peak(); ok('vuelve a sonar al regresar', p[17] > .005, p[17].toFixed(4)); await ev(() => NoDAWHost.silence()); process.exit(bad ? 1 : 0);
}
console.log('WebView', await ev(() => navigator.userAgent.match(/Chrome\/\S+/)[0]), await ev(() => innerWidth + 'x' + innerHeight));
photo('1-inicio');
await ev(() => document.getElementById('on').click());
for (let i = 0; i < 40 && !(await ev(() => document.getElementById('start').hidden)); i++) await wait(500);
ok('enciende', await ev(() => document.getElementById('start').hidden), await ev(() => document.getElementById('smsg').textContent));
await wait(800); console.log('estado', await st()); photo('2-mezclador');
await ev(() => { NoDAWHost.midi(0x90, 60, 100); NoDAWHost.midi(0x90, 64, 100); }); await wait(300);
let p = await peak(), s = (await st()).split(';'); ok('suena', p[0] > .02 && p[17] > .01, `canal ${p[0].toFixed(3)}, reverb ${p[16].toFixed(3)}, salida ${p[17].toFixed(3)}, voces ${s[12]}`);
photo('3-tocando'); console.log('estado', s.join(';'));
await ev(() => document.querySelectorAll('#quick .q')[1].click()); await wait(400);
ok('cambia de preset', await ev(() => document.querySelector('#quick [aria-pressed=true] b').textContent) === 'B'); s = (await st()).split(';'); ok('la nota sostenida sigue', +s[12] > 0, s[12] + ' voces');
await ev(() => { NoDAWHost.midi(0x80, 60, 0); NoDAWHost.midi(0x80, 64, 0); }); await wait(2500); ok('las notas terminan', +(await st()).split(';')[12] === 0);
const buf = await ev(() => [NoDAWHost.buffer(1), NoDAWHost.buffer(2000), NoDAWHost.buffer(0)]); ok('buffer ajustable', buf[1] > buf[0], buf.join(' → '));
console.log((await ev(() => NoDAWHost.paths())).trim());
for (const i of await ev(() => NoDAWHost.paths().split('\n').filter(Boolean).map(x => +x.split(';')[0]))) { await ev(`() => { NoDAWHost.path(${i}); NoDAWHost.midi(0x90, 60, 100); }`); await wait(500); const q = await peak(); ok(`vía ${i} suena`, q[17] > .005, q[17].toFixed(3)); await ev(() => NoDAWHost.silence()); }
await ev(() => NoDAWHost.path(-1));
const level = async g => { await ev(`() => { NoDAWHost.eq(0, 100, ${g}); NoDAWHost.midi(0x90, 36, 100); }`); await wait(500); await peak(); const v = (await peak())[17]; await ev(() => NoDAWHost.silence()); await wait(200); return v; };
const e0 = await level(0), e1 = await level(12); await ev(() => NoDAWHost.eq(0, 100, 0)); ok('EQ refuerza los graves', e1 > e0 * 1.3, `${e0.toFixed(3)} → ${e1.toFixed(3)}`);
ok('carga un SF2 propio', await ev(async () => { const m = await import('./nativo.js'), b = await (await fetch('prueba.sf2')).blob(); if (!await m.copyFile('fprueba', new File([b], 'x.sf2'))) return false; const l = m.loadSound('fprueba'); NoDAWHost.unload('fprueba'); NoDAWHost.fileDelete('fprueba'); return l.length === 5; }));
ok('rechaza un archivo dañado', await ev(async () => { const m = await import('./nativo.js'); await m.copyFile('fmalo', new File(['nada'], 'x.sf2')); const l = m.loadSound('fmalo'); NoDAWHost.fileDelete('fmalo'); return l.length === 0; }));
await ev(() => document.getElementById('bset').click()); await wait(500); photo('4-ajustes'); console.log('ajustes', await ev(() => ['bufv', 'bufr', 'lat', 'ver'].map(i => document.getElementById(i).textContent).join(' | ')));
ok('atrás cierra la ventana', await ev(() => __back()));
process.exit(bad ? 1 : 0);
