// WebAudio synthesis: 0-KB 5-bus DSP graph, world spatializer, stereo early-reflection glue, shared noise buffers, pre-fader limiter, and offline verification.
const MASTER_TRIM = 0.78;
const MUTE_GAIN = 0.0001;
const GAIN_TC = 0.015;
const FADE_CONT = 0.04;
const BG_RAMP = 0.025;
const NOISE_SEC = 3.0;
const LIMITER_CFG = Object.freeze({ threshold: -3.0, knee: 6.0, ratio: 12.0, attack: 0.002, release: 0.12 });
const BUS_NAMES = Object.freeze(['ambience', 'foley', 'cue', 'ui', 'stinger']);
const BUS_MAKEUP = Object.freeze({ ambience: 1.0, foley: 2.8, cue: 3.2, ui: 3.6, stinger: 2.4 });
const DUCK_GAIN = 0.5; // -6 dB sidechain duck on ambienceBus
const GLUE_WET_GAIN = 0.126; // -18 dB stereo early-reflection DelayNode + BiquadFilter glue on ALL devices
const CONVOLVER_IR_SEC = 0.42; // <= 0.45 s static pre-generated IR, desktop high tier only (CD-WF4-07)
const SPACE_PRESETS = Object.freeze({ open_lake: 0.10, weighin_pavilion: 0.18, dam_tailrace: 0.24 });
const SPATIAL_XOVER_HZ = 600;
const LR2_Q_DB = -6.0206; // 20*log10(0.5): phase-exact 2nd-order Linkwitz-Riley crossover in WebAudio
const BUTTERWORTH_Q_DB = -3.0103; // 20*log10(1/sqrt(2)): maximally flat Butterworth LPF/HPF in WebAudio
const HIGH_LPF_NEAR_HZ = 7200;
const HIGH_LPF_FAR_HZ = 1350;
const DIST_REF_FT = 110;
const SUBSURFACE_LPF_MAX_HZ = 900;
const BOAT_X = 0.5;
const BOAT_Y = 1.0;
const FT_PER_UNIT = 100;
const LAKE_OPENNESS = Object.freeze({ catherine: 0.50, hamilton: 0.65, degray: 0.85, ouachita: 1.00 });
const SPOT_OPENNESS = Object.freeze({
  open: 1.00, channel: 0.92, point: 0.88, island: 0.85, riprap: 0.80, brush: 0.72,
  grass: 0.68, tailrace: 0.65, flat: 0.62, docks: 0.55, ramp: 0.50, creek: 0.45, cove: 0.40,
});
const GEN_BOOST_LINEAR = Math.pow(10, 7 / 20); // +7.0 dB Carpenter Dam generation roar boost (W4-S5-01)
const WILDLIFE_MIN_S = 14;
const WILDLIFE_MAX_S = 30;
const THUNDER_MIN_S = 18;
const THUNDER_MAX_S = 30;
export const AUDIO_STATES = Object.freeze(['DOCKSIDE', 'LAKE_CALM', 'CLIMAX_FIGHT', 'PAVILION_RESOLUTION']);
const FIGHT_DUCK_GAIN = 0.5; // -6 dB sustained ambience duck on CLIMAX_FIGHT entry over 180 ms (W4-S5-03)
const FIGHT_DUCK_SEC = 0.18;
const FIGHT_RECOVER_SEC = 0.50;
const AMB_LPF_OPEN_HZ = 4800;
const AMB_LPF_FIGHT_HZ = 3200;

let ac = null, master = null, graph = null, drag = null, motor = null;
let lastGainTarget = null, gainWrites = 0, bufferAllocs = 0, duckCount = 0;
let audioTier = 'low', spacePreset = 'open_lake', convolverSwaps = 0;
let audioState = 'DOCKSIDE';
let stateInfo = { state: 'DOCKSIDE', prevState: null, crossfadeMs: 600, fightDucked: false, fightDuckTarget: 1.0, ambLpfTarget: AMB_LPF_OPEN_HZ, transitions: 0 };
let spatialStats = { cueCount: 0, lastCue: null, lastPan: 0, lastDFt: 0, lastLowGain: 1, lastHighGain: 1, lastHighLpfHz: HIGH_LPF_NEAR_HZ, lastSubLpfHz: null };
let reelClicks = 0, lastReelPitch = 1, lastReelGain = 1;
let motorMph = 50, motorTargetHz = 88;
let dragStats = { pawlCount: 0, pawlQ: 7.0, pawlHz: 0, dangerCount: 0, slackCount: 0, spoolTickCount: 0, lineSingHz: 0, pan: 0 };
let stingerInfo = { synthesis: 'karplus_strong_modal', lastCatchTier: null, lastCatchVoicing: -1, lastFanfareTier: null, lastFanfareVoicing: -1, lastLostVoicing: -1 };
let lastUiCue = null, lastCue = null;
const uiCueCounts = {};
const cueCounts = {};
let suspended = false, suspendTimer = 0;
const ambientNodes = new Set();
let ambRig = { water: null, weather: null, venue: null };
let ambEnv = { mode: 'dockside', lake: 'catherine', spotType: 'ramp', sky: 'clear', wind: 4, gen: false, month: 5, clock: 600, sun: { rise: 365, set: 1210 }, eagleAtSpot: false, allowWildlife: false };
let ambStats = { active: false, mode: 'dockside', lake: 'catherine', spotType: 'ramp', sky: 'clear', wind: 4, gen: false, waterGain: 0, weatherGain: 0, venueKind: null, venueGain: 0, tailraceGain: 0, pavilionGain: 0, wildlifeCount: 0, wildlifeChecks: 0, lastWildlife: null, wildlifeCd: 18, thunderCount: 0, thunderCd: 22 };
const ambRnd = seededPrng(4051);
export const AUDIO = { on: true, vol: 0.5, ambVol: 0.55 };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const jit = (rnd, pct) => 1 + (rnd() * 2 - 1) * pct;
const motorHzForMph = (mph = 50) => (mph >= 70 ? 108 : mph >= 60 ? 98 : 88);
const isMobileViewport = () => (typeof window !== 'undefined')
  && (Math.min(window.innerWidth || 1280, window.innerHeight || 800) < 600
    || (typeof navigator !== 'undefined' && /Mobi|Android/i.test(navigator.userAgent || '')));

export function computeSpatialParams(opt = {}) {
  const o = opt && typeof opt === 'object' ? opt : {};
  let x = 0.5;
  if (typeof o.x === 'number' && Number.isFinite(o.x)) x = o.x;
  else if (typeof o.x1 === 'number' && Number.isFinite(o.x1)) x = o.x1;
  else if (typeof o.nextHeading === 'number' && Number.isFinite(o.nextHeading)) x = clamp(0.5 + o.nextHeading * 0.5, 0, 1);
  else if (typeof o.heading === 'number' && Number.isFinite(o.heading)) x = clamp(0.5 + o.heading * 0.5, 0, 1);

  let dFt = 0;
  if (typeof o.dFt === 'number' && Number.isFinite(o.dFt)) dFt = Math.max(0, o.dFt);
  else if (typeof o.dist === 'number' && Number.isFinite(o.dist)) dFt = Math.max(0, o.dist);
  else if (typeof o.y === 'number' && Number.isFinite(o.y)) dFt = Math.hypot(x - BOAT_X, o.y - BOAT_Y) * FT_PER_UNIT;
  else if (typeof o.y1 === 'number' && Number.isFinite(o.y1)) dFt = Math.hypot(x - BOAT_X, o.y1 - BOAT_Y) * FT_PER_UNIT;

  const rawDepth = typeof o.depth === 'number' && Number.isFinite(o.depth) ? Math.max(0, o.depth) : 0;
  const subsurface = !!(o.subsurface || (rawDepth > 0.5 && o.kind !== 'top'));

  const pan = clamp((x - 0.5) * 1.4, -0.75, 0.75);
  const lowGain = 1 / (1 + 0.006 * dFt);
  const highGain = 1 / (1 + 0.018 * dFt);
  const highLpfHz = lerp(HIGH_LPF_NEAR_HZ, HIGH_LPF_FAR_HZ, clamp(dFt / DIST_REF_FT, 0, 1));
  const subLpfHz = subsurface ? clamp(SUBSURFACE_LPF_MAX_HZ - Math.max(0, rawDepth - 1) * 20, 320, SUBSURFACE_LPF_MAX_HZ) : null;

  return { x, dFt, depth: rawDepth, subsurface, pan, lowGain, highGain, highLpfHz, subLpfHz };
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

// Pre-generate ONE static short (0.42 s <= 0.45 s) stereo IR buffer for desktop high tier ONLY (CD-WF4-07).
function createStaticIrBuffer(a, isLive = false) {
  const rate = a.sampleRate || 44100;
  const len = Math.max(1024, Math.round(rate * CONVOLVER_IR_SEC));
  const buf = a.createBuffer(2, len, rate);
  if (isLive) bufferAllocs++;
  const rnd = seededPrng(909);
  const preDelay = Math.round(rate * 0.012);
  const fadeIn = Math.round(rate * 0.014);
  const decayTau = 0.115;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    const chOffset = ch === 0 ? 0 : Math.round(rate * 0.004);
    for (let i = 0; i < len; i++) {
      const n = i - preDelay - chOffset;
      if (n < 0) { d[i] = 0; continue; }
      const t = n / rate;
      const w = rnd() * 2 - 1;
      lp = lp * 0.72 + w * 0.28;
      const atk = n < fadeIn ? n / fadeIn : 1;
      const env = Math.exp(-t / decayTau);
      const tailFade = i > len - 512 ? (len - i) / 512 : 1;
      d[i] = lp * atk * env * tailFade;
    }
  }
  return buf;
}

// Build identical 5-bus EQ + priority sidechain ducking + stereo early-reflection glue (-18 dB wet on all tiers) +
// optional static 0.42 s desktop-high ConvolverNode + masterHPF/HighShelf + pre-fader limiter -> masterGain chain
// for both live AudioContext and OfflineAudioContext.
// IMPORTANT: masterGain MUST be the very first a.createGain() call so a11y.test.mjs spy wraps it cleanly.
function buildGraph(a, initMasterGain, initAmbVol, isLive = false, opts = {}) {
  const now = a.currentTime || 0;
  const tier = opts.tier === 'high' ? 'high' : 'low';
  const spaceKey = SPACE_PRESETS[opts.space] != null ? opts.space : spacePreset;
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

  // 1. ambienceBus: HPF 90 Hz -> Peaking -3 dB @ 380 Hz (Q 1.1) -> LPF 4800 Hz -> ambienceGain -> fightDuckGain -> duckGain -> masterSum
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
  ambLpf.frequency.setValueAtTime(AMB_LPF_OPEN_HZ, now);
  ambLpf.Q.setValueAtTime(0.707, now);
  const ambGain = a.createGain();
  ambGain.gain.setValueAtTime(Math.max(MUTE_GAIN, initAmbVol), now);
  const fightDuckGain = a.createGain();
  fightDuckGain.gain.setValueAtTime(1.0, now);
  const duckGain = a.createGain();
  duckGain.gain.setValueAtTime(1.0, now);
  ambHpf.connect(ambDip);
  ambDip.connect(ambLpf);
  ambLpf.connect(ambGain);
  ambGain.connect(fightDuckGain);
  fightDuckGain.connect(duckGain);
  duckGain.connect(masterSum);

  // 2. foleyBus: HPF 120 Hz -> foleyGain -> masterSum
  const foleyHpf = a.createBiquadFilter();
  foleyHpf.type = 'highpass';
  foleyHpf.frequency.setValueAtTime(120, now);
  foleyHpf.Q.setValueAtTime(0.707, now);
  const foleyGain = a.createGain();
  foleyGain.gain.setValueAtTime(BUS_MAKEUP.foley, now);
  foleyHpf.connect(foleyGain);
  foleyGain.connect(masterSum);

  // 3. cueBus: HPF 100 Hz -> cueGain -> masterSum (ducks ambienceBus -6 dB on urgent cues)
  const cueHpf = a.createBiquadFilter();
  cueHpf.type = 'highpass';
  cueHpf.frequency.setValueAtTime(100, now);
  cueHpf.Q.setValueAtTime(0.707, now);
  const cueGain = a.createGain();
  cueGain.gain.setValueAtTime(BUS_MAKEUP.cue, now);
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
  uiGain.gain.setValueAtTime(BUS_MAKEUP.ui, now);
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
  stingGain.gain.setValueAtTime(BUS_MAKEUP.stinger, now);
  stingShelf.connect(stingLpf);
  stingLpf.connect(stingGain);
  stingGain.connect(masterSum);

  // 6. Zero-pop lightweight stereo early-reflection DelayNode + BiquadFilter glue bus (-18 dB wet) on ALL devices.
  const glueIn = a.createGain();
  glueIn.gain.setValueAtTime(1.0, now);
  const glueHpf = a.createBiquadFilter();
  glueHpf.type = 'highpass';
  glueHpf.frequency.setValueAtTime(380, now);
  glueHpf.Q.setValueAtTime(BUTTERWORTH_Q_DB, now);
  glueIn.connect(glueHpf);

  const delayL = a.createDelay(0.2);
  delayL.delayTime.setValueAtTime(0.023, now);
  const lpfL = a.createBiquadFilter();
  lpfL.type = 'lowpass';
  lpfL.frequency.setValueAtTime(3200, now);
  lpfL.Q.setValueAtTime(BUTTERWORTH_Q_DB, now);

  const delayR = a.createDelay(0.2);
  delayR.delayTime.setValueAtTime(0.037, now);
  const lpfR = a.createBiquadFilter();
  lpfR.type = 'lowpass';
  lpfR.frequency.setValueAtTime(2650, now);
  lpfR.Q.setValueAtTime(BUTTERWORTH_Q_DB, now);

  const fbLR = a.createGain();
  fbLR.gain.setValueAtTime(0.12, now);
  const fbRL = a.createGain();
  fbRL.gain.setValueAtTime(0.12, now);

  const glueWet = a.createGain();
  glueWet.gain.setValueAtTime(opts.glue === false ? MUTE_GAIN : GLUE_WET_GAIN, now);

  glueHpf.connect(delayL); delayL.connect(lpfL);
  glueHpf.connect(delayR); delayR.connect(lpfR);
  lpfL.connect(fbLR); fbLR.connect(delayR);
  lpfR.connect(fbRL); fbRL.connect(delayL);

  if (typeof a.createStereoPanner === 'function') {
    const panL = a.createStereoPanner();
    panL.pan.setValueAtTime(-0.70, now);
    const panR = a.createStereoPanner();
    panR.pan.setValueAtTime(0.70, now);
    lpfL.connect(panL); panL.connect(glueWet);
    lpfR.connect(panR); panR.connect(glueWet);
  } else {
    lpfL.connect(glueWet);
    lpfR.connect(glueWet);
  }
  glueWet.connect(masterSum);

  // Feed world foley, cue, and stinger buses into stereo early-reflection glue (uiBus stays near-dry; ambienceBus stays dry for exact sidechain ceiling).
  foleyGain.connect(glueIn);
  cueGain.connect(glueIn);
  stingGain.connect(glueIn);

  // 7. Optional ONE static short (0.42 s <= 0.45 s) pre-generated ConvolverNode on desktop high tier ONLY (zero live buffer swaps, CD-WF4-07).
  let convolver = null, convSend = null;
  const convWet = tier === 'high' ? SPACE_PRESETS[spaceKey] : 0;
  if (tier === 'high' && typeof a.createConvolver === 'function') {
    convolver = a.createConvolver();
    convolver.normalize = true;
    convolver.buffer = createStaticIrBuffer(a, isLive);
    convSend = a.createGain();
    convSend.gain.setValueAtTime(convWet, now);
    const convHpf = a.createBiquadFilter();
    convHpf.type = 'highpass';
    convHpf.frequency.setValueAtTime(420, now);
    convHpf.Q.setValueAtTime(BUTTERWORTH_Q_DB, now);
    const convLpf = a.createBiquadFilter();
    convLpf.type = 'lowpass';
    convLpf.frequency.setValueAtTime(3600, now);
    convLpf.Q.setValueAtTime(BUTTERWORTH_Q_DB, now);
    convSend.connect(convHpf);
    convHpf.connect(convolver);
    convolver.connect(convLpf);
    convLpf.connect(masterSum);
    foleyGain.connect(convSend);
    cueGain.connect(convSend);
    stingGain.connect(convSend);
  }

  const noise = createNoiseBuffers(a, isLive);

  return {
    ac: a,
    isLive,
    tier,
    space: spaceKey,
    masterGain,
    shaper,
    limiter,
    masterShelf,
    masterHpf,
    masterSum,
    ambLpf,
    ambGain,
    fightDuckGain,
    duckGain,
    foleyGain,
    cueGain,
    uiGain,
    stingGain,
    glueIn,
    glueWet,
    delayL,
    delayR,
    convolver,
    convSend,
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
    try {
      if (node.stop) node.stop();
      else if (node.o) node.o.stop();
      if (node.nodes) for (const n of node.nodes) try { n.stop(); } catch (e) { /* ignore */ }
    } catch (e) { /* already stopped */ }
    return;
  }
  const now = ac.currentTime;
  try {
    const gains = node.gains || (node.g ? [node.g] : []);
    for (const gn of gains) {
      if (!gn || !gn.gain) continue;
      const g = gn.gain;
      const cur = Math.max(MUTE_GAIN, g.value || MUTE_GAIN);
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now);
      else g.cancelScheduledValues(now);
      g.setValueAtTime(cur, now);
      g.exponentialRampToValueAtTime(MUTE_GAIN, now + fadeSec);
    }
    const stopAt = now + fadeSec + 0.005;
    if (node.stop) node.stop(stopAt);
    else if (node.o) node.o.stop(stopAt);
    if (node.nodes) for (const n of node.nodes) try { n.stop(stopAt); } catch (e) { /* already stopped */ }
  } catch (e) { /* already stopped */ }
}

