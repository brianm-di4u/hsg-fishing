// WebAudio synthesis: 0-KB 5-bus DSP graph, shared noise buffers, pre-fader limiter, and offline verification.
const MASTER_TRIM = 0.6;
const MUTE_GAIN = 0.0001;
const GAIN_TC = 0.015;
const FADE_CONT = 0.04;
const BG_RAMP = 0.025;
const NOISE_SEC = 3.0;
const LIMITER_CFG = Object.freeze({ threshold: -3.0, knee: 6.0, ratio: 12.0, attack: 0.002, release: 0.12 });
const BUS_NAMES = Object.freeze(['ambience', 'foley', 'cue', 'ui', 'stinger']);
const DUCK_GAIN = 0.5; // -6 dB sidechain duck on ambienceBus

let ac = null, master = null, graph = null, drag = null, motor = null;
let lastGainTarget = null, gainWrites = 0, bufferAllocs = 0, duckCount = 0;
let suspended = false, suspendTimer = 0;
const ambientNodes = new Set();
export const AUDIO = { on: true, vol: 0.5, ambVol: 0.55 };

function seededPrng(seed = 7) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let softClipCurve = null;
function getSoftClipCurve() {
  if (softClipCurve) return softClipCurve;
  const n = 2048;
  const c = new Float32Array(n);
  // Identity below 0.90; smooth asymptotic saturation up to 1.05 above 0.90 so pre-fader spikes never clip.
  const knee = 0.90, ceil = 1.05, span = ceil - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const ax = Math.abs(x);
    if (ax <= knee) c[i] = x;
    else {
      const y = knee + span * Math.tanh((ax - knee) / span);
      c[i] = x < 0 ? -y : y;
    }
  }
  softClipCurve = c;
  return c;
}

// Pre-generate three 3.0 s seamless stereo noise AudioBuffers (white, pink, brown) once per AudioContext.
function createNoiseBuffers(a, isLive = false) {
  const rate = a.sampleRate || 44100;
  const len = Math.max(4096, Math.round(rate * NOISE_SEC));
  const fade = Math.min(2048, Math.floor(len / 8));
  const makeBuf = (kind, seed) => {
    const buf = a.createBuffer(2, len, rate);
    if (isLive) bufferAllocs++;
    const rnd = seededPrng(seed);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let br = 0;
      for (let i = 0; i < len; i++) {
        const w = rnd() * 2 - 1;
        if (kind === 'white') {
          d[i] = w * 0.72;
        } else if (kind === 'pink') {
          // Paul Kellet pinking filter
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          const p = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
          b6 = w * 0.115926;
          d[i] = Math.max(-1, Math.min(1, p));
        } else {
          br = (br + 0.025 * w) / 1.025;
          d[i] = Math.max(-1, Math.min(1, br * 3.4));
        }
      }
      // Crossfade tail into head for seamless click-free looping
      for (let i = 0; i < fade; i++) {
        const u = i / fade;
        const tailIdx = len - fade + i;
        d[tailIdx] = d[tailIdx] * (1 - u) + d[i] * u;
      }
    }
    return buf;
  };
  return {
    white: makeBuf('white', 101),
    pink: makeBuf('pink', 202),
    brown: makeBuf('brown', 303),
  };
}

