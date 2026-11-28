// WebAudio 5-bus DSP, limiter, shared noise buffers, Foley engines, 29-cue wiring, and loudness calibration tests (W3-B11).
import { quick, fishAt, castTo, waitFor } from './helpers.mjs';

function decodeWavMono(b64) {
  const raw = Buffer.from(b64, 'base64');
  const rate = raw.readUInt32LE(24);
  const dataOff = 44;
  const frames = Math.floor((raw.length - dataOff) / 4);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const l = raw.readInt16LE(dataOff + i * 4) / 32768;
    const r = raw.readInt16LE(dataOff + i * 4 + 2) / 32768;
    out[i] = (l + r) * 0.5;
  }
  return { rate, samples: out };
}

function windowRms(samples, rate, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * rate));
  const i1 = Math.min(samples.length, Math.floor(t1 * rate));
  let e = 0;
  for (let i = i0; i < i1; i++) e += samples[i] * samples[i];
  return Math.sqrt(e / Math.max(1, i1 - i0));
}

function windowZcrHz(samples, rate, t0, t1) {
  const i0 = Math.max(1, Math.floor(t0 * rate));
  const i1 = Math.min(samples.length, Math.floor(t1 * rate));
  let zc = 0;
  for (let i = i0; i < i1; i++) {
    if ((samples[i - 1] <= 0 && samples[i] > 0) || (samples[i - 1] >= 0 && samples[i] < 0)) zc++;
  }
  const dur = Math.max(1e-6, (i1 - i0) / rate);
  return zc / (2 * dur);
}