function stopAmbient(fadeSec = FADE_CONT) {
  ambRig = { water: null, weather: null, venue: null };
  ambStats.active = false;
  ambStats.waterGain = 0;
  ambStats.weatherGain = 0;
  ambStats.venueKind = null;
  ambStats.venueGain = 0;
  ambStats.tailraceGain = 0;
  ambStats.pavilionGain = 0;
  if (!ambientNodes.size) return;
  for (const node of ambientNodes) fadeAndStop(node, fadeSec);
  ambientNodes.clear();
}

function rampParam(param, value, now, tc = 0.08) {
  try {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
    else param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, Math.max(0.01, tc));
  } catch (e) { /* ignore */ }
}

// Compute procedural ambient bed targets for W4-S5-01 (strictly <= 3 continuous ambient voices, <= -20 dBFS pre-duck @ vol=0.5/ambVol=0.55).
function computeAmbienceProfile(env = {}) {
  const mode = env.mode || 'dockside';
  const lake = env.lake || 'catherine';
  const spotType = env.spotType || 'ramp';
  const sky = env.sky || 'clear';
  const wind = clamp(Number.isFinite(env.wind) ? env.wind : 4, 0, 14);
  const gen = !!env.gen;
  const openness = clamp((LAKE_OPENNESS[lake] ?? 0.65) * 0.6 + (SPOT_OPENNESS[spotType] ?? 0.6) * 0.4, 0.35, 1.0);
  const windNorm = wind / 14;

  if (mode === 'dockside') {
    return {
      mode, lake, spotType, sky, wind, gen: false, openness,
      water: { gain: 0.78, freq: 390, q: 1.2, lfoHz: 0.21, lfoDepth: 95 },
      weather: { gain: 0.46, type: 'bandpass', freq: 540, q: 1.5, lfoHz: 0.12, lfoDepth: 85 },
      venue: null,
    };
  }
  if (mode === 'pavilion') {
    return {
      mode, lake, spotType, sky, wind, gen: false, openness,
      water: { gain: 0.56, freq: 360, q: 1.25, lfoHz: 0.20, lfoDepth: 80 },
      weather: null,
      venue: { kind: 'pavilion', gain: 1.95, f1: 340, f2: 880, lpf: 2150, lfoHz: 0.22, lfoDepth: 55 },
    };
  }

  // Lake soundscape (map or fishing spot): water lap + weather layer + optional tailrace/creek roar
  const isTail = spotType === 'tailrace';
  const isCreek = spotType === 'creek';
  const isRiprap = spotType === 'riprap';
  const tailGen = isTail && gen;
  const trim = isTail ? (tailGen ? 0.56 : 0.68) : 1.0;

  const waterGain = lerp(0.40, 0.84, clamp(windNorm * 0.65 + openness * 0.35, 0, 1)) * trim;
  const waterFreq = lerp(350, 690, clamp(windNorm * 0.6 + openness * 0.4, 0, 1));
  const waterLfoHz = lerp(0.20, 0.34, windNorm);
  const waterLfoDepth = lerp(95, 200, windNorm);

  let weather;
  if (sky === 'snow') {
    weather = { gain: 0.20 * trim, type: 'lowpass', freq: 480, q: 0.7, lfoHz: 0.11, lfoDepth: 65 };
  } else if (sky === 'rain') {
    weather = { gain: 0.58 * trim, type: 'bandpass', freq: 1850, q: 0.75, lfoHz: 0.16, lfoDepth: 210 };
  } else if (sky === 'storm') {
    weather = { gain: 0.64 * trim, type: 'bandpass', freq: 2050, q: 0.68, lfoHz: 0.19, lfoDepth: 260 };
  } else {
    weather = { gain: lerp(0.32, 0.78, windNorm) * trim, type: 'bandpass', freq: lerp(460, 880, windNorm), q: 1.45, lfoHz: lerp(0.11, 0.17, windNorm), lfoDepth: lerp(85, 165, windNorm) };
  }

  let venue = null;
  if (env.inSpot || env.forceVenue) {
    if (isTail) {
      const baseTail = 0.34;
      venue = {
        kind: 'tailrace',
        gain: tailGen ? baseTail * GEN_BOOST_LINEAR : baseTail,
        freq: tailGen ? 410 : 285,
        q: tailGen ? 0.72 : 0.85,
        lfoHz: tailGen ? 0.31 : 0.24,
        lfoDepth: tailGen ? 68 : 42,
      };
    } else if (isCreek) {
      venue = { kind: 'tailrace', gain: 0.34, freq: 510, q: 1.0, lfoHz: 0.26, lfoDepth: 60 };
    } else if (isRiprap) {
      venue = { kind: 'tailrace', gain: 0.24, freq: 245, q: 0.9, lfoHz: 0.20, lfoDepth: 32 };
    }
  }

  return {
    mode, lake, spotType, sky, wind, gen: tailGen, openness,
    water: { gain: waterGain, freq: waterFreq, q: 1.15, lfoHz: waterLfoHz, lfoDepth: waterLfoDepth },
    weather,
    venue,
  };
}

function createNoiseBedVoice(g, color, filtCfg, initGain, now, offset, dur = null) {
  const a = g.ac;
  const src = a.createBufferSource();
  src.buffer = g.noise[color] || g.noise.pink;
  src.loop = true;
  const filt = a.createBiquadFilter();
  filt.type = filtCfg.type || 'bandpass';
  filt.frequency.setValueAtTime(Math.max(40, filtCfg.freq), now);
  filt.Q.setValueAtTime(filtCfg.q || 1.0, now);
  const lfo = a.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(filtCfg.lfoHz || 0.2, now);
  const lfoG = a.createGain();
  lfoG.gain.setValueAtTime(filtCfg.lfoDepth || 80, now);
  lfo.connect(lfoG);
  lfoG.connect(filt.frequency);
  const gn = a.createGain();
  gn.gain.setValueAtTime(Math.max(MUTE_GAIN, initGain), now);
  src.connect(filt);
  filt.connect(gn);
  gn.connect(g.buses.ambience);
  if (dur != null) {
    src.start(now, offset % NOISE_SEC, dur + 0.04);
    lfo.start(now);
    lfo.stop(now + dur + 0.04);
  } else {
    src.start(now, offset % NOISE_SEC);
    lfo.start(now);
  }
  return { src, filt, lfo, lfoG, g: gn, gains: [gn], nodes: [src, lfo] };
}

function createPavilionBedVoice(g, cfg, initGain, now, offset, dur = null) {
  const a = g.ac;
  const src = a.createBufferSource();
  src.buffer = g.noise.pink;
  src.loop = true;
  const f1 = a.createBiquadFilter();
  f1.type = 'bandpass'; f1.frequency.setValueAtTime(cfg.f1 || 340, now); f1.Q.setValueAtTime(3.0, now);
  const f2 = a.createBiquadFilter();
  f2.type = 'bandpass'; f2.frequency.setValueAtTime(cfg.f2 || 880, now); f2.Q.setValueAtTime(3.6, now);
  const lpf = a.createBiquadFilter();
  lpf.type = 'lowpass'; lpf.frequency.setValueAtTime(cfg.lpf || 2150, now); lpf.Q.setValueAtTime(0.707, now);
  const lfo = a.createOscillator();
  lfo.type = 'sine'; lfo.frequency.setValueAtTime(cfg.lfoHz || 0.22, now);
  const lfoG = a.createGain();
  lfoG.gain.setValueAtTime(cfg.lfoDepth || 55, now);
  lfo.connect(lfoG); lfoG.connect(f2.frequency);
  const gn = a.createGain();
  gn.gain.setValueAtTime(Math.max(MUTE_GAIN, initGain), now);
  const g1 = a.createGain(); g1.gain.setValueAtTime(0.62, now);
  const g2 = a.createGain(); g2.gain.setValueAtTime(0.48, now);
  src.connect(f1); f1.connect(g1); g1.connect(lpf);
  src.connect(f2); f2.connect(g2); g2.connect(lpf);
  lpf.connect(gn); gn.connect(g.buses.ambience);
  if (dur != null) {
    src.start(now, offset % NOISE_SEC, dur + 0.04);
    lfo.start(now);
    lfo.stop(now + dur + 0.04);
  } else {
    src.start(now, offset % NOISE_SEC);
    lfo.start(now);
  }
  return { kind: 'pavilion', src, f1, f2, lpf, lfo, lfoG, g: gn, gains: [gn], nodes: [src, lfo] };
}

// Sparse Garland County seasonal wildlife accents (zero northern-lake loons per CD-WF4-06) + storm muffled thunder.
function buildWildlifeBird(g, dst, t0, rnd) {
  const a = g.ac;
  const j = jit(rnd, 0.06);
  let out = dst;
  if (typeof a.createStereoPanner === 'function') {
    const p = a.createStereoPanner();
    p.pan.setValueAtTime((rnd() * 2 - 1) * 0.65, t0);
    p.connect(dst);
    out = p;
  }
  // Arkansas cardinal / wren warm melodic 3-note morning phrase
  const notes = [
    [2750 * j, 0.11, 1.24, 0],
    [3350 * j, 0.13, 0.78, 0.14],
    [2550 * j, 0.16, 0.88, 0.30],
  ];
  for (const [f, d, sl, dly] of notes) {
    toneOn(a, out, t0, f, d, 'sine', 0.095, sl, dly, 0.012);
    toneOn(a, out, t0, f * 0.5, d * 0.8, 'sine', 0.025, sl, dly, 0.015);
  }
}

function buildWildlifeInsect(g, dst, t0, rnd) {
  const a = g.ac;
  const j = jit(rnd, 0.04);
  let out = dst;
  if (typeof a.createStereoPanner === 'function') {
    const p = a.createStereoPanner();
    p.pan.setValueAtTime((rnd() * 2 - 1) * 0.6, t0);
    p.connect(dst);
    out = p;
  }
  // Summer dusk Garland County cricket / cicada rhythmic soft trill (3 pulses)
  for (let i = 0; i < 3; i++) {
    const dly = i * 0.24;
    noiseOn(g, out, t0, 0.15, 4150 * j, 0.09, 8.0, 1.0, dly, rnd, 'pink', 'bandpass', 0.025);
    toneOn(a, out, t0, 4280 * j, 0.14, 'sine', 0.032, 0.99, dly, 0.025);
  }
}

function buildWildlifeEagle(g, dst, t0, rnd) {
  const a = g.ac;
  const j = jit(rnd, 0.05);
  let out = dst;
  if (typeof a.createStereoPanner === 'function') {
    const p = a.createStereoPanner();
    p.pan.setValueAtTime((rnd() * 2 - 1) * 0.65, t0);
    p.connect(dst);
    out = p;
  }
  // Distant winter bald eagle chirp across Ouachita/DeGray
  const car = a.createOscillator(), mod = a.createOscillator(), modG = a.createGain(), gn = a.createGain();
  car.type = 'sine';
  car.frequency.setValueAtTime(2950 * j, t0);
  car.frequency.exponentialRampToValueAtTime(2080 * j, t0 + 0.42);
  mod.type = 'sine';
  mod.frequency.setValueAtTime(22 * j, t0);
  modG.gain.setValueAtTime(80, t0);
  mod.connect(modG); modG.connect(car.frequency);
  applyAdsr(gn.gain, t0, 0.10, 0.035, 0.18, 0.25, 0.22);
  car.connect(gn); gn.connect(out);
  car.start(t0); mod.start(t0);
  car.stop(t0 + 0.48); mod.stop(t0 + 0.48);
}

