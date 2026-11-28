// WebAudio synthesis: short, quiet, mutable sounds. No audio files.
const MASTER_TRIM = 0.6;
const MUTE_GAIN = 0.0001;
const GAIN_TC = 0.015;
const FADE_CONT = 0.04;
const BG_RAMP = 0.025;
let ac = null, master = null, drag = null, motor = null;
let lastGainTarget = null, gainWrites = 0;
let suspended = false, suspendTimer = 0;
const ambientNodes = new Set();
export const AUDIO = { on: true, vol: 0.5, ambVol: 0.55 };

function targetGain() {
  return (!suspended && AUDIO.on) ? AUDIO.vol * MASTER_TRIM : MUTE_GAIN;
}

function applyMasterGain(force = false, tc = GAIN_TC) {
  if (!master || !ac) return;
  const target = targetGain();
  if (!force && lastGainTarget === target) return;
  lastGainTarget = target;
  gainWrites++;
  const now = ac.currentTime;
  try {
    if (master.gain.cancelAndHoldAtTime) master.gain.cancelAndHoldAtTime(now);
    else {
      const cur = master.gain.value;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(cur, now);
    }
    master.gain.setTargetAtTime(target, now, tc);
  } catch (e) { /* ignore */ }
}

function fadeAndStop(node, fadeSec = FADE_CONT) {
  if (!node) return;
  if (!ac) {
    try { if (node.stop) node.stop(); else if (node.o) node.o.stop(); } catch (e) { /* already stopped */ }
    return;
  }
  const now = ac.currentTime;
  try {
    if (node.g) {
      const g = node.g.gain;
      const cur = Math.max(MUTE_GAIN, g.value || MUTE_GAIN);
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now);
      else g.cancelScheduledValues(now);
      g.setValueAtTime(cur, now);
      g.exponentialRampToValueAtTime(MUTE_GAIN, now + fadeSec);
    }
    const stopAt = now + fadeSec + 0.005;
    if (node.stop) node.stop(stopAt);
    else if (node.o) node.o.stop(stopAt);
  } catch (e) { /* already stopped */ }
}

function stopAmbient() {
  if (!ambientNodes.size) return;
  for (const node of ambientNodes) fadeAndStop(node, FADE_CONT);
  ambientNodes.clear();
}

function ctx() {
  if (!AUDIO.on || suspended) return null;
  try {
    if (!ac) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ac = new C();
      master = ac.createGain();
      const init = targetGain();
      master.gain.setValueAtTime(init, ac.currentTime);
      lastGainTarget = init;
      master.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  } catch (e) { return null; }
}
export function setAudio(on, vol, ambVol) {
  const nextOn = !!on;
  const nextVol = typeof vol === 'number' && Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : AUDIO.vol;
  const nextAmb = typeof ambVol === 'number' && Number.isFinite(ambVol) ? Math.max(0, Math.min(1, ambVol)) : AUDIO.ambVol;
  const changed = AUDIO.on !== nextOn || AUDIO.vol !== nextVol;
  AUDIO.on = nextOn;
  AUDIO.vol = nextVol;
  AUDIO.ambVol = nextAmb;
  if (changed) applyMasterGain();
  if (!nextOn) stopAllContinuous();
}
export function stopAllContinuous(immediate = false) {
  stopDrag(true);
  stopMotor(true);
  stopAmbient();
  void immediate;
}
export function suspendAudio(immediate = false) {
  suspended = true;
  if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = 0; }
  stopAllContinuous(true);
  if (master && ac) {
    const now = ac.currentTime;
    lastGainTarget = 0;
    gainWrites++;
    try {
      if (master.gain.cancelAndHoldAtTime) master.gain.cancelAndHoldAtTime(now);
      else {
        const cur = master.gain.value;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(cur, now);
      }
      master.gain.linearRampToValueAtTime(0, now + BG_RAMP);
    } catch (e) { /* ignore */ }
  }
  if (ac && ac.state === 'running') {
    const doSuspend = () => {
      suspendTimer = 0;
      if (suspended && ac && ac.state === 'running') ac.suspend().catch(() => {});
    };
    if (immediate) doSuspend();
    else suspendTimer = setTimeout(doSuspend, 45);
  }
}
export function resumeAudio() {
  if (!suspended) return;
  suspended = false;
  if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = 0; }
  if (ac && AUDIO.on && ac.state === 'suspended') ac.resume().catch(() => {});
  applyMasterGain(true);
}
export function audioDebug() {
  return {
    on: AUDIO.on,
    vol: AUDIO.vol,
    ambVol: AUDIO.ambVol,
    created: !!ac,
    state: ac ? ac.state : 'none',
    suspended,
    masterGain: master ? master.gain.value : null,
    targetGain: lastGainTarget,
    gainWrites,
    dragActive: !!drag,
    motorActive: !!motor,
    ambientCount: ambientNodes.size,
  };
}

