// Quiet, streamed background playlist, ported from the original project's dreamscape/sound.js.
const MUSIC_TRACKS = [
  new URL('assets/audio/pure-white-icelands.mp3', document.baseURI).href,
  new URL('assets/audio/lake.mp3', document.baseURI).href,
];
// The tracks peak at -2 dBFS, so 1.1 is the loudest gain that still avoids clipping
// (the original project's .08 was background-level under its machine effects).
const MUSIC_VOLUME = 1.1;
const STORAGE_KEY = 'kapian-music-muted';

export class Music {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try { this.muted = localStorage.getItem(STORAGE_KEY) === '1'; } catch { /* storage unavailable */ }
    this.index = Math.floor(Math.random() * MUSIC_TRACKS.length);
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.play();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = this.ctx = new AudioContext();
    const audio = this.audio = new Audio();
    // Stream on first interaction; don't decode both songs during scene loading.
    audio.preload = 'none';
    audio.loop = false;
    audio.src = MUSIC_TRACKS[this.index];
    this.gain = ctx.createGain();
    this.gain.gain.setValueAtTime(0, ctx.currentTime);
    this.gain.gain.setTargetAtTime(MUSIC_VOLUME, ctx.currentTime, .7);
    ctx.createMediaElementSource(audio).connect(this.gain).connect(ctx.destination);
    audio.addEventListener('ended', () => {
      this.index = (this.index + 1) % MUSIC_TRACKS.length;
      audio.src = MUSIC_TRACKS[this.index];
      this.play();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) audio.pause();
      else this.play();
    });
    this.play();
  }

  play() {
    if (!this.audio || this.muted || document.hidden || !this.audio.paused) return;
    // Autoplay may be denied until a real gesture; unlock() retries on interaction.
    this.audio.play().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    try { localStorage.setItem(STORAGE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    if (muted) this.audio?.pause();
    else this.play();
  }
}
