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
];