function toneOn(a, dst, t0, freq, dur, type = 'sine', gain = 0.3, slide = 0, delay = 0) {
  const t = t0 + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dst); o.start(t); o.stop(t + dur + 0.05);
}
function noiseOn(a, dst, t0, dur, filt = 1200, gain = 0.25, q = 1, sweep = 0, delay = 0, rnd = Math.random) {
  const t = t0 + delay;
  const b = a.createBuffer(1, Math.max(1, Math.ceil(a.sampleRate * dur)), a.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  const s = a.createBufferSource(); s.buffer = b;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(filt, t); f.Q.value = q;
  if (sweep) f.frequency.exponentialRampToValueAtTime(filt * sweep, t + dur);
  const g = a.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(dst); s.start(t);
}
function riseToneOn(a, dst, t0, f0, f1, dur, attackFrac = 0.78, type = 'sine', peakGain = 0.18, delay = 0) {
  const t = t0 + delay;
  const peakT = t + Math.max(0.02, dur * attackFrac);
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peakGain, peakT);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dst); o.start(t); o.stop(t + dur + 0.04);
}
function riseNoiseOn(a, dst, t0, f0, f1, dur, attackFrac = 0.80, peakGain = 0.18, q = 1.6, delay = 0, rnd = Math.random) {
  const t = t0 + delay;
  const peakT = t + Math.max(0.02, dur * attackFrac);
  const b = a.createBuffer(1, Math.max(1, Math.ceil(a.sampleRate * dur)), a.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  const s = a.createBufferSource(); s.buffer = b;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(f0, t); f.Q.value = q;
  f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peakGain, peakT);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(dst); s.start(t);
}

const CUE_BUILDERS = {
  click: (a, dst, t0) => toneOn(a, dst, t0, 660, 0.05, 'triangle', 0.08),
  cast: (a, dst, t0, rnd) => noiseOn(a, dst, t0, 0.35, 2500, 0.18, 0.8, 0.3, 0, rnd),
  plop: (a, dst, t0, rnd) => { toneOn(a, dst, t0, 420, 0.12, 'sine', 0.25, 0.4); noiseOn(a, dst, t0, 0.15, 900, 0.12, 1, 0, 0, rnd); },
  reel: (a, dst, t0) => toneOn(a, dst, t0, 1800, 0.02, 'square', 0.03),
  bite: (a, dst, t0) => { toneOn(a, dst, t0, 110, 0.18, 'sine', 0.45, 0.6); toneOn(a, dst, t0, 880, 0.08, 'triangle', 0.12, 1, 0.02); },
  hook: (a, dst, t0, rnd) => { noiseOn(a, dst, t0, 0.12, 3000, 0.25, 2, 0, 0, rnd); toneOn(a, dst, t0, 220, 0.1, 'sawtooth', 0.12, 0.5); },
  snap: (a, dst, t0, rnd) => { noiseOn(a, dst, t0, 0.08, 5000, 0.35, 4, 0, 0, rnd); toneOn(a, dst, t0, 1400, 0.15, 'square', 0.08, 0.3); },
  splash: (a, dst, t0, rnd) => noiseOn(a, dst, t0, 0.5, 700, 0.3, 0.7, 0.4, 0, rnd),
  surgeWindup: (a, dst, t0, rnd) => {
    riseToneOn(a, dst, t0, 115, 165, 0.33, 0.78, 'triangle', 0.22, 0);
    riseNoiseOn(a, dst, t0, 950, 2400, 0.32, 0.80, 0.16, 2.6, 0.02, rnd);
  },
  jumpWindup: (a, dst, t0, rnd) => {
    riseNoiseOn(a, dst, t0, 420, 1850, 0.38, 0.80, 0.22, 1.6, 0, rnd);
    riseToneOn(a, dst, t0, 280, 720, 0.34, 0.82, 'sine', 0.14, 0.04);
  },
  catch: (a, dst, t0) => { [523, 659, 784].forEach((f, i) => toneOn(a, dst, t0, f, 0.22, 'triangle', 0.18, 1, i * 0.09)); },
  lost: (a, dst, t0) => toneOn(a, dst, t0, 300, 0.35, 'triangle', 0.18, 0.5),
  tick: (a, dst, t0) => toneOn(a, dst, t0, 1200, 0.03, 'square', 0.05),
  fanfare: (a, dst, t0, rnd) => { [392, 523, 659, 784, 1046].forEach((f, i) => toneOn(a, dst, t0, f, 0.3, 'triangle', 0.2, 1, i * 0.12)); noiseOn(a, dst, t0, 1.2, 1800, 0.08, 0.5, 0.6, 0.5, rnd); },
  cheer: (a, dst, t0, rnd) => noiseOn(a, dst, t0, 1.4, 1500, 0.14, 0.4, 0.8, 0, rnd),
  warn: (a, dst, t0) => { toneOn(a, dst, t0, 700, 0.15, 'square', 0.1); toneOn(a, dst, t0, 700, 0.15, 'square', 0.1, 1, 0.25); },
  siren: (a, dst, t0) => { toneOn(a, dst, t0, 500, 0.6, 'sawtooth', 0.08, 1.6); toneOn(a, dst, t0, 800, 0.6, 'sawtooth', 0.08, 0.6, 0.6); },
};