function buildThunderRoll(g, dst, t0, rnd) {
  const j = jit(rnd, 0.08);
  // Muffled distant Ouachita mountain thunder roll (low-passed brown noise, 2.2 s swell & decay)
  noiseOn(g, dst, t0, 2.2, 135 * j, 0.24, 0.8, 0.58, 0, rnd, 'brown', 'lowpass', 0.35);
  noiseOn(g, dst, t0, 1.6, 175 * j, 0.12, 1.1, 0.62, 0.42, rnd, 'brown', 'bandpass', 0.28);
}

function pickWildlifeKind(env) {
  const m = env.month || 5;
  const clk = env.clock != null ? env.clock : 600;
  const sun = env.sun || { rise: 365, set: 1210 };
  const sky = env.sky || 'clear';
  if ((m === 12 || m <= 2) && (env.eagleAtSpot || env.lake === 'ouachita' || env.lake === 'degray')) return 'wildlifeEagle';
  if (m >= 5 && m <= 9 && clk >= sun.set - 90 && sky !== 'storm') return 'wildlifeInsect';
  // songbirds sing from the dawn chorus (30 min before sunrise) until sunset, never after dark or before dawn
  const daylight = clk >= sun.rise - 30 && clk <= sun.set;
  if (!daylight) return null;
  if ((clk <= sun.rise + 150 || (m >= 3 && m <= 6 && clk < 11 * 60)) && sky !== 'storm' && sky !== 'snow') return 'wildlifeBird';
  if (sky !== 'storm' && sky !== 'snow') return 'wildlifeBird';
  return null;
}

export function updateAmbience(env = {}, fadeSec = 0.70) {
  ambEnv = { ...ambEnv, ...env };
  const prof = computeAmbienceProfile(ambEnv);
  ambStats.mode = prof.mode;
  ambStats.lake = prof.lake;
  ambStats.spotType = prof.spotType;
  ambStats.sky = prof.sky;
  ambStats.wind = prof.wind;
  ambStats.gen = prof.gen;

  if (!ac || !graph || !AUDIO.on || suspended) {
    ambStats.active = false;
    ambStats.waterGain = 0;
    ambStats.weatherGain = 0;
    ambStats.venueKind = null;
    ambStats.venueGain = 0;
    ambStats.tailraceGain = 0;
    ambStats.pavilionGain = 0;
    return prof;
  }

  const now = ac.currentTime;
  const tc = clamp(fadeSec / 3, 0.04, 0.35);

  // Voice 1: Lake water lap (always active while ambience runs)
  if (!ambRig.water) {
    const v = createNoiseBedVoice(graph, 'pink', prof.water, MUTE_GAIN, now, 0.15);
    ambRig.water = v;
    ambientNodes.add(v);
  }
  rampParam(ambRig.water.filt.frequency, prof.water.freq, now, tc);
  rampParam(ambRig.water.filt.Q, prof.water.q, now, tc);
  rampParam(ambRig.water.lfo.frequency, prof.water.lfoHz, now, tc);
  rampParam(ambRig.water.lfoG.gain, prof.water.lfoDepth, now, tc);
  rampParam(ambRig.water.g.gain, Math.max(MUTE_GAIN, prof.water.gain), now, tc);

  // Voice 2: Weather layer (pine wind / rain / storm / snow; faded out & stopped in pavilion mode)
  if (prof.weather) {
    if (!ambRig.weather) {
      const v = createNoiseBedVoice(graph, 'pink', prof.weather, MUTE_GAIN, now, 1.15);
      ambRig.weather = v;
      ambientNodes.add(v);
    }
    if (ambRig.weather.filt.type !== prof.weather.type) ambRig.weather.filt.type = prof.weather.type;
    rampParam(ambRig.weather.filt.frequency, prof.weather.freq, now, tc);
    rampParam(ambRig.weather.filt.Q, prof.weather.q, now, tc);
    rampParam(ambRig.weather.lfo.frequency, prof.weather.lfoHz, now, tc);
    rampParam(ambRig.weather.lfoG.gain, prof.weather.lfoDepth, now, tc);
    rampParam(ambRig.weather.g.gain, Math.max(MUTE_GAIN, prof.weather.gain), now, tc);
  } else if (ambRig.weather) {
    const oldW = ambRig.weather;
    ambRig.weather = null;
    ambientNodes.delete(oldW);
    fadeAndStop(oldW, Math.max(FADE_CONT, Math.min(fadeSec, 0.6)));
  }

  // Voice 3: Venue bed (tailrace/creek rushing roar OR dusk pavilion murmur, strictly mutually exclusive so <= 3 ambient voices)
  const wantVenueKind = prof.venue ? prof.venue.kind : null;
  if (ambRig.venue && ambRig.venue.kind !== wantVenueKind) {
    const oldV = ambRig.venue;
    ambRig.venue = null;
    ambientNodes.delete(oldV);
    fadeAndStop(oldV, Math.max(FADE_CONT, Math.min(fadeSec, 0.35)));
  }
  if (prof.venue) {
    if (!ambRig.venue) {
      const v = prof.venue.kind === 'pavilion'
        ? createPavilionBedVoice(graph, prof.venue, MUTE_GAIN, now, 0.65)
        : Object.assign(createNoiseBedVoice(graph, 'brown', prof.venue, MUTE_GAIN, now, 0.45), { kind: 'tailrace' });
      ambRig.venue = v;
      ambientNodes.add(v);
    }
    if (prof.venue.kind === 'tailrace') {
      rampParam(ambRig.venue.filt.frequency, prof.venue.freq, now, tc);
      rampParam(ambRig.venue.filt.Q, prof.venue.q, now, tc);
      rampParam(ambRig.venue.lfo.frequency, prof.venue.lfoHz, now, tc);
      rampParam(ambRig.venue.lfoG.gain, prof.venue.lfoDepth, now, tc);
    }
    rampParam(ambRig.venue.g.gain, Math.max(MUTE_GAIN, prof.venue.gain), now, tc);
  }

  ambStats.active = ambientNodes.size > 0;
  ambStats.waterGain = +prof.water.gain.toFixed(4);
  ambStats.weatherGain = prof.weather ? +prof.weather.gain.toFixed(4) : 0;
  ambStats.venueKind = wantVenueKind;
  ambStats.venueGain = prof.venue ? +prof.venue.gain.toFixed(4) : 0;
  ambStats.tailraceGain = wantVenueKind === 'tailrace' ? +prof.venue.gain.toFixed(4) : 0;
  ambStats.pavilionGain = wantVenueKind === 'pavilion' ? +prof.venue.gain.toFixed(4) : 0;
  return prof;
}

export function stepAmbience(dt) {
  if (!ac || !graph || !AUDIO.on || suspended || !ambStats.active || !dt || dt <= 0) return;
  const now = ac.currentTime;
  if (ambEnv.allowWildlife) {
    ambStats.wildlifeCd -= dt;
    if (ambStats.wildlifeCd <= 0) {
      ambStats.wildlifeCd = WILDLIFE_MIN_S + ambRnd() * (WILDLIFE_MAX_S - WILDLIFE_MIN_S);
      const kind = pickWildlifeKind(ambEnv);
      ambStats.wildlifeChecks++;
      if (kind === 'wildlifeEagle') buildWildlifeEagle(graph, graph.buses.ambience, now, ambRnd);
      else if (kind === 'wildlifeInsect') buildWildlifeInsect(graph, graph.buses.ambience, now, ambRnd);
      else if (kind === 'wildlifeBird') buildWildlifeBird(graph, graph.buses.ambience, now, ambRnd);
      if (kind) {
        ambStats.wildlifeCount++;
        ambStats.lastWildlife = kind;
      }
    }
  }
  if (ambEnv.mode === 'lake' && ambEnv.sky === 'storm') {
    ambStats.thunderCd -= dt;
    if (ambStats.thunderCd <= 0) {
      ambStats.thunderCd = THUNDER_MIN_S + ambRnd() * (THUNDER_MAX_S - THUNDER_MIN_S);
      buildThunderRoll(graph, graph.buses.ambience, now, ambRnd);
      ambStats.thunderCount++;
    }
  }
}

function applyFightDuck(g, ducked, now, durSec) {
  if (!g || !g.fightDuckGain) return;
  const tc = Math.max(0.015, durSec / 3);
  const gTarget = ducked ? FIGHT_DUCK_GAIN : 1.0;
  const lpfTarget = ducked ? AMB_LPF_FIGHT_HZ : AMB_LPF_OPEN_HZ;
  rampParam(g.fightDuckGain.gain, gTarget, now, tc);
  if (g.ambLpf) rampParam(g.ambLpf.frequency, lpfTarget, now, tc);
}

// Lean 4-state adaptive soundscape controller (W4-S5-03 / WF-4 §4.D):
// DOCKSIDE -> LAKE_CALM -> CLIMAX_FIGHT (-6 dB over 180 ms, wildlife paused) -> PAVILION_RESOLUTION (+6 dB 500 ms / 800 ms pavilion crossfade).
export function setAudioState(nextState, env = {}) {
  const valid = AUDIO_STATES.includes(nextState) ? nextState : 'DOCKSIDE';
  const prev = audioState;
  const changed = prev !== valid;
  let crossfadeSec = 0.70;
  if (valid === 'DOCKSIDE') {
    crossfadeSec = prev === 'DOCKSIDE' ? 0.60 : 0.70;
  } else if (valid === 'LAKE_CALM') {
    crossfadeSec = prev === 'CLIMAX_FIGHT' ? FIGHT_RECOVER_SEC : 0.70;
  } else if (valid === 'CLIMAX_FIGHT') {
    crossfadeSec = FIGHT_DUCK_SEC;
  } else if (valid === 'PAVILION_RESOLUTION') {
    crossfadeSec = env.mode === 'pavilion' ? 0.80 : FIGHT_RECOVER_SEC;
  }

  const mode = valid === 'DOCKSIDE'
    ? 'dockside'
    : valid === 'PAVILION_RESOLUTION'
      ? (env.mode === 'lake' ? 'lake' : 'pavilion')
      : 'lake';
  const fightDucked = valid === 'CLIMAX_FIGHT';
  const allowWildlife = valid === 'LAKE_CALM';

  audioState = valid;
  if (changed) stateInfo.transitions++;
  stateInfo.prevState = changed ? prev : stateInfo.prevState;
  stateInfo.state = valid;
  stateInfo.crossfadeMs = Math.round(crossfadeSec * 1000);
  stateInfo.fightDucked = fightDucked;
  stateInfo.fightDuckTarget = fightDucked ? FIGHT_DUCK_GAIN : 1.0;
  stateInfo.ambLpfTarget = fightDucked ? AMB_LPF_FIGHT_HZ : AMB_LPF_OPEN_HZ;

  const prof = updateAmbience({ ...env, mode, allowWildlife }, crossfadeSec);
  if (ac && graph && AUDIO.on && !suspended) {
    applyFightDuck(graph, fightDucked, ac.currentTime, fightDucked ? FIGHT_DUCK_SEC : FIGHT_RECOVER_SEC);
  }
  return { state: valid, crossfadeMs: stateInfo.crossfadeMs, fightDucked, profile: prof };
}

function applyConvolverSend() {
  if (!graph || !graph.convSend || !ac) return;
  const now = ac.currentTime;
  const target = (audioTier === 'high' && !isMobileViewport()) ? (SPACE_PRESETS[spacePreset] ?? SPACE_PRESETS.open_lake) : MUTE_GAIN;
  try {
    const p = graph.convSend.gain;
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now);
    else p.cancelScheduledValues(now);
    p.setTargetAtTime(target, now, 0.06);
  } catch (e) { /* ignore */ }
}

export function setAudioTier(tier) {
  const next = (tier === 'high' && !isMobileViewport()) ? 'high' : 'low';
  if (audioTier === next) return;
  audioTier = next;
  applyConvolverSend();
}

export function setAudioSpace(preset) {
  if (!SPACE_PRESETS[preset]) return;
  if (spacePreset === preset) return;
  spacePreset = preset;
  if (graph) graph.space = preset;
  applyConvolverSend();
}