// Build identical 5-bus EQ + priority sidechain ducking + masterHPF/HighShelf + pre-fader limiter -> masterGain chain
// for both live AudioContext and OfflineAudioContext.
// IMPORTANT: masterGain MUST be the very first a.createGain() call so a11y.test.mjs spy wraps it cleanly.
function buildGraph(a, initMasterGain, initAmbVol, isLive = false) {
  const now = a.currentTime || 0;
  const masterGain = a.createGain();
  masterGain.gain.setValueAtTime(initMasterGain, now);
  masterGain.connect(a.destination);

  const shaper = a.createWaveShaper();
  shaper.curve = getSoftClipCurve();
  shaper.oversample = '2x';
  shaper.connect(masterGain);

  const limiter = a.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(LIMITER_CFG.threshold, now);
  limiter.knee.setValueAtTime(LIMITER_CFG.knee, now);
  limiter.ratio.setValueAtTime(LIMITER_CFG.ratio, now);
  limiter.attack.setValueAtTime(LIMITER_CFG.attack, now);
  limiter.release.setValueAtTime(LIMITER_CFG.release, now);
  limiter.connect(shaper);

  const masterShelf = a.createBiquadFilter();
  masterShelf.type = 'highshelf';
  masterShelf.frequency.setValueAtTime(7500, now);
  masterShelf.gain.setValueAtTime(-2.5, now);
  masterShelf.connect(limiter);

  const masterHpf = a.createBiquadFilter();
  masterHpf.type = 'highpass';
  masterHpf.frequency.setValueAtTime(35, now);
  masterHpf.Q.setValueAtTime(0.707, now);
  masterHpf.connect(masterShelf);

  const masterSum = a.createGain();
  masterSum.gain.setValueAtTime(1.0, now);
  masterSum.connect(masterHpf);

  // 1. ambienceBus: HPF 90 Hz -> Peaking -3 dB @ 380 Hz (Q 1.1) -> LPF 4800 Hz -> ambienceGain -> duckGain -> masterSum
  const ambHpf = a.createBiquadFilter();
  ambHpf.type = 'highpass';
  ambHpf.frequency.setValueAtTime(90, now);
  ambHpf.Q.setValueAtTime(0.707, now);
  const ambDip = a.createBiquadFilter();
  ambDip.type = 'peaking';
  ambDip.frequency.setValueAtTime(380, now);
  ambDip.Q.setValueAtTime(1.1, now);
  ambDip.gain.setValueAtTime(-3.0, now);
  const ambLpf = a.createBiquadFilter();
  ambLpf.type = 'lowpass';
  ambLpf.frequency.setValueAtTime(4800, now);
  ambLpf.Q.setValueAtTime(0.707, now);
  const ambGain = a.createGain();
  ambGain.gain.setValueAtTime(Math.max(MUTE_GAIN, initAmbVol), now);
  const duckGain = a.createGain();
  duckGain.gain.setValueAtTime(1.0, now);
  ambHpf.connect(ambDip);
  ambDip.connect(ambLpf);
  ambLpf.connect(ambGain);
  ambGain.connect(duckGain);
  duckGain.connect(masterSum);

  // 2. foleyBus: HPF 120 Hz -> foleyGain -> masterSum
  const foleyHpf = a.createBiquadFilter();
  foleyHpf.type = 'highpass';
  foleyHpf.frequency.setValueAtTime(120, now);
  foleyHpf.Q.setValueAtTime(0.707, now);
  const foleyGain = a.createGain();
  foleyGain.gain.setValueAtTime(1.0, now);
  foleyHpf.connect(foleyGain);
  foleyGain.connect(masterSum);

  // 3. cueBus: HPF 100 Hz -> cueGain -> masterSum (ducks ambienceBus -6 dB on urgent cues)
  const cueHpf = a.createBiquadFilter();
  cueHpf.type = 'highpass';
  cueHpf.frequency.setValueAtTime(100, now);
  cueHpf.Q.setValueAtTime(0.707, now);
  const cueGain = a.createGain();
  cueGain.gain.setValueAtTime(1.0, now);
  cueHpf.connect(cueGain);
  cueGain.connect(masterSum);

  // 4. uiBus: HPF 160 Hz -> LPF 5500 Hz -> uiGain -> masterSum
  const uiHpf = a.createBiquadFilter();
  uiHpf.type = 'highpass';
  uiHpf.frequency.setValueAtTime(160, now);
  uiHpf.Q.setValueAtTime(0.707, now);
  const uiLpf = a.createBiquadFilter();
  uiLpf.type = 'lowpass';
  uiLpf.frequency.setValueAtTime(5500, now);
  uiLpf.Q.setValueAtTime(0.707, now);
  const uiGain = a.createGain();
  uiGain.gain.setValueAtTime(1.0, now);
  uiHpf.connect(uiLpf);
  uiLpf.connect(uiGain);
  uiGain.connect(masterSum);

  // 5. stingerBus: LowShelf +1.5 dB @ 220 Hz -> LPF 6500 Hz -> stingerGain -> masterSum
  const stingShelf = a.createBiquadFilter();
  stingShelf.type = 'lowshelf';
  stingShelf.frequency.setValueAtTime(220, now);
  stingShelf.gain.setValueAtTime(1.5, now);
  const stingLpf = a.createBiquadFilter();
  stingLpf.type = 'lowpass';
  stingLpf.frequency.setValueAtTime(6500, now);
  stingLpf.Q.setValueAtTime(0.707, now);
  const stingGain = a.createGain();
  stingGain.gain.setValueAtTime(1.0, now);
  stingShelf.connect(stingLpf);
  stingLpf.connect(stingGain);
  stingGain.connect(masterSum);

  const noise = createNoiseBuffers(a, isLive);

  return {
    ac: a,
    isLive,
    masterGain,
    shaper,
    limiter,
    masterShelf,
    masterHpf,
    masterSum,
    ambGain,
    duckGain,
    foleyGain,
    cueGain,
    uiGain,
    stingGain,
    buses: {
      ambience: ambHpf,
      foley: foleyHpf,
      cue: cueHpf,
      ui: uiHpf,
      stinger: stingShelf,
    },
    noise,
  };
}