export const tests = [
  {
    name: '5-bus DSP, pre-fader limiter, shared noise buffers, sidechain ducking, and upward Minnaert plop (W4-S4-04)',
    initScript: () => {
      const spy = { createBufferCalls: 0, compressors: [], biquads: [], connections: [] };
      window.__dspSpy = spy;
      const Base = window.AudioContext || window.webkitAudioContext;
      if (!Base) return;
      class DspSpyContext extends Base {
        createBuffer(ch, len, rate) {
          spy.createBufferCalls++;
          return super.createBuffer(ch, len, rate);
        }
        createDynamicsCompressor() {
          const c = super.createDynamicsCompressor();
          spy.compressors.push(c);
          return c;
        }
        createBiquadFilter() {
          const f = super.createBiquadFilter();
          spy.biquads.push(f);
          return f;
        }
      }
      window.AudioContext = DspSpyContext;
      if (window.webkitAudioContext) window.webkitAudioContext = DspSpyContext;
    },
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      // Real click unlocks AudioContext and builds 5-bus graph + 3 shared stereo noise buffers
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      t.equal(s.audio.buses, ['ambience', 'foley', 'cue', 'ui', 'stinger'], '5 logical sub-buses created');
      t.equal(s.audio.sharedBuffers, ['white', 'pink', 'brown'], 'shared white/pink/brown stereo noise buffers pre-generated');
      t.equal(s.audio.bufferAllocs, 3, 'exactly 3 noise buffers allocated at AudioContext init');
      const dsp = await t.page.evaluate(() => {
        const sp = window.__dspSpy;
        const c = sp.compressors[0];
        return {
          createBufferCalls: sp.createBufferCalls,
          compressorCount: sp.compressors.length,
          limiter: c ? {
            threshold: c.threshold.value,
            knee: c.knee.value,
            ratio: c.ratio.value,
            attack: +c.attack.value.toFixed(4),
            release: +c.release.value.toFixed(4),
          } : null,
          hpf35: sp.biquads.some((f) => f.type === 'highpass' && Math.abs(f.frequency.value - 35) < 1),
          shelf7500: sp.biquads.some((f) => f.type === 'highshelf' && Math.abs(f.frequency.value - 7500) < 10 && f.gain.value <= -2),
          ambDip380: sp.biquads.some((f) => f.type === 'peaking' && Math.abs(f.frequency.value - 380) < 10 && f.gain.value <= -2.5),
        };
      });
      t.equal(dsp.createBufferCalls, 3, 'AudioContext.createBuffer called only 3 times during init');
      t.equal(dsp.compressorCount, 1, 'master DynamicsCompressorNode present');
      t.equal(dsp.limiter, { threshold: -3, knee: 6, ratio: 12, attack: 0.002, release: 0.12 }, 'limiter configured to -3 dB / knee 6 / 12:1 / 2 ms / 120 ms');
      t.equal([dsp.hpf35, dsp.shelf7500, dsp.ambDip380], [true, true, true], 'master 35 Hz HPF, -2.5 dB @ 7.5 kHz high-shelf, and -3 dB @ 380 Hz ambience dip present');

      // Fire repeated noise cues (cast, plop, hook, snap, splash, bite) -> zero new createBuffer() allocations!
      await fishAt(t, 'h-docks');
      for (let i = 0; i < 3; i++) {
        await castTo(t, 0.45 + i * 0.05, 0.35);
        await t.game('act', 'forceBite', 'largemouth', 4.0);
        await t.game('act', 'setHook');
        await t.game('act', 'land');
        await t.game('act', 'keep');
      }
      const after = await t.page.evaluate(() => ({ createBufferCalls: window.__dspSpy.createBufferCalls, audio: window.__game.getState().audio }));
      t.equal(after.createBufferCalls, 3, 'zero per-trigger AudioBuffer allocations across repeated casts/splashes/bites/hooks');
      t.equal(after.audio.bufferAllocs, 3, 'audioDebug.bufferAllocs remains 3');
      t.expect(after.audio.duckCount >= 3, `urgent bite cues trigger ambienceBus sidechain ducking (duckCount=${after.audio.duckCount})`);

      // Verify real PCM -6 dB sidechain ducking on ambienceBus via offline duckProbe
      const duckRes = await t.game('audioRender', 'duckProbe', 0.95, true, { vol: 0.8, ambVol: 1.0 });
      const duckPcm = decodeWavMono(duckRes.wav);
      const rmsPre = windowRms(duckPcm.samples, duckPcm.rate, 0.06, 0.22);
      const rmsDuck = windowRms(duckPcm.samples, duckPcm.rate, 0.30, 0.48);
      const rmsPost = windowRms(duckPcm.samples, duckPcm.rate, 0.78, 0.92);
      const duckRatio = rmsDuck / Math.max(1e-6, rmsPre);
      t.expect(rmsPre > 0.05 && duckRatio >= 0.42 && duckRatio <= 0.62 && rmsPost > rmsDuck * 1.4,
        `ambienceBus sidechain ducks ~-6 dB and recovers cleanly (pre=${rmsPre.toFixed(4)}, duck=${rmsDuck.toFixed(4)}, ratio=${duckRatio.toFixed(3)}, post=${rmsPost.toFixed(4)})`);

      // Verify upward Minnaert bubble chirp on plop (240 -> 620 Hz; pitch rises instead of falling)
      const plopRes = await t.game('audioRender', 'plop', 0.35, true, { vol: 0.8, seed: 17 });
      const plopPcm = decodeWavMono(plopRes.wav);
      const earlyHz = windowZcrHz(plopPcm.samples, plopPcm.rate, 0.028, 0.068);
      const lateHz = windowZcrHz(plopPcm.samples, plopPcm.rate, 0.11, 0.175);
      t.expect(earlyHz > 180 && earlyHz < 520 && lateHz > earlyHz * 1.35,
        `plop sweeps upward like a Minnaert bubble (early=${Math.round(earlyHz)} Hz -> late=${Math.round(lateHz)} Hz)`);

      // Verify full-volume 0-clipping invariant through offline DynamicsCompressorNode + soft-clip guard
      const list = await t.game('audioList');
      t.expect(Array.isArray(list.cues) && list.cues.length >= 17, `audioList exposes ${list.cues.length} cues`);
      const worstMix = await t.game('audioRender', 'mix', 2.0, false, { vol: 1.0, ambVol: 1.0, cues: ['fanfare', 'cheer', 'bite', 'splash', 'snap', 'siren', 'warn'] });
      t.expect(worstMix && worstMix.clippedSamples === 0 && worstMix.peak > 0.1 && worstMix.peak < 0.92,
        `worst-case 7-cue + drag mix at vol=1.0 never clips (peak=${worstMix && worstMix.peak}, clipped=${worstMix && worstMix.clippedSamples})`);
    },
  },
];