function ctx() {
  if (!AUDIO.on || suspended) return null;
  try {
    if (!ac) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ac = new C();
      const init = targetGain();
      const effTier = (audioTier === 'high' && !isMobileViewport()) ? 'high' : 'low';
      audioTier = effTier;
      graph = buildGraph(ac, init, AUDIO.ambVol, true, { tier: effTier, space: spacePreset });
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
export function unlockAudio() {
  return !!ctx();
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
    ambGain: graph && graph.ambGain ? graph.ambGain.gain.value : null, // live ambience bus level (W4-S4-06 guard)
    targetGain: lastGainTarget,
    gainWrites,
    dragActive: !!drag,
    motorActive: !!motor,
    ambientCount: ambientNodes.size,
    totalContinuousVoices: ambientNodes.size + (drag ? 1 : 0) + (motor ? 1 : 0),
    soundState: audioState,
    stateInfo: { ...stateInfo },
    ambience: { ...ambStats },
    buses: [...BUS_NAMES],
    limiter: { ...LIMITER_CFG },
    masterHpfHz: 35,
    masterShelfHz: 7500,
    sharedBuffers: graph ? Object.keys(graph.noise) : [],
    bufferAllocs,
    duckCount,
    reelClicks,
    lastReelPitch: +lastReelPitch.toFixed(4),
    lastReelGain: +lastReelGain.toFixed(4),
    motorMph,
    motorTargetHz,
    dragInfo: { ...dragStats },
    stingerInfo: { ...stingerInfo },
    convolverActive: !!(graph && graph.convolver),
    spatial: {
      tier: audioTier,
      space: spacePreset,
      glueWetDb: -18,
      glueWetGain: GLUE_WET_GAIN,
      glueActive: !!(graph && graph.glueWet),
      convolverActive: !!(graph && graph.convolver),
      convolverSec: (graph && graph.convolver && graph.convolver.buffer) ? +graph.convolver.buffer.duration.toFixed(3) : 0,
      convolverSend: (graph && graph.convSend) ? +(audioTier === 'high' && !isMobileViewport() ? SPACE_PRESETS[spacePreset] : 0).toFixed(3) : 0,
      convolverSwaps,
      presets: { ...SPACE_PRESETS },
      ...spatialStats,
    },
    lastUiCue,
    uiCueCounts: { ...uiCueCounts },
    lastCue,
    cueCounts: { ...cueCounts },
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
  uiCedar: 'ui',
  uiBrass: 'ui',
  uiCeramic: 'ui',
  uiBrush: 'ui',
  uiDeny: 'ui',
  shopBuy: 'ui',
  castSweetSpot: 'cue',
  cast: 'foley',
  plop: 'foley',
  reel: 'foley',
  twitch: 'foley',
  bite: 'cue',
  missed: 'foley',
  hook: 'cue',
  surgeWindup: 'cue',
  lastRun: 'cue',
  softMouth: 'cue',
  jumpWindup: 'cue',
  splash: 'foley',
  snap: 'cue',
  lost: 'stinger',
  snag: 'cue',
  snagPop: 'foley',
  snagMiss: 'foley',
  foul: 'foley',
  back: 'foley',
  catch: 'stinger',
  livewellKeep: 'foley',
  livewellCull: 'foley',
  livewellRelease: 'foley',
  scan: 'cue',
  reveal: 'cue',
  partner: 'cue',
  midday: 'cue',
  warn: 'cue',
  spoolWarn: 'cue',
  siren: 'cue',
  tick: 'ui',
  fanfare: 'stinger',
  cheer: 'stinger',
  eagle: 'stinger',
  shimmer: 'stinger',
};

// 4-Material Lodge UI Palette (W4-S4-03 / WF-4 §4.C, calibrated to -18..-16 dBFS @ vol=0.5)
function buildUiCedar(g, dst, t0, rnd) {
  const j = jit(rnd, 0.06);
  // Woody cedar dock knock: warm body (240->155 Hz) + crisp 4 ms knock transient
  toneOn(g.ac, dst, t0, 240 * j, 0.055, 'triangle', 0.27, 0.65, 0, 0.002);
  noiseOn(g, dst, t0, 0.018, 1250 * j, 0.21, 2.2, 0.85, 0, rnd, 'pink', 'bandpass', 0.0015);
}
function buildUiBrass(g, dst, t0, rnd) {
  const j = jit(rnd, 0.05);
  // Antique brass tackle latch: 1650 Hz + 2900 Hz double-clack (25 ms spacing, 65 ms metallic release)
  toneOn(g.ac, dst, t0, 1650 * j, 0.038, 'triangle', 0.095, 0.94, 0, 0.0015);
  noiseOn(g, dst, t0, 0.014, 2400 * j, 0.08, 3.2, 0.9, 0, rnd, 'white', 'bandpass', 0.001);
  toneOn(g.ac, dst, t0, 2900 * j, 0.065, 'sine', 0.09, 0.96, 0.025, 0.0015);
  toneOn(g.ac, dst, t0, 1450 * j, 0.045, 'triangle', 0.055, 0.92, 0.025, 0.0015);
}
function buildUiCeramic(g, dst, t0, rnd, opt = {}) {
  const j = jit(rnd, 0.05);
  const spd = typeof opt === 'string' ? opt : (opt && opt.speed);
  const baseHz = spd === 'slow' ? 1800 : spd === 'fast' ? 2550 : 2150;
  // Ceramic guide detent: 1.5 ms A / 18 ms D
  toneOn(g.ac, dst, t0, baseHz * j, 0.026, 'sine', 0.19, 0.98, 0, 0.0015);
  noiseOn(g, dst, t0, 0.014, baseHz * 1.15 * j, 0.11, 4.5, 0.9, 0, rnd, 'white', 'bandpass', 0.0015);
}
function buildUiBrush(g, dst, t0, rnd) {
  const j = jit(rnd, 0.06);
  // Field-guide page brush: soft filtered pink-noise sweep 1300 -> 2500 Hz
  noiseOn(g, dst, t0, 0.075, 1300 * j, 0.98, 1.3, 1.9, 0, rnd, 'pink', 'bandpass', 0.008);
}
function buildUiDeny(g, dst, t0, rnd) {
  const j = jit(rnd, 0.04);
  // Damped cedar denial thud: muted low double-thud 155 -> 100 Hz
  toneOn(g.ac, dst, t0, 155 * j, 0.07, 'triangle', 0.185, 0.65, 0, 0.003);
  toneOn(g.ac, dst, t0, 128 * j, 0.09, 'triangle', 0.17, 0.62, 0.065, 0.003);
}

// ---------- Karplus-Strong Plucked Acoustic-Folk String Synth (W4-S5-02, zero createBuffer GC, zero raw square/sawtooth) ----------
// Models plectrum noise excitation + progressive high-harmonic loop damping + cedar acoustic guitar body resonance.
function makeCedarBody(a, dst, t0, lpfHz = 4200) {
  const body = a.createBiquadFilter();
  body.type = 'peaking';
  body.frequency.setValueAtTime(215, t0);
  body.Q.setValueAtTime(1.4, t0);
  body.gain.setValueAtTime(3.0, t0);
  const damp = a.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.setValueAtTime(lpfHz, t0);
  damp.Q.setValueAtTime(0.707, t0);
  body.connect(damp);
  damp.connect(dst);
  return body;
}

function pluckString(g, dst, t0, freq, dur = 0.55, gain = 0.16, bright = 1.0, rnd = Math.random) {
  const a = g.ac;
  const f0 = Math.max(80, freq * jit(rnd, 0.004));
  // Dynamic KS loop-filter lowpass darkening from bright pluck onset -> warm mellow tail
  const ksLpf = a.createBiquadFilter();
  ksLpf.type = 'lowpass';
  ksLpf.frequency.setValueAtTime(clamp(f0 * (5.2 + bright * 2.2), 950, 5800), t0);
  ksLpf.frequency.exponentialRampToValueAtTime(clamp(f0 * 1.85, 320, 2200), t0 + dur * 0.78);
  ksLpf.Q.setValueAtTime(0.75, t0);
  ksLpf.connect(dst);

  // Crisp plectrum / finger-pluck noise excitation burst from shared noise buffer (zero createBuffer GC)
  const pickFc = clamp(f0 * 4.2, 1600, 4200);
  noiseOn(g, ksLpf, t0, 0.011, pickFc, gain * 0.52 * bright, 1.9, 0.78, 0, rnd, 'pink', 'bandpass', 0.001);

  // Progressive-damping plucked string partials (k=1..4): higher harmonics damp faster per KS H(z)=0.5(1+z^-1)
  const harmonics = [
    [1, 1.00, 1.00],
    [2, 0.52 * bright, 0.62],
    [3, 0.27 * bright, 0.38],
    [4, 0.13 * bright, 0.22],
  ];
  for (const [k, amp, dMul] of harmonics) {
    if (amp < 0.01 || f0 * k > 9000) continue;
    const o = a.createOscillator();
    const gn = a.createGain();
    const pDur = Math.max(0.05, dur * dMul);
    o.type = 'sine';
    o.frequency.setValueAtTime(f0 * k * 1.006, t0);
    o.frequency.exponentialRampToValueAtTime(f0 * k, t0 + 0.016);
    applyAdsr(gn.gain, t0, gain * amp * 0.72, 0.0025, pDur, 0, 0.012);
    o.connect(gn);
    gn.connect(ksLpf);
    o.start(t0);
    o.stop(t0 + pDur + 0.03);
  }
}

// Randomized D-major / G-Mixolydian acoustic-folk voicing banks (3-4 voicings per tier)
const CATCH_VOICINGS = Object.freeze({
  panfish: [
    [587.33, 739.99],
    [587.33, 880.0],
    [392.0, 493.88],
  ],
  normal: [
    [293.66, 369.99, 440.0],
    [392.0, 493.88, 587.33],
    [440.0, 587.33, 739.99],
    [392.0, 523.25, 587.33],
  ],
  kicker: [
    [293.66, 369.99, 440.0, 587.33, 659.25],
    [196.0, 293.66, 392.0, 493.88, 587.33],
    [293.66, 440.0, 554.37, 587.33, 739.99],
    [293.66, 392.0, 493.88, 587.33, 659.25],
  ],
});
const FANFARE_VOICINGS = Object.freeze({
  champion: [
    [293.66, 369.99, 440.0, 587.33, 659.25, 739.99],
    [196.0, 293.66, 392.0, 493.88, 587.33, 783.99],
    [293.66, 440.0, 493.88, 587.33, 739.99, 880.0],
  ],
  podium: [
    [293.66, 369.99, 440.0, 587.33, 739.99],
    [392.0, 493.88, 587.33, 659.25, 783.99],
    [293.66, 392.0, 440.0, 587.33, 659.25],
  ],
  field: [
    [293.66, 369.99, 440.0, 587.33],
    [392.0, 440.0, 493.88, 587.33],
    [293.66, 392.0, 440.0, 587.33],
  ],
  dq: [
    [293.66, 220.0],
  ],
});
const LOST_VOICINGS = Object.freeze([
  [329.63, 220.0],
  [293.66, 196.0],
  [392.0, 293.66],
]);

// Single Baitcaster slipping-drag metallic pawl impulse (2.8-4.4 kHz BPF, Q 7 standard / Q 4.5 Smooth-Drag, +-4% pitch jitter)
function triggerDragPawl(g, dst, t0, tension, smoothDrag, rnd) {
  const j = jit(rnd, 0.04);
  const fc = (2800 + clamp(tension, 0, 1.1) * 1450) * j;
  const q = smoothDrag ? 4.5 : 7.0;
  noiseOn(g, dst, t0, 0.015, fc, 0.27, q, 0.92, 0, rnd, 'white', 'bandpass', 0.0008);
  toneOn(g.ac, dst, t0, fc * 0.62, 0.014, 'sine', 0.095, 0.88, 0, 0.0008);
  if (g.isLive) {
    dragStats.pawlCount++;
    dragStats.pawlQ = q;
    dragStats.pawlHz = Math.round(fc);
  }
}

// Hollow 380 Hz SLACK double-rattle pulse
function triggerSlackRattle(g, dst, t0, rnd) {
  const j = jit(rnd, 0.05);
  toneOn(g.ac, dst, t0, 380 * j, 0.045, 'triangle', 0.13, 0.82, 0, 0.002);
  toneOn(g.ac, dst, t0, 355 * j, 0.055, 'triangle', 0.11, 0.78, 0.048, 0.002);
  if (g.isLive) dragStats.slackCount++;
}

// Spool-warning tick at dist >= 155 ft
function triggerSpoolTick(g, dst, t0, rnd) {
  const j = jit(rnd, 0.03);
  toneOn(g.ac, dst, t0, 2650 * j, 0.025, 'triangle', 0.15, 0.9, 0, 0.001);
  toneOn(g.ac, dst, t0, 3300 * j, 0.022, 'sine', 0.11, 0.95, 0.032, 0.001);
  if (g.isLive) dragStats.spoolTickCount++;
}

// Graphite DANGER creak burst (210-340 Hz FM wood/carbon groan, 35 ms A / 140 ms R)
function triggerGraphiteCreak(g, dst, t0, tension, rnd) {
  const a = g.ac;
  const j = jit(rnd, 0.06);
  const fCar = (210 + clamp((tension - 0.84) / 0.25, 0, 1) * 120) * j;
  const car = a.createOscillator(), mod = a.createOscillator(), modG = a.createGain(), gn = a.createGain();
  car.type = 'triangle';
  car.frequency.setValueAtTime(fCar, t0);
  car.frequency.exponentialRampToValueAtTime(fCar * 0.84, t0 + 0.18);
  mod.type = 'sine';
  mod.frequency.setValueAtTime(36 * j, t0);
  modG.gain.setValueAtTime(fCar * 0.28, t0);
  mod.connect(modG); modG.connect(car.frequency);
  applyAdsr(gn.gain, t0, 0.16, 0.035, 0.03, 0.45, 0.14);
  car.connect(gn); gn.connect(dst);
  car.start(t0); mod.start(t0);
  car.stop(t0 + 0.23); mod.stop(t0 + 0.23);
  if (g.isLive) dragStats.dangerCount++;
}

const CUE_BUILDERS = {
  click: buildUiCedar,
  uiCedar: buildUiCedar,
  uiBrass: buildUiBrass,
  uiCeramic: buildUiCeramic,
  uiBrush: buildUiBrush,
  uiDeny: buildUiDeny,
  // Shop purchase / stocking confirm: cedar counter knock + brass latch + warm acoustic plucked confirm chime
  shopBuy: (g, dst, t0, rnd) => {
    buildUiCedar(g, dst, t0, rnd);
    buildUiBrass(g, dst, t0 + 0.04, rnd);
    const body = makeCedarBody(g.ac, dst, t0 + 0.08, 4200);
    pluckString(g, body, t0 + 0.085, 587.33, 0.20, 0.14, 0.92, rnd);
    pluckString(g, body, t0 + 0.155, 880.0, 0.28, 0.15, 0.96, rnd);
  },
  // 1. Cast accuracy sweet-spot alignment (< 0.15): soft ceramic guide harmonic ping
  castSweetSpot: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.02);
    toneOn(g.ac, dst, t0, 2350 * j, 0.06, 'sine', 0.11, 1.0, 0, 0.002);
    toneOn(g.ac, dst, t0, 4700 * j, 0.045, 'sine', 0.045, 1.0, 0, 0.002);
  },
  // 2. Cast: rising graphite rod whip (800->3200 Hz) + distance-scaled spool whir + shimmer on acc >= 0.85
  cast: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.07);
    const dNorm = clamp((opt && opt.d) || 0.6, 0.25, 1.0);
    const acc = (opt && opt.acc != null) ? opt.acc : 0.7;
    noiseOn(g, dst, t0, 0.18, 820 * j, 0.92, 1.1, 3.8, 0, rnd, 'pink', 'bandpass', 0.022);
    noiseOn(g, dst, t0, 0.22 + dNorm * 0.22, 1650 * j, 0.50, 2.2, 0.58, 0.06, rnd, 'white', 'bandpass', 0.015);
    if (acc >= 0.85) {
      toneOn(g.ac, dst, t0 + 0.04, 2800 * j, 0.12, 'sine', 0.16, 1.04, 0, 0.003);
      toneOn(g.ac, dst, t0 + 0.06, 4200 * j, 0.10, 'sine', 0.10, 1.02, 0, 0.003);
    }
  },
  // 3. Plop: physically accurate upward Minnaert bubble chirp (240 -> 620 Hz) + optional bank-skip tick
  plop: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.08);
    const sz = opt && opt.size ? clamp(opt.size, 0.7, 1.3) : 1.0;
    const bank = !!(opt && opt.bank);
    const off = bank ? 0.04 : 0;
    if (bank) {
      toneOn(g.ac, dst, t0, 1420 * j, 0.024, 'triangle', 0.15, 0.68, 0, 0.0015);
      noiseOn(g, dst, t0, 0.025, 2200 * j, 0.14, 2.5, 0.75, 0, rnd, 'white', 'bandpass', 0.001);
    }
    const f0 = (240 / Math.sqrt(sz)) * j;
    const f1 = (620 / Math.sqrt(sz)) * j;
    toneOn(g.ac, dst, t0 + off, f0, 0.18, 'sine', 0.29, f1 / f0, 0, 0.003);
    noiseOn(g, dst, t0 + off, 0.14, 1100 * j, 0.18, 1.2, 0.65, 0.002, rnd, 'pink', 'bandpass', 0.003);
  },
  // 4. Speed-synced mechanical gear-tooth pawl micro-click (+-9% pitch, +-15% gain) + 600 Hz bearing whisper
  reel: (g, dst, t0, rnd) => {
    const pj = jit(rnd, 0.09);
    const gj = jit(rnd, 0.15);
    if (g.isLive) {
      reelClicks++;
      lastReelPitch = pj;
      lastReelGain = gj;
    }
    noiseOn(g, dst, t0, 0.015, 1750 * pj, 0.66 * gj, 3.2, 0.85, 0, rnd, 'white', 'bandpass', 0.0015);
    toneOn(g.ac, dst, t0, 950 * pj, 0.014, 'sine', 0.38 * gj, 0.9, 0, 0.0015);
    noiseOn(g, dst, t0, 0.028, 600 * pj, 0.21 * gj, 1.8, 0.95, 0, rnd, 'pink', 'bandpass', 0.003);
  },
  // 5. Twitch: topwater cupped hollow bloop-pop vs depth-attenuated subsurface water-cut thump
  twitch: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.10);
    const top = opt && opt.kind === 'top';
    const depth = (opt && typeof opt.depth === 'number') ? opt.depth : 3;
    if (top) {
      toneOn(g.ac, dst, t0, 220 * j, 0.11, 'sine', 0.28, 2.45, 0, 0.004);
      noiseOn(g, dst, t0, 0.09, 2800 * j, 0.24, 1.8, 0.62, 0.012, rnd, 'white', 'bandpass', 0.004);
    } else {
      const atten = 1 / (1 + Math.max(0, depth) * 0.08);
      const fc = clamp(820 - depth * 28, 340, 880) * j;
      toneOn(g.ac, dst, t0, 175 * j, 0.095, 'sine', 0.28 * atten, 0.65, 0, 0.005);
      noiseOn(g, dst, t0, 0.11, fc, 0.28 * atten, 1.5, 0.6, 0, rnd, 'pink', 'bandpass', 0.005);
    }
  },
  // 6. Bite: weight-scaled sub-low water gulp + line-zip transient + 880->1175 Hz alert chime (-6 dB duck)
  bite: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.04);
    const w = clamp((opt && opt.w) || 3, 0.5, 25);
    const wScale = 0.85 + Math.min(0.45, Math.log(1 + w) * 0.15);
    duckAmbience(g, t0, 0.24);
    toneOn(g.ac, dst, t0, (118 - Math.min(24, w)) * j, 0.20, 'sine', 0.42 * wScale, 0.55, 0, 0.002);
    noiseOn(g, dst, t0, 0.08, 2600 * j, 0.24, 2.4, 0.72, 0.004, rnd, 'white', 'bandpass', 0.002);
    toneOn(g.ac, dst, t0, 880 * j, 0.12, 'triangle', 0.20, 1.335, 0.015, 0.002);
  },
  // 7. Missed bite: quick slack whip-swish + muted descending wood-note (390 -> 260 Hz)
  missed: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.05);
    noiseOn(g, dst, t0, 0.12, 1350 * j, 0.20, 1.4, 0.48, 0, rnd, 'pink', 'bandpass', 0.006);
    toneOn(g.ac, dst, t0, 390 * j, 0.22, 'triangle', 0.21, 0.67, 0.02, 0.008);
  },
  // 8. Hook-set: graphite whip-crack + loaded rod-butt resonance thump + brief initial drag zip
  hook: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.05);
    noiseOn(g, dst, t0, 0.11, 3200 * j, 0.78, 2.2, 0.68, 0, rnd, 'white', 'bandpass', 0.002);
    toneOn(g.ac, dst, t0, 180 * j, 0.14, 'triangle', 0.68, 0.64, 0, 0.002);
    noiseOn(g, dst, t0, 0.09, 2900 * j, 0.42, 5.0, 1.15, 0.045, rnd, 'white', 'bandpass', 0.002);
  },
  // 9. Surge windup (0.35 s extended-attack anticipation, archetype-tuned; preserves rising attackProfile)
  surgeWindup: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.06);
    const arch = (opt && opt.arch) || 'acrobatic_black_bass';
    if (arch === 'bottom_bulldog') {
      riseToneOn(g.ac, dst, t0, 90 * j, 175 * j, 0.34, 0.78, 'triangle', 0.28, 0);
      riseNoiseOn(g, dst, t0, 420 * j, 1100 * j, 0.32, 0.80, 0.16, 1.8, 0.02, rnd, 'brown');
    } else if (arch === 'temperate_open_water_runner' || arch === 'ambush_sprinter') {
      riseToneOn(g.ac, dst, t0, 130 * j, 210 * j, 0.33, 0.78, 'triangle', 0.20, 0);
      riseNoiseOn(g, dst, t0, 980 * j, 2500 * j, 0.32, 0.80, 0.22, 3.0, 0.02, rnd, 'pink');
    } else {
      riseToneOn(g.ac, dst, t0, 115 * j, 165 * j, 0.33, 0.78, 'triangle', 0.22, 0);
      riseNoiseOn(g, dst, t0, 950 * j, 2400 * j, 0.32, 0.80, 0.18, 2.6, 0.02, rnd, 'pink');
    }
  },
  // Boat-side last run deep thump accent
  lastRun: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.04);
    toneOn(g.ac, dst, t0, 98 * j, 0.26, 'sine', 0.28, 0.58, 0, 0.008);
  },
  // Crappie soft-mouth gentle warning cue
  softMouth: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.03);
    toneOn(g.ac, dst, t0, 740 * j, 0.08, 'sine', 0.12, 0.9, 0, 0.004);
    toneOn(g.ac, dst, t0 + 0.095, 660 * j, 0.09, 'sine', 0.11, 0.88, 0, 0.004);
  },
  // 10. Jump windup (0.40 s rising underwater boil & line-slice hiss 320->1400 Hz; preserves rising attackProfile)
  jumpWindup: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.05);
    riseNoiseOn(g, dst, t0, 320 * j, 1450 * j, 0.38, 0.80, 0.24, 1.6, 0, rnd, 'pink');
    riseToneOn(g.ac, dst, t0, 280 * j, 740 * j, 0.34, 0.82, 'sine', 0.15, 0.04);
  },
  // 11. Jump breach / re-entry 3-layer weight-scaled splash
  splash: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.08);
    const w = clamp((opt && opt.w) || 4, 0.5, 30);
    const wScale = 0.85 + Math.min(0.45, Math.log(1 + w) * 0.14);
    // Layer 1: low water-displacement thud
    toneOn(g.ac, dst, t0, (135 - Math.min(35, w * 1.4)) * j, 0.20, 'sine', 0.27 * wScale, 0.52, 0, 0.004);
    // Layer 2: erupting spray burst (1.4-4.2 kHz)
    noiseOn(g, dst, t0, 0.42, 1850 * j, 0.34 * wScale, 0.85, 0.48, 0.004, rnd, 'pink', 'bandpass', 0.005);
    // Layer 3: decelerating droplet patter tail
    noiseOn(g, dst, t0, 0.12, 3200 * j, 0.14, 2.2, 0.72, 0.12, rnd, 'white', 'bandpass', 0.004);
    noiseOn(g, dst, t0, 0.11, 2700 * j, 0.11, 2.4, 0.75, 0.22, rnd, 'white', 'bandpass', 0.004);
    noiseOn(g, dst, t0, 0.10, 2200 * j, 0.08, 2.5, 0.8, 0.31, rnd, 'white', 'bandpass', 0.004);
  },
  // 12. Line snap: razor-sharp 4.2-6.8 kHz monofilament whip-crack + hollow graphite recoil thud
  snap: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.04);
    duckAmbience(g, t0, 0.22);
    noiseOn(g, dst, t0, 0.085, 5400 * j, 0.78, 4.2, 0.78, 0, rnd, 'white', 'bandpass', 0.001);
    toneOn(g.ac, dst, t0, 240 * j, 0.16, 'triangle', 0.48, 0.5, 0.004, 0.002);
  },
  // 13. Lost (thrown / pulled): slack drop-out + warm muted Karplus-Strong plucked acoustic downward resolve (3 D/G voicings)
  lost: (g, dst, t0, rnd) => {
    const idx = Math.floor(rnd() * LOST_VOICINGS.length) % LOST_VOICINGS.length;
    const notes = LOST_VOICINGS[idx];
    const body = makeCedarBody(g.ac, dst, t0, 950);
    pluckString(g, body, t0, notes[0], 0.24, 0.16, 0.55, rnd);
    pluckString(g, body, t0 + 0.15, notes[1], 0.42, 0.17, 0.45, rnd);
    if (g.isLive) stingerInfo.lastLostVoicing = idx;
    return { tier: 'lost', voicing: idx, notes };
  },
  // 14. Snag: dead-stop wood/rock clunk + crisp 0.9 s Pop-Free cue pulse
  snag: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.06);
    duckAmbience(g, t0, 0.18);
    toneOn(g.ac, dst, t0, 190 * j, 0.11, 'sine', 0.28, 0.62, 0, 0.002);
    noiseOn(g, dst, t0, 0.045, 1100 * j, 0.22, 2.4, 0.72, 0, rnd, 'pink', 'bandpass', 0.002);
    toneOn(g.ac, dst, t0, 1560 * j, 0.075, 'triangle', 0.15, 1.06, 0.045, 0.002);
  },
  // 15. Snag Pop-Free success: springy freeing twang-plop
  snagPop: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.06);
    toneOn(g.ac, dst, t0, 340 * j, 0.09, 'triangle', 0.20, 2.2, 0, 0.002);
    toneOn(g.ac, dst, t0 + 0.055, 260 * j, 0.13, 'sine', 0.22, 2.25, 0, 0.003);
    noiseOn(g, dst, t0 + 0.05, 0.09, 1300 * j, 0.12, 1.4, 0.7, 0, rnd, 'pink', 'bandpass', 0.003);
  },
  // 16. Snag Pop-Free miss: dull low tug + untangle settle
  snagMiss: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.05);
    toneOn(g.ac, dst, t0, 175 * j, 0.14, 'triangle', 0.22, 0.6, 0, 0.004);
    noiseOn(g, dst, t0, 0.12, 520 * j, 0.16, 1.5, 0.65, 0.02, rnd, 'brown', 'bandpass', 0.006);
  },
  // 17. Grass foul: wet dragging weed-slurp (LPF-swept pink noise 950 -> 320 Hz)
  foul: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.07);
    noiseOn(g, dst, t0, 0.26, 950 * j, 0.26, 1.4, 0.34, 0, rnd, 'pink', 'lowpass', 0.015);
    toneOn(g.ac, dst, t0, 260 * j, 0.18, 'sine', 0.10, 0.68, 0.02, 0.015);
  },
  // 18. Back (lure return to boat): light lure-exit drip + gentle graphite tip-tap
  back: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.08);
    toneOn(g.ac, dst, t0, 480 * j, 0.065, 'sine', 0.25, 1.9, 0, 0.003);
    noiseOn(g, dst, t0, 0.03, 1450 * j, 0.20, 2.6, 0.85, 0.025, rnd, 'white', 'bandpass', 0.002);
  },
  // 19. Catch: landing net water-slosh + tiered Karplus-Strong acoustic-folk pluck (panfish / normal / kicker-PB-newSpecies, 3-4 D-major/G-Mixolydian voicings)
  catch: (g, dst, t0, rnd, opt = {}) => {
    const o = opt && typeof opt === 'object' ? opt : {};
    const w = typeof o.w === 'number' && Number.isFinite(o.w) ? o.w : 2.5;
    const isKicker = !!(w >= 4.0 || o.isKicker || o.isPB || o.isNewSpecies);
    const tier = isKicker ? 'kicker' : (w < 1.5 ? 'panfish' : 'normal');
    const bank = CATCH_VOICINGS[tier];
    const idx = Math.floor(rnd() * bank.length) % bank.length;
    const notes = bank[idx];
    noiseOn(g, dst, t0, 0.22, 850, 0.16, 1.0, 0.5, 0, rnd, 'pink', 'bandpass', 0.012);
    const body = makeCedarBody(g.ac, dst, t0, isKicker ? 4800 : 3800);
    const step = isKicker ? 0.072 : tier === 'panfish' ? 0.082 : 0.078;
    notes.forEach((f, i) => {
      const dtNote = 0.038 + i * step * jit(rnd, 0.05);
      pluckString(g, body, t0 + dtNote, f, 0.42 + i * 0.055, isKicker ? 0.155 : 0.145, isKicker ? 1.05 : 0.88, rnd);
    });
    if (isKicker) {
      // Restrained acoustic harmonic chime on kicker / PB / new Journal species
      toneOn(g.ac, dst, t0 + 0.038 + (notes.length - 1) * step, notes[notes.length - 1] * 2, 0.34, 'sine', 0.045, 1.0, 0, 0.008);
    }
    if (g.isLive) {
      stingerInfo.lastCatchTier = tier;
      stingerInfo.lastCatchVoicing = idx;
    }
    return { tier, voicing: idx, notes };
  },
  // 20a. Livewell keep: lid wood-thump + interior water plop
  livewellKeep: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.07);
    toneOn(g.ac, dst, t0, 210 * j, 0.08, 'triangle', 0.22, 0.65, 0, 0.004);
    toneOn(g.ac, dst, t0 + 0.065, 290 * j, 0.14, 'sine', 0.22, 2.1, 0, 0.003);
    noiseOn(g, dst, t0 + 0.06, 0.11, 1050 * j, 0.14, 1.3, 0.65, 0, rnd, 'pink', 'bandpass', 0.004);
  },
  // 20b. Livewell cull: quick twin splash + brass tag click
  livewellCull: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.07);
    noiseOn(g, dst, t0, 0.11, 1200 * j, 0.18, 1.1, 0.6, 0, rnd, 'pink', 'bandpass', 0.004);
    noiseOn(g, dst, t0 + 0.09, 0.13, 980 * j, 0.18, 1.0, 0.55, 0, rnd, 'pink', 'bandpass', 0.004);
    toneOn(g.ac, dst, t0 + 0.04, 1750 * j, 0.035, 'triangle', 0.12, 0.95, 0, 0.0015);
    toneOn(g.ac, dst, t0 + 0.068, 2650 * j, 0.055, 'sine', 0.11, 0.96, 0, 0.0015);
  },
  // 20c. Livewell release: peaceful open-water glide splash
  livewellRelease: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.07);
    noiseOn(g, dst, t0, 0.24, 780 * j, 0.18, 1.0, 0.48, 0, rnd, 'pink', 'bandpass', 0.012);
    toneOn(g.ac, dst, t0 + 0.02, 330 * j, 0.16, 'sine', 0.15, 1.45, 0, 0.006);
  },
  // 21. Scan: marine depth-finder sonar ping (1680 Hz clean sine + soft delayed echo)
  scan: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.02);
    toneOn(g.ac, dst, t0, 1680 * j, 0.18, 'sine', 0.18, 1.0, 0, 0.004);
    toneOn(g.ac, dst, t0 + 0.17, 1680 * j, 0.24, 'sine', 0.08, 0.99, 0, 0.006);
  },
  // 22. Reveal: warm rising 2-note harmonic echo confirm (1320 -> 1760 Hz; supports post-scan delay so sonar ping doesn't collide)
  reveal: (g, dst, t0, _rnd, opt = {}) => {
    const dly = clamp((opt && typeof opt.delay === 'number' && Number.isFinite(opt.delay)) ? opt.delay : 0, 0, 0.5);
    const t = t0 + dly;
    if (g.isLive) stingerInfo.lastRevealDelayMs = Math.round(dly * 1000);
    toneOn(g.ac, dst, t, 1320, 0.16, 'sine', 0.16, 1.0, 0, 0.004);
    toneOn(g.ac, dst, t + 0.11, 1760, 0.26, 'sine', 0.18, 1.0, 0, 0.004);
    toneOn(g.ac, dst, t + 0.11, 880, 0.24, 'triangle', 0.07, 1.0, 0, 0.005);
  },
  // 23. Partner catch: distant soft splash + warm two-tone dock bell
  partner: (g, dst, t0, rnd) => {
    noiseOn(g, dst, t0, 0.14, 950, 0.12, 1.2, 0.6, 0, rnd, 'pink', 'bandpass', 0.008);
    toneOn(g.ac, dst, t0 + 0.04, 587.33, 0.18, 'triangle', 0.16, 1.0, 0, 0.005);
    toneOn(g.ac, dst, t0 + 0.16, 739.99, 0.26, 'triangle', 0.17, 1.0, 0, 0.005);
  },
  // 24. Midday Dock Report: single mellow bronze pavilion chime (587 Hz + harmonic)
  midday: (g, dst, t0) => {
    toneOn(g.ac, dst, t0, 587.33, 0.42, 'sine', 0.18, 1.0, 0, 0.006);
    toneOn(g.ac, dst, t0, 1174.66, 0.26, 'triangle', 0.07, 1.0, 0, 0.005);
  },
  // 25. Check-in warn: warm dockside double-horn pulse (680 Hz filtered saw+tri, LPF 1400 Hz, 240 ms spacing)
  warn: (g, dst, t0) => {
    duckAmbience(g, t0, 0.48);
    const a = g.ac;
    const f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.setValueAtTime(1400, t0); f.Q.setValueAtTime(0.8, t0);
    f.connect(dst);
    for (const dly of [0, 0.24]) {
      toneOn(a, f, t0 + dly, 680, 0.16, 'triangle', 0.26, 1.0, 0, 0.006);
      toneOn(a, f, t0 + dly, 683, 0.15, 'sawtooth', 0.095, 1.0, 0, 0.008);
    }
  },
  // 26. Spool-limit alert: rapid metallic triple-click distinct from dockside horn
  spoolWarn: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.03);
    duckAmbience(g, t0, 0.30);
    [0, 0.075, 0.15].forEach((dly, i) => {
      const hz = (2350 + i * 420) * j;
      toneOn(g.ac, dst, t0 + dly, hz, 0.04, 'triangle', 0.28, 0.92, 0, 0.0015);
      noiseOn(g, dst, t0 + dly, 0.02, hz * 1.15, 0.22, 4.5, 0.9, 0, rnd, 'white', 'bandpass', 0.001);
    });
  },
  // 27. Carpenter Dam siren: hydroelectric canyon horn sweep (480->780->510 Hz dual-detuned brassy saw+tri)
  siren: (g, dst, t0) => {
    duckAmbience(g, t0, 1.25);
    const a = g.ac;
    const f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.setValueAtTime(1250, t0); f.Q.setValueAtTime(1.1, t0);
    f.connect(dst);
    for (const det of [1.0, 1.007]) {
      toneOn(a, f, t0, 480 * det, 0.56, 'sawtooth', 0.115, 1.625, 0, 0.10);
      toneOn(a, f, t0, 480 * det, 0.56, 'triangle', 0.125, 1.625, 0, 0.10);
      toneOn(a, f, t0 + 0.54, 780 * det, 0.68, 'sawtooth', 0.115, 0.654, 0, 0.04);
      toneOn(a, f, t0 + 0.54, 780 * det, 0.68, 'triangle', 0.125, 0.654, 0, 0.04);
    }
  },
  // 28a. Weigh-in LED relay tick: two-stage mechanical solenoid clack (coil pull + flap drop +14 ms, escalating 1100 -> 1575 Hz)
  tick: (g, dst, t0, rnd, opt = {}) => {
    const j = jit(rnd, 0.02);
    const step = clamp((opt && opt.step) || 1, 1, 6);
    const hz = (1100 + (step - 1) * 95) * j;
    // Stage 1: solenoid armature pull
    toneOn(g.ac, dst, t0, hz, 0.026, 'triangle', 0.22, 0.92, 0, 0.0012);
    noiseOn(g, dst, t0, 0.014, hz * 1.45, 0.18, 4.0, 0.85, 0, rnd, 'white', 'bandpass', 0.001);
    // Stage 2: brass flap settle click (+14 ms)
    toneOn(g.ac, dst, t0 + 0.014, hz * 0.78, 0.022, 'triangle', 0.14, 0.88, 0, 0.0012);
    noiseOn(g, dst, t0 + 0.014, 0.012, hz * 1.15, 0.11, 3.2, 0.82, 0, rnd, 'pink', 'bandpass', 0.001);
  },
  // 28b. Weigh-in fanfare: podium-rank-tiered Karplus-Strong acoustic-folk stinger (3 D-major/G-Mixolydian voicings per tier)
  fanfare: (g, dst, t0, rnd, opt = {}) => {
    const o = opt && typeof opt === 'object' ? opt : {};
    const rank = typeof o.rank === 'number' && Number.isFinite(o.rank) ? o.rank : null;
    const tier = o.dq ? 'dq' : rank === 1 ? 'champion' : (rank === 2 || rank === 3) ? 'podium' : (rank == null && !o.free ? 'podium' : 'field');
    const bank = FANFARE_VOICINGS[tier];
    const idx = Math.floor(rnd() * bank.length) % bank.length;
    const notes = bank[idx];
    const body = makeCedarBody(g.ac, dst, t0, tier === 'dq' ? 1200 : 4800);
    const spacing = tier === 'champion' ? 0.095 : tier === 'podium' ? 0.10 : 0.105;
    notes.forEach((f, i) => {
      const at = t0 + i * spacing * jit(rnd, 0.04);
      pluckString(g, body, at, f, 0.52 + i * 0.05, tier === 'dq' ? 0.14 : 0.165, tier === 'champion' ? 1.1 : 0.95, rnd);
      // Warm low acoustic bass/brass pad root on champion & podium milestones
      if ((tier === 'champion' || tier === 'podium') && (i === 0 || i === notes.length - 1)) {
        toneOn(g.ac, body, at, f * 0.5, 0.56, 'sine', tier === 'champion' ? 0.12 : 0.085, 1.0, 0, 0.025);
      }
    });
    if (tier === 'champion' || tier === 'podium') {
      noiseOn(g, dst, t0, 1.05, 1550, tier === 'champion' ? 0.13 : 0.09, 0.65, 0.78, 0.45, rnd, 'pink', 'bandpass', 0.08);
    }
    if (g.isLive) {
      stingerInfo.lastFanfareTier = tier;
      stingerInfo.lastFanfareVoicing = idx;
    }
    return { tier, voicing: idx, notes };
  },
  // 28c. Weigh-in applause/cheer: multi-band layered warm dusk pavilion crowd swell + staggered organic handclap bursts
  cheer: (g, dst, t0, rnd) => {
    noiseOn(g, dst, t0, 1.35, 720, 0.15, 0.6, 0.85, 0, rnd, 'pink', 'bandpass', 0.07);
    noiseOn(g, dst, t0, 1.40, 1550, 0.16, 0.55, 0.82, 0.04, rnd, 'pink', 'bandpass', 0.08);
    noiseOn(g, dst, t0, 1.25, 2650, 0.10, 0.7, 0.78, 0.08, rnd, 'white', 'bandpass', 0.09);
    // Layered staggered handclap transients across stereo field
    for (let i = 0; i < 10; i++) {
      const dly = 0.06 + i * 0.095 + rnd() * 0.04;
      const env = Math.sin(((i + 0.5) / 10) * Math.PI);
      const fc = 1150 + rnd() * 1350;
      noiseOn(g, dst, t0 + dly, 0.032, fc, 0.095 * (0.45 + 0.55 * env), 2.1, 0.85, 0, rnd, 'pink', 'bandpass', 0.002);
    }
  },
  // 29a. Regional sighting — Winter bald eagle: distant airy downward raptor cry (3100 -> 2150 Hz FM sine)
  eagle: (g, dst, t0, rnd) => {
    const a = g.ac;
    const j = jit(rnd, 0.05);
    const car = a.createOscillator(), mod = a.createOscillator(), modG = a.createGain(), gn = a.createGain();
    car.type = 'sine';
    car.frequency.setValueAtTime(3100 * j, t0);
    car.frequency.exponentialRampToValueAtTime(2150 * j, t0 + 0.48);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(24 * j, t0);
    modG.gain.setValueAtTime(95, t0);
    mod.connect(modG); modG.connect(car.frequency);
    applyAdsr(gn.gain, t0, 0.13, 0.04, 0.20, 0.25, 0.28);
    car.connect(gn); gn.connect(dst);
    car.start(t0); mod.start(t0);
    car.stop(t0 + 0.56); mod.stop(t0 + 0.56);
  },
  // 29b. Regional sighting — Ouachita jellyfish / Garvan Lights: delicate warm glassy harmonic shimmer
  shimmer: (g, dst, t0, rnd) => {
    const j = jit(rnd, 0.03);
    toneOn(g.ac, dst, t0, 1046.5 * j, 0.42, 'sine', 0.12, 1.01, 0, 0.04);
    toneOn(g.ac, dst, t0 + 0.09, 1567.98 * j, 0.48, 'sine', 0.11, 1.0, 0, 0.04);
    toneOn(g.ac, dst, t0 + 0.18, 2093.0 * j, 0.42, 'sine', 0.06, 0.99, 0, 0.05);
  },
};

