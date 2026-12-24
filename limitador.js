// Limitador de salida sin retardo: baja el nivel solo cuando el pico supera el techo, y lo suelta de a poco.
// Es el mismo del motor nativo (motor.h).
const TOP = .85, soft = x => { const a = Math.abs(x); return a < TOP ? x : Math.sign(x) * (TOP + .14 * Math.tanh((a - TOP) / .14)); };
registerProcessor('limitador', class extends AudioWorkletProcessor {
  env = 0; hold = 0; g = 1; rel = Math.exp(-1 / (sampleRate * .15)); atk = 1 - Math.exp(-1 / (sampleRate * .0005)); keep = Math.round(sampleRate * .03);
  process([a], [o]) {
    if (!a.length) return true;
    const L = a[0], R = a[1] || a[0], A = o[0], B = o[1];
    for (let i = 0; i < L.length; i++) {
      const p = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (p >= this.env) { this.env = p; this.hold = this.keep; } else if (this.hold) this.hold--; else this.env *= this.rel;
      const t = this.env > TOP ? TOP / this.env : 1;
      this.g = t < this.g ? this.g + (t - this.g) * this.atk : t;
      A[i] = soft(L[i] * this.g); B[i] = soft(R[i] * this.g);
    }
    return true;
  }
});
