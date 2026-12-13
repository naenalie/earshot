// audio.js: listens (mic or the demo tune), measures each 50 ms slice,
// asks the AI what it hears every half second, and plays a poster back.

import { FPS } from './poster.js?v=14';
import { hear } from './ear.js?v=14';

const FFT = 2048;

export function freqToMidi(f) {
  return 69 + 12 * Math.log2(f / 440);
}

export function midiToFreq(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

// YIN pitch tracker, trimmed down. Returns { freq, clarity } or null.
export function detectPitch(buf, sampleRate) {
  const tauMin = Math.floor(sampleRate / 1100);
  const tauMax = Math.min(Math.floor(sampleRate / 70), Math.floor(buf.length / 2));
  const n = buf.length - tauMax;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const diff = buf[i] - buf[i + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  let running = 0;
  d[0] = 1;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running ? (d[tau] * tau) / running : 1;
  }
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (d[tau] < 0.18) {
      while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
      const a = d[tau - 1];
      const b = d[tau];
      const c = d[tau + 1];
      const shift = (a - c) / (2 * (a - 2 * b + c)) || 0;
      return { freq: sampleRate / (tau + shift), clarity: 1 - b };
    }
  }
  return null;
}

export class Listener {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.timer = null;
    this.demoNodes = [];
    this.tap = null;
    this.ring = null;
    this.ringPos = 0;
  }

  async ensureContext() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = FFT;
      this.analyser.smoothingTimeConstant = 0.2;
    }
    return this.ctx;
  }

  async useMic() {
    await this.ensureContext();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    this.listenTo(this.source);
  }

  // Keeps the last second of raw samples for the classifier. A second
  // analyser is read on every frame tick and the new samples go into a ring.
  // (ScriptProcessorNode is deprecated and stays silent in some browsers.)
  listenTo(node) {
    const ctx = this.ctx;
    this.ring = new Float32Array(Math.round(ctx.sampleRate * 1.0));
    this.ringPos = 0;
    this.tap = ctx.createAnalyser();
    this.tap.fftSize = 8192;
    this.tapBuf = new Float32Array(this.tap.fftSize);
    this.tapTime = null;
    node.connect(this.tap);
    this.tapNodes = [this.tap];
  }

  capture() {
    if (!this.tap) return;
    const now = this.ctx.currentTime;
    const fresh = this.tapTime === null ? this.tapBuf.length
      : Math.min(this.tapBuf.length, Math.round((now - this.tapTime) * this.ctx.sampleRate));
    this.tapTime = now;
    if (fresh <= 0) return;
    this.tap.getFloatTimeDomainData(this.tapBuf);
    const from = this.tapBuf.length - fresh;
    for (let i = from; i < this.tapBuf.length; i++) {
      this.ring[this.ringPos] = this.tapBuf[i];
      this.ringPos = (this.ringPos + 1) % this.ring.length;
    }
  }

  lastSecond() {
    const out = new Float32Array(this.ring.length);
    out.set(this.ring.subarray(this.ringPos));
    out.set(this.ring.subarray(0, this.ringPos), this.ring.length - this.ringPos);
    return out;
  }

  // The demo tune goes into the same analyser as the mic would,
  // so it exercises the exact same path. Returns its length in seconds.
  async useDemo() {
    const ctx = await this.ensureContext();
    const out = ctx.createGain();
    out.gain.value = 0.8;
    out.connect(this.analyser);
    const speaker = ctx.createGain();
    speaker.gain.value = 0.25;
    out.connect(speaker);
    speaker.connect(ctx.destination);
    this.demoNodes.push(out, speaker);
    this.listenTo(out);
    const t0 = ctx.currentTime + 0.15;
    const end = scheduleTune(ctx, out, t0, DEMO_TUNE, this.demoNodes);
    return end - t0;
  }

  // onFrame gets every 50 ms slice, onHeard gets the AI's guess every 0.5 s.
  start(onFrame, onHeard) {
    const time = new Float32Array(FFT);
    const sr = this.ctx.sampleRate;
    let prevA = 0;
    let sinceOnset = 99;
    this.timer = setInterval(() => {
      this.capture();
      this.analyser.getFloatTimeDomainData(time);
      let sq = 0;
      for (let i = 0; i < time.length; i++) sq += time[i] * time[i];
      const rms = Math.sqrt(sq / time.length);
      const db = 20 * Math.log10(rms + 1e-9);
      const a = Math.max(0, Math.min(1, (db + 55) / 45));

      let p = 0;
      if (a > 0.06) {
        const hit = detectPitch(time, sr);
        if (hit && hit.freq > 70 && hit.freq < 1100) p = freqToMidi(hit.freq);
      }

      sinceOnset++;
      const o = a > 0.18 && a - prevA > 0.1 && sinceOnset > 2;
      if (o) sinceOnset = 0;
      prevA = a;
      onFrame({ p, a, o, level: a });
    }, 1000 / FPS);
    this.earTimer = setInterval(() => {
      try {
        const heard = hear(this.lastSecond(), this.ctx.sampleRate);
        if (heard) onHeard(heard);
      } catch (err) {
        console.warn('classifier', err);
      }
    }, 500);
  }

  stop() {
    clearInterval(this.timer);
    clearInterval(this.earTimer);
    this.timer = null;
    (this.tapNodes || []).forEach((node) => node.disconnect());
    this.tapNodes = [];
    if (this.source) this.source.disconnect();
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.demoNodes.forEach((node) => {
      try { node.stop?.(); } catch { /* already stopped */ }
      node.disconnect();
    });
    this.demoNodes = [];
    this.source = null;
    this.stream = null;
  }
}