function busFor(g, name) {
  const b = CUE_BUS[name] || 'foley';
  return g.buses[b] || g.buses.foley;
}

const WORLD_CUES = new Set([
  'cast', 'plop', 'twitch', 'bite', 'missed', 'hook', 'surgeWindup', 'lastRun',
  'softMouth', 'jumpWindup', 'splash', 'snap', 'snag', 'snagPop', 'snagMiss', 'foul', 'back',
]);

function spatialOptsForCue(name, opt) {
  const o = opt && typeof opt === 'object' ? opt : {};
  if (name === 'cast') {
    return { ...o, x: o.x ?? o.x1 ?? 0.5, dFt: o.dFt != null ? o.dFt : 0, depth: 0 };
  }
  if (name === 'hook' || name === 'snap') {
    return { ...o, dFt: o.dFt != null ? o.dFt : 0, depth: 0 };
  }
  if (name === 'bite') {
    return { ...o, depth: o.subsurface ? (o.depth || 4) : 0 };
  }
  return o;
}

// Shared world-cue spatializer (W4-S4-05):
// - StereoPannerNode pan = clamp((x - 0.5) * 1.4, -0.75, 0.75)
// - Multi-band LR2 distance roll-off (low gain 1/(1+0.006*dFt), high LPF lerp(7200,1350,clamp(dFt/110,0,1)) + gain 1/(1+0.018*dFt))
// - Subsurface depth LPF <= 900 Hz when submerged
function spatializeDst(g, dst, t0, name, opt) {
  if (!WORLD_CUES.has(name)) return { dst, sp: null };
  const sp = computeSpatialParams(spatialOptsForCue(name, opt));
  const a = g.ac;
  const input = a.createGain();
  input.gain.setValueAtTime(1.0, t0);

  let tail = dst;
  if (sp.subsurface && sp.subLpfHz != null) {
    const subF = a.createBiquadFilter();
    subF.type = 'lowpass';
    subF.frequency.setValueAtTime(sp.subLpfHz, t0);
    subF.Q.setValueAtTime(BUTTERWORTH_Q_DB, t0);
    subF.connect(tail);
    tail = subF;
  }
  if (typeof a.createStereoPanner === 'function') {
    const panner = a.createStereoPanner();
    panner.pan.setValueAtTime(sp.pan, t0);
    panner.connect(tail);
    tail = panner;
  }

  const lowF = a.createBiquadFilter();
  lowF.type = 'lowpass';
  lowF.frequency.setValueAtTime(SPATIAL_XOVER_HZ, t0);
  lowF.Q.setValueAtTime(LR2_Q_DB, t0);
  const lowG = a.createGain();
  lowG.gain.setValueAtTime(sp.lowGain, t0);

  const highF = a.createBiquadFilter();
  highF.type = 'highpass';
  highF.frequency.setValueAtTime(SPATIAL_XOVER_HZ, t0);
  highF.Q.setValueAtTime(LR2_Q_DB, t0);
  const highLpf = a.createBiquadFilter();
  highLpf.type = 'lowpass';
  highLpf.frequency.setValueAtTime(sp.highLpfHz, t0);
  highLpf.Q.setValueAtTime(BUTTERWORTH_Q_DB, t0);
  const highG = a.createGain();
  highG.gain.setValueAtTime(-sp.highGain, t0); // LR2 polarity inversion -> exact 1.000 flat sum at dFt = 0

  input.connect(lowF); lowF.connect(lowG); lowG.connect(tail);
  input.connect(highF); highF.connect(highLpf); highLpf.connect(highG); highG.connect(tail);

  if (g.isLive) {
    spatialStats.cueCount++;
    spatialStats.lastCue = name;
    spatialStats.lastPan = +sp.pan.toFixed(4);
    spatialStats.lastDFt = +sp.dFt.toFixed(2);
    spatialStats.lastLowGain = +sp.lowGain.toFixed(4);
    spatialStats.lastHighGain = +sp.highGain.toFixed(4);
    spatialStats.lastHighLpfHz = Math.round(sp.highLpfHz);
    spatialStats.lastSubLpfHz = sp.subLpfHz != null ? Math.round(sp.subLpfHz) : null;
  }
  return { dst: input, sp };
}

