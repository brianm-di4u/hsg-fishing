// The 3D layer: lake, boat run, spot, cast, fight, jump, weather and dusk render with WebGL (headless runs use
// SwiftShader), the 2D fallback still works, and the painted plates load.
import { quick, fishAt, castTo, waitFor } from './helpers.mjs';

async function ready3d(t) {
  const s = await waitFor(t, (q) => q.gfx && (q.gfx.ready || q.gfx.mode === '2d') && !q.gfx.loading, 20000, '3D ready');
  return s.gfx;
}
const varied = (t, shot, label) => t.expect(shot && shot.stats && shot.stats.stddev > 12, `${label}: the frame has detail (stddev ${shot && shot.stats && Math.round(shot.stats.stddev)})`);

export const tests = [
  {
    name: '3D lake and boat run',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      const g = await ready3d(t);
      t.equal(g.mode, '3d', 'WebGL scene is up'); t.log(`gpu: ${g.gpu} · tier ${g.tier}`);
      let s = await t.state(); t.expect(s.gfx.map3d, 'the lake map is drawn in 3D');
      varied(t, await t.shot('50-map3d'), 'map');
      const lay = await t.game('act', 'layout');
      t.expect(lay.points.length >= 10, 'pins are projected from the 3D camera');
      t.expect(lay.points.every((p) => p.x > 0 && p.y > 0 && p.x < t.vp.width && p.y < t.vp.height), 'every pin is on screen');
      await t.game('act', 'runTo', 'h-garvan');
      await t.page.waitForTimeout(700);
      await t.shot('50b-run3d', { wait: false });
      await t.game('act', 'finishAnim');
      await quick(t, { lake: 'ouachita', month: 10, hour: 9 * 60, weather: { sky: 'partly' } }); await ready3d(t);
      varied(t, await t.shot('50c-map3d-ouachita'), 'Ouachita map');
    },
  },
  {
    name: '3D spot: cast, fight, jump',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } }); await ready3d(t);
      await fishAt(t, 'h-docks');
      varied(t, await t.shot('51-spot3d'), 'spot');
      // the projection round-trips: a point on the water maps to the screen and back
      const p = await t.game('act', 'toScreen', 0.45, 0.4);
      t.expect(p && p[0] > 0 && p[1] > 0 && p[0] < t.vp.width && p[1] < t.vp.height, `spot (0.45, 0.4) is on screen at ${p && p.map(Math.round)}`);
      await castTo(t, 0.45, 0.32);
      await t.game('act', 'reel', true); await t.page.waitForTimeout(400);
      await t.shot('51b-retrieve3d', { wait: false });
      await t.game('act', 'forceBite', 'largemouth', 5.2); await t.game('act', 'setHook');
      await t.game('pause');
      await t.game('setState', { fish: { fight: { tension: 0.6, dist: 40, x: 0.4, y: 0.45 } } }); await t.game('step', 1);
      varied(t, await t.shot('52-fight3d', { wait: false }), 'fight');
      await t.game('setState', { fish: { fight: { jump: 0.36, jumpT: 9, x: 0.45, y: 0.4 } } }); await t.game('step', 0);
      await t.waitFrames(3);
      await t.shot('52b-jump3d', { wait: false });
      await t.game('resume');
    },
  },
  {
    name: '3D weather and light',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 1, hour: 11 * 60, weather: { sky: 'rain' } }); await ready3d(t);
      await fishAt(t, 'o-dam');
      varied(t, await t.shot('53-rain-dam'), 'rain at Blakely Mountain Dam');
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 25, weather: { sky: 'clear' } }); await ready3d(t);
      await fishAt(t, 'c-tail');
      varied(t, await t.shot('53b-dusk-tailrace'), 'dusk at the Carpenter Dam tailrace');
    },
  },
  {
    name: '3D March dusk twilight floor and 2800K practical pools',
    async run(t) {
      // 7:42 PM March (post-sunset, isNight === true): verify 3D map dusk parity & no 2D night veil double-darkening
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 42, weather: { sky: 'clear' } });
      await ready3d(t);
      let s = await waitFor(t, (q) => q.gfx && q.gfx.map3d && q.gfx.dbg && q.gfx.dbg.light, 15000, '3D dusk map rendered');
      const ml = s.gfx.dbg.light;
      t.expect(ml && ml.ambI >= 0.48, `3D dusk map holds ambI >= 0.48 (${ml && ml.ambI.toFixed(2)})`);
      t.expect(ml && ml.moon > 0, `3D dusk map has moon > 0 (${ml && ml.moon.toFixed(2)})`);
      const veilAlpha = await t.page.evaluate(() => {
        const cv = document.getElementById('cv');
        const cx = cv.getContext('2d');
        const d = cx.getImageData(4, 4, 1, 1).data;
        return d[3];
      });
      t.equal(veilAlpha, 0, '3D dusk map skips 2D night veil overlay');
      varied(t, await t.shot('53d-dusk-map3d'), '3D dusk map');

      // Enter Carpenter Dam tailrace at 7:37 PM March (exact Ch. 1 dusk blackout window)
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 25, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'c-tail');
      await t.game('setState', { day: { clock: 19 * 60 + 37 } });
      await t.waitFrames(3);
      s = await t.state();
      const lt = s.gfx.spot && s.gfx.spot.light;
      t.expect(!!lt, 'spot3d exposes light telemetry');
      t.expect(lt.moon > 0, `March 7:37 PM has moon > 0 (${lt.moon.toFixed(2)})`);
      t.expect(lt.ambI >= 0.48, `post-sunset ambI >= 0.48 (${lt.ambI.toFixed(2)})`);
      t.expect(lt.amb[0] >= 46 / 255 - 1e-3 && lt.amb[1] >= 63 / 255 - 1e-3 && lt.amb[2] >= 94 / 255 - 1e-3, `sRGB amb >= #2E3F5E (${lt.amb.map((v) => Math.round(v * 255)).join(',')})`);
      t.expect(lt.zen[2] > lt.zen[0] && lt.hor[0] > lt.hor[2], `twilight sky keeps cobalt zenith and warm horizon`);
      t.expect(Math.abs(lt.sunPos[0] + 60) < 0.1 && Math.abs(lt.sunPos[1] - 120) < 0.1 && Math.abs(lt.sunPos[2] - 80) < 0.1, `moon key aligned to (-0.3, 0.6, 0.4)*200 (${lt.sunPos.map(Math.round).join(',')})`);
      t.equal(lt.sunHex, 0x9eb8eb, 'moon key tinted #9EB8EB');
      t.expect(lt.sunI >= 0.35, `moon key intensity >= 0.35 (${lt.sunI.toFixed(2)})`);
      t.expect(lt.lampI > 0.5 && lt.lampFixtures >= 5 && lt.poolCount >= 2, `Carpenter Dam dusk lamps & pools active (lamps=${lt.lampFixtures}, pools=${lt.poolCount}, lampI=${lt.lampI.toFixed(2)})`);
      if (s.gfx.tier === 'low') t.equal(lt.pointLights, 0, 'low tier uses 0 PointLights (CD-WF3-03)');
      else t.expect(lt.pointLights >= 1 && lt.pointLights <= 2 && lt.activePointLights === lt.pointLights, `high tier uses 1-2 active PointLights (${lt.activePointLights}/${lt.pointLights})`);

      const sampleGL = () => t.page.evaluate(() => {
        const gl = document.getElementById('gl');
        const c = document.createElement('canvas'); c.width = 160; c.height = 100;
        const cx = c.getContext('2d'); cx.drawImage(gl, 0, 0, 160, 100);
        // sample central 3D spot region (dam wall, shoreline, water, bow) avoiding HUD/fishbar edges
        const img = cx.getImageData(16, 16, 128, 60).data;
        let sum = 0, n = 0, warm = 0;
        for (let i = 0; i < img.length; i += 4) {
          const r = img[i], g = img[i + 1], b = img[i + 2];
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b; n++;
          if (r > 125 && r - b > 22 && g > 80) warm++;
        }
        return { meanLuma: sum / n, warmPx: warm };
      });
      const tailPx = await sampleGL();
      t.log(`7:37 PM c-tail WebGL sample: meanLuma=${tailPx.meanLuma.toFixed(1)}, warmPx=${tailPx.warmPx}`);
      t.expect(tailPx.meanLuma >= 32 && tailPx.meanLuma < 155, `7:37 PM tailrace is readable dusk, not blackout (${tailPx.meanLuma.toFixed(1)})`);
      t.expect(tailPx.warmPx >= 10, `2800K dam floodlights produce warm golden pixels (${tailPx.warmPx})`);

      // Couch Cove Docks at 7:37 PM: boathouse eave lamps and warm pools active
      await t.game('act', 'leave');
      await fishAt(t, 'c-docks');
      await t.game('setState', { day: { clock: 19 * 60 + 37 } });
      await t.waitFrames(3);
      s = await t.state();
      const dlt = s.gfx.spot && s.gfx.spot.light;
      t.expect(dlt && dlt.lampFixtures >= 3 && dlt.poolCount >= 2 && dlt.lampI > 0.5, `dusk boathouse eaves have warm lamps & pools (lamps=${dlt && dlt.lampFixtures}, pools=${dlt && dlt.poolCount})`);
      const dockPx = await sampleGL();
      t.expect(dockPx.meanLuma >= 30, `7:37 PM boathouses stay readable (${dockPx.meanLuma.toFixed(1)})`);
      varied(t, await t.shot('53c-dusk-docks'), 'dusk at Couch Cove Docks');

      // Midday check: practical dusk lamps turn completely off when lt.day >= 0.35
      await t.game('setState', { day: { clock: 12 * 60 } });
      await t.waitFrames(3);
      s = await t.state();
      const dayLt = s.gfx.spot && s.gfx.spot.light;
      t.equal(dayLt.lampI, 0, 'midday practical lamps are off');
      t.equal(dayLt.activePointLights, 0, 'midday PointLights are inactive');
    },
  },
  {
    name: '3D March dusk high-tier PointLight budget',
    url: 'index.html?q=high',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 25, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'c-tail');
      await t.game('setState', { day: { clock: 19 * 60 + 37 } });
      await t.waitFrames(3);
      const s = await t.state();
      t.equal(s.gfx.tier, 'high', 'forced high tier active');
      const lt = s.gfx.spot && s.gfx.spot.light;
      t.expect(lt && lt.pointLights >= 1 && lt.pointLights <= 2 && lt.activePointLights === lt.pointLights, `high tier caps pooled PointLights at 1..2 (${lt && lt.activePointLights}/${lt && lt.pointLights})`);
      varied(t, await t.shot('53e-dusk-tailrace-high'), 'high-tier dusk tailrace');
    },
  },
  {
    name: '2D fallback',
    url: 'index.html?gl=0',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      const s = await t.state(); t.equal(s.gfx.mode, '2d', '?gl=0 keeps the 2D renderer');
      t.expect(!s.gfx.map3d, 'map is 2D');
      varied(t, await t.shot('54-fallback-map'), 'fallback map');
      await fishAt(t, 'h-garvan');
      varied(t, await t.shot('54b-fallback-spot'), 'fallback spot');
    },
  },
  {
    name: 'painted species plates',
    async run(t) {
      await t.game('scene', 'journal');
      const ok = await t.page.evaluate(() => new Promise((res) => { const end = Date.now() + 8000; const f = () => { if (window.__game.isIdle()) res(true); else if (Date.now() > end) res(false); else setTimeout(f, 100); }; f(); }));
      t.expect(ok, 'plates finish loading');
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      await castTo(t); await t.game('act', 'forceBite', 'bluegill', 0.6); await t.game('act', 'setHook'); await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 4000, 'catch card');
      await t.shot('55-catch-painted');
    },
  },
];