// ---------- demo tune ----------

// [midi note or 0 for a pause, beats]. 'clap' is a clap.
const DEMO_TUNE = [
  [62, 0.5], [65, 0.5], [67, 1], [65, 0.5], [62, 0.5], [60, 1.5],
  ['clap', 0.5], ['clap', 0.5], [0, 1.2],
  [69, 0.5], [72, 0.5], [74, 1], [72, 0.5], [69, 1], [0, 0.3], [67, 0.5], [65, 1.5],
  ['clap', 0.33], ['clap', 0.33], ['clap', 0.5], [0, 1.2],
  [50, 1], [53, 1], [55, 1.5], [0, 0.3], [74, 0.5], [76, 1.2], [0, 0.3], [62, 1.5],
];
const BEAT = 0.46;

function noiseBuffer(ctx) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 0.12, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  return buf;
}

function scheduleTune(ctx, dest, t0, tune, keep) {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  const env = ctx.createGain();
  env.gain.value = 0;
  osc.connect(env);
  env.connect(dest);
  keep.push(osc, env);
  const noise = noiseBuffer(ctx);
  let t = t0;
  for (const [note, beats] of tune) {
    const dur = beats * BEAT;
    if (note === 'clap') {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1400;
      band.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 2.2;
      src.connect(band);
      band.connect(g);
      g.connect(dest);
      src.start(t);
      keep.push(src, band, g);
    } else if (note > 0) {
      osc.frequency.setValueAtTime(midiToFreq(note), t);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.55, t + 0.03);
      env.gain.setValueAtTime(0.5, t + dur - 0.06);
      env.gain.linearRampToValueAtTime(0, t + dur - 0.01);
    }
    t += dur;
  }
  osc.start(t0);
  osc.stop(t + 0.1);
  return t;
}

// ---------- playing a poster back ----------

export class Player {
  constructor() {
    this.ctx = null;
    this.nodes = [];
  }

  // Plays the frames as a hum with claps. Returns { startedAt, ctx }.
  async play(frames) {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.stop();
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    const env = ctx.createGain();
    env.gain.value = 0;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 2200;
    osc.connect(env);
    osc2.connect(env);
    env.connect(low);
    low.connect(ctx.destination);
    const noise = noiseBuffer(ctx);
    const step = 1 / FPS;
    const t0 = ctx.currentTime + 0.1;
    let lastP = 0;
    frames.forEach((f, i) => {
      const t = t0 + i * step;
      if (f.p > 0 && f.a > 0.06) {
        const hz = midiToFreq(f.p);
        if (lastP) {
          osc.frequency.linearRampToValueAtTime(hz, t);
          osc2.frequency.linearRampToValueAtTime(hz / 2, t);
        } else {
          osc.frequency.setValueAtTime(hz, t);
          osc2.frequency.setValueAtTime(hz / 2, t);
        }
        env.gain.linearRampToValueAtTime(0.08 + f.a * 0.3, t + 0.02);
        lastP = f.p;
      } else {
        env.gain.linearRampToValueAtTime(0, t + 0.03);
        lastP = 0;
      }
      if (f.o && !(f.p > 0)) {
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const g = ctx.createGain();
        g.gain.value = 0.3 + f.a * 0.6;
        src.connect(g);
        g.connect(ctx.destination);
        src.start(t);
        this.nodes.push(src, g);
      }
    });
    const end = t0 + frames.length * step;
    env.gain.linearRampToValueAtTime(0, end + 0.05);
    osc.start(t0);
    osc2.start(t0);
    osc.stop(end + 0.1);
    osc2.stop(end + 0.1);
    this.nodes.push(osc, osc2, env, low);
    return { startedAt: t0, ctx };
  }

  stop() {
    this.nodes.forEach((node) => {
      try { node.stop?.(); } catch { /* not started */ }
      node.disconnect();
    });
    this.nodes = [];
  }
}
