// ============ 程序化音效（WebAudio 合成，不依赖任何音频文件）============
// 浏览器要求用户手势之后才能出声，所以第一次点击时才真正创建 AudioContext。
export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    try { this.muted = localStorage.getItem('gacha.mute') === '1'; } catch (e) { }
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.42;
        this.master.connect(this.ctx.destination);
      } catch (e) { return null; }
    }
    if (this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) { } }
    return this.ctx;
  }

  setMuted(m) {
    this.muted = !!m;
    try { localStorage.setItem('gacha.mute', this.muted ? '1' : '0'); } catch (e) { }
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.42;
  }

  // 一个带包络的振荡器
  tone(freq, dur, o = {}) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + dur);
    const vol = o.vol != null ? o.vol : 0.18;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + (o.attack || 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  // 一段带通噪声（撞击 / 摩擦感）
  noise(dur, o = {}) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const n = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = o.freq || 900;
    f.Q.value = o.q || 1.2;
    const g = ctx.createGain();
    g.gain.value = o.vol != null ? o.vol : 0.2;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0);
  }

  // ---- 具体音效 ----
  crankTick() { this.noise(0.05, { freq: 2200, q: 3, vol: 0.10 }); this.tone(180, 0.05, { type: 'square', vol: 0.05 }); }
  drop() { this.tone(150, 0.16, { type: 'sine', to: 60, vol: 0.28 }); this.noise(0.09, { freq: 500, vol: 0.14 }); }
  open() {
    this.tone(520, 0.5, { type: 'triangle', to: 1560, vol: 0.16 });
    this.tone(780, 0.6, { type: 'sine', to: 2080, vol: 0.10, delay: 0.06 });
    this.noise(0.35, { freq: 5200, q: 0.8, vol: 0.07 });
  }
  sparkle() {
    [1318, 1568, 2093, 2637].forEach((f, i) => this.tone(f, 0.28, { type: 'sine', vol: 0.07, delay: 0.08 * i }));
  }
  collect() { this.tone(660, 0.12, { type: 'triangle', vol: 0.14 }); this.tone(990, 0.2, { type: 'triangle', vol: 0.12, delay: 0.09 }); }
  card() {
    this.noise(0.12, { freq: 3200, q: 1.5, vol: 0.09 });
    this.tone(880, 0.22, { type: 'sine', vol: 0.12, delay: 0.02 });
    this.tone(1320, 0.3, { type: 'sine', vol: 0.10, delay: 0.12 });
  }
  click() { this.tone(420, 0.05, { type: 'square', vol: 0.05 }); }
  // 金币不够：两声往下掉的闷响
  deny() { this.tone(196, 0.14, { type: 'square', vol: 0.07 }); this.tone(147, 0.2, { type: 'square', vol: 0.07, delay: 0.13 }); }
}