const UI_CUE_SET = new Set(['click', 'uiCedar', 'uiBrass', 'uiCeramic', 'uiBrush', 'uiDeny', 'shopBuy']);
const CUE_NAMES = Object.keys(CUE_BUILDERS);
export const sfx = Object.fromEntries(CUE_NAMES.map((name) => [name, (opt) => {
  const a = ctx(); if (!a || !graph) return;
  lastCue = name;
  cueCounts[name] = (cueCounts[name] || 0) + 1;
  if (UI_CUE_SET.has(name)) {
    lastUiCue = name;
    uiCueCounts[name] = (uiCueCounts[name] || 0) + 1;
  }
  const t0 = a.currentTime;
  const routed = spatializeDst(graph, busFor(graph, name), t0, name, opt);
  CUE_BUILDERS[name](graph, routed.dst, t0, Math.random, opt);
}]));

// ---------- Signature Foley Engine 1: Baitcaster Drag & Graphite Creaker ----------
// Replaces raw sawtooth buzz (CD-WF4-07):
// (1) Payout-coupled metallic clicker pawl (18-55 Hz, BPF 2.8-4.4 kHz, Q 7 / Q 4.5 Smooth-Drag, +-4% jitter)
// (2) Taut line sing (looped pink noise BPF 550->1350 Hz, Q 14 over tension 0.65..1.05)
// (3) Graphite DANGER creak (tension > 0.84, 210-340 Hz FM triangle/sine groan bursts)
// (4) SLACK drop-out (tension < 0.15 for > 0.25 s: line sing muted + hollow 380 Hz double-rattle)
// (5) Spool-warning tick at dist >= 155 ft
// (6) StereoPannerNode azimuth tracking fish fight x (pan = clamp((x - 0.5) * 1.4, -0.75, 0.75))
export function setDrag(tension, active, opts = {}) {
  const a = ctx(); if (!a || !graph) return;
  if (!active) { stopDrag(); return; }
  const now = a.currentTime;
  const dt = clamp(opts.dt ?? (1 / 60), 0.001, 0.1);
  const payout = Math.max(0, opts.payout || 0);
  const surge = !!opts.surge;
  const smoothDrag = !!opts.smoothDrag;
  const distFt = opts.dist || 0;
  const slackT = opts.slackT || 0;
  const sp = computeSpatialParams({ x: opts.x, heading: opts.heading, dFt: distFt });
  if (!drag) {
    let foleyOut = graph.buses.foley;
    let cueOut = graph.buses.cue;
    let panner = null, cuePanner = null;
    if (typeof a.createStereoPanner === 'function') {
      panner = a.createStereoPanner();
      panner.pan.setValueAtTime(sp.pan, now);
      panner.connect(graph.buses.foley);
      foleyOut = panner;
      cuePanner = a.createStereoPanner();
      cuePanner.pan.setValueAtTime(sp.pan, now);
      cuePanner.connect(graph.buses.cue);
      cueOut = cuePanner;
    }

    // Continuous Layer 2: Taut line sing (looped shared pink noise -> BPF 550-1350 Hz, Q 14)
    const singSrc = a.createBufferSource();
    singSrc.buffer = graph.noise.pink;
    singSrc.loop = true;
    const singF = a.createBiquadFilter();
    singF.type = 'bandpass';
    singF.frequency.setValueAtTime(550, now);
    singF.Q.setValueAtTime(14, now);
    const singG = a.createGain();
    singG.gain.setValueAtTime(MUTE_GAIN, now);
    singSrc.connect(singF); singF.connect(singG); singG.connect(foleyOut);
    singSrc.start(now, Math.random() * 0.5 * NOISE_SEC);

    // Continuous subtle graphite tension carrier (triangle + sine FM bed, zero sawtooth!)
    const bedO = a.createOscillator();
    bedO.type = 'triangle';
    bedO.frequency.setValueAtTime(220, now);
    const bedF = a.createBiquadFilter();
    bedF.type = 'bandpass';
    bedF.frequency.setValueAtTime(280, now);
    bedF.Q.setValueAtTime(2.0, now);
    const bedG = a.createGain();
    bedG.gain.setValueAtTime(MUTE_GAIN, now);
    bedO.connect(bedF); bedF.connect(bedG); bedG.connect(foleyOut);
    bedO.start(now);

    drag = {
      o: bedO,
      g: singG,
      gains: [singG, bedG],
      nodes: [singSrc, bedO],
      singF, singG, bedO, bedF, bedG,
      panner, cuePanner, foleyOut, cueOut,
      pawlPhase: 0,
      creakCd: 0,
      slackCd: 0,
      spoolCd: 0,
      lowSlackT: 0,
    };
  }
  if (drag.panner) drag.panner.pan.setTargetAtTime(sp.pan, now, 0.04);
  if (drag.cuePanner) drag.cuePanner.pan.setTargetAtTime(sp.pan, now, 0.04);
  dragStats.pan = +sp.pan.toFixed(4);

  const slack = tension < 0.15;
  drag.lowSlackT = slack ? (slackT > 0 ? slackT : drag.lowSlackT + dt) : 0;

  // Layer 2: Taut line sing rises smoothly over tension 0.65..1.05; drops to 0 on SLACK
  const singHz = 550 + clamp((tension - 0.55) / 0.5, 0, 1) * 800;
  const singLvl = slack ? MUTE_GAIN : (tension > 0.65 ? 0.015 + clamp((tension - 0.65) / 0.4, 0, 1) * 0.14 : 0.008);
  drag.singF.frequency.setTargetAtTime(singHz, now, 0.04);
  drag.singG.gain.setTargetAtTime(singLvl, now, 0.04);
  dragStats.lineSingHz = Math.round(singHz);

  // Continuous low graphite resonance hum (triangle, strictly non-sawtooth)
  const bedHz = 210 + clamp(tension, 0, 1.1) * 115;
  const bedLvl = tension > 0.78 ? 0.012 + clamp((tension - 0.78) / 0.3, 0, 1) * 0.045 : MUTE_GAIN;
  drag.bedO.frequency.setTargetAtTime(bedHz, now, 0.05);
  drag.bedF.frequency.setTargetAtTime(bedHz * 1.1, now, 0.05);
  drag.bedG.gain.setTargetAtTime(bedLvl, now, 0.05);

  // Layer 1: Payout-coupled metallic slipping-drag clicker pawl (18-55 Hz)
  const slipping = payout > 0.25 || tension > 0.55 || surge;
  if (slipping && !slack) {
    const rateHz = clamp(18 + clamp(payout / 14, 0, 1) * 26 + (surge ? 11 : 0) + Math.max(0, tension - 0.65) * 18, 18, 55);
    drag.pawlPhase += dt * rateHz;
    if (drag.pawlPhase >= 1) {
      drag.pawlPhase = drag.pawlPhase % 1;
      triggerDragPawl(graph, drag.foleyOut, now, tension, smoothDrag, Math.random);
    }
  } else {
    drag.pawlPhase = 0;
  }

  // Layer 3: Graphite DANGER creak bursts (tension > 0.84)
  drag.creakCd = Math.max(0, drag.creakCd - dt);
  if (tension > 0.84 && drag.creakCd <= 0) {
    triggerGraphiteCreak(graph, drag.cueOut, now, tension, Math.random);
    drag.creakCd = 0.24 + Math.random() * 0.16;
  }

  // Layer 4: SLACK hollow 380 Hz double-rattle pulse (tension < 0.15 for > 0.25 s)
  drag.slackCd = Math.max(0, drag.slackCd - dt);
  if (drag.lowSlackT > 0.25 && drag.slackCd <= 0) {
    triggerSlackRattle(graph, drag.cueOut, now, Math.random);
    drag.slackCd = 0.45;
  }

  // Layer 5: Spool-warning tick at dist >= 155 ft
  drag.spoolCd = Math.max(0, drag.spoolCd - dt);
  if (distFt >= 155 && drag.spoolCd <= 0) {
    triggerSpoolTick(graph, drag.cueOut, now, Math.random);
    drag.spoolCd = 0.35;
  }
}
export function stopDrag(immediate = false) {
  if (!drag) return;
  const d = drag; drag = null;
  fadeAndStop(d, FADE_CONT);
  void immediate;
}