const CUE_NAMES = Object.keys(CUE_BUILDERS);
export const sfx = Object.fromEntries(CUE_NAMES.map((name) => [name, () => {
  const a = ctx(); if (!a) return;
  CUE_BUILDERS[name](a, master, a.currentTime, Math.random);
}]));

// continuous drag buzz while fighting: pitch and level rise with tension
export function setDrag(tension, active) {
  const a = ctx(); if (!a) return;
  if (!active) { stopDrag(); return; }
  if (!drag) {
    const o = a.createOscillator(), g = a.createGain(), f = a.createBiquadFilter();
    o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 900; g.gain.setValueAtTime(MUTE_GAIN, a.currentTime);
    o.connect(f); f.connect(g); g.connect(master); o.start();
    drag = { o, g, f };
  }
  drag.o.frequency.setTargetAtTime(60 + tension * 160, a.currentTime, 0.05);
  drag.g.gain.setTargetAtTime(tension > 0.6 ? 0.02 + (tension - 0.6) * 0.12 : 0.008, a.currentTime, 0.05);
}
export function stopDrag(immediate = false) {
  if (!drag) return;
  const d = drag; drag = null;
  fadeAndStop(d, FADE_CONT);
  void immediate;
}
export function startMotor() {
  const a = ctx(); if (!a || motor) return;
  const o = a.createOscillator(), g = a.createGain(), f = a.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.value = 48; f.type = 'lowpass'; f.frequency.value = 400; g.gain.setValueAtTime(MUTE_GAIN, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.05, a.currentTime + 0.3);
  o.connect(f); f.connect(g); g.connect(master); o.start(); motor = { o, g };
}
export function stopMotor(immediate = false) {
  if (!motor) return;
  const m = motor; motor = null;
  fadeAndStop(m, immediate ? FADE_CONT : 0.12);
}

// ---------- offline verification hooks (render-audio.mjs / full-volume.mjs) ----------
// Soundscape-first design (CD-WF6-03): no continuous synthesized music loops; exposes cues + continuous beds.
export function audioList() {
  return { music: [], ambience: [], cues: [...CUE_NAMES, 'drag', 'motor'] };
}