function duckAmbience(g, t0, holdSec = 0.22, atkSec = 0.015, relSec = 0.28) {
  if (!g || !g.duckGain) return;
  const p = g.duckGain.gain;
  try {
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t0);
    else p.cancelScheduledValues(t0);
    p.setTargetAtTime(DUCK_GAIN, t0, Math.max(0.004, atkSec / 3));
    p.setTargetAtTime(1.0, t0 + atkSec + holdSec, Math.max(0.02, relSec / 3));
    if (g.isLive) duckCount++;
  } catch (e) { /* ignore */ }
}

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

function applyAmbienceGain() {
  if (!graph || !graph.ambGain || !ac) return;
  const now = ac.currentTime;
  try {
    const target = Math.max(MUTE_GAIN, AUDIO.ambVol);
    if (graph.ambGain.gain.cancelAndHoldAtTime) graph.ambGain.gain.cancelAndHoldAtTime(now);
    else graph.ambGain.gain.cancelScheduledValues(now);
    graph.ambGain.gain.setTargetAtTime(target, now, GAIN_TC);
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
      const init = targetGain();
      graph = buildGraph(ac, init, AUDIO.ambVol, true);
      master = graph.masterGain;
      lastGainTarget = init;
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
  const ambChanged = AUDIO.ambVol !== nextAmb;
  AUDIO.on = nextOn;
  AUDIO.vol = nextVol;
  AUDIO.ambVol = nextAmb;
  if (changed) applyMasterGain();
  if (ambChanged) applyAmbienceGain();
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
    buses: [...BUS_NAMES],
    limiter: { ...LIMITER_CFG },
    masterHpfHz: 35,
    masterShelfHz: 7500,
    sharedBuffers: graph ? Object.keys(graph.noise) : [],
    bufferAllocs,
    duckCount,
  };
}

// ---------- sculpted ADSR synthesis primitives (zero per-call AudioBuffer GC) ----------
function applyAdsr(gainParam, t, peak, aSec, dSec, sLevel = 0, rSec = 0) {
  const atk = Math.max(0.001, aSec);
  const dec = Math.max(0.005, dSec);
  const rel = Math.max(0.004, rSec);
  const pk = Math.max(MUTE_GAIN * 2, peak);
  gainParam.setValueAtTime(MUTE_GAIN, t);
  gainParam.linearRampToValueAtTime(pk, t + atk);
  if (sLevel > 0.001 && rSec > 0) {
    const sus = Math.max(MUTE_GAIN * 2, pk * sLevel);
    gainParam.exponentialRampToValueAtTime(sus, t + atk + dec);
    gainParam.exponentialRampToValueAtTime(MUTE_GAIN, t + atk + dec + rel);
    return atk + dec + rel;
  }
  gainParam.exponentialRampToValueAtTime(MUTE_GAIN, t + atk + dec + rel);
  return atk + dec + rel;
}