// ---------- Signature Foley Engine 3: RPM-Ramped Dual-Osc Outboard + Bow-Wake Hull Spray ----------
// Replaces flat 48 Hz sawtooth (CD-WF4-07): 44 Hz idle -> 88/98/108 Hz (50/60/70 mph) over 0.4 s + wake spray + 0.35 s decel
export function startMotor(mph = 50) {
  const a = ctx(); if (!a || !graph || motor) return;
  const now = a.currentTime;
  const targetHz = motorHzForMph(mph);
  motorMph = mph;
  motorTargetHz = targetHz;

  const o1 = a.createOscillator(), o2 = a.createOscillator();
  o1.type = 'triangle';
  o2.type = 'sine';
  o1.frequency.setValueAtTime(44, now);
  o1.frequency.exponentialRampToValueAtTime(targetHz, now + 0.4);
  o2.frequency.setValueAtTime(88.5, now);
  o2.frequency.exponentialRampToValueAtTime(targetHz * 2.012, now + 0.4);

  const lpf = a.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(240, now);
  lpf.frequency.exponentialRampToValueAtTime(620, now + 0.4);
  lpf.Q.setValueAtTime(0.9, now);

  const engG = a.createGain();
  engG.gain.setValueAtTime(MUTE_GAIN, now);
  engG.gain.exponentialRampToValueAtTime(0.11, now + 0.4);

  const o2Trim = a.createGain();
  o2Trim.gain.setValueAtTime(0.45, now);
  o1.connect(lpf);
  o2.connect(o2Trim); o2Trim.connect(lpf);
  lpf.connect(engG); engG.connect(graph.buses.foley);

  // Bow-wake hull-slap spray (shared stereo pink noise BPF 900-2200 Hz)
  const wakeSrc = a.createBufferSource();
  wakeSrc.buffer = graph.noise.pink;
  wakeSrc.loop = true;
  const wakeF = a.createBiquadFilter();
  wakeF.type = 'bandpass';
  wakeF.frequency.setValueAtTime(950, now);
  wakeF.frequency.exponentialRampToValueAtTime(1650 + (mph - 50) * 18, now + 0.4);
  wakeF.Q.setValueAtTime(1.1, now);
  const wakeG = a.createGain();
  wakeG.gain.setValueAtTime(MUTE_GAIN, now);
  wakeG.gain.exponentialRampToValueAtTime(0.085, now + 0.42);
  wakeSrc.connect(wakeF); wakeF.connect(wakeG); wakeG.connect(graph.buses.foley);

  o1.start(now); o2.start(now); wakeSrc.start(now, Math.random() * 0.5 * NOISE_SEC);
  motor = { o: o1, g: engG, o1, o2, lpf, wakeF, gains: [engG, wakeG], nodes: [o1, o2, wakeSrc], mph, targetHz };
}
export function stopMotor(immediate = false) {
  if (!motor) return;
  const m = motor; motor = null;
  if (!immediate && ac && m.o1 && m.o2 && m.lpf) {
    const now = ac.currentTime;
    try {
      m.o1.frequency.setTargetAtTime(46, now, 0.11);
      m.o2.frequency.setTargetAtTime(92.5, now, 0.11);
      m.lpf.frequency.setTargetAtTime(220, now, 0.11);
    } catch (e) { /* ignore */ }
  }
  fadeAndStop(m, immediate ? FADE_CONT : 0.35);
}

// ---------- offline verification hooks (render-audio.mjs / full-volume.mjs) ----------
// Soundscape-first design (CD-WF6-03): no continuous synthesized music loops; exposes cues + continuous ambient beds.
const AMBIENCE_PRESETS = Object.freeze({
  ambDockside: { mode: 'dockside', lake: 'catherine', spotType: 'ramp', sky: 'clear', wind: 3, gen: false },
  ambLakeCalm: { mode: 'lake', lake: 'hamilton', spotType: 'point', sky: 'clear', wind: 6, gen: false },
  ambRain: { mode: 'lake', lake: 'hamilton', spotType: 'point', sky: 'rain', wind: 9, gen: false },
  ambStorm: { mode: 'lake', lake: 'ouachita', spotType: 'open', sky: 'storm', wind: 13, gen: false },
  ambSnow: { mode: 'lake', lake: 'degray', spotType: 'cove', sky: 'snow', wind: 4, gen: false },
  ambTailrace: { mode: 'lake', lake: 'catherine', spotType: 'tailrace', sky: 'clear', wind: 4, gen: false, inSpot: true, forceVenue: true },
  ambTailraceGen: { mode: 'lake', lake: 'catherine', spotType: 'tailrace', sky: 'clear', wind: 4, gen: true, inSpot: true, forceVenue: true },
  ambPavilion: { mode: 'pavilion', lake: 'hamilton', spotType: 'ramp', sky: 'clear', wind: 3, gen: false },
});
const WILDLIFE_OFFLINE = Object.freeze({
  wildlifeBird: buildWildlifeBird,
  wildlifeInsect: buildWildlifeInsect,
  wildlifeEagle: buildWildlifeEagle,
  thunder: buildThunderRoll,
});
const AMBIENCE_NAMES = Object.freeze([...Object.keys(AMBIENCE_PRESETS), ...Object.keys(WILDLIFE_OFFLINE)]);

function scheduleOfflineAmbience(g, t0, dur, env = {}) {
  const prof = computeAmbienceProfile(env);
  const fadeIn = Math.min(0.06, dur * 0.15);
  const fadeOut = Math.min(0.08, dur * 0.15);
  const envVoice = (v, targetGainVal) => {
    const p = v.g.gain;
    const pk = Math.max(MUTE_GAIN * 2, targetGainVal);
    p.setValueAtTime(MUTE_GAIN, t0);
    p.linearRampToValueAtTime(pk, t0 + fadeIn);
    p.setValueAtTime(pk, Math.max(t0 + fadeIn + 0.01, t0 + dur - fadeOut));
    p.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  };
  if (prof.water) {
    const v = createNoiseBedVoice(g, 'pink', prof.water, MUTE_GAIN, t0, 0.15, dur);
    envVoice(v, prof.water.gain);
  }
  if (prof.weather) {
    const v = createNoiseBedVoice(g, 'pink', prof.weather, MUTE_GAIN, t0, 1.15, dur);
    envVoice(v, prof.weather.gain);
  }
  if (prof.venue) {
    const v = prof.venue.kind === 'pavilion'
      ? createPavilionBedVoice(g, prof.venue, MUTE_GAIN, t0, 0.65, dur)
      : createNoiseBedVoice(g, 'brown', prof.venue, MUTE_GAIN, t0, 0.45, dur);
    envVoice(v, prof.venue.gain);
  }
  return prof;
}

export function audioList() {
  return { music: [], ambience: [...AMBIENCE_NAMES], cues: [...CUE_NAMES, 'drag', 'dragDanger', 'dragSlack', 'motor'] };
}