function seededPrng(seed = 7) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scheduleOfflineDrag(oc, dst, t0, dur, tension = 0.85) {
  const o = oc.createOscillator(), g = oc.createGain(), f = oc.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(60 + tension * 160, t0);
  f.type = 'lowpass'; f.frequency.setValueAtTime(900, t0);
  const lvl = tension > 0.6 ? 0.02 + (tension - 0.6) * 0.12 : 0.008;
  g.gain.setValueAtTime(MUTE_GAIN, t0);
  g.gain.linearRampToValueAtTime(lvl, t0 + 0.04);
  g.gain.setValueAtTime(lvl, Math.max(t0 + 0.05, t0 + dur - 0.05));
  g.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  o.connect(f); f.connect(g); g.connect(dst);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function scheduleOfflineMotor(oc, dst, t0, dur) {
  const o = oc.createOscillator(), g = oc.createGain(), f = oc.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(48, t0);
  f.type = 'lowpass'; f.frequency.setValueAtTime(400, t0);
  g.gain.setValueAtTime(MUTE_GAIN, t0);
  g.gain.exponentialRampToValueAtTime(0.05, t0 + Math.min(0.3, dur * 0.4));
  g.gain.setValueAtTime(0.05, Math.max(t0 + 0.31, t0 + dur - 0.06));
  g.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  o.connect(f); f.connect(g); g.connect(dst);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export async function audioRender(name, seconds = 2, wantWav = false, opt = {}) {
  const OC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  if (!OC || !name) return null;
  const raw = String(name);
  const cueName = raw.startsWith('cue:') ? raw.slice(4) : raw;
  const known = cueName === 'mix' || cueName === 'drag' || cueName === 'motor' || !!CUE_BUILDERS[cueName];
  if (!known) return null;
  const rate = opt.rate || 44100;
  const secs = Math.max(0.25, Math.min(64, Number(seconds) || 2));
  const fv = typeof window !== 'undefined' && window.__FV ? window.__FV : null;
  const vol = opt.vol != null ? opt.vol : (fv && fv.vol != null ? fv.vol : AUDIO.vol);
  const clampedVol = Math.max(0, Math.min(1, Number(vol)));
  const rnd = seededPrng(opt.seed ?? 7);
  const oc = new OC(2, Math.ceil(rate * secs), rate);
  const offMaster = oc.createGain();
  offMaster.gain.setValueAtTime(clampedVol * MASTER_TRIM, 0);
  offMaster.connect(oc.destination);
  const t0 = 0.02;
  if (cueName === 'mix') {
    for (const n of ['fanfare', 'cheer', 'bite', 'splash']) CUE_BUILDERS[n](oc, offMaster, t0, rnd);
    scheduleOfflineDrag(oc, offMaster, t0, Math.max(0.4, secs - 0.1), 0.95);
  } else if (cueName === 'drag') {
    scheduleOfflineDrag(oc, offMaster, t0, Math.max(0.2, secs - 0.06), opt.tension ?? 0.85);
  } else if (cueName === 'motor') {
    scheduleOfflineMotor(oc, offMaster, t0, Math.max(0.2, secs - 0.06));
  } else {
    CUE_BUILDERS[cueName](oc, offMaster, t0, rnd);
  }
  const buf = await oc.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  let peak = 0, mid = 0, side = 0, run = 0, longest = 0, clippedSamples = 0;
  const secRms = [];
  for (let s = 0; s * rate < n; s++) {
    const end = Math.min(n, (s + 1) * rate); let e = 0;
    for (let i = s * rate; i < end; i++) {
      const a = (L[i] + R[i]) / 2, d = (L[i] - R[i]) / 2, p = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (p > peak) peak = p;
      if (p >= 1.0) clippedSamples++;
      e += a * a; side += d * d;
    }
    mid += e; const r = Math.sqrt(e / Math.max(1, end - s * rate)); secRms.push(+r.toFixed(5));
    if (r < 0.001) { run++; longest = Math.max(longest, run); } else run = 0;
  }
  const rms = Math.sqrt(mid / Math.max(1, n));
  const db = (x) => +(20 * Math.log10(Math.max(x, 1e-9))).toFixed(1);
  // 4 x 90 ms envelope buckets starting at t0 for rising-attack anticipation verification (W4-S4-13)
  const attackProfile = [];
  const stepN = Math.max(1, Math.round(rate * 0.09));
  const start0 = Math.min(n, Math.round(rate * t0));
  for (let b = 0; b < 4; b++) {
    const i0 = Math.min(n, start0 + b * stepN);
    const i1 = Math.min(n, i0 + stepN);
    let e = 0;
    for (let i = i0; i < i1; i++) { const m = (L[i] + R[i]) / 2; e += m * m; }
    attackProfile.push(+Math.sqrt(e / Math.max(1, i1 - i0)).toFixed(5));
  }
  const res = {
    seconds: secs,
    peak: +peak.toFixed(4),
    rms: +rms.toFixed(4),
    peakDb: db(peak),
    rmsDb: db(rms),
    longestSilence: longest,
    stereo: +(Math.sqrt(side / Math.max(1, n)) / (rms || 1)).toFixed(3),
    clippedSamples,
    secs: secRms,
    attackProfile,
    built: { name: cueName, vol: clampedVol, rate },
  };
  if (wantWav) {
    const bytes = new Uint8Array(44 + n * 4), v = new DataView(bytes.buffer);
    const str = (at, s2) => { for (let i = 0; i < s2.length; i++) bytes[at + i] = s2.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true);
    v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
      v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    res.wav = btoa(bin);
  }
  return res;
}
