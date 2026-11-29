// The 3D layer: lake, boat run, spot, cast, fight, jump, weather and dusk render with WebGL (headless runs use
// SwiftShader), the 2D fallback still works, and the painted plates load.
import { quick, fishAt, castTo, waitFor, assetsReady, fishPlatesReady, hookFish } from './helpers.mjs';

async function ready3d(t) {
  const s = await waitFor(t, (q) => q.gfx && (q.gfx.ready || q.gfx.mode === '2d') && !q.gfx.loading, 20000, '3D ready');
  return s.gfx;
}
const varied = (t, shot, label) => t.expect(shot && shot.stats && shot.stats.stddev > 12, `${label}: the frame has detail (stddev ${shot && shot.stats && Math.round(shot.stats.stddev)})`);

// Count three.js math-object constructions over `frames` rendered frames (W3-S4-04). three r180's constructors write
// isVector3 / isVector4 on the prototype and isColor / isPlane / isQuaternion on the instance, so a counting setter on
// each prototype sees every `new` and every clone(). Nothing else runs inside the window (getState() builds debug
// vectors), and every descriptor is restored afterwards. `where` lists the top call sites, for the log.
async function countMathAllocs(t, frames) {
  return t.page.evaluate((n) => new Promise((resolve) => {
    const kinds = [['isVector3', THREE.Vector3], ['isVector4', THREE.Vector4], ['isColor', THREE.Color], ['isPlane', THREE.Plane], ['isQuaternion', THREE.Quaternion]];
    const counts = {}, where = {}, saved = [];
    for (const [k, C] of kinds) {
      const P = C.prototype; counts[k] = 0;
      saved.push([P, k, Object.getOwnPropertyDescriptor(P, k)]);
      Object.defineProperty(P, k, {
        configurable: true,
        get() { return true; },
        set(v) {
          counts[k]++;
          const st = String(new Error().stack || '').split('\n').slice(2, 5).map((x) => x.trim().replace(/\(.*[\\/]/, '(')).join(' < ');
          where[st] = (where[st] || 0) + 1;
          if (this !== P) Object.defineProperty(this, k, { value: v, writable: true, configurable: true, enumerable: true });
        },
      });
    }
    const t0 = performance.now(); let left = n, rendered = 0;
    const tick = () => {
      rendered++;
      if (--left > 0) { requestAnimationFrame(tick); return; }
      for (const [P, k, d] of saved) { if (d) Object.defineProperty(P, k, d); else delete P[k]; }
      resolve({ counts, total: Object.values(counts).reduce((a, b) => a + b, 0), frames: rendered, ms: Math.round(performance.now() - t0), where: Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 6) });
    };
    requestAnimationFrame(tick);
  }), frames);
}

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
      await fishPlatesReady(t);
      const ok = await t.page.evaluate(() => new Promise((res) => { const end = Date.now() + 8000; const f = () => { if (window.__game.isIdle()) res(true); else if (Date.now() > end) res(false); else setTimeout(f, 100); }; f(); }));
      t.expect(ok, 'plates finish loading');
      const sp = await t.state();
      t.equal([sp.gfx.scenesReady, sp.gfx.fishReady, sp.gfx.plates], [true, true, true], 'journal triggers deferred fish plates and sets fishReady/plates');
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      await castTo(t); await t.game('act', 'forceBite', 'bluegill', 0.6); await t.game('act', 'setHook'); await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 4000, 'catch card');
      await t.shot('55-catch-painted');
    },
  },
  {
    name: '3D GPU disposal: 6-spot and 2-lake switch shared buffer and texture survival',
    url: 'index.html?q=high',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      let s = await waitFor(t, (q) => q.gfx && q.gfx.map3d && q.gfx.mem, 15000, '3D map ready on high tier');
      t.equal(s.gfx.tier, 'high', 'high tier active so 512x512 HalfFloat reflection RT is allocated');
      const m0 = s.gfx.shared.models;
      t.expect(m0.ready && m0.boat.meshes > 0 && m0.boat.sharedGeo === m0.boat.meshes && m0.boat.sharedMat === m0.boat.meshes, `MODELS.boat meshes all tagged shared (${m0.boat.sharedGeo}/${m0.boat.meshes} geo, ${m0.boat.sharedMat}/${m0.boat.meshes} mat)`);
      for (const k of ['pine', 'oak', 'oak_bare', 'cedar', 'rock0', 'rock1', 'rock2']) {
        t.expect(m0.geoms[k] === true, `MODELS.${k} geometry tagged shared and intact`);
      }
      t.expect(s.gfx.shared.lakeRes.allShared && s.gfx.shared.lakeRes.lakes.includes('hamilton'), 'lakeRes(hamilton) textures tagged shared');
      const memMap0 = { ...s.gfx.mem };

      // Spot 1: h-docks + hook largemouth so cached fishTexture('largemouth') is created and bound to ShaderMaterial.uniforms.map
      await fishAt(t, 'h-docks');
      await castTo(t, 0.45, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 4.2);
      await t.game('act', 'setHook');
      await t.waitFrames(3);
      s = await t.state();
      const ft0 = s.gfx.shared.fishTex.entries.largemouth;
      t.expect(!!ft0 && ft0.shared === true && ft0.own === false, 'CD-WF6-04: cached fishTexture(largemouth) has userData.shared=true and NOT own=true');
      t.expect(s.gfx.spot != null && s.gfx.fish3d && s.gfx.fish3d.vis, 'spot 1 and 3D fish card rendered');
      const memSpot1 = { ...s.gfx.mem };
      const statsBeforeRebuild = { ...s.gfx.gpuStats };

      // Force an in-place spot3d key switch (clarity change) while still in scene-fish to exercise spot3d.js dropSpot()
      const nextClarity = s.day.weather.clarity === 'muddy' ? 'clear' : 'muddy';
      await t.game('setState', { day: { weather: { clarity: nextClarity } } });
      await t.waitFrames(3);
      s = await t.state();
      t.expect(s.gfx.gpuStats.rtDisposed >= statsBeforeRebuild.rtDisposed + 1, `in-place spot rebuild disposed reflection RT (${s.gfx.gpuStats.rtDisposed})`);
      t.expect(s.gfx.gpuStats.ownTexDisposed >= statsBeforeRebuild.ownTexDisposed + 2, `in-place spot rebuild disposed shTex & bedTex (${s.gfx.gpuStats.ownTexDisposed})`);
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'in-place spot rebuild disposed zero shared resources');

      // Resolve catch and leave spot -> verify scene exit calls dropSpot()
      await t.game('act', 'land');
      await t.game('act', 'release');
      const statsBeforeExit = { ...s.gfx.gpuStats };
      await t.game('act', 'leave');
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot, null, 'leaving scene-fish calls dropSpot() and clears S3');
      t.expect(s.gfx.gpuStats.rtDisposed >= statsBeforeExit.rtDisposed + 1, 'scene exit disposed reflection RT');
      t.expect(s.gfx.gpuStats.ownTexDisposed >= statsBeforeExit.ownTexDisposed + 2, 'scene exit disposed per-spot shTex and bedTex');
      const stN = s.gfx.shared.shoreTex ? s.gfx.shared.shoreTex.count : 0;
      t.expect(s.gfx.shared.shoreTex && s.gfx.shared.shoreTex.allShared && stN === 4, `CD-WF3-02/04: 4 shared procedural shore textures cached (${JSON.stringify(s.gfx.shared.shoreTex)})`);
      t.expect(s.gfx.mem.textures <= memMap0.textures + 1 + stN, `after exiting spot 1, GPU textures (${s.gfx.mem.textures}) returned to map baseline + cached fishTex + shared shoreTex (${memMap0.textures + 1 + stN})`);

      // Spot 2 (concrete damFace now merged into shared concrete bucket) & Spot 3 on Lake Hamilton
      const statsBeforeDamC = { ...s.gfx.gpuStats };
      await fishAt(t, 'h-riprap'); await t.waitFrames(3); await t.game('act', 'leave'); await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.gpuStats.ownTexDisposed >= statsBeforeDamC.ownTexDisposed + 2, `concrete dam spot disposed per-spot shTex & bedTex while keeping shared concrete texture (${s.gfx.gpuStats.ownTexDisposed - statsBeforeDamC.ownTexDisposed})`);
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'concrete dam spot exit disposed zero shared textures');
      await fishAt(t, 'h-garvan'); await t.waitFrames(3); await t.game('act', 'leave'); await t.waitFrames(2);

      // Lake switch 1: Hamilton -> Ouachita (exercises map3d dropMap() -> disposeTree())
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && q.gfx.shared.lakeRes.lakes.includes('ouachita'), 15000, 'Ouachita 3D map ready');
      s = await t.state();
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'lake switch 1 (map3d dropMap) disposed zero shared resources');

      // Spot 4 (earth damFace now merged into shared riprap & concrete buckets) & Spot 5 on Lake Ouachita
      const statsBeforeDamE = { ...s.gfx.gpuStats };
      await fishAt(t, 'o-dam'); await t.waitFrames(3); await t.game('act', 'leave'); await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.gpuStats.ownTexDisposed >= statsBeforeDamE.ownTexDisposed + 2, `earth dam spot disposed per-spot shTex & bedTex while keeping shared riprap/concrete textures (${s.gfx.gpuStats.ownTexDisposed - statsBeforeDamE.ownTexDisposed})`);
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'earth dam spot exit disposed zero shared textures');
      await fishAt(t, 'o-upper'); await t.waitFrames(3); await t.game('act', 'leave'); await t.waitFrames(2);

      // Lake switch 2: Ouachita -> Hamilton
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d, 15000, 'Hamilton 3D map re-entered');

      // Spot 6: return to h-docks and re-hook largemouth -> verify buffers, textures, and rendered fish pixels survive
      await fishAt(t, 'h-docks');
      await castTo(t, 0.45, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 4.2);
      await t.game('act', 'setHook');
      await t.game('pause');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.45, y: 0.42 } } });
      await t.game('step', 1);
      await t.waitFrames(3);
      s = await t.state();

      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'zero shared MODELS/lakeRes/fishTexture resources disposed across 6 spots + 2 lake switches');
      t.expect(s.gfx.gpuStats.rtDisposed >= 6, `all reflection RTs disposed across switches (${s.gfx.gpuStats.rtDisposed})`);
      t.expect(s.gfx.gpuStats.ownTexDisposed >= 12, `all per-spot owned textures disposed (${s.gfx.gpuStats.ownTexDisposed})`);
      t.expect(s.gfx.shared.lakeRes.allShared, 'all cached lakeRes textures remain shared');
      const ftEnd = s.gfx.shared.fishTex.entries.largemouth;
      t.expect(!!ftEnd && ftEnd.shared === true && ftEnd.own === false, 'cached fishTexture(largemouth) survived all switches intact');
      const mEnd = s.gfx.shared.models;
      t.expect(mEnd.boat.sharedGeo === mEnd.boat.meshes && mEnd.boat.sharedMat === mEnd.boat.meshes, 'MODELS.boat buffers & materials intact after 6 spots + 2 lakes');
      for (const k of ['pine', 'oak', 'oak_bare', 'cedar', 'rock0', 'rock1', 'rock2']) {
        t.expect(mEnd.geoms[k] === true, `MODELS.${k} survived all switches intact`);
      }
      // GPU memory invariance: +4 for second cached lakeRes(ouachita) + 1 for lazily GPU-uploaded 4th shared shoreTex (riprap on o-dam), zero monotonic leak
      t.log(`GPU mem: map0=${JSON.stringify(memMap0)}, spot1=${JSON.stringify(memSpot1)}, spot6=${JSON.stringify(s.gfx.mem)}, stats=${JSON.stringify(s.gfx.gpuStats)}`);
      t.expect(s.gfx.mem.textures <= memSpot1.textures + 5, `GPU texture count bounded across 6 spots + 2 lakes (${s.gfx.mem.textures} <= ${memSpot1.textures + 5})`);
      t.expect(s.gfx.mem.geometries <= memSpot1.geometries + 2, `GPU geometry count bounded across 6 spots + 2 lakes (${s.gfx.mem.geometries} <= ${memSpot1.geometries + 2})`);

      varied(t, await t.shot('56-gpu-survival', { wait: false }), 'spot 6 fight after 6-spot + 2-lake switches');
      await t.game('resume');
      await t.game('act', 'land');
      await t.game('act', 'release');
      await t.game('act', 'leave');
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot, null, 'final exit clears S3');
      t.expect(s.gfx.mem.textures <= memMap0.textures + 5 + stN, `final map GPU textures (${s.gfx.mem.textures}) bounded to baseline + ouachita lakeRes + largemouth fishTex + shared shoreTex (${memMap0.textures + 5 + stN})`);
    },
  },
  {
    name: '3D cover 1:1 parity: +Z laydowns, 11-14 ft boathouses, and emergent brush piles (W2-S3-01)',
    async run(t) {
      // 1. Laydowns (c-laydown cove): extend into water (+Z) matching fishing.js:sc.coverAt within <= 0.3 m
      await quick(t, { lake: 'catherine', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'c-laydown');
      await t.waitFrames(3);
      let s = await t.state();
      const ciLay = s.gfx.spot && s.gfx.spot.coverInfo;
      t.expect(!!ciLay && ciLay.laydowns.length >= 2, `c-laydown has >= 2 laydowns (${ciLay && ciLay.laydowns.length})`);
      for (const ld of ciLay.laydowns) {
        t.expect(ld.tip3d[2] > ld.start3d[1] + 2, `laydown extends toward boat (+Z into water, not backwards into hillside: startZ=${ld.start3d[1].toFixed(2)}, tipZ=${ld.tip3d[2].toFixed(2)})`);
        t.expect(ld.tipErrM <= 0.3, `laydown 3D tip matches fishing.js hitbox within <= 0.3 m (${ld.tipErrM.toFixed(3)} m)`);
        t.expect(ld.pitchRad > 0 && ld.tip3d[1] < 0.05, `laydown pitches gently down into water (pitch=${ld.pitchRad}, tipY=${ld.tip3d[1].toFixed(2)})`);
      }
      varied(t, await t.shot('57a-laydowns-3d'), 'laydowns cove');

      // 2. Boathouses (h-docks): 11-14 ft (3.35-4.27 m) synced width, exact outer edge (k.y1-1)*P, 11-14.5 ft flanking slips
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      s = await t.state();
      const scDock = await t.game('act', 'spotScene');
      const ciDock = s.gfx.spot && s.gfx.spot.coverInfo;
      t.expect(!!ciDock && ciDock.docks.length === 3, `h-docks has 3 playable boathouses (${ciDock && ciDock.docks.length})`);
      for (let i = 0; i < ciDock.docks.length; i++) {
        const d = ciDock.docks[i], simDock = scDock.cover.filter((c) => c.k === 'dock')[i];
        t.expect(simDock.w >= 0.11 && simDock.w <= 0.14, `fishing.js dock width in 0.11..0.14 (${simDock.w.toFixed(3)})`);
        t.expect(d.w3d >= 3.35 && d.w3d <= 4.27, `3D boathouse width in 3.35..4.27 m (11-14 ft): ${d.w3d.toFixed(2)} m`);
        t.expect(Math.abs(d.w3d - d.wSim) < 0.01, `3D boathouse width matches fishing.js 1:1 (${d.w3d.toFixed(2)} vs ${d.wSim.toFixed(2)})`);
        t.expect(Math.abs(d.zOuter3d - d.zOuterSim) < 0.01, `boathouse outer piling edge matches (k.y1-1)*P (${d.zOuter3d.toFixed(2)} vs ${d.zOuterSim.toFixed(2)})`);
      }
      t.expect(ciDock.flankingWidths.length === 8 && ciDock.flankingWidths.every((w) => w >= 3.35 && w <= 4.41), `all 8 flanking boathouses unified to 11-14.5 ft (${ciDock.flankingWidths.map((w) => w.toFixed(2)).join(', ')})`);
      varied(t, await t.shot('57b-boathouses-3d'), 'boathouses docks');

      // 3. Submerged brush piles (h-hatch): 2-3 emergent cedar tips (0.15-0.35 m) + dark subsurface bedTex halo
      await t.game('act', 'leave');
      await fishAt(t, 'h-hatch');
      await t.waitFrames(3);
      s = await t.state();
      const ciBrush = s.gfx.spot && s.gfx.spot.coverInfo;
      t.expect(!!ciBrush && ciBrush.brushes.length >= 2, `h-hatch has >= 2 brush piles (${ciBrush && ciBrush.brushes.length})`);
      for (const b of ciBrush.brushes) {
        t.expect(b.emergentTips >= 2 && b.emergentTips <= 3, `brush pile has 2-3 emergent cedar tips (${b.emergentTips})`);
        t.expect(b.maxTipY >= 0.15 && b.maxTipY <= 0.35, `emergent cedar tips protrude 0.15-0.35 m above y=0 (${b.maxTipY.toFixed(2)} m)`);
        t.expect(b.bedHaloPeak >= 0.65, `subsurface bedTex dark halo centered on brush pile (peak=${b.bedHaloPeak.toFixed(2)})`);
      }
      varied(t, await t.shot('57c-brush-emergent-3d'), 'emergent brush piles');
    },
  },
  {
    name: '3D DEM grounding, 4m house skirts, and scenic >=25% sky-clearing dams (W2-S3-02)',
    async run(t) {
      // 1. Non-shore brush spot (h-hatch, exact 13-snag.png repro): zero floating DEM pines, 4m concrete house foundation skirts
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-hatch');
      await t.waitFrames(3);
      let s = await t.state();
      const g = s.gfx.spot && s.gfx.spot.grounding;
      t.expect(!!g && g.demTrees > 0, `h-hatch rendered DEM trees grounded (${g && g.demTrees})`);
      t.expect(g.maxTreeFloat <= -1.75, `DEM trees embedded -1.8 m into actual rendered terrain mesh (maxTreeFloat=${g.maxTreeFloat.toFixed(2)} m)`);
      t.expect(g.houseSkirtMinY <= -3.95, `houseGeo() includes 4.0 m foundation skirt below y=0 (minY=${g.houseSkirtMinY} m)`);
      if (g.demHouses > 0) t.expect(g.maxHouseFloat <= 0.05, `DEM houses grounded on rendered terrain mesh (maxHouseFloat=${g.maxHouseFloat.toFixed(2)} m)`);
      varied(t, await t.shot('58a-grounded-hatch'), 'grounded h-hatch trees and houses');

      // 2. All 4 dam types: >= 25% top-of-frame sky clearance on both desktop (1280x800) & portrait mobile (390x844), centered earth spillways
      const dams = [
        ['ouachita', 5, 'o-dam', 'earth', '58b-dam-blakely'],
        ['degray', 5, 'd-dam', 'earth', '58c-dam-degray'],
        ['hamilton', 5, 'h-riprap', 'gravity', '58d-dam-carpenter'],
        ['catherine', 5, 'c-riprap', 'buttress', '58e-dam-remmel'],
        ['catherine', 3, 'c-tail', 'tailrace', '58f-dam-tailrace'],
      ];
      for (const [lake, month, spotId, kind, shotName] of dams) {
        await quick(t, { lake, month, hour: 10 * 60, weather: { sky: 'clear' } });
        await ready3d(t);
        await fishAt(t, spotId);
        await t.waitFrames(3);
        s = await t.state();
        const dm = s.gfx.spot && s.gfx.spot.dam;
        t.expect(!!dm && dm.kind === kind, `${spotId} exposes dam telemetry (${dm && dm.kind})`);
        t.expect(dm.skyClearanceRect >= 0.25, `${spotId} clears >= 25% top-of-frame sky (${(dm.skyClearanceRect * 100).toFixed(1)}% rect, ${(dm.skyClearanceFull * 100).toFixed(1)}% full)`);
        if (kind === 'earth') {
          t.expect(dm.spillwayXRange && dm.spillwayXRange[0] >= -28 && dm.spillwayXRange[1] <= 28, `${spotId} spillway & intake tower centered inside X in [-28,+28] (${JSON.stringify(dm.spillwayXRange)})`);
        }
        varied(t, await t.shot(shotName), `${spotId} scenic dam`);
      }
    },
  },
  {
    name: '3D world-first cues: eagle, breaking shad schools, channel-ledge seam, brush tips, and jellyfish (W2-S5-01)',
    async run(t) {
      // 1. DeGray January open-water hump (d-flats) with active eagle: 3D eagle in sky + breaking shad school ripples & flashes
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await t.game('setState', { day: { eagle: { spot: 'd-flats', until: 13 * 60 } } });
      await fishAt(t, 'd-flats');
      await t.waitFrames(3);
      let s = await t.state();
      const c1 = s.gfx.spot && s.gfx.spot.cues;
      t.expect(!!c1 && c1.eagleVis === true, 'active eagle spot shows 3D soaring bald eagle');
      t.expect(c1.eagleScreen && c1.eagleScreen[0] > 0 && c1.eagleScreen[0] < t.vp.width && c1.eagleScreen[1] > 40 && c1.eagleScreen[1] < t.vp.height * 0.55, `3D eagle frames inside upper sky (${JSON.stringify(c1.eagleScreen)})`);
      t.equal(c1.schoolPresent, true, 'open-water hump builds breaking shad school');
      t.expect(c1.schoolCycle >= 0 && s.gfx.spot.activeRipples >= 1, `breaking shad school emits surface splash rings (cycle=${c1.schoolCycle}, ripples=${s.gfx.spot.activeRipples})`);
      t.equal(c1.schoolVis, true, 'breaking shad school silver minnow flashes visible during boil');
      varied(t, await t.shot('59a-eagle-school-3d'), 'DeGray eagle + breaking shad school');

      // Reduced motion freezes eagle/school animation while keeping calm cues legible
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      const sRed1 = await t.state();
      await t.waitFrames(2);
      const sRed2 = await t.state();
      t.equal(sRed1.gfx.spot.cues.eagleVis, true, 'eagle stays visible in reduced motion');
      t.equal(sRed1.gfx.spot.cues.eaglePos, sRed2.gfx.spot.cues.eaglePos, 'eagle position stays still in reduced motion');
      t.equal(sRed1.gfx.spot.cues.schoolVis, true, 'reduced-motion school keeps static surface hint');
      await t.game('setState', { settings: { motion: 'full' } });

      // 2. Channel ledge (h-channel): water shader activates ledge seam synced to sc.ledgeY
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await t.waitFrames(3);
      s = await t.state();
      const scCh = await t.game('act', 'spotScene');
      const expectedLedgeZ = Math.round(((scCh.ledgeY - 1) * 30.48) * 100) / 100;
      t.equal(s.gfx.spot.cues.hasLedge, true, 'channel spot enables 3D water ledge seam');
      t.expect(Math.abs(s.gfx.spot.cues.ledgeZ - expectedLedgeZ) < 0.05, `3D water ledgeZ (${s.gfx.spot.cues.ledgeZ}) matches sc.ledgeY (${expectedLedgeZ})`);
      t.equal(s.gfx.spot.cues.eagleVis, false, 'non-eagle spot hides 3D eagle');
      varied(t, await t.shot('59b-channel-ledge-3d'), 'Hamilton channel ledge seam');

      // 3. Lake Ouachita July freshwater jellyfish sighting: triggers 18 s visual beside boat & inside underwater inset, then expires cleanly
      await quick(t, { lake: 'ouachita', month: 7, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'o-geo');
      s = await t.state();
      await t.game('setState', { day: { jelly: s.day.clock + 2 } });
      await t.game('act', 'spend', 5, 'test');
      s = await t.state();
      t.expect(s.day.jellyRem >= 17.5 && s.day.jellyRem <= 18, `Ouachita jellyfish sighting arms 18 s duration (${s.day.jellyRem})`);
      t.expect(s.profile.journal.events.jelly >= 1, 'jellyfish sighting logged in journal');
      await castTo(t, 0.5, 0.42);
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot.cues.jellyVis, true, '3D translucent jellyfish visible beside boat');
      t.expect(s.gfx.spot.cues.jellyCount >= 3 && s.gfx.spot.cues.jellyCount <= 4, `renders 3-4 freshwater jellyfish (${s.gfx.spot.cues.jellyCount})`);
      t.equal(s.gfx.spot.cues.jellyInUw, true, 'freshwater jellyfish visible inside underwater camera inset');
      varied(t, await t.shot('59c-ouachita-jellyfish-3d', { wait: false }), 'Ouachita freshwater jellyfish + underwater inset');
      // Tick past 18 s -> jellyfish clears cleanly
      await t.game('pause');
      await t.game('step', 60 * 19);
      await t.game('resume');
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.day.jellyRem, 0, 'jellyfish timer expires after 18 s');
      t.equal(s.gfx.spot.cues.jellyVis, false, '3D jellyfish hides cleanly after 18 s');
    },
  },
  {
    name: '3D dam riprap boulder albedo band and soft dam face contrast (W2-S1-04)',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 1, hour: 11 * 60, weather: { sky: 'rain' } });
      await ready3d(t);
      await fishAt(t, 'o-dam');
      await t.waitFrames(3);
      const s = await t.state();
      const rr = s.gfx.spot && s.gfx.spot.riprap;
      t.expect(!!rr && rr.rockCount >= 200, `Blakely Mountain Dam scatters waterline riprap boulders (${rr && rr.rockCount})`);
      t.expect(rr.bankRockRangeSrgb[0] >= 0.38 && rr.bankRockRangeSrgb[1] <= 0.56, `bankMat rock stays in calm mid-value band (${JSON.stringify(rr.bankRockRangeSrgb)})`);
      if (rr.hasGlbRocks) {
        // CD-WF3-05: rock.glb vertex colors (~0.556 sRGB) require 0.62-0.84 sRGB instance tints to land final boulders in 0.38-0.54 sRGB
        t.expect(rr.instanceRangeSrgb[0] >= 0.62 && rr.instanceRangeSrgb[1] <= 0.85, `CD-WF3-05 rock.glb instance tints compensated to 0.62-0.84 sRGB (${JSON.stringify(rr.instanceRangeSrgb)})`);
      }
      t.expect(rr.finalRangeSrgb[0] >= 0.37 && rr.finalRangeSrgb[1] <= 0.55, `final riprap boulder albedo lands inside 0.38-0.54 sRGB (${JSON.stringify(rr.finalRangeSrgb)})`);
      const bankMid = (rr.bankRockRangeSrgb[0] + rr.bankRockRangeSrgb[1]) * 0.5;
      const maxDelta = Math.max(Math.abs(rr.finalRangeSrgb[0] - bankMid), Math.abs(rr.finalRangeSrgb[1] - bankMid));
      t.expect(maxDelta <= 0.18, `riprap boulders stay within <= 18% value delta vs bankMat rock (delta=${(maxDelta * 100).toFixed(1)}%)`);
      t.expect(rr.damRiprapStrokeAlpha != null && rr.damRiprapStrokeAlpha <= 0.20, `earth dam riprap canvas stroke alpha softened <= 0.20 (${rr.damRiprapStrokeAlpha})`);
      varied(t, await t.shot('53f-rain-dam-calm-riprap'), 'calm mid-value dam riprap');
    },
  },
  {
    name: '3D Checkerboard water reflections, above-water FogExp2, asymmetric bushes, half-Lambert foliage, and satin graphite rod (W2-S1-02)',
    url: 'index.html?q=high',
    async run(t) {
      // 1. Stained water (Hamilton Docks, high tier): planar reflection mix <= 0.35, Fresnel cap <= 0.52, tint 20-30%, above-water FogExp2, half-Lambert foliage, non-spherical bushes, satin graphite rod + cork grip
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained', wind: 6 } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const sp = s.gfx.spot;
      t.expect(!!sp.waterCfg && sp.waterCfg.reflMix <= 0.35 && sp.waterCfg.reflMix >= 0.15, `stained planar reflection mix capped <= 0.35 (${sp.waterCfg && sp.waterCfg.reflMix})`);
      t.expect(sp.waterCfg.fresCap <= 0.52, `near-zone Fresnel capped <= 0.52 (${sp.waterCfg.fresCap})`);
      t.expect(sp.waterCfg.reflTint >= 0.20 && sp.waterCfg.reflTint <= 0.30, `reflections tinted 20-30% toward body color (${sp.waterCfg.reflTint})`);
      t.equal(sp.fog.active, true, 'above-water THREE.FogExp2 assigned to s.scene.fog');
      t.expect(sp.fog.density > 0 && Math.abs(sp.fog.density - sp.fog.expectedDensity) < 1e-6, `above-water FogExp2 density synced to 0.00045 * lt.fogDensity (${sp.fog.density})`);
      t.equal(sp.foliage.halfLambert, true, 'foliageMaterial enables warm half-Lambert wrap');
      t.expect(sp.foliage.undersideLift >= 0.15, `foliageMaterial lifts underside sky ambient (${sp.foliage.undersideLift})`);
      t.expect(!!sp.foliage.bush && sp.foliage.bush.tris <= 140 && sp.foliage.bush.radialCv >= 0.18, `bushGeo() builds asymmetric low-poly shrub cluster (tris=${sp.foliage.bush && sp.foliage.bush.tris}, radialCv=${sp.foliage.bush && sp.foliage.bush.radialCv})`);
      t.equal(sp.rod.blankHex, 0x3a4654, 'rod blank upgraded to satin graphite #3A4654');
      t.equal(sp.rod.gripHex, 0x9c7a55, 'rod grip upgraded to warm cork #9C7A55');
      t.equal(sp.rod.hasSkyRim, true, 'rod blank includes sky rim highlight');
      varied(t, await t.shot('51c-checkerboard-spot3d'), 'Checkerboard water + fog + graphite rod');

      // 2. Calm clear water (Ouachita, wind 0): planar reflection mix still <= 0.38 ceiling (CD-WF2-01)
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear', wind: 0 } });
      await ready3d(t);
      await fishAt(t, 'o-geo');
      await t.waitFrames(3);
      s = await t.state();
      t.expect(s.gfx.spot.waterCfg.reflMix <= 0.38, `calm clear planar reflection mix stays <= 0.38 max (CD-WF2-01: ${s.gfx.spot.waterCfg.reflMix})`);
      // Verify above-water fog survives an underwater retrieve pass cleanly
      await castTo(t, 0.5, 0.38);
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot.fog.active, true, 'above-water FogExp2 restored cleanly after renderUnderwater()');
      t.expect(Math.abs(s.gfx.spot.fog.density - s.gfx.spot.fog.expectedDensity) < 1e-6, 'above-water fog density intact after underwater render pass');
    },
  },
  {
    name: 'Reserved focal accents (.seg.on, warm-brick #action), opposing fight chevrons, and 0.45-0.55 m underwater inset (W2-S1-03)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' }, settings: { theme: 'light' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);

      const readColors = () => t.page.evaluate(() => {
        const seg = document.querySelector('#fishbar .seg.on');
        const act = document.getElementById('action');
        const scs = seg ? getComputedStyle(seg) : null;
        const acs = act ? getComputedStyle(act) : null;
        const ar = act ? act.getBoundingClientRect() : null;
        return {
          segBg: scs && scs.backgroundColor,
          segColor: scs && scs.color,
          actBg: acs && acs.backgroundColor,
          actColor: acs && acs.color,
          actH: ar ? Math.round(ar.height) : 0,
          actW: ar ? Math.round(ar.width) : 0,
        };
      });

      // 1. Light theme resting controls: .seg.on stepped down to deep lake #1E4E79 (not #F2A541), #action warm brick #8E3622 & compact 68-76 px desktop (>=64 px mobile)
      const cLight = await readColors();
      t.equal(cLight.segBg, 'rgb(30, 78, 121)', `light .seg.on uses deep lake #1E4E79 instead of reserved gold (${cLight.segBg})`);
      t.equal(cLight.actBg, 'rgb(142, 54, 34)', `light resting #action uses warm lodge brick #8E3622 (${cLight.actBg})`);
      if (t.viewport === 'desktop') {
        t.expect(cLight.actH >= 68 && cLight.actH <= 76, `desktop resting #action compacted to 68-76 px (got ${cLight.actH} px)`);
      } else {
        t.expect(cLight.actH >= 64, `mobile resting #action preserves >= 64 px touch affordance (got ${cLight.actH} px)`);
      }
      await t.shot('51d-reserved-accents-light');

      // 2. Dark theme resting controls: WCAG-verified #B5472A (CD-WF5-03, never #F2A541 or failing #C95D3E) & #2C5677 .seg.on
      await t.game('setState', { settings: { theme: 'dark' } });
      await t.waitFrames(2);
      const cDark = await readColors();
      t.equal(cDark.segBg, 'rgb(44, 86, 119)', `dark .seg.on uses deep lake #2C5677 (${cDark.segBg})`);
      t.equal(cDark.actBg, 'rgb(181, 71, 42)', `dark resting #action uses WCAG-verified #B5472A per CD-WF5-03 (${cDark.actBg})`);
      await t.game('setState', { settings: { theme: 'light' } });

      // 3. Underwater retrieve inset: 0.45-0.55 m standoff, subtle lure rim light, visible s.line, hidden s.spray & s.cross
      await castTo(t, 0.48, 0.35);
      await t.game('act', 'reel', true);
      await t.waitFrames(4);
      let s = await t.state();
      const uw = s.gfx.spot && s.gfx.spot.uw;
      t.expect(!!uw && uw.dist >= 0.45 && uw.dist <= 0.55, `underwater camera standoff tightened to 0.45-0.55 m (${uw && uw.dist} m)`);
      t.equal(uw.lineVis, true, 's.line stays visibly attached inside renderUnderwater() (CD-WF4-05)');
      t.equal([uw.sprayHidden, uw.crossHidden], [true, true], 's.spray and s.cross hidden inside renderUnderwater() (CD-WF4-05)');
      t.expect(uw.lureRim >= 0.15, `active lure receives subtle underwater rim light (${uw.lureRim})`);
      t.expect(uw.fogD <= 0.40, `stained underwater fog lowered for lure legibility (${uw.fogD})`);
      await t.shot('51e-underwater-close-line', { wait: false });

      // 4. Active bite triggers reserved WCAG-safe Strike Coral (#F06E5B light) on #action.ph-bite
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 4.5);
      await t.waitFrames(2);
      const cBite = await readColors();
      t.equal(cBite.actBg, 'rgb(240, 110, 91)', `active bite fires WCAG-safe Strike Coral #F06E5B on #action.ph-bite (${cBite.actBg})`);

      // 5. Active fight: opposing clamped chevron '< PULL' / 'PULL >' + close underwater fight view
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.45, y: 0.45, heading: 1, surge: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('step', 1);
      await t.waitFrames(3);
      let lay = await t.game('act', 'layout');
      const ch = lay.fishHud && lay.fishHud.chevron;
      t.expect(!!ch && ch.label === '< PULL' && ch.pullDir === -1, `fight chevron opposes fish heading ('< PULL', got ${JSON.stringify(ch)})`);
      t.expect(ch.x0 >= lay.water.x + 8 && ch.x1 <= lay.water.x + lay.water.w - 8, 'fight chevron stays clamped inside R');
      await t.shot('52c-fight-accents-chevron', { wait: false });
      await t.game('resume');
    },
  },
  {
    name: 'Golden-Hour sky/sun/fog grading and procedural cedar/roof/concrete boathouse & seawall textures (W2-S2-01)',
    url: 'index.html?q=high',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained', wind: 5 } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const sp = s.gfx.spot;
      // 1. Warm Golden-Hour Ouachita Field Guide daytime grading (hor, sunCol, fogCol warmed toward 01-title.png North Star)
      t.expect(!!sp.light && sp.light.hor[0] > sp.light.hor[2] + 0.03, `daytime horizon graded warm cream-gold (r=${sp.light && sp.light.hor[0].toFixed(3)} > b=${sp.light && sp.light.hor[2].toFixed(3)})`);
      t.expect(sp.light.sunCol[0] > sp.light.sunCol[2] + 0.08, `daytime sun graded warm golden (r=${sp.light.sunCol[0].toFixed(3)} > b=${sp.light.sunCol[2].toFixed(3)})`);
      t.expect(sp.light.fogCol[0] > sp.light.fogCol[2], `daytime fog carries warm golden-hour cast (r=${sp.light.fogCol[0].toFixed(3)} > b=${sp.light.fogCol[2].toFixed(3)})`);
      // 2. Shared 256x256 RepeatWrapping procedural textures on boathouses & seawalls merged into <= 4 static cover draw calls (CD-WF3-02)
      const cb = sp.coverBatches;
      t.expect(!!cb && cb.drawCalls >= 3 && cb.drawCalls <= 4, `h-docks static cover merged by material bucket into <= 4 draw calls (${cb && cb.drawCalls})`);
      t.expect(cb.buckets.includes('cedar') && cb.buckets.includes('roof') && cb.buckets.includes('concrete'), `h-docks applies cedar, roof, and concrete texture buckets (${JSON.stringify(cb.buckets)})`);
      t.equal(cb.sharedTextures, 3, 'all 3 procedural shore textures tagged userData.shared=true (not own, CD-WF3-04)');
      varied(t, await t.shot('51f-golden-hour-textured-docks'), 'golden-hour textured boathouses & seawall');
      // 3. Spot switch disposal safety: shared procedural textures survive spot switches with 0 shared disposals
      const sharedBefore = s.gfx.gpuStats.sharedDisposed;
      await t.game('act', 'leave');
      await fishAt(t, 'h-hatch');
      await t.waitFrames(2);
      await t.game('act', 'leave');
      await fishAt(t, 'h-docks');
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.gpuStats.sharedDisposed, sharedBefore, 'shared procedural shore textures never disposed across spot switches (CD-WF6-04)');
      t.equal(s.gfx.spot.coverBatches.sharedTextures, 3, 'returning to h-docks reuses all 3 shared procedural shore textures cleanly');
    },
  },
  {
    name: '3D live cover handles: attached coverAbove/coverSubmerged, underwater culling, and noRefl exclusion (W3-P-N02)',
    url: 'index.html?q=high',
    async run(t) {
      // 1. Hamilton Docks (above-water boathouses + seawalls): live attached cover -> coverAbove populated, culled in underwater pass and restored
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const clDock = s.gfx.spot && s.gfx.spot.coverLive;
      t.expect(!!clDock && clDock.attached && clDock.aboveAttached && clDock.submergedAttached, `h-docks cover, coverAbove & coverSubmerged live-attached to scene (${JSON.stringify(clDock)})`);
      t.expect(clDock.aboveMeshes >= 3 && clDock.aboveMeshes <= 4 && clDock.submergedMeshes === 0, `h-docks populates coverAbove (${clDock.aboveMeshes}) and leaves coverSubmerged empty (${clDock.submergedMeshes})`);
      t.equal(clDock.noReflSubmerged, true, 'coverSubmerged registered in scene.userData.noRefl');
      await castTo(t, 0.48, 0.36);
      await t.game('act', 'reel', true);
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot.uw.coverAboveHidden, true, 'renderUnderwater() hides live coverAbove during scissor pass');
      t.equal(s.gfx.spot.uw.coverSubmergedVis, true, 'renderUnderwater() keeps coverSubmerged visible during scissor pass');
      t.equal(s.gfx.spot.coverLive.aboveVisible, true, 'coverAbove visibility restored cleanly after renderUnderwater()');
      await t.game('act', 'reel', false);
      await t.game('scene', 'map');

      // 2. Submerged brush spot (h-hatch): populates coverSubmerged, leaves coverAbove empty
      await fishAt(t, 'h-hatch');
      await t.waitFrames(3);
      s = await t.state();
      const clBrush = s.gfx.spot && s.gfx.spot.coverLive;
      t.expect(!!clBrush && clBrush.attached && clBrush.submergedMeshes >= 1 && clBrush.aboveMeshes === 0, `h-hatch populates coverSubmerged (${clBrush && clBrush.submergedMeshes}) and leaves coverAbove empty (${clBrush && clBrush.aboveMeshes})`);
      t.equal(clBrush.noReflSubmerged, true, 'h-hatch coverSubmerged excluded from planar reflection pass');
      await t.game('act', 'leave');

      // 3. Laydown cove (c-laydown) & dam face (o-dam)
      await quick(t, { lake: 'catherine', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'c-laydown');
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.coverLive.submergedMeshes >= 1 && s.gfx.spot.coverLive.aboveMeshes === 0, `c-laydown places laydowns in coverSubmerged (${JSON.stringify(s.gfx.spot.coverLive)})`);

      await quick(t, { lake: 'ouachita', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'o-dam');
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.coverLive.aboveMeshes >= 1 && s.gfx.spot.coverLive.submergedMeshes === 0, `o-dam places damFace in coverAbove (${JSON.stringify(s.gfx.spot.coverLive)})`);
    },
  },
  {
    name: 'Pipeline hooks: theme-color, audioList/audioRender, live Graphics & Underwater cam settings, and webglcontextrestored (W3-S5-03)',
    async run(t) {
      // 1. theme-color meta tag (permitted under CD-WF0-06)
      const themeCol = await t.page.evaluate(() => {
        const m = document.querySelector('meta[name="theme-color"]');
        return m ? m.getAttribute('content') : null;
      });
      t.equal(themeCol, '#14283A', '<meta name="theme-color" content="#14283A"> present');

      // 2. audioList() and OfflineAudioContext audioRender() without touching live AudioContext
      const list = await t.game('audioList');
      t.equal(list.music, [], 'CD-WF6-03: no continuous synth music loops');
      t.expect(Array.isArray(list.ambience) && Array.isArray(list.cues) && list.cues.length >= 17, `audioList exposes cues (${list.cues && list.cues.length})`);
      for (const req of ['click', 'cast', 'plop', 'bite', 'hook', 'splash', 'fanfare', 'drag', 'motor']) {
        t.expect(list.cues.includes(req), `audioList includes ${req}`);
      }
      const rBite = await t.game('audioRender', 'cue:bite', 0.5, true);
      t.expect(rBite && rBite.peak > 0.01 && rBite.peak < 1 && rBite.rms > 0, `audioRender(cue:bite) renders valid waveform (peak=${rBite && rBite.peak}, rms=${rBite && rBite.rms})`);
      t.expect(typeof rBite.wav === 'string' && rBite.wav.startsWith('UklGR'), 'wantWav=true returns base64 RIFF/WAVE');
      const rMix = await t.game('audioRender', 'mix', 1.6, false, { vol: 1.0 });
      t.expect(rMix && rMix.peak > 0.05 && Number.isFinite(rMix.peakDb) && Number.isFinite(rMix.rmsDb), `audioRender(mix) renders busiest cue mix (peak=${rMix && rMix.peak}, peakDb=${rMix && rMix.peakDb})`);
      const rDrag = await t.game('audioRender', 'drag', 0.4, false);
      t.expect(rDrag && rDrag.peak > 0.001, `audioRender(drag) renders continuous drag (${rDrag && rDrag.peak})`);
      let s = await t.state();
      t.equal(s.audio.created, false, 'offline audioRender leaves live AudioContext untouched');

      // 3. Default settings & live Settings controls for Graphics and Underwater cam
      t.equal([s.settings.graphics, s.settings.uwcam], ['auto', true], 'defaultSettings includes graphics=auto and uwcam=true');
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await castTo(t, 0.48, 0.36);
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.mode, '3d', 'starts in 3D mode');
      t.expect(s.gfx.spot && s.gfx.spot.uw != null, 'underwater inset active when uwcam=true');

      // Open Settings UI and toggle uwcam Off + Graphics Low -> live update
      await t.game('scene', 'settings');
      await t.page.locator('[data-act="set"][data-k="uwcam"]').click();
      await t.page.locator('[data-act="set"][data-k="graphics"][data-v="low"]').click();
      s = await t.state();
      t.equal([s.settings.uwcam, s.settings.graphics, s.gfx.tier, s.gfx.mode], [false, 'low', 'low', '3d'], 'Settings live-updates uwcam=false and graphics=low');
      await t.page.locator('[data-act="back"]').click();
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot && s.gfx.spot.uw, null, 'uwcam=false disables underwater inset live');

      // Switch to Graphics 2D live, then back to High live
      await t.game('scene', 'settings');
      await t.page.locator('[data-act="set"][data-k="graphics"][data-v="2d"]').click();
      s = await t.state();
      t.equal([s.settings.graphics, s.gfx.mode, s.gfx.spot], ['2d', '2d', null], 'graphics=2d drops 3D spot and switches cleanly to 2D');
      await t.page.locator('[data-act="set"][data-k="graphics"][data-v="high"]').click();
      await t.page.locator('[data-act="set"][data-k="uwcam"]').click();
      await t.page.locator('[data-act="back"]').click();
      await t.waitFrames(3);
      s = await t.state();
      t.equal([s.settings.graphics, s.settings.uwcam, s.gfx.mode, s.gfx.tier], ['high', true, '3d', 'high'], 'graphics=high and uwcam=true restore 3D high tier live');
      t.expect(s.gfx.spot && s.gfx.spot.uw != null, 're-enabling uwcam restores underwater inset');

      // 4. webglcontextlost -> 2D fallback, webglcontextrestored -> clean 3D recovery
      const restoresBefore = s.gfx.restores || 0;
      await t.page.evaluate(() => {
        const gl = document.getElementById('gl');
        gl.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      });
      s = await t.state();
      t.equal([s.gfx.mode, s.gfx.contextLost, s.gfx.spot], ['2d', true, null], 'webglcontextlost drops to 2D and frees stale spot');
      const hasGlLost = await t.page.evaluate(() => document.body.classList.contains('gl'));
      t.equal(hasGlLost, false, 'webglcontextlost removes body.gl');

      await t.page.evaluate(() => {
        const gl = document.getElementById('gl');
        gl.dispatchEvent(new Event('webglcontextrestored'));
      });
      await t.waitFrames(3);
      s = await t.state();
      t.equal([s.gfx.mode, s.gfx.contextLost, s.gfx.error], ['3d', false, null], 'webglcontextrestored recovers 3D cleanly');
      t.expect(s.gfx.restores >= restoresBefore + 1, `restores counter incremented (${s.gfx.restores})`);
      t.expect(s.gfx.spot != null, '3D spot scene rebuilt cleanly after webglcontextrestored');
      const hasGlRestored = await t.page.evaluate(() => document.body.classList.contains('gl'));
      t.equal(hasGlRestored, true, 'webglcontextrestored restores body.gl');
      varied(t, await t.shot('56b-context-restored', { wait: false }), '3D spot after webglcontextrestored');
    },
  },
  {
    name: '3D procedural rod RigSockets: +-22 deg rodYaw steering, cast pullback/whip, twitch flick, hook-set snap, surge tip-shake, and underwater s.spray occlusion (W3-S5-02)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      t.equal(s.gfx.spot.rod.parallelTransport, true, 'makeRod() uses pinch-free parallel-transport frame');
      const restTip = s.gfx.spot.rod.tip.slice();

      // 1. Cast charge pullback socket (castPull > 0.7 pulls rod tip up/back)
      await t.game('pause');
      await t.game('act', 'charge', 0.5, 0.36, 0.55); // ringAt(0.55) == 0 -> acc = 1.0 -> castPull = 1.0
      await t.waitFrames(3);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.castPull >= 0.9, `charge drives castPull socket (${s.gfx.spot.rod.sockets.castPull})`);
      t.expect(s.gfx.spot.rod.tip[1] > restTip[1] + 0.15, `castPull lifts rod tip (${s.gfx.spot.rod.tip[1]} > ${restTip[1]})`);

      // 2. Cast flight whip socket (castWhip > 0 during early flight)
      await t.game('act', 'cast', 0.5, 0.36, 1);
      await t.game('setState', { fish: { flight: { t: 0.10, dur: 0.70 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.castWhip > 0.25, `early cast flight drives castWhip socket (${s.gfx.spot.rod.sockets.castWhip})`);

      // 3. Retrieve twitch flick + underwater s.spray occlusion toggle
      await t.game('act', 'finishAnim');
      await t.game('act', 'setHook'); // in retrieve phase, setHook() triggers twitch + arms twitchCd
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.twitch > 0.15, `retrieve twitch drives twitch flick socket (${s.gfx.spot.rod.sockets.twitch})`);
      t.equal(s.gfx.spot.uw && s.gfx.spot.uw.sprayHidden, true, 'renderUnderwater() hides s.spray during scissor pass');

      // 4. Hook-set snap socket on fight entry
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.game('act', 'setHook');
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.hookSet > 0.15, `hook-set drives hookSet snap socket (${s.gfx.spot.rod.sockets.hookSet})`);

      // 5. Fight +-22 deg rodYaw steering synced to F.fight.rodNow + portrait <= +-0.06 m rodButt clamp
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.5, y: 0.45, heading: 1, rodNow: -1, surge: 0, surgeWindup: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(18);
      const sLeft = await t.state();
      t.expect(sLeft.gfx.spot.rod.sockets.rodYawDeg <= -18 && sLeft.gfx.spot.rod.sockets.rodYawDeg >= -22.1, `rodNow=-1 leans 3D rod left toward -22 deg (${sLeft.gfx.spot.rod.sockets.rodYawDeg} deg)`);
      if (t.viewport === 'mobile') {
        t.expect(Math.abs(sLeft.gfx.spot.rod.buttOffX) <= 0.06, `CD-WF4-08 portrait rodButt shift clamped <= 0.06 m (${sLeft.gfx.spot.rod.buttOffX} m)`);
      }

      await t.game('setState', { fish: { fight: { rodNow: 1 } } });
      await t.waitFrames(22);
      const sRight = await t.state();
      t.expect(sRight.gfx.spot.rod.sockets.rodYawDeg >= 18 && sRight.gfx.spot.rod.sockets.rodYawDeg <= 22.1, `rodNow=+1 leans 3D rod right toward +22 deg (${sRight.gfx.spot.rod.sockets.rodYawDeg} deg)`);
      t.expect(sRight.gfx.spot.rod.tip[0] > sLeft.gfx.spot.rod.tip[0] + 0.6, `rodYaw swings 3D rod tip decisively left vs right (${sLeft.gfx.spot.rod.tip[0]} -> ${sRight.gfx.spot.rod.tip[0]})`);
      varied(t, await t.shot('52d-fight-rod-yaw', { wait: false }), '3D fight rod steering yaw');

      // 6. Surge tip-shake socket (active in full motion, zeroed in reduced motion)
      await t.game('setState', { fish: { fight: { surge: 0.6 } } });
      let maxShake = 0;
      for (let i = 0; i < 6; i++) {
        await t.waitFrames(1);
        const ss = await t.state();
        maxShake = Math.max(maxShake, Math.abs(ss.gfx.spot.rod.sockets.surgeShake));
      }
      t.expect(maxShake > 0.015, `active surge drives surgeShake tip-shake socket (max=${maxShake.toFixed(4)})`);
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.rod.sockets.surgeShake, 0, 'reduced motion disables surgeShake tip vibration');
      t.expect(s.gfx.spot.rod.sockets.rodYawDeg >= 18, 'reduced motion preserves functional rodYaw steering (CD-WF4-03)');
      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: '3D underwater dynamic fight Y and live fishFor/fishtex painted plate upgrade (W3-P-N03)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishPlatesReady(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      const supBefore = (await t.state()).gfx.shared.fishTex.supersededDisposed || 0;
      const sharedBefore = (await t.state()).gfx.gpuStats.sharedDisposed || 0;

      // 1. Simulate lazy plate arrival: encounter channelCat before its plate decodes -> vector fallback first
      const held = await t.game('act', 'holdPlate', 'channelCat', true);
      t.equal(held, false, 'channelCat painted plate temporarily held back');
      await t.game('act', 'forceBite', 'channelCat', 6.5);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.5, y: 0.45, stamina: 0.1, jump: 0, jumpWindup: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(3);
      let s = await t.state();
      t.equal(s.gfx.fish3d && s.gfx.fish3d.sp, 'channelCat', 'channelCat fish mesh built');
      t.equal(s.gfx.fish3d.painted, false, 'fishFor starts with vector fallback when plate not yet decoded');
      const ftVec = s.gfx.shared.fishTex.entries.channelCat;
      t.expect(!!ftVec && ftVec.painted === false, 'fishtex cached vector fallback first');

      // 2. Plate finishes decoding lazily -> live fish card auto-upgrades & disposes superseded vector CanvasTexture cleanly
      const restored = await t.game('act', 'holdPlate', 'channelCat', false);
      t.equal(restored, true, 'channelCat painted plate restored');
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.fish3d.painted, true, 'fishFor auto-upgrades live 3D fish card once painted plate decodes');
      const ftPaint = s.gfx.shared.fishTex.entries.channelCat;
      t.expect(!!ftPaint && ftPaint.painted === true && ftPaint.shared === true && ftPaint.own === false, 'fishtex upgraded to permanent userData.shared=true painted texture');
      t.expect(s.gfx.shared.fishTex.supersededDisposed >= supBefore + 1, `superseded vector CanvasTexture disposed (${s.gfx.shared.fishTex.supersededDisposed})`);
      t.equal(s.gfx.gpuStats.sharedDisposed, sharedBefore, 'upgrading vector -> painted disposed zero shared textures');

      // 3. Dynamic underwater fight target Y tracks fishMesh.position.y (never hardcoded -0.35), clamped >= bed + 0.35, uwCam.y in [bed + 0.25, -0.18]
      const uw1 = s.gfx.spot && s.gfx.spot.uw;
      const fy1 = s.gfx.fish3d.pos[1];
      t.expect(!!uw1 && Math.abs(uw1.targetY - Math.min(-0.18, Math.max(uw1.bedY + 0.35, fy1))) < 0.02, `uwCam fight targetY (${uw1 && uw1.targetY}) tracks fishMesh.position.y (${fy1})`);
      t.expect(Math.abs(uw1.targetY - (-0.35)) > 0.04, `uwCam fight targetY (${uw1.targetY}) is dynamic, not hardcoded -0.35`);
      t.expect(uw1.targetY >= uw1.bedY + 0.35 - 0.01, `uwCam fight targetY clamped >= bed + 0.35 (${uw1.targetY} >= ${(uw1.bedY + 0.35).toFixed(2)})`);
      t.expect(uw1.camY >= uw1.bedY + 0.25 - 0.01 && uw1.camY <= -0.18 + 0.01, `uwCam.position.y clamped in [bed+0.25, -0.18] (${uw1.camY})`);
      t.expect(uw1.dist >= 0.45 && uw1.dist <= 0.56, `uwCam standoff stays in 0.45-0.55 m band (${uw1.dist})`);

      // Verify targetY shifts cleanly when fish rises (jumpWindup)
      await t.game('setState', { fish: { fight: { stamina: 0.95, jumpWindup: 0.08 } } });
      await t.waitFrames(3);
      s = await t.state();
      const uw2 = s.gfx.spot && s.gfx.spot.uw;
      t.expect(!!uw2 && uw2.targetY > uw1.targetY + 0.05, `uwCam targetY dynamically rises with fighting fish (${uw1.targetY} -> ${uw2 && uw2.targetY})`);
      varied(t, await t.shot('52e-uw-dynamic-y-upgrade', { wait: false }), 'dynamic underwater Y & upgraded painted fish card');
      await t.game('resume');
    },
  },
  {
    name: '3D live fish shader uniforms, nose-up jump pitch, mouth line anchor, eased heading yaw, and 6 biological archetypes (W3-S1-01 / W4-S1-02)',
    async run(t) {
      // 1. Midday Largemouth (acrobatic_black_bass): live uniforms, wet sheen, nose-up launch -> nose-down plunge, 0.075 jump bend cap, mouth-socket line anchor, smooth yaw ease
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 5.2);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.48, y: 0.44, heading: 1, stamina: 0.85, jump: 0, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(3);
      const s1 = await t.state();
      await t.waitFrames(6);
      const s2 = await t.state();
      const f1 = s1.gfx.fish3d, f2 = s2.gfx.fish3d;
      t.equal(f2.arch, 'acrobatic_black_bass', 'largemouth maps to acrobatic_black_bass archetype');
      t.equal(f2.wetSheen, true, 'fishMaterial includes wet scale sheen and grazing rim');
      t.expect(f2.uniforms && f2.uniforms.time > f1.uniforms.time, `fishMaterial time uniform advances live (${f1.uniforms && f1.uniforms.time} -> ${f2.uniforms && f2.uniforms.time})`);
      t.expect(Math.hypot(...f2.uniforms.sunDir) > 0.98 && f2.uniforms.sunDir[1] < 0.999, `fishMaterial sunDir synced to s.sun (${JSON.stringify(f2.uniforms.sunDir)})`);
      t.expect(f2.uniforms.light >= 0.85 && f2.uniforms.light <= 1.15, `daytime fishMaterial light uniform in [0.85, 1.15] (${f2.uniforms.light})`);
      t.expect(f2.mouthLineDist < 0.02, `fight s.line anchored to mouth socket (err=${f2.mouthLineDist} m)`);
      t.expect(f2.pos[1] <= -0.35 && f2.pos[1] >= -0.85, `bass fight depth inside [-0.80, -0.35] m (${f2.pos[1]} m)`);

      // Heading reversal eases smoothly (~11 rad/s) instead of snapping 180 deg in 1 frame
      await t.game('setState', { fish: { fight: { heading: -1 } } });
      await t.waitFrames(1);
      const sTurn1 = await t.state();
      const yawMid = Math.abs(sTurn1.gfx.fish3d.rot[1]);
      t.expect(yawMid > 0.01 && yawMid < Math.PI - 0.05, `heading reversal eases smoothly instead of 1-frame 180-deg snap (|yaw|=${yawMid.toFixed(3)} rad)`);

      // Launch phase of jump (jump=0.60 -> u=0.14): POSITIVE nose-up pitch, 0.075 Z-bend cap (CD-WF4-08), mouth-socket line anchor
      await t.game('setState', { fish: { fight: { heading: 1, jump: 0.60, x: 0.48, y: 0.42 } } });
      await t.waitFrames(4);
      const sLaunch = await t.state();
      t.expect(sLaunch.gfx.fish3d.rot[2] > 0.20, `jump launch pitches nose-UP (rotZ=${sLaunch.gfx.fish3d.rot[2].toFixed(3)} > 0)`);
      t.equal(sLaunch.gfx.fish3d.uniforms.uBendCap, 0.075, 'CD-WF4-08: jump clamps Z-bend to 0.075 protecting painted plates');
      t.expect(sLaunch.gfx.fish3d.mouthLineDist < 0.02, `jump s.line anchored to mouth socket (err=${sLaunch.gfx.fish3d.mouthLineDist} m)`);
      varied(t, await t.shot('52f-jump-nose-up-mouth', { wait: false }), 'nose-up 3D jump with mouth-anchored line');

      // Plunge phase of jump (jump=0.10 -> u=0.86): NEGATIVE nose-down re-entry
      await t.game('setState', { fish: { fight: { jump: 0.10 } } });
      await t.waitFrames(2);
      const sPlunge = await t.state();
      t.expect(sPlunge.gfx.fish3d.rot[2] < -0.20, `jump re-entry pitches nose-DOWN (rotZ=${sPlunge.gfx.fish3d.rot[2].toFixed(3)} < 0)`);

      // Reduced motion freezes fishMaterial time uniform cleanly
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { fight: { jump: 0 } } });
      await t.waitFrames(2);
      const sRed = await t.state();
      t.equal(sRed.gfx.fish3d.uniforms.time, 0, 'reduced motion freezes fishMaterial time uniform at 0');
      await t.game('setState', { settings: { motion: 'full' } });

      // Landed fish keeps mouth-socket line anchor
      await t.game('act', 'land');
      await t.waitFrames(2);
      const sLand = await t.state();
      t.expect(sLand.gfx.fish3d && sLand.gfx.fish3d.mouthLineDist < 0.02, `landed s.line anchored to mouth socket (err=${sLand.gfx.fish3d && sLand.gfx.fish3d.mouthLineDist} m)`);
      await t.game('act', 'release');

      // 2. Archetype bulge, depth, headLock & mouthX diversity: deep bottom_bulldog channelCat vs slender gar vs tall bluegill
      await castTo(t, 0.5, 0.42);
      await t.game('act', 'forceBite', 'channelCat', 12);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 40, x: 0.5, y: 0.44, stamina: 0.9, jump: 0, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(2);
      const fCat = (await t.state()).gfx.fish3d;
      t.equal(fCat.arch, 'bottom_bulldog', 'channelCat maps to bottom_bulldog');
      t.equal(fCat.thick, 0.22, 'channelCat uses 0.22 bulldog bulge');
      t.expect(fCat.pos[1] < -1.5, `channelCat fights deep (${fCat.pos[1]} m < -1.5 m)`);
      t.equal(fCat.uniforms.uFreq, 6.2, 'channelCat uses low-frequency 6.2 bulldog sweep');

      await t.game('setState', { fish: { fight: { sp: 'gar', w: 8 } } });
      await t.waitFrames(2);
      const fGar = (await t.state()).gfx.fish3d;
      t.equal(fGar.arch, 'tailrace_current_darter', 'gar maps to tailrace_current_darter');
      t.equal([fGar.thick, fGar.mouthX, fGar.uniforms.uHeadLock], [0.10, 0.48, 0.62], 'gar uses 0.10 slender bulge, 0.48 snout mouthX, and 0.62 rigid snout lock');

      await t.game('setState', { fish: { fight: { sp: 'bluegill', w: 0.6 } } });
      await t.waitFrames(2);
      const fBg = (await t.state()).gfx.fish3d;
      t.equal(fBg.arch, 'panfish_flutter', 'bluegill maps to panfish_flutter');
      t.equal([fBg.thick, fBg.vWin[0], fBg.vWin[1], fBg.uniforms.uFreq, fBg.uniforms.uAmp], [0.11, 0.16, 0.84, 15.5, 0.07], 'bluegill uses tall-disc [0.16, 0.84] window and rapid 15.5 Hz flutter');

      // 3. Dusk light attenuation: fish darkens cleanly at 7:37 PM March dusk (never full-bright 1.0)
      await t.game('setState', { day: { month: 3, clock: 19 * 60 + 37 } });
      await t.waitFrames(2);
      const fDusk = (await t.state()).gfx.fish3d;
      t.expect(fDusk.uniforms.light >= 0.42 && fDusk.uniforms.light <= 0.55, `dusk fishMaterial light attenuates into [0.42, 0.55] (${fDusk.uniforms.light})`);
      await t.game('resume');
    },
  },
  {
    name: '3D rod guide rings, static high-tier sky IBL, and 7-class <=80-tri lure silhouettes (W3-S1-02)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      // Unlock all lures in profile so we can inspect every class cleanly
      await t.game('setState', { profile: { lures: ['craw', 'jig', 'crankS', 'crankD', 'spinner', 'popper', 'dropshot', 'jerk', 'swim', 'tube', 'crawler', 'dough', 'waxworm', 'eggfly'] } });
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const rod = s.gfx.spot && s.gfx.spot.rod;
      t.equal(rod.guideCount, 4, 'makeRod() adds 4 low-poly line-guide rings');
      t.expect(rod.tris > 350 && rod.tris <= 500, `rod rig stays compact (~452 tris, got ${rod.tris})`);
      t.equal(rod.parallelTransport, true, 'makeRod() uses pinch-free parallel-transport frame');
      if (s.gfx.tier === 'high') {
        t.equal(rod.iblActive, true, 'CD-WF3-03: desktop high tier binds static sky-ground PMREM IBL');
        t.equal(rod.iblIntensity, 0.65, 'high-tier sky IBL intensity locked at 0.65');
        t.equal(rod.iblCount, 1, 'CD-WF3-03: PMREM generated strictly ONCE per WebGL context (0 mid-play rebuilds)');
      } else {
        t.equal(rod.iblActive, false, 'CD-WF3-03: mobile low tier runs 0 PMREM IBL');
        t.equal(rod.iblCount, 0, 'CD-WF3-03: low tier never allocates PMREM');
      }

      // Inspect all distinct lure classes underwater (<= 80 tris each, nose eyelet line anchor, swimbait has paddle-tail & NO blade, eggfly is bead cluster & NO lip)
      const cases = [
        ['craw', 'craw_jig', false, false, false],
        ['dropshot', 'worm_finesse', false, false, false],
        ['tube', 'tube', false, false, false],
        ['eggfly', 'egg_bead', false, false, false],
        ['popper', 'popper', false, false, false],
        ['spinner', 'spinnerbait', true, false, false],
        ['swim', 'swimbait', false, true, false],
        ['crankD', 'crank_deep', false, false, true],
        ['jerk', 'jerkbait', false, false, true],
      ];
      const seenClasses = new Set();
      await t.game('pause');
      for (const [id, wantClass, wantBlade, wantTail, wantLip] of cases) {
        await t.game('setState', { fish: { phase: 'aim', lureP: null, fight: null, fouled: false } });
        await t.game('act', 'lure', id);
        await t.game('act', 'cast', 0.5, 0.42, 1);
        await t.game('act', 'finishAnim');
        await t.game('setState', { fish: { lureP: { x: 0.5, y: 0.42, depth: 3.5 } } });
        await t.waitFrames(2);
        s = await t.state();
        const lu = s.gfx.spot && s.gfx.spot.lure;
        t.expect(!!lu && lu.lureClass === wantClass, `${id} renders as ${wantClass} (got ${lu && lu.lureClass})`);
        t.expect(lu.tris > 0 && lu.tris <= 80, `${id} stays <= 80 tris (${lu.tris} tris)`);
        t.equal([lu.hasBlade, lu.hasPaddleTail, lu.hasLip], [wantBlade, wantTail, wantLip], `${id} silhouette flags [blade, paddleTail, lip]`);
        t.expect(lu.noseLineDist < 0.02, `${id} s.line anchors to nose eyelet (err=${lu.noseLineDist} m)`);
        t.equal(s.gfx.spot.uw && s.gfx.spot.uw.lineVis, true, `${id} keeps underwater s.line visible`);
        seenClasses.add(lu.lureClass);
        if (id === 'swim') varied(t, await t.shot('51g-uw-swimbait', { wait: false }), 'underwater paddle-tail swimbait');
        if (id === 'eggfly') varied(t, await t.shot('51h-uw-eggfly', { wait: false }), 'underwater eggfly bead cluster');
      }
      t.expect(seenClasses.size >= 7, `makeLure() builds >= 7 distinct lure silhouettes (${seenClasses.size})`);

      // Grass-foul visual strands toggle cleanly when F.fouled === true
      await t.game('setState', { fish: { fouled: true } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.lure && s.gfx.spot.lure.fouledVis, true, 'F.fouled toggles visible 3D grass-foul strands on lure');
      await t.game('resume');
    },
  },
  {
    name: '3D wildlife <=600-tri budget, unified Navy/Cream 2D/3D boat livery, bow sonar backlight, and portrait UNDERWATER clearance (W3-S1-03)',
    async run(t) {
      // 1. 3D Map: 3D m.boat hidden, 2D map boat icon uses unified Navy #1F3F8A + Cream #F6F3EC (zero red #C8452B)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await t.waitFrames(3);
      let s = await t.state();
      const lay = await t.game('act', 'layout');
      t.equal(s.gfx.dbg && s.gfx.dbg.boat3dVisible, false, '3D m.boat hidden whenever crisp 2D map boat icon renders (W2-P-N03 / W3-S1-03)');
      t.expect(lay.mapOverlay.boat && lay.mapOverlay.boat.offsetPx >= 18 && lay.mapOverlay.boat.offsetPx <= 22, `parked map boat offset 18-22 px toward open water (${lay.mapOverlay.boat && lay.mapOverlay.boat.offsetPx} px)`);
      // Sample pixels directly over the drawn 2D map boat icon on #cv: must contain Navy (#1F3F8A: B > R + 40) and ZERO bright red (#C8452B: R > 170 && B < 70)
      const mapBoatPx = await t.page.evaluate((b) => {
        const cv = document.getElementById('cv');
        const cx = cv.getContext('2d');
        const dpr = cv.width / window.innerWidth;
        const r = Math.round(14 * dpr);
        const x0 = Math.max(0, Math.round(b.drawX * dpr) - r);
        const y0 = Math.max(0, Math.round(b.drawY * dpr) - r);
        const d = cx.getImageData(x0, y0, r * 2, r * 2).data;
        let navy = 0, red = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          const R = d[i], G = d[i + 1], B = d[i + 2];
          if (B > R + 40 && B > 95 && R < 85) navy++;
          if (R > 170 && G < 105 && B < 75) red++;
        }
        return { navy, red };
      }, lay.mapOverlay.boat);
      t.expect(mapBoatPx.navy >= 12 && mapBoatPx.red === 0, `2D map boat icon uses Navy #1F3F8A with zero red #C8452B (navy=${mapBoatPx.navy}, red=${mapBoatPx.red})`);

      // 2. 3D Spot: unified Navy boat livery, bow sonar screen emissive backlight (leaving MODELS.boat shared), portrait bow clear of UNDERWATER
      await fishAt(t, 'h-docks');
      await castTo(t, 0.48, 0.38);
      await t.waitFrames(3);
      s = await t.state();
      const boat3 = s.gfx.spot && s.gfx.spot.boat;
      t.equal([boat3.defaultHullHex, boat3.defaultTrimHex], [0x1f3f8a, 0xe8e6df], 'models.js default boat livery unified to Navy 0x1f3f8a + Cream/Silver 0xe8e6df');
      t.equal(boat3.screenBacklit, true, '3D bow sonar screen receives subtle emissive backlight on cloned material');
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'bow sonar screen backlight leaves shared MODELS.boat untouched');
      const uwR = s.gfx.spot && (await t.game('act', 'layout')).underwater;
      const bowB = s.gfx.spot && s.gfx.spot.bowBox;
      if (t.viewport === 'mobile' && uwR && bowB) {
        t.expect(bowB.minX >= uwR.x + uwR.w - 2, `CD-WF2-06 portrait bow (${bowB.minX}) clears bottom-left UNDERWATER inset right edge (${uwR.x + uwR.w})`);
      }
      varied(t, await t.shot('51i-navy-boat-backlight', { wait: false }), 'unified navy boat + bow sonar backlight');

      // 3. Combined 3D wildlife trio triangle budget <= 600 tris (eagle + shad school + 4 freshwater jellyfish)
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await t.game('setState', { day: { eagle: { spot: 'd-flats', until: 13 * 60 }, jellyRem: 18 } });
      await fishAt(t, 'd-flats');
      await t.waitFrames(3);
      s = await t.state();
      const cues = s.gfx.spot && s.gfx.spot.cues;
      t.equal([cues.eagleVis, cues.schoolPresent, cues.jellyVis], [true, true, true], 'all 3 wildlife actors active together');
      t.expect(cues.eagleTris > 0 && cues.eagleTris <= 80, `eagle <= 80 tris (${cues.eagleTris})`);
      t.expect(cues.schoolTris > 0 && cues.schoolTris <= 120, `breaking shad <= 120 tris (${cues.schoolTris})`);
      t.expect(cues.jellyTris > 0 && cues.jellyTris <= 480, `4 jellyfish <= 480 tris (${cues.jellyTris})`);
      t.expect(cues.wildlifeTrisTotal > 0 && cues.wildlifeTrisTotal <= 600, `combined 3D wildlife trio strictly <= 600 tris (total=${cues.wildlifeTrisTotal})`);

      // 4. 2D Fallback Spot Bow: verify Navy #1F3F8A bow stripe and zero red #C8452B in 2D mode
      await t.game('setState', { settings: { graphics: '2d' } });
      await t.waitFrames(3);
      const bow2dPx = await t.page.evaluate(() => {
        const cv = document.getElementById('cv');
        const cx = cv.getContext('2d');
        const dpr = cv.width / window.innerWidth;
        const lay2 = window.__game.act('layout');
        const R = lay2.water;
        const x0 = Math.round((R.x + R.w * 0.35) * dpr), y0 = Math.round((R.y + R.h * 0.85) * dpr);
        const w = Math.max(4, Math.round(R.w * 0.30 * dpr)), h = Math.max(4, Math.round(R.h * 0.14 * dpr));
        const d = cx.getImageData(x0, y0, w, h).data;
        let navy = 0, red = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R0 = d[i], G0 = d[i + 1], B0 = d[i + 2];
          if (B0 > R0 + 45 && B0 > 100 && R0 < 70) navy++;
          if (R0 > 170 && G0 < 95 && B0 < 65) red++;
        }
        return { navy, red };
      });
      t.expect(bow2dPx.navy >= 40 && bow2dPx.red === 0, `2D fallback spot bow uses Navy #1F3F8A stripe with zero red #C8452B (navy=${bow2dPx.navy}, red=${bow2dPx.red})`);
      varied(t, await t.shot('54c-fallback-navy-bow', { wait: false }), '2D fallback unified navy bow + jellyfish');
      await t.game('setState', { settings: { graphics: 'auto' } });
    },
  },
  {
    name: 'Deferred pack-fish.js Title cold load and tier-scaled fish textures (W3-S4-03)',
    async run(t) {
      // 1. Title boot awaits scenesReady only and does NOT download 1.38 MB pack-fish.js eagerly
      await assetsReady(t);
      let s = await t.state();
      t.equal(s.scene, 'title', 'still on Title screen');
      t.equal(s.gfx.scenesReady, true, 'Title loads pack-scenes.js and sets scenesReady=true');
      t.equal(s.gfx.fishReady, false, 'Title defers 1.38 MB pack-fish.js (fishReady=false on Title cold load)');
      t.equal(s.gfx.plates, false, 'combined plates flag stays false until deferred fish pack loads');
      const fishScriptOnTitle = await t.page.evaluate(() => !!document.querySelector('script[src*="pack-fish.js"]'));
      t.equal(fishScriptOnTitle, false, 'zero pack-fish.js script tag injected during Title cold load');
      // W6-S6-09 measured guard: what the browser actually fetched on Title (Resource Timing), not a flag
      const fetched = () => t.page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /assets\/pack-(scenes|fish)\.js/.test(e.name))
        .map((e) => ({ pack: e.name.match(/pack-(\w+)\.js/)[1], bytes: e.decodedBodySize || e.encodedBodySize || 0 })));
      const onTitle = await fetched();
      const titleScenes = onTitle.filter((e) => e.pack === 'scenes'), titleFish = onTitle.filter((e) => e.pack === 'fish');
      t.equal([titleScenes.length, titleFish.length], [1, 0], 'Title fetched pack-scenes.js once and never requested pack-fish.js');
      t.expect(titleScenes[0] && titleScenes[0].bytes > 1e6, `Title's scene pack is the real ~1.13 MB file (${titleScenes[0] && titleScenes[0].bytes} B)`);

      // 2. Entering Campaign / Map triggers loadFishPlates() immediately
      await t.game('scene', 'campaign');
      await fishPlatesReady(t);
      s = await t.state();
      t.equal([s.gfx.scenesReady, s.gfx.fishReady, s.gfx.plates], [true, true, true], 'leaving Title triggers loadFishPlates() and completes fishReady');
      const fishScriptAfter = await t.page.evaluate(() => !!document.querySelector('script[src*="pack-fish.js"]'));
      t.equal(fishScriptAfter, true, 'pack-fish.js loaded once player leaves Title');
      const fishFetched = (await fetched()).filter((e) => e.pack === 'fish');
      t.equal(fishFetched.length, 1, 'leaving Title fetches pack-fish.js exactly once');
      t.expect(fishFetched[0] && fishFetched[0].bytes > 1.3e6, `the deferred fish pack is the ~1.38 MB file kept off Title (${fishFetched[0] && fishFetched[0].bytes} B)`);
      t.log(`Title fetched ${titleScenes.map((e) => e.bytes).join('+')} B of plate packs; pack-fish.js deferred ${fishFetched[0] && fishFetched[0].bytes} B`);

      // 3. Tier-scaled fishtex.js: 1024x512 aniso 4 on high tier, 512x256 aniso 1 on low tier (75% VRAM cut)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await t.game('setState', { settings: { graphics: 'high' } });
      await fishAt(t, 'h-docks');
      await castTo(t, 0.5, 0.40);
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 4.5);
      await t.game('act', 'setHook');
      await t.waitFrames(3);
      s = await t.state();
      const ftHigh = s.gfx.shared.fishTex.entries.largemouth;
      t.equal(s.gfx.tier, 'high', 'high tier active');
      t.equal([ftHigh.w, ftHigh.h, ftHigh.aniso, ftHigh.painted, ftHigh.shared, ftHigh.own], [1024, 512, 4, true, true, false], 'high tier allocates 1024x512 aniso-4 shared fish texture');

      // Switch live to low tier -> rescales cleanly to 512x256 aniso 1 and disposes superseded texture with 0 sharedDisposed
      const supBefore = s.gfx.shared.fishTex.supersededDisposed || 0;
      const sharedBefore = s.gfx.gpuStats.sharedDisposed || 0;
      await t.game('setState', { settings: { graphics: 'low' } });
      await t.waitFrames(3);
      s = await t.state();
      const ftLow = s.gfx.shared.fishTex.entries.largemouth;
      t.equal(s.gfx.tier, 'low', 'low tier active');
      t.equal([ftLow.w, ftLow.h, ftLow.aniso, ftLow.painted, ftLow.shared, ftLow.own], [512, 256, 1, true, true, false], 'low tier scales fish texture to 512x256 aniso-1 (75% VRAM cut)');
      t.expect(s.gfx.shared.fishTex.supersededDisposed >= supBefore + 1, 'tier rescale disposed superseded high-res fish texture');
      t.equal(s.gfx.gpuStats.sharedDisposed, sharedBefore, 'tier rescale disposed zero shared textures');
      await t.game('setState', { settings: { graphics: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'Modular kit economy: 4 shared shore textures, merged dam/dock buckets, 3 bush/house variants, anisotropic scatter, and shared brush cedar (W3-S4-02)',
    async run(t) {
      // 1. Hamilton Docks: 4 shared procedural textures cached, <= 4 static cover draw calls, 0 unmerged textured meshes, 3 bush & 3 house variants, positive anisotropic scatter with lean
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const st = s.gfx.shared.shoreTex;
      t.expect(!!st && st.count === 4 && st.allShared && ['cedar', 'roof', 'concrete', 'riprap'].every((k) => st.keys.includes(k)), `4 shared procedural shore textures cached (${JSON.stringify(st)})`);
      const cbDock = s.gfx.spot.coverBatches;
      t.expect(cbDock.drawCalls >= 3 && cbDock.drawCalls <= 4 && cbDock.unmergedTextured === 0, `h-docks merges all textured boathouses/seawalls into <= 4 draw calls with 0 unmerged textured meshes (${JSON.stringify(cbDock)})`);
      const mk = s.gfx.spot.modularKit;
      t.equal(mk.bushVariants, 3, '3 asymmetric organic bush variants');
      t.equal(mk.houseVariants, 3, '3 skirted lake-house configs');
      t.expect(mk.houseMaxTris > 0 && mk.houseMaxTris <= 80, `each skirted lake-house variant stays <= 80 tris (${mk.houseMaxTris})`);
      t.expect(s.gfx.spot.grounding.houseSkirtMinY <= -3.95, `all 3 house variants include 4.0 m foundation skirt (${s.gfx.spot.grounding.houseSkirtMinY})`);
      t.expect(mk.instChecked >= 20 && mk.negDetCount === 0, `CD-WF3-04: zero negative-scale mirrored InstancedMesh matrices (${mk.negDetCount}/${mk.instChecked})`);
      t.expect(mk.anisoCount >= 10 && mk.leanCount >= 10, `scatter() applies anisotropic (sx,sy,sz) and +-4 deg (rx,rz) lean (aniso=${mk.anisoCount}, lean=${mk.leanCount})`);

      // 2. Submerged brush spot (h-hatch): reuses ONE shared cedarGeo() across all brush piles (not 9 per pile)
      await t.game('act', 'leave');
      await fishAt(t, 'h-hatch');
      await t.waitFrames(3);
      s = await t.state();
      t.expect(s.gfx.spot.coverInfo.brushes.length >= 2, 'h-hatch has >= 2 brush piles');
      t.equal(s.gfx.spot.modularKit.brushCedarGeosBuilt, 1, 'brush piles reuse ONE cedarGeo() instead of 9 throwaway geometries per pile');

      // 3. Earth dam (Blakely Mountain Dam o-dam): shared soft_novaculite_riprap + concrete buckets merged <= 4 draw calls, stroke alpha <= 0.18, world-space shader macro-variation
      await quick(t, { lake: 'ouachita', month: 1, hour: 11 * 60, weather: { sky: 'rain' } });
      await ready3d(t);
      await fishAt(t, 'o-dam');
      await t.waitFrames(3);
      s = await t.state();
      const cbEarth = s.gfx.spot.coverBatches;
      t.expect(cbEarth.drawCalls >= 2 && cbEarth.drawCalls <= 4 && cbEarth.unmergedTextured === 0, `earth dam merges into <= 4 static draw calls (${JSON.stringify(cbEarth)})`);
      t.expect(cbEarth.buckets.includes('riprap') && cbEarth.buckets.includes('concrete'), `earth dam uses shared riprap & concrete buckets (${JSON.stringify(cbEarth.buckets)})`);
      t.equal(cbEarth.macroVariation, true, 'earth dam riprap bucket applies world-space shader macro-variation');
      t.expect(s.gfx.spot.riprap.damRiprapStrokeAlpha <= 0.18, `riprap stroke alpha softened <= 0.18 (${s.gfx.spot.riprap.damRiprapStrokeAlpha})`);
      varied(t, await t.shot('53g-modular-earth-dam'), 'modular kit earth dam with macro-variation riprap');

      // 4. Concrete gravity dam (Carpenter Dam tailrace c-tail): merges wall + 13 piers into <= 2 static draw calls (0 unmerged textured meshes)
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 37, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'c-tail');
      await t.waitFrames(3);
      s = await t.state();
      const cbConc = s.gfx.spot.coverBatches;
      t.expect(cbConc.drawCalls <= 3 && cbConc.unmergedTextured === 0 && cbConc.buckets.includes('concrete'), `Carpenter Dam merges wall + piers into shared concrete bucket (${JSON.stringify(cbConc)})`);
    },
  },
  {
    name: 'GPU headroom: spot DEM patch, underwater culling, farTrees/stationary reflection skip, and merged map3d (W3-S4-01)',
    async run(t) {
      // 1. Map3D: right-sized 320x200 high / 160x100 low terrain + 1-draw-call merged dams & bridges (<= 10 high / <= 9 low draw calls)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await t.waitFrames(3);
      let s = await t.state();
      const mp = s.gfx.dbg && s.gfx.dbg.perf;
      t.expect(!!mp, 'map3d exposes perf telemetry');
      if (s.gfx.tier === 'high') {
        t.equal([mp.segW, mp.segH, mp.terrainTris], [320, 200, 128000], 'high-tier map3d right-sized to 320x200 (128K tris)');
        t.expect(mp.drawCalls > 0 && mp.drawCalls <= 10, `high-tier map3d stays <= 10 draw calls (got ${mp.drawCalls})`);
      } else {
        t.equal([mp.segW, mp.segH, mp.terrainTris], [160, 100, 32000], 'low-tier map3d right-sized to 160x100 (32K tris)');
        t.expect(mp.drawCalls > 0 && mp.drawCalls <= 9, `low-tier map3d stays <= 9 draw calls (got ${mp.drawCalls})`);
      }
      t.equal([mp.damDrawCalls, mp.bridgeDrawCalls], [1, 1], 'map3d merges dams and bridges into 1 draw call each');

      // 2. Spot3D DEM patch (128x96 high / 80x60 low, +-1.5 km forward-biased), farTrees excluded from reflections, stationary renderRefl skip
      await fishAt(t, 'h-docks');
      await t.waitFrames(6);
      s = await t.state();
      const tp = s.gfx.spot && s.gfx.spot.terrainPatch;
      const pf = s.gfx.spot && s.gfx.spot.perf;
      t.expect(!!tp && tp.spanX === 3000 && tp.spanZ === 3000 && tp.forwardBiasZ > 0, `spot3d uses forward-biased +-1.5 km DEM patch (${JSON.stringify(tp)})`);
      if (s.gfx.tier === 'high') {
        t.equal([tp.segX, tp.segZ, tp.tris], [128, 96, 24576], 'high-tier spot DEM patch is 128x96 (24.5K tris)');
        t.expect(pf.farTrees > 0 && pf.farTreesInNoRefl === true, `farTrees (>180 m, n=${pf.farTrees}) excluded from planar reflection pass`);
        t.expect(pf.refl && pf.refl.rendered >= 1 && pf.refl.skipped >= 2, `stationary non-fighting camera skips redundant renderRefl() passes (${JSON.stringify(pf.refl)})`);
        t.expect(pf.refl.calls > 0 && pf.refl.calls <= 18, `reflection pass stays <= 18 draw calls (got ${pf.refl.calls})`);
      } else {
        t.equal([tp.segX, tp.segZ, tp.tris], [80, 60, 9600], 'low-tier spot DEM patch is 80x60 (9.6K tris)');
        t.equal(pf.refl.rendered, 0, 'low-tier runs 0 planar reflection passes');
      }

      // 3. Underwater scissor pass culling: hides s.trees, s.terrain, s.boat, s.rod, s.spray, s.coverAbove (>95% underwater tri cut) and restores cleanly
      await castTo(t, 0.48, 0.36);
      await t.game('act', 'reel', true);
      await t.waitFrames(4);
      s = await t.state();
      const uw = s.gfx.spot && s.gfx.spot.uw;
      const pf2 = s.gfx.spot && s.gfx.spot.perf;
      t.expect(!!uw && uw.treesHidden && uw.terrainHidden && uw.boatHidden && uw.sprayHidden && uw.coverAboveHidden, `renderUnderwater() hides trees, terrain, boat, spray, and coverAbove (${JSON.stringify(uw)})`);
      t.equal([pf2.treesVisible, pf2.terrainVisible, pf2.boatVisible], [true, true, true], 'above-water visibility restored cleanly after renderUnderwater()');
      t.expect(uw.tris > 0 && uw.tris <= 25000, `underwater pass stays <= 25K tris (uwTris=${uw.tris}, mainTris=${pf2.mainTris})`);
      t.expect(uw.tris < pf2.mainTris * 0.05, `renderUnderwater() cuts underwater triangles by >95% (uwTris=${uw.tris} vs mainTris=${pf2.mainTris})`);
      t.expect(uw.drawCalls > 0 && uw.drawCalls <= (s.gfx.tier === 'high' ? 10 : 8), `underwater draw calls stay <= ${s.gfx.tier === 'high' ? 10 : 8} (got ${uw.drawCalls})`);

      // 4. Fight active: renderRefl() NEVER skips during fight on high tier (CD-WF3-06)
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 4.8);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.5, y: 0.44, heading: 1, jump: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(2);
      const rBefore = (await t.state()).gfx.spot.perf.refl.rendered;
      const skBefore = (await t.state()).gfx.spot.perf.refl.skipped;
      await t.waitFrames(4);
      const sFight = await t.state();
      if (sFight.gfx.tier === 'high') {
        t.expect(sFight.gfx.spot.perf.refl.rendered >= rBefore + 3 && sFight.gfx.spot.perf.refl.skipped === skBefore, `CD-WF3-06: renderRefl() renders every frame during active fight (rendered ${rBefore}->${sFight.gfx.spot.perf.refl.rendered}, skipped ${skBefore}->${sFight.gfx.spot.perf.refl.skipped})`);
      }
      t.log(`W3-S4-01 [${sFight.gfx.tier}]: mapCalls=${mp.drawCalls} mapTris=${mp.tris} | spotMainCalls=${pf2.mainCalls} spotMainTris=${pf2.mainTris} | uwCalls=${uw.drawCalls} uwTris=${uw.tris} | refl=${JSON.stringify(sFight.gfx.spot.perf.refl)}`);
      await t.game('resume');
    },
  },
  {
    name: '3D bark vs canopy UV mask preserves natural oak/pine/cedar bark across seasons (W3-P-N05)',
    async run(t) {
      // 1. Hamilton May (spring/summer green hardCol): MODELS.oak/pine/cedar split bark (uv.x=0) vs canopy (uv.x=1), foliageMaterial shader masks tint & sway
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(4);
      let s = await t.state();
      const cm = s.gfx.shared.models.canopyMasks;
      t.expect(!!cm && cm.oak && cm.oak.barkVerts > 100 && cm.oak.canopyVerts > 100, `MODELS.oak splits bark & canopy vertices in UV.x (${JSON.stringify(cm && cm.oak)})`);
      t.expect(cm.pine && cm.pine.barkVerts > 50 && cm.pine.canopyVerts > 100, `MODELS.pine splits bark & needles (${JSON.stringify(cm.pine)})`);
      t.expect(cm.cedar && cm.cedar.barkVerts > 10 && cm.cedar.canopyVerts > 100, `MODELS.cedar splits bark & foliage (${JSON.stringify(cm.cedar)})`);
      t.expect(cm.oak_bare && cm.oak_bare.barkVerts > 100 && cm.oak_bare.canopyVerts === 0, `MODELS.oak_bare is 100% bark (uv.x=0, ${JSON.stringify(cm.oak_bare)})`);
      const bm = cm.oak.barkMeanSrgb;
      t.expect(!!bm && bm[0] >= 0.25 && bm[0] <= 0.48 && bm[0] >= bm[1] && bm[1] >= bm[2], `oak bark keeps natural warm brown-grey vertex color (${JSON.stringify(bm)})`);
      const fol = s.gfx.spot && s.gfx.spot.foliage;
      t.equal([fol.canopyMask, fol.shaderMaskTint, fol.shaderMaskSway], [true, true, true], 'foliageMaterial() masks both instanceColor tint and wind sway strictly by uv.x');
      t.expect(fol.maskCounts.oak && fol.maskCounts.oak.bark > 100 && fol.maskCounts.oak.canopy > 100 && fol.maskCounts.oak.other === 0, `rendered oak geometry has strict 1-bit 0/1 UV.x mask (${JSON.stringify(fol.maskCounts.oak)})`);
      t.expect(fol.maskCounts.bush && fol.maskCounts.bush.bark === 0 && fol.maskCounts.bush.canopy > 0 && fol.maskCounts.bush.other === 0, `rendered understory bushes stay 100% canopy-masked (${JSON.stringify(fol.maskCounts.bush)})`);
      if (s.gfx.tier === 'high') {
        t.expect(s.gfx.spot.perf.refl.calls <= 18, `UV canopy mask adds 0 extra reflection draw calls (${s.gfx.spot.perf.refl.calls} <= 18)`);
      }
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'masked shared tree geometries suffer zero shared disposals');
      varied(t, await t.shot('51j-oak-bark-spring'), 'Hamilton May spring oaks with natural brown bark');

      // 2. Ouachita October (autumn orange/gold hardCol) on grass spot: autumn oaks preserve bark & grass blades keep 100% canopy mask
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'o-hydrilla');
      await t.waitFrames(4);
      s = await t.state();
      const folOct = s.gfx.spot && s.gfx.spot.foliage;
      t.equal([folOct.shaderMaskTint, folOct.shaderMaskSway], [true, true], 'autumn foliageMaterial() preserves bark tint & sway mask');
      t.expect(folOct.maskCounts.grass && folOct.maskCounts.grass.bark === 0 && folOct.maskCounts.grass.canopy > 0 && folOct.maskCounts.grass.other === 0, `submerged grass blades stay 100% canopy-masked (${JSON.stringify(folOct.maskCounts.grass)})`);
      varied(t, await t.shot('51k-oak-bark-autumn'), 'Ouachita October autumn oaks with natural brown bark');

      // 3. DeGray January (winter bare oak): oak_bare stays 100% bark (uv.x=0) without winter dark double-multiply
      await quick(t, { lake: 'degray', month: 1, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'd-timber');
      await t.waitFrames(4);
      s = await t.state();
      const folWin = s.gfx.spot && s.gfx.spot.foliage;
      t.expect(folWin.maskCounts.oak && folWin.maskCounts.oak.bark > 100 && folWin.maskCounts.oak.canopy === 0, `winter oak_bare renders 100% un-tinted bark (${JSON.stringify(folWin.maskCounts.oak)})`);
    },
  },
  {
    name: '3D water +X horizontal current flow, foam streaks, Checkerboard Fresnel cap, underwater clarity, and riprap/sky parity (W3-S2-03)',
    async run(t) {
      // 1. Carpenter Dam Tailrace (c-tail): +X horizontal current flow matching fishing.js:sc.current, subtle horizontal foam streaks, CD-WF2-01 water caps on both desktop high & mobile low
      await quick(t, { lake: 'catherine', month: 3, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained', wind: 5 } });
      await ready3d(t);
      await fishAt(t, 'c-tail');
      await t.waitFrames(4);
      let s = await t.state();
      const wc = s.gfx.spot && s.gfx.spot.waterCfg;
      t.equal(wc.flowAxis, '+X', 'tailrace water shader scrolls current horizontally along +X matching fishing.js:sc.current');
      t.equal(wc.hasCurrentStreaks, true, 'tailrace water shader includes subtle horizontal +X current foam streaks');
      t.equal(wc.current, 1, 'tailrace activates water current uniform');
      t.equal(wc.noFresnelBoost, true, 'CD-WF2-01: +0.05 floor and 1.25x Fresnel boost removed on both desktop and mobile');
      t.expect(wc.reflMix <= 0.35 && wc.fresCap <= 0.52 && wc.reflTint >= 0.20 && wc.reflTint <= 0.30, `CD-WF2-01 water reflection/Fresnel/tint caps hold (${JSON.stringify(wc)})`);
      // Riprap boulder compensation (0.62-0.84 sRGB) & warm daytime sky grading
      const rr = s.gfx.spot.riprap;
      t.expect(!!rr && rr.rockCount >= 200 && rr.finalRangeSrgb[0] >= 0.37 && rr.finalRangeSrgb[1] <= 0.55, `tailrace riprap boulders calibrated to 0.38-0.54 sRGB (${JSON.stringify(rr && rr.finalRangeSrgb)})`);
      t.expect(s.gfx.spot.light.hor[0] > s.gfx.spot.light.hor[2] + 0.03, 'daytime horizon warmed toward Golden-Hour Field Guide North Star');
      // Retrieve on c-tail -> verify 0.45-0.55 m uwCam standoff & 0.85/vis stained underwater fogD
      await castTo(t, 0.48, 0.38);
      await t.game('act', 'reel', true);
      await t.waitFrames(3);
      s = await t.state();
      const uw = s.gfx.spot && s.gfx.spot.uw;
      t.expect(!!uw && uw.dist >= 0.45 && uw.dist <= 0.55 && uw.fogD <= 0.34, `tailrace underwater inset uses 0.45-0.55 m standoff and 0.85/vis fogD (${JSON.stringify(uw && { dist: uw.dist, fogD: uw.fogD })})`);
      varied(t, await t.shot('53h-tailrace-current-x', { wait: false }), 'Carpenter Dam tailrace with +X current flow & foam streaks');

      // 2. Creek mouth (h-creek): also activates +X horizontal current flow
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-creek');
      await t.waitFrames(3);
      s = await t.state();
      t.equal([s.gfx.spot.waterCfg.current, s.gfx.spot.waterCfg.flowAxis], [1, '+X'], 'creek mouth activates +X horizontal current flow');
    },
  },
  {
    name: '3D human-scale boathouse touchpoints and concrete-skirted dusk-window lake houses (W3-S3-02)',
    async run(t) {
      // 1. Lake Hamilton Docks (h-docks): 11-14 ft boathouses with 1.0 m handrails, 0.22 m cleats, rubber bumpers, 0.45 m 2-rung ladder, -0.10..+0.45 m rot collars, eave sconce, <= 4 static cover draw calls, and shore-spot DEM grounding
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(4);
      let s = await t.state();
      const ci = s.gfx.spot && s.gfx.spot.coverInfo;
      const cb = s.gfx.spot && s.gfx.spot.coverBatches;
      t.expect(!!ci && ci.docks.length === 3, `h-docks renders 3 synced playable boathouses (${ci && ci.docks.length})`);
      for (const dk of ci.docks) {
        const tp = dk.touchpoints;
        t.expect(!!tp, 'boathouse exposes 1.75 m human-scale touchpoints');
        t.equal(tp.handrailH, 1.0, 'boathouse includes 1.0 m walkway handrails');
        t.equal([tp.cleatLen, tp.cleats, tp.bumpers], [0.22, 4, 4], 'boathouse includes 0.22 m corner cleats and 4 dark rubber bumpers');
        t.equal([tp.ladderWidth, tp.ladderRungs], [0.45, 2], 'boathouse includes 0.45 m 2-rung swim ladder');
        t.expect(tp.rotCollars >= 8 && tp.rotCollarRange[0] === -0.10 && tp.rotCollarRange[1] === 0.45, `boathouse pilings include -0.10..+0.45 m waterline rot collars (${JSON.stringify(tp.rotCollarRange)}, n=${tp.rotCollars})`);
        t.equal(tp.eaveSconce, true, 'boathouse includes physical outer eave sconce fixture');
      }
      t.expect(cb && cb.drawCalls <= 4 && cb.unmergedTextured === 0, `CD-WF3-02: boathouses + touchpoints + seawall stay merged in <= 4 static cover draw calls (${JSON.stringify(cb)})`);
      const gdDock = s.gfx.spot && s.gfx.spot.grounding;
      if (gdDock && gdDock.demTrees > 0) {
        t.expect(gdDock.maxTreeFloat <= -1.75, `shore-spot DEM trees stay embedded -1.8 m into hole-aware rendered DEM (${gdDock.maxTreeFloat})`);
      }
      varied(t, await t.shot('57d-boathouses-human-scale'), 'Hamilton boathouses with human-scale touchpoints');

      // 2. Hillside lake houses on h-hatch (daytime -> dusk): 2.1 m door, 1.2x1.1 m dusk-lit window bays, 1.0 m deck rails, shared concrete foundation skirt, <= 80 tris
      await t.game('act', 'leave');
      await fishAt(t, 'h-hatch');
      await t.waitFrames(4);
      s = await t.state();
      const gd = s.gfx.spot && s.gfx.spot.grounding;
      t.expect(!!gd && gd.houseDetails, 'houseGeo exposes architectural detail telemetry');
      t.equal(gd.houseDetails.doorH, 2.1, 'lake houses include 2.1 m entry door');
      t.equal([gd.houseDetails.windowCount, gd.houseDetails.windowSize[0], gd.houseDetails.windowSize[1]], [2, 1.2, 1.1], 'lake houses include two 1.2x1.1 m window bays');
      t.equal(gd.houseDetails.railH, 1.0, 'lake houses include 1.0 m deck railings');
      t.equal(gd.houseDetails.skirtConcrete, true, 'lake-house 4.0 m foundation skirts carry concrete UVs');
      t.expect(gd.houseSkirtMinY <= -3.95 && gd.houseMaxTris <= 80, `all 3 house variants keep -4.0 m skirt and <= 80 tris (minY=${gd.houseSkirtMinY}, maxTris=${gd.houseMaxTris})`);
      if (gd.demHouses > 0) {
        t.equal(gd.houseMatSharedConcrete, true, 'houseMaterial binds shared formboard_concrete texture (CD-WF3-04)');
        t.equal(gd.houseWindowDuskI, 0, 'midday lake-house windows stay unlit (uDusk=0)');
        // Shift to dusk (lt.day < 0.35) -> window bays illuminate warm 2800K
        await t.game('setState', { day: { month: 3, clock: 19 * 60 + 37 } });
        await t.waitFrames(3);
        const sDusk = await t.state();
        t.expect(sDusk.gfx.spot.grounding.houseWindowDuskI > 0.5, `dusk lake-house windows illuminate at 2800K (uDusk=${sDusk.gfx.spot.grounding.houseWindowDuskI})`);
        varied(t, await t.shot('58g-houses-dusk-windows'), 'hillside lake houses with 2800K dusk windows');
      }
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'zero shared shore textures disposed by boathouse/house materials');
    },
  },
  {
    name: '3D dam guardrails/catwalks, Ouachita Island Markers 28-36, novaculite outcrops, Nov-Dec Garvan dusk lights, and tailrace boil foam (W3-S3-03)',
    async run(t) {
      // 1. Carpenter Dam Tailrace (c-tail): >=25% sky clearance, 1.1 m catwalk guardrail, +X water flow + tailrace outlet boil foam
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'c-tail');
      await t.waitFrames(4);
      let s = await t.state();
      const dmTail = s.gfx.spot && s.gfx.spot.dam;
      t.expect(!!dmTail && dmTail.skyClearanceRect >= 0.25 && dmTail.hasCatwalk && dmTail.guardrailH >= 1.0 && dmTail.guardrailH <= 1.15, `Carpenter Dam tailrace frames >=25% sky with 1.1 m catwalk guardrail (${JSON.stringify(dmTail)})`);
      t.equal([s.gfx.spot.waterCfg.isTailrace, s.gfx.spot.waterCfg.hasTailraceBoil, s.gfx.spot.waterCfg.flowAxis], [1, true, '+X'], 'Carpenter Dam tailrace renders outlet boil foam and +X horizontal current flow');
      varied(t, await t.shot('58h-tailrace-catwalk-boil'), 'Carpenter Dam tailrace catwalk guardrail + boil foam');

      // 2. Remmel Dam (c-riprap) & Blakely Mountain Dam (o-dam): 1.0-1.1 m catwalks/guardrails + >=25% sky clearance
      await t.game('act', 'leave');
      await fishAt(t, 'c-riprap');
      await t.waitFrames(3);
      s = await t.state();
      t.expect(s.gfx.spot.dam.skyClearanceRect >= 0.25 && s.gfx.spot.dam.hasCatwalk && s.gfx.spot.dam.guardrailH >= 1.0, `Remmel Dam frames >=25% sky with 1.1 m catwalk rail (${JSON.stringify(s.gfx.spot.dam)})`);

      // 3. Lake Ouachita Marker 28 Saddle (o-p28): white-diamond Island Marker post 28 visible on screen + owned CanvasTexture disposed on exit
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await t.game('setState', { day: { revealed: ['o-p28'] } });
      await fishAt(t, 'o-p28');
      await t.waitFrames(4);
      s = await t.state();
      const lm28 = s.gfx.spot && s.gfx.spot.landmarks;
      t.equal(lm28 && lm28.islandMarker, 28, 'o-p28 builds numbered white-diamond Ouachita Island Marker 28 post');
      const lay28 = await t.game('act', 'layout');
      t.expect(!!lm28.islandMarkerScreen && lm28.islandMarkerScreen[0] > lay28.water.x + 12 && lm28.islandMarkerScreen[0] < lay28.water.x + lay28.water.w - 12 && lm28.islandMarkerScreen[1] > lay28.water.y + 12 && lm28.islandMarkerScreen[1] < lay28.water.y + lay28.water.h - 12, `Island Marker 28 frames cleanly inside 3D water viewport (${JSON.stringify(lm28.islandMarkerScreen)} in ${JSON.stringify(lay28.water)})`);
      varied(t, await t.shot('59d-ouachita-marker-28'), 'Lake Ouachita white-diamond Island Marker 28');
      const ownBefore = s.gfx.gpuStats.ownTexDisposed;
      const sharedBefore = s.gfx.gpuStats.sharedDisposed;
      await t.game('act', 'leave');
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.gpuStats.ownTexDisposed >= ownBefore + 3, `exiting o-p28 disposes shTex, bedTex, and owned Island Marker CanvasTexture (+${s.gfx.gpuStats.ownTexDisposed - ownBefore})`);
      t.equal(s.gfx.gpuStats.sharedDisposed, sharedBefore, 'Island Marker disposal touches zero shared textures');

      // 4. Garvan Point (h-garvan) in December: pale novaculite chert outcrops (#EDEAE2) + Nov-Dec Garvan Holiday Lights off at midday and glowing at dusk (0 extra PointLights)
      await quick(t, { lake: 'hamilton', month: 12, hour: 12 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-garvan');
      await t.waitFrames(4);
      s = await t.state();
      const lmGDay = s.gfx.spot && s.gfx.spot.landmarks;
      t.expect(lmGDay && lmGDay.novaculiteCount >= 6, `rocky point h-garvan builds pale novaculite chert outcrops (${lmGDay && lmGDay.novaculiteCount})`);
      t.equal([lmGDay.garvanLightsPresent, lmGDay.garvanLightsActive], [true, false], 'Dec h-garvan prepares peninsula holiday lights and keeps them off at midday');
      t.expect(lmGDay.garvanLightsCount >= 40, `Garvan peninsula holiday lights populate >= 40 warm multi-color points (${lmGDay.garvanLightsCount})`);
      varied(t, await t.shot('59e-novaculite-point'), 'Garvan Point pale novaculite chert outcrops');

      // Shift December h-garvan to dusk (5:45 PM, post-sunset in Dec) -> Garvan Holiday Lights glow with 0 extra PointLights
      await t.game('setState', { day: { clock: 17 * 60 + 45 } });
      await t.waitFrames(4);
      s = await t.state();
      t.equal(s.gfx.spot.landmarks.garvanLightsActive, true, 'Dec h-garvan activates Garvan Woodland Gardens Holiday Lights at dusk');
      t.expect(s.gfx.spot.light.pointLights <= 2, `CD-WF3-03: Garvan peninsula lights add 0 dynamic PointLights (${s.gfx.spot.light.pointLights})`);
      varied(t, await t.shot('59f-garvan-holiday-lights'), 'Garvan Woodland Gardens Dec dusk Holiday Lights');

      // Non-holiday month (May) on h-garvan omits holiday lights while preserving novaculite outcrops
      await quick(t, { lake: 'hamilton', month: 5, hour: 12 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await ready3d(t);
      await fishAt(t, 'h-garvan');
      await t.game('setState', { day: { clock: 20 * 60 + 30 } });
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot.landmarks.garvanLightsPresent, false, 'May h-garvan omits Nov-Dec Garvan Holiday Lights');
      t.expect(s.gfx.spot.landmarks.novaculiteCount >= 6, 'May h-garvan keeps pale novaculite chert outcrops');
    },
  },
  {
    name: '2-layer 3D rod state machine across 10 phases, impulse overlays, and continuous speed-scaled reel crank (W4-S2-01)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' }, seed: 85 });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      await t.game('pause');

      // 1. aim: +-14 deg azimuth tracking of F.aim.x
      await t.game('act', 'aim', 0.1, 0.42);
      await t.waitFrames(18);
      const sAimL = await t.state();
      t.expect(sAimL.gfx.spot.rod.sockets.rodYawDeg <= -8 && sAimL.gfx.spot.rod.sockets.rodYawDeg >= -14.2, `aim left tracks toward -14 deg (${sAimL.gfx.spot.rod.sockets.rodYawDeg} deg)`);
      await t.game('act', 'aim', 0.9, 0.42);
      await t.waitFrames(20);
      const sAimR = await t.state();
      t.expect(sAimR.gfx.spot.rod.sockets.rodYawDeg >= 8 && sAimR.gfx.spot.rod.sockets.rodYawDeg <= 14.2, `aim right tracks toward +14 deg (${sAimR.gfx.spot.rod.sockets.rodYawDeg} deg)`);

      // 2. charge & flight: pullback -> 120 ms forward whip -> 200 ms damped follow-through
      await t.game('act', 'charge', 0.5, 0.36, 0.55);
      await t.waitFrames(3);
      let s = await t.state();
      t.equal(s.gfx.spot.rod.phase, 'charge', 'charge phase reported');
      t.expect(s.gfx.spot.rod.sockets.castPull >= 0.9, `charge pullback active (${s.gfx.spot.rod.sockets.castPull})`);
      await t.game('act', 'cast', 0.5, 0.36, 1);
      await t.game('setState', { fish: { flight: { t: 0.08, dur: 0.7 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.castWhip > 0.45, `flight forward whip peaks inside 120 ms (${s.gfx.spot.rod.sockets.castWhip})`);
      await t.game('setState', { fish: { flight: { t: 0.20, dur: 0.7 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.expect(Math.abs(s.gfx.spot.rod.sockets.castWhip) > 0.01 && Math.abs(s.gfx.spot.rod.sockets.castWhip) < 0.25, `flight damped follow-through active between 120-320 ms (${s.gfx.spot.rod.sockets.castWhip})`);

      // 3. retrieve: continuous s.reelAngle scaled by slow/med/fast (8/14/22 rad/s) + 0.18 s coast-down with zero snap to 0
      await t.game('act', 'finishAnim');
      await t.game('act', 'speed', 'slow');
      await t.game('act', 'reel', true);
      await t.waitFrames(4);
      const rSlow = (await t.state()).gfx.spot.rod;
      await t.game('act', 'speed', 'med');
      await t.waitFrames(4);
      const rMed = (await t.state()).gfx.spot.rod;
      await t.game('act', 'speed', 'fast');
      await t.waitFrames(4);
      const rFast = (await t.state()).gfx.spot.rod;
      t.equal([Math.round(rSlow.reelVel), Math.round(rMed.reelVel), Math.round(rFast.reelVel)], [8, 14, 22], `reel crank velocity scales across slow/med/fast (${rSlow.reelVel}/${rMed.reelVel}/${rFast.reelVel} rad/s)`);
      t.expect(rFast.reelAngle > rMed.reelAngle && rMed.reelAngle > rSlow.reelAngle && rFast.handleRotX > 0.2, `reelAngle & handleRotX accumulate continuously (${rSlow.reelAngle} -> ${rMed.reelAngle} -> ${rFast.reelAngle})`);
      // Release reel -> handle NEVER snaps back to 0 and coasts down smoothly
      const angleBeforeRel = rFast.reelAngle;
      await t.game('act', 'reel', false);
      await t.waitFrames(2);
      const rCoast = (await t.state()).gfx.spot.rod;
      t.expect(rCoast.reelAngle >= angleBeforeRel && rCoast.handleRotX >= angleBeforeRel - 0.01, `releasing reel never snaps handle to 0 (${angleBeforeRel} -> ${rCoast.handleRotX})`);
      await t.waitFrames(18);
      const rStopped = (await t.state()).gfx.spot.rod;
      t.expect(rStopped.reelVel === 0 && rStopped.handleRotX >= angleBeforeRel, `reel coasts to rest cleanly while keeping continuous angle (${rStopped.handleRotX}, vel=${rStopped.reelVel})`);

      // 4. bite: Frame-1 downward tip tug
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.spot.rod.sockets.basePitch <= -0.10, `bite applies Frame-1 downward tip tug (${s.gfx.spot.rod.sockets.basePitch} rad)`);

      // 5. fight: rodYaw +-22 deg, rodRoll +-10 deg, portrait <= +-0.06 m clamp, fish-mass parabolic flexExp (panfish vs trophy)
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { sp: 'bluegill', w: 0.6, tension: 0.65, dist: 35, x: 0.5, y: 0.45, rodNow: 1, surge: 0, surgeWindup: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(18);
      const rPan = (await t.state()).gfx.spot.rod;
      t.expect(rPan.sockets.flexExp >= 2.30, `0.6 lb panfish uses tip-action flex exponent (${rPan.sockets.flexExp})`);
      t.expect(rPan.sockets.rodRollDeg >= 7 && rPan.sockets.rodRollDeg <= 10.1, `fight steering adds +-10 deg rod roll (${rPan.sockets.rodRollDeg} deg)`);
      if (t.viewport === 'mobile') t.expect(Math.abs(rPan.buttOffX) <= 0.06, `CD-WF4-08 portrait rodButt shift clamped <= 0.06 m (${rPan.buttOffX} m)`);

      await t.game('setState', { fish: { fight: { sp: 'striper', w: 18.0, tension: 0.78, rodNow: -1 } } });
      await t.waitFrames(20);
      const rTrophy = (await t.state()).gfx.spot.rod;
      t.expect(rTrophy.sockets.flexExp <= 1.60, `18 lb trophy bends into deep mid-blank parabolic flex (${rTrophy.sockets.flexExp})`);
      t.expect(rTrophy.sockets.rodRollDeg <= -7 && rTrophy.sockets.rodRollDeg >= -10.1, `opposite fight steering rolls rod left (${rTrophy.sockets.rodRollDeg} deg)`);
      t.expect(rTrophy.buttOff[1] < -0.02 && rTrophy.buttOff[2] > 0.03, `heavy trophy engages CoG butt brace (${JSON.stringify(rTrophy.buttOff)})`);
      varied(t, await t.shot('52g-w4-s2-01-rod-poses', { wait: false }), '3D 2-layer heavy fight rod bend, roll & CoG brace');

      // 6. snag taut bend + snagPop freeing whip impulse
      await t.game('setState', { fish: { phase: 'retrieve', fight: null, lureP: { x: 0.5, y: 0.42, depth: 3 } } });
      await t.game('act', 'forceSnag', 'brush');
      await t.waitFrames(4);
      const rSnag = (await t.state()).gfx.spot.rod;
      t.equal(rSnag.phase, 'snag', 'snag phase active');
      t.expect(rSnag.sockets.basePitch > 0.08, `snag loads rod upward (${rSnag.sockets.basePitch} rad)`);
      await t.game('act', 'popSnag');
      await t.waitFrames(2);
      const rPop = (await t.state()).gfx.spot.rod;
      t.expect(rPop.sockets.snagPop > 0.15, `snagPop triggers freeing whip overlay (${rPop.sockets.snagPop})`);

      // 7. lost: snap recoil (-28 deg) vs slack drop (thrown), suppressed in reduced motion
      await t.game('setState', { fish: { phase: 'lost', lost: { why: 'snap', sp: 'largemouth' }, waitT: 1.4 } });
      await t.waitFrames(1);
      const rSnap = (await t.state()).gfx.spot.rod;
      t.expect(Math.abs(rSnap.sockets.snapRecoil) > 0.15, `line snap triggers -28 deg backward snapRecoil impulse (${rSnap.sockets.snapRecoil} rad)`);
      await t.game('setState', { fish: { phase: 'aim', lost: null } });
      await t.waitFrames(2);
      await t.game('setState', { fish: { phase: 'lost', lost: { why: 'thrown', sp: 'largemouth' }, waitT: 1.4 } });
      await t.waitFrames(10);
      const rSlack = (await t.state()).gfx.spot.rod;
      t.equal(rSlack.sockets.snapRecoil, 0, 'thrown hook produces zero snapRecoil');
      t.expect(rSlack.sockets.basePitch <= -0.10, `thrown hook drops rod tip into clean slack pose (${rSlack.sockets.basePitch} rad)`);

      // 8. landed: 350 ms Trophy Lift (instant in reduced motion) + back settled pose
      await t.game('setState', { fish: { phase: 'aim', lost: null, lureP: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 4.5);
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await t.waitFrames(2);
      const rLand1 = (await t.state()).gfx.spot.rod;
      t.equal(rLand1.phase, 'landed', 'landed phase active');
      await t.waitFrames(24);
      const rLand2 = (await t.state()).gfx.spot.rod;
      t.expect(rLand2.landedLift >= rLand1.landedLift && rLand2.landedLift > 0.5 && rLand2.sockets.basePitch > 0.15, `landed executes 350 ms trophy lift (${rLand1.landedLift} -> ${rLand2.landedLift}, pitch=${rLand2.sockets.basePitch})`);
      await t.game('act', 'release');
      await t.game('setState', { fish: { phase: 'back', waitT: 0.25 } });
      await t.waitFrames(3);
      s = await t.state();
      t.equal(s.gfx.spot.rod.phase, 'back', 'back settled phase reported cleanly');
      await t.game('resume');
    },
  },
  {
    name: 'VFX Shape Language, Dogwood Cream/Strike Coral 3D line escalation, and 64-piece Golden-Hour Pavilion foil (W4-S3-03)',
    async run(t) {
      // 1. Resting .seg.on stepped down from Gold + angular 6-point Strike Coral BITE! starburst + Dogwood Cream -> Strike Coral line escalation
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' }, settings: { theme: 'light', motion: 'full' }, seed: 91 });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      await t.game('pause');
      const segBg = await t.page.evaluate(() => getComputedStyle(document.querySelector('#fishbar .seg.on')).backgroundColor);
      t.equal(segBg, 'rgb(30, 78, 121)', `resting .seg.on stepped down from Alert Gold (${segBg})`);

      await castTo(t, 0.5, 0.38);
      await t.waitFrames(2);
      let s = await t.state();
      t.equal(s.gfx.spot.rod.lineHex, 0xf6f3ec, 'default 3D fishing line uses crisp Dogwood Cream 0xf6f3ec (never yellow 0xf5e9a8)');
      t.equal(s.gfx.spot.rod.lineWidth, 1.5, 'default 3D fishing line stays at calm 1.5 width');

      await t.game('act', 'forceBite', 'largemouth', 4.4);
      await t.waitFrames(2);
      const biteLay = await t.game('act', 'layout');
      t.expect(biteLay.fishHud.bite && biteLay.fishHud.bite.starburstPoints === 6 && biteLay.fishHud.bite.stroke === '#E85D4A' && biteLay.fishHud.bite.curve === 'easeOutExpo', `BITE! uses 6-point Strike Coral starburst + easeOutExpo ring (${JSON.stringify(biteLay.fishHud.bite)})`);

      // Hook fish -> tension <= 0.85 stays Dogwood Cream; tension > 0.85 shifts to Strike Coral 0xe85d4a with pulsing width escalation
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.5, y: 0.44, jump: 0, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(5);
      const sGood = (await t.state()).gfx.spot.rod;
      t.equal(sGood.lineHex, 0xf6f3ec, 'GOOD-zone fight line stays Dogwood Cream 0xf6f3ec');
      t.equal(sGood.lineWidth, 1.5, 'GOOD-zone fight line stays 1.5 width');

      await t.game('setState', { fish: { fight: { tension: 0.94 } } });
      const widths = [];
      let dHex = 0;
      for (let i = 0; i < 8; i++) {
        await t.waitFrames(2);
        const r = (await t.state()).gfx.spot.rod;
        dHex = r.lineHex;
        widths.push(r.lineWidth);
      }
      const wMin = Math.min(...widths), wMax = Math.max(...widths);
      t.equal(dHex, 0xe85d4a, 'tension > 0.85 shifts 3D line cleanly to Strike Coral 0xe85d4a');
      t.expect(wMin >= 1.85 && wMax > wMin + 0.05, `tension > 0.85 escalates and pulses 3D line width (range ${wMin}..${wMax})`);
      varied(t, await t.shot('52h-w4-s3-03-danger-line', { wait: false }), 'Strike Coral tension > 0.85 escalated 3D line');

      // Reduced motion holds static escalated Strike Coral width without pulse oscillation
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      const rRed1 = (await t.state()).gfx.spot.rod;
      await t.waitFrames(4);
      const rRed2 = (await t.state()).gfx.spot.rod;
      t.equal([rRed1.lineHex, rRed2.lineHex], [0xe85d4a, 0xe85d4a], 'reduced-motion danger line keeps Strike Coral 0xe85d4a');
      t.expect(rRed1.lineWidth >= 1.9 && rRed1.lineWidth === rRed2.lineWidth, `reduced-motion danger line holds static escalated width (${rRed1.lineWidth})`);
      await t.game('setState', { settings: { motion: 'full' } });
      await t.game('resume');

      // 2. 64-piece Golden-Hour Pavilion foil (analogous brass/gold/ivory/bronze, 350 ms eased burst -> decelerating flutter, static corners in reduced motion)
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [7, 7, 7, 7, 7]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      await waitFor(t, (q) => q.scene === 'results', 2000, 'Champion! results open');
      await t.game('act', 'animAt', 120);
      await t.waitFrames(2);
      const cBurst = (await t.state()).ui.confetti;
      t.equal(cBurst && cBurst.count, 64, 'Pavilion foil uses 64 pieces (replacing 110 rainbow confetti)');
      t.equal(cBurst && cBurst.palette, ['#D4AF37', '#F2A541', '#F6F3EC', '#9C7A55'], 'Pavilion foil locks analogous antique brass, luminous gold, ivory, and lodge bronze palette');
      t.equal([cBurst && cBurst.mode, cBurst && cBurst.burstDurMs], ['burst', 350], 'Pavilion foil launches in a 350 ms eased burst');

      await t.game('act', 'animAt', 750);
      await t.waitFrames(2);
      const cFlut = (await t.state()).ui.confetti;
      t.equal(cFlut && cFlut.mode, 'flutter', 'Pavilion foil transitions into decelerating flutter after 350 ms');
      varied(t, await t.shot('46d-w4-s3-03-pavilion-foil', { wait: false }), '64-piece Golden-Hour Pavilion foil');

      // Reduced motion renders static corner-framed accents (zero frame drift)
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.game('act', 'animAt', 120);
      await t.waitFrames(2);
      const cRed1 = (await t.state()).ui.confetti;
      await t.game('act', 'animAt', 900);
      await t.waitFrames(2);
      const cRed2 = (await t.state()).ui.confetti;
      t.equal([cRed1 && cRed1.mode, cRed1 && cRed1.cornerFramed, cRed2 && cRed2.mode], ['static-corners', true, 'static-corners'], 'reduced-motion renders static corner-framed Pavilion foil accents');
      await t.shot('46e-w4-s3-03-pavilion-foil-reduced', { wait: false });
      await t.game('act', 'animAt', null);
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: '3-Read Aquatic Splash System, underwater spray/crowns occlusion, tethered line, noRefl exclusion, and submerged bubbles (W4-S3-01)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, settings: { motion: 'full' }, seed: 93 });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      let s = await t.state();
      const v0 = s.gfx.spot && s.gfx.spot.vfx;
      t.expect(!!v0, 'spot3d exposes 3-read VFX telemetry');
      if (s.gfx.tier === 'high') {
        t.equal([v0.sprayMax, v0.crownsMax, v0.bubblesMax], [320, 32, 16], 'high-tier VFX pools capped at 320 spray / 32 crowns / 16 bubbles');
      } else {
        t.equal([v0.sprayMax, v0.crownsMax, v0.bubblesMax], [180, 20, 10], 'low-tier VFX pools capped at 180 spray / 20 crowns / 10 bubbles');
      }
      t.equal([v0.noReflAll, v0.allOwn, v0.pointSizeClamped, v0.ripCurve, v0.ripHas180msCrest], [true, true, true, 'easeOutExpo', true], 'all VFX pools registered in noRefl, tagged userData.own=true, gl_PointSize clamped [1.5,18.0], easeOutExpo 180ms foam crest');
      t.equal([v0.pointSizeRange[0], v0.pointSizeRange[1], v0.bubbleSizeRange[0], v0.bubbleSizeRange[1], v0.bubbleMaxAlpha, v0.bubblesCapY], [1.5, 18.0, 2.0, 6.0, 0.45, -0.05], 'droplet [1.5,18.0] and submerged bubble [2.0,6.0] alpha<=0.45 y<=-0.05 contracts locked');
      t.expect(v0.vfxDrawCallsMax <= 3, `total VFX draw calls capped <= 3 (${v0.vfxDrawCallsMax})`);

      // 1. Cast plop: 3-read separation (6-8 crown-fan quads, 10-12 droplets, rip[8] foam collar, strictly submerged bubbles) + clean underwater scissor pass
      await t.game('pause');
      await t.game('act', 'animAt', 0);
      await t.game('act', 'cast', 0.48, 0.36, 1);
      await t.game('act', 'finishAnim');
      await t.waitFrames(2);
      s = await t.state();
      const vCast = s.gfx.spot.vfx;
      const uwCast = s.gfx.spot.uw;
      t.expect(vCast.lastSplash && vCast.lastSplash.crowns >= 6 && vCast.lastSplash.crowns <= 8, `cast plop spawns 6-8 Secondary crown-fan quads (${JSON.stringify(vCast.lastSplash)})`);
      t.expect(vCast.lastSplash && vCast.lastSplash.droplets >= 10 && vCast.lastSplash.droplets <= 12, `cast plop spawns 10-12 Tertiary clamped droplets (${JSON.stringify(vCast.lastSplash)})`);
      t.expect(vCast.crownsActive >= 6 && vCast.sprayActive >= 10 && s.gfx.spot.activeRipples >= 1, `all 3 aquatic splash reads active together (rip=${s.gfx.spot.activeRipples}, crowns=${vCast.crownsActive}, spray=${vCast.sprayActive})`);
      t.expect(vCast.bubblesActive >= 1 && vCast.bubblesMaxY != null && vCast.bubblesMaxY <= -0.05, `submerged bubbles strictly stay y <= -0.05 (active=${vCast.bubblesActive}, maxY=${vCast.bubblesMaxY})`);
      t.expect(!!uwCast && uwCast.sprayHidden && uwCast.crownsHidden && uwCast.crossHidden && uwCast.lineVis, `renderUnderwater() hides spray/crowns/cross while keeping s.line tethered (${JSON.stringify(uwCast)})`);
      t.expect(uwCast.drawCalls <= (s.gfx.tier === 'high' ? 10 : 8), `underwater pass stays within draw-call budget (${uwCast.drawCalls})`);
      varied(t, await t.shot('46f-w4-s3-01-cast-3read', { wait: false }), '3-read cast splash + clean underwater inset');

      // 2. Fish jump breach & re-entry: 12-16 crown-fan quads + 18-24 droplets (replacing monolithic 70-90 snowball blobs)
      await t.game('act', 'forceBite', 'largemouth', 5.4);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 34, x: 0.48, y: 0.42, jump: 0.52, jumpT: 99, surgeT: 99 } } });
      await t.waitFrames(2);
      s = await t.state();
      const vBreach = s.gfx.spot.vfx;
      t.expect(vBreach.lastSplash && vBreach.lastSplash.kind === 'breach' && vBreach.lastSplash.crowns >= 12 && vBreach.lastSplash.crowns <= 16, `jump breach spawns 12-16 crown-fan quads (${JSON.stringify(vBreach.lastSplash)})`);
      t.expect(vBreach.lastSplash && vBreach.lastSplash.droplets >= 18 && vBreach.lastSplash.droplets <= 24, `jump breach spawns 18-24 clamped droplets (${JSON.stringify(vBreach.lastSplash)})`);
      t.expect(vBreach.crownsActive >= 12 && vBreach.sprayActive >= 18 && vBreach.sprayActive <= 60, `jump breach stays crisp 3-read instead of monolithic snowball blob (crowns=${vBreach.crownsActive}, spray=${vBreach.sprayActive})`);
      varied(t, await t.shot('52i-w4-s3-01-jump-3read', { wait: false }), '3-read fish jump breach with crown fans and clamped droplets');

      // 3. Reduced motion toggle clears all 3 ballistic/submerged pools immediately and gates future bursts to 0
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal([s.gfx.spot.vfx.sprayActive, s.gfx.spot.vfx.crownsActive, s.gfx.spot.vfx.bubblesActive], [0, 0, 0], 'toggling reduced motion clears spray, crowns, and bubbles immediately (CD-WF4-03)');
      // Re-entry in reduced motion spawns zero droplets/crowns/bubbles while keeping Primary rip[8] collar
      await t.game('setState', { fish: { fight: { jump: 0 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal([s.gfx.spot.vfx.sprayActive, s.gfx.spot.vfx.crownsActive, s.gfx.spot.vfx.bubblesActive], [0, 0, 0], 'reduced-motion jump re-entry emits zero ballistic particles/crowns/bubbles');
      t.expect(s.gfx.spot.activeRipples >= 1, 'reduced-motion jump re-entry preserves fading Primary rip[8] collar');
      await t.game('act', 'animAt', null);
      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'Non-linear 2D/3D rings and all 6 core gameplay VFX beats: twitch, 0ms BITE, hook zip, windups, snag/foul, snap whip (W4-S3-02)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, settings: { motion: 'full' }, seed: 95 });
      await ready3d(t);
      await t.game('setState', { profile: { lures: ['craw', 'popper', 'crankS'] } });
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      await t.game('pause');
      await t.game('act', 'animAt', 0);

      // 1a. Beat 1 (topwater twitch): popper V-wake + 3-4 spit quads + 4-6 droplets, 0 ms delay
      await t.game('act', 'lure', 'popper');
      await t.game('act', 'cast', 0.52, 0.52, 1);
      await t.game('act', 'finishAnim');
      await t.game('setState', { fish: { phase: 'retrieve', snag: null, lureP: { x: 0.52, y: 0.52, depth: 0 }, twitchCd: 0 } });
      await t.game('act', 'setHook'); // twitch during retrieve
      await t.waitFrames(2);
      let s = await t.state();
      t.equal(s.gfx.spot.vfx.ripCurve, 'easeOutExpo', '3D ripples use easeOutExpo snap-out curve');
      const bPop = s.gfx.spot.vfx.lastVfxBeat;
      t.expect(!!bPop && bPop.beat === 'twitch' && bPop.mode === 'topwater' && bPop.crowns >= 3 && bPop.crowns <= 4 && bPop.droplets >= 4 && bPop.droplets <= 6 && bPop.delay === 0, `topwater twitch emits V-wake, 3-4 spit quads, 4-6 droplets (${JSON.stringify(bPop)})`);

      // 1b. Beat 1 (subsurface twitch): 180 ms underwater dart glint + submerged bubbles + 0 above-water droplets
      await t.game('setState', { fish: { phase: 'aim', lureP: null, twitchCd: 0 } });
      await t.game('act', 'lure', 'crankS');
      await t.game('act', 'cast', 0.50, 0.50, 1);
      await t.game('act', 'finishAnim');
      await t.game('setState', { fish: { phase: 'retrieve', snag: null, lureP: { x: 0.50, y: 0.50, depth: 4.5 }, twitchCd: 0 } });
      await t.game('act', 'setHook'); // subsurface twitch
      await t.waitFrames(2);
      s = await t.state();
      const bSub = s.gfx.spot.vfx.lastVfxBeat;
      t.expect(!!bSub && bSub.beat === 'twitch' && bSub.mode === 'subsurface_glint' && bSub.droplets === 0 && bSub.bubbles >= 3 && bSub.glintDur === 0.18, `subsurface twitch triggers 180 ms underwater dart glint + bubbles with 0 droplets (${JSON.stringify(bSub)})`);
      t.expect(s.gfx.spot.vfx.dartGlintT > 0 && s.gfx.spot.uw && s.gfx.spot.uw.lureRim > 0.40, `underwater dart glint boosts active lure rim (${s.gfx.spot.uw && s.gfx.spot.uw.lureRim})`);

      // 5a. Beat 5 (3D grass-foul strands + 0.9 s Snag Pop-Free coral pulse -> cream ring snap-out)
      await t.game('setState', { fish: { fouled: true } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.lure && s.gfx.spot.lure.fouledVis, true, 'F.fouled toggles 3D grass-foul strands on lure');
      await t.game('setState', { fish: { fouled: false } });
      await t.game('act', 'forceSnag', 'brush');
      await t.waitFrames(2);
      s = await t.state();
      const snagLay = await t.game('act', 'layout');
      t.expect(s.gfx.spot.vfx.lastVfxBeat && s.gfx.spot.vfx.lastVfxBeat.beat === 'snag' && s.gfx.spot.vfx.lastVfxBeat.style === 'coral' && !!snagLay.fishHud.snagPop, `0.9 s Snag Pop-Free fires Strike Coral diamond pulse & world ring (${JSON.stringify(s.gfx.spot.vfx.lastVfxBeat)})`);
      await t.game('act', 'popSnag');
      await t.waitFrames(2);
      s = await t.state();
      t.equal([s.gfx.spot.vfx.lastVfxBeat.beat, s.gfx.spot.vfx.lastVfxBeat.style], ['snagPop', 'cream'], 'Snag Pop-Free snaps cleanly to cream foam ring on success');

      // 2. Beat 2 (Frame-1 0 ms BITE!): immediate Strike Coral surface boil (delay === 0, never eating into 0.55 s window) + 6-point starburst
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.waitFrames(2);
      s = await t.state();
      const bBite = s.gfx.spot.vfx.lastVfxBeat;
      const biteLay = await t.game('act', 'layout');
      t.expect(!!bBite && bBite.beat === 'bite' && bBite.delay === 0 && bBite.style === 'coral', `Frame-1 0 ms BITE! fires immediate Strike Coral surface boil with 0 delay (${JSON.stringify(bBite)})`);
      t.expect(s.fish.bite && Math.abs(s.fish.bite.win - 0.55) < 0.01 && biteLay.fishHud.bite && biteLay.fishHud.bite.starburstPoints === 6, `BITE! preserves exact 0.55 s window and 6-point Strike Coral starburst`);
      varied(t, await t.shot('11c-w4-s3-02-bite-boil', { wait: false }), 'Frame-1 0 ms Strike Coral BITE! starburst + surface boil');

      // 3. Beat 3 (Hook-set 140 ms taut-line water-cut spray zip)
      await t.game('act', 'setHook');
      await t.waitFrames(2);
      s = await t.state();
      const bHook = s.gfx.spot.vfx.lastVfxBeat;
      t.expect(!!bHook && bHook.beat === 'hookZip' && bHook.dur === 0.14 && bHook.droplets === 6 && bHook.k === 0.9 && s.gfx.spot.vfx.hookZipT > 0, `hook-set fires 140 ms water-cut spray zip with 6 sheared droplets (${JSON.stringify(bHook)})`);

      // 4a. Beat 4 (0.35 s surgeWindup directional swirl)
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.48, y: 0.42, heading: 1, surge: 0, surgeWindup: 0, surgeT: 0.01, jump: 0, jumpWindup: 0, jumpT: 99 } } });
      await t.game('step', 2);
      await t.waitFrames(2);
      s = await t.state();
      const bSurge = s.gfx.spot.vfx.lastVfxBeat;
      t.expect(!!bSurge && bSurge.beat === 'surgeWindup' && bSurge.style === 'gold_swirl' && Math.abs(bSurge.dirX) === 1, `0.35 s surgeWindup fires directional gold surface swirl (${JSON.stringify(bSurge)})`);

      // 4b. Beat 4 (0.40 s jumpWindup rising surface bulge + underwater bubble column)
      await t.game('setState', { fish: { fight: { surge: 0, surgeWindup: 0, surgeT: 99, jump: 0, jumpWindup: 0, jumpT: 0.01, dist: 34, stamina: 0.85 } } });
      await t.game('step', 2);
      await t.waitFrames(2);
      s = await t.state();
      const bJump = s.gfx.spot.vfx.lastVfxBeat;
      t.expect(!!bJump && bJump.beat === 'jumpWindup' && bJump.style === 'bulge' && bJump.bubbles >= 8, `0.40 s jumpWindup fires rising surface bulge + underwater bubble column (${JSON.stringify(bJump)})`);
      t.expect(s.gfx.spot.uw && s.gfx.spot.uw.bubblesVis && s.gfx.spot.uw.bubblesActive >= 6 && s.gfx.spot.uw.bubblesMaxY <= -0.05, `jumpWindup rising bubble column visible in renderUnderwater() with y <= -0.05 (${JSON.stringify(s.gfx.spot.uw)})`);

      // 6. Beat 6 (250 ms Strike Coral line-snap whip-recoil arc + 6 rod-tip droplets)
      await t.game('setState', { fish: { phase: 'lost', lost: { why: 'snap', sp: 'largemouth' }, waitT: 1.4 } });
      await t.waitFrames(2);
      s = await t.state();
      const vSnap = s.gfx.spot.vfx;
      t.equal([vSnap.snapWhipActive, s.gfx.spot.vis, s.gfx.spot.rod.lineHex], [true, true, 0xe85d4a], 'line snap keeps 3D line visible in Strike Coral 0xe85d4a for 250 ms whip-recoil arc');
      t.expect(vSnap.lastVfxBeat && vSnap.lastVfxBeat.beat === 'snapWhip' && vSnap.lastVfxBeat.dur === 0.25 && vSnap.lastVfxBeat.tipDroplets >= 5 && vSnap.lastVfxBeat.tipDroplets <= 8, `line snap records 250 ms whip-recoil beat with 5-8 rod-tip droplets (${JSON.stringify(vSnap.lastVfxBeat)})`);
      varied(t, await t.shot('12d-w4-s3-02-snap-whip', { wait: false }), '250 ms Strike Coral line-snap whip-recoil arc');

      // 2D fallback non-linear ripple parity
      await t.game('setState', { settings: { graphics: '2d' } });
      const lay2d = await t.game('act', 'layout');
      t.equal(lay2d.fishHud && lay2d.fishHud.ripCurve, 'easeOutExpo', '2D fallback ripples use easeOutExpo snap-out curves');
      await t.game('act', 'animAt', null);
      await t.game('setState', { settings: { graphics: 'auto', motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'W4-S1-01: Frame-1 cast whip unload, w>=4 lb hook-set pose hold, 90ms snag pop, and decoupled s.animTime in reduced motion',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' }, seed: 94 });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      await t.game('pause');

      // 1. Frame-1 0 ms post-release forward cast whip (fl.t === 0 immediately engages castWhip > 0.25 and unloads tip forward)
      const restTip = (await t.state()).gfx.spot.rod.tip.slice();
      await t.game('act', 'charge', 0.5, 0.36, 0.55);
      await t.waitFrames(2);
      const pullTip = (await t.state()).gfx.spot.rod.tip.slice();
      t.expect(pullTip[1] > restTip[1] + 0.15, `charge pullback lifts rod tip (${pullTip[1]} > ${restTip[1]})`);
      await t.game('act', 'cast', 0.5, 0.36, 1);
      await t.game('setState', { fish: { flight: { t: 0, dur: 0.7 } } });
      await t.waitFrames(1);
      const f0 = (await t.state()).gfx.spot.rod;
      t.expect(f0.sockets.castWhip >= 0.30, `Frame-1 flight (t=0) immediately fires forward whip with 0 ms delay (${f0.sockets.castWhip})`);
      await t.game('setState', { fish: { flight: { t: 0.06, dur: 0.7 } } });
      await t.waitFrames(2);
      const fPeak = (await t.state()).gfx.spot.rod;
      const tipUnload = Math.hypot(fPeak.tip[0] - restTip[0], fPeak.tip[1] - restTip[1], fPeak.tip[2] - restTip[2]);
      t.expect(fPeak.sockets.castWhip > 0.90 && tipUnload >= 0.36, `120 ms forward whip unloads tip >= 0.36 m (${tipUnload.toFixed(3)} m, castWhip=${fPeak.sockets.castWhip})`);

      // 2. Hook-set 40-45 ms non-blocking pose hold-frame fires ONLY on w >= 4 lb (never on < 4 lb panfish)
      await t.game('act', 'finishAnim');
      await t.game('act', 'forceBite', 'bluegill', 0.6);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const sLight = (await t.state()).gfx.spot.rod;
      t.equal([sLight.hookLockActive, sLight.hookLockT], [false, 0], 'light < 4 lb fish skips heavy trophy 40-45 ms hook-set hold-frame');
      t.expect(sLight.sockets.hookSet > 0.2, `light fish still fires 120 ms hookSet snap (${sLight.sockets.hookSet})`);

      await t.game('setState', { fish: { phase: 'retrieve', fight: null, lureP: { x: 0.5, y: 0.42, depth: 3 } } });
      await t.waitFrames(2);
      await t.game('act', 'forceBite', 'largemouth', 5.4);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const sHeavy = (await t.state()).gfx.spot.rod;
      t.equal(sHeavy.hookLockActive, true, 'heavy w >= 4 lb fish engages non-blocking rod/fish pose hold-frame');
      // Read the armed hold length from state (hookLockT itself decays per rendered frame, so a slow frame would make it a wall-clock read)
      t.expect(sHeavy.hookLockDur >= 0.04 && sHeavy.hookLockDur <= 0.05 && sHeavy.hookLockT > 0 && sHeavy.hookLockT <= sHeavy.hookLockDur, `heavy hook-set hold duration stays in 40-45 ms band (dur=${sHeavy.hookLockDur} s, left=${sHeavy.hookLockT} s)`);
      t.equal(sLight.hookLockDur, 0, 'light < 4 lb hook-set arms a 0 ms hold-frame');

      // 3. 90 ms 1-tap Snag Pop-Free whip
      await t.game('setState', { fish: { phase: 'retrieve', fight: null, lureP: { x: 0.5, y: 0.42, depth: 3 } } });
      await t.game('act', 'forceSnag', 'brush');
      await t.waitFrames(2);
      await t.game('act', 'popSnag');
      await t.waitFrames(1);
      const sPop = (await t.state()).gfx.spot.rod;
      t.expect(sPop.sockets.snagPop > 0.3, `1-tap Pop-Free triggers immediate 90 ms freeing whip (${sPop.sockets.snagPop})`);

      // 4. Reduced motion: s.envTime freezes while s.animTime advances and portrait rodButt stays <= 0.06 m
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { phase: 'retrieve', fight: null, lureP: { x: 0.5, y: 0.42, depth: 3 } } });
      await t.game('act', 'forceBite', 'largemouth', 6.0);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.72, dist: 36, x: 0.5, y: 0.45, rodNow: -1, surge: 0, surgeWindup: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(3);
      const sp1 = (await t.state()).gfx.spot;
      await t.waitFrames(6);
      const sp2 = (await t.state()).gfx.spot;
      t.equal(sp2.envTime, sp1.envTime, 'reduced motion freezes ambient s.envTime');
      t.expect(sp2.animTime > sp1.animTime + 0.03, `reduced motion keeps action clock s.animTime advancing (${sp1.animTime.toFixed(3)} -> ${sp2.animTime.toFixed(3)})`);
      if (t.viewport === 'mobile') {
        t.expect(Math.abs(sp2.rod.buttOffX) <= 0.06, `CD-WF4-08 portrait rodButt shift clamped <= 0.06 m (${sp2.rod.buttOffX} m)`);
      }
      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'W4-S1-03: aerodynamic cast drag uX, gravity jump apex-hang & velocity stretch, fish-mass flexExp/CoG, and 6-archetype surge tremor',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, seed: 95 });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await t.waitFrames(3);
      await t.game('pause');

      // 1. Aerodynamic drag cast easing u_x = 1 - (1 - u)^1.45 (at u=0.5, uX ~= 0.634 > 0.50 linear)
      await t.game('act', 'cast', 0.5, 0.25, 1);
      await t.game('setState', { fish: { flight: { t: 0.35, dur: 0.70 } } });
      await t.waitFrames(2);
      const sFl = (await t.state()).gfx.spot;
      const fa = sFl.flightAnim;
      const wantUx = 1 - Math.pow(1 - 0.5, 1.45);
      t.expect(!!fa && fa.curve === 'aero_1.45' && Math.abs(fa.uX - wantUx) < 0.015 && fa.uX > fa.u + 0.10, `cast flight uses aerodynamic drag easing uX=${fa && fa.uX} vs linear u=${fa && fa.u}`);
      t.expect(sFl.b[2] < -11.5, `aerodynamic drag carries 3D lure past linear midpoint along -Z (z=${sFl.b[2].toFixed(2)})`);

      // 2. Gravity apex-hang jump easing + velocity-coupled launch/plunge stretch vs neutral apex (1.0/1.0)
      await t.game('act', 'finishAnim');
      await t.game('act', 'forceBite', 'largemouth', 6.2);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.5, y: 0.44, heading: 1, stamina: 0.85, jump: 0.665, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } }); // u=0.05 (launch)
      await t.waitFrames(2);
      const fLaunch = (await t.state()).gfx.fish3d;
      await t.game('setState', { fish: { fight: { jump: 0.35 } } }); // u=0.50 (apex hang)
      await t.waitFrames(2);
      const fApex = (await t.state()).gfx.fish3d;
      await t.game('setState', { fish: { fight: { jump: 0.035 } } }); // u=0.95 (plunge)
      await t.waitFrames(2);
      const fPlunge = (await t.state()).gfx.fish3d;
      t.expect(fLaunch.jumpStretch[0] > 1.05 && fLaunch.jumpStretch[1] < 0.98, `jump launch applies velocity stretch (${JSON.stringify(fLaunch.jumpStretch)})`);
      t.expect(Math.abs(fApex.jumpStretch[0] - 1) < 0.015 && Math.abs(fApex.jumpStretch[1] - 1) < 0.015, `jump apex hangs at neutral 1.0 scale (${JSON.stringify(fApex.jumpStretch)})`);
      t.expect(fPlunge.jumpStretch[0] > 1.05 && fPlunge.jumpStretch[1] < 0.98, `jump plunge re-engages velocity stretch (${JSON.stringify(fPlunge.jumpStretch)})`);
      // full launch speed (jump=0.699 -> u~0.001, velK~0.994) reaches the +-12% stretch (follow-up: was +8% / -4%)
      await t.game('setState', { fish: { fight: { jump: 0.699 } } });
      await t.waitFrames(2);
      const fFull = (await t.state()).gfx.fish3d;
      t.expect(Math.abs(fFull.jumpStretch[0] - 1.12) <= 0.005 && Math.abs(fFull.jumpStretch[1] - 0.88) <= 0.005, `jump launch at full speed stretches +-12% (${JSON.stringify(fFull.jumpStretch)} ~ [1.12, 0.88])`);
      // Reduced motion disables jump squash/stretch cleanly
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { fight: { jump: 0.665 } } });
      await t.waitFrames(2);
      const fRedJ = (await t.state()).gfx.fish3d;
      t.equal(fRedJ.jumpStretch, [1, 1], 'reduced motion zeroes jump velocity stretch cleanly');
      await t.game('setState', { settings: { motion: 'full' } });

      // 3. Fish-mass parabolic flexExp (0.4 lb bluegill vs 24 lb striper) + CoG butt brace + archetype surge-tremor (12-38 Hz during active surge)
      await t.game('setState', { fish: { fight: { sp: 'bluegill', w: 0.4, tension: 0.65, surge: 0.8, surgeWindup: 0, jump: 0 } } });
      await t.waitFrames(3);
      const sBg = await t.state();
      await t.game('setState', { fish: { fight: { sp: 'flathead', w: 24.0, tension: 0.80, surge: 0.8, surgeWindup: 0, jump: 0 } } });
      await t.waitFrames(3);
      const sCat = await t.state();
      t.expect(sBg.gfx.spot.rod.sockets.flexExp >= 2.34 && sCat.gfx.spot.rod.sockets.flexExp <= 1.56, `rod flexExp scales dynamically by fish weight (${sBg.gfx.spot.rod.sockets.flexExp} -> ${sCat.gfx.spot.rod.sockets.flexExp})`);
      t.expect(sCat.gfx.spot.rod.buttOff[1] < sBg.gfx.spot.rod.buttOff[1] - 0.02 && sCat.gfx.spot.rod.buttOff[2] > sBg.gfx.spot.rod.buttOff[2] + 0.03, `heavy fish pulls rodButt inward/down toward CoG (${JSON.stringify(sBg.gfx.spot.rod.buttOff)} -> ${JSON.stringify(sCat.gfx.spot.rod.buttOff)})`);
      t.equal([sBg.gfx.spot.rod.windupHz, sCat.gfx.spot.rod.windupHz], [38, 12], 'active surge picks the archetype windup constant (38 panfish vs 12 bulldog)');
      // follow-up: surgeFreqHz must be the real tremor frequency. Rebuild the rod's surge-shake socket from
      // amp * sin(2*PI * surgeFreqHz * animTime) over several live frames; a mislabelled frequency cannot match.
      const tremorFit = async () => {
        const pts = [];
        for (let i = 0; i < 6; i++) {
          await t.waitFrames(1);
          const q = (await t.state()).gfx.spot;
          pts.push({ at: q.animTime, shake: q.rod.sockets.surgeShake, amp: q.rod.surgeAmp, hz: q.rod.surgeFreqHz });
        }
        const err = Math.max(...pts.map((p) => Math.abs(p.shake - p.amp * Math.sin(2 * Math.PI * p.hz * p.at))));
        return { hz: pts[pts.length - 1].hz, distinct: new Set(pts.map((p) => p.at)).size, maxShake: Math.max(...pts.map((p) => Math.abs(p.shake))), err: Math.round(err * 100000) / 100000 };
      };
      const fitCat = await tremorFit();
      await t.game('setState', { fish: { fight: { sp: 'bluegill', w: 0.4, tension: 0.65, surge: 0.8, surgeWindup: 0, jump: 0 } } });
      await t.waitFrames(3);
      const fitBg = await tremorFit();
      t.expect(Math.abs(fitBg.hz - 38 / Math.PI) < 0.01 && Math.abs(fitCat.hz - 12 / Math.PI) < 0.01, `surgeFreqHz reports the real tremor frequency, windupHz/PI (panfish ${fitBg.hz.toFixed(2)} Hz, bulldog ${fitCat.hz.toFixed(2)} Hz)`);
      for (const [nm, f] of [['panfish', fitBg], ['bulldog', fitCat]]) {
        t.expect(f.distinct >= 4 && f.maxShake > 0.005 && f.err <= 0.0015, `${nm} surge tremor matches amp*sin(2*PI*${f.hz.toFixed(2)} Hz*animTime) over ${f.distinct} frames (max err ${f.err}, max |shake| ${f.maxShake})`);
      }
      t.expect(sCat.gfx.spot.rod.surgeAmp > sBg.gfx.spot.rod.surgeAmp + 0.03, `active surge tremor amplitude scales with mass (${sBg.gfx.spot.rod.surgeAmp} -> ${sCat.gfx.spot.rod.surgeAmp})`);
      t.expect(sBg.gfx.fish3d.uniforms.uFreq === 15.5 && sCat.gfx.fish3d.uniforms.uFreq === 6.2 && sBg.gfx.fish3d.uniforms.uAmp === 0.07 && sCat.gfx.fish3d.uniforms.uAmp === 0.13, `fish shader uFreq/uAmp/uHeadLock differentiate panfish vs bottom_bulldog`);
      await t.game('resume');
    },
  },
  {
    name: 'W4-S1-02 follow-up: one slow 250 ms frame turns the 3D fish by at most yawRate x 35 ms (no 1-frame 180-deg heading snap)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, seed: 97 });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 5.2);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.48, y: 0.44, heading: 1, stamina: 0.85, jump: 0, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      const s0 = await waitFor(t, (q) => q.gfx.fish3d && Math.abs(q.gfx.fish3d.rot[1]) < 1e-3, 5000, 'fish settled facing heading +1 (yaw 0)');
      t.equal(s0.gfx.fish3d.arch, 'acrobatic_black_bass', 'largemouth uses acrobatic_black_bass (yawRate 11 rad/s)');
      // freeze the render loop's frame dt at 0, so only the forced frame below can move the fish
      await t.game('act', 'animAt', 0);
      await t.waitFrames(2);
      const y0 = (await t.state()).gfx.fish3d.rot[1];
      await t.game('setState', { fish: { fight: { heading: -1 } } });
      await t.waitFrames(2);
      const yHeld = (await t.state()).gfx.fish3d.rot[1];
      t.expect(Math.abs(yHeld - y0) < 1e-6, `frames with dt 0 do not turn the fish (${y0} -> ${yHeld})`);
      // one slow frame (the loop's own 250 ms dt ceiling), as a stalled software-WebGL frame would give
      await t.game('act', 'renderDt', 0.25);
      const y1 = (await t.state()).gfx.fish3d.rot[1];
      const step = Math.abs(y1 - y0), cap = 11.0 * 0.035;
      t.expect(step > 0.05 && step <= cap + 1e-3, `a 250 ms frame turns the fish ${step.toFixed(3)} rad, within yawRate x 35 ms = ${cap.toFixed(3)} rad`);
      t.expect(Math.abs(y1) < Math.PI - 1, `the slow frame stays well short of a 180-deg snap (|yaw| ${Math.abs(y1).toFixed(3)} rad)`);
      await t.game('act', 'animAt', null);
      await t.game('resume');
    },
  },
  {
    name: 'W4-S2-04: the 3D jump read eases 1.0x -> 1.35x -> 1.0x across breach and re-entry (no 1-frame scale pop), and leap progress runs over the fish jumpDur',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, seed: 98 });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 5.2);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 38, x: 0.48, y: 0.44, heading: 1, stamina: 0.85, jump: 0, jumpDur: 0.7, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(2);
      const f0 = (await t.state()).gfx.fish3d;
      const len = f0.scaleVec[2]; // body-length scale while swimming (the z axis carries no squash/stretch)
      t.expect(len > 0.3 && f0.jumpMag === 1, `swimming fish shows its plain body length (z scale ${len}, jumpMag ${f0.jumpMag})`);
      // sweep the 0.7 s leap one 60 Hz frame at a time; the paused sim keeps fight.jump where the test puts it
      const ratios = [], mags = [];
      for (let i = 0; i <= 42; i++) {
        await t.game('setState', { fish: { fight: { jump: Math.max(0.0005, 0.7 - i / 60) } } });
        await t.waitFrames(1);
        const f = (await t.state()).gfx.fish3d;
        ratios.push(f.scaleVec[2] / len); mags.push(f.jumpMag);
      }
      let maxStep = 0; for (let i = 1; i < ratios.length; i++) maxStep = Math.max(maxStep, Math.abs(ratios[i] - ratios[i - 1]));
      t.expect(ratios[0] <= 1.03, `the breach frame keeps the swimming size (x${ratios[0].toFixed(3)}, was a 1-frame x1.35 pop)`);
      t.expect(ratios[ratios.length - 1] <= 1.03, `the re-entry frame is back at the swimming size (x${ratios[ratios.length - 1].toFixed(3)})`);
      t.expect(Math.max(...mags) >= 1.345 && Math.abs(ratios[21] - 1.35) <= 0.01, `mid-leap the fish reads at x1.35 (peak jumpMag ${Math.max(...mags)}, apex z ratio ${ratios[21].toFixed(3)})`);
      t.expect(maxStep <= 0.08, `no 60 Hz frame changes the airborne read by more than 8% of body length (max ${maxStep.toFixed(3)})`);
      await t.game('setState', { fish: { fight: { jump: 0 } } });
      await t.waitFrames(2);
      t.expect(Math.abs((await t.state()).gfx.fish3d.scaleVec[2] / len - 1) < 0.005, 'after the leap the fish is back at its swimming size');
      // a 0.58 s leap (tailrace darters) starts at the waterline: progress is 1 - jump / jumpDur, not 1 - jump / 0.7
      await t.game('setState', { fish: { fight: { jumpDur: 0.58, jump: 0.58 } } });
      await t.waitFrames(2);
      const fD = (await t.state()).gfx.fish3d;
      t.expect(fD.pos[1] < 0.1 && fD.jumpMag <= 1.03, `a 0.58 s leap breaches at the waterline (y ${fD.pos[1]} m, jumpMag ${fD.jumpMag}); 1 - jump/0.7 put it 1.4 m up on frame 1`);
      await t.game('setState', { fish: { fight: { jump: 0, jumpDur: 0.7 } } });
      await t.game('resume');
    },
  },
  {
    name: 'W4-S1-04: boat buoyancy & brace (roll-free camera), 7-class lure kinematics, fight-damped reel crank, and wildlife motion curves',
    async run(t) {
      await quick(t, { lake: 'degray', month: 1, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear', wind: 14 }, seed: 96 });
      await ready3d(t);
      await t.game('setState', { profile: { lures: ['craw', 'jig', 'crankS', 'crankD', 'spinner', 'popper', 'dropshot', 'jerk', 'swim', 'tube', 'crawler', 'dough', 'waxworm', 'eggfly'] } });
      await fishAt(t, 'd-flats');
      await t.waitFrames(3);
      await t.game('pause');

      // 1. Deterministic 0.033 s rod normals + boat wave buoyancy (roll-free camera per CD-WF4-02; zeroed in reduced motion)
      const n0 = (await t.state()).gfx.spot.rodNormals;
      let heaveMin = 99, heaveMax = -99, heaveAbs = 0, rollMax = 0, camRollMax = 0;
      for (let i = 0; i < 40; i++) {
        await t.waitFrames(1);
        const sp = (await t.state()).gfx.spot;
        heaveMin = Math.min(heaveMin, sp.boat.motion.heave);
        heaveMax = Math.max(heaveMax, sp.boat.motion.heave);
        heaveAbs = Math.max(heaveAbs, Math.abs(sp.boat.motion.heave));
        rollMax = Math.max(rollMax, Math.abs(sp.boat.motion.roll));
        camRollMax = Math.max(camRollMax, Math.abs(sp.camInfo.horizonRollRad));
      }
      const n1 = (await t.state()).gfx.spot.rodNormals;
      t.expect(n1 > n0, `deterministic s.animTime updates rod vertex normals (${n0} -> ${n1})`);
      t.expect(heaveAbs > 0.005 && heaveMax - heaveMin > 0.001 && rollMax > 0.002, `s.boat responds to wind wave heave/roll (absHeave=${heaveAbs.toFixed(4)}, dHeave=${(heaveMax - heaveMin).toFixed(4)}, maxRoll=${rollMax.toFixed(4)})`);
      t.expect(camRollMax <= 0.002, `CD-WF4-02: s.camera stays strictly horizon-level during boat roll (maxCamRoll=${camRollMax})`);

      // Heavy-fight boat brace lean + fight load-damped reel crank
      await castTo(t, 0.5, 0.42);
      await t.game('act', 'forceBite', 'striper', 18.0);
      await t.game('act', 'setHook');
      await t.game('act', 'speed', 'med');
      await t.game('act', 'reel', true);
      await t.game('setState', { fish: { fight: { tension: 0.80, dist: 40, x: 0.5, y: 0.44, rodNow: 1, surge: 0, surgeWindup: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(12);
      const sFight = (await t.state()).gfx.spot;
      t.expect(sFight.boat.motion.braceY < -0.015 && Math.abs(sFight.boat.motion.braceRoll) > 0.008, `heavy fight engages boat brace lean (${JSON.stringify(sFight.boat.motion)})`);
      t.expect(Math.abs(sFight.camInfo.horizonRollRad) <= 0.002, `camera stays roll-stabilized during heavy-fight boat brace (${sFight.camInfo.horizonRollRad})`);
      t.expect(sFight.rod.reelVel > 5 && sFight.rod.reelVel < 11, `fight tension load-damps reel crank speed (vel=${sFight.rod.reelVel} vs 14 med)`);

      // Reduced motion zeroes boat heave/roll/brace cleanly
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      const sRedBoat = (await t.state()).gfx.spot;
      t.equal([sRedBoat.boat.motion.heave, sRedBoat.boat.motion.roll, sRedBoat.boat.motion.braceY, sRedBoat.boat.motion.braceRoll], [0, 0, 0, 0], 'reduced motion zeroes all boat buoyancy and brace motion');
      await t.game('setState', { settings: { motion: 'full' } });

      // 2. All 7 lure class kinematics + noseLineDist < 0.02
      const castLure = async (id, depth = 3.5) => {
        await t.game('act', 'reel', false);
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, fouled: false, twitchCd: 0 } });
        await t.game('act', 'lure', id);
        await t.game('act', 'cast', 0.5, 0.42, 1);
        await t.game('act', 'finishAnim');
        await t.game('setState', { fish: { lureP: { x: 0.5, y: 0.42, depth } } });
      };

      // (a) Crankbait: 18 Hz wobble + dive pitch while reeling, buoyant float paused
      await castLure('crankD', 5);
      await t.game('act', 'reel', true);
      let crankMaxRoll = 0, crankDive = 0;
      for (let i = 0; i < 6; i++) {
        await t.waitFrames(1);
        const lu = (await t.state()).gfx.spot.lure;
        crankMaxRoll = Math.max(crankMaxRoll, Math.abs(lu.anim.rotX));
        crankDive = lu.anim.rotZ;
        t.expect(lu.noseLineDist < 0.02, `crankD keeps nose line anchored (${lu.noseLineDist})`);
      }
      t.expect(crankMaxRoll > 0.05 && crankDive <= -0.25, `crankD wobbles & dives on retrieve (maxRoll=${crankMaxRoll}, pitch=${crankDive})`);
      await t.game('act', 'reel', false);
      await t.waitFrames(2);
      const crankPause = (await t.state()).gfx.spot.lure;
      t.expect(crankPause.anim.mode === 'crank_float' && crankPause.anim.rotZ > 0.05, `crankD floats gently nose-up paused (${JSON.stringify(crankPause.anim)})`);

      // (b) Popper: twitch nose-dip vs surface bob
      await castLure('popper', 0);
      await t.game('act', 'setHook'); // triggers twitch in retrieve
      await t.waitFrames(1);
      const popDip = (await t.state()).gfx.spot.lure;
      t.expect(popDip.anim.mode === 'popper_dip' && popDip.anim.rotZ < -0.10, `popper dips nose on twitch (${JSON.stringify(popDip.anim)})`);
      t.expect(popDip.noseLineDist < 0.02, `popper keeps nose line anchored (${popDip.noseLineDist})`);

      // (c) Bottom-bait (craw): hop pitch reeling vs claw settle flare paused
      await castLure('craw', 4);
      await t.game('act', 'reel', true);
      await t.waitFrames(2);
      const crawHop = (await t.state()).gfx.spot.lure;
      t.expect(crawHop.anim.mode === 'bottom_hop' && crawHop.anim.rotZ > 0.12, `craw hops nose-up on retrieve (${JSON.stringify(crawHop.anim)})`);
      await t.game('act', 'reel', false);
      await t.waitFrames(2);
      const crawFlare = (await t.state()).gfx.spot.lure;
      t.expect(crawFlare.anim.mode === 'bottom_flare' && crawFlare.anim.flareRad > 0.14, `craw flares claws on pause settle (${JSON.stringify(crawFlare.anim)})`);

      // (d) Swimbait: 14 Hz paddle-tail wag
      await castLure('swim', 4);
      await t.game('act', 'reel', true);
      let maxTail = 0;
      for (let i = 0; i < 6; i++) {
        await t.waitFrames(1);
        maxTail = Math.max(maxTail, Math.abs((await t.state()).gfx.spot.lure.anim.tailRotY));
      }
      t.expect(maxTail > 0.15, `swimbait wags paddle-tail cleanly (maxTail=${maxTail})`);

      // (e) Spinnerbait: speed-scaled blade spin (fast > slow)
      await castLure('spinner', 3.5);
      await t.game('act', 'speed', 'slow');
      await t.game('act', 'reel', true);
      await t.waitFrames(2);
      const b0 = (await t.state()).gfx.spot.lure.anim.bladeRotX;
      await t.waitFrames(6);
      const b1 = (await t.state()).gfx.spot.lure.anim.bladeRotX;
      await t.game('act', 'speed', 'fast');
      await t.waitFrames(2);
      const b2 = (await t.state()).gfx.spot.lure.anim.bladeRotX;
      await t.waitFrames(6);
      const b3 = (await t.state()).gfx.spot.lure.anim.bladeRotX;
      t.expect((b3 - b2) > (b1 - b0) * 1.4, `spinnerbait blade spin scales with retrieve speed (slow d=${(b1 - b0).toFixed(2)} vs fast d=${(b3 - b2).toFixed(2)})`);

      // (f) Jerkbait: +-0.45 rad slash on twitch + level suspend paused
      await castLure('jerk', 3.5);
      await t.waitFrames(2);
      const jerkSusp = (await t.state()).gfx.spot.lure;
      t.expect(jerkSusp.anim.mode === 'jerk_suspend' && jerkSusp.anim.rotX === 0 && jerkSusp.anim.rotZ === 0, `jerkbait suspends level when paused (${JSON.stringify(jerkSusp.anim)})`);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const jerkSlash = (await t.state()).gfx.spot.lure;
      t.expect(jerkSlash.anim.mode === 'jerk_slash' && Math.abs(jerkSlash.anim.rotY) >= 0.18, `jerkbait slashes laterally on twitch (${JSON.stringify(jerkSlash.anim)})`);
      t.expect(jerkSlash.noseLineDist < 0.02, `jerkbait keeps nose line anchored during slash (${jerkSlash.noseLineDist})`);

      // (g) Finesse (dropshot): subtle quiver + reduced-motion static freeze
      await castLure('dropshot', 4);
      let finMaxZ = 0;
      for (let i = 0; i < 6; i++) {
        await t.waitFrames(1);
        finMaxZ = Math.max(finMaxZ, Math.abs((await t.state()).gfx.spot.lure.anim.rotZ));
      }
      t.expect(finMaxZ > 0.02, `finesse dropshot quivers subtly underwater (maxRotZ=${finMaxZ})`);
      varied(t, await t.shot('51j-w4-s1-04-boat-lure', { wait: false }), 'W4-S1-04 buoyant boat & animated underwater finesse lure');
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      const finRed = (await t.state()).gfx.spot.lure;
      t.equal([finRed.anim.mode, finRed.anim.rotX, finRed.anim.rotZ], ['static', 0, 0], 'reduced motion freezes lure animation cleanly');
      await t.game('setState', { settings: { motion: 'full' } });

      // 3. WF-3 wildlife trio motion curves (eagle +-0.18 rad thermal bank + 4 s eased wingbeat, jellyfish 1.8 s easeOutQuad bell pulse)
      await t.game('setState', { day: { eagle: { spot: 'd-flats' }, jellyRem: 18 } });
      await t.waitFrames(3);
      const c0 = (await t.state()).gfx.spot.cues;
      await t.waitFrames(10);
      const c1 = (await t.state()).gfx.spot.cues;
      t.expect(c1.eagleVis && c1.eagleAnim.cycleS === 4 && Math.abs(c1.eagleAnim.bank) <= 0.181, `eagle flies with <= 0.18 rad thermal bank & 4 s eased wingbeat (${JSON.stringify(c1.eagleAnim)})`);
      t.expect(c1.jellyVis && c1.jellyAnim.periodS === 1.8 && c1.jellyAnim.curve === 'easeOutQuad' && c1.jellyAnim.pulse !== c0.jellyAnim.pulse, `jellyfish pulses with 1.8 s easeOutQuad bell curve (${c0.jellyAnim.pulse} -> ${c1.jellyAnim.pulse})`);
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      const cRed = (await t.state()).gfx.spot.cues;
      t.equal(cRed.jellyAnim.pulse, 0, 'reduced motion freezes jellyfish bell pulse');
      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'W3-S3-04: only the bow/dash sonar screen glows (cloned material), the windscreen and the shared MODELS.boat source stay unlit',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      const s = await waitFor(t, (q) => q.gfx.spot && q.gfx.spot.boat && Array.isArray(q.gfx.spot.boat.screenGlow), 10000, '3D spot boat built');
      const b = s.gfx.spot.boat;
      t.expect(b.glbBoat === true, `the spot uses the Blender boat model (glbBoat ${b.glbBoat})`);
      // read from the live scene graph: every boat material whose emissive is not black
      const names = b.screenGlow.map((g) => g.name).sort();
      t.equal(names, ['screen'], `exactly one glowing boat material, the sonar 'screen' (got ${JSON.stringify(b.screenGlow)})`);
      const g = b.screenGlow[0] || {};
      t.equal(g.emissiveHex, 0x1d5878, 'screen backlight is the HUD sonar-column blue 0x1d5878');
      t.expect(g.intensity >= 0.3 && g.intensity <= 0.8, `screen backlight stays subtle (emissiveIntensity ${g.intensity})`);
      t.equal(g.shared, false, 'the glowing screen material is a per-boat clone, not the shared cache entry');
      t.equal(b.sourceScreenEmissiveHex, 0, 'shared MODELS.boat screen material keeps a black emissive (CD-WF6-04)');
      t.equal(s.gfx.gpuStats.sharedDisposed, 0, 'no shared boat resource disposed');
    },
  },
  {
    name: 'W3-S1-04: vector fish fallback (?art=0) draws split dorsals on temperate bass and walleye and adipose fins on trout and catfish',
    url: 'index.html?art=0&gl=0',
    async run(t) {
      // vectorFins renders the fallback sprite and measures, per pixel column, how far the silhouette rises above the body path
      const prof = {};
      for (const sp of ['striper', 'hybrid', 'whiteBass', 'yellowBass', 'walleye', 'largemouth', 'spotted', 'smallmouth', 'trout', 'channelCat', 'blueCat', 'flathead']) prof[sp] = await t.game('act', 'vectorFins', sp, 240);
      const dorsals = (p) => p.runs.filter((r) => r.peak >= 0.15);
      t.log(`fin runs (u body lengths, peak body heights): ${Object.entries(prof).map(([k, p]) => `${k} ${JSON.stringify(p.runs)}`).join(' | ')}`);
      for (const sp of ['striper', 'hybrid', 'whiteBass', 'yellowBass', 'walleye']) {
        const d = dorsals(prof[sp]);
        t.equal(d.length, 2, `${sp}: two separate dorsal fins (runs ${JSON.stringify(prof[sp].runs)})`);
        if (d.length === 2) {
          const [soft, spiny] = d; // columns run tail -> head
          t.expect(spiny.u0 - soft.u1 >= 0.03, `${sp}: clear notch between spiny and soft dorsal (${(spiny.u0 - soft.u1).toFixed(3)} body lengths >= 0.03)`);
          t.expect(spiny.peak >= 0.25 && soft.peak >= 0.2, `${sp}: both dorsals stand up (spiny ${spiny.peak}, soft ${soft.peak} body heights)`);
        }
      }
      for (const sp of ['largemouth', 'spotted', 'smallmouth']) t.equal(dorsals(prof[sp]).length, 1, `${sp}: black bass keep one continuous dorsal (runs ${JSON.stringify(prof[sp].runs)})`);
      const adipose = (p) => p.runs.filter((r) => r.u1 <= -0.15 && r.peak >= 0.05 && r.peak < 0.3);
      for (const sp of ['trout', 'channelCat', 'blueCat', 'flathead']) {
        const ad = adipose(prof[sp]); const main = prof[sp].runs.filter((r) => r.peak >= 0.25 && r.u1 > -0.1);
        t.equal(ad.length, 1, `${sp}: one small adipose fin behind the dorsal (runs ${JSON.stringify(prof[sp].runs)})`);
        t.equal(main.length, 1, `${sp}: one main dorsal`);
        if (ad.length === 1 && main.length === 1) t.expect(main[0].u0 - ad[0].u1 >= 0.05, `${sp}: adipose sits apart from the dorsal (${(main[0].u0 - ad[0].u1).toFixed(3)} body lengths)`);
      }
      t.equal(adipose(prof.largemouth).length, 0, 'largemouth has no adipose fin');
      t.equal(adipose(prof.striper).length, 0, 'striper has no adipose fin');
      // the fallback catch card shows the vector fish
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      for (const [sp, w] of [['striper', 8], ['trout', 2], ['channelCat', 6]]) {
        await castTo(t); await t.game('act', 'forceBite', sp, w); await t.game('act', 'setHook'); await t.game('act', 'land');
        await waitFor(t, (q) => q.ui.modal === 'catch', 4000, 'catch card');
        varied(t, await t.shot(`w3s104-vector-${sp}`), `vector ${sp} catch card`);
        await t.game('act', 'release');
      }
    },
  },
  {
    name: 'W3-S1-04: 3D fish cards fit each species\' drawn content aspect (deep bluegill, slender gar, vector fallback), not one 2:1 card',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      await ready3d(t);
      await fishPlatesReady(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      const fight = { tension: 0.55, dist: 40, x: 0.5, y: 0.44, stamina: 0.9, jump: 0, jumpWindup: 0, surge: 0, surgeT: 99, jumpT: 99 };
      await t.game('act', 'forceBite', 'bluegill', 0.6);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight } });
      await t.waitFrames(2);
      const card = {};
      for (const [sp, w] of [['bluegill', 0.6], ['gar', 8], ['largemouth', 3]]) {
        await t.game('setState', { fish: { fight: { sp, w } } });
        await t.waitFrames(2);
        const s = await t.state(); const f = s.gfx.fish3d, e = s.gfx.shared.fishTex.entries[sp];
        t.equal([f.sp, f.painted, e && e.painted, e && e.fitBy], [sp, true, true, 'alpha'], `${sp}: painted card fitted from the texture's alpha`);
        const plateAspect = e.plate[0] / e.plate[1];
        t.expect(Math.abs(e.aspect - plateAspect) / plateAspect < 0.03, `${sp}: fitted aspect ${e.aspect} matches the plate's ${plateAspect.toFixed(3)} (+-3%)`);
        t.expect(Math.abs(f.cardAspect - e.aspect) / e.aspect < 0.015, `${sp}: 3D card geometry aspect ${f.cardAspect} is the fitted aspect ${e.aspect}`);
        t.expect(f.mouthLineDist < 0.02, `${sp}: line still anchored to the mouth (err ${f.mouthLineDist} m)`);
        t.log(`${sp}: plate ${e.plate.join('x')} (${plateAspect.toFixed(3)}), fitted ${e.aspect} uv ${JSON.stringify(e.fit)}, card ${f.cardAspect} ${JSON.stringify(f.cardM)} m`);
        card[sp] = f;
      }
      t.expect(card.bluegill.cardAspect < 1.9, `deep-bodied bluegill card is taller than 2:1 (${card.bluegill.cardAspect})`);
      t.expect(card.gar.cardAspect > 2.7, `slender gar card is longer than 2:1 (${card.gar.cardAspect})`);
      t.expect(card.gar.cardAspect - card.bluegill.cardAspect > 0.9, 'gar and bluegill cards no longer share one aspect');
      // the bulge window stays the archetype's (texture UV), so the body still bulges where it did
      t.equal(card.bluegill.vWin, [0.16, 0.84], 'bluegill keeps its [0.16, 0.84] bulge window');

      // vector fallback (plate held back): the card fits the procedural fish too
      await t.game('act', 'holdPlate', 'channelCat', true);
      await t.game('setState', { fish: { fight: { sp: 'channelCat', w: 6 } } });
      await t.waitFrames(3);
      const sv = await t.state(); const fv = sv.gfx.fish3d, ev = sv.gfx.shared.fishTex.entries.channelCat;
      t.equal([fv.sp, fv.painted, ev && ev.painted, ev && ev.fitBy], ['channelCat', false, false, 'alpha'], 'channelCat vector card fitted from the texture alpha');
      t.log(`vector channelCat: fitted ${ev.aspect} uv ${JSON.stringify(ev.fit)}, card ${fv.cardAspect} ${JSON.stringify(fv.cardM)} m`);
      t.expect(Math.abs(ev.aspect - 2) > 0.2, `vector channelCat aspect is measured (${ev.aspect}), not a fixed 2`);
      t.expect(Math.abs(fv.cardAspect - ev.aspect) / ev.aspect < 0.015, `vector card geometry aspect ${fv.cardAspect} is the fitted ${ev.aspect}`);
      t.expect(fv.mouthLineDist < 0.02, `vector channelCat line anchored to the mouth (err ${fv.mouthLineDist} m)`);
      varied(t, await t.shot('w3s104-vector-cat-3d', { wait: false }), 'vector channelCat 3D card');
      await t.game('act', 'holdPlate', 'channelCat', false);
      await t.game('resume');
    },
  },
  {
    name: 'W3-S4-04: canopy shadow bake is one O(N) pass per tree list and paints exactly what the old pines.includes() bake painted',
    node: true,
    async run(t) {
      const { paintCanopyShadow } = await import('../src/js/gfx/props.js');
      // a recording 2D context: every draw call and its arguments, in order
      const rec = () => {
        const ops = [];
        const ctx = {
          canvas: { width: 512, height: 320 },
          set fillStyle(v) { ops.push(['fillStyle', typeof v === 'string' ? v : v.id]); },
          fillRect: (...a) => ops.push(['fillRect', ...a]),
          beginPath: () => ops.push(['beginPath']),
          arc: (...a) => ops.push(['arc', ...a]),
          fill: () => ops.push(['fill']),
          createRadialGradient: (...a) => { const g = { id: 'grad' + JSON.stringify(a), stops: [] }; g.addColorStop = (o, c) => { g.stops.push([o, c]); ops.push(['stop', o, c]); }; return g; },
        };
        return { ctx, ops };
      };
      // the bake as it was before W3-S4-04 (spot3d.js build()), kept here as the reference image
      const oldBake = (shx, pines, hards, cedars, bushes) => {
        shx.fillStyle = '#000'; shx.fillRect(0, 0, 512, 320);
        const sxy = (x, z) => [(x + 150) / 300 * 512, (z + 170) / 190 * 320];
        for (const tr of [...pines, ...hards, ...cedars]) { if (tr.x < -160 || tr.x > 160 || tr.z < -180 || tr.z > 25) continue; const [px, py] = sxy(tr.x, tr.z); const rr = (pines.includes(tr) ? 2.4 : 3.4) * tr.s / 300 * 512;
          const g = shx.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); shx.fillStyle = g; shx.beginPath(); shx.arc(px, py, rr, 0, 7); shx.fill(); }
        for (const b of bushes) { const [px, py] = sxy(b.x, b.z); shx.fillStyle = 'rgba(255,255,255,0.25)'; shx.beginPath(); shx.arc(px, py, b.s * 1.2 / 300 * 512, 0, 7); shx.fill(); }
      };
      // seeded trees (a high-tier spot has ~1,420), some outside the shadow window so the clip is exercised
      let seed = 20261128; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
      const make = (n) => Array.from({ length: n }, () => ({ x: -190 + rnd() * 380, z: -200 + rnd() * 240, s: 0.7 + rnd() * 0.8 }));
      const lists = (np, nh, nc, nb) => [make(np), make(nh), make(nc), make(nb)];
      // count element reads and lookups on each list: a pass reads each tree once; includes() or indexOf() reads ~N per tree
      const counted = (arr, c) => new Proxy(arr, { get(o, k, r) {
        if (typeof k === 'string' && /^\d+$/.test(k)) c.reads++;
        if (k === 'includes' || k === 'indexOf' || k === 'lastIndexOf' || k === 'find' || k === 'findIndex') c.lookups++;
        return Reflect.get(o, k, r);
      } });
      const measure = (fn, L) => {
        const c = L.map(() => ({ reads: 0, lookups: 0 }));
        const { ctx } = rec();
        fn(ctx, ...L.map((a, i) => counted(a, c[i])));
        return c;
      };

      const L = lists(600, 560, 140, 260);
      const a = rec(), b = rec();
      oldBake(a.ctx, ...L);
      const info = paintCanopyShadow(b.ctx, ...L);
      t.equal(b.ops.length, a.ops.length, 'same number of draw calls as the old bake');
      t.equal(JSON.stringify(b.ops) === JSON.stringify(a.ops), true, 'the same draw calls, arguments and order as the old bake (identical shadow map)');
      const inWin = (tr) => !(tr.x < -160 || tr.x > 160 || tr.z < -180 || tr.z > 25);
      t.equal([info.pines, info.broad, info.bushes], [L[0].filter(inWin).length, L[1].filter(inWin).length + L[2].filter(inWin).length, L[3].length], 'painted counts are the in-window pines, broadleaf+cedar crowns and bushes');
      t.equal(info.visits, L[0].length + L[1].length + L[2].length + L[3].length, 'every tree and bush is visited exactly once');
      const pineArcs = b.ops.filter((o) => o[0] === 'arc').slice(0, info.pines);
      const pinesIn = L[0].filter(inWin);
      t.expect(pineArcs.every((o, i) => Math.abs(o[3] - 2.4 * pinesIn[i].s / 300 * 512) < 1e-9), 'pine crowns use the 2.4 m radius');
      const broadArcs = b.ops.filter((o) => o[0] === 'arc').slice(info.pines, info.pines + info.broad);
      const broadIn = [...L[1], ...L[2]].filter(inWin);
      t.expect(broadArcs.every((o, i) => Math.abs(o[3] - 3.4 * broadIn[i].s / 300 * 512) < 1e-9), 'hardwood and cedar crowns use the 3.4 m radius');

      // O(N): element reads equal the list lengths, with no membership lookups
      const now = measure(paintCanopyShadow, L);
      t.equal(now.map((c) => c.lookups), [0, 0, 0, 0], 'no includes/indexOf lookups on any tree list');
      t.equal(now.map((c) => c.reads), L.map((x) => x.length), `each list is read once per element (${now.map((c) => c.reads).join('/')})`);
      const L2 = lists(1200, 1120, 280, 520);
      const now2 = measure(paintCanopyShadow, L2);
      t.equal(now2.map((c) => c.reads), L2.map((x) => x.length), 'doubling the trees doubles the reads (linear)');
      // the counter does catch the old quadratic bake, so the two checks above can fail
      const old = measure(oldBake, L);
      t.expect(old[0].lookups === L[0].filter(inWin).length + L[1].filter(inWin).length + L[2].filter(inWin).length && old[0].reads > 100 * L[0].length, `the old bake makes ${old[0].lookups} pines.includes() lookups and ${old[0].reads} pine reads (quadratic)`);
      t.log(`bake reads ${now.map((c) => c.reads).join('/')} vs old ${old.map((c) => c.reads).join('/')}, old lookups ${old[0].lookups}`);
    },
  },
  {
    name: 'W3-S4-04: zero per-frame Vector3/Vector4/Color/Plane/Quaternion allocations on the 3D map, a boat run and a fight with jellyfish in the underwater inset',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 7, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' } });
      const g = await ready3d(t);
      if (g.mode !== '3d') { t.log(`no WebGL here (${g.mode}): nothing to count`); return; }
      await t.waitFrames(10);
      const map = await countMathAllocs(t, 40);
      t.log(`map: ${JSON.stringify(map.counts)} over ${map.frames} frames (${map.ms} ms) ${JSON.stringify(map.where)}`);
      t.equal(map.total, 0, `3D map allocates no three.js math objects per frame (${map.total} in ${map.frames} frames)`);

      // a boat run: the follow camera, the wake and the boat pose update every frame
      await t.game('act', 'runTo', 'o-geo');
      await t.waitFrames(4);
      const run = await countMathAllocs(t, 20);
      t.log(`run: ${JSON.stringify(run.counts)} over ${run.frames} frames (${run.ms} ms) ${JSON.stringify(run.where)}`);
      t.equal(run.total, 0, `boat run on the 3D map allocates no three.js math objects per frame (${run.total} in ${run.frames} frames)`);
      await t.game('act', 'finishAnim');
      await t.game('act', 'fishHere');
      await waitFor(t, (q) => q.scene === 'fish', 3000, 'fish scene');

      // a fight with the July jellyfish beside the boat: rod pose, line, fish card, underwater inset (jelly bells moved and restored)
      await t.game('setState', { day: { jellyRem: 18 } });
      await hookFish(t, 'largemouth', 4.5);
      // hold the fight still (the sim pauses, the 3D scene keeps rendering on animTime); no jump, so the inset stays up
      await t.game('pause');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 30, x: 0.5, y: 0.45, heading: 1, rodNow: 1, surge: 0.4, surgeWindup: 0, jump: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(12);
      let s = await t.state();
      t.expect(s.gfx.spot.canopyShadow && s.gfx.spot.canopyShadow.visits >= s.gfx.spot.canopyShadow.trees && s.gfx.spot.canopyShadow.pines + s.gfx.spot.canopyShadow.broad > 0,
        `spot build baked the canopy shadow in one pass (${JSON.stringify(s.gfx.spot.canopyShadow)})`);
      t.equal([s.fish.phase, s.gfx.spot.cues.jellyVis, s.gfx.spot.cues.jellyInUw], ['fight', true, true], 'fight is live with the jellyfish drawn in the underwater inset');
      const fight = await countMathAllocs(t, 40);
      t.log(`fight: ${JSON.stringify(fight.counts)} over ${fight.frames} frames (${fight.ms} ms) ${JSON.stringify(fight.where)}`);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'still fighting after the counting window');
      t.equal(fight.total, 0, `3D fight with the underwater inset allocates no three.js math objects per frame (${fight.total} in ${fight.frames} frames)`);
      t.expect(s.gfx.spot.rodNormals > 0, `rod normals still refresh on the animTime cadence (${s.gfx.spot.rodNormals})`);
      await t.game('resume');
    },
  },
  {
    name: 'W4-P-N05: the 2D fallback Verlet line steps at a fixed 60 Hz, so its sag and whip match at 30, 60, 120 and 144 Hz',
    node: true,
    async run(t) {
      const { makeLine, updateLine } = await import('../src/js/line.js');
      // the solver as it was before W4-P-N05 (one Verlet step per call, whatever the frame time), kept as the reference
      const oldUpdate = (line, a, b, tension, sag) => {
        const P = line.pts, n = P.length;
        if (!line.init) { P.forEach((p, i) => { const u = i / (n - 1); p.x = p.ox = a.x + (b.x - a.x) * u; p.y = p.oy = a.y + (b.y - a.y) * u; }); line.init = true; }
        const span = Math.hypot(b.x - a.x, b.y - a.y), seg = (span * (1.08 - 0.08 * tension)) / (n - 1);
        for (let i = 1; i < n - 1; i++) { const p = P[i]; const vx = (p.x - p.ox) * 0.94, vy = (p.y - p.oy) * 0.94; p.ox = p.x; p.oy = p.y; p.x += vx; p.y += vy + sag * (1 - tension); }
        P[0].x = a.x; P[0].y = a.y; P[n - 1].x = b.x; P[n - 1].y = b.y;
        const stiff = 0.6 + 0.4 * tension;
        for (let k = 0; k < 4; k++) for (let i = 0; i < n - 1; i++) {
          const p0 = P[i], p1 = P[i + 1]; const dx = p1.x - p0.x, dy = p1.y - p0.y, d = Math.hypot(dx, dy) || 1e-6;
          const diff = (d - seg) / d, ax = dx * 0.5 * diff * stiff, ay = dy * 0.5 * diff * stiff;
          if (i > 0) { p0.x += ax; p0.y += ay; } if (i + 1 < n - 1) { p1.x -= ax; p1.y -= ay; }
        }
      };
      // one second of a fight (screen px): the rod tip sways at 1.5 Hz, the fish drifts in, tension ramps 0.25 -> 0.75
      const scene = (T) => ({ a: { x: 100 + 30 * Math.sin(3 * Math.PI * T), y: 80 + 8 * Math.cos(3 * Math.PI * T) }, b: { x: 420 - 60 * T, y: 300 + 20 * Math.sin(1.4 * Math.PI * T) }, tension: 0.25 + 0.5 * T });
      // the mid-line offset from the chord midpoint every 0.1 s of wall time, at a given refresh rate (hz frames = 1 s)
      const run = (hz, upd) => {
        const line = makeLine(), dt = 1 / hz, out = []; let next = 0.1;
        for (let i = 1; i <= hz; i++) {
          const T = i * dt, s = scene(T);
          upd(line, s.a, s.b, s.tension, 0.3, dt);
          if (T >= next - 1e-9) { const m = line.pts[7]; out.push([m.x - (s.a.x + s.b.x) / 2, m.y - (s.a.y + s.b.y) / 2]); next += 0.1; }
        }
        return { out, line };
      };
      const dev = (A, B) => Math.max(...A.map((p, i) => Math.hypot(p[0] - B[i][0], p[1] - B[i][1])));
      const ref = run(60, updateLine), old60 = run(60, oldUpdate);
      t.equal(ref.out.length, 10, 'ten wall-clock samples over one second');
      // at 60 Hz with a 1/60 s frame the fixed step is exactly the old one-step-per-frame line
      t.expect(dev(ref.out, old60.out) < 1e-9, `60 Hz frames reproduce the old line exactly (max ${dev(ref.out, old60.out).toExponential(2)} px)`);
      const noDt = makeLine(), withDt = makeLine();
      for (let i = 1; i <= 60; i++) { const s = scene(i / 60); updateLine(noDt, s.a, s.b, s.tension, 0.3); updateLine(withDt, s.a, s.b, s.tension, 0.3, 1 / 60); }
      t.expect(noDt.pts.every((p, i) => p.x === withDt.pts[i].x && p.y === withDt.pts[i].y), 'a call without dt is one 1/60 s step (older callers keep their line)');
      for (const hz of [30, 120, 144]) {
        const nu = run(hz, updateLine), ol = run(hz, oldUpdate);
        const dn = dev(nu.out, ref.out), dOld = dev(ol.out, old60.out);
        t.log(`${hz} Hz: fixed-step line strays ${dn.toFixed(2)} px from 60 Hz; the old per-frame line strayed ${dOld.toFixed(1)} px`);
        t.expect(dn <= 3, `${hz} Hz: the line's sag and whip track the 60 Hz line within 3 px over one second (max ${dn.toFixed(2)} px)`);
        t.expect(Math.abs(nu.line.simT - 1) <= 1 / 60 + 1e-9, `${hz} Hz: one wall second integrates one second of line time (${nu.line.simT.toFixed(4)} s, ${Math.round(nu.line.simT * 60)} steps)`);
        t.expect(dOld > 20, `${hz} Hz: the old per-frame solver really did stray (${dOld.toFixed(1)} px), so this check can fail`);
      }
      // a 0.25 s hitch runs at most 4 steps (1/15 s of line time), then the line carries on at 60 Hz
      const hitch = makeLine(); const s0 = scene(0);
      updateLine(hitch, s0.a, s0.b, s0.tension, 0.3, 0);
      t.equal([hitch.steps, hitch.simT], [0, 0], 'a 0 s frame pins the ends and steps nothing');
      updateLine(hitch, s0.a, s0.b, s0.tension, 0.3, 0.25);
      t.equal(hitch.steps, 4, `a 0.25 s slow frame is capped at 4 fixed steps (${hitch.steps})`);
      updateLine(hitch, s0.a, s0.b, s0.tension, 0.3, 1 / 60);
      t.equal(hitch.steps, 1, `the frame after the hitch takes one step, not a backlog (${hitch.steps})`);
      // a moving end is pinned even on a 144 Hz frame that takes no step
      const pin = makeLine(); updateLine(pin, { x: 0, y: 0 }, { x: 100, y: 0 }, 0.5, 0.3, 1 / 60);
      updateLine(pin, { x: 5, y: 2 }, { x: 103, y: 1 }, 0.5, 0.3, 1 / 144);
      t.equal([pin.steps, pin.pts[0].x, pin.pts[0].y, pin.pts[13].x, pin.pts[13].y], [0, 5, 2, 103, 1], 'a no-step frame still pins the rod tip and lure ends');
    },
  },
  {
    name: 'W4-P-N05: the 2D fallback fight line integrates the real frame time (renderDt at 144 Hz, 30 Hz and a 0.25 s hitch)',
    url: 'index.html?gl=0',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 31 });
      let s = await t.state(); t.equal(s.gfx.mode, '2d', '?gl=0 keeps the 2D renderer');
      await fishAt(t, 'h-garvan');
      await hookFish(t, 'largemouth', 3.5);
      await t.game('pause');
      await t.game('act', 'animAt', 0); // the loop now renders with dt = 0, so only renderDt moves the line clock
      await t.game('setState', { fish: { fight: { tension: 0.5, dist: 30, x: 0.5, y: 0.45, heading: 1, rodNow: 0.5, surge: 0, surgeWindup: 0, jump: 0, jumpWindup: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'renderDt', 0);
      const lineAt = async () => (await t.game('act', 'layout')).fishHud.line;
      const l0 = await lineAt();
      t.expect(l0 && l0.hz === 60 && l0.steps === 0, `2D fight line reports its fixed 60 Hz clock (${JSON.stringify(l0)})`);
      for (let i = 0; i < 24; i++) await t.game('act', 'renderDt', 1 / 144);
      const l1 = await lineAt();
      const d144 = l1.simT - l0.simT;
      t.expect(Math.abs(d144 - 24 / 144) <= 1 / 60 + 1e-6, `24 frames at 144 Hz advance the line ${d144.toFixed(4)} s, not 24 steps (${(24 / 60).toFixed(4)} s)`);
      for (let i = 0; i < 6; i++) await t.game('act', 'renderDt', 1 / 30);
      const l2 = await lineAt();
      t.expect(Math.abs((l2.simT - l1.simT) - 0.2) <= 1 / 60 + 1e-6, `6 frames at 30 Hz advance the line ${(l2.simT - l1.simT).toFixed(4)} s (0.2 s of wall time)`);
      await t.game('act', 'renderDt', 0.25);
      const l3 = await lineAt();
      t.expect(Math.abs((l3.simT - l2.simT) - 4 / 60) <= 1e-3, `a 0.25 s slow frame runs at most 4 line steps (${(l3.simT - l2.simT).toFixed(4)} s of line time)`);
      t.equal((await t.state()).fish.phase, 'fight', 'still fighting');
      varied(t, await t.shot('54d-w4-p-n05-fallback-line', { wait: false }), '2D fallback fight line after mixed-rate frames');
      await t.game('act', 'animAt', null);
      await t.game('resume');
    },
  },
  {
    name: 'W4-S3-04: rain and snow streaks are built only on wet or snowy spots, keep a 2.5 m cylinder round the camera clear, lean with the wind and cap rain alpha at 0.28',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 1, hour: 11 * 60, weather: { sky: 'clear', wind: 2 }, seed: 41 });
      await ready3d(t);
      await fishAt(t, 'o-dam');
      await t.waitFrames(3);
      let s = await t.state();
      let v = s.gfx.spot.vfx;
      const tier = s.gfx.tier;
      t.equal(v.precip, { allocated: false, segments: 0 }, 'a clear-sky spot allocates no rain or snow streaks');
      t.equal(v.noReflAll, true, 'every VFX pool that exists is still kept out of the water reflection');
      // the sky turns to rain on the same spot (same spot key): the streaks are built on the first wet frame
      await t.game('setState', { day: { weather: { sky: 'rain', wind: 2 } } });
      await t.waitFrames(3);
      v = (await t.state()).gfx.spot.vfx;
      const p2 = v.precip;
      t.expect(p2.allocated && p2.segments === (tier === 'high' ? 1800 : 900) && p2.visible && p2.inNoRefl, `rain builds ${tier === 'high' ? 1800 : 900} streaks on its first frame, visible and outside the reflection pass (${JSON.stringify(p2)})`);
      t.expect(p2.minR != null && p2.minR >= 2.5 && p2.culled === 0, `no rain streak end comes within 2.5 m of the camera axis (nearest ${p2.minR} m, culled ${p2.culled})`);
      t.expect(Math.abs(p2.alpha - 0.196) < 0.002, `steady rain draws at alpha 0.196 (${p2.alpha})`);
      varied(t, await t.shot('53g-w4-s3-04-rain-wind2', { wait: false }), 'rain at the dam, light wind');
      // the lean follows weather.wind: still air, 6 mph and 14 mph
      const lean = {};
      for (const w of [0, 6, 14]) {
        await t.game('setState', { day: { weather: { sky: 'storm', wind: w } } });
        await t.waitFrames(2);
        const p = (await t.state()).gfx.spot.vfx.precip;
        lean[w] = p.leanPerM;
        t.expect(p.alpha <= 0.28 + 1e-9 && p.alpha >= 0.279, `storm rain alpha is capped at 0.28 (${p.alpha}, wind ${w} mph)`);
        t.expect(p.minR >= 2.5 && p.culled === 0, `wind ${w} mph: the leaning streaks stay outside the 2.5 m cylinder (nearest ${p.minR} m)`);
      }
      t.expect(lean[0] < lean[6] && lean[6] < lean[14], `the streak lean grows with the wind (${JSON.stringify(lean)} m per m of streak)`);
      t.expect(Math.abs(lean[0] - 0.04) < 1e-3 && Math.abs(lean[6] - 0.172) < 1e-3 && Math.abs(lean[14] - 0.348) < 1e-3, `lean is 0.04 in still air, 0.172 at 6 mph, 0.348 at 14 mph (${JSON.stringify(lean)})`);
      varied(t, await t.shot('53h-w4-s3-04-storm-wind14', { wait: false }), 'storm at the dam, 14 mph wind');
      // snow sways sideways; flakes that sway into the cylinder are dropped by the shader for that frame
      await t.game('setState', { day: { weather: { sky: 'snow', wind: 4 } } });
      for (let i = 0; i < 3; i++) {
        await t.waitFrames(7);
        const p = (await t.state()).gfx.spot.vfx.precip;
        t.expect(p.snow === 1 && p.minR >= 2.5, `snow frame ${i}: no drawn flake within 2.5 m of the camera axis (nearest ${p.minR} m, culled ${p.culled})`);
      }
      // reduced motion hides the streaks but keeps the one allocation
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(2);
      v = (await t.state()).gfx.spot.vfx;
      t.equal([v.precip.allocated, v.precip.visible], [true, false], 'reduced motion hides the streaks without dropping them');
      await t.game('setState', { settings: { motion: 'auto' }, day: { weather: { sky: 'clear' } } });
      await t.waitFrames(2);
      t.equal((await t.state()).gfx.spot.vfx.precip.visible, false, 'the streaks hide again when the sky clears');
    },
  },
  {
    name: 'W4-S3-04: fight surface ripples run on frame time (one per 0.35 s holding, 0.18 s surging), the same count at 30, 60 and 144 fps',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'clear' }, settings: { motion: 'full' }, seed: 43 });
      await ready3d(t);
      await fishAt(t, 'h-channel');
      await castTo(t, 0.5, 0.42);
      await t.game('pause');
      await t.game('act', 'forceBite', 'largemouth', 4.2);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.55, dist: 36, x: 0.48, y: 0.44, heading: 1, stamina: 0.85, jump: 0, jumpWindup: 0, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(2);
      await t.game('act', 'animAt', 0); // the loop renders with dt 0, so only the frames below move the ripple clock
      await t.waitFrames(2);
      // render `secs` of fight at `hz` frames per second inside the page, and count the ripples it laid
      const ripplesOver = (hz, secs) => t.page.evaluate(([h, sec]) => {
        const g = window.__game, a = g.getState().gfx.spot.vfx.fightRipples, n = Math.round(h * sec);
        for (let i = 0; i < n; i++) g.act('renderDt', 1 / h);
        const v = g.getState().gfx.spot.vfx;
        return { n: v.fightRipples - a, period: v.fightRipPeriod, frames: n };
      }, [hz, secs]);
      // every frame here is a full 3D render, so the windows are short: 2.1 s at 30 and 60 fps (6 ripples), 0.7 s at 144 fps (2)
      const calm = { 30: await ripplesOver(30, 2.1), 60: await ripplesOver(60, 2.1), 144: await ripplesOver(144, 0.7) };
      for (const hz of [30, 60]) t.expect(calm[hz].n >= 5 && calm[hz].n <= 7, `holding fish: ${calm[hz].n} ripples in 2.1 s at ${hz} fps (6 at one per 0.35 s)`);
      t.expect(calm[144].n >= 1 && calm[144].n <= 3, `holding fish: ${calm[144].n} ripples in 0.7 s at 144 fps (2 at one per 0.35 s)`);
      t.expect(Math.abs(calm[30].n - calm[60].n) <= 1, `the ripple count does not depend on frame rate (${calm[30].n} at 30 fps, ${calm[60].n} at 60 fps over the same 2.1 s)`);
      t.equal(calm[60].period, 0.35, 'the holding ripple period is 0.35 s');
      await t.game('setState', { fish: { fight: { surge: 9 } } });
      const surge = { 30: await ripplesOver(30, 1.08), 60: await ripplesOver(60, 1.08) };
      for (const hz of [30, 60]) t.expect(surge[hz].n >= 5 && surge[hz].n <= 7, `surging fish: ${surge[hz].n} ripples in 1.08 s at ${hz} fps (6 at one per 0.18 s)`);
      t.equal(surge[60].period, 0.18, 'the surge ripple period is 0.18 s');
      // a stalled 250 ms frame lays at most 2 ripples, never a burst
      const stall = await ripplesOver(4, 0.25);
      t.expect(stall.n >= 1 && stall.n <= 2, `one 0.25 s frame lays ${stall.n} ripple(s)`);
      t.equal((await t.state()).fish.phase, 'fight', 'still fighting');
      await t.game('act', 'animAt', null);
      await t.game('resume');
    },
  },
  {
    name: 'W4-S3-04: the 3D map wake opens with sqrt(age) and its foam breaks up with smooth bilinear noise',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 45 });
      await ready3d(t);
      await t.game('pause');
      await t.game('act', 'animAt', 0);
      await t.waitFrames(2);
      // start the run and drive it in one synchronous page step: each pass ticks the run 1/30 s and renders one 1/30 s
      // frame, so the ribbon gets exactly one point per frame at a new boat position, whatever the machine's frame rate
      const wk = await t.page.evaluate(() => {
        const g = window.__game;
        if (!g.act('runTo', 'h-garvan')) return null;
        for (let i = 0; i < 55 && g.getState().day.run; i++) { g.step(2); g.act('renderDt', 1 / 30); }
        return g.getState().gfx.dbg.wake;
      });
      t.expect(!!wk && wk.pts.length >= 8, `the wake ribbon has live points (${wk && wk.pts.length})`);
      t.equal([wk.w0, wk.w1], [2.5, 11], 'the map wake runs from 2.5 m to 11 m half-width');
      const mid = wk.pts.filter(([age]) => age > 0.04 && age < 0.96);
      t.expect(mid.length >= 5, `enough ribbon points along the V (${mid.length})`);
      const err = Math.max(...mid.map(([age, hw]) => Math.abs((hw - wk.w0) / (wk.w1 - wk.w0) - Math.sqrt(age))));
      t.expect(err < 0.01, `every ribbon point opens by sqrt(age) of the full widening (worst error ${err.toFixed(4)})`);
      const early = mid.filter(([age]) => age < 0.3);
      if (early.length) t.expect(early.every(([age, hw]) => (hw - wk.w0) / (wk.w1 - wk.w0) > age + 0.15), `young wake is already wide behind the transom (${JSON.stringify(early.slice(0, 3))})`);
      t.equal(wk.noise, 'bilinear', 'wake foam uses smooth bilinear value noise, not one hash per floor() cell');
      varied(t, await t.shot('50f-w4-s3-04-wake', { wait: false }), 'boat run wake on the 3D map');
      await t.game('act', 'animAt', null);
      await t.game('resume');
      await t.game('act', 'finishAnim');
    },
  },
  {
    name: 'Champion foil measured on the results canvas: <= 64 pieces in the 4-colour Golden-Hour Pavilion palette, moving on full motion, pixel-static and corner-only under reduced motion (W5-S5-13)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, settings: { theme: 'light', motion: 'full' }, seed: 92 });
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [7, 7, 7, 7, 7]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      await waitFor(t, (q) => q.scene === 'results', 2000, 'Champion! results open');
      const won = (await t.state()).event.outcome;
      t.equal([won.champion, won.rank], [true, 1], 'the Champion! results screen is up');

      // The foil is the only thing that differs between the champion's frame and the same frozen frame with no win,
      // so a pixel diff of #cv isolates it. Snapshots stay in the page; animAt freezes the loop's dt at 0.
      const grab = async (key, ms, win = true) => {
        await t.game('act', 'animAt', ms);
        if (!win) await t.game('setState', { event: { outcome: { champion: false, rank: 2 } } });
        await t.game('act', 'renderDt', 0);
        await t.page.evaluate((k) => { const cv = document.getElementById('cv'); window['__w5s513_' + k] = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; }, key);
        if (!win) { await t.game('setState', { event: { outcome: { champion: won.champion, rank: won.rank } } }); await t.game('act', 'renderDt', 0); }
      };
      const differ = (a, b) => t.page.evaluate(([a, b]) => {
        const A = window['__w5s513_' + a], B = window['__w5s513_' + b]; let n = 0;
        for (let i = 0; i < A.length; i += 4) if (A[i] !== B[i] || A[i + 1] !== B[i + 1] || A[i + 2] !== B[i + 2]) n++;
        return n;
      }, [a, b]);
      // Connected foil pieces in the diff mask; each piece's colour is recovered from its interior pixels as
      // (shown - (1 - alpha) * background) / alpha and matched to the nearest Pavilion foil colour.
      const foil = (a, b, alpha) => t.page.evaluate(([a, b, alpha]) => {
        const cv = document.getElementById('cv'); const W = cv.width, H = cv.height;
        const k = W / cv.getBoundingClientRect().width, LW = W / k, LH = H / k;
        const A = window['__w5s513_' + a], B = window['__w5s513_' + b];
        const n = W * H, m = new Uint8Array(n);
        let maskPx = 0, outside = 0;
        const mx = Math.max(56, LW * 0.2), my = Math.max(68, LH * 0.22);
        for (let p = 0, i = 0; p < n; p++, i += 4) {
          if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) <= 24) continue;
          m[p] = 1; maskPx++;
          const x = (p % W) / k, y = Math.floor(p / W) / k;
          if (!((x <= 16 + mx || x >= LW - 16 - mx) && (y <= 16 + my || y >= LH - 16 - my))) outside++;
        }
        const PAL = [[212, 175, 55], [242, 165, 65], [246, 243, 236], [156, 122, 85]];
        const lab = new Int32Array(n), stack = [], pieces = [];
        let comps = 0;
        for (let p0 = 0; p0 < n; p0++) {
          if (!m[p0] || lab[p0]) continue;
          comps++; lab[p0] = comps; stack.push(p0);
          let ni = 0; const c = [0, 0, 0];
          while (stack.length) {
            const p = stack.pop(); const x = p % W, y = (p - x) / W;
            let interior = true;
            for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) {
              if (q < 0 || !m[q]) { interior = false; continue; }
              if (!lab[q]) { lab[q] = comps; stack.push(q); }
            }
            if (interior) { const i = p * 4; for (let ch = 0; ch < 3; ch++) c[ch] += (A[i + ch] - (1 - alpha) * B[i + ch]) / alpha; ni++; }
          }
          if (ni < 3) continue;
          const col = c.map((v) => v / ni);
          let best = -1, bd = 1e9;
          PAL.forEach((pc, j) => { const d = Math.hypot(col[0] - pc[0], col[1] - pc[1], col[2] - pc[2]); if (d < bd) { bd = d; best = j; } });
          pieces.push({ best, d: Math.round(bd), col: col.map(Math.round) });
        }
        const on = pieces.filter((q) => q.d <= 40);
        const perPal = PAL.map((_, j) => on.filter((q) => q.best === j).length);
        const off = pieces.filter((q) => q.d > 40).sort((x, y) => y.d - x.d).slice(0, 3);
        return { maskPx, comps, measured: pieces.length, onPalette: on.length, perPal, off, outside };
      }, [a, b, alpha]);

      // full motion, 750 ms in (flutter): alpha 0.94
      await grab('base', 750, false);
      await grab('f750', 750);
      await grab('f1250', 1250);
      const fm = await foil('f750', 'base', 0.94);
      t.expect(fm.comps >= 32 && fm.comps <= 64, `full motion: ${fm.comps} foil pieces on the canvas (<= 64, never the old 110)`);
      t.expect(fm.measured >= 24 && fm.onPalette / fm.measured >= 0.85, `full motion: ${fm.onPalette}/${fm.measured} measured pieces match a Pavilion foil colour within 40 (off: ${JSON.stringify(fm.off)})`);
      t.expect(fm.perPal.every((v) => v >= 2), `full motion: all four foil colours show (#D4AF37/#F2A541/#F6F3EC/#9C7A55 pieces ${fm.perPal.join('/')})`);
      const moved = await differ('f750', 'f1250');
      t.expect(moved > fm.maskPx * 0.5, `full motion: the foil flutters between 750 and 1250 ms (${moved} px changed, foil covers ${fm.maskPx} px)`);
      await t.shot('46f-w5-s5-13-foil-measured', { wait: false });

      // reduced motion: static corner accents, alpha 0.82
      await t.game('setState', { settings: { motion: 'reduced' } });
      t.equal((await t.state()).ui.reduced, true, 'reduced motion active');
      await grab('rbase', 120, false);
      await grab('r120', 120);
      await grab('r900', 900);
      const rm = await foil('r120', 'rbase', 0.82);
      const still = await differ('r120', 'r900');
      t.equal(still, 0, 'reduced: the foil frame at 120 ms and at 900 ms is pixel-identical');
      t.equal(rm.outside, 0, `reduced: every foil pixel sits in the four corner frames (${rm.maskPx} px)`);
      t.expect(rm.comps >= 32 && rm.comps <= 64, `reduced: ${rm.comps} corner pieces (<= 64)`);
      t.expect(rm.measured >= 24 && rm.onPalette / rm.measured >= 0.85 && rm.perPal.every((v) => v >= 2), `reduced: ${rm.onPalette}/${rm.measured} pieces on the Pavilion palette, per colour ${rm.perPal.join('/')} (off: ${JSON.stringify(rm.off)})`);
      t.log(`full: ${fm.comps} pieces, ${fm.onPalette}/${fm.measured} on palette ${fm.perPal.join('/')}, ${fm.maskPx} px, moved ${moved} px; reduced: ${rm.comps} pieces, ${rm.onPalette}/${rm.measured} on palette ${rm.perPal.join('/')}, ${rm.maskPx} px, outside corners ${rm.outside}, 120->900 ms changed ${still} px`);
      await t.shot('46g-w5-s5-13-foil-reduced-measured', { wait: false });
      await t.page.evaluate(() => { for (const k of Object.keys(window)) if (k.startsWith('__w5s513_')) delete window[k]; });
      await t.game('act', 'animAt', null);
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: 'W3-S5-04: pack-assets fails fast (missing art.json source, 380 KB models / 4.8 MB total budgets) and the shipped GLBs keep the Neutral Vertex AO + Separate Bark/Canopy contract LOOK.riprap is calibrated to',
    node: true,
    async run(t) {
      const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
      const { execFileSync } = await import('node:child_process'); const { fileURLToPath } = await import('node:url');
      const ROOT = fileURLToPath(new URL('..', import.meta.url)); const tool = path.join(ROOT, 'tools/pack-assets.mjs');
      const { LOOK } = await import('../src/js/gfx/sky.js');
      const run = (args) => { try { return { code: 0, out: execFileSync(process.execPath, [tool, ...args], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }), err: '' }; } catch (e) { return { code: e.status ?? 1, out: String(e.stdout || ''), err: String(e.stderr || '') }; } };
      // 1. the shipped packs, measured on disk, and the tool's own --check agree with the budgets
      const packs = fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => /^pack-.*\.js$/.test(f));
      const sizes = Object.fromEntries(packs.map((f) => [f, fs.statSync(path.join(ROOT, 'assets', f)).size]));
      const total = Object.values(sizes).reduce((a, b) => a + b, 0);
      t.expect(sizes['pack-models.js'] > 0 && sizes['pack-models.js'] <= 380 * 1024, `assets/pack-models.js is ${(sizes['pack-models.js'] / 1024).toFixed(1)} KB (<= 380 KB)`);
      t.expect(total <= 4.8 * 1024 * 1024, `all asset packs total ${(total / 1048576).toFixed(2)} MB (<= 4.8 MB)`);
      const ok = run(['--check']);
      t.expect(ok.code === 0 && /^ok:/m.test(ok.out), `pack-assets --check passes on the shipped packs (exit ${ok.code}: ${(ok.out + ok.err).trim().slice(0, 160)})`);
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-w3s504-'));
      try {
        // 2. a missing art.json source exits 1 (hermetic: a temp art.json naming a GLB that does not exist)
        const art = path.join(tmp, 'art.json');
        fs.writeFileSync(art, JSON.stringify({ items: [], models: [{ name: 'nope', src: 'blender/export/__w3s504_missing__.glb', pack: 'models' }] }));
        for (const args of [['--check', '--art', art], ['--art', art, '--out-dir', path.join(tmp, 'out')]]) {
          const r = run(args);
          t.expect(r.code === 1 && /missing art\.json source/i.test(r.err) && /__w3s504_missing__\.glb/.test(r.err), `pack-assets ${args[0]} exits 1 naming the missing source (exit ${r.code}: ${r.err.trim().slice(0, 120)})`);
        }
        t.expect(!fs.existsSync(path.join(tmp, 'out', 'pack-models.js')), 'nothing is written when a source is missing');
        // 3. over-budget packs exit 1: a 381 KB pack-models.js, then a 4.89 MB total
        const over = path.join(tmp, 'over'); fs.mkdirSync(over);
        fs.writeFileSync(path.join(over, 'pack-models.js'), Buffer.alloc(381 * 1024, 32));
        let r = run(['--check', '--out-dir', over]);
        t.expect(r.code === 1 && /pack-models\.js 381\.0 KB exceeds 380 KB/.test(r.err), `a 381 KB pack-models.js fails --check (exit ${r.code}: ${r.err.trim()})`);
        fs.writeFileSync(path.join(over, 'pack-models.js'), Buffer.alloc(300 * 1024, 32));
        fs.writeFileSync(path.join(over, 'pack-big.js'), Buffer.alloc(Math.round(4.6 * 1048576), 32));
        r = run(['--check', '--out-dir', over]);
        t.expect(r.code === 1 && /total asset packs 4\.89 MB exceeds 4\.8 MB/.test(r.err), `4.89 MB of packs fails --check (exit ${r.code}: ${r.err.trim()})`);
        fs.rmSync(path.join(over, 'pack-big.js'));
        r = run(['--check', '--out-dir', over]);
        t.equal(r.code, 0, 'the same folder passes once it is back under both budgets');
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

      // 4. the shipped GLBs, decoded from assets/pack-models.js: bark and canopy are separate materials named as modelpack.js expects
      const mp = fs.readFileSync(path.join(ROOT, 'src/js/gfx/modelpack.js'), 'utf8');
      const reSrc = (mp.match(/const isCanopy = \/([^/]+)\/i\.test\(mName\)/) || [])[1];
      t.expect(!!reSrc, `modelpack.js canopy-mask regex found (${reSrc})`);
      const canopyRe = new RegExp(reSrc || '^$', 'i');
      const W = { __FISH_ASSETS: [] }; new Function('window', fs.readFileSync(path.join(ROOT, 'assets/pack-models.js'), 'utf8'))(W);
      const toS = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
      const glb = (name) => {
        const a = W.__FISH_ASSETS.find((x) => x.name === name); if (!a) return null;
        const b = Buffer.from(a.b64, 'base64'); const jl = b.readUInt32LE(12); const J = JSON.parse(b.subarray(20, 20 + jl).toString('utf8')); const bin = 20 + jl + 8;
        const mats = (J.materials || []).map((m) => m.name); const prims = [];
        for (const me of J.meshes) for (const p of me.primitives) {
          const ci = p.attributes.COLOR_0; let mean = null, n = 0;
          if (ci != null) {
            const acc = J.accessors[ci], bv = J.bufferViews[acc.bufferView]; const cs = acc.componentType === 5126 ? 4 : acc.componentType === 5123 ? 2 : 1;
            const comps = acc.type === 'VEC4' ? 4 : 3; const stride = bv.byteStride || comps * cs; const off = bin + (bv.byteOffset || 0) + (acc.byteOffset || 0);
            const rd = (o) => (cs === 4 ? b.readFloatLE(o) : cs === 2 ? b.readUInt16LE(o) / 65535 : b.readUInt8(o) / 255);
            mean = [0, 0, 0]; n = acc.count;
            for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] += toS(rd(off + i * stride + c * cs)) / n;
          }
          prims.push({ mesh: me.name, mat: mats[p.material], mean, n });
        }
        return { mats, prims };
      };
      const summary = {};
      for (const tree of ['pine', 'oak', 'oak_bare', 'cedar']) {
        const g = glb(tree);
        t.expect(!!g, `${tree}.glb is in pack-models.js`); if (!g) continue;
        const stray = g.mats.filter((m) => m !== 'bark' && !canopyRe.test(m));
        t.equal(stray, [], `${tree}.glb materials are 'bark' or canopy (${g.mats.join(', ')})`);
        const bark = g.prims.filter((p) => p.mat === 'bark' && p.mean), canopy = g.prims.filter((p) => canopyRe.test(p.mat || ''));
        t.expect(bark.length >= 1, `${tree}.glb has a vertex-coloured 'bark' primitive`);
        if (tree !== 'oak_bare') t.expect(canopy.length >= 1 && canopy.every((p) => p.mat !== 'bark'), `${tree}.glb keeps its canopy in a separate material (${canopy.map((p) => p.mat).join(', ')})`);
        for (const p of bark) {
          const [R, G, B] = p.mean;
          t.expect(R > G && G > B && R - B >= 0.05 && R <= 0.50 && B >= 0.15, `${tree} bark vertex colour is a neutral brown, not green (mean sRGB ${p.mean.map((v) => v.toFixed(3)).join('/')})`);
        }
        summary[tree] = { mats: g.mats, bark: bark.map((p) => p.mean.map((v) => +v.toFixed(3))), canopy: canopy.filter((p) => p.mean).map((p) => p.mean.map((v) => +v.toFixed(3))) };
      }
      // the oak crown is baked light and nearly neutral, because the game tints it per season
      const oakLeaf = summary.oak && summary.oak.canopy[0];
      t.expect(!!oakLeaf && Math.max(...oakLeaf) - Math.min(...oakLeaf) <= 0.15 && oakLeaf[1] >= 0.45, `oak 'leaves' bake a light near-neutral grey-green for the seasonal tint (${oakLeaf && oakLeaf.join('/')})`);
      // 5. rocks: the measured vertex-colour mean is the one LOOK.riprap.rockVtxMean records, so the instance tints land at sRGB 0.38-0.54
      const rock = glb('rock');
      const rp = rock ? rock.prims.filter((p) => p.mean) : [];
      t.expect(!!rock && rock.mats.length === 1 && rp.length === 3, `rock.glb: one 'rock' material on rock0..2 (${rock && rock.mats.join(', ')})`);
      const nAll = rp.reduce((a, p) => a + p.n, 0); const gMean = rp.reduce((a, p) => a + p.mean[1] * p.n, 0) / Math.max(1, nAll);
      t.expect(Math.abs(gMean - LOOK.riprap.rockVtxMean) <= 0.02, `rock.glb green-channel mean ${gMean.toFixed(3)} sRGB matches LOOK.riprap.rockVtxMean ${LOOK.riprap.rockVtxMean} (+-0.02)`);
      const fin = LOOK.riprap.rockInst.map((v) => v * gMean);
      t.expect(fin[0] >= 0.37 && fin[1] <= 0.55, `LOOK.riprap.rockInst x measured rock mean lands at sRGB ${fin.map((v) => v.toFixed(3)).join('-')} (0.38-0.54 target)`);
      const cpy = fs.readFileSync(path.join(ROOT, 'art-src/blender/scripts/common.py'), 'utf8');
      t.expect(/Neutral Vertex AO \+ Separate Bark\/Canopy contract/.test(cpy) && /leaf\|leaves\|needle\|foliage/.test(cpy), 'art-src/blender/scripts/common.py documents the contract and the canopy material names');
      t.log(`packs ${JSON.stringify(sizes)}; trees ${JSON.stringify(summary)}; rock G mean ${gMean.toFixed(4)}`);
    },
  },
  {
    name: 'W3-S5-04: one LOOK table in sky.js drives the map and spot FogExp2, the water caps and the riprap tints (measured after live LOOK edits)',
    async run(t) {
      const look = (k, v) => (v === undefined ? t.game('act', 'look', k) : t.game('act', 'look', k, v));
      const frame = async () => { await t.game('act', 'renderDt', 0); return t.state(); };
      // 1. map haze: LOOK.fog.map x lt.fogDensity (clear May morning: fogDensity 1)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained', wind: 6 } });
      await ready3d(t);
      t.equal(await look('fog.spot'), 0.00045, 'LOOK.fog.spot reads back through the test hook');
      let s = await frame();
      const m0 = s.gfx.dbg && s.gfx.dbg.fogD;
      t.expect(m0 > 0 && Math.abs(m0 - 0.00006) < 1e-9 && s.gfx.dbg.waterFogD === m0, `3D map terrain and water fog 0.00006 (${m0}, ${s.gfx.dbg && s.gfx.dbg.waterFogD})`);
      const oldMap = await look('fog.map', 0.00012);
      s = await frame();
      t.expect(Math.abs(s.gfx.dbg.fogD / m0 - 2) < 1e-3 && s.gfx.dbg.waterFogD === s.gfx.dbg.fogD, `doubling LOOK.fog.map doubles the map's measured fog uniforms (${s.gfx.dbg.fogD})`);
      await look('fog.map', oldMap);
      // 2. the spot: FogExp2 and the water's reflection caps
      await fishAt(t, 'h-docks');
      await t.waitFrames(3);
      s = await frame();
      const sp0 = s.gfx.spot;
      t.expect(sp0.fog.active && Math.abs(sp0.fog.density - 0.00045) < 1e-6, `spot FogExp2 density 0.00045 on a clear May morning (${sp0.fog.density})`);
      t.expect(Math.abs(sp0.waterCfg.fresCap - 0.52) < 1e-9 && Math.abs(sp0.waterCfg.reflTint - 0.26) < 1e-9 && sp0.waterCfg.reflMix >= 0.26 && sp0.waterCfg.reflMix <= 0.32, `stained water: Fresnel cap 0.52, tint 0.26, reflection mix 0.26-0.32 at wind 6 (${JSON.stringify(sp0.waterCfg)})`);
      const old = {
        fog: await look('fog.spot', 0.0009),
        fres: await look('water.fresCap', 0.40),
        tint: await look('water.reflTint', 0.22),
        mix: await look('water.reflMix.stained', [0.30, 0.03, 0.20, 0.25]),
      };
      s = await frame();
      let sp = s.gfx.spot;
      t.expect(Math.abs(sp.fog.density / sp0.fog.density - 2) < 0.01, `doubling LOOK.fog.spot doubles the live scene.fog density (${sp0.fog.density} -> ${sp.fog.density})`);
      t.expect(Math.abs(sp.waterCfg.fresCap - 0.40) < 1e-9 && Math.abs(sp.waterCfg.reflTint - 0.22) < 1e-9, `LOOK.water caps reach the live water uniforms (fresCap ${sp.waterCfg.fresCap}, reflTint ${sp.waterCfg.reflTint})`);
      t.expect(Math.abs(sp.waterCfg.reflMix - 0.25) < 0.001, `a 0.25 LOOK reflMix ceiling clamps the live stained mix (${sp0.waterCfg.reflMix} -> ${sp.waterCfg.reflMix})`);
      await look('fog.spot', old.fog); await look('water.fresCap', old.fres); await look('water.reflTint', old.tint); await look('water.reflMix.stained', old.mix);
      s = await frame();
      sp = s.gfx.spot;
      t.expect(Math.abs(sp.fog.density - sp0.fog.density) < 1e-9 && sp.waterCfg.fresCap === sp0.waterCfg.fresCap && sp.waterCfg.reflMix === sp0.waterCfg.reflMix, 'restoring LOOK restores the live fog and water values');
      // 3. riprap: the rock instance tints come from LOOK.riprap at build time (measured on the GPU instance buffers)
      const oldInst = await look('riprap.rockInst', [0.70, 0.74]); const oldFb = await look('riprap.rockInstFallback', [0.70, 0.74]);
      await quick(t, { lake: 'ouachita', month: 1, hour: 11 * 60, weather: { sky: 'rain' } });
      await ready3d(t);
      await fishAt(t, 'o-dam');
      await t.waitFrames(3);
      s = await frame();
      const rq = s.gfx.spot.riprap.instanceMeasuredSrgb;
      t.expect(!!rq && rq.n >= 200 && rq.range[0] >= 0.699 && rq.range[1] <= 0.741, `a 0.70-0.74 LOOK.riprap tint narrows the measured Blakely riprap instance colours (${JSON.stringify(rq)})`);
      await look('riprap.rockInst', oldInst); await look('riprap.rockInstFallback', oldFb);
      await quick(t, { lake: 'degray', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'd-dam');
      await t.waitFrames(3);
      s = await frame();
      const rr = s.gfx.spot.riprap; const rd = rr.instanceMeasuredSrgb; const want = rr.hasGlbRocks ? oldInst : oldFb;
      t.expect(!!rd && rd.n >= 200 && rd.range[0] >= want[0] - 0.001 && rd.range[1] <= want[1] + 0.001 && rd.range[1] - rd.range[0] >= 0.75 * (want[1] - want[0]), `restored LOOK.riprap: DeGray riprap instance colours span ${JSON.stringify(rd && rd.range)} inside ${JSON.stringify(want)}`);
      t.expect(rr.hasGlbRocks ? rr.finalRangeSrgb[0] >= 0.37 && rr.finalRangeSrgb[1] <= 0.55 : true, `final boulder albedo ${JSON.stringify(rr.finalRangeSrgb)} inside sRGB 0.38-0.54`);
      t.log(`map fog ${m0}; spot fog ${sp0.fog.density}; water ${JSON.stringify(sp0.waterCfg)}; narrowed ${JSON.stringify(rq)}; restored ${JSON.stringify(rd)} glb=${rr.hasGlbRocks}`);
    },
  },
  {
    name: 'Underwater inset keeps s.line tethered on screen to the lure nose and the fish mouth, measured in inset pixels (W6-S1-03)',
    url: 'index.html?q=high',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await ready3d(t);
      await fishAt(t, 'h-docks');
      // One synchronous read: the inset's measured line (spot3d measureUwLine) and the WebGL pixels of that same frame.
      // Each probe point on the projected run (8-26% of the inset's short side from the line's end) is scored by the
      // brightest neutral pixel within +-2 px; its control is the dimmer of two points 10 px to either side of the run
      // (inside the inset), so a pale fog, bubble or fish field cannot pass for the line.
      const probe = () => t.page.evaluate(() => {
        const s = window.__game.getState();
        const uw = s.gfx.spot && s.gfx.spot.uw; const rect = window.__game.act('layout').underwater;
        if (!uw || !uw.line || !rect) return { uw, rect, line: uw && uw.line };
        const gl = document.getElementById('gl'); const k = gl.width / window.innerWidth;
        const c = document.createElement('canvas'); c.width = gl.width; c.height = gl.height;
        const cx = c.getContext('2d'); cx.drawImage(gl, 0, 0);
        const L = uw.line;
        const score = (x, y) => {
          const r = Math.max(2, Math.round(2 * k));
          const X = Math.round((rect.x + x) * k), Y = Math.round((rect.y + y) * k);
          const d = cx.getImageData(X - r, Y - r, r * 2 + 1, r * 2 + 1).data; let best = 0;
          for (let i = 0; i < d.length; i += 4) {
            const R = d[i], G = d[i + 1], B = d[i + 2];
            const luma = 0.2126 * R + 0.7152 * G + 0.0722 * B, chroma = Math.max(R, G, B) - Math.min(R, G, B);
            if (chroma <= 60 && luma > best) best = luma;
          }
          return Math.round(best);
        };
        const inInset = (x, y) => x >= 3 && x <= rect.w - 3 && y >= 3 && y <= rect.h - 3;
        const on = L.samples.map(([x, y]) => score(x, y));
        const off = L.samples.map(([x, y, dx, dy]) => {
          const sides = [[x - dy * 10, y + dx * 10], [x + dy * 10, y - dx * 10]].filter(([a, b]) => inInset(a, b));
          return sides.length ? Math.min(...sides.map(([a, b]) => score(a, b))) : 255;
        });
        return { rect, line: L, on, off };
      });
      const check = (r, label, anchorName) => {
        const L = r.line;
        t.expect(!!L, `${label}: renderUnderwater() measured a drawn s.line inside the inset (${JSON.stringify(r.line)})`);
        if (!L) return;
        t.log(`${label}: inset ${r.rect.w}x${r.rect.h} end=${JSON.stringify(L.endPx)} anchor=${JSON.stringify(L.anchorPx)} gap=${L.gapPx}px run=${L.runPx}px samples=${JSON.stringify(L.samples)} on=${JSON.stringify(r.on)} off=${JSON.stringify(r.off)}`);
        t.expect(L.endInInset, `${label}: the line's end projects inside the ${r.rect.w}x${r.rect.h} inset (${JSON.stringify(L.endPx)})`);
        t.expect(L.gapPx != null && L.gapPx <= 2, `${label}: the line ends on the ${anchorName} in the inset view (gap ${L.gapPx} px)`);
        t.expect(L.runPx >= Math.min(r.rect.w, r.rect.h) * 0.12, `${label}: an unbroken run of line leaves the ${anchorName} inside the inset (${L.runPx} px, need >= 12% of the short side)`);
        const lit = r.on.filter((v) => v >= 150).length;
        const stands = r.on.filter((v, i) => v - r.off[i] >= 40).length;
        t.expect(r.on.length >= 4 && lit >= Math.ceil(r.on.length * 2 / 3), `${label}: the drawn pixels on the run next to the ${anchorName} are the pale line (${lit}/${r.on.length} probes >= luma 150: ${JSON.stringify(r.on)})`);
        t.expect(stands >= Math.ceil(r.on.length * 2 / 3), `${label}: the line stands out from the water 10 px beside it (${stands}/${r.on.length} probes >= 40 luma brighter: on ${JSON.stringify(r.on)} vs off ${JSON.stringify(r.off)})`);
      };

      // 1. Retrieve: the inset frames the lure and the line runs down into its nose eyelet.
      await castTo(t, 0.48, 0.35);
      await t.game('act', 'reel', true);
      await waitFor(t, (q) => q.gfx.spot && q.gfx.spot.uw && q.gfx.spot.uw.line, 5000, 'retrieve inset with a measured line');
      await t.game('pause');
      await t.waitFrames(3);
      check(await probe(), 'retrieve', 'lure nose');
      await t.shot('w6-s1-03-uw-line-retrieve', { wait: false });
      await t.game('resume');

      // 2. Fight: a hooked fish below the surface; the line ties to its mouth socket, not to empty water.
      await t.game('act', 'forceBite', 'largemouth', 3.2);
      await t.game('act', 'setHook');
      await t.game('pause');
      await t.game('setState', { fish: { fight: { tension: 0.5, dist: 34, x: 0.47, y: 0.38, heading: 1, surge: 0, jump: 0, jumpWindup: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('step', 1);
      await waitFor(t, (q) => q.fish.phase === 'fight' && q.gfx.spot && q.gfx.spot.uw && q.gfx.spot.uw.line, 5000, 'fight inset with a measured line');
      // The 3D fish turns onto its heading at its archetype's yaw rate (35 ms-capped steps), so wait for the pose, not
      // for time: draw single paused frames until the measured mouth stops moving in the inset (3 reads within 0.5 px).
      let lastEnd = null, still = 0;
      for (let i = 0; i < 120 && still < 3; i++) {
        await t.game('step', 0);
        await t.waitFrames(2);
        const q = await t.state(); const e = q.gfx.spot && q.gfx.spot.uw && q.gfx.spot.uw.line && q.gfx.spot.uw.line.endPx;
        still = e && lastEnd && Math.hypot(e[0] - lastEnd[0], e[1] - lastEnd[1]) <= 0.5 ? still + 1 : 0;
        lastEnd = e;
      }
      t.expect(still >= 3, `fight: the hooked fish settles on its heading in the inset (mouth at ${JSON.stringify(lastEnd)})`);
      check(await probe(), 'fight', 'fish mouth');
      await t.shot('w6-s1-03-uw-line-fight', { wait: false });
      await t.game('resume');
    },
  },
];