function toneOn(a, dst, t0, freq, dur, type = 'sine', gain = 0.3, slide = 0, delay = 0, atk = 0.004) {
  const t = t0 + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(Math.max(20, freq), t);
  if (slide && slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  const aSec = Math.min(atk, dur * 0.35);
  applyAdsr(g.gain, t, gain, aSec, Math.max(0.006, dur - aSec), 0, 0.006);
  o.connect(g); g.connect(dst); o.start(t); o.stop(t + dur + 0.03);
}

function noiseOn(gph, dst, t0, dur, filt = 1200, gain = 0.25, q = 1, sweep = 0, delay = 0, rnd = Math.random, color = 'white', fType = 'bandpass', atk = 0.003) {
  const a = gph.ac;
  const t = t0 + delay;
  const buf = gph.noise[color] || gph.noise.white;
  const s = a.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  const f = a.createBiquadFilter();
  f.type = fType;
  f.frequency.setValueAtTime(Math.max(30, filt), t);
  f.Q.setValueAtTime(q, t);
  if (sweep && sweep !== 1) f.frequency.exponentialRampToValueAtTime(Math.max(30, filt * sweep), t + dur);
  const g = a.createGain();
  const aSec = Math.min(Math.max(0.001, atk), dur * 0.35);
  applyAdsr(g.gain, t, gain, aSec, Math.max(0.006, dur - aSec), 0, 0.008);
  s.connect(f); f.connect(g); g.connect(dst);
  const offset = (rnd() * 0.85) * NOISE_SEC;
  s.start(t, offset, dur + 0.03);
}

function riseToneOn(a, dst, t0, f0, f1, dur, attackFrac = 0.78, type = 'sine', peakGain = 0.18, delay = 0) {
  const t = t0 + delay;
  const peakT = t + Math.max(0.02, dur * attackFrac);
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(Math.max(20, f0), t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(MUTE_GAIN, t);
  g.gain.exponentialRampToValueAtTime(peakGain, peakT);
  g.gain.exponentialRampToValueAtTime(MUTE_GAIN, t + dur);
  o.connect(g); g.connect(dst); o.start(t); o.stop(t + dur + 0.04);
}

function riseNoiseOn(gph, dst, t0, f0, f1, dur, attackFrac = 0.80, peakGain = 0.18, q = 1.6, delay = 0, rnd = Math.random, color = 'pink') {
  const a = gph.ac;
  const t = t0 + delay;
  const peakT = t + Math.max(0.02, dur * attackFrac);
  const s = a.createBufferSource();
  s.buffer = gph.noise[color] || gph.noise.pink;
  s.loop = true;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(Math.max(40, f0), t); f.Q.setValueAtTime(q, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(MUTE_GAIN, t);
  g.gain.exponentialRampToValueAtTime(peakGain, peakT);
  g.gain.exponentialRampToValueAtTime(MUTE_GAIN, t + dur);
  s.connect(f); f.connect(g); g.connect(dst);
  s.start(t, (rnd() * 0.85) * NOISE_SEC, dur + 0.04);
}

const CUE_BUS = {
  click: 'ui',
  cast: 'foley',
  plop: 'foley',
  reel: 'foley',
  bite: 'cue',
  hook: 'cue',
  snap: 'cue',
  splash: 'foley',
  surgeWindup: 'cue',
  jumpWindup: 'cue',
  catch: 'stinger',
  lost: 'stinger',
  tick: 'ui',
  fanfare: 'stinger',
  cheer: 'stinger',
  warn: 'cue',
  siren: 'cue',
};

const CUE_BUILDERS = {
  click: (g, dst, t0) => toneOn(g.ac, dst, t0, 660, 0.05, 'triangle', 0.08, 1, 0, 0.002),
  cast: (g, dst, t0, rnd) => noiseOn(g, dst, t0, 0.35, 2500, 0.18, 0.8, 0.3, 0, rnd, 'pink', 'bandpass', 0.025),
  // Physically accurate upward Minnaert bubble chirp (240 -> 620 Hz) + sculpted water-entry splash burst
  plop: (g, dst, t0, rnd, opt = {}) => {
    const sz = opt && opt.size ? Math.max(0.7, Math.min(1.3, opt.size)) : 1.0;
    const f0 = 240 / Math.sqrt(sz);
    const f1 = 620 / Math.sqrt(sz);
    toneOn(g.ac, dst, t0, f0, 0.18, 'sine', 0.26, f1 / f0, 0, 0.003);
    noiseOn(g, dst, t0, 0.14, 1100, 0.14, 1.2, 0.65, 0.002, rnd, 'pink', 'bandpass', 0.003);
  },
  reel: (g, dst, t0) => toneOn(g.ac, dst, t0, 1800, 0.02, 'square', 0.03, 1, 0, 0.0015),
  bite: (g, dst, t0) => {
    duckAmbience(g, t0, 0.22);
    toneOn(g.ac, dst, t0, 110, 0.18, 'sine', 0.45, 0.56, 0, 0.002);
    toneOn(g.ac, dst, t0, 880, 0.11, 'triangle', 0.14, 1.335, 0.015, 0.002);
  },
  hook: (g, dst, t0, rnd) => {
    noiseOn(g, dst, t0, 0.12, 3000, 0.25, 2, 0.7, 0, rnd, 'white', 'bandpass', 0.002);
    toneOn(g.ac, dst, t0, 220, 0.11, 'sawtooth', 0.12, 0.52, 0, 0.002);
  },
  snap: (g, dst, t0, rnd) => {
    duckAmbience(g, t0, 0.20);
    noiseOn(g, dst, t0, 0.09, 5200, 0.35, 4, 0.75, 0, rnd, 'white', 'bandpass', 0.001);
    toneOn(g.ac, dst, t0, 240, 0.14, 'triangle', 0.16, 0.5, 0.004, 0.002);
  },
  splash: (g, dst, t0, rnd) => {
    toneOn(g.ac, dst, t0, 120, 0.18, 'sine', 0.22, 0.55, 0, 0.004);
    noiseOn(g, dst, t0, 0.5, 900, 0.30, 0.8, 0.45, 0, rnd, 'pink', 'bandpass', 0.005);
  },
  surgeWindup: (g, dst, t0, rnd) => {
    riseToneOn(g.ac, dst, t0, 115, 165, 0.33, 0.78, 'triangle', 0.22, 0);
    riseNoiseOn(g, dst, t0, 950, 2400, 0.32, 0.80, 0.16, 2.6, 0.02, rnd, 'pink');
  },
  jumpWindup: (g, dst, t0, rnd) => {
    riseNoiseOn(g, dst, t0, 420, 1850, 0.38, 0.80, 0.22, 1.6, 0, rnd, 'pink');
    riseToneOn(g.ac, dst, t0, 280, 720, 0.34, 0.82, 'sine', 0.14, 0.04);
  },
  catch: (g, dst, t0) => { [523, 659, 784].forEach((f, i) => toneOn(g.ac, dst, t0, f, 0.24, 'triangle', 0.18, 1, i * 0.09, 0.006)); },
  lost: (g, dst, t0) => toneOn(g.ac, dst, t0, 300, 0.35, 'triangle', 0.18, 0.5, 0, 0.008),
  tick: (g, dst, t0) => toneOn(g.ac, dst, t0, 1200, 0.03, 'square', 0.05, 1, 0, 0.002),
  fanfare: (g, dst, t0, rnd) => {
    [392, 523, 659, 784, 1046].forEach((f, i) => toneOn(g.ac, dst, t0, f, 0.32, 'triangle', 0.2, 1, i * 0.12, 0.006));
    noiseOn(g, dst, t0, 1.2, 1800, 0.08, 0.5, 0.6, 0.5, rnd, 'pink', 'bandpass', 0.04);
  },
  cheer: (g, dst, t0, rnd) => noiseOn(g, dst, t0, 1.4, 1500, 0.14, 0.4, 0.8, 0, rnd, 'pink', 'bandpass', 0.05),
  warn: (g, dst, t0) => {
    duckAmbience(g, t0, 0.45);
    toneOn(g.ac, dst, t0, 700, 0.15, 'square', 0.1, 1, 0, 0.005);
    toneOn(g.ac, dst, t0, 700, 0.15, 'square', 0.1, 1, 0.25, 0.005);
  },
  siren: (g, dst, t0) => {
    duckAmbience(g, t0, 1.15);
    toneOn(g.ac, dst, t0, 500, 0.6, 'sawtooth', 0.08, 1.6, 0, 0.06);
    toneOn(g.ac, dst, t0, 800, 0.6, 'sawtooth', 0.08, 0.6, 0.6, 0.04);
  },
};

function busFor(g, name) {
  const b = CUE_BUS[name] || 'foley';
  return g.buses[b] || g.buses.foley;
}

const CUE_NAMES = Object.keys(CUE_BUILDERS);
export const sfx = Object.fromEntries(CUE_NAMES.map((name) => [name, (opt) => {
  const a = ctx(); if (!a || !graph) return;
  CUE_BUILDERS[name](graph, busFor(graph, name), a.currentTime, Math.random, opt);
}]));

// continuous drag buzz while fighting: pitch and level rise with tension
export function setDrag(tension, active) {
  const a = ctx(); if (!a || !graph) return;
  if (!active) { stopDrag(); return; }
  if (!drag) {
    const o = a.createOscillator(), g = a.createGain(), f = a.createBiquadFilter();
    o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.setValueAtTime(900, a.currentTime); g.gain.setValueAtTime(MUTE_GAIN, a.currentTime);
    o.connect(f); f.connect(g); g.connect(graph.buses.foley); o.start();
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
  const a = ctx(); if (!a || !graph || motor) return;
  const o = a.createOscillator(), g = a.createGain(), f = a.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(48, a.currentTime); f.type = 'lowpass'; f.frequency.setValueAtTime(400, a.currentTime); g.gain.setValueAtTime(MUTE_GAIN, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.05, a.currentTime + 0.3);
  o.connect(f); f.connect(g); g.connect(graph.buses.foley); o.start(); motor = { o, g };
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

function scheduleOfflineDrag(g, t0, dur, tension = 0.85) {
  const oc = g.ac;
  const o = oc.createOscillator(), gn = oc.createGain(), f = oc.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(60 + tension * 160, t0);
  f.type = 'lowpass'; f.frequency.setValueAtTime(900, t0);
  const lvl = tension > 0.6 ? 0.02 + (tension - 0.6) * 0.12 : 0.008;
  gn.gain.setValueAtTime(MUTE_GAIN, t0);
  gn.gain.linearRampToValueAtTime(lvl, t0 + 0.04);
  gn.gain.setValueAtTime(lvl, Math.max(t0 + 0.05, t0 + dur - 0.05));
  gn.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  o.connect(f); f.connect(gn); gn.connect(g.buses.foley);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function scheduleOfflineMotor(g, t0, dur) {
  const oc = g.ac;
  const o = oc.createOscillator(), gn = oc.createGain(), f = oc.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(48, t0);
  f.type = 'lowpass'; f.frequency.setValueAtTime(400, t0);
  gn.gain.setValueAtTime(MUTE_GAIN, t0);
  gn.gain.exponentialRampToValueAtTime(0.05, t0 + Math.min(0.3, dur * 0.4));
  gn.gain.setValueAtTime(0.05, Math.max(t0 + 0.31, t0 + dur - 0.06));
  gn.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  o.connect(f); f.connect(gn); gn.connect(g.buses.foley);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export async function audioRender(name, seconds = 2, wantWav = false, opt = {}) {
  const OC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  if (!OC || !name) return null;
  const raw = String(name);
  const cueName = raw.startsWith('cue:') ? raw.slice(4) : raw;
  const known = cueName === 'mix' || cueName === 'drag' || cueName === 'motor' || cueName === 'duckProbe' || !!CUE_BUILDERS[cueName];
  if (!known) return null;
  const rate = opt.rate || 44100;
  const secs = Math.max(0.25, Math.min(64, Number(seconds) || 2));
  const fv = typeof window !== 'undefined' && window.__FV ? window.__FV : null;
  const vol = opt.vol != null ? opt.vol : (fv && fv.vol != null ? fv.vol : AUDIO.vol);
  const ambVol = opt.ambVol != null ? opt.ambVol : (fv && fv.ambVol != null ? fv.ambVol : AUDIO.ambVol);
  const clampedVol = Math.max(0, Math.min(1, Number(vol)));
  const clampedAmb = Math.max(0, Math.min(1, Number(ambVol)));
  const rnd = seededPrng(opt.seed ?? 7);
  const oc = new OC(2, Math.ceil(rate * secs), rate);
  const offGraph = buildGraph(oc, clampedVol * MASTER_TRIM, clampedAmb, false);
  const t0 = 0.02;
  if (cueName === 'mix') {
    const list = Array.isArray(opt.cues) && opt.cues.length ? opt.cues : ['fanfare', 'cheer', 'bite', 'splash'];
    for (const n of list) {
      if (CUE_BUILDERS[n]) CUE_BUILDERS[n](offGraph, busFor(offGraph, n), t0, rnd, opt);
    }
    if (opt.drag !== false) scheduleOfflineDrag(offGraph, t0, Math.max(0.4, secs - 0.1), opt.tension ?? 0.95);
  } else if (cueName === 'duckProbe') {
    // Constant 500 Hz bed on ambienceBus with a -6 dB duck triggered at t=0.25s to verify sidechain attenuation
    const o = oc.createOscillator(), gn = oc.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(500, 0);
    gn.gain.setValueAtTime(0.3, 0);
    o.connect(gn); gn.connect(offGraph.buses.ambience);
    o.start(0); o.stop(secs);
    duckAmbience(offGraph, 0.25, 0.25, 0.015, 0.28);
  } else if (cueName === 'drag') {
    scheduleOfflineDrag(offGraph, t0, Math.max(0.2, secs - 0.06), opt.tension ?? 0.85);
  } else if (cueName === 'motor') {
    scheduleOfflineMotor(offGraph, t0, Math.max(0.2, secs - 0.06));
  } else {
    CUE_BUILDERS[cueName](offGraph, busFor(offGraph, cueName), t0, rnd, opt);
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
    built: { name: cueName, bus: CUE_BUS[cueName] || cueName, vol: clampedVol, ambVol: clampedAmb, rate, limiter: true, sharedBuffers: 3 },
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