function scheduleOfflineDrag(g, t0, dur, opt = {}) {
  const oc = g.ac;
  const tension = typeof opt === 'number' ? opt : (opt.tension ?? 0.85);
  const smoothDrag = !!(opt && opt.smoothDrag);
  const surge = opt && opt.surge !== undefined ? !!opt.surge : tension >= 0.80;
  const slack = tension < 0.15;
  const rnd = seededPrng((opt && opt.seed) || 41);
  const sp = computeSpatialParams(typeof opt === 'object' ? opt : {});

  let foleyOut = g.buses.foley;
  let cueOut = g.buses.cue;
  if (typeof oc.createStereoPanner === 'function') {
    const panF = oc.createStereoPanner();
    panF.pan.setValueAtTime(sp.pan, t0);
    panF.connect(g.buses.foley);
    foleyOut = panF;
    const panC = oc.createStereoPanner();
    panC.pan.setValueAtTime(sp.pan, t0);
    panC.connect(g.buses.cue);
    cueOut = panC;
  }

  // Layer 2: Taut line sing (pink noise BPF 550->1350 Hz, Q 14)
  if (!slack) {
    const singSrc = oc.createBufferSource();
    singSrc.buffer = g.noise.pink;
    singSrc.loop = true;
    const singF = oc.createBiquadFilter();
    singF.type = 'bandpass';
    singF.frequency.setValueAtTime(550 + clamp((tension - 0.55) / 0.5, 0, 1) * 800, t0);
    singF.Q.setValueAtTime(14, t0);
    const singG = oc.createGain();
    const lvl = tension > 0.65 ? 0.015 + clamp((tension - 0.65) / 0.4, 0, 1) * 0.14 : 0.01;
    singG.gain.setValueAtTime(MUTE_GAIN, t0);
    singG.gain.linearRampToValueAtTime(lvl, t0 + 0.03);
    singG.gain.setValueAtTime(lvl, Math.max(t0 + 0.04, t0 + dur - 0.05));
    singG.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
    singSrc.connect(singF); singF.connect(singG); singG.connect(foleyOut);
    singSrc.start(t0, 0.1, dur + 0.02);

    // Layer 1: Payout-coupled metallic clicker pawl train (18-55 Hz)
    const rateHz = clamp(18 + (surge ? 16 : 6) + Math.max(0, tension - 0.65) * 20, 18, 55);
    const step = 1 / rateHz;
    for (let t = t0; t < t0 + dur - 0.02; t += step) {
      triggerDragPawl(g, foleyOut, t, tension, smoothDrag, rnd);
    }
    // Layer 3: Graphite DANGER creak if tension > 0.84
    if (tension > 0.84) {
      for (let t = t0 + 0.04; t < t0 + dur - 0.2; t += 0.28) {
        triggerGraphiteCreak(g, cueOut, t, tension, rnd);
      }
    }
  } else {
    // Layer 4: SLACK hollow 380 Hz double-rattle
    for (let t = t0 + 0.03; t < t0 + dur - 0.1; t += 0.45) {
      triggerSlackRattle(g, cueOut, t, rnd);
    }
  }
  return sp;
}

function scheduleOfflineMotor(g, t0, dur, opt = {}) {
  const oc = g.ac;
  const mph = (opt && opt.mph) || 50;
  const targetHz = motorHzForMph(mph);
  const rampT = Math.min(0.4, dur * 0.35);
  const o1 = oc.createOscillator(), o2 = oc.createOscillator();
  o1.type = 'triangle'; o2.type = 'sine';
  o1.frequency.setValueAtTime(44, t0);
  o1.frequency.exponentialRampToValueAtTime(targetHz, t0 + rampT);
  o2.frequency.setValueAtTime(88.5, t0);
  o2.frequency.exponentialRampToValueAtTime(targetHz * 2.012, t0 + rampT);
  const lpf = oc.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(240, t0);
  lpf.frequency.exponentialRampToValueAtTime(620, t0 + rampT);
  const engG = oc.createGain();
  engG.gain.setValueAtTime(MUTE_GAIN, t0);
  engG.gain.exponentialRampToValueAtTime(0.11, t0 + rampT);
  engG.gain.setValueAtTime(0.11, Math.max(t0 + rampT + 0.02, t0 + dur - 0.12));
  engG.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  const o2Trim = oc.createGain(); o2Trim.gain.setValueAtTime(0.45, t0);
  o1.connect(lpf); o2.connect(o2Trim); o2Trim.connect(lpf);
  lpf.connect(engG); engG.connect(g.buses.foley);

  const wakeSrc = oc.createBufferSource();
  wakeSrc.buffer = g.noise.pink;
  wakeSrc.loop = true;
  const wakeF = oc.createBiquadFilter();
  wakeF.type = 'bandpass';
  wakeF.frequency.setValueAtTime(950, t0);
  wakeF.frequency.exponentialRampToValueAtTime(1650 + (mph - 50) * 18, t0 + rampT);
  wakeF.Q.setValueAtTime(1.1, t0);
  const wakeG = oc.createGain();
  wakeG.gain.setValueAtTime(MUTE_GAIN, t0);
  wakeG.gain.exponentialRampToValueAtTime(0.085, t0 + rampT);
  wakeG.gain.setValueAtTime(0.085, Math.max(t0 + rampT + 0.02, t0 + dur - 0.12));
  wakeG.gain.exponentialRampToValueAtTime(MUTE_GAIN, t0 + dur);
  wakeSrc.connect(wakeF); wakeF.connect(wakeG); wakeG.connect(g.buses.foley);

  o1.start(t0); o2.start(t0); wakeSrc.start(t0, 0.2, dur + 0.02);
  o1.stop(t0 + dur + 0.02); o2.stop(t0 + dur + 0.02);
}

export async function audioRender(name, seconds = 2, wantWav = false, opt = {}) {
  const OC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  if (!OC || !name) return null;
  const raw = String(name);
  const cueName = raw.startsWith('cue:') ? raw.slice(4) : raw.startsWith('ambience:') ? raw.slice(9) : raw;
  const isAmbPreset = !!AMBIENCE_PRESETS[cueName];
  const isWildlife = !!WILDLIFE_OFFLINE[cueName];
  const known = cueName === 'mix' || cueName === 'drag' || cueName === 'dragDanger' || cueName === 'dragSlack' || cueName === 'motor' || cueName === 'duckProbe' || cueName === 'stateDuckProbe' || isAmbPreset || isWildlife || !!CUE_BUILDERS[cueName];
  if (!known) return null;
  const rate = opt.rate || 44100;
  const secs = Math.max(0.25, Math.min(64, Number(seconds) || 2));
  const fv = typeof window !== 'undefined' && window.__FV ? window.__FV : null;
  const vol = opt.vol != null ? opt.vol : (fv && fv.vol != null ? fv.vol : AUDIO.vol);
  const ambVol = opt.ambVol != null ? opt.ambVol : (fv && fv.ambVol != null ? fv.ambVol : AUDIO.ambVol);
  const clampedVol = Math.max(0, Math.min(1, Number(vol)));
  const clampedAmb = Math.max(0, Math.min(1, Number(ambVol)));
  const rnd = seededPrng(opt.seed ?? 7);
  const effTier = opt.tier != null ? (opt.tier === 'high' ? 'high' : 'low') : audioTier;
  const effSpace = SPACE_PRESETS[opt.space] != null ? opt.space : spacePreset;
  const oc = new OC(2, Math.ceil(rate * secs), rate);
  const offGraph = buildGraph(oc, clampedVol * MASTER_TRIM, clampedAmb, false, { tier: effTier, space: effSpace, glue: opt.glue });
  const t0 = 0.02;
  let spUsed = null;
  let ambBuilt = null;
  let stingerMeta = null;
  if (cueName === 'mix') {
    const list = Array.isArray(opt.cues) && opt.cues.length ? opt.cues : ['fanfare', 'cheer', 'bite', 'splash'];
    if (opt.ambience && AMBIENCE_PRESETS[opt.ambience]) {
      ambBuilt = scheduleOfflineAmbience(offGraph, t0, Math.max(0.4, secs - 0.08), { ...AMBIENCE_PRESETS[opt.ambience], ...opt });
    }
    for (const n of list) {
      if (CUE_BUILDERS[n]) {
        const routed = spatializeDst(offGraph, busFor(offGraph, n), t0, n, opt);
        CUE_BUILDERS[n](offGraph, routed.dst, t0, rnd, opt);
      }
    }
    if (opt.drag !== false) spUsed = scheduleOfflineDrag(offGraph, t0, Math.max(0.4, secs - 0.1), { tension: opt.tension ?? 0.95, surge: true, seed: opt.seed ?? 41, x: opt.x, heading: opt.heading });
  } else if (isAmbPreset) {
    const baseEnv = AMBIENCE_PRESETS[cueName];
    const mergedEnv = {
      ...baseEnv,
      ...(opt.lake != null ? { lake: opt.lake } : {}),
      ...(opt.spotType != null ? { spotType: opt.spotType } : {}),
      ...(opt.sky != null ? { sky: opt.sky } : {}),
      ...(opt.wind != null ? { wind: opt.wind } : {}),
      ...(opt.gen != null ? { gen: !!opt.gen } : {}),
    };
    ambBuilt = scheduleOfflineAmbience(offGraph, t0, Math.max(0.25, secs - 0.06), mergedEnv);
  } else if (isWildlife) {
    WILDLIFE_OFFLINE[cueName](offGraph, offGraph.buses.ambience, t0, rnd);
  } else if (cueName === 'duckProbe') {
    // Constant 500 Hz bed on ambienceBus with a -6 dB duck triggered at t=0.25s to verify sidechain attenuation
    const o = oc.createOscillator(), gn = oc.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(500, 0);
    gn.gain.setValueAtTime(0.3, 0);
    o.connect(gn); gn.connect(offGraph.buses.ambience);
    o.start(0); o.stop(secs);
    duckAmbience(offGraph, 0.25, 0.25, 0.015, 0.28);
  } else if (cueName === 'stateDuckProbe') {
    // Steady 500 Hz bed on ambienceBus verifying CLIMAX_FIGHT -6 dB duck over 180 ms (t=0.35s) and +6 dB 500 ms recovery (t=0.95s)
    const o = oc.createOscillator(), gn = oc.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(500, 0);
    gn.gain.setValueAtTime(0.3, 0);
    o.connect(gn); gn.connect(offGraph.buses.ambience);
    o.start(0); o.stop(secs);
    applyFightDuck(offGraph, true, 0.35, FIGHT_DUCK_SEC);
    applyFightDuck(offGraph, false, 0.95, FIGHT_RECOVER_SEC);
  } else if (cueName === 'drag') {
    spUsed = scheduleOfflineDrag(offGraph, t0, Math.max(0.2, secs - 0.06), { tension: opt.tension ?? 0.82, smoothDrag: !!opt.smoothDrag, surge: opt.surge ?? true, seed: opt.seed ?? 41, x: opt.x, heading: opt.heading });
  } else if (cueName === 'dragDanger') {
    spUsed = scheduleOfflineDrag(offGraph, t0, Math.max(0.3, secs - 0.06), { tension: opt.tension ?? 0.94, smoothDrag: !!opt.smoothDrag, surge: true, seed: opt.seed ?? 41, x: opt.x, heading: opt.heading });
  } else if (cueName === 'dragSlack') {
    spUsed = scheduleOfflineDrag(offGraph, t0, Math.max(0.3, secs - 0.06), { tension: 0.08, surge: false, seed: opt.seed ?? 41, x: opt.x, heading: opt.heading });
  } else if (cueName === 'motor') {
    scheduleOfflineMotor(offGraph, t0, Math.max(0.2, secs - 0.06), { mph: opt.mph ?? 50 });
  } else {
    const routed = spatializeDst(offGraph, busFor(offGraph, cueName), t0, cueName, opt);
    spUsed = routed.sp;
    const meta = CUE_BUILDERS[cueName](offGraph, routed.dst, t0, rnd, opt);
    if (meta && typeof meta === 'object') stingerMeta = meta;
  }
  const buf = await oc.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  let peak = 0, mid = 0, side = 0, sumL = 0, sumR = 0, run = 0, longest = 0, clippedSamples = 0;
  const secRms = [];
  for (let s = 0; s * rate < n; s++) {
    const end = Math.min(n, (s + 1) * rate); let e = 0;
    for (let i = s * rate; i < end; i++) {
      const lv = L[i], rv = R[i];
      const a = (lv + rv) / 2, d = (lv - rv) / 2, p = Math.max(Math.abs(lv), Math.abs(rv));
      if (p > peak) peak = p;
      if (p >= 1.0) clippedSamples++;
      e += a * a; side += d * d; sumL += lv * lv; sumR += rv * rv;
    }
    mid += e; const r = Math.sqrt(e / Math.max(1, end - s * rate)); secRms.push(+r.toFixed(5));
    if (r < 0.001) { run++; longest = Math.max(longest, run); } else run = 0;
  }
  const rms = Math.sqrt(mid / Math.max(1, n));
  const rmsL = Math.sqrt(sumL / Math.max(1, n));
  const rmsR = Math.sqrt(sumR / Math.max(1, n));
  const panBalance = (rmsR - rmsL) / Math.max(1e-9, rmsR + rmsL);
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
    rmsL: +rmsL.toFixed(5),
    rmsR: +rmsR.toFixed(5),
    panBalance: +panBalance.toFixed(4),
    peakDb: db(peak),
    rmsDb: db(rms),
    longestSilence: longest,
    stereo: +(Math.sqrt(side / Math.max(1, n)) / (rms || 1)).toFixed(3),
    clippedSamples,
    secs: secRms,
    attackProfile,
    built: {
      name: cueName,
      bus: isAmbPreset || isWildlife ? 'ambience' : (CUE_BUS[cueName] || cueName),
      vol: clampedVol,
      ambVol: clampedAmb,
      rate,
      limiter: true,
      sharedBuffers: 3,
      ...(stingerMeta ? { stinger: stingerMeta } : {}),
      ...(ambBuilt ? {
        ambience: {
          mode: ambBuilt.mode,
          lake: ambBuilt.lake,
          spotType: ambBuilt.spotType,
          sky: ambBuilt.sky,
          wind: ambBuilt.wind,
          gen: ambBuilt.gen,
          waterGain: +ambBuilt.water.gain.toFixed(4),
          weatherGain: ambBuilt.weather ? +ambBuilt.weather.gain.toFixed(4) : 0,
          venueKind: ambBuilt.venue ? ambBuilt.venue.kind : null,
          venueGain: ambBuilt.venue ? +ambBuilt.venue.gain.toFixed(4) : 0,
        },
      } : {}),
      spatial: {
        tier: effTier,
        space: effSpace,
        glueWetGain: opt.glue === false ? 0 : GLUE_WET_GAIN,
        convolverActive: !!offGraph.convolver,
        convolverSec: (offGraph.convolver && offGraph.convolver.buffer) ? +offGraph.convolver.buffer.duration.toFixed(3) : 0,
        convolverSend: offGraph.convolver ? SPACE_PRESETS[effSpace] : 0,
        ...(spUsed ? {
          pan: +spUsed.pan.toFixed(4),
          dFt: +spUsed.dFt.toFixed(2),
          lowGain: +spUsed.lowGain.toFixed(4),
          highGain: +spUsed.highGain.toFixed(4),
          highLpfHz: Math.round(spUsed.highLpfHz),
          subLpfHz: spUsed.subLpfHz != null ? Math.round(spUsed.subLpfHz) : null,
        } : {}),
      },
    },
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
