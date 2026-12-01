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

function windowHfRatio(samples, rate, t0, t1) {
  const i0 = Math.max(1, Math.floor(t0 * rate));
  const i1 = Math.min(samples.length, Math.floor(t1 * rate));
  let e = 0, de = 0;
  for (let i = i0; i < i1; i++) {
    const s = samples[i];
    const ds = s - samples[i - 1];
    e += s * s;
    de += ds * ds;
  }
  return Math.sqrt(de / Math.max(1e-12, e));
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
      const expectedInitBuffers = s.audio.convolverActive ? 4 : 3;
      t.equal(s.audio.bufferAllocs, expectedInitBuffers, `exactly ${expectedInitBuffers} buffers allocated at AudioContext init (3 noise${s.audio.convolverActive ? ' + 1 static IR' : ''})`);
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
      t.equal(dsp.createBufferCalls, expectedInitBuffers, `AudioContext.createBuffer called only ${expectedInitBuffers} times during init`);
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
      t.equal(after.createBufferCalls, expectedInitBuffers, 'zero per-trigger AudioBuffer allocations across repeated casts/splashes/bites/hooks');
      t.equal(after.audio.bufferAllocs, expectedInitBuffers, `audioDebug.bufferAllocs remains ${expectedInitBuffers}`);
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
  {
    name: '4 signature procedural Foley engines: Baitcaster Drag & Creaker, speed-synced retrieve, RPM outboard, and 4-material UI (W4-S4-03)',
    initScript: () => {
      const spy = { oscTypes: [] };
      window.__foleySpy = spy;
      const Base = window.AudioContext || window.webkitAudioContext;
      if (!Base) return;
      class FoleySpyContext extends Base {
        createOscillator() {
          const o = super.createOscillator();
          const origStart = o.start.bind(o);
          o.start = (...args) => { spy.oscTypes.push(o.type); return origStart(...args); };
          return o;
        }
      }
      window.AudioContext = FoleySpyContext;
      if (window.webkitAudioContext) window.webkitAudioContext = FoleySpyContext;
    },
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 61 });
      // Unlock AudioContext via scan click
      await t.page.locator('#mapbar [data-act="scan"]').click();
      await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');

      // 1. 4-Material Lodge UI Palette: ceramic (speed/pins), brass (lure menu), brush (pause/help), cedar (primary nav), deny (blocked/ramp fishHere)
      // Attempting fishHere at the ramp triggers uiDeny (cannot fish at ramp)
      await t.game('act', 'fishHere');
      let s = await t.state();
      t.equal(s.audio.lastUiCue, 'uiDeny', 'blocked fishHere at ramp plays Damped Cedar Denial Thud (uiDeny)');
      // Pause button triggers uiBrush
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause modal open');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      s = await t.state();
      t.expect((s.audio.uiCueCounts.uiBrush || 0) >= 1, `modal close/nav fires Field-Guide Page Brush (${JSON.stringify(s.audio.uiCueCounts)})`);

      // 2. RPM-ramped dual-osc outboard + bow-wake hull spray across 50 / 60 / 70 mph tiers (zero raw sawtooth!)
      await t.page.evaluate(() => { window.__foleySpy.oscTypes.length = 0; });
      await t.game('act', 'select', 'h-docks');
      await t.page.locator('#card [data-act="runTo"][data-id="h-docks"]').click();
      s = await waitFor(t, (q) => q.audio.motorActive === true, 2000, '50 mph outboard running');
      t.equal([s.audio.motorMph, s.audio.motorTargetHz], [50, 88], 'base 50 mph outboard ramps to 88 Hz');
      const motorTypes = await t.page.evaluate(() => [...window.__foleySpy.oscTypes]);
      t.equal(motorTypes.includes('sawtooth'), false, `RPM outboard uses zero raw sawtooth oscillators (${JSON.stringify(motorTypes)})`);
      await t.game('act', 'finishAnim');

      // 60 mph motor upgrade -> 98 Hz; 70 mph proMotor upgrade -> 108 Hz
      await t.game('setState', { profile: { upgrades: { motor: true } } });
      await t.game('act', 'select', 'h-channel');
      await t.page.locator('#card [data-act="runTo"][data-id="h-channel"]').click();
      s = await waitFor(t, (q) => q.audio.motorActive === true, 2000, '60 mph outboard running');
      t.equal([s.audio.motorMph, s.audio.motorTargetHz], [60, 98], '60 mph outboard upgrade ramps to 98 Hz');
      await t.game('act', 'finishAnim');

      await t.game('setState', { profile: { upgrades: { motor: true, proMotor: true } } });
      await t.game('act', 'select', 'h-docks');
      await t.page.locator('#card [data-act="runTo"][data-id="h-docks"]').click();
      s = await waitFor(t, (q) => q.audio.motorActive === true, 2000, '70 mph outboard running');
      t.equal([s.audio.motorMph, s.audio.motorTargetHz], [70, 108], '70 mph pro outboard ramps to 108 Hz');
      await t.game('act', 'finishAnim');

      // 3. Deterministic speed-synced mechanical retrieve (6 / 10 / 15 Hz, zero 1800 Hz square ticks!) + brass & ceramic UI cues
      await fishAt(t, 'h-docks');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      await waitFor(t, (q) => !!q.ui.modal, 2000, 'tackle box open');
      s = await t.state();
      t.expect((s.audio.uiCueCounts.uiBrass || 0) >= 1, 'Tackle Box fires Antique Brass Latch (uiBrass)');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      await t.page.locator('#fishbar [data-act="speed"][data-v="slow"]').click();
      s = await t.state();
      t.expect((s.audio.uiCueCounts.uiCeramic || 0) >= 1, 'speed toggle fires Ceramic Guide Detent (uiCeramic)');

      await t.game('pause');
      await castTo(t, 0.5, 0.15);
      await t.page.evaluate(() => { window.__foleySpy.oscTypes.length = 0; });
      const measureSpeed = async (spd) => {
        await t.game('setState', { fish: { speed: spd, lureP: { x: 0.5, y: 0.15, depth: 3 }, reel: true } });
        const before = (await t.state()).audio.reelClicks;
        await t.game('step', 60); // exactly 1.0 s at 60 Hz
        const after = (await t.state()).audio.reelClicks;
        return after - before;
      };
      const cSlow = await measureSpeed('slow');
      const cMed = await measureSpeed('med');
      const cFast = await measureSpeed('fast');
      const reelTypes = await t.page.evaluate(() => [...window.__foleySpy.oscTypes]);
      t.equal(reelTypes.includes('square'), false, `mechanical retrieve uses zero 1800 Hz square waves (${JSON.stringify(reelTypes)})`);
      t.expect(cSlow >= 5 && cSlow <= 7 && cMed >= 9 && cMed <= 11 && cFast >= 14 && cFast <= 16 && cSlow < cMed && cMed < cFast,
        `deterministic REEL_CADENCE retrieve clicks scale cleanly with speed (slow=${cSlow}, med=${cMed}, fast=${cFast})`);

      // Verify reel pitch/gain anti-repetition jitter across seeds in offline audioRender
      const r1 = await t.game('audioRender', 'reel', 0.25, false, { vol: 0.8, seed: 11 });
      const r2 = await t.game('audioRender', 'reel', 0.25, false, { vol: 0.8, seed: 29 });
      t.expect(r1 && r2 && r1.peak > 0.005 && r2.peak > 0.005 && r1.peak !== r2.peak,
        `reel click applies anti-repetition gain/pitch jitter (seed11=${r1 && r1.peak}, seed29=${r2 && r2.peak})`);

      // 4. Baitcaster Drag & Graphite Creaker (zero raw sawtooth; pawl Q 7.0 -> 4.5 Smooth-Drag; DANGER creak; SLACK rattle; spool >= 155 ft tick)
      await t.game('setState', { profile: { upgrades: { reel: false, carbonReel: false } }, fish: { reel: false } });
      await t.game('act', 'forceBite', 'largemouth', 6.5);
      await t.game('act', 'setHook');
      await t.page.evaluate(() => { window.__foleySpy.oscTypes.length = 0; });
      // Standard drag while reeling into a surge pushes tension > 0.84 (DANGER) + spool warning distance
      await t.game('setState', { fish: { reel: true, fight: { tension: 0.92, surge: 0.8, dist: 162, stamina: 0.9, jumpT: 99, surgeT: 99, overT: 0, slackT: 0 } } });
      await t.game('step', 12);
      const sDragStd = await t.state();
      const dragTypes = await t.page.evaluate(() => [...window.__foleySpy.oscTypes]);
      t.equal(dragTypes.includes('sawtooth'), false, `Baitcaster Drag & Creaker uses zero raw sawtooth oscillators (${JSON.stringify(dragTypes)})`);
      t.expect(sDragStd.audio.dragInfo.pawlCount >= 3 && sDragStd.audio.dragInfo.pawlQ === 7.0 && sDragStd.audio.dragInfo.pawlHz >= 2500,
        `standard slipping-drag clicker pawl fires at Q=7.0 (${JSON.stringify(sDragStd.audio.dragInfo)})`);
      t.expect(sDragStd.audio.dragInfo.dangerCount >= 1, `tension > 0.84 triggers Graphite DANGER creak (${JSON.stringify(sDragStd.audio.dragInfo)})`);
      t.expect(sDragStd.audio.dragInfo.spoolTickCount >= 1, `dist >= 155 ft triggers spool-warning tick (${JSON.stringify(sDragStd.audio.dragInfo)})`);

      // Smooth-Drag Reel upgrade softens pawl Q from 7.0 -> 4.5
      await t.game('setState', { profile: { upgrades: { reel: true } }, fish: { fight: { tension: 0.80, surge: 0.5, dist: 80, overT: 0, slackT: 0 } } });
      await t.game('step', 10);
      const sDragSmooth = await t.state();
      t.equal(sDragSmooth.audio.dragInfo.pawlQ, 4.5, 'Smooth-Drag Reel softens clicker pawl filter Q to 4.5');

      // SLACK drop-out (tension < 0.15 for > 0.25 s) triggers hollow 380 Hz double-rattle
      await t.game('setState', { fish: { reel: false, fight: { tension: 0.06, surge: 0, surgeWindup: 0, jump: 0, jumpWindup: 0, dist: 50, slackT: 0.35, overT: 0 } } });
      await t.game('step', 8);
      const sSlack = await t.state();
      t.expect(sSlack.audio.dragInfo.slackCount >= 1, `SLACK tension < 0.15 triggers hollow 380 Hz double-rattle (${JSON.stringify(sSlack.audio.dragInfo)})`);

      // Offline renders of new drag/danger/slack/motor/UI engines all clean and non-clipping at vol=1.0
      for (const n of ['drag', 'dragDanger', 'dragSlack', 'motor', 'uiCedar', 'uiBrass', 'uiCeramic', 'uiBrush', 'uiDeny']) {
        const r = await t.game('audioRender', n, 0.7, false, { vol: 1.0, mph: 70 });
        t.expect(r && r.clippedSamples === 0 && r.peak > 0.01 && r.peak < 0.92,
          `offline audioRender(${n}) clean at vol=1.0 (peak=${r && r.peak}, clipped=${r && r.clippedSamples})`);
      }
      await t.game('resume');
    },
  },
  {
    name: '29+ wired gameplay, world, livewell, shop, and weigh-in audio cues with zero silent/collapsed events (W4-S4-02)',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 73 });
      // 1. Scan fires distinct sonar ping (`scan`)
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      t.expect((s.audio.cueCounts.scan || 0) >= 1, `scan button fires distinct sonar ping (${JSON.stringify(s.audio.cueCounts)})`);

      // 2. Fishing core loop cues: castSweetSpot, cast, plop, twitch (topwater & subsurface), missed, snag/snagPop/snagMiss, foul, back
      await fishAt(t, 'o-milfoil');
      await t.game('pause');
      // castSweetSpot: charge past ringAt < 0.15 (half period ~ 0.55 s = 33 steps)
      await t.game('act', 'charge', 0.5, 0.4, 0);
      await t.game('step', 40);
      s = await t.state();
      t.expect((s.audio.cueCounts.castSweetSpot || 0) >= 1, `cast charge crossing sweet spot fires castSweetSpot (${s.audio.cueCounts.castSweetSpot})`);
      await t.game('setState', { fish: { charge: null } });

      // Cast + plop + topwater twitch
      await t.game('act', 'lure', 'popper');
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'setHook'); // twitch topwater popper
      s = await t.state();
      t.expect((s.audio.cueCounts.cast || 0) >= 1 && (s.audio.cueCounts.plop || 0) >= 1 && (s.audio.cueCounts.twitch || 0) >= 1,
        `cast, plop, and topwater twitch all fire (${JSON.stringify(s.audio.cueCounts)})`);

      // Subsurface twitch + grass foul + missed bite
      await t.game('setState', { fish: { phase: 'aim', lureP: null } });
      await t.game('act', 'lure', 'crankS');
      await castTo(t, 0.5, 0.4);
      const twBefore = (await t.state()).audio.cueCounts.twitch || 0;
      await t.game('act', 'setHook'); // subsurface twitch
      const twAfter = (await t.state()).audio.cueCounts.twitch || 0;
      t.expect(twAfter > twBefore, 'subsurface twitch fires twitch cue');

      // Missed bite fires distinct `missed` cue
      await t.game('act', 'forceBite', 'largemouth', 2.5);
      await t.game('step', 45); // > 0.55 s bite window expires
      s = await t.state();
      t.expect((s.audio.cueCounts.missed || 0) >= 1, `expired bite fires distinct missed cue (${s.audio.cueCounts.missed})`);

      // Snag + Pop-Free success (`snag`, `snagPop`) and Snag miss (`snagMiss`) fire distinct cues (not hook/plop/lost)
      const hookBefore = s.audio.cueCounts.hook || 0;
      const plopBefore = s.audio.cueCounts.plop || 0;
      const lostBefore = s.audio.cueCounts.lost || 0;
      await t.game('act', 'forceSnag', 'brush');
      await t.game('act', 'popSnag');
      await t.game('setState', { fish: { snagImmune: 0 } });
      await t.game('act', 'forceSnag', 'dock');
      await t.game('step', 60); // > 0.90 s snag window expires -> snagMiss
      s = await t.state();
      t.expect((s.audio.cueCounts.snag || 0) >= 2 && (s.audio.cueCounts.snagPop || 0) >= 1 && (s.audio.cueCounts.snagMiss || 0) >= 1,
        `snag, snagPop, and snagMiss fire their own distinct cues (${JSON.stringify(s.audio.cueCounts)})`);
      t.equal([s.audio.cueCounts.hook || 0, s.audio.cueCounts.plop || 0, s.audio.cueCounts.lost || 0], [hookBefore, plopBefore, lostBefore],
        'snag/snagPop/snagMiss no longer collapse onto generic hook/plop/lost');

      // Grass foul fires distinct `foul` cue
      await t.game('setState', { fish: { phase: 'aim', lureP: null, snag: null, fouled: false, grassT: 0 } });
      const sc = await t.game('act', 'spotScene', 'o-milfoil');
      const gCov = sc.cover.find((c) => c.k === 'grass');
      await castTo(t, gCov.x, gCov.y);
      await t.game('setState', { fish: { lureP: { x: gCov.x, y: gCov.y, depth: 2 }, grassT: 0.78, fouled: false, reel: false } });
      await t.game('step', 4);
      s = await t.state();
      t.expect((s.audio.cueCounts.foul || 0) >= 1, `grass-fouled treble fires distinct foul cue (${s.audio.cueCounts.foul})`);

      // Lure return to boat fires distinct `back` cue
      await t.game('setState', { fish: { lureP: { x: 0.5, y: 0.94, depth: 1 }, reel: true } });
      await t.game('step', 3);
      s = await t.state();
      t.expect((s.audio.cueCounts.back || 0) >= 1, `lure return to boat fires distinct back cue (${s.audio.cueCounts.back})`);

      // Fight cues: bite, hook, spoolWarn (distinct from warn), catch, livewellKeep, livewellCull, livewellRelease
      const warnBefore = s.audio.cueCounts.warn || 0;
      await t.game('setState', { fish: { phase: 'aim', lureP: null, fouled: false } });
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 4.5);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { reel: false, fight: { dist: 158, spoolWarn: false, tension: 0.75, surge: 0.5, stamina: 0.9, jumpT: 99, surgeT: 99 } } });
      await t.game('step', 3);
      s = await t.state();
      t.expect((s.audio.cueCounts.spoolWarn || 0) >= 1 && (s.audio.cueCounts.warn || 0) === warnBefore,
        `low-line spool warning fires distinct spoolWarn without collapsing onto dockside warn (${JSON.stringify(s.audio.cueCounts)})`);

      // Livewell keep, release, and cull all fire distinct cues
      await t.game('act', 'land');
      await t.game('act', 'keep');
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 2.2);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.game('act', 'release');
      // Fill remaining livewell slots to trigger a cull
      for (const w of [1.8, 2.0, 2.5, 3.0]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 5.5);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.game('act', 'keep');
      s = await t.state();
      t.expect((s.audio.cueCounts.catch || 0) >= 3 && (s.audio.cueCounts.livewellKeep || 0) >= 1 && (s.audio.cueCounts.livewellRelease || 0) >= 1 && (s.audio.cueCounts.livewellCull || 0) >= 1,
        `catch + livewellKeep/Release/Cull all fire distinct cues (${JSON.stringify(s.audio.cueCounts)})`);

      // World/tournament cues: midday
      await t.game('act', 'leave');
      await t.game('act', 'spend', 120, 'test'); // crosses midday without jumping past D.end
      s = await t.state();
      t.expect((s.audio.cueCounts.midday || 0) >= 1, `Midday Dock Report fires distinct midday bronze chime (${s.audio.cueCounts.midday})`);

      // Verify audioList exposes >= 32 cues and EVERY cue renders cleanly at vol=1.0 with 0 clipping
      const list = await t.game('audioList');
      const required29 = [
        'castSweetSpot', 'cast', 'plop', 'reel', 'twitch', 'bite', 'missed', 'hook',
        'surgeWindup', 'jumpWindup', 'splash', 'snap', 'lost', 'snag', 'snagPop', 'snagMiss',
        'foul', 'back', 'catch', 'livewellKeep', 'livewellCull', 'livewellRelease',
        'scan', 'reveal', 'partner', 'midday', 'warn', 'spoolWarn', 'siren',
        'tick', 'fanfare', 'cheer', 'eagle', 'shimmer', 'shopBuy',
        'uiCedar', 'uiBrass', 'uiCeramic', 'uiBrush', 'uiDeny', 'drag', 'dragDanger', 'dragSlack', 'motor',
      ];
      for (const req of required29) {
        t.expect(list.cues.includes(req), `audioList includes ${req}`);
      }
      for (const n of required29) {
        const r = await t.game('audioRender', n, n === 'siren' || n === 'fanfare' || n === 'cheer' ? 1.5 : 0.6, false, { vol: 1.0, acc: 0.92, bank: true, kind: 'top', w: 5.0 });
        t.expect(r && r.clippedSamples === 0 && r.peak > 0.008 && r.peak < 0.92,
          `audioRender(${n}) clean at vol=1.0 (peak=${r && r.peak}, clipped=${r && r.clippedSamples})`);
      }
      await t.game('resume');
    },
  },
  {
    name: 'default-volume loudness calibration (-18..-6 dBFS bands) & 0-clipping headroom at vol=1.0 (W4-P-N04)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 83 });
      const measure = (name, secs, opt) => t.game('audioRender', name, secs, false, opt);
      // 1. Default volume (0.50) per-bus intelligibility bands
      const uiNames = ['uiCedar', 'uiBrass', 'uiCeramic', 'uiBrush', 'uiDeny'];
      for (const n of uiNames) {
        const r = await measure(n, 0.5, { vol: 0.5, seed: 101 });
        t.expect(r && r.peakDb >= -19.0 && r.peakDb <= -14.5, `UI ${n} at vol=0.5 sits in -18..-16 dBFS band (got ${r && r.peakDb} dBFS, peak=${r && r.peak})`);
      }
      const foleyNames = ['reel', 'drag', 'cast', 'plop', 'splash', 'motor', 'twitch'];
      for (const n of foleyNames) {
        const r = await measure(n, n === 'drag' || n === 'motor' ? 1.2 : 0.6, { vol: 0.5, seed: 101, kind: 'top', w: 5.0, mph: 60 });
        t.expect(r && r.peakDb >= -16.5 && r.peakDb <= -11.0, `Foley ${n} at vol=0.5 sits in -16..-12 dBFS band (got ${r && r.peakDb} dBFS, peak=${r && r.peak})`);
      }
      const urgentNames = ['bite', 'siren', 'snap', 'warn', 'spoolWarn', 'hook'];
      for (const n of urgentNames) {
        const r = await measure(n, n === 'siren' ? 1.5 : 0.6, { vol: 0.5, seed: 101, w: 5.0 });
        t.expect(r && r.peakDb >= -11.0 && r.peakDb <= -6.5, `Urgent ${n} at vol=0.5 sits in -10..-6 dBFS band (got ${r && r.peakDb} dBFS, peak=${r && r.peak})`);
      }
      const amb = await measure('duckProbe', 0.9, { vol: 0.5, ambVol: 0.55 });
      t.expect(amb && amb.peakDb >= -26.0 && amb.peakDb <= -20.0, `ambienceBus pre-duck sits in -26..-20 dBFS at default vol=0.5/ambVol=0.55 (got ${amb && amb.peakDb} dBFS)`);

      // 2. Maximum volume (vol=1.0, ambVol=1.0) strictly < 0.90 linear peak and 0 clipped samples across solo cues & worst-case mixes
      const mixes = [
        ['weigh-in', ['fanfare', 'cheer', 'tick'], false],
        ['fight', ['splash', 'bite', 'warn', 'surgeWindup'], true],
        ['dam-siren', ['siren', 'warn', 'splash', 'snap'], true],
        ['all-urgent', ['bite', 'hook', 'snap', 'siren', 'warn', 'spoolWarn', 'splash'], true],
      ];
      for (const [label, cues, drag] of mixes) {
        const r = await measure('mix', 2.0, { vol: 1.0, ambVol: 1.0, cues, drag, tension: 0.96, seed: 301 });
        t.expect(r && r.clippedSamples === 0 && r.peak < 0.90, `worst-case ${label} mix at vol=1.0 stays < 0.90 with 0 clipping (peak=${r && r.peak}, clipped=${r && r.clippedSamples})`);
      }
    },
  },
  {
    name: 'world-cue stereo spatializer, multi-band distance roll-off, subsurface LPF, early-reflection glue, and desktop-high static ConvolverNode (W4-S4-05)',
    initScript: () => {
      const spy = { panners: 0, delays: 0, convolvers: 0, convolverBufferSets: 0 };
      window.__spatialSpy = spy;
      const Base = window.AudioContext || window.webkitAudioContext;
      if (!Base) return;
      class SpatialSpyContext extends Base {
        createStereoPanner() {
          spy.panners++;
          return super.createStereoPanner();
        }
        createDelay(max) {
          spy.delays++;
          return super.createDelay(max);
        }
        createConvolver() {
          spy.convolvers++;
          const c = super.createConvolver();
          const desc = Object.getOwnPropertyDescriptor(ConvolverNode.prototype, 'buffer');
          if (desc && desc.set) {
            Object.defineProperty(c, 'buffer', {
              configurable: true,
              get: () => desc.get.call(c),
              set: (v) => { spy.convolverBufferSets++; return desc.set.call(c, v); },
            });
          }
          return c;
        }
      }
      window.AudioContext = SpatialSpyContext;
      if (window.webkitAudioContext) window.webkitAudioContext = SpatialSpyContext;
    },
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, hour: 10 * 60, weather: { sky: 'clear' }, seed: 91 });
      // Request high graphics before AudioContext unlock: desktop unlocks static 0.42 s ConvolverNode, mobile MUST still stay low (0 ConvolverNodes per CD-WF4-07).
      await t.game('setState', { settings: { graphics: 'high' }, day: { gen: [] } });
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      const isMob = t.viewport === 'mobile';
      const liveNodes = await t.page.evaluate(() => ({ ...window.__spatialSpy }));
      t.expect(liveNodes.delays >= 2 && s.audio.spatial.glueActive === true && s.audio.spatial.glueWetDb === -18,
        `lightweight stereo early-reflection DelayNode glue (-18 dB wet) active on all tiers (${JSON.stringify(liveNodes)}, glue=${JSON.stringify(s.audio.spatial)})`);
      t.expect(s.audio.ambientCount <= 4, `continuous ambient/drone voice cap <= 4 strictly honored (ambientCount=${s.audio.ambientCount})`);
      if (isMob) {
        t.equal([liveNodes.convolvers, s.audio.spatial.convolverActive, s.audio.spatial.convolverSwaps], [0, false, 0],
          'mobile viewport instantiates ZERO ConvolverNodes (CD-WF4-07)');
      } else {
        t.equal(liveNodes.convolvers, 1, 'desktop high tier instantiates exactly ONE static ConvolverNode');
        t.expect(s.audio.spatial.convolverActive === true && s.audio.spatial.convolverSec > 0 && s.audio.spatial.convolverSec <= 0.45,
          `desktop high ConvolverNode IR is <= 0.45 s (got ${s.audio.spatial.convolverSec} s)`);
        t.equal([s.audio.spatial.space, s.audio.spatial.convolverSend], ['open_lake', 0.1], 'map defaults to open_lake wet send 0.10');
      }

      // 1. Acoustic space modulation across dam_tailrace (0.24), open_lake (0.10), and weighin_pavilion (0.18) with ZERO live buffer swaps
      await fishAt(t, 'c-tail');
      s = await t.state();
      t.equal(s.audio.spatial.space, 'dam_tailrace', 'Carpenter Dam Tailrace activates dam_tailrace acoustic space');
      if (!isMob) t.equal(s.audio.spatial.convolverSend, 0.24, 'dam_tailrace modulates ConvolverNode wet send to 0.24');

      // 2. Live world-cue spatializer: far-left cast plop vs near-right cast plop + subsurface twitch LPF <= 900 Hz + live fight drag panning
      await t.game('pause');
      await t.game('act', 'lure', 'crankS');
      await castTo(t, 0.12, 0.20);
      const spFarLeft = (await t.state()).audio.spatial;
      t.expect(spFarLeft.lastCue === 'plop' && spFarLeft.lastPan <= -0.35 && spFarLeft.lastDFt >= 60 && spFarLeft.lastHighLpfHz < 4500 && spFarLeft.lastHighGain < spFarLeft.lastLowGain,
        `far-left plop applies left stereo pan and multi-band distance roll-off (${JSON.stringify(spFarLeft)})`);

      // Subsurface twitch applies <= 900 Hz depth LPF
      await t.game('setState', { fish: { lureP: { x: 0.78, y: 0.55, depth: 6 } } });
      await t.game('act', 'setHook'); // subsurface twitch
      const spSub = (await t.state()).audio.spatial;
      t.expect(spSub.lastCue === 'twitch' && spSub.lastPan > 0.2 && spSub.lastSubLpfHz != null && spSub.lastSubLpfHz <= 900,
        `subsurface twitch pans right and engages <= 900 Hz depth LPF (${JSON.stringify(spSub)})`);

      // Live fight drag tracks surging fish left vs right via StereoPannerNode
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { reel: false, fight: { tension: 0.78, surge: 0.8, dist: 50, ang: -Math.PI + 0.72, heading: -0.9, stamina: 0.9, jumpT: 99, surgeT: 99, overT: 0, slackT: 0 } } });
      await t.game('step', 4);
      const dragLeftPan = (await t.state()).audio.dragInfo.pan;
      await t.game('setState', { fish: { reel: false, fight: { tension: 0.78, surge: 0.8, dist: 50, ang: -0.72, heading: 0.9, stamina: 0.9, jumpT: 99, surgeT: 99, overT: 0, slackT: 0 } } });
      await t.game('step', 4);
      const dragRightPan = (await t.state()).audio.dragInfo.pan;
      t.expect(dragLeftPan <= -0.45 && dragRightPan >= 0.45,
        `live fight drag StereoPannerNode tracks fish azimuth left -> right (${dragLeftPan} -> ${dragRightPan})`);

      // Open-lake spot switches space to open_lake (0.10), weighin switches to weighin_pavilion (0.18), with ZERO live buffer swaps
      await t.game('act', 'land');
      await t.game('act', 'keep');
      await t.game('act', 'leave');
      await fishAt(t, 'c-bluff');
      s = await t.state();
      t.equal(s.audio.spatial.space, 'open_lake', 'open lake spot activates open_lake acoustic space');
      if (!isMob) t.equal(s.audio.spatial.convolverSend, 0.1, 'open_lake modulates ConvolverNode wet send to 0.10');

      await t.game('act', 'endDay');
      s = await waitFor(t, (q) => q.scene === 'weighin', 2000, 'weighin scene');
      t.equal(s.audio.spatial.space, 'weighin_pavilion', 'weigh-in scene activates weighin_pavilion acoustic space');
      if (!isMob) t.equal(s.audio.spatial.convolverSend, 0.18, 'weighin_pavilion modulates ConvolverNode wet send to 0.18');
      const liveAfter = await t.page.evaluate(() => ({ ...window.__spatialSpy }));
      t.expect(liveAfter.panners >= 4 && liveAfter.convolverBufferSets <= (isMob ? 0 : 1) && s.audio.spatial.convolverSwaps === 0,
        `zero live ConvolverNode buffer swaps across space changes (${JSON.stringify(liveAfter)}, swaps=${s.audio.spatial.convolverSwaps})`);

      // 3. Offline PCM verification: stereo pan balance (splash, surgeWindup, drag), clamping to [-0.75, 0.75]
      const spL = await t.game('audioRender', 'splash', 0.6, false, { x: 0.10, dFt: 25, w: 5.0, vol: 0.8, seed: 42, tier: 'low' });
      const spR = await t.game('audioRender', 'splash', 0.6, false, { x: 0.90, dFt: 25, w: 5.0, vol: 0.8, seed: 42, tier: 'low' });
      const spClampL = await t.game('audioRender', 'plop', 0.35, false, { x: -0.25, dFt: 10, vol: 0.8, seed: 42, tier: 'low' });
      const spClampR = await t.game('audioRender', 'plop', 0.35, false, { x: 1.25, dFt: 10, vol: 0.8, seed: 42, tier: 'low' });
      t.expect(Math.abs(spL.built.spatial.pan - (-0.56)) < 0.002 && spL.rmsL > spL.rmsR * 1.7 && spL.panBalance < -0.25,
        `left splash pans left in PCM (pan=${spL.built.spatial.pan}, L=${spL.rmsL}, R=${spL.rmsR}, bal=${spL.panBalance})`);
      t.expect(Math.abs(spR.built.spatial.pan - 0.56) < 0.002 && spR.rmsR > spR.rmsL * 1.7 && spR.panBalance > 0.25,
        `right splash pans right in PCM (pan=${spR.built.spatial.pan}, L=${spR.rmsL}, R=${spR.rmsR}, bal=${spR.panBalance})`);
      t.equal([spClampL.built.spatial.pan, spClampR.built.spatial.pan], [-0.75, 0.75], 'stereo pan clamps strictly to [-0.75, +0.75]');

      const swL = await t.game('audioRender', 'surgeWindup', 0.55, false, { nextHeading: -1, dFt: 30, vol: 0.8, seed: 42, tier: 'low' });
      const swR = await t.game('audioRender', 'surgeWindup', 0.55, false, { nextHeading: 1, dFt: 30, vol: 0.8, seed: 42, tier: 'low' });
      t.expect(swL.panBalance < -0.25 && swR.panBalance > 0.25,
        `surgeWindup pans clearly toward nextHeading (left=${swL.panBalance}, right=${swR.panBalance})`);

      const drL = await t.game('audioRender', 'drag', 0.65, false, { x: 0.12, vol: 0.8, seed: 42, tier: 'low' });
      const drR = await t.game('audioRender', 'drag', 0.65, false, { x: 0.88, vol: 0.8, seed: 42, tier: 'low' });
      t.expect(drL.panBalance < -0.20 && drR.panBalance > 0.20,
        `surging fish drag left vs right conveys strong stereo directional cue in PCM (left=${drL.panBalance}, right=${drR.panBalance})`);

      // 4. Offline PCM multi-band distance roll-off: 10 ft near bow vs 90 ft out (volume AND high-frequency crispness drop!)
      const near10 = await t.game('audioRender', 'splash', 0.6, true, { x: 0.5, dFt: 10, w: 5.0, vol: 0.8, seed: 77, tier: 'low' });
      const far90 = await t.game('audioRender', 'splash', 0.6, true, { x: 0.5, dFt: 90, w: 5.0, vol: 0.8, seed: 77, tier: 'low' });
      const pcm10 = decodeWavMono(near10.wav);
      const pcm90 = decodeWavMono(far90.wav);
      const hf10 = windowHfRatio(pcm10.samples, pcm10.rate, 0.02, 0.35);
      const hf90 = windowHfRatio(pcm90.samples, pcm90.rate, 0.02, 0.35);
      t.expect(Math.abs(near10.built.spatial.lowGain - (1 / (1 + 0.006 * 10))) < 0.001
        && Math.abs(near10.built.spatial.highGain - (1 / (1 + 0.018 * 10))) < 0.001
        && Math.abs(far90.built.spatial.lowGain - (1 / (1 + 0.006 * 90))) < 0.001
        && Math.abs(far90.built.spatial.highGain - (1 / (1 + 0.018 * 90))) < 0.001
        && Math.abs(far90.built.spatial.highLpfHz - Math.round(7200 + (1350 - 7200) * (90 / 110))) <= 1,
        `multi-band distance formulas match locked spec (10ft=${JSON.stringify(near10.built.spatial)}, 90ft=${JSON.stringify(far90.built.spatial)})`);
      t.expect(far90.rms < near10.rms * 0.72 && hf90 < hf10 * 0.80,
        `90 ft splash drops both loudness and high-frequency crispness vs 10 ft (rms ${near10.rms}->${far90.rms}, hfRatio ${hf10.toFixed(4)}->${hf90.toFixed(4)})`);

      // 5. Offline PCM subsurface depth LPF <= 900 Hz
      const surf = await t.game('audioRender', 'splash', 0.5, true, { x: 0.5, dFt: 20, depth: 0, w: 4.0, vol: 0.8, seed: 55, tier: 'low' });
      const sub = await t.game('audioRender', 'splash', 0.5, true, { x: 0.5, dFt: 20, depth: 8, subsurface: true, w: 4.0, vol: 0.8, seed: 55, tier: 'low' });
      const hfSurf = windowHfRatio(decodeWavMono(surf.wav).samples, 44100, 0.02, 0.32);
      const hfSub = windowHfRatio(decodeWavMono(sub.wav).samples, 44100, 0.02, 0.32);
      t.expect(sub.built.spatial.subLpfHz != null && sub.built.spatial.subLpfHz <= 900 && hfSub < hfSurf * 0.55,
        `subsurface LPF <= 900 Hz audibly dulls submerged cues (subLpfHz=${sub.built.spatial.subLpfHz}, hfRatio ${hfSurf.toFixed(4)}->${hfSub.toFixed(4)})`);

      // 6. Early-reflection stereo glue (-18 dB wet) adds real stereo width on low tier, and desktop-high static ConvolverNode scales tail across open_lake < weighin_pavilion < dam_tailrace with 0 clipping at vol=1.0
      const dryPlop = await t.game('audioRender', 'plop', 0.55, false, { x: 0.5, dFt: 15, vol: 0.8, seed: 19, tier: 'low', glue: false });
      const gluedPlop = await t.game('audioRender', 'plop', 0.55, false, { x: 0.5, dFt: 15, vol: 0.8, seed: 19, tier: 'low', glue: true });
      t.expect(gluedPlop.stereo > dryPlop.stereo + 0.03 && gluedPlop.stereo >= 0.05,
        `early-reflection DelayNode glue adds real stereo spatial width on all tiers (dry stereo=${dryPlop.stereo}, glued stereo=${gluedPlop.stereo})`);

      const lakeTail = await t.game('audioRender', 'hook', 0.75, true, { x: 0.5, dFt: 0, vol: 0.8, seed: 19, tier: 'high', space: 'open_lake' });
      const pavTail = await t.game('audioRender', 'hook', 0.75, true, { x: 0.5, dFt: 0, vol: 0.8, seed: 19, tier: 'high', space: 'weighin_pavilion' });
      const damTail = await t.game('audioRender', 'hook', 0.75, true, { x: 0.5, dFt: 0, vol: 0.8, seed: 19, tier: 'high', space: 'dam_tailrace' });
      const rmsLake = windowRms(decodeWavMono(lakeTail.wav).samples, 44100, 0.18, 0.50);
      const rmsPav = windowRms(decodeWavMono(pavTail.wav).samples, 44100, 0.18, 0.50);
      const rmsDam = windowRms(decodeWavMono(damTail.wav).samples, 44100, 0.18, 0.50);
      t.expect(lakeTail.built.spatial.convolverActive === true && lakeTail.built.spatial.convolverSec <= 0.45
        && lakeTail.built.spatial.convolverSend === 0.10 && pavTail.built.spatial.convolverSend === 0.18 && damTail.built.spatial.convolverSend === 0.24
        && rmsLake > 0.0002 && rmsPav > rmsLake * 1.5 && rmsDam > rmsPav * 1.2,
        `desktop high static ConvolverNode modulates tail smoothly across presets (open_lake=${rmsLake.toFixed(5)} < pavilion=${rmsPav.toFixed(5)} < tailrace=${rmsDam.toFixed(5)})`);

      const highDamMix = await t.game('audioRender', 'mix', 2.0, false, {
        vol: 1.0, ambVol: 1.0, tier: 'high', space: 'dam_tailrace',
        cues: ['bite', 'hook', 'snap', 'siren', 'warn', 'spoolWarn', 'splash'], drag: true, tension: 0.96, seed: 301,
      });
      t.expect(highDamMix && highDamMix.clippedSamples === 0 && highDamMix.peak < 0.90,
        `desktop-high dam_tailrace worst-case mix at vol=1.0 never clips (peak=${highDamMix && highDamMix.peak}, clipped=${highDamMix && highDamMix.clippedSamples})`);
      await t.game('resume');
    },
  },
  {
    name: 'soundscape-first ambient beds across lakes, weather, generating tailrace (+7 dB), dusk pavilion, and seasonal wildlife (W4-S5-01)',
    async run(t) {
      // 1. Live unlock on lake map activates procedural water + weather beds with <= 4 continuous voices
      await quick(t, { lake: 'catherine', month: 3, hour: 7 * 60, weather: { sky: 'clear', exact: true }, seed: 109 });
      await t.game('setState', { day: { gen: [], weather: { sky: 'clear', wind: 1 } } });
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running' && q.audio.ambience && q.audio.ambience.active, 3000, 'ambient bed active');
      const expectedInitBuffers = s.audio.convolverActive ? 4 : 3;
      t.equal(s.audio.bufferAllocs, expectedInitBuffers, 'ambient beds reuse pre-generated noise buffers with zero extra AudioBuffer allocations');
      t.expect(s.audio.ambientCount >= 2 && s.audio.ambientCount <= 3 && s.audio.totalContinuousVoices <= 4,
        `lake map runs 2-3 ambient voices within <= 4 continuous cap (ambient=${s.audio.ambientCount}, total=${s.audio.totalContinuousVoices})`);
      const calmWater = s.audio.ambience.waterGain;
      const calmWx = s.audio.ambience.weatherGain;

      // Wind + lake openness scale water lap & weather layer up
      await quick(t, { lake: 'ouachita', month: 5, hour: 10 * 60, weather: { sky: 'storm', exact: true }, seed: 110 });
      await t.game('setState', { day: { weather: { sky: 'storm', wind: 14 } } });
      s = await t.state();
      t.expect(s.audio.ambience.waterGain > calmWater * 1.4 && s.audio.ambience.weatherGain > calmWx * 1.4 && s.audio.ambience.sky === 'storm',
        `stormy open Lake Ouachita scales water & weather beds up (water ${calmWater}->${s.audio.ambience.waterGain}, wx ${calmWx}->${s.audio.ambience.weatherGain})`);

      // Storm thunder roll fires deterministically during step()
      await t.game('pause');
      const th0 = s.audio.ambience.thunderCount;
      await t.game('step', 60 * 32); // 32 s deterministic sim time
      s = await t.state();
      t.expect(s.audio.ambience.thunderCount > th0, `storm weather triggers rare muffled thunder roll (count=${s.audio.ambience.thunderCount})`);

      // 2. Carpenter Dam tailrace rushing-water roar intensifies +7 dB (~2.24x) during gen === true, keeping totalContinuousVoices <= 4 even mid-fight
      await t.game('resume');
      await quick(t, { lake: 'catherine', month: 3, hour: 10 * 60, weather: { sky: 'clear', wind: 4, exact: true }, seed: 111 });
      await t.game('setState', { day: { gen: [] } });
      await fishAt(t, 'c-tail');
      s = await waitFor(t, (q) => q.audio.ambience.venueKind === 'tailrace', 2000, 'tailrace bed active');
      const baseTail = s.audio.ambience.tailraceGain;
      t.expect(baseTail > 0.05 && s.audio.totalContinuousVoices <= 4, `tailrace activates rushing-water bed (gain=${baseTail}, voices=${s.audio.totalContinuousVoices})`);

      await t.game('setState', { day: { gen: [[9 * 60, 12 * 60]] } });
      s = await t.state();
      const genTail = s.audio.ambience.tailraceGain;
      const genRatio = genTail / Math.max(1e-6, baseTail);
      t.expect(s.audio.ambience.gen === true && genRatio >= 2.18 && genRatio <= 2.30,
        `Carpenter Dam generation intensifies tailrace roar by +7 dB (~2.24x: ${baseTail} -> ${genTail}, ratio=${genRatio.toFixed(3)})`);

      // Mid-fight with drag active at generating tailrace still stays <= 4 continuous voices
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'forceBite', 'largemouth', 4.5);
      await t.game('act', 'setHook');
      s = await waitFor(t, (q) => q.audio.dragActive === true, 2000, 'drag active at tailrace');
      t.expect(s.audio.totalContinuousVoices <= 4, `tailrace beds + active drag stay <= 4 continuous voices (ambient=${s.audio.ambientCount}, total=${s.audio.totalContinuousVoices})`);
      await t.game('act', 'land');
      await t.game('act', 'keep');

      // 3. Dusk weigh-in pavilion murmur activates on weighin with <= 2 ambient voices
      await t.game('act', 'endDay');
      s = await waitFor(t, (q) => q.scene === 'weighin' && q.audio.ambience.venueKind === 'pavilion', 2000, 'pavilion murmur active');
      t.expect(s.audio.ambience.pavilionGain > 0.1 && s.audio.ambientCount <= 2,
        `weigh-in activates warm dusk pavilion murmur + soft water (gain=${s.audio.ambience.pavilionGain}, ambientCount=${s.audio.ambientCount})`);

      // 4. Seasonal Garland County wildlife accents (dawn songbirds, summer dusk insects, winter eagle chirp — zero loons)
      await quick(t, { lake: 'hamilton', month: 5, hour: 6 * 60 + 30, weather: { sky: 'clear', wind: 3, exact: true }, seed: 113 });
      await t.game('pause');
      let w0 = (await t.state()).audio.ambience.wildlifeCount;
      await t.game('step', 60 * 31);
      s = await t.state();
      t.expect(s.audio.ambience.wildlifeCount > w0 && s.audio.ambience.lastWildlife === 'wildlifeBird',
        `May dawn fires Arkansas songbird accent (last=${s.audio.ambience.lastWildlife}, count=${s.audio.ambience.wildlifeCount})`);

      await t.game('setState', { day: { month: 7, clock: 20 * 60 + 10, sun: { rise: 370, set: 1225 }, weather: { sky: 'clear', wind: 3 } } });
      w0 = (await t.state()).audio.ambience.wildlifeCount;
      await t.game('step', 60 * 31);
      s = await t.state();
      t.expect(s.audio.ambience.wildlifeCount > w0 && s.audio.ambience.lastWildlife === 'wildlifeInsect',
        `July dusk fires summer insect accent (last=${s.audio.ambience.lastWildlife}, count=${s.audio.ambience.wildlifeCount})`);

      await quick(t, { lake: 'ouachita', month: 1, hour: 10 * 60, weather: { sky: 'clear', exact: true }, seed: 114 });
      await t.game('pause');
      w0 = (await t.state()).audio.ambience.wildlifeCount;
      await t.game('step', 60 * 31);
      s = await t.state();
      t.expect(s.audio.ambience.wildlifeCount > w0 && s.audio.ambience.lastWildlife === 'wildlifeEagle',
        `January Ouachita fires winter bald eagle chirp (last=${s.audio.ambience.lastWildlife}, count=${s.audio.ambience.wildlifeCount})`);
      await t.game('resume');

      // 5. Offline PCM verification of all ambient beds & wildlife accents (loudness ceiling <= -20 dBFS pre-duck @ default, 0 clips @ vol=1.0)
      const list = await t.game('audioList');
      t.equal(list.music, [], 'soundscape-first mix ships zero continuous music loops (CD-WF6-03)');
      for (const req of ['ambDockside', 'ambLakeCalm', 'ambRain', 'ambStorm', 'ambSnow', 'ambTailrace', 'ambTailraceGen', 'ambPavilion', 'wildlifeBird', 'wildlifeInsect', 'wildlifeEagle', 'thunder']) {
        t.expect(list.ambience.includes(req), `audioList.ambience exposes ${req}`);
      }
      const bedNames = ['ambDockside', 'ambLakeCalm', 'ambRain', 'ambStorm', 'ambSnow', 'ambTailrace', 'ambTailraceGen', 'ambPavilion'];
      const beds = {};
      for (const b of bedNames) {
        const defR = await t.game('audioRender', b, 1.5, false, { vol: 0.5, ambVol: 0.55, seed: 211 });
        const fullR = await t.game('audioRender', b, 1.5, false, { vol: 1.0, ambVol: 1.0, seed: 211 });
        beds[b] = defR;
        t.expect(defR && defR.rms > 0.006 && defR.rmsDb <= -24.0 && defR.peakDb <= -19.5,
          `${b} audible and capped <= -20 dBFS pre-duck at default (rmsDb=${defR && defR.rmsDb}, peakDb=${defR && defR.peakDb})`);
        t.expect(fullR && fullR.clippedSamples === 0 && fullR.peak < 0.90,
          `${b} never clips at full volume (peak=${fullR && fullR.peak}, clipped=${fullR && fullR.clippedSamples})`);
      }
      const tailDeltaDb = beds.ambTailraceGen.rmsDb - beds.ambTailrace.rmsDb;
      t.expect(tailDeltaDb >= 2.5 && beds.ambTailraceGen.built.ambience.venueGain / beds.ambTailrace.built.ambience.venueGain >= 2.18,
        `generating tailrace lifts bed audibly (+${tailDeltaDb.toFixed(1)} dB total RMS, +7 dB tailrace voice)`);
      t.expect(beds.ambStorm.rms > beds.ambSnow.rms * 1.4,
        `storm rain bed is clearly louder than snow hush (storm=${beds.ambStorm.rmsDb} dBFS vs snow=${beds.ambSnow.rmsDb} dBFS)`);

      const calmCath = await t.game('audioRender', 'ambLakeCalm', 1.2, false, { vol: 0.5, ambVol: 0.55, lake: 'catherine', spotType: 'cove', wind: 0, seed: 211 });
      const windyOua = await t.game('audioRender', 'ambLakeCalm', 1.2, false, { vol: 0.5, ambVol: 0.55, lake: 'ouachita', spotType: 'open', wind: 14, seed: 211 });
      t.expect(windyOua.rms > calmCath.rms * 1.5,
        `wind & lake openness audibly scale water/wind bed (calm Catherine=${calmCath.rmsDb} dBFS vs windy Ouachita=${windyOua.rmsDb} dBFS)`);

      for (const wName of ['wildlifeBird', 'wildlifeInsect', 'wildlifeEagle', 'thunder']) {
        const r = await t.game('audioRender', wName, wName === 'thunder' ? 2.4 : 1.0, false, { vol: 1.0, ambVol: 1.0, seed: 215 });
        t.expect(r && r.clippedSamples === 0 && r.peak > 0.005 && r.peak < 0.90,
          `${wName} renders cleanly at full volume (peak=${r && r.peak}, clipped=${r && r.clippedSamples})`);
      }
      const afterAllocs = (await t.state()).audio.bufferAllocs;
      t.equal(afterAllocs, expectedInitBuffers, 'zero per-trigger createBuffer allocations across entire ambient soundscape session');
    },
  },
  {
    name: 'no songbird accents after dark or before dawn; birds still sing by day (W4-S5-01 follow-up)',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, hour: 10 * 60, weather: { sky: 'clear', wind: 3, exact: true }, seed: 115 });
      await t.page.locator('#mapbar [data-act="scan"]').click();
      await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running' && q.audio.ambience && q.audio.ambience.active, 3000, 'ambient bed active');
      await t.game('pause');
      const sun = { rise: 430, set: 1150 }; // a March day: 7:10a sunrise, 7:10p sunset
      // 31 s of stepped sim time always lets the 14-30 s wildlife cooldown expire at least once
      const probe = async (clock, label) => {
        await t.game('setState', { day: { month: 3, clock, sun, weather: { sky: 'clear', wind: 3 } } });
        const a = (await t.state()).audio.ambience;
        await t.game('step', 60 * 31);
        const b = (await t.state()).audio.ambience;
        t.expect(b.wildlifeChecks > a.wildlifeChecks, `${label}: the wildlife picker ran (${a.wildlifeChecks} -> ${b.wildlifeChecks})`);
        return { fired: b.wildlifeCount - a.wildlifeCount, last: b.lastWildlife, changed: b.wildlifeCount !== a.wildlifeCount };
      };
      const night = await probe(sun.set + 60, 'March evening, 1 h after sunset');
      t.equal(night.fired, 0, `no songbird (or other) accent after dark in March (${JSON.stringify(night)})`);
      const preDawn = await probe(sun.rise - 90, 'March pre-dawn, 90 min before sunrise');
      t.equal(preDawn.fired, 0, `no songbird accent before the dawn chorus (${JSON.stringify(preDawn)})`);
      const noon = await probe(12 * 60 + 30, 'March midday');
      t.expect(noon.fired > 0 && noon.last === 'wildlifeBird', `songbirds still sing by day (${JSON.stringify(noon)})`);
      await t.game('resume');
    },
  },
  {
    name: '4-state adaptive soundscape controller (DOCKSIDE -> LAKE_CALM -> CLIMAX_FIGHT -> PAVILION_RESOLUTION), 600-900 ms crossfades, and -6 dB fight ducking (W4-S5-03)',
    async run(t) {
      // 1. DOCKSIDE unlock on Title: strictly soft shoreline/pine ambience (600 ms fade-in), ZERO unsolicited menu guitar stingers (CD-WF4-06)
      await t.page.locator('#scene-title h1').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running' && q.audio.ambience.active, 3000, 'DOCKSIDE unlocked on first gesture');
      t.equal([s.audio.soundState, s.audio.stateInfo.crossfadeMs, s.audio.stateInfo.fightDucked], ['DOCKSIDE', 600, false],
        'Title unlocks DOCKSIDE with 600 ms fade-in and no fight duck');
      t.equal([s.audio.cueCounts.fanfare || 0, s.audio.cueCounts.catch || 0, s.audio.cueCounts.lost || 0], [0, 0, 0],
        'DOCKSIDE unlock fires zero unsolicited menu guitar/stinger cues (CD-WF4-06 / CD-WF6-03)');
      t.expect(s.audio.ambientCount === 2 && s.audio.totalContinuousVoices <= 4,
        `DOCKSIDE runs 2 sheltered ambient voices (ambient=${s.audio.ambientCount}, total=${s.audio.totalContinuousVoices})`);

      // 2. DOCKSIDE -> LAKE_CALM (700 ms crossfade within 600-900 ms)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'storm', exact: true }, seed: 121 });
      s = await t.state();
      t.equal([s.audio.soundState, s.audio.stateInfo.fightDucked], ['LAKE_CALM', false], 'entering lake map transitions to LAKE_CALM');
      t.expect(s.audio.stateInfo.crossfadeMs >= 600 && s.audio.stateInfo.crossfadeMs <= 900,
        `DOCKSIDE -> LAKE_CALM crossfade is 600-900 ms (got ${s.audio.stateInfo.crossfadeMs} ms)`);

      // 3. LAKE_CALM -> CLIMAX_FIGHT (-6 dB duck over 180 ms, LPF 3200 Hz, wildlife paused, <= 4 continuous voices)
      await fishAt(t, 'h-docks');
      await t.game('pause');
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      s = await t.state();
      t.equal([s.audio.soundState, s.audio.stateInfo.fightDucked, s.audio.stateInfo.fightDuckTarget, s.audio.stateInfo.crossfadeMs, s.audio.stateInfo.ambLpfTarget],
        ['CLIMAX_FIGHT', true, 0.5, 180, 3200], 'bite enters CLIMAX_FIGHT with -6 dB duck over 180 ms and 3200 Hz LPF');
      await t.game('act', 'setHook');
      const wBeforeFight = (await t.state()).audio.ambience.wildlifeCount;
      for (let k = 0; k < 35; k++) {
        await t.game('setState', { fish: { reel: false, fight: { dist: 65, stamina: 0.9, tension: 0.5, surgeT: 99, jumpT: 99, slackT: 0, overT: 0 } } });
        await t.game('step', 60); // 1 s chunks keeping fish hooked -> 35 s fight total: wildlife MUST stay paused
      }
      s = await t.state();
      t.equal(s.audio.ambience.wildlifeCount, wBeforeFight, 'seasonal wildlife accents pause during CLIMAX_FIGHT');
      t.expect(s.audio.totalContinuousVoices <= 4, `CLIMAX_FIGHT stays strictly <= 4 continuous voices (total=${s.audio.totalContinuousVoices})`);

      // 4. CLIMAX_FIGHT -> PAVILION_RESOLUTION (fish:landed recovers +6 dB over 500 ms; weighin crossfades 800 ms into dusk pavilion)
      await t.game('act', 'land');
      s = await t.state();
      t.equal([s.audio.soundState, s.audio.stateInfo.fightDucked, s.audio.stateInfo.fightDuckTarget, s.audio.stateInfo.crossfadeMs, s.audio.stateInfo.ambLpfTarget],
        ['PAVILION_RESOLUTION', false, 1.0, 500, 4800], 'fish:landed enters PAVILION_RESOLUTION recovering +6 dB over 500 ms');
      await t.game('act', 'keep');
      await t.game('resume');
      s = await t.state();
      t.equal(s.audio.soundState, 'LAKE_CALM', 'resolving catch returns cleanly to LAKE_CALM');

      await t.game('act', 'endDay');
      s = await waitFor(t, (q) => q.scene === 'weighin' && q.audio.soundState === 'PAVILION_RESOLUTION', 2000, 'weigh-in PAVILION_RESOLUTION');
      t.expect(s.audio.stateInfo.crossfadeMs >= 600 && s.audio.stateInfo.crossfadeMs <= 900 && s.audio.ambience.venueKind === 'pavilion',
        `weigh-in crossfades 600-900 ms into pavilion bed (crossfadeMs=${s.audio.stateInfo.crossfadeMs}, venue=${s.audio.ambience.venueKind})`);

      // 5. Real PCM verification of CLIMAX_FIGHT -6 dB duck over 180 ms and +6 dB 500 ms recovery via stateDuckProbe
      const probe = await t.game('audioRender', 'stateDuckProbe', 1.85, true, { vol: 0.8, ambVol: 1.0 });
      const pcm = decodeWavMono(probe.wav);
      const rmsCalm = windowRms(pcm.samples, pcm.rate, 0.08, 0.30);
      const rmsFight = windowRms(pcm.samples, pcm.rate, 0.56, 0.88);
      const rmsRecov = windowRms(pcm.samples, pcm.rate, 1.50, 1.80);
      const fightRatio = rmsFight / Math.max(1e-6, rmsCalm);
      t.expect(rmsCalm > 0.05 && fightRatio >= 0.43 && fightRatio <= 0.60 && rmsRecov > rmsFight * 1.45,
        `stateDuckProbe ducks ~-6 dB on fight entry and recovers +6 dB on resolution (calm=${rmsCalm.toFixed(4)}, fight=${rmsFight.toFixed(4)}, ratio=${fightRatio.toFixed(3)}, recov=${rmsRecov.toFixed(4)})`);

      // 6. Urgent cues (bite/warn/siren) hold >= 10 dB clearance over storm & generating tailrace beds at default vol=0.5/ambVol=0.55
      const stormBed = await t.game('audioRender', 'ambStorm', 1.4, false, { vol: 0.5, ambVol: 0.55, seed: 221 });
      const tailGenBed = await t.game('audioRender', 'ambTailraceGen', 1.4, false, { vol: 0.5, ambVol: 0.55, seed: 221 });
      const loudestBedPeakDb = Math.max(stormBed.peakDb, tailGenBed.peakDb);
      for (const urg of ['bite', 'warn', 'siren']) {
        const u = await t.game('audioRender', urg, urg === 'siren' ? 1.4 : 0.6, false, { vol: 0.5, ambVol: 0.55, seed: 221, w: 5.0 });
        const clearanceDb = u.peakDb - loudestBedPeakDb;
        t.expect(clearanceDb >= 10.0, `urgent cue ${urg} holds >= 10 dB clearance over storm/tailrace beds (${u.peakDb} vs ${loudestBedPeakDb} = +${clearanceDb.toFixed(1)} dB)`);
      }

      // 7. Worst-case full-volume mix WITH active storm & generating tailrace beds never clips (< 0.90)
      for (const amb of ['ambStorm', 'ambTailraceGen']) {
        const mx = await t.game('audioRender', 'mix', 2.0, false, {
          vol: 1.0, ambVol: 1.0, ambience: amb, drag: true, tension: 0.96, seed: 307,
          cues: ['bite', 'hook', 'snap', 'siren', 'warn', 'splash'],
        });
        t.expect(mx && mx.clippedSamples === 0 && mx.peak < 0.90,
          `full-volume worst-case mix + ${amb} never clips (peak=${mx && mx.peak}, clipped=${mx && mx.clippedSamples})`);
      }
    },
  },
  {
    name: 'Weathered Cedar & Brass UI motif, tiered Karplus-Strong acoustic-folk stingers (PB/new-species/podium), solenoid tick, and layered applause (W4-S5-02)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', exact: true }, seed: 131 });
      // 1. UI material motif coverage: #btn-menu (uiBrush), Escape close (uiBrush), keyboard map arrows (uiCeramic), Escape card close (uiDeny)
      await t.page.locator('#btn-menu').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running' && q.ui.modal === 'pause', 3000, 'pause opened via #btn-menu');
      const expectedInitBuffers = s.audio.convolverActive ? 4 : 3;
      const brush0 = s.audio.uiCueCounts.uiBrush || 0;
      t.expect(brush0 >= 1, `#btn-menu fires Field-Guide Page Brush (uiBrush=${brush0})`);
      await t.page.keyboard.press('Escape');
      s = await waitFor(t, (q) => q.ui.modal === null, 2000, 'pause closed via Escape');
      t.expect((s.audio.uiCueCounts.uiBrush || 0) > brush0, 'Escape closing modal fires uiBrush');

      await t.page.focus('#cv');
      const cer0 = s.audio.uiCueCounts.uiCeramic || 0;
      await t.page.keyboard.press('ArrowRight');
      s = await waitFor(t, (q) => !!q.ui.sel, 2000, 'keyboard selected map pin');
      t.expect((s.audio.uiCueCounts.uiCeramic || 0) > cer0, 'keyboard map pin navigation fires Ceramic Guide Detent (uiCeramic)');
      const deny0 = s.audio.uiCueCounts.uiDeny || 0;
      await t.page.keyboard.press('Escape');
      s = await waitFor(t, (q) => !q.ui.card, 2000, 'Escape closed map card');
      t.expect((s.audio.uiCueCounts.uiDeny || 0) > deny0, 'Escape closing map card fires Damped Cedar Thud (uiDeny)');

      // 2. Live sfx.catch tiering: New Journal Species -> kicker, repeat small -> panfish, PB -> kicker, repeat solid -> normal, >= 4 lb -> kicker
      await fishAt(t, 'h-docks');
      await t.game('pause');
      const landFish = async (sp, w) => {
        await castTo(t, 0.5, 0.35);
        await t.game('act', 'forceBite', sp, w);
        await t.game('act', 'setHook');
        await t.game('act', 'land');
        const stNow = await t.state();
        await t.game('act', 'release');
        return stNow;
      };
      // First-ever bluegill (0.8 lb) -> new species => kicker celebratory tier
      s = await landFish('bluegill', 0.8);
      t.equal(s.audio.stingerInfo.lastCatchTier, 'kicker', 'new Journal species (0.8 lb bluegill) elevates sfx.catch to kicker tier');
      // Second smaller bluegill (0.6 lb) -> panfish tier
      s = await landFish('bluegill', 0.6);
      t.equal(s.audio.stingerInfo.lastCatchTier, 'panfish', 'repeat sub-1.5 lb non-PB fish plays panfish tier');
      // Third bigger bluegill (1.2 lb) -> Personal Best => kicker tier
      s = await landFish('bluegill', 1.2);
      t.equal(s.audio.stingerInfo.lastCatchTier, 'kicker', 'Personal Best (1.2 lb bluegill) elevates sfx.catch to kicker tier');
      // Pre-log a 3.2 lb largemouth, then catch a 2.4 lb normal bass -> normal tier, then a 5.2 lb kicker -> kicker tier
      await t.game('setState', { profile: { journal: { species: { largemouth: { n: 2, best: 3.2, lakes: ['hamilton'] } } } } });
      s = await landFish('largemouth', 2.4);
      t.equal(s.audio.stingerInfo.lastCatchTier, 'normal', 'repeat 2.4 lb non-PB largemouth plays normal tier');
      s = await landFish('largemouth', 5.2);
      t.equal(s.audio.stingerInfo.lastCatchTier, 'kicker', '>= 4 lb kicker bass plays kicker tier');

      // 3. Live podium-rank tiering on weigh-in fanfare + zero per-trigger createBuffer GC
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 9.5 });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 9.2 });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 8.8 });
      await t.game('act', 'endDay');
      await t.game('step', 60 * 3); // ticks through 3 fish + fanfare + cheer
      s = await t.state();
      t.equal(s.audio.stingerInfo.lastFanfareTier, 'champion', '1st-place weigh-in fires champion Karplus-Strong fanfare tier');
      t.equal(s.audio.bufferAllocs, expectedInitBuffers, 'Karplus-Strong stingers allocate ZERO AudioBuffers after init');
      await t.game('resume');

      // 4. Offline PCM verification: 3-4 randomized D-major/G-Mixolydian voicings, podium tiers, KS progressive darkening, solenoid tick, layered applause
      const seenCatchNorm = new Set(), seenCatchKick = new Set(), seenChamp = new Set(), seenPod = new Set(), seenLost = new Set();
      for (let seed = 1; seed <= 36; seed++) {
        const cn = await t.game('audioRender', 'catch', 0.85, false, { vol: 0.8, w: 2.4, seed });
        const ck = await t.game('audioRender', 'catch', 1.0, false, { vol: 0.8, w: 5.5, seed });
        const fc = await t.game('audioRender', 'fanfare', 1.4, false, { vol: 0.8, rank: 1, seed });
        const fp = await t.game('audioRender', 'fanfare', 1.4, false, { vol: 0.8, rank: 2, seed });
        const ls = await t.game('audioRender', 'lost', 0.8, false, { vol: 0.8, seed });
        seenCatchNorm.add(cn.built.stinger.voicing);
        seenCatchKick.add(ck.built.stinger.voicing);
        seenChamp.add(fc.built.stinger.voicing);
        seenPod.add(fp.built.stinger.voicing);
        seenLost.add(ls.built.stinger.voicing);
      }
      t.expect(seenCatchNorm.size >= 3 && seenCatchKick.size >= 3 && seenChamp.size >= 3 && seenPod.size >= 3 && seenLost.size >= 3,
        `randomized D-major/G-Mixolydian voicing banks cycle >= 3 voicings (norm=${seenCatchNorm.size}, kick=${seenCatchKick.size}, champ=${seenChamp.size}, pod=${seenPod.size}, lost=${seenLost.size})`);

      // Podium rank tiering: champion (6 notes) > podium (5 notes) > field (4 notes) > dq (2 notes)
      const f1 = await t.game('audioRender', 'fanfare', 1.5, false, { vol: 1.0, rank: 1, seed: 5 });
      const f2 = await t.game('audioRender', 'fanfare', 1.5, false, { vol: 1.0, rank: 3, seed: 5 });
      const f8 = await t.game('audioRender', 'fanfare', 1.5, false, { vol: 1.0, rank: 8, seed: 5 });
      const fdq = await t.game('audioRender', 'fanfare', 1.2, false, { vol: 1.0, rank: 20, dq: true, seed: 5 });
      t.equal([f1.built.stinger.tier, f1.built.stinger.notes.length, f2.built.stinger.tier, f2.built.stinger.notes.length, f8.built.stinger.tier, f8.built.stinger.notes.length, fdq.built.stinger.tier, fdq.built.stinger.notes.length],
        ['champion', 6, 'podium', 5, 'field', 4, 'dq', 2],
        'fanfare tiers cleanly by podium rank (champion 6 -> podium 5 -> field 4 -> dq 2)');

      // Karplus-Strong progressive high-to-low spectral darkening over plucked string decay
      const ksLost = await t.game('audioRender', 'lost', 0.7, true, { vol: 0.8, seed: 11 });
      const ksPcm = decodeWavMono(ksLost.wav);
      const hfEarly = windowHfRatio(ksPcm.samples, ksPcm.rate, 0.02, 0.09);
      const hfLate = windowHfRatio(ksPcm.samples, ksPcm.rate, 0.25, 0.50);
      t.expect(hfEarly > hfLate * 1.15, `Karplus-Strong plucked string shows crisp pick attack darkening into warm tail (hfEarly=${hfEarly.toFixed(4)} -> hfLate=${hfLate.toFixed(4)})`);

      // Two-stage mechanical solenoid tick escalates cleanly & layered applause cheer never clips at full volume
      const tk1 = await t.game('audioRender', 'tick', 0.25, true, { vol: 0.8, step: 1, seed: 19 });
      const tk5 = await t.game('audioRender', 'tick', 0.25, true, { vol: 0.8, step: 5, seed: 19 });
      const hz1 = windowZcrHz(decodeWavMono(tk1.wav).samples, 44100, 0.02, 0.055);
      const hz5 = windowZcrHz(decodeWavMono(tk5.wav).samples, 44100, 0.02, 0.055);
      t.expect(hz5 > hz1 * 1.15, `two-stage mechanical solenoid tick escalates pitch per fish (${Math.round(hz1)} Hz -> ${Math.round(hz5)} Hz)`);

      for (const [nm, opt] of [['catch', { w: 6.0 }], ['fanfare', { rank: 1 }], ['lost', {}], ['tick', { step: 5 }], ['cheer', {}]]) {
        const r = await t.game('audioRender', nm, 1.5, false, { vol: 1.0, ambVol: 1.0, seed: 71, ...opt });
        t.expect(r && r.clippedSamples === 0 && r.peak > 0.02 && r.peak < 0.90,
          `${nm} renders cleanly with zero clipping at vol=1.0 (peak=${r && r.peak}, clipped=${r && r.clippedSamples})`);
      }
    },
  },
  {
    name: 'all 12 world sighting, discovery, shop, and livewell interactions fire distinct first-pass contact audio live (W4-S5-04)',
    async run(t) {
      // 1. Scan + Brush Reveal (with 220 ms echo delay so sonar ping doesn't collide) + zero double-fired uiCedar
      await quick(t, { lake: 'ouachita', month: 7, hour: 10 * 60, weather: { sky: 'clear', exact: true }, seed: 141 });
      // Move boat near hidden cedar brush pile o-p31 (580, 320) so Scan discovers it
      await t.game('setState', { day: { boat: { x: 580, y: 320, at: 'o-geo' }, jelly: 10 * 60 + 5 } });
      const cedarBeforeScan = (await t.state()).audio.uiCueCounts.uiCedar || 0;
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running' && (q.audio.cueCounts.scan || 0) >= 1, 3000, 'scan fired');
      t.expect((s.audio.cueCounts.reveal || 0) >= 1 && s.audio.stingerInfo.lastRevealDelayMs === 220,
        `Scan brush discovery fires scan + 220 ms delayed 2-note reveal confirm (reveal=${s.audio.cueCounts.reveal}, delayMs=${s.audio.stingerInfo.lastRevealDelayMs})`);
      t.equal(s.audio.uiCueCounts.uiCedar || 0, cedarBeforeScan, 'Scan does not double-fire generic uiCedar click');

      // 2. Freshwater jellyfish sighting (jelly -> shimmer) triggered cleanly during the 10-min scan clock advance
      t.expect((s.audio.cueCounts.shimmer || 0) >= 1, `Ouachita jellyfish sighting fires delicate shimmer harmonic (shimmer=${s.audio.cueCounts.shimmer})`);

      // 3. Garvan Holiday Lights sighting (Hamilton Dec after sunset -> shimmer)
      const shimBeforeLights = s.audio.cueCounts.shimmer || 0;
      await quick(t, { lake: 'hamilton', month: 12, hour: 17 * 60 + 20, weather: { sky: 'clear', exact: true }, seed: 142 });
      await t.game('act', 'spend', 40, 'test');
      s = await t.state();
      t.expect((s.audio.cueCounts.shimmer || 0) > shimBeforeLights, `Garvan Holiday Lights sighting fires shimmer harmonic (${shimBeforeLights} -> ${s.audio.cueCounts.shimmer})`);

      // 4. Circling bald eagle arrival (Ouachita Jan -> eagle whistle)
      await quick(t, { lake: 'ouachita', month: 1, hour: 10 * 60, weather: { sky: 'clear', exact: true }, seed: 143 });
      s = await t.state();
      const eagleSpot = s.day.eagle && s.day.eagle.spot;
      t.expect(!!eagleSpot, `winter Ouachita spawns circling bald eagle at ${eagleSpot}`);
      const eagleBefore = s.audio.cueCounts.eagle || 0;
      await t.game('act', 'runTo', eagleSpot);
      await t.game('act', 'finishAnim');
      s = await t.state();
      t.expect((s.audio.cueCounts.eagle || 0) > eagleBefore, `arriving at eagle spot fires distant eagle whistle (${eagleBefore} -> ${s.audio.cueCounts.eagle})`);

      // 5. Pairs partner catch (Ch. 1 Lake Catherine -> partner dock-bell double-tap)
      const partBefore = (await t.state()).audio.cueCounts.partner || 0;
      for (const sd of [144, 145, 146, 147, 148]) {
        await t.game('newGame', { mode: 'campaign', chapter: 'ch1', start: true, seed: sd, weather: { sky: 'clear', exact: true } });
        await fishAt(t, 'c-bluff');
        for (let i = 0; i < 3; i++) {
          await t.game('act', 'spend', 45, 'cast');
          if (((await t.state()).audio.cueCounts.partner || 0) > partBefore) break;
        }
        if (((await t.state()).audio.cueCounts.partner || 0) > partBefore) break;
      }
      s = await t.state();
      t.expect((s.audio.cueCounts.partner || 0) > partBefore, `pairs partner catch fires quiet dock-bell double-tap (${partBefore} -> ${s.audio.cueCounts.partner})`);

      // 6. Livewell keep, release, and cull (zero double-fired generic click)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', exact: true }, seed: 149 });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      const keepBefore = s.audio.cueCounts.livewellKeep || 0;
      const relBefore = s.audio.cueCounts.livewellRelease || 0;
      const cullBefore = s.audio.cueCounts.livewellCull || 0;
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 2.0);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.game('act', 'keep');
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 1.5);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.game('act', 'release');
      for (const w of [1.2, 1.4, 1.6, 1.8]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.game('act', 'keep');
      await t.game('resume');
      s = await t.state();
      t.expect((s.audio.cueCounts.livewellKeep || 0) > keepBefore
        && (s.audio.cueCounts.livewellRelease || 0) > relBefore
        && (s.audio.cueCounts.livewellCull || 0) > cullBefore,
        `livewell keep/release/cull all fire bespoke contact cues (${JSON.stringify({ keep: s.audio.cueCounts.livewellKeep, release: s.audio.cueCounts.livewellRelease, cull: s.audio.cueCounts.livewellCull })})`);

      // 7. Razorstone Tackle shop buy (shopBuy) & striper stocking (shopBuy / uiCedar) with zero double-fired generic click
      await t.game('scene', 'shop');
      await t.game('setState', { profile: { money: 2500 } });
      const buyBefore = (await t.state()).audio.cueCounts.shopBuy || 0;
      const cedarBeforeBuy = (await t.state()).audio.uiCueCounts.uiCedar || 0;
      await t.page.locator('#scene-shop button[data-act="buy"]:not([disabled])').first().click();
      s = await waitFor(t, (q) => (q.audio.cueCounts.shopBuy || 0) > buyBefore, 2000, 'shopBuy fired');
      t.equal(s.audio.uiCueCounts.uiCedar || 0, cedarBeforeBuy, 'shop buy fires shopBuy without double-firing generic uiCedar');

      const stockBefore = s.audio.cueCounts.shopBuy || 0;
      await t.game('act', 'stock', true);
      s = await t.state();
      t.expect((s.audio.cueCounts.shopBuy || 0) > stockBefore, `funding striper stocking fires wooden counter + acoustic chime (${stockBefore} -> ${s.audio.cueCounts.shopBuy})`);
    },
  },
  {
    name: 'Ambience volume attenuates only the ambience bus; Master Volume and M still scale everything (W4-S4-06)',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', wind: 6, exact: true }, seed: 406 });
      const render = (name, secs, opt) => t.game('audioRender', name, secs, false, { seed: 406, w: 5.0, ...opt });
      const dB = (a, b) => 20 * Math.log10(Math.max(a, 1e-9) / Math.max(b, 1e-9));

      // 1. Offline PCM through the shared buildGraph: ambienceVol moves the lake bed by its own ratio...
      const bedDef = await render('ambLakeCalm', 1.2, { vol: 0.5, ambVol: 0.55 });
      const bedLow = await render('ambLakeCalm', 1.2, { vol: 0.5, ambVol: 0.2 });
      const bedOff = await render('ambLakeCalm', 1.2, { vol: 0.5, ambVol: 0 });
      const lowDb = dB(bedLow.rms, bedDef.rms);
      const wantLowDb = dB(0.2, 0.55);
      t.expect(bedDef.rms > 0.006 && Math.abs(lowDb - wantLowDb) <= 1.0,
        `ambienceVol 0.55 -> 0.20 drops the lake bed ${lowDb.toFixed(2)} dB (want ${wantLowDb.toFixed(2)} +-1 dB; default rms ${bedDef.rmsDb} dBFS)`);
      t.expect(bedOff.rms < bedDef.rms * 0.01,
        `ambienceVol 0 silences the bed (rms ${bedOff.rmsDb} dBFS vs ${bedDef.rmsDb} dBFS at default)`);

      // ...while gameplay cues (cue and foley buses) keep the same level at any ambienceVol
      for (const [cue, secs] of [['bite', 0.6], ['surgeWindup', 0.8], ['drag', 1.2]]) {
        const a = await render(cue, secs, { vol: 0.5, ambVol: 0.55 });
        const b = await render(cue, secs, { vol: 0.5, ambVol: 0 });
        const d = dB(b.rms, a.rms);
        t.expect(a.rms > 0.001 && Math.abs(d) <= 0.2 && Math.abs(dB(b.peak, a.peak)) <= 0.2,
          `${cue} keeps its level when ambience is turned off (rms ${a.rmsDb} -> ${b.rmsDb} dBFS, delta ${d.toFixed(2)} dB)`);
      }

      // 2. Master Volume still scales both the bed and the cues together
      const bedHalf = await render('ambLakeCalm', 1.2, { vol: 0.25, ambVol: 0.55 });
      const biteDef = await render('bite', 0.6, { vol: 0.5, ambVol: 0.55 });
      const biteHalf = await render('bite', 0.6, { vol: 0.25, ambVol: 0.55 });
      const bedMasterDb = dB(bedHalf.rms, bedDef.rms);
      const biteMasterDb = dB(biteHalf.rms, biteDef.rms);
      t.expect(bedMasterDb <= -5.0 && bedMasterDb >= -7.0 && biteMasterDb <= -5.0 && biteMasterDb >= -7.0,
        `Master Volume 0.5 -> 0.25 lowers bed ${bedMasterDb.toFixed(2)} dB and bite ${biteMasterDb.toFixed(2)} dB (want about -6 dB each)`);

      // 3. Live graph: the Ambience slider holds 0.55 exactly (its step must reach the default), moves audio.ambVol only,
      //    and never rewrites master.gain; M still mutes the whole mix (master gain) and leaves the ambience level alone
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      t.expect(Math.abs(s.audio.targetGain - 0.39) < 0.001, `master target gain starts at vol * 0.78 (got ${s.audio.targetGain})`);
      await t.game('scene', 'settings');
      const slider = await t.page.evaluate(() => {
        const el = document.getElementById('amb-vol');
        return el ? { val: el.value, step: Number(el.step), min: Number(el.min), max: Number(el.max) } : null;
      });
      t.expect(slider && slider.val === '0.55' && slider.min === 0 && slider.max === 1,
        `#amb-vol renders the 0.55 default unsnapped on a 0..1 range (got ${JSON.stringify(slider)})`);
      const writesBefore = s.audio.gainWrites;
      // the AudioParam reports a scheduled value only after the audio thread has rendered it: wait for that state
      s = await waitFor(t, (q) => q.audio.ambGain != null && Math.abs(q.audio.ambGain - 0.55) < 0.005, 2000, 'live ambience bus at the 0.55 default');
      t.expect(Math.abs(s.audio.ambGain - 0.55) < 0.005, `live ambience bus starts at the 0.55 default (graph ambGain ${s.audio.ambGain})`);
      await t.page.locator('#amb-vol').evaluate((el) => { el.value = '0.2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      s = await waitFor(t, (q) => q.audio.ambVol === 0.2, 2000, 'ambience slider reaches audio');
      // the live bus itself must move, not only the stored setting: read the running graph's ambGain AudioParam
      s = await waitFor(t, (q) => q.audio.ambGain != null && Math.abs(q.audio.ambGain - 0.2) < 0.005, 2000, 'live ambience bus gain settles at 0.2');
      t.expect(Math.abs(s.audio.ambGain - 0.2) < 0.005, `the Ambience slider moves the live ambience bus to 0.2 (graph ambGain ${s.audio.ambGain})`);
      t.equal([s.settings.ambienceVol, s.settings.volume, s.audio.vol, s.audio.gainWrites], [0.2, 0.5, 0.5, writesBefore],
        'Ambience slider changes ambienceVol only: Master Volume and master.gain writes untouched');
      t.expect(Math.abs(s.audio.targetGain - 0.39) < 0.001, `master target gain stays 0.39 after the Ambience slider moves (got ${s.audio.targetGain})`);
      await t.game('scene', 'map');
      await t.page.keyboard.press('m');
      s = await waitFor(t, (q) => q.audio.on === false && q.audio.masterGain != null && q.audio.masterGain <= 0.002, 2000, 'M mutes master');
      t.equal([s.audio.targetGain, s.audio.ambVol, s.settings.ambienceVol], [0.0001, 0.2, 0.2], 'M mutes everything through master gain and keeps the Ambience setting');
      await t.page.keyboard.press('m');
      s = await waitFor(t, (q) => q.audio.on === true && q.audio.masterGain != null && q.audio.masterGain >= 0.33, 2000, 'M unmutes master');
      t.equal(s.audio.ambVol, 0.2, 'unmute keeps the chosen Ambience level');
      s = await waitFor(t, (q) => q.audio.ambGain != null && Math.abs(q.audio.ambGain - 0.2) < 0.005, 2000, 'live ambience bus still at 0.2 after unmute');
      t.expect(Math.abs(s.audio.ambGain - 0.2) < 0.005, `after M unmute the live ambience bus is back at the chosen 0.2 (graph ambGain ${s.audio.ambGain})`);
    },
  },
];
