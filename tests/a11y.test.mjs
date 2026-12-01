// Keyboard-only day, contrast, reduced motion, large text, touch targets, storage (AC38–AC43).
import { quick, fishAt, castTo, hookFish, catchFish, waitFor, assetsReady } from './helpers.mjs';

// Solitaire's contrastReport (games/solitaire/tests/screens.test.mjs), adapted.
async function contrastReport(t, selectors) {
  return t.page.evaluate((sels) => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map((x) => parseFloat(x)); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.75) return c; } return { r: 14, g: 34, b: 51, a: 1 }; };
    const out = [];
    for (const s of sels) for (const el of document.querySelectorAll(s)) {
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      if (!r.width || cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[hidden]') || !el.textContent.trim() || el.disabled) continue;
      const fg = parse(cs.color), bg = bgOf(el); if (!fg || !bg) continue;
      const a = lum(fg), b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      out.push({ s, text: el.textContent.trim().slice(0, 24), ratio: +ratio.toFixed(2) });
    }
    return out;
  }, selectors);
}
const TEXT = ['.btn', '.chip', '.seg', 'p', 'h2', 'h3', 'li', 'td', 'th', 'small', 'b', '.hud-item b', '.hud-item small', '#status', '#card p', 'legend', '.money', '.lakename', 'caption', '.neon', '.neon-sub'];

async function touchTargets(t) {
  return t.page.evaluate(() => [...document.querySelectorAll('button, input, [role=tab]')].filter((el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width && r.height && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]') && r.bottom > 0 && r.top < innerHeight;
  }).map((el) => { const r = el.getBoundingClientRect(); return { id: el.id || el.dataset.act || el.className, w: Math.round(r.width), h: Math.round(r.height) }; }).filter((b) => b.w < 44 || b.h < 44));
}

// CSS `transform` overrides an SVG element's transform attribute, so a blanket reduced-motion `transform:none`
// stacked every weigh-in 7-seg digit at x=0 and dropped the HUD weather-icon offset (W5-S4-04 follow-up).
async function reducedSvgGeometry(t, label) {
  const hud = await t.page.evaluate(() => {
    const g = document.querySelector('#hud-wx svg g[transform]');
    return g ? { attr: g.getAttribute('transform'), css: getComputedStyle(g).transform } : null;
  });
  t.expect(!!hud && hud.css !== 'none', `${label}: partly-cloudy HUD icon keeps its SVG offset transform (${JSON.stringify(hud)})`);
  await fishAt(t, 'h-docks');
  await catchFish(t, 'largemouth', 3.5);
  await t.game('act', 'endDay');
  await t.game('act', 'finishAnim');
  await waitFor(t, (q) => q.scene === 'weighin' && q.ui.wi && q.ui.wi.done, 5000, 'weigh-in board settled');
  const seg = await t.page.evaluate(() => {
    const svg = document.querySelector('#scene-weighin svg.seg7');
    if (!svg) return null;
    const gs = [...svg.querySelectorAll('g[data-slot]')];
    return { xs: gs.map((g) => Math.round(g.getBoundingClientRect().x * 10) / 10), css: gs.map((g) => getComputedStyle(g).transform) };
  });
  const n = seg ? seg.xs.length : 0;
  const ascending = !!seg && seg.xs.every((x, i) => i === 0 || x > seg.xs[i - 1] + 5);
  t.expect(n >= 2 && ascending, `${label}: weigh-in 7-seg digit slots sit side by side at distinct x (${JSON.stringify(seg && seg.xs)})`);
  t.expect(!!seg && seg.css.every((c) => c !== 'none'), `${label}: every 7-seg slot keeps its translate+skew transform (${JSON.stringify(seg && seg.css)})`);
  await t.shot(label.startsWith('OS') ? '40e-os-reduced-weighin-seg7' : '40d-reduced-weighin-seg7', { wait: false });
}

// Follow the newest 2D ripple of one style (fishHud.ripples) until it has aged minT seconds; waits on frames, not time.
async function rippleTrack(t, style, minT) {
  let first = null;
  for (let i = 0; i < 240; i++) {
    const rs = (((await t.game('act', 'layout')).fishHud || {}).ripples || []).filter((r) => r.style === style);
    const r = rs.length ? rs.reduce((x, y) => (y.t < x.t ? y : x)) : null;
    if (r && !first) first = r;
    if (r && first && r.t >= minT) return [first, r];
    await t.waitFrames(1);
  }
  return [first, null];
}
async function waitRipplesGone(t, style) {
  for (let i = 0; i < 240; i++) {
    const rs = (((await t.game('act', 'layout')).fishHud || {}).ripples || []).filter((r) => r.style === style);
    if (!rs.length) return;
    await t.waitFrames(1);
  }
  t.fail(`${style} ripples never faded out`);
}

export const tests = [
  {
    name: 'keyboard-only day',
    viewports: ['desktop'],
    async run(t) {
      const tabTo = async (pred, label) => { for (let i = 0; i < 40; i++) { if (await t.page.evaluate(pred)) return true; await t.page.keyboard.press('Tab'); } t.fail('could not Tab to ' + label); return false; };
      await t.seed(12);
      await tabTo(() => document.activeElement && document.activeElement.dataset.mode === 'quick', 'Quick Tournament');
      await t.page.keyboard.press('Enter');
      t.equal((await t.state()).scene, 'setup', 'setup by keyboard');
      await tabTo(() => document.activeElement && document.activeElement.dataset.act === 'startSetup', 'Go fishing');
      await t.page.keyboard.press('Enter');
      t.equal((await t.state()).scene, 'briefing', 'briefing by keyboard');
      await t.page.keyboard.press('Enter'); // Launch has focus
      t.equal((await t.state()).scene, 'map', 'launched by keyboard');
      await t.page.focus('#cv');
      for (let i = 0; i < 25; i++) { const s = await t.state(); if (s.ui.card && !s.ui.card.startsWith('lm:') && s.ui.card !== 'ramp') break; await t.page.keyboard.press('ArrowRight'); }
      let s = await t.state();
      const target = s.ui.card;
      await t.page.keyboard.press('Enter');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'runTo', 'Enter on map #cv moves focus to #card primary CTA (Run here)');
      await t.page.keyboard.press('Enter');
      await t.game('act', 'finishAnim');
      s = await t.state();
      t.equal(s.day.boat.at, target, 'ran to the spot by keyboard');
      await t.page.focus('#cv');
      for (let i = 0; i < 25; i++) { s = await t.state(); if (s.ui.card === target) break; await t.page.keyboard.press('ArrowRight'); }
      await t.page.keyboard.press('Enter');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'fishHere', 'Enter on map #cv moves focus to #card primary CTA (Fish here)');
      await t.page.keyboard.press('Enter');
      t.equal((await t.state()).scene, 'fish', 'fishing by keyboard');
      await t.page.focus('#cv');
      await t.page.keyboard.press('ArrowUp');
      await t.page.keyboard.down(' '); await t.page.waitForTimeout(540); await t.page.keyboard.up(' ');
      await waitFor(t, (q) => q.fish.phase === 'retrieve', 3000, 'lure down');
      await t.game('act', 'forceBite', 'largemouth', 2.5);
      await t.page.keyboard.press('Enter');
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'Enter sets the hook');
      await t.page.keyboard.down(' '); await t.page.keyboard.down('ArrowLeft'); await t.page.waitForTimeout(300); await t.page.keyboard.up('ArrowLeft'); await t.page.keyboard.up(' ');
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card');
      await t.shot('38-keyboard');
      await t.page.keyboard.press('Enter'); // Keep has focus
      s = await t.state();
      t.equal(s.day.livewell.length, 1, 'kept by keyboard');
      await t.page.keyboard.press('Escape'); // leave spot
      t.equal((await t.state()).scene, 'map', 'Esc returns to the map');
      await t.page.keyboard.press('Escape'); // pause menu
      t.equal((await t.state()).ui.modal, 'pause', 'Esc opens the pause menu');
      await tabTo(() => document.activeElement && document.activeElement.dataset.act === 'endDay', 'Head in');
      await t.page.keyboard.press('Enter');
      await t.game('act', 'finishAnim');
      t.equal((await t.state()).scene, 'weighin', 'weigh-in by keyboard');
      await t.page.keyboard.press('Enter');
      t.equal((await t.state()).scene, 'results', 'results by keyboard');
    },
  },
  {
    name: 'contrast light and dark',
    async run(t) {
      for (const scheme of ['light', 'dark']) {
        await t.game('setState', { settings: { theme: scheme } });
        const check = async (label) => { const bad = (await contrastReport(t, TEXT)).filter((r) => r.ratio < 4.5); t.equal(bad, [], `${scheme} ${label}: text contrast ≥ 4.5`); };
        await t.game('scene', 'title'); await check('title');
        await t.game('scene', 'campaign'); await check('campaign');
        await quick(t, { lake: 'hamilton', month: 5, start: false, settings: { theme: scheme } }); await check('briefing');
        await t.game('act', 'start'); await t.game('act', 'select', 'h-garvan'); await check('map card');
        if (scheme === 'dark') await t.shot('39-dark-map');
        await fishAt(t, 'h-garvan'); await check('fishing');
        await castTo(t, 0.5, 0.4);
        if (scheme === 'dark') await t.shot('39b-dark-fish');
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim'); await check('weigh-in');
        await t.page.locator('[data-act="finish"]').click(); await check('results');
        for (const sc of ['journal', 'help', 'settings', 'shop']) { await t.game('scene', sc); await check(sc); }
      }
    },
  },
  {
    name: 'reduced motion',
    reducedMotion: true,
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      let s = await t.state();
      t.equal(s.ui.reduced, true, 'reduced motion from the system');
      await t.game('act', 'runTo', 'h-channel');
      await waitFor(t, (q) => !q.day.run, 1500, 'reduced-motion run finishes fast');
      await fishAt(t, 'h-channel');
      await catchFish(t, 'largemouth', 2);
      await t.game('act', 'endDay');
      s = await t.state();
      t.equal(s.ui.wi.done, true, 'weigh-in reveal is instant');
      await t.game('act', 'runTo', 'x').catch(() => {});
      await t.shot('40-reduced');
    },
  },
  {
    name: 'reduced-motion 3D cast',
    reducedMotion: true,
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      let s = await t.state();
      t.equal(s.ui.reduced, true, 'reduced motion active from system');
      t.equal(s.gfx.mode, '3d', '3D spot renderer active');
      await fishAt(t, 'h-docks');
      s = await waitFor(t, (q) => q.gfx && q.gfx.spot != null, 5000, '3D spot initialized');
      const env0 = s.gfx.spot.envTime;
      const anim0 = s.gfx.spot.animTime;
      const norm0 = s.gfx.spot.rodNormals;
      s = await waitFor(t, (q) => q.gfx.spot.animTime >= anim0 + 0.1, 4000, 'animTime advances in reduced motion');
      t.equal(s.gfx.spot.envTime, env0, 'envTime stays frozen in reduced motion');
      t.expect(s.gfx.spot.animTime > anim0, 'animTime advances while reduced motion is active');
      t.expect(s.gfx.spot.rodNormals > norm0, 'rod normals update deterministically via animTime in reduced motion');
      // cast in reduced motion: no ballistic spray ghosts, short splash collar appears then fades, isIdle stays true
      await t.game('act', 'animAt', 0);
      await castTo(t, 0.5, 0.38);
      s = await t.state();
      t.equal(s.gfx.spot.sprayActive, 0, 'cast splashdown spawns zero ballistic spray particles in reduced motion');
      t.equal(s.gfx.spot.sprayBusy, false, 'spot spray is not busy after reduced-motion cast');
      t.expect(s.gfx.spot.activeRipples >= 1, 'short fading splash collar is recorded on reduced-motion cast');
      await t.game('act', 'animAt', null);
      t.equal(await t.game('isIdle'), true, 'isIdle() does not deadlock after reduced-motion 3D cast');
      await t.shot('40b-reduced-cast');
      s = await waitFor(t, (q) => q.gfx.spot.activeRipples === 0, 4000, 'reduced-motion splash collar fades out');
      t.equal(s.gfx.spot.activeRipples, 0, 'splash collar expires cleanly instead of freezing at age=0');
      // fish jump breach & re-entry in reduced motion must not emit ballistic spray particles
      await t.game('act', 'forceBite', 'largemouth', 4.2);
      await t.game('act', 'setHook');
      await t.game('pause');
      await t.game('setState', { fish: { fight: { jump: 0.4, jumpT: 9, x: 0.45, y: 0.42 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.sprayActive, 0, 'jump breach spawns zero spray particles in reduced motion');
      await t.game('setState', { fish: { fight: { jump: 0, jumpT: 9, x: 0.45, y: 0.42 } } });
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.sprayActive, 0, 'jump re-entry spawns zero spray particles in reduced motion');
      await t.game('resume');
      await t.game('act', 'land');
      await t.game('act', 'release');
      // toggling from full motion to reduced motion mid-splash clears active spray and restores idle
      await t.game('setState', { settings: { motion: 'full' } });
      s = await t.state();
      t.equal(s.ui.reduced, false, 'full motion override active');
      const envFull0 = s.gfx.spot.envTime;
      await waitFor(t, (q) => q.gfx.spot.envTime > envFull0, 4000, 'envTime advances in full motion');
      await t.game('act', 'animAt', 0);
      await castTo(t, 0.5, 0.38);
      s = await t.state();
      t.expect(s.gfx.spot.sprayActive > 0 && s.gfx.spot.sprayBusy, 'full-motion cast spawns active spray particles');
      await t.game('setState', { settings: { motion: 'reduced' } });
      s = await t.state();
      t.equal(s.gfx.spot.sprayActive, 0, 'toggling reduced motion clears active spray particles immediately');
      t.equal(s.gfx.spot.sprayBusy, false, 'sprayBusy clears on reduced-motion toggle');
      await t.game('act', 'animAt', null);
      t.equal(await t.game('isIdle'), true, 'isIdle() is true after toggling reduced motion mid-splash');
      await t.shot('40c-reduced-after-toggle');
    },
  },
  {
    name: 'large text',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, start: false, settings: { textScale: 1.3 } });
      await t.shot('41-text-large');
      await t.checkLayout({ allowScrollY: true });
      await t.game('act', 'start');
      await fishAt(t, 'h-hump');
      await t.shot('41b-text-large-fish');
      await t.checkLayout();
      const bar = await t.page.evaluate(() => { const b = document.getElementById('fishbar').getBoundingClientRect(); return { r: b.right, w: innerWidth }; });
      t.expect(bar.r <= bar.w + 1, 'fishing bar fits at 130%');
    },
  },
  {
    name: 'touch targets',
    viewports: ['mobile'],
    async run(t) {
      const check = async (label) => t.equal(await touchTargets(t), [], `${label}: controls ≥ 44 px`);
      await check('title');
      await t.game('scene', 'campaign'); await check('campaign');
      await quick(t, { lake: 'hamilton', month: 5 }); await check('map');
      await t.game('act', 'select', 'h-garvan'); await check('spot card');
      await fishAt(t, 'h-garvan'); await check('fishing');
      await t.shot('42-touch');
      await t.game('scene', 'settings'); await check('settings');
      await t.game('scene', 'journal'); await check('journal');
    },
  },
  {
    name: 'no storage',
    initScript: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage blocked'); } }); },
    async run(t) {
      let s = await t.state();
      t.equal(s.storage, false, 'storage reported unavailable');
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await catchFish(t, 'largemouth', 3);
      s = await t.state();
      t.equal(s.day.livewell.length, 1, 'game plays without storage');
      await t.game('scene', 'settings');
      t.expect(/Storage is unavailable/.test(await t.page.locator('#scene-settings').innerText()), 'settings explain storage is off');
      await t.shot('43-no-storage');
    },
  },
  {
    name: 'save and resume',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 10, tier: 'championship' });
      await t.game('act', 'runTo', 'o-long'); await t.game('act', 'finishAnim');
      await t.game('act', 'keepFish', { sp: 'smallmouth', w: 2.5 });
      await t.game('act', 'runTo', 'o-geo'); await t.game('act', 'finishAnim');
      let s = await t.state();
      const clock = s.day.clock;
      await t.reload();
      s = await t.state();
      t.equal(s.resume, true, 'title offers to resume');
      await t.page.locator('[data-act="resume"]').click();
      s = await t.state();
      t.equal([s.scene, s.day.clock, s.day.boat.at, s.day.livewell.length], ['map', clock, 'o-geo', 1], 'event resumes where it left off');
    },
  },
  {
    name: 'audio mute and master gain smoothing',
    initScript: () => {
      const log = { directMasterWrites: 0, setTargetCalls: [] };
      window.__audioSpy = log;
      const Base = window.AudioContext || window.webkitAudioContext;
      if (!Base) return;
      const valDesc = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
      class SpyAudioContext extends Base {
        createGain() {
          const g = super.createGain();
          if (!this.__masterWrapped) {
            this.__masterWrapped = true;
            const origTarget = g.gain.setTargetAtTime.bind(g.gain);
            g.gain.setTargetAtTime = (target, startTime, tc) => {
              log.setTargetCalls.push({ target, tc });
              return origTarget(target, startTime, tc);
            };
            if (valDesc && valDesc.set) {
              Object.defineProperty(g.gain, 'value', {
                configurable: true,
                get: () => valDesc.get.call(g.gain),
                set: (v) => { log.directMasterWrites++; return valDesc.set.call(g.gain, v); },
              });
            }
          }
          return g;
        }
      }
      window.AudioContext = SpyAudioContext;
      if (window.webkitAudioContext) window.webkitAudioContext = SpyAudioContext;
    },
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      // Real user click unlocks AudioContext and plays click SFX
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      t.equal(s.audio.on, true, 'audio starts enabled');
      t.expect(Math.abs(s.audio.targetGain - 0.39) < 0.001, 'initial master target gain is vol * 0.78 (0.39, W4-P-N04 / WF-4 §4.A)');
      const writesBefore = s.audio.gainWrites;
      // Trigger multiple sounds (speed clicks, cast, bite, hook, drag) — ctx() must not write master.gain per trigger
      await fishAt(t, 'h-docks');
      for (let i = 0; i < 4; i++) await t.page.locator('#fishbar [data-act="speed"][data-v="fast"]').click();
      await castTo(t, 0.5, 0.4);
      await t.game('act', 'forceBite', 'largemouth', 4);
      await t.game('act', 'setHook');
      s = await waitFor(t, (q) => q.audio.dragActive === true, 2000, 'fight drag oscillator active');
      t.equal(s.audio.gainWrites, writesBefore, 'repeated sound triggers do not rewrite master.gain in ctx()');
      let spy = await t.page.evaluate(() => window.__audioSpy);
      t.equal(spy.directMasterWrites, 0, 'zero direct master.gain.value writes during init or triggers');
      // Mute mid-fight via HUD button -> must ramp master.gain smoothly to 0.0001 and stop active drag
      await t.page.locator('#btn-sound').click();
      s = await waitFor(t, (q) => q.audio.on === false && q.audio.masterGain != null && q.audio.masterGain <= 0.002, 2000, 'master gain muted to ~0.0001');
      t.equal(s.audio.targetGain, 0.0001, 'mute sets targetGain to 0.0001');
      t.equal(s.audio.dragActive, false, 'mute stops continuous drag oscillator');
      t.expect(s.audio.masterGain <= 0.002, `muted master.gain decayed to silence (got ${s.audio.masterGain})`);
      spy = await t.page.evaluate(() => window.__audioSpy);
      t.equal(spy.directMasterWrites, 0, 'mute uses setTargetAtTime instead of direct master.gain.value assignment');
      const lastMute = spy.setTargetCalls[spy.setTargetCalls.length - 1];
      t.expect(lastMute && lastMute.target === 0.0001 && Math.abs(lastMute.tc - 0.015) < 0.001, 'mute calls setTargetAtTime(0.0001, now, 0.015)');
      // Unrelated setting change (theme) must not rewrite master.gain
      const writesAfterMute = s.audio.gainWrites;
      await t.game('setState', { settings: { theme: 'dark' } });
      s = await t.state();
      t.equal(s.audio.gainWrites, writesAfterMute, 'unrelated settings change does not rewrite master.gain');
      // Unmute via M key -> master gain ramps smoothly back to vol * 0.78 (0.39)
      await t.page.keyboard.press('m');
      s = await waitFor(t, (q) => q.audio.on === true && q.audio.masterGain != null && q.audio.masterGain >= 0.33, 2000, 'master gain unmuted back to 0.39');
      t.expect(Math.abs(s.audio.targetGain - 0.39) < 0.001, 'unmute restores targetGain to 0.39');
      // Volume slider change -> smooth setTargetAtTime update with zero direct .value writes
      await t.game('scene', 'settings');
      await t.page.locator('#vol').evaluate((el) => { el.value = '0.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      s = await waitFor(t, (q) => q.audio.masterGain != null && q.audio.masterGain >= 0.55, 2000, 'volume slider raises master gain smoothly');
      t.expect(Math.abs(s.audio.targetGain - 0.624) < 0.001, 'volume 0.8 sets targetGain to 0.624');
      spy = await t.page.evaluate(() => window.__audioSpy);
      t.equal(spy.directMasterWrites, 0, 'volume drag uses setTargetAtTime with zero direct master.gain.value writes');
    },
  },
  {
    name: 'audio lifecycle on visibility, blur, pause, quit and endDay',
    initScript: () => {
      const log = { masterLinearRamps: [], expFades: [], oscStops: [], suspends: 0, resumes: 0 };
      window.__lifeSpy = log;
      const Base = window.AudioContext || window.webkitAudioContext;
      if (!Base) return;
      class SpyAudioContext extends Base {
        createGain() {
          const g = super.createGain();
          if (!this.__masterWrapped) {
            this.__masterWrapped = true;
            const origLin = g.gain.linearRampToValueAtTime.bind(g.gain);
            g.gain.linearRampToValueAtTime = (val, end) => {
              log.masterLinearRamps.push({ val, dt: +(end - this.currentTime).toFixed(4) });
              return origLin(val, end);
            };
          } else {
            const origExp = g.gain.exponentialRampToValueAtTime.bind(g.gain);
            g.gain.exponentialRampToValueAtTime = (val, end) => {
              log.expFades.push({ val, dt: +(end - this.currentTime).toFixed(4) });
              return origExp(val, end);
            };
          }
          return g;
        }
        createOscillator() {
          const o = super.createOscillator();
          const origStop = o.stop.bind(o);
          o.stop = (when) => {
            log.oscStops.push({ type: o.type, hasWhen: when !== undefined, dt: when !== undefined ? +(when - this.currentTime).toFixed(4) : 0 });
            return origStop(when);
          };
          return o;
        }
        suspend() { log.suspends++; return super.suspend(); }
        resume() { log.resumes++; return super.resume(); }
      }
      window.AudioContext = SpyAudioContext;
      if (window.webkitAudioContext) window.webkitAudioContext = SpyAudioContext;
    },
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      // Unlock AudioContext with real click
      await t.page.locator('#mapbar [data-act="scan"]').click();
      await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');
      // 1. Mid-fight Pause and Tackle Box stop drag with 40 ms exponential fade (zero abrupt DC-click stop)
      await fishAt(t, 'h-docks');
      await castTo(t, 0.5, 0.25);
      await t.game('act', 'forceBite', 'largemouth', 4);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 75, stamina: 1, surgeT: 99, jumpT: 99 } } });
      await waitFor(t, (q) => q.audio.dragActive === true, 2000, 'drag active in fight');
      await t.page.evaluate(() => { window.__lifeSpy.oscStops.length = 0; window.__lifeSpy.expFades.length = 0; });
      await t.page.locator('#btn-menu').click();
      let s = await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause modal open');
      t.equal(s.audio.dragActive, false, 'pauseMenu() stops fight drag oscillator');
      let spy = await t.page.evaluate(() => window.__lifeSpy);
      const sawtoothDrag = spy.oscStops.find((x) => x.type === 'sawtooth');
      t.equal(!!sawtoothDrag, false, 'W4-S4-03 / CD-WF4-07: drag uses non-sawtooth Baitcaster Drag & Graphite Creaker');
      const dragStop = spy.oscStops.find((x) => x.hasWhen && x.dt >= 0.035);
      t.expect(!!dragStop, `stopDrag() fades before osc.stop (got ${JSON.stringify(spy.oscStops)})`);
      const dragFade = spy.expFades.find((x) => x.val <= 0.0002 && x.dt >= 0.035 && x.dt <= 0.05);
      t.expect(!!dragFade, `stopDrag() applies ~40 ms exponential fade (got ${JSON.stringify(spy.expFades)})`);
      // Resume fight -> drag restarts; opening Livewell Drawer (showModal) stops it again (Tackle Box is phase-locked out of fight per W1-S2-04)
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.audio.dragActive === true, 2000, 'drag resumes after closing pause');
      await t.page.locator('#hud-well').click();
      s = await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell modal open');
      t.equal(s.audio.dragActive, false, 'showModal() stops fight drag oscillator');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.audio.dragActive === true, 2000, 'drag resumes after closing livewell');
      // 2. document visibilitychange (hidden): 25 ms master ramp to 0, stopAllContinuous, ac.suspend(), release held Space/Arrow
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      await t.page.keyboard.down('ArrowLeft');
      s = await waitFor(t, (q) => q.fish.reel === true && q.fish.rod < 0, 2000, 'Space and ArrowLeft held');
      await t.page.evaluate(() => {
        window.__lifeSpy.masterLinearRamps.length = 0;
        window.__lifeSpy.suspends = 0;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'AudioContext suspended on visibilitychange');
      t.equal([s.fish.reel, s.fish.rod, s.audio.dragActive, s.audio.suspended], [false, 0, false, true], 'visibilitychange releases held Space/Arrow and stops drag');
      spy = await t.page.evaluate(() => window.__lifeSpy);
      const visRamp = spy.masterLinearRamps.find((r) => r.val === 0 && r.dt >= 0.02 && r.dt <= 0.035);
      t.expect(!!visRamp && spy.suspends >= 1, `visibilitychange ramps masterGain to 0 in ~25 ms and calls ac.suspend() (${JSON.stringify(spy.masterLinearRamps)}, suspends=${spy.suspends})`);
      await t.page.keyboard.up('ArrowLeft');
      await t.page.keyboard.up(' ');
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.audio.state === 'running' && q.audio.masterGain >= 0.25, 2000, 'audio resumes when tab visible');
      // 3. window blur releases held input + suspends audio; focus resumes
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      await waitFor(t, (q) => q.fish.reel === true, 2000, 'Space held before blur');
      await t.page.evaluate(() => { window.__lifeSpy.suspends = 0; window.dispatchEvent(new Event('blur')); });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'AudioContext suspended on blur');
      t.equal([s.fish.reel, s.audio.dragActive, s.audio.suspended], [false, false, true], 'blur releases held input and stops drag');
      await t.page.keyboard.up(' ');
      await t.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await waitFor(t, (q) => q.audio.state === 'running', 2000, 'audio resumes on focus');
      // Return to map and verify boat-run motor cleanup across pagehide, goScene exit, doEndDay, and quit
      await t.game('act', 'land');
      await t.game('act', 'keep');
      await t.game('act', 'leave');
      await waitFor(t, (q) => q.scene === 'map', 2000, 'returned to map');
      const startRunTo = async (spotId) => {
        await t.game('act', 'select', spotId);
        await t.page.locator(`#card [data-act="runTo"][data-id="${spotId}"]`).click();
        return waitFor(t, (q) => q.day.run && q.audio.motorActive === true, 2000, 'motor active during boat run');
      };
      // 4. pagehide stops motor and suspends immediately
      await startRunTo('h-channel');
      await t.page.evaluate(() => { window.__lifeSpy.suspends = 0; window.dispatchEvent(new Event('pagehide')); });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'AudioContext suspended on pagehide');
      t.equal([s.audio.motorActive, s.audio.suspended], [false, true], 'pagehide stops motor and suspends audio');
      await t.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await waitFor(t, (q) => q.audio.state === 'running', 2000, 'audio resumes after pagehide');
      await t.game('act', 'finishAnim');
      // 5. goScene exit ('?' -> help) mid-run stops motor
      await startRunTo('h-docks');
      await t.page.keyboard.press('?');
      s = await waitFor(t, (q) => q.scene === 'help', 2000, 'help scene opened mid-run');
      t.equal(s.audio.motorActive, false, 'goScene() exit stops outboard motor');
      await t.page.locator('#scene-help [data-act="back"]').click();
      await waitFor(t, (q) => q.scene === 'map', 2000, 'back to map');
      await t.game('act', 'finishAnim');
      // 6. doEndDay mid-run stops motor
      await startRunTo('h-garvan');
      await t.page.locator('#mapbar [data-act="endDay"]').click();
      s = await waitFor(t, (q) => q.scene === 'weighin', 2000, 'weigh-in opened mid-run');
      t.equal([s.audio.motorActive, !!s.day.run], [false, false], 'doEndDay() stops outboard motor and clears active run');
      // 7. doAct('quit') mid-run stops motor
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await startRunTo('h-garvan');
      await t.page.locator('#btn-menu').click();
      s = await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause opened mid-run');
      t.equal(s.audio.motorActive, false, 'pauseMenu() stops outboard motor mid-run');
      await t.page.locator('#modal [data-act="quit"]').click();
      s = await waitFor(t, (q) => q.scene === 'title', 2000, 'quit to title');
      t.equal(s.audio.motorActive, false, 'doAct(quit) leaves outboard motor stopped on title');
    },
  },
  {
    name: 'screen-flow soft-lock guards: weigh-in resume and catch card',
    async run(t) {
      // Flow 1: Reloading at weigh-in and clicking Resume routes directly to weigh-in (never a dead map)
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 19, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 3.5 });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 2.5 });
      await t.game('act', 'endDay');
      let s = await t.state();
      t.equal([s.scene, s.day.done], ['weighin', true], 'weigh-in reached with day.done');
      await t.reload();
      await assetsReady(t);
      s = await t.state();
      t.equal(s.resume, true, 'title offers resume after weigh-in reload');
      await t.page.locator('[data-act="resume"]').click();
      s = await t.state();
      t.equal([s.scene, s.day.done, !!(s.ui.wi && s.ui.wi.done)], ['weighin', true, true], 'resume after weigh-in opens weigh-in instead of dead map');
      await t.page.locator('[data-act="finish"]').click();
      s = await t.state();
      t.equal([s.scene, s.event.over], ['results', true], 'resumed weigh-in finishes cleanly to results');

      // Flow 2A: While catchCard is open (phase === 'landed'), #hud is inert (blocking focus escape) and programmatic #btn-menu, #btn-help, '?', Escape, and 'l' cannot dismiss or overwrite it
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 23, hour: 10 * 60, weather: { sky: 'clear' }, settings: { motion: 'full' } });
      await fishAt(t, 'h-docks');
      await hookFish(t, 'largemouth', 3.25);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card open');
      const focusBlocked = await t.page.evaluate(() => {
        const m = document.getElementById('modal');
        document.getElementById('btn-menu').focus();
        const afterMenu = m.contains(document.activeElement);
        document.getElementById('btn-help').focus();
        const afterHelp = m.contains(document.activeElement);
        return { hudInert: document.getElementById('hud').inert === true, afterMenu, afterHelp };
      });
      t.equal(focusBlocked, { hudInert: true, afterMenu: true, afterHelp: true }, '#hud is inert while catchCard is open and focus stays inside #modal');
      await t.page.evaluate(() => document.getElementById('btn-menu').click());
      s = await t.state();
      t.equal([s.scene, s.ui.modal, s.fish.phase], ['fish', 'catch', 'landed'], '#btn-menu click does not overwrite catchCard with pause');
      await t.page.evaluate(() => document.getElementById('btn-help').click());
      s = await t.state();
      t.equal([s.scene, s.ui.modal, s.fish.phase], ['fish', 'catch', 'landed'], '#btn-help click does not dismiss catchCard');
      await t.page.keyboard.press('?');
      await t.page.keyboard.press('Escape');
      await t.page.keyboard.press('l');
      s = await t.state();
      t.equal([s.scene, s.ui.modal, s.fish.phase], ['fish', 'catch', 'landed'], '?, Escape, and l are blocked while catchCard is open');
      await t.shot('38b-catch-guard');
      await t.page.locator('#modal [data-act="keep"]').click();
      s = await t.state();
      t.equal([s.scene, s.ui.modal, s.fish.phase, s.day.livewell.length], ['fish', null, 'aim', 1], 'Keep resolves catchCard and returns to aim');
      t.equal(await t.page.locator('#fishbar [data-act="leave"]').isDisabled(), false, 'Map button re-enabled after resolving catch');

      // Flow 2B: During pre-modal landed window (st.catchT pending), #btn-menu, #btn-help, '?', Escape, and 'l' are all blocked
      await hookFish(t, 'largemouth', 2.75);
      const preModal = await t.page.evaluate(() => {
        window.__game.act('land');
        const before = window.__game.getState();
        document.getElementById('btn-menu').click();
        document.getElementById('btn-help').click();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
        const after = window.__game.getState();
        return {
          pendingBefore: before.ui.catchPending,
          scene: after.scene,
          modal: after.ui.modal,
          phase: after.fish && after.fish.phase,
          pendingAfter: after.ui.catchPending,
        };
      });
      t.equal([preModal.pendingBefore, preModal.scene, preModal.modal, preModal.phase, preModal.pendingAfter], [true, 'fish', null, 'landed', true], 'pre-modal landed phase blocks pause/help/?/Escape/l and preserves pending catchCard');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card opens after pre-modal guards');
      await t.page.locator('#modal [data-act="release"]').click();

      // Flow 2C: Forced goScene() exit from open catchCard safely calls resolveCatch(false) so returning to fish is never stuck in landed
      await hookFish(t, 'largemouth', 3.0);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card open before forced goScene');
      const lwBefore = (await t.state()).day.livewell.length;
      await t.game('scene', 'help');
      s = await t.state();
      t.equal([s.scene, s.ui.modal, s.fish.phase, s.day.livewell.length], ['help', null, 'aim', lwBefore], 'forced goScene resolves landed catch cleanly as released');
      await t.page.locator('#scene-help [data-act="back"]').click();
      s = await t.state();
      t.equal([s.scene, s.fish.phase, s.ui.modal], ['fish', 'aim', null], 'returning from help lands in aim phase, not stuck in landed');
      t.equal(await t.page.locator('#fishbar [data-act="leave"]').isDisabled(), false, 'Map button enabled after forced exit return');
      await t.page.keyboard.press('Escape');
      s = await t.state();
      t.equal(s.scene, 'map', 'Escape leaves spot cleanly after forced catch resolution');

      // Flow 2D: Forced Carpenter Dam generation siren while landed resolves catch and exits to map cleanly
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', seed: 29, weather: { sky: 'clear' } });
      s = await t.state();
      const [g0] = s.day.gen[0];
      await t.game('setState', { day: { clock: Math.max(s.day.start, g0 - 25) } });
      await fishAt(t, 'c-tail');
      await hookFish(t, 'trout', 1.5);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'tailrace catch card open');
      s = await t.state();
      await t.game('act', 'spend', Math.max(1, g0 - s.day.clock + 1));
      s = await t.state();
      t.equal([s.scene, s.fish, s.ui.modal, s.ui.catchPending], ['map', null, null, false], 'generation siren resolves landed catch and clears modal/timer');

      // Flow 2E: Pending st.catchT timer is cancelled immediately on goScene, doEndDay, newGame, and quit
      const setupForPending = async () => {
        await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 31, start: false, hour: 10 * 60, weather: { sky: 'clear' }, settings: { motion: 'full' } });
        await t.game('act', 'start');
        await fishAt(t, 'h-docks');
        await hookFish(t, 'largemouth', 2.5);
      };
      await setupForPending();
      const rGo = await t.page.evaluate(() => {
        window.__game.act('land');
        const p0 = window.__game.getState().ui.catchPending;
        window.__game.scene('map');
        const q = window.__game.getState();
        return [p0, q.ui.catchPending, q.scene, q.fish && q.fish.phase, q.ui.modal];
      });
      t.equal(rGo, [true, false, 'map', 'aim', null], 'goScene cancels pending st.catchT and resolves landed phase');

      await setupForPending();
      const rEnd = await t.page.evaluate(() => {
        window.__game.act('land');
        const p0 = window.__game.getState().ui.catchPending;
        window.__game.act('endDay');
        const q = window.__game.getState();
        return [p0, q.ui.catchPending, q.scene, q.fish, q.ui.modal];
      });
      t.equal(rEnd, [true, false, 'weighin', null, null], 'doEndDay cancels pending st.catchT');

      await setupForPending();
      const rNew = await t.page.evaluate(() => {
        window.__game.act('land');
        const p0 = window.__game.getState().ui.catchPending;
        window.__game.newGame({ mode: 'quick', lake: 'hamilton', month: 5, tier: 'regional', seed: 32, start: true });
        const q = window.__game.getState();
        return [p0, q.ui.catchPending, q.scene, q.fish, q.ui.modal];
      });
      t.equal(rNew, [true, false, 'map', null, null], 'newGame cancels pending st.catchT');

      await setupForPending();
      const rQuit = await t.page.evaluate(() => {
        window.__game.act('land');
        const p0 = window.__game.getState().ui.catchPending;
        document.querySelector('#scene-briefing [data-act="quit"]').click();
        const q = window.__game.getState();
        return [p0, q.ui.catchPending, q.scene, q.fish, q.ui.modal];
      });
      t.equal(rQuit, [true, false, 'title', null, null], 'quit cancels pending st.catchT');
    },
  },
  {
    name: 'modal inert containment, Tab trap, focus restoration, and Spacebar guard',
    async run(t) {
      const INERT_IDS = ['stage', 'hud', 'scenes', 'card', 'mapbar', 'fishbar'];
      const inertState = () => t.page.evaluate((ids) => ids.map((id) => !!document.getElementById(id).inert), INERT_IDS);
      const modalMeta = () => t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet');
        const h2 = sheet && sheet.querySelector('h2');
        const lbl = sheet && sheet.getAttribute('aria-labelledby');
        return {
          role: sheet && sheet.getAttribute('role'),
          ariaModal: sheet && sheet.getAttribute('aria-modal'),
          labelledBy: lbl,
          headingId: h2 && h2.id,
          headingText: lbl && document.getElementById(lbl) ? document.getElementById(lbl).textContent.trim() : null,
        };
      });

      // 1. On scene-map: Pause sets inert on all 6 background siblings, links aria-labelledby to .sheet h2, traps Tab/Shift+Tab, and restores priorFocus on close
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 41, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.page.locator('#btn-menu').focus();
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause modal opened from #btn-menu');
      t.equal(await inertState(), [true, true, true, true, true, true], 'all 6 background regions are inert when Pause is open');
      const pm = await modalMeta();
      t.equal([pm.role, pm.ariaModal, !!pm.labelledBy, pm.labelledBy === pm.headingId, pm.headingText], ['dialog', 'true', true, true, 'Paused'], 'Pause dialog links aria-labelledby to .sheet h2');
      // Shift+Tab from first button wraps to last button (Quit to title); forward Tab wraps back to first (Resume)
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'closeModal', 'Resume starts focused in Pause');
      await t.page.keyboard.press('Shift+Tab');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'quit', 'Shift+Tab wraps from first to last button inside Pause');
      await t.page.keyboard.press('Tab');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'closeModal', 'Tab wraps from last back to first button inside Pause');
      // Tabbing through all buttons stays strictly inside #modal
      for (let i = 0; i < 8; i++) {
        await t.page.keyboard.press('Tab');
        t.equal(await t.page.evaluate(() => document.getElementById('modal').contains(document.activeElement)), true, `Tab step ${i + 1} stays inside #modal`);
      }
      await t.page.keyboard.press('Escape');
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'pause closed by Escape');
      t.equal(await inertState(), [false, false, false, false, false, false], 'inert cleared on all 6 background regions after closing Pause');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'btn-menu', 'closing Pause on map restores priorFocus (#btn-menu)');

      // 2. On scene-fish: Tackle Box (in aim phase per W1-S2-04) traps Tab, preserves inert across pickLure re-render, and returns focus to #cv on close; opening a modal mid-retrieve flushes held reel input
      await fishAt(t, 'h-docks');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      let s = await waitFor(t, (q) => q.ui.modal === 'tackle', 2000, 'tackle modal open');
      t.equal(await inertState(), [true, true, true, true, true, true], 'all 6 regions inert when Tackle Box is open');
      const tm = await modalMeta();
      t.equal([tm.labelledBy === tm.headingId, tm.headingText], [true, 'Tackle box'], 'Tackle Box links aria-labelledby to .sheet h2');
      // Pick a lure color (which re-calls showModal while already open) -> inert remains true
      await t.page.locator('#modal [data-act="pickLure"]').first().click();
      t.equal(await inertState(), [true, true, true, true, true, true], 'inert stays true across pickLure refresh');
      await t.page.keyboard.press('Shift+Tab');
      t.equal(await t.page.evaluate(() => document.getElementById('modal').contains(document.activeElement)), true, 'Shift+Tab stays trapped inside Tackle Box');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'tackle modal closed');
      t.equal(await inertState(), [false, false, false, false, false, false], 'inert cleared after Tackle Box closes');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'cv', 'closing Tackle Box on scene-fish returns focus to #cv');
      // Hold Space (reel) during retrieve and open Livewell Drawer -> flushInputs clears F.reel
      await castTo(t, 0.5, 0.35);
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      await waitFor(t, (q) => q.fish.reel === true, 2000, 'reeling before Livewell Drawer');
      await t.page.locator('#hud-well').click();
      s = await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell modal open mid-retrieve');
      await t.page.keyboard.up(' ');
      t.equal(s.fish.reel, false, 'opening modal flushes held reel input');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'livewell modal closed');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'cv', 'closing Livewell Drawer on scene-fish returns focus to #cv');

      // 3. Spacebar guard on scene-fish: mouse click on #btn-sound/.seg returns focus to #cv; a mouse-focused (:focus-visible === false) non-#action button does NOT hijack Spacebar; keyboard Tab (:focus-visible === true) DOES allow Space on the button
      await t.game('setState', { fish: { phase: 'aim', lureP: null, fight: null, bite: null } });
      const soundBefore = (await t.state()).settings.sound;
      await t.page.locator('#btn-sound').click();
      const soundAfterClick = (await t.state()).settings.sound;
      t.equal(soundAfterClick, !soundBefore, 'mouse click toggled sound');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'cv', 'mouse click on #btn-sound returns focus to #cv on scene-fish');
      await t.page.locator('#fishbar [data-act="speed"][data-v="fast"]').click();
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'cv', 'mouse click on .seg speed returns focus to #cv on scene-fish');
      // Verify :focus-visible Spacebar guard directly using a mouse-clicked non-#action button (focus-visible === false)
      await t.page.evaluate(() => {
        const b = document.createElement('button');
        b.id = 'test-mouse-btn';
        b.type = 'button';
        b.textContent = 'x';
        b.style.cssText = 'position:fixed;left:4px;top:4px;width:44px;height:44px;z-index:20;';
        window.__testMouseBtnClicks = 0;
        b.addEventListener('click', () => { window.__testMouseBtnClicks++; });
        document.getElementById('hud').appendChild(b);
      });
      await t.page.locator('#test-mouse-btn').click();
      const btnFocus = await t.page.evaluate(() => {
        const b = document.getElementById('test-mouse-btn');
        return { focused: document.activeElement === b, focusVisible: b.matches(':focus-visible'), clicks: window.__testMouseBtnClicks };
      });
      t.equal(btnFocus, { focused: true, focusVisible: false, clicks: 1 }, 'mouse-clicked button has focus without :focus-visible');
      await t.page.keyboard.down(' ');
      await t.game('act', 'chargeAt', 0.44);
      await t.page.keyboard.up(' ');
      s = await waitFor(t, (q) => q.fish.phase === 'flight' || q.fish.phase === 'retrieve', 3000, 'Space casts instead of hijacking non-focus-visible button');
      t.equal(await t.page.evaluate(() => window.__testMouseBtnClicks), 1, 'Space did not click non-:focus-visible button');
      await t.page.evaluate(() => { const b = document.getElementById('test-mouse-btn'); if (b) b.remove(); delete window.__testMouseBtnClicks; });
      await waitFor(t, (q) => q.fish.phase === 'retrieve', 3000, 'lure landed');
      // Keyboard Tab to #btn-sound sets :focus-visible -> Space activates #btn-sound
      if (t.viewport === 'desktop') {
        await t.page.focus('#cv');
        let reachedSound = false;
        for (let i = 0; i < 15; i++) {
          await t.page.keyboard.press('Tab');
          if (await t.page.evaluate(() => document.activeElement && document.activeElement.id === 'btn-sound')) { reachedSound = true; break; }
        }
        t.equal(reachedSound, true, 'keyboard Tab reaches #btn-sound');
        const vis = await t.page.evaluate(() => document.getElementById('btn-sound').matches(':focus-visible'));
        t.equal(vis, true, 'keyboard-tabbed #btn-sound matches :focus-visible');
        await t.page.keyboard.press(' ');
        s = await t.state();
        t.equal(s.settings.sound, soundBefore, 'Space activates keyboard-tabbed (:focus-visible) #btn-sound');
      }

      // 4. Catch card traps Tab strictly inside #modal, links aria-labelledby to species h2, and returns focus to #cv on resolve
      await hookFish(t, 'largemouth', 3.5);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card opened');
      t.equal(await inertState(), [true, true, true, true, true, true], 'all 6 regions inert during catchCard');
      const cm = await modalMeta();
      t.equal([cm.labelledBy === cm.headingId, cm.headingText], [true, 'Largemouth bass'], 'catchCard links aria-labelledby to species h2');
      for (let i = 0; i < 6; i++) {
        await t.page.keyboard.press('Tab');
        t.equal(await t.page.evaluate(() => document.getElementById('modal').contains(document.activeElement)), true, `catchCard Tab ${i + 1} stays inside #modal`);
      }
      await t.page.locator('#modal [data-act="keep"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'catchCard closed');
      t.equal(await inertState(), [false, false, false, false, false, false], 'inert cleared after catchCard closes');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.id), 'cv', 'closing catchCard on scene-fish returns focus to #cv');
    },
  },
  {
    name: 'title blocked-storage notice',
    initScript: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage blocked'); } }); },
    async run(t) {
      const s = await t.state();
      t.equal([s.storage, s.newerSave], [false, false], 'blocked storage sets storage=false and newerSave=false');
      const notice = t.page.locator('#scene-title .save-notice');
      t.equal(await notice.count(), 1, 'Title renders a save-status notice when storage is blocked');
      t.equal((await notice.innerText()).trim(), 'Browser storage is off — progress lasts for this session only.', 'Title blocked-storage notice matches exact copy');
      for (const scheme of ['light', 'dark']) {
        await t.game('setState', { settings: { theme: scheme } });
        const bad = (await contrastReport(t, ['.save-notice'])).filter((r) => r.ratio < 4.5);
        t.equal(bad, [], `${scheme} title blocked-storage notice contrast ≥ 4.5`);
      }
      await t.game('setState', { settings: { theme: 'light' } });
      await t.shot('43b-title-no-storage');
      await t.checkLayout({ allowScrollY: true });
    },
  },
  {
    name: 'newer-version save protection and title notice',
    async run(t) {
      const FUTURE_SAVE = JSON.stringify({ v: 2, settings: { sound: false, volume: 0.9 }, profile: { money: 99999, futureFlag: 'keep-me' }, resume: null });
      await t.page.evaluate((payload) => { localStorage.clear(); localStorage.setItem('hsg.fishing.v1', payload); }, FUTURE_SAVE);
      await t.reload();
      await assetsReady(t);
      let s = await t.state();
      t.equal([s.storage, s.newerSave, s.profile.money], [true, true, 300], 'v > 1 save sets newerSave=true, keeps storage=true, and starts fresh in memory');
      const notice = t.page.locator('#scene-title .save-notice');
      t.equal(await notice.count(), 1, 'Title renders a save-status notice for newer-version saves');
      t.equal((await notice.innerText()).trim(), 'Saved by a newer version — leaving your save untouched; this visit will not save.', 'Title newer-version notice matches exact copy');
      for (const scheme of ['light', 'dark']) {
        await t.game('setState', { settings: { theme: scheme } });
        const bad = (await contrastReport(t, ['.save-notice'])).filter((r) => r.ratio < 4.5);
        t.equal(bad, [], `${scheme} title newer-version notice contrast ≥ 4.5`);
      }
      await t.game('setState', { settings: { theme: 'light' } });
      await t.shot('43c-title-newer-save');
      await t.checkLayout({ allowScrollY: true });
      // Settings also informs the player this visit will not save
      await t.game('scene', 'settings');
      t.expect(/Saved by a newer version — leaving your save untouched; this visit will not save\./.test(await t.page.locator('#scene-settings').innerText()), 'Settings shows newer-version read-only notice');
      // Changing settings, launching an event, catching a fish, and finishing must NEVER overwrite or move the v > 1 save
      await t.page.locator('[data-act="set"][data-k="sound"]').click();
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 51 });
      await fishAt(t, 'h-docks');
      await catchFish(t, 'largemouth', 3.5);
      await t.game('act', 'endDay');
      await t.game('act', 'finishAnim');
      await t.page.locator('[data-act="finish"]').click();
      const stored = await t.page.evaluate(() => ({
        raw: localStorage.getItem('hsg.fishing.v1'),
        keys: Object.keys(localStorage).sort(),
      }));
      t.equal(stored.raw, FUTURE_SAVE, 'v > 1 save payload is completely untouched after settings change and full event');
      t.equal(stored.keys, ['hsg.fishing.v1'], 'no .bad backup or stray keys created for v > 1 save');

      // Damaged JSON repairs cleanly without falsely reporting storage as unavailable
      await t.page.evaluate(() => { localStorage.clear(); localStorage.setItem('hsg.fishing.v1', '{broken-json'); });
      await t.reload();
      await assetsReady(t);
      s = await t.state();
      t.equal([s.storage, s.newerSave], [true, false], 'corrupt JSON keeps storage=true and newerSave=false');
      t.equal(await t.page.locator('#scene-title .save-notice').count(), 0, 'normal Title has no save-notice banner when storage is healthy');
      await t.game('scene', 'settings');
      await t.page.locator('[data-act="set"][data-k="units"][data-v="lb"]').click();
      const repaired = await t.page.evaluate(() => JSON.parse(localStorage.getItem('hsg.fishing.v1')));
      t.equal([repaired.v, repaired.settings.units], [1, 'lb'], 'damaged save repairs cleanly on next write');
    },
  },
  {
    // W6-S6-06: two tabs of one origin share one save. Tab B writes through the game's own save paths; tab A is read
    // through its DOM, its toast and what is on disk. Every wait is for a state, never for a time.
    name: 'two tabs, one save: idle tab adopts, tournament tab keeps its run and warns, newer save goes read-only (W6-S6-06)',
    viewports: ['desktop'],
    async run(t) {
      const KEY = 'hsg.fishing.v1';
      await assetsReady(t);
      const B = await t.page.context().newPage();
      B.on('pageerror', (e) => t.fail('tab B pageerror: ' + e.message));
      await B.goto(t.page.url(), { waitUntil: 'load' });
      await B.waitForFunction(() => !!window.__game, null, { timeout: 10000 });
      const raw = () => t.page.evaluate((k) => localStorage.getItem(k), KEY);
      const toastText = async () => (await t.page.locator('#toast').isVisible()) ? (await t.page.locator('#toast').innerText()).trim() : '';
      let s = await t.state();
      t.equal([s.scene, s.profile.money, s.profile.lures.includes('dough'), s.settings.units, s.resume], ['title', 300, false, 'lb-oz', false], 'tab A starts on a fresh Title');
      await t.page.locator('#scene-title [data-act="go"][data-to="journal"]').focus();

      // 1. Idle Title tab adopts tab B's purchase and settings change, without writing back
      t.equal(await B.evaluate(() => window.__game.act('buy', 'dough')), true, 'tab B buys a $40 dough bait (game.buy -> save)');
      await B.evaluate(() => window.__game.scene('settings'));
      await B.locator('[data-act="set"][data-k="units"][data-v="lb"]').click();
      s = await waitFor(t, (q) => q.tabSync && q.tabSync.adopted >= 2 && q.settings.units === 'lb', 5000, 'tab A adopts both of tab B\'s saves');
      t.equal([s.profile.money, s.profile.lures.includes('dough'), s.settings.units, s.tabSync.held, s.tabSync.last], [260, true, 'lb', 0, 'adopted'], 'tab A holds tab B\'s money, lure and units in memory');
      const vis = await t.page.evaluate(() => document.visibilityState);
      if (vis === 'visible') t.equal(await toastText(), 'Progress updated from the game in another tab.', 'tab A shows the sync toast');
      else t.equal(s.tabSync.pending, 'Progress updated from the game in another tab.', 'hidden tab A queues the sync toast for its return');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.to), 'journal', 'keyboard focus stays on the same Title button across the re-render');
      const onDisk = JSON.parse(await raw());
      t.equal([onDisk.profile.money, onDisk.settings.units], [260, 'lb'], 'disk holds tab B\'s write (tab A never wrote stale progress back)');

      // 2. A live run in tab B reaches tab A's Title as a Resume button; a later idle save in B keeps that Resume on disk
      await B.evaluate(() => window.__game.newGame({ mode: 'quick', lake: 'hamilton', month: 5, tier: 'regional', seed: 31, start: true }));
      s = await waitFor(t, (q) => q.resume === true, 5000, 'tab A adopts tab B\'s resume point');
      t.equal(await t.page.locator('#scene-title [data-act="resume"]').count(), 1, 'tab A Title now offers Resume');
      await B.reload({ waitUntil: 'load' });
      await B.waitForFunction(() => !!window.__game && window.__game.getState().resume === true, null, { timeout: 10000 });
      const adoptedBefore = s.tabSync.adopted;
      t.equal(await B.evaluate(() => window.__game.act('buy', 'waxworm')), true, 'tab B (Title, Resume pending) buys a $40 waxworm');
      s = await waitFor(t, (q) => q.tabSync.adopted > adoptedBefore, 5000, 'tab A adopts the purchase');
      t.expect(!!JSON.parse(await raw()).resume, 'an idle save with a pending Resume keeps the resume point on disk');
      t.equal([s.resume, s.profile.money, await t.page.locator('#scene-title [data-act="resume"]').count()], [true, 220, 1], 'tab A keeps its Resume button and takes the new balance');

      // 3. A tab in a tournament keeps its own run and warns instead of adopting
      await quick(t, { lake: 'hamilton', month: 5, seed: 7 });
      s = await t.state();
      const moneyA = s.profile.money;
      await B.waitForFunction(() => window.__game.getState().tabSync.adopted >= 1, null, { timeout: 5000 });
      t.equal(await B.evaluate(() => window.__game.act('buy', 'eggfly')), true, 'tab B (idle, adopted A\'s run start) buys a $60 egg fly');
      s = await waitFor(t, (q) => q.tabSync.held >= 1, 5000, 'tab A notices the other tab\'s save mid-tournament');
      t.equal([s.scene, !!s.event, s.profile.money, s.profile.lures.includes('eggfly')], ['map', true, moneyA, false], 'mid-tournament tab A keeps its run and its own profile');
      if (vis === 'visible') t.equal(await toastText(), 'This game is also open in another tab. Saves from this tab replace changes made there.', 'tab A warns that its save will replace the other tab\'s');
      else t.equal(s.tabSync.pending, 'This game is also open in another tab. Saves from this tab replace changes made there.', 'hidden tab A queues the warning');
      // the warning must say what reaches disk: ONE ordinary save in the held tab (M, mute) already replaces tab B's
      // purchase, long before the tournament ends; tab B, idle, then adopts that save and loses the egg fly too
      const diskB = JSON.parse(await raw());
      t.equal([diskB.profile.lures.includes('eggfly'), diskB.profile.money], [true, moneyA - 60], 'disk holds tab B\'s egg fly purchase before tab A saves');
      const soundA = s.settings.sound;
      await t.page.keyboard.press('m');
      s = await waitFor(t, (q) => q.settings.sound === !soundA, 3000, 'tab A mutes (an ordinary save)');
      const diskA = JSON.parse(await raw());
      t.equal([diskA.settings.sound, diskA.profile.money, diskA.profile.lures.includes('eggfly'), !!s.event], [!soundA, moneyA, false, true],
        'one ordinary save from the held tournament tab replaces tab B\'s purchase on disk, as the warning says');
      await B.waitForFunction(() => !window.__game.getState().profile.lures.includes('eggfly'), null, { timeout: 5000 });
      t.equal(await B.evaluate(() => window.__game.getState().profile.money), moneyA, 'idle tab B adopts tab A\'s save and its egg fly purchase is undone');
      await t.page.keyboard.press('m');
      await waitFor(t, (q) => q.settings.sound === soundA, 3000, 'tab A restores sound');

      // 4. Other keys and removals are ignored; a newer version's save turns tab A read-only
      const before = (await t.state()).tabSync;
      await B.evaluate(() => { localStorage.setItem('hsg.other.key', '1'); localStorage.removeItem('hsg.other.key'); });
      const FUTURE = JSON.stringify({ v: 2, settings: {}, profile: { money: 5 }, resume: null });
      await B.evaluate(([k, p]) => localStorage.setItem(k, p), [KEY, FUTURE]);
      s = await waitFor(t, (q) => q.newerSave === true, 5000, 'tab A sees the newer-version save');
      t.equal([s.tabSync.adopted, s.tabSync.held, s.tabSync.newer], [before.adopted, before.held, 1], 'only the SAVE_KEY write counted; other keys were ignored');
      await t.game('act', 'endDay');
      await t.game('act', 'finishAnim');
      t.equal(await raw(), FUTURE, 'tab A never writes over the newer-version save (CD-WF0-01)');
      t.log(`visibility ${vis}; tab A counts ${JSON.stringify((await t.state()).tabSync)}`);
      await B.close();
    },
  },
  {
    name: 'visibility-hidden pauses map run, fish fight, and cast charge',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      // Unlock AudioContext via user click
      await t.page.locator('#mapbar [data-act="scan"]').click();
      await waitFor(t, (q) => q.audio && q.audio.created && q.audio.state === 'running', 3000, 'AudioContext running');

      // 1. Active boat run on map pauses completely while document.hidden is true and resumes cleanly on visible
      await t.game('act', 'select', 'h-upper');
      await t.page.locator('#card [data-act="runTo"][data-id="h-upper"]').click();
      let s = await waitFor(t, (q) => q.day.run && q.day.run.t > 0.05 && q.audio.motorActive === true && q.looping === true, 3000, 'boat run active');
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'audio suspended on hidden during run');
      const runT0 = s.day.run.t;
      t.equal([s.hidden, s.looping, s.audio.motorActive, s.audio.suspended], [true, false, false, true], 'hidden tab stops loop and motor during boat run');
      await t.waitFrames(6);
      s = await t.state();
      t.equal([s.hidden, s.looping, s.day.run.t], [true, false, runT0], 'boat run progress stays frozen across frames while hidden');
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.hidden === false && q.audio.state === 'running' && (!q.day.run || q.day.run.t > runT0), 3000, 'boat run resumes on visible');
      await t.game('act', 'finishAnim');

      // 2. Held cast charge is released/cancelled while hidden instead of advancing wall-clock charge timer
      await fishAt(t, 'h-upper');
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      s = await waitFor(t, (q) => q.fish && q.fish.phase === 'aim' && q.fish.charge != null && q.fish.charge > 0, 2000, 'cast charge active');
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'audio suspended on hidden during charge');
      t.equal([s.hidden, s.looping, s.fish.phase, s.fish.charge], [true, false, 'aim', null], 'hidden tab cancels active cast charge and stops loop');
      await t.waitFrames(6);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge], ['aim', null], 'cast charge stays cleared while hidden');
      await t.page.keyboard.up(' ');
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.hidden === false && q.audio.state === 'running', 2000, 'audio resumes after charge hide');
      t.equal(s.fish.phase, 'aim', 'returning to tab does not trigger an unintended cast');

      // 3. Active fish fight pauses completely while hidden (no slack-line loss or timer drift) and resumes cleanly
      await castTo(t, 0.5, 0.28);
      await t.game('act', 'forceBite', 'largemouth', 4.0);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 70, stamina: 1, surgeT: 99, jumpT: 99 } } });
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      await t.page.keyboard.down('ArrowLeft');
      s = await waitFor(t, (q) => q.fish.phase === 'fight' && q.fish.reel === true && q.fish.rod < 0 && q.fish.fight.t > 0.05 && q.audio.dragActive === true, 3000, 'fish fight active with holds');
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'audio suspended on hidden during fight');
      const fishT0 = s.fish.t;
      const fightT0 = s.fish.fight.t;
      const slackT0 = s.fish.fight.slackT;
      t.equal([s.hidden, s.looping, s.fish.reel, s.fish.rod, s.audio.dragActive], [true, false, false, 0, false], 'hidden tab releases holds, stops drag, and pauses fight loop');
      await t.waitFrames(6);
      s = await t.state();
      t.equal([s.fish.phase, s.looping, s.fish.t, s.fish.fight.t, s.fish.fight.slackT], ['fight', false, fishT0, fightT0, slackT0], 'fish fight timers and slackT stay frozen across frames while hidden');
      await t.page.keyboard.up('ArrowLeft');
      await t.page.keyboard.up(' ');
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      s = await waitFor(t, (q) => q.hidden === false && q.audio.state === 'running' && q.looping === true && q.fish.t > fishT0, 3000, 'fish fight resumes on visible');
      await t.game('act', 'land');
      await t.game('act', 'release');
      await t.game('act', 'leave');

      // 4. pagehide pauses boat run immediately and pageshow resumes it cleanly
      await t.game('act', 'select', 'h-garvan');
      await t.page.locator('#card [data-act="runTo"][data-id="h-garvan"]').click();
      s = await waitFor(t, (q) => q.day.run && q.day.run.t > 0.05 && q.audio.motorActive === true && q.looping === true, 3000, 'boat run active before pagehide');
      await t.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      s = await waitFor(t, (q) => q.audio.state === 'suspended', 2000, 'audio suspended immediately on pagehide');
      const hideRunT0 = s.day.run.t;
      t.equal([s.hidden, s.looping, s.audio.motorActive], [true, false, false], 'pagehide pauses loop and stops motor');
      await t.waitFrames(6);
      s = await t.state();
      t.equal([s.looping, s.day.run.t], [false, hideRunT0], 'boat run stays frozen after pagehide');
      await t.page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      s = await waitFor(t, (q) => q.hidden === false && q.audio.state === 'running' && (!q.day.run || q.day.run.t > hideRunT0), 3000, 'pageshow resumes boat run');
      await t.game('act', 'finishAnim');
    },
  },
  {
    name: 'phone landscape title fits 844x390 and safe-area insets protect HUD/bars/cards (W2-S4-11)',
    viewports: ['mobile'],
    async run(t) {
      const orig = t.page.viewportSize();
      try {
        // 1. Phone landscape 844x390: all 6 Title menu buttons (plus Resume when active) stay strictly inside viewport & >= 44 px
        await t.page.setViewportSize({ width: 844, height: 390 });
        await t.waitFrames(3);
        const checkTitleButtons = () => t.page.evaluate(() => {
          const btns = [...document.querySelectorAll('#scene-title .menu button')];
          return btns.map((b) => {
            const r = b.getBoundingClientRect();
            return {
              text: b.textContent.trim().replace(/\s+/g, ' '),
              top: Math.round(r.top),
              bottom: Math.round(r.bottom),
              left: Math.round(r.left),
              right: Math.round(r.right),
              w: Math.round(r.width),
              h: Math.round(r.height),
              inside: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
            };
          });
        });
        const btns = await checkTitleButtons();
        t.equal(btns.length, 6, 'Title renders all 6 menu buttons on 844x390 landscape');
        t.equal(btns.filter((b) => !b.inside), [], 'all 6 Title menu buttons fit strictly inside 844x390 frame');
        t.equal(btns.filter((b) => b.w < 44 || b.h < 44), [], 'all 6 Title menu buttons keep >= 44 px touch targets on landscape');
        await t.shot('01c-title-landscape-844x390');

        // 2. Verify env(safe-area-inset-*) rules exist in stylesheet and --sat/--sar/--sab/--sal actually pad #scenes > section, #hud, #mapbar, #card, #fishbar
        const cssCheck = await t.page.evaluate(() => {
          let cssText = '';
          for (const sheet of document.styleSheets) {
            try { for (const r of sheet.cssRules) cssText += r.cssText + '\n'; } catch (e) { /* ignore */ }
          }
          return {
            hasTop: /env\(safe-area-inset-top/.test(cssText),
            hasRight: /env\(safe-area-inset-right/.test(cssText),
            hasBottom: /env\(safe-area-inset-bottom/.test(cssText),
            hasLeft: /env\(safe-area-inset-left/.test(cssText),
          };
        });
        t.equal(cssCheck, { hasTop: true, hasRight: true, hasBottom: true, hasLeft: true }, 'stylesheet declares all four env(safe-area-inset-*) tokens');

        // Verify computed padding/offsets react to simulated notch insets across #scenes > section, #hud, #mapbar, #card, #fishbar
        await t.page.setViewportSize(orig);
        await t.waitFrames(2);
        const setSafe = (on) => t.page.evaluate((flag) => {
          const root = document.documentElement.style;
          if (flag) {
            root.setProperty('--sat', '20px');
            root.setProperty('--sar', '16px');
            root.setProperty('--sab', '24px');
            root.setProperty('--sal', '16px');
          } else {
            root.removeProperty('--sat');
            root.removeProperty('--sar');
            root.removeProperty('--sab');
            root.removeProperty('--sal');
          }
        }, on);

        await setSafe(true);
        const secPad = await t.page.evaluate(() => {
          const cs = getComputedStyle(document.getElementById('scene-title'));
          return [parseFloat(cs.paddingTop), parseFloat(cs.paddingRight), parseFloat(cs.paddingBottom), parseFloat(cs.paddingLeft)];
        });
        t.equal(secPad, [20, 16, 24, 16], '#scenes > section applies --sat/--sar/--sab/--sal padding');

        await quick(t, { lake: 'hamilton', month: 5 });
        await t.game('act', 'select', 'h-garvan');
        await t.waitFrames(2);
        const mapSafe = await t.page.evaluate(() => {
          const hud = getComputedStyle(document.getElementById('hud'));
          const mb = getComputedStyle(document.getElementById('mapbar'));
          const card = getComputedStyle(document.getElementById('card'));
          return {
            hudPadT: parseFloat(hud.paddingTop),
            hudPadL: parseFloat(hud.paddingLeft),
            hudPadR: parseFloat(hud.paddingRight),
            hudH: Math.round(document.getElementById('hud').getBoundingClientRect().height),
            mbBottom: parseFloat(mb.bottom),
            mbLeft: parseFloat(mb.left),
            mbRight: parseFloat(mb.right),
            cardBottom: parseFloat(card.bottom),
            cardLeft: parseFloat(card.left),
            cardRight: parseFloat(card.right),
          };
        });
        t.expect(mapSafe.hudPadT >= 24 && mapSafe.hudPadL >= 20 && mapSafe.hudPadR >= 20 && mapSafe.hudH >= 76, `#hud applies safe-area insets (${JSON.stringify(mapSafe)})`);
        t.expect(mapSafe.mbBottom >= 32 && mapSafe.mbLeft >= 24 && mapSafe.mbRight >= 24, `#mapbar applies safe-area insets (${JSON.stringify(mapSafe)})`);
        t.expect(mapSafe.cardBottom >= 116 && mapSafe.cardLeft >= 24 && mapSafe.cardRight >= 24, `#card applies safe-area insets (${JSON.stringify(mapSafe)})`);

        await fishAt(t, 'h-garvan');
        await t.waitFrames(2);
        const fishSafe = await t.page.evaluate(() => {
          const fb = getComputedStyle(document.getElementById('fishbar'));
          return {
            padB: parseFloat(fb.paddingBottom),
            padL: parseFloat(fb.paddingLeft),
            padR: parseFloat(fb.paddingRight),
            h: Math.round(document.getElementById('fishbar').getBoundingClientRect().height),
          };
        });
        t.expect(fishSafe.padB >= 32 && fishSafe.padL >= 24 && fishSafe.padR >= 24 && fishSafe.h >= 154, `#fishbar applies safe-area insets (${JSON.stringify(fishSafe)})`);
        await setSafe(false);
      } finally {
        await t.page.evaluate(() => {
          const root = document.documentElement.style;
          root.removeProperty('--sat'); root.removeProperty('--sar'); root.removeProperty('--sab'); root.removeProperty('--sal');
        });
        await t.page.setViewportSize(orig);
      }
    },
  },
  {
    name: 'in-place Setup, Settings, Journal, Shop updates and resize hygiene (W5-P-N01)',
    async run(t) {
      // 1. Title: window.resize and same-scene re-render do not rebuild DOM or burn Dock Notes
      await t.game('scene', 'title');
      const noteBefore = await t.page.evaluate(() => {
        const el = document.querySelector('#scene-title .note');
        window.__noteEl = el;
        return { text: el ? el.innerText : '', count: Object.keys(window.__game.getState().profile.journal.notes).length };
      });
      await t.page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.dispatchEvent(new Event('resize'));
      });
      const noteAfterResize = await t.page.evaluate(() => {
        const el = document.querySelector('#scene-title .note');
        return { sameEl: el === window.__noteEl, text: el ? el.innerText : '', count: Object.keys(window.__game.getState().profile.journal.notes).length };
      });
      t.equal(noteAfterResize, { sameEl: true, text: noteBefore.text, count: noteBefore.count }, 'window.resize keeps Title DOM node and Dock Notes untouched');
      // Same-scene re-render (setState on Title) caches UI.currentNote without burning another Dock Note
      await t.game('setState', { settings: { theme: 'dark' } });
      const noteAfterSameScene = await t.page.evaluate(() => ({
        text: document.querySelector('#scene-title .note')?.innerText || '',
        count: Object.keys(window.__game.getState().profile.journal.notes).length,
      }));
      t.equal(noteAfterSameScene, { text: noteBefore.text, count: noteBefore.count }, 'same-scene re-render preserves cached currentNote without mutating journal.notes');
      await t.game('setState', { settings: { theme: 'light' } });

      // 2. Setup ('pick'): in-place patching preserves exact button DOM node, focus, and scrollTop
      await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
      await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-setup [data-act="pick"][data-k="lake"][data-v="catherine"]');
        window.__setupBtn = btn;
        btn.focus();
      });
      await t.page.keyboard.press('Enter');
      const setupLake = await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-setup [data-act="pick"][data-k="lake"][data-v="catherine"]');
        return {
          sameEl: btn === window.__setupBtn,
          keptFocus: document.activeElement === btn,
          on: btn.classList.contains('on'),
          pressed: btn.getAttribute('aria-pressed'),
        };
      });
      t.equal(setupLake, { sameEl: true, keptFocus: true, on: true, pressed: 'true' }, 'Setup lake chip patches in-place and keeps keyboard focus');
      await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-setup [data-act="pick"][data-k="month"][data-v="12"]');
        window.__monthBtn = btn;
        btn.focus();
      });
      await t.page.keyboard.press('Enter');
      const setupMonth = await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-setup [data-act="pick"][data-k="month"][data-v="12"]');
        const hint = document.querySelector('#scene-setup .month-hint')?.textContent || '';
        return { sameEl: btn === window.__monthBtn, keptFocus: document.activeElement === btn, on: btn.classList.contains('on'), hasTrout: /trout/i.test(hint) };
      });
      t.equal(setupMonth, { sameEl: true, keptFocus: true, on: true, hasTrout: true }, 'Setup month chip updates .month-hint in-place while preserving focus');

      // 3. Settings ('set') + resize: preserves DOM node, focus, and scrollTop; resize never destroys #vol
      await t.game('scene', 'settings');
      await t.page.evaluate(() => {
        const sec = document.getElementById('scene-settings');
        sec.scrollTop = 40;
        const btn = sec.querySelector('[data-act="set"][data-k="theme"][data-v="dark"]');
        window.__setBtn = btn;
        window.__volEl = document.getElementById('vol');
        btn.focus();
      });
      await t.page.keyboard.press('Enter');
      const setDark = await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-settings [data-act="set"][data-k="theme"][data-v="dark"]');
        return {
          sameEl: btn === window.__setBtn,
          keptFocus: document.activeElement === btn,
          on: btn.classList.contains('on'),
          pressed: btn.getAttribute('aria-pressed'),
          theme: document.documentElement.dataset.theme,
        };
      });
      t.equal(setDark, { sameEl: true, keptFocus: true, on: true, pressed: 'true', theme: 'dark' }, 'Settings chip patches theme and active state in-place without dropping focus');
      await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-settings [data-act="set"][data-k="assist"]');
        window.__assistBtn = btn;
        btn.focus();
      });
      await t.page.keyboard.press('Enter');
      const setAssist = await t.page.evaluate(() => {
        const btn = document.querySelector('#scene-settings [data-act="set"][data-k="assist"]');
        return { sameEl: btn === window.__assistBtn, keptFocus: document.activeElement === btn, text: btn.textContent, pressed: btn.getAttribute('aria-pressed') };
      });
      t.equal(setAssist, { sameEl: true, keptFocus: true, text: 'On', pressed: 'true' }, 'Settings boolean toggle patches label/state in-place without dropping focus');
      await t.page.evaluate(() => window.dispatchEvent(new Event('resize')));
      t.equal(await t.page.evaluate(() => document.getElementById('vol') === window.__volEl && document.activeElement === window.__assistBtn), true, 'window.resize on Settings preserves #vol DOM node and active focus');
      await t.game('setState', { settings: { theme: 'light', assist: false } });

      // 4. Journal ('jtab'): preserves tab button node and focus while patching #journal-panel in-place
      await t.game('scene', 'journal');
      await t.page.evaluate(() => {
        const tab = document.querySelector('#scene-journal [role="tab"][data-v="records"]');
        window.__jTab = tab;
        tab.focus();
      });
      await t.page.keyboard.press('Enter');
      const jSwitch = await t.page.evaluate(() => {
        const tab = document.querySelector('#scene-journal [role="tab"][data-v="records"]');
        const panel = document.getElementById('journal-panel');
        return {
          sameEl: tab === window.__jTab,
          keptFocus: document.activeElement === tab,
          selected: tab.getAttribute('aria-selected'),
          labelledBy: panel && panel.getAttribute('aria-labelledby'),
          hasRecords: !!(panel && /Arkansas state records/i.test(panel.innerText)),
        };
      });
      t.equal(jSwitch, { sameEl: true, keptFocus: true, selected: 'true', labelledBy: 'jtab-records', hasRecords: true }, 'Journal tab switch preserves tab button node/focus and patches #journal-panel in-place');

      // 5. Shop ('buy'): patches .shop-row and .money in-place without rebuilding list or dropping focus to body
      await t.game('setState', { profile: { money: 1200, upgrades: { whetstone: false, reel: false } } });
      await t.game('scene', 'shop');
      await t.page.evaluate(() => {
        window.__reelRow = document.querySelector('#scene-shop .shop-row[data-shop-id="reel"]');
        const buyBtn = document.querySelector('#scene-shop [data-act="buy"][data-id="whetstone"]');
        buyBtn.focus();
      });
      await t.page.keyboard.press('Enter');
      const shopRes = await t.page.evaluate(() => {
        const whetRow = document.querySelector('#scene-shop .shop-row[data-shop-id="whetstone"]');
        const reelRow = document.querySelector('#scene-shop .shop-row[data-shop-id="reel"]');
        const ae = document.activeElement;
        return {
          sameSibling: reelRow === window.__reelRow,
          whetOwned: !!(whetRow && whetRow.querySelector('.owned')),
          money: document.querySelector('#scene-shop .page-h .money')?.textContent,
          notBody: ae !== document.body && document.getElementById('scene-shop').contains(ae),
          focusAct: ae && ae.dataset && ae.dataset.act,
        };
      });
      t.equal(shopRes, { sameSibling: true, whetOwned: true, money: '$950', notBody: true, focusAct: 'buy' }, 'Shop buy patches DOM in-place and moves focus cleanly to next Buy button instead of document.body');
      await t.page.evaluate(() => { delete window.__noteEl; delete window.__setupBtn; delete window.__monthBtn; delete window.__setBtn; delete window.__volEl; delete window.__assistBtn; delete window.__jTab; delete window.__reelRow; });
    },
  },
  {
    name: 'WASD + independent fight keys, slider focus/valuetext, Assist 1.8s/0.22 cast ring, and coarse-pointer hints (W5-S5-02)',
    async run(t) {
      // 1. Settings #vol slider: input:focus-visible rule exists + live aria-valuetext & output %
      await t.game('scene', 'settings');
      const hasInputFocusRule = await t.page.evaluate(() => {
        for (const sheet of document.styleSheets) {
          try {
            for (const r of sheet.cssRules) {
              if (r.selectorText && /input:focus-visible/.test(r.selectorText)) return true;
            }
          } catch (e) { /* ignore */ }
        }
        return false;
      });
      t.equal(hasInputFocusRule, true, 'stylesheet defines input:focus-visible focus ring');
      const vol0 = await t.page.evaluate(() => ({
        vt: document.getElementById('vol')?.getAttribute('aria-valuetext'),
        out: document.getElementById('vol-out')?.textContent,
      }));
      t.equal(vol0, { vt: '50%', out: '50%' }, '#vol initializes aria-valuetext and percentage readout to 50%');
      await t.page.locator('#vol').evaluate((el) => { el.value = '0.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      const vol1 = await t.page.evaluate(() => ({
        vt: document.getElementById('vol')?.getAttribute('aria-valuetext'),
        out: document.getElementById('vol-out')?.textContent,
      }));
      t.equal(vol1, { vt: '80%', out: '80%' }, '#vol updates aria-valuetext and percentage readout live on input');

      // 2. WASD map spot cycling + fishing aim + independent left/right fight steering + #fishbar in-place preservation
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.page.focus('#cv');
      await t.page.keyboard.press('d');
      let s = await t.state();
      const firstCard = s.ui.card;
      t.expect(!!firstCard, 'D key cycles map spot selection');
      await t.page.keyboard.press('d');
      s = await t.state();
      t.expect(s.ui.card !== firstCard, 'second D key advances map selection');

      await fishAt(t, 'h-docks');
      await t.page.evaluate(() => { window.__actEl = document.getElementById('action'); });
      await t.page.focus('#cv');
      const aim0 = (await t.state()).fish.aim;
      await t.page.keyboard.press('a');
      await t.page.keyboard.press('w');
      const aim1 = (await t.state()).fish.aim;
      t.expect(aim1.x < aim0.x - 0.01 && aim1.y < aim0.y - 0.01, `WASD moves fishing aim (${JSON.stringify(aim0)} -> ${JSON.stringify(aim1)})`);

      // 3. Assist mode cast ring (1.8 s period & 0.22 sweet-spot) vs standard (1.1 s & 0.15)
      // Standard mode at t=0.90 s: ringAt(0.90, 1.1) = 0.708 -> acc ~ 0.29
      await t.game('setState', { settings: { assist: false } });
      await t.game('pause');
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      await t.game('act', 'chargeAt', 0.90);
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.expect(s.fish.lastAcc < 0.45, `standard 1.1 s ring at 0.90 s is far from sweet-spot (${s.fish.lastAcc})`);

      // Assist mode at t=0.90 s (exact half of 1.8 s): ringAt(0.90, 1.8) = 0 -> acc = 1.0
      await t.game('setState', { settings: { assist: true }, fish: { phase: 'aim', flight: null, lureP: null, charge: null } });
      await t.page.keyboard.down(' ');
      await t.game('act', 'chargeAt', 0.90);
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.expect(s.fish.lastAcc >= 0.95, `Assist 1.8 s ring peaks at 0.90 s (${s.fish.lastAcc})`);

      // Assist mode at t=0.64 s: ringAt(0.64, 1.8) = 0.192 <= 0.22 sweet-spot -> acc >= 0.85 (real keydown/keyup, wall clock).
      // The sweet spot's edge is 0.6203 s: the old 0.62 s probe (ringAt 0.2204) sat 0.28 ms outside it and passed only on
      // the input latency between chargeAt and keyup, so it failed on a quiet machine (after-W4-B18 suite, acc 0.78).
      await t.game('setState', { fish: { phase: 'aim', flight: null, lureP: null, charge: null } });
      await t.page.keyboard.down(' ');
      await t.game('act', 'chargeAt', 0.64);
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.expect(s.fish.lastAcc >= 0.85, `Assist 0.22 sweet-spot rewards release at 0.64 s (${s.fish.lastAcc})`);
      // ...and the 0.22 edge itself, deterministically (a held charge of exact length, no wall clock; released by Space):
      // 0.63 s (ringAt 0.206) is inside -> >= 0.85; 0.61 s (ringAt 0.235) is outside -> plain 1 - r = 0.765 (< 0.85)
      for (const [hold, inside] of [[0.63, true], [0.61, false]]) {
        await t.game('setState', { fish: { phase: 'aim', flight: null, lureP: null, charge: null } });
        const aim = (await t.state()).fish.aim;
        await t.game('act', 'charge', aim.x, aim.y, hold);
        await t.page.keyboard.up(' ');
        s = await t.state();
        const plain = 1 - (1 + Math.cos((2 * Math.PI * hold) / 1.8)) / 2;
        if (inside) t.expect(s.fish.lastAcc >= 0.85, `Assist sweet spot holds at ${hold} s, inside the 0.22 edge (${s.fish.lastAcc})`);
        else t.expect(s.fish.lastAcc < 0.85 && Math.abs(s.fish.lastAcc - plain) <= 0.006, `Assist sweet spot ends at the 0.22 edge: ${hold} s scores the plain 1 - r = ${plain.toFixed(3)} (${s.fish.lastAcc})`);
      }

      // Assist mode auto-pops 0.9 s snags cleanly
      await t.game('setState', { fish: { phase: 'aim', flight: null, lureP: null, charge: null } });
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceSnag', 'brush');
      t.equal((await t.state()).fish.phase, 'snag', 'snag active before Assist auto-pop');
      await t.game('step', 15);
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'Assist mode auto-pops 0.9 s snag cleanly');

      // 4. Coarse-pointer '(or Enter)' hint gating in retrieve
      await t.game('setState', { settings: { assist: false }, profile: { onboarded: true }, fish: { msg: null, msgT: 0 } });
      await t.game('act', 'lure', 'crankS', 'shad');
      await t.game('step', 1);
      const retrieveTxt = (await t.state()).derived.status;
      if (t.viewport === 'mobile') {
        t.expect(!/\(or Enter\)/.test(retrieveTxt), `mobile touch retrieve hint omits "(or Enter)" (${retrieveTxt})`);
      } else {
        t.expect(/\(or Enter\)/.test(retrieveTxt), `desktop mouse retrieve hint includes "(or Enter)" (${retrieveTxt})`);
      }

      // 5. Fight steering: independent A/D + ArrowLeft/ArrowRight key tracking, #fishbar in-place node preservation, desktop hover-steer, mobile Fight Control Bar
      await t.game('act', 'forceBite', 'largemouth', 4.0);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 70, stamina: 1, surgeT: 99, jumpT: 99 } } });
      t.equal(await t.page.evaluate(() => document.getElementById('action') === window.__actEl), true, '#fishbar #action DOM node preserved in-place across aim->retrieve->bite->fight');
      await t.page.keyboard.down('a');
      await t.page.keyboard.down('d');
      t.equal((await t.state()).fish.rod, 1, 'pressing D while holding A steers right');
      await t.page.keyboard.up('a');
      t.equal((await t.state()).fish.rod, 1, 'releasing A while holding D keeps steering right');
      await t.page.keyboard.up('d');
      t.equal((await t.state()).fish.rod, 0, 'releasing D zeroes rod');
      if (t.viewport === 'desktop') {
        const lay = await t.game('act', 'layout');
        await t.page.mouse.move(lay.water.x + lay.water.w * 0.15, lay.water.y + lay.water.h * 0.5);
        s = await t.state();
        t.expect(s.fish.reel === false && s.fish.rod < -0.5, `desktop pointermove hover-steers rod left while not reeling (rod=${s.fish.rod})`);
      } else {
        const lay = await t.game('act', 'layout');
        t.expect(lay.steerLeft && lay.steerLeft.w >= 48 && lay.steerLeft.h >= 48, `mobile Pull Left pad >= 48 px (${JSON.stringify(lay.steerLeft)})`);
        t.expect(lay.action && lay.action.h >= 64, `mobile Fight action button >= 64 px (${JSON.stringify(lay.action)})`);
        t.expect(lay.steerRight && lay.steerRight.w >= 48 && lay.steerRight.h >= 48, `mobile Pull Right pad >= 48 px (${JSON.stringify(lay.steerRight)})`);
      }
      await t.game('resume');
      await t.page.evaluate(() => { delete window.__actEl; });
    },
  },
  {
    name: 'off-play #cv tabindex hygiene, non-color-only map pin overlays, roving Journal tabs, and dual live regions (W5-S5-03)',
    async run(t) {
      // 1. Off-play #cv tabindex is -1 (never receives Tab on Title/menus); strictly 0 on map and fish
      await t.game('scene', 'title');
      t.equal(await t.page.evaluate(() => document.getElementById('cv').tabIndex), -1, '#cv tabindex is -1 on Title');
      if (t.viewport === 'desktop') {
        for (let i = 0; i < 12; i++) {
          await t.page.keyboard.press('Tab');
          t.expect(await t.page.evaluate(() => document.activeElement && document.activeElement.id !== 'cv'), `Title Tab step ${i + 1} never leaks focus onto background #cv`);
        }
      }
      for (const sc of ['campaign', 'help', 'settings', 'journal']) {
        await t.game('scene', sc);
        t.equal(await t.page.evaluate(() => document.getElementById('cv').tabIndex), -1, `#cv tabindex is -1 on ${sc}`);
      }

      // 2. Journal roving ArrowLeft/ArrowRight/Home/End tabs + aria-controls/role=tabpanel + roving tabindex
      await t.game('scene', 'journal');
      const initTabs = await t.page.evaluate(() => {
        const tabs = [...document.querySelectorAll('#scene-journal [role="tab"]')];
        const panel = document.getElementById('journal-panel');
        return {
          count: tabs.length,
          zeroTabs: tabs.filter((b) => b.tabIndex === 0).map((b) => b.dataset.v),
          minusTabs: tabs.filter((b) => b.tabIndex === -1).length,
          allControls: tabs.every((b) => b.getAttribute('aria-controls') === 'journal-panel'),
          panelRole: panel && panel.getAttribute('role'),
          panelLabelledBy: panel && panel.getAttribute('aria-labelledby'),
        };
      });
      t.equal(initTabs, { count: 6, zeroTabs: ['species'], minusTabs: 5, allControls: true, panelRole: 'tabpanel', panelLabelledBy: 'jtab-species' }, 'Journal tablist initializes roving tabindex, aria-controls, and role=tabpanel');
      await t.page.locator('#jtab-species').focus();
      await t.page.keyboard.press('ArrowRight');
      t.equal(await t.page.evaluate(() => ({ id: document.activeElement?.id, ti: document.activeElement?.tabIndex, sel: document.activeElement?.getAttribute('aria-selected'), lbl: document.getElementById('journal-panel')?.getAttribute('aria-labelledby') })), { id: 'jtab-records', ti: 0, sel: 'true', lbl: 'jtab-records' }, 'ArrowRight roves to Records tab in-place');
      await t.page.keyboard.press('End');
      t.equal(await t.page.evaluate(() => ({ id: document.activeElement?.id, ti: document.activeElement?.tabIndex, lbl: document.getElementById('journal-panel')?.getAttribute('aria-labelledby') })), { id: 'jtab-history', ti: 0, lbl: 'jtab-history' }, 'End jumps to last Journal tab (History)');
      await t.page.keyboard.press('Home');
      t.equal(await t.page.evaluate(() => ({ id: document.activeElement?.id, ti: document.activeElement?.tabIndex, lbl: document.getElementById('journal-panel')?.getAttribute('aria-labelledby') })), { id: 'jtab-species', ti: 0, lbl: 'jtab-species' }, 'Home jumps back to first Journal tab (Species)');
      await t.page.keyboard.press('ArrowLeft');
      t.equal(await t.page.evaluate(() => ({ id: document.activeElement?.id, ti: document.activeElement?.tabIndex })), { id: 'jtab-history', ti: 0 }, 'ArrowLeft wraps from first tab to last tab');

      // 3. Map & Fish #cv tabindex === 0, dual live regions (#live assertive vs #live-polite FIFO queue), and non-color-only map pin overlays
      await quick(t, { mode: 'campaign', chapter: 'ch1', hour: 17 * 60, weather: { sky: 'clear' } });
      t.equal(await t.page.evaluate(() => document.getElementById('cv').tabIndex), 0, '#cv tabindex is 0 on map');
      const liveMeta = await t.page.evaluate(() => ({
        assertive: document.getElementById('live')?.getAttribute('aria-live'),
        polite: document.getElementById('live-polite')?.getAttribute('aria-live'),
        soundPressed: document.getElementById('btn-sound')?.getAttribute('aria-pressed'),
      }));
      t.equal(liveMeta, { assertive: 'assertive', polite: 'polite', soundPressed: 'false' }, 'dual #live (assertive) and #live-polite (polite) regions plus #btn-sound aria-pressed exist');

      // Force Carpenter Dam generation + pressured spot on Catherine to verify closed tailrace slash+X and pressured dashed ring
      const s0 = await t.state();
      const [g0] = s0.day.gen[0];
      await t.game('setState', { day: { clock: g0 + 5, spots: { 'c-docks': { pressure: 0.45, fished: true } } } });
      await t.waitFrames(2);
      let lay = await t.game('act', 'layout');
      const tailPin = lay.mapOverlay.pins.find((p) => p.id === 'c-tail');
      const docksPin = lay.mapOverlay.pins.find((p) => p.id === 'c-docks');
      const bluffPin = lay.mapOverlay.pins.find((p) => p.id === 'c-bluff');
      t.equal(tailPin && tailPin.closed && tailPin.closedOverlay, true, 'closed tailrace pin encodes diagonal slash + X overlay');
      t.equal(docksPin && docksPin.pressured && docksPin.pressuredRing, true, 'pressured spot pin encodes dashed outer ring overlay');
      t.equal(bluffPin && bluffPin.partnerPick, true, 'Ch. 1 Bluff Bank Bend encodes double-ring + star overlay');
      await t.shot('06i-map-pin-overlays-closed');

      // Map Arrow-cycle announces spots politely into #live-polite in FIFO order (>= 150 ms apart) without clobbering assertive #live
      await t.page.evaluate(() => {
        window.__politeLog = [];
        const el = document.getElementById('live-polite');
        if (window.__politeObs) window.__politeObs.disconnect();
        window.__politeObs = new MutationObserver(() => {
          const txt = (el.textContent || '').trim();
          if (txt) window.__politeLog.push({ txt, t: performance.now() });
        });
        window.__politeObs.observe(el, { childList: true, characterData: true, subtree: true });
      });
      await t.page.focus('#cv');
      await t.page.keyboard.press('ArrowRight');
      await t.page.keyboard.press('ArrowRight');
      await t.page.waitForFunction(() => window.__politeLog && window.__politeLog.length >= 2, null, { timeout: 2500 });
      const politeLog = await t.page.evaluate(() => {
        if (window.__politeObs) window.__politeObs.disconnect();
        const out = window.__politeLog.slice();
        delete window.__politeLog; delete window.__politeObs;
        return out;
      });
      t.expect(politeLog.length >= 2 && politeLog[0].txt !== politeLog[1].txt && (politeLog[1].t - politeLog[0].t) >= 120, `map Arrow cycling queues distinct spot announcements in #live-polite (${JSON.stringify(politeLog)})`);

      // Ouachita revealed brush pile encodes dashed sonar halo + diamond pip
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'revealAll');
      await t.waitFrames(2);
      lay = await t.game('act', 'layout');
      const brushPin = lay.mapOverlay.pins.find((p) => p.hidden);
      t.equal(brushPin && brushPin.revealedHalo, true, 'revealed Ouachita brush pile encodes dashed sonar halo + diamond pip');

      // Fish scene keeps #cv tabindex === 0 and assertive #live fires on bite
      await fishAt(t, 'o-geo');
      t.equal(await t.page.evaluate(() => document.getElementById('cv').tabIndex), 0, '#cv tabindex is 0 on fish');
      await t.game('pause');
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      await t.page.waitForFunction(() => /Bite!/.test(document.getElementById('live').textContent || ''), null, { timeout: 2000 });
      t.expect(/Bite!/.test(await t.page.locator('#live').textContent() || ''), 'urgent bite cue announces on assertive #live');
      await t.game('resume');
    },
  },
  {
    name: 'phone-landscape 844x390 Title grid and 220px right-rail fishing cockpit (W5-S3-01)',
    viewports: ['mobile'],
    async run(t) {
      const orig = t.page.viewportSize();
      try {
        // 1. Stylesheet declares @media (max-height: 460px) and (min-aspect-ratio: 11/10)
        const hasShortLandQuery = await t.page.evaluate(() => {
          for (const sheet of document.styleSheets) {
            try {
              for (const r of sheet.cssRules) {
                if (r.conditionText && /max-height:\s*460px/.test(r.conditionText) && /min-aspect-ratio:\s*11\s*\/\s*10/.test(r.conditionText)) return true;
              }
            } catch (e) { /* ignore */ }
          }
          return false;
        });
        t.equal(hasShortLandQuery, true, 'stylesheet defines @media (max-height: 460px) and (min-aspect-ratio: 11/10)');

        await t.page.setViewportSize({ width: 844, height: 390 });
        await t.waitFrames(3);

        // 2. Title at 844x390: all 6 buttons fit cleanly with >= 44px touch targets
        const titleBtns = await t.page.evaluate(() => [...document.querySelectorAll('#scene-title .menu button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent.trim().replace(/\s+/g, ' '), w: Math.round(r.width), h: Math.round(r.height), inside: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth };
        }));
        t.equal(titleBtns.length, 6, 'Title renders 6 buttons at 844x390');
        t.equal(titleBtns.filter((b) => !b.inside), [], 'all 6 Title buttons fit inside 844x390');
        t.equal(titleBtns.filter((b) => b.w < 44 || b.h < 44), [], 'all 6 Title buttons >= 44px at 844x390');

        // 3. Fishing spot at 844x390: 220px right rail for SONAR + #fishbar, >= 300px vertical water
        await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
        await fishAt(t, 'h-docks');
        await t.waitFrames(3);
        let lay = await t.game('act', 'layout');
        t.equal([lay.shortLand, lay.wide, lay.portrait], [true, false, false], '844x390 activates shortLand mode');
        t.expect(lay.water.h >= 300, `844x390 preserves >= 300px vertical casting water (got ${lay.water.h}px)`);
        t.equal(lay.sonar.w, 220, 'short-landscape SONAR sits in 220px right rail');
        t.expect(lay.sonar.x >= lay.water.x + lay.water.w, `SONAR sits strictly right of water (${lay.sonar.x} >= ${lay.water.x + lay.water.w})`);
        t.expect(lay.fishbar && Math.round(lay.fishbar.w) === 220, `short-landscape #fishbar sits in 220px right rail (${JSON.stringify(lay.fishbar)})`);
        t.expect(lay.fishbar.x >= lay.water.x + lay.water.w && lay.fishbar.y >= lay.sonar.y + lay.sonar.h, '#fishbar docks cleanly below SONAR in right rail');
        t.expect(lay.fishbar.y + lay.fishbar.h <= 390, `right-rail #fishbar fits inside 390px height (bottom=${Math.round(lay.fishbar.y + lay.fishbar.h)})`);
        t.equal(await touchTargets(t), [], 'all 844x390 fishing controls >= 44px');
        t.expect(lay.action && lay.action.h >= 64, `844x390 #action >= 64px (${lay.action && lay.action.h})`);
        await t.shot('42b-landscape-fish-844x390');

        // 4. Retrieve auto-collapses UNDERWATER to 44px toggle pill; fight uses compact rad=48 gauge + right-rail steering pads
        await t.game('pause');
        await castTo(t, 0.5, 0.35);
        lay = await t.game('act', 'layout');
        t.equal(lay.underwater, null, 'UNDERWATER auto-collapses on 844x390 short-landscape');
        t.expect(lay.uwBtn && lay.uwBtn.w >= 44 && lay.uwBtn.h >= 44, `844x390 UNDERWATER toggle pill >= 44px (${JSON.stringify(lay.uwBtn)})`);
        await t.game('act', 'forceBite', 'largemouth', 4.0);
        await t.game('act', 'setHook');
        await t.game('setState', { fish: { fight: { dist: 55, stamina: 0.85, heading: 1, surge: 0, surgeT: 99, jumpT: 99 } } });
        lay = await t.game('act', 'layout');
        t.expect(lay.steerLeft && lay.steerLeft.w >= 48 && lay.steerLeft.h >= 48 && lay.steerRight && lay.steerRight.w >= 48 && lay.steerRight.h >= 48, '844x390 fight steering pads >= 48px in right rail');
        t.expect(lay.fishbar.y + lay.fishbar.h <= 390, '844x390 fight rail fits inside 390px height');
        if (lay.fishHud && lay.fishHud.gauge) {
          t.equal(lay.fishHud.gauge.rad, 48, '844x390 radial gauge compacts to rad=48');
          t.expect(lay.fishHud.gauge.marginR >= 24 && lay.fishHud.gauge.dangerLabel.right <= lay.water.x + lay.water.w - 7, `844x390 gauge stays clear of right rail (${JSON.stringify(lay.fishHud.gauge)})`);
        }
        await t.shot('42c-landscape-fight-844x390');
        await t.game('resume');
      } finally {
        await t.page.setViewportSize(orig);
      }
    },
  },
  {
    name: 'live HUD/bar measurement, horizontal & vertical safe-area subtraction across portrait and landscape rail, and resize hygiene (W5-S3-02)',
    viewports: ['mobile'],
    async run(t) {
      const orig = t.page.viewportSize();
      const setSafe = (vals) => t.page.evaluate((v) => {
        const s = document.documentElement.style;
        if (!v) { s.removeProperty('--sat'); s.removeProperty('--sar'); s.removeProperty('--sab'); s.removeProperty('--sal'); return; }
        s.setProperty('--sat', v.t + 'px'); s.setProperty('--sar', v.r + 'px'); s.setProperty('--sab', v.b + 'px'); s.setProperty('--sal', v.l + 'px');
      }, vals);
      try {
        // 1. Portrait 390x844 with simulated notch/home-bar insets: L.hud, L.mapBottom, L.fishbarH, L.R, and L.SR reflect live measured rects & --sal/--sar
        await t.page.setViewportSize({ width: 390, height: 844 });
        await setSafe({ t: 24, r: 16, b: 28, l: 16 });
        await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
        await t.page.evaluate(() => window.dispatchEvent(new Event('resize')));
        await t.waitFrames(2);
        let lay = await t.game('act', 'layout');
        const mapDom = await t.page.evaluate(() => ({
          hudH: Math.ceil(document.getElementById('hud').getBoundingClientRect().height),
          mbTop: document.getElementById('mapbar').getBoundingClientRect().top,
        }));
        t.equal(lay.safe, { t: 24, r: 16, b: 28, l: 16 }, 'portrait reads live --sat/--sar/--sab/--sal pixels');
        t.equal(lay.hud, mapDom.hudH, `L.hud matches live measured #hud height (${lay.hud} === ${mapDom.hudH})`);
        t.expect(lay.hud >= 80, `L.hud includes top safe-area inset (${lay.hud}px)`);
        t.expect(lay.mapBottom >= Math.ceil(844 - mapDom.mbTop), `L.mapBottom matches live measured #mapbar (${lay.mapBottom}px)`);

        // Verify #modal applies safe-area insets
        await t.page.locator('#btn-menu').click();
        await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause modal open');
        const modPad = await t.page.evaluate(() => {
          const cs = getComputedStyle(document.getElementById('modal'));
          return [parseFloat(cs.paddingTop), parseFloat(cs.paddingRight), parseFloat(cs.paddingBottom), parseFloat(cs.paddingLeft)];
        });
        t.equal(modPad, [40, 32, 44, 32], '#modal applies --sat/--sar/--sab/--sal safe-area padding');
        await t.page.keyboard.press('Escape');

        // Portrait fishing: L.R & L.SR subtract --sal/--sar and live measured #fishbar height
        await fishAt(t, 'h-docks');
        await t.waitFrames(2);
        lay = await t.game('act', 'layout');
        const fbDomH = await t.page.evaluate(() => Math.ceil(document.getElementById('fishbar').getBoundingClientRect().height));
        t.equal(lay.fishbarH, fbDomH, `portrait L.fishbarH matches live measured #fishbar (${lay.fishbarH} === ${fbDomH})`);
        t.equal([lay.water.x, lay.water.y, lay.water.w], [16, lay.hud, 390 - 32], 'portrait water rect subtracts --sal/--sar and starts at live L.hud');
        t.equal(lay.sonar.x, 16 + 8, 'portrait SONAR shifts inward by --sal');
        t.equal(lay.sonar.w, 390 - 32 - 16, 'portrait SONAR width subtracts --sal + --sar');
        t.expect(lay.sonar.y + lay.sonar.h <= 844 - fbDomH, `portrait SONAR sits cleanly above live #fishbar (${lay.sonar.y + lay.sonar.h} <= ${844 - fbDomH})`);

        // 2. Short-landscape 844x390 with iPhone horizontal notch insets (--sal/--sar 44px, --sab 21px)
        await t.page.setViewportSize({ width: 844, height: 390 });
        await setSafe({ t: 0, r: 44, b: 21, l: 44 });
        await t.page.evaluate(() => window.dispatchEvent(new Event('resize')));
        await t.waitFrames(2);
        lay = await t.game('act', 'layout');
        t.equal(lay.shortLand, true, '844x390 with safe-area stays in shortLand mode');
        t.equal(lay.water.x, 44, 'short-landscape water rect starts at --sal (44px)');
        t.expect(lay.water.h >= 300, `short-landscape water preserves >= 300px even with 21px home bar (${lay.water.h}px)`);
        t.equal(lay.sonar.x + lay.sonar.w, 844 - 8 - 44, 'short-landscape right-rail SONAR shifts inward by --sar');
        t.expect(lay.water.x + lay.water.w <= lay.sonar.x, `short-landscape water stops cleanly left of right-rail SONAR (${lay.water.x + lay.water.w} <= ${lay.sonar.x})`);
        t.expect(lay.fishbar && Math.round(lay.fishbar.x + lay.fishbar.w) <= 844 - 44, `short-landscape #fishbar shifts inward by --sar (right=${lay.fishbar && Math.round(lay.fishbar.x + lay.fishbar.w)})`);

        // 3. window.resize updates canvas/layout metrics without calling ui.renderScene() or burning Dock Notes
        await t.game('scene', 'title');
        const beforeResize = await t.page.evaluate(() => {
          window.__w5TitleWrap = document.querySelector('#scene-title .title-wrap');
          return Object.keys(window.__game.getState().profile.journal.notes).length;
        });
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.waitFrames(2);
        const afterResize = await t.page.evaluate(() => {
          const same = document.querySelector('#scene-title .title-wrap') === window.__w5TitleWrap;
          delete window.__w5TitleWrap;
          return { same, notes: Object.keys(window.__game.getState().profile.journal.notes).length };
        });
        t.equal(afterResize, { same: true, notes: beforeResize }, 'window.resize preserves Title DOM and burns zero Dock Notes');
      } finally {
        await setSafe(null);
        await t.page.setViewportSize(orig);
      }
    },
  },
  {
    name: '130% text-scale #fishbar cap & stacked lure button, balanced flex:1 .segs, and <=2-line #status (W5-S3-04)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, settings: { textScale: 1.3 } });
      await fishAt(t, 'h-hump');
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      await t.waitFrames(2);
      const lay = await t.game('act', 'layout');

      const info = await t.page.evaluate(() => {
        const fb = document.getElementById('fishbar');
        const fbCs = getComputedStyle(fb);
        const lure = fb.querySelector('.btn.lure');
        const lureCs = getComputedStyle(lure);
        const lname = lure.querySelector('.lname');
        const lcol = lure.querySelector('.lcol');
        const lnR = lname.getBoundingClientRect();
        const lcR = lcol.getBoundingClientRect();
        const segs = fb.querySelector('.segs');
        const segsR = segs.getBoundingClientRect();
        const segBtns = [...segs.querySelectorAll('.seg')].map((b) => {
          const r = b.getBoundingClientRect();
          return { fg: getComputedStyle(b).flexGrow, w: Math.round(r.width), right: Math.round(r.right) };
        });
        const st = document.getElementById('status');
        const stCs = getComputedStyle(st);
        const stR = st.getBoundingClientRect();
        const stPadV = parseFloat(stCs.paddingTop) + parseFloat(stCs.paddingBottom) + parseFloat(stCs.borderTopWidth) + parseFloat(stCs.borderBottomWidth);
        const stLh = parseFloat(stCs.lineHeight) || parseFloat(stCs.fontSize) * 1.25;
        return {
          fbFont: parseFloat(fbCs.fontSize),
          lurePadTop: parseFloat(lureCs.paddingTop),
          lurePadBot: parseFloat(lureCs.paddingBottom),
          lureStacked: lcR.top >= lnR.bottom - 2,
          lnameTrunc: lname.scrollWidth > lname.clientWidth + 1,
          lcolTrunc: lcol.scrollWidth > lcol.clientWidth + 1,
          lnameText: lname.textContent,
          lcolText: lcol.textContent,
          segsRight: Math.round(segsR.right),
          segBtns,
          stH: Math.round(stR.height),
          stMaxTwoLines: Math.ceil(stLh * 2 + stPadV + 3),
          stText: st.textContent,
        };
      });

      t.expect(info.fbFont <= 15 * 1.12 + 0.3, `#fishbar font scale capped at min(--ts, 1.12) (got ${info.fbFont.toFixed(1)}px)`);
      t.equal(info.segBtns.every((b) => b.fg === '1'), true, '.seg buttons use flex: 1 across Slow/Med/Fast');
      t.expect(Math.abs(info.segBtns[0].w - info.segBtns[2].w) <= 3 && Math.abs(info.segBtns[2].right - info.segsRight) <= 4, `Slow/Med/Fast fill .segs evenly without dead space (${JSON.stringify(info.segBtns)}, segsRight=${info.segsRight})`);
      t.equal([info.lnameTrunc, info.lcolTrunc], [false, false], `130% lure button shows full "${info.lnameText}" / "${info.lcolText}" without truncation`);
      t.equal(info.lureStacked, true, '.btn.lure stacks lure name cleanly above color');
      t.expect(Math.abs(info.lurePadTop - info.lurePadBot) <= 2, `.btn.lure uses centered vertical padding (top=${info.lurePadTop}, bot=${info.lurePadBot})`);
      t.expect(info.stH <= info.stMaxTwoLines && info.stH <= 72, `130% aim #status stays <= 2 lines (${info.stH}px <= ${info.stMaxTwoLines}px: "${info.stText}")`);
      if (t.viewport === 'mobile') {
        t.expect(lay.sonar.y + lay.sonar.h <= lay.fishbar.y + 1, `130% mobile SONAR clears auto-height #fishbar (${lay.sonar.y + lay.sonar.h} <= ${Math.round(lay.fishbar.y)})`);
        t.equal(await touchTargets(t), [], '130% mobile fishing controls stay >= 44px');
      }
      await t.shot('41c-w5-s3-04-large-fish');

      // Retrieve at 130% text scale: #status stays <= 2 lines and uses touch-specific copy on mobile
      await t.game('pause');
      await castTo(t, 0.5, 0.35);
      await t.waitFrames(2);
      const retSt = await t.page.evaluate(() => {
        const st = document.getElementById('status');
        const cs = getComputedStyle(st);
        const r = st.getBoundingClientRect();
        const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
        const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
        return { h: Math.round(r.height), max2: Math.ceil(lh * 2 + padV + 3), txt: st.textContent };
      });
      t.expect(retSt.h <= retSt.max2 && retSt.h <= 72, `130% retrieve #status stays <= 2 lines (${retSt.h}px <= ${retSt.max2}px: "${retSt.txt}")`);
      if (t.viewport === 'mobile') t.expect(!/\(or Enter\)/.test(retSt.txt), `mobile retrieve #status uses touch-specific copy (${retSt.txt})`);
      await t.game('resume');
    },
  },
  {
    name: 'mobile HUD compression, 320px #mapbar top-left lake pill, and shallow RELEASE/BITE! #status clamp (W5-P-N04)',
    async run(t) {
      const orig = t.page.viewportSize();
      const measureHudMap = () => t.page.evaluate(() => {
        const hud = document.getElementById('hud');
        const hudR = hud.getBoundingClientRect();
        const help = document.getElementById('btn-help');
        const helpCs = getComputedStyle(help);
        const helpR = help.getBoundingClientRect();
        const soundR = document.getElementById('btn-sound').getBoundingClientRect();
        const bCs = getComputedStyle(document.querySelector('#hud-well b'));
        const mb = document.getElementById('mapbar');
        const mbR = mb.getBoundingClientRect();
        const ln = mb.querySelector('.lakename');
        const lnR = ln ? ln.getBoundingClientRect() : null;
        const st = document.getElementById('status');
        const stR = st && !st.hidden ? st.getBoundingClientRect() : null;
        const btns = [...mb.querySelectorAll('.mapbar-btns .btn')].map((b) => {
          const r = b.getBoundingClientRect();
          return { txt: b.innerText.replace(/\s+/g, ' ').trim(), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };
        });
        return {
          vw: innerWidth,
          hudOverflow: hud.scrollWidth > hud.clientWidth + 1,
          hudScrollW: hud.scrollWidth,
          hudClientW: hud.clientWidth,
          hudBottom: Math.round(hudR.bottom),
          soundRight: Math.round(soundR.right),
          helpVisible: helpCs.display !== 'none' && helpR.width > 0 && helpR.height > 0,
          helpW: Math.round(helpR.width),
          helpH: Math.round(helpR.height),
          bOverflow: bCs.overflow,
          bEllipsis: bCs.textOverflow,
          clockTxt: document.getElementById('hud-clock').innerText.replace(/\s+/g, ' ').trim(),
          wellTxt: document.getElementById('hud-well').innerText.replace(/\s+/g, ' ').trim(),
          wxTxt: document.getElementById('hud-wx').innerText.replace(/\s+/g, ' ').trim(),
          wxAria: document.getElementById('hud-wx').getAttribute('aria-label') || '',
          mbOverflow: mb.scrollWidth > mb.clientWidth + 1,
          mbTop: Math.round(mbR.top),
          mbRight: Math.round(mbR.right),
          lnR: lnR ? { x: Math.round(lnR.x), y: Math.round(lnR.y), w: Math.round(lnR.width), h: Math.round(lnR.height), right: Math.round(lnR.right), bottom: Math.round(lnR.bottom) } : null,
          stBottom: stR ? Math.round(stR.bottom) : 0,
          btns,
        };
      });

      const fillFreeWell = async () => {
        const fish = [
          ...Array.from({ length: 10 }, () => ({ sp: 'largemouth', w: 2.5, by: 'you' })),
          ...Array.from({ length: 30 }, () => ({ sp: 'whiteCrappie', w: 1.0, by: 'you' })),
        ];
        await t.game('setState', { day: { livewell: fish } });
        await t.waitFrames(2);
      };

      try {
        // 1. Free Fish (10 bass, 30 crappie) on desktop vs <=520px mobile viewports
        await quick(t, { mode: 'free', lake: 'hamilton', month: 5, hour: 7 * 60 + 6, weather: { sky: 'clear', hi: 65, lo: 55, water: 73 }, seed: 54 });
        await t.game('act', 'runTo', 'h-channel');
        await t.game('act', 'finishAnim');
        await fillFreeWell();
        let m = await measureHudMap();

        t.equal([m.bOverflow, m.bEllipsis], ['hidden', 'ellipsis'], '.hud-item b applies overflow: hidden and text-overflow: ellipsis');
        if (t.viewport === 'desktop') {
          t.expect(/10 bass · 30 crappie/.test(m.wellTxt), `desktop Free Fish keeps full livewell label (${m.wellTxt})`);
          t.expect(/AM|PM/.test(m.clockTxt), `desktop keeps full AM/PM clock (${m.clockTxt})`);
          t.expect(/water 73° est\./.test(m.wxTxt), `desktop keeps full water temp label (${m.wxTxt})`);
          t.expect(m.lnR && m.lnR.y >= m.mbTop - 2, `desktop keeps .lakename inline inside #mapbar (${JSON.stringify(m.lnR)}, mbTop=${m.mbTop})`);
        } else {
          // 390x844 @ 100%: compressed Free Fish '10B · 30C', compact clock/weather, #btn-help visible (44x44), top-left .lakename pill below #hud, 3 >=44px #mapbar buttons
          t.expect(/10B · 30C/.test(m.wellTxt), `390px mobile compresses Free Fish livewell to '10B · 30C' (${m.wellTxt})`);
          t.expect(/\d:\d\d[ap]/.test(m.clockTxt) && /til \d:\d\d·\dm/.test(m.clockTxt), `390px mobile compresses clock (${m.clockTxt})`);
          t.expect(/\d+°/.test(m.wxTxt) && !/°F/.test(m.wxTxt) && /73° wtr/.test(m.wxTxt), `390px mobile compresses weather (${m.wxTxt})`);
          t.expect(/est\./.test(m.wxAria), `mobile #hud-wx aria-label preserves est. (${m.wxAria})`);
          t.equal(m.helpVisible && m.helpW >= 44 && m.helpH >= 44, true, `390px @ 100% shows 44x44 #btn-help (${m.helpW}x${m.helpH})`);
          t.expect(!m.hudOverflow && m.soundRight <= m.vw + 1, `390px Free Fish #hud fits with zero overflow (scroll=${m.hudScrollW}/${m.hudClientW}, soundRight=${m.soundRight}/${m.vw})`);
          t.expect(!!m.lnR && m.lnR.y >= m.hudBottom && m.lnR.bottom < m.mbTop && m.lnR.right < m.vw - 56, `390px .lakename sits as top-left pill below #hud (${JSON.stringify(m.lnR)}, hudBottom=${m.hudBottom}, mbTop=${m.mbTop})`);
          t.equal(m.btns.length, 3, 'bottom #mapbar has 3 buttons (Spots, Scan, Call it a day)');
          t.equal(m.btns.every((b) => b.w >= 44 && b.h >= 44 && b.right <= m.vw + 1 && Math.abs(b.y - m.btns[0].y) <= 2), true, `390px #mapbar fits 3 >=44px buttons on 1 row (${JSON.stringify(m.btns)})`);
          const layMap = await t.game('act', 'layout');
          const lp = layMap.mapOverlay && layMap.mapOverlay.exclusions && layMap.mapOverlay.exclusions.lakePill;
          t.expect(!!lp, 'top-left .lakename pill registered in map label exclusions');
          const ov = lp ? (layMap.mapOverlay.labels || []).filter((l) => !(l.x1 <= lp.x0 || l.x0 >= lp.x1 || l.y1 <= lp.y0 || l.y0 >= lp.y1)) : [];
          t.equal(ov.length, 0, `zero map labels overlap top-left .lakename pill (${JSON.stringify(ov)})`);
          await t.shot('08b-w5-p-n04-mobile-hud-map');

          // 360x740 @ 115% textScale: #btn-help still visible (>=44px) with zero HUD overflow
          await t.page.setViewportSize({ width: 360, height: 740 });
          await t.game('setState', { settings: { textScale: 1.15 } });
          await t.waitFrames(3);
          m = await measureHudMap();
          t.equal(m.helpVisible && m.helpW >= 44 && m.helpH >= 44, true, `360px @ 115% keeps 44x44 #btn-help visible (${m.helpW}x${m.helpH})`);
          t.expect(!m.hudOverflow && m.soundRight <= m.vw + 1, `360px @ 115% Free Fish #hud has zero overflow (scroll=${m.hudScrollW}/${m.hudClientW}, soundRight=${m.soundRight}/${m.vw})`);

          // 390x844 @ 130% textScale: #btn-help folds out of #hud (CD-WF5-08) with zero HUD overflow
          await t.page.setViewportSize({ width: 390, height: 844 });
          await t.game('setState', { settings: { textScale: 1.3 } });
          await t.waitFrames(3);
          m = await measureHudMap();
          t.equal(m.helpVisible, false, '390px @ 130% folds #btn-help into Pause menu (CD-WF5-08)');
          t.expect(!m.hudOverflow && m.soundRight <= m.vw + 1, `390px @ 130% #hud has zero overflow (scroll=${m.hudScrollW}/${m.hudClientW}, soundRight=${m.soundRight}/${m.vw})`);

          // 320x568 @ 100%: #btn-help folds out (CD-WF5-08), zero HUD overflow, 3 >=44px #mapbar buttons fit on 1 row
          await t.page.setViewportSize({ width: 320, height: 568 });
          await t.game('setState', { settings: { textScale: 1 } });
          await t.waitFrames(3);
          m = await measureHudMap();
          t.equal(m.helpVisible, false, '320px folds #btn-help into Pause menu (CD-WF5-08)');
          t.expect(!m.hudOverflow && m.soundRight <= m.vw + 1, `320px Free Fish #hud has zero overflow (scroll=${m.hudScrollW}/${m.hudClientW}, soundRight=${m.soundRight}/${m.vw})`);
          t.expect(!m.mbOverflow && m.btns.every((b) => b.w >= 44 && b.h >= 44 && b.right <= m.vw + 1 && Math.abs(b.y - m.btns[0].y) <= 2), `320px #mapbar fits 3 >=44px buttons on 1 row (${JSON.stringify(m.btns)})`);
          await t.shot('08c-w5-p-n04-320-freefish');

          // 320x568 Tournament (2-day Finale): compact clock 'in 2:00·Xm', top-left 'Lake Hamilton · day 1/2' pill clears compass, 3 buttons fit on 1 row
          await quick(t, { lake: 'hamilton', month: 9, tier: 'finale', hour: 7 * 60 + 6, weather: { sky: 'clear', hi: 65, lo: 55, water: 73 }, seed: 55 });
          await t.game('act', 'runTo', 'h-channel');
          await t.game('act', 'finishAnim');
          await t.waitFrames(2);
          m = await measureHudMap();
          t.expect(/7:\d\da/.test(m.clockTxt) && /in 2:00·\dm/.test(m.clockTxt), `320px tournament clock uses compact '7:xxa'/'in 2:00·Xm' (${m.clockTxt})`);
          t.expect(!m.hudOverflow && m.soundRight <= m.vw + 1, `320px tournament #hud fits cleanly (scroll=${m.hudScrollW}/${m.hudClientW})`);
          t.expect(!!m.lnR && m.lnR.y >= m.hudBottom && m.lnR.right < m.vw - 56, `320px 2-day .lakename pill clears compass (${JSON.stringify(m.lnR)})`);
          t.expect(m.btns.every((b) => b.w >= 44 && b.h >= 44 && b.right <= m.vw + 1 && Math.abs(b.y - m.btns[0].y) <= 2), `320px tournament #mapbar fits 3 >=44px buttons on 1 row (${JSON.stringify(m.btns)})`);

          // Ch. 1 onboarding with #status visible on scene-map: top-left .lakename shifts cleanly below #status
          await t.page.setViewportSize({ width: 390, height: 844 });
          await t.game('setState', { profile: { onboarded: false } });
          await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 56, start: true });
          await t.waitFrames(3);
          m = await measureHudMap();
          t.expect(m.stBottom > m.hudBottom && m.lnR && m.lnR.y >= m.stBottom, `Ch. 1 onboarding .lakename pill clears map #status (ln.y=${m.lnR && m.lnR.y} >= stBottom=${m.stBottom})`);
        }

        // 2. Top-edge Canvas RELEASE and BITE! '!' badge clamping below #status (both 3D and 2D fallback)
        const checkCues = async (modeLabel) => {
          await t.game('pause');
          // Shallow top-edge & far-left aim during sweet-spot charge (direct state so RELEASE hits top/edge clamp)
          await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null, charge: 0.55, aim: { x: 0.5, y: 0.05 } } });
          await t.waitFrames(2);
          const stBotAim = await t.page.evaluate(() => Math.ceil(document.getElementById('status').getBoundingClientRect().bottom));
          let lay = await t.game('act', 'layout');
          let rel = lay.fishHud && lay.fishHud.release;
          t.expect(!!rel && rel.cx >= lay.water.x + 28 && rel.cx <= lay.water.x + lay.water.w - 28 && rel.cy >= stBotAim + 24 && rel.cy <= lay.water.y + lay.water.h - 24, `${modeLabel} shallow center RELEASE clamped below #status (${JSON.stringify(rel)}, stBot=${stBotAim}, R=${JSON.stringify(lay.water)})`);

          await t.game('setState', { fish: { phase: 'aim', charge: 0.55, aim: { x: 0.01, y: 0.05 } } });
          await t.waitFrames(2);
          lay = await t.game('act', 'layout');
          rel = lay.fishHud && lay.fishHud.release;
          t.expect(!!rel && rel.cx >= lay.water.x + 28 && rel.cx <= lay.water.x + lay.water.w - 28 && rel.cy >= stBotAim + 24 && rel.cy <= lay.water.y + lay.water.h - 24, `${modeLabel} shallow edge RELEASE clamped inside X & below #status (${JSON.stringify(rel)})`);

          // Shallow shoreline BITE! '!' badge (center + far-left edge)
          await t.game('setState', { fish: { phase: 'retrieve', charge: null, lureP: { x: 0.5, y: 0.08, depth: 1.0 } } });
          await t.game('act', 'forceBite', 'largemouth', 3.5);
          await t.waitFrames(2);
          const stBotBite = await t.page.evaluate(() => Math.ceil(document.getElementById('status').getBoundingClientRect().bottom));
          lay = await t.game('act', 'layout');
          let bt = lay.fishHud && lay.fishHud.bite;
          t.expect(!!bt && bt.cx >= lay.water.x + 28 && bt.cx <= lay.water.x + lay.water.w - 28 && bt.cy >= stBotBite + 24 && bt.cy <= lay.water.y + lay.water.h - 24 && (bt.cy - bt.r) > stBotBite, `${modeLabel} shallow BITE! '!' badge clears #status (${JSON.stringify(bt)}, stBot=${stBotBite})`);
          if (modeLabel === '3D') await t.shot('11b-w5-p-n04-shallow-bite-clamp', { wait: false });

          await t.game('setState', { fish: { lureP: { x: 0.02, y: 0.06, depth: 1.0 } } });
          await t.waitFrames(2);
          lay = await t.game('act', 'layout');
          bt = lay.fishHud && lay.fishHud.bite;
          t.expect(!!bt && bt.cx >= lay.water.x + 28 && bt.cx <= lay.water.x + lay.water.w - 28 && bt.cy >= stBotBite + 24 && bt.cy <= lay.water.y + lay.water.h - 24, `${modeLabel} far-left shallow BITE! '!' badge stays clamped inside R & below #status (${JSON.stringify(bt)})`);
        };

        await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 57, settings: { textScale: 1, graphics: 'auto' } });
        await fishAt(t, 'h-docks');
        await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready');
        await checkCues('3D');

        await t.game('setState', { settings: { graphics: '2d' } });
        await t.waitFrames(2);
        await checkCues('2D');
      } finally {
        await t.game('setState', { settings: { textScale: 1, graphics: 'auto' } });
        await t.game('resume');
        await t.page.setViewportSize(orig);
      }
    },
  },
  {
    name: 'Cedar, Brass & Field-Guide Paper CSS motion grammar, spatial entrances, one-shot livewell flash, and restrained .ph-bite ring-glow (W5-S4-01)',
    async run(t) {
      await t.game('setState', { settings: { motion: 'full' } });
      await t.game('scene', 'title');

      // 1. Unified 4-token timing table, easing curves, compositor-only transitions, hover/active rules, and restrained <=1.03 .ph-bite ring-glow
      const cssAudit = await t.page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const btn = document.querySelector('#scene-title .btn.primary');
        const btnCs = getComputedStyle(btn);
        let rules = [];
        const walk = (list) => {
          for (const r of list) {
            rules.push(r);
            if (r.cssRules) walk(r.cssRules);
          }
        };
        for (const sheet of document.styleSheets) {
          try { walk(sheet.cssRules); } catch (e) { /* ignore */ }
        }
        const cssAll = rules.map((r) => r.cssText || '').join('\n');
        // Check all transition-property and keyframe properties strictly stay within compositor allowlist
        const badAnimProps = [];
        for (const r of rules) {
          if (r.type === CSSRule.KEYFRAME_RULE) {
            for (const prop of ['width', 'height', 'top', 'left', 'margin', 'padding', 'grid-template-rows']) {
              if (r.style.getPropertyValue(prop)) badAnimProps.push(`${r.parentRule?.name}:${prop}`);
            }
          }
        }
        const biteKf = rules.find((r) => r.type === CSSRule.KEYFRAMES_RULE && r.name === 'bite-ring');
        const biteText = biteKf ? biteKf.cssText : '';
        const scaleMatches = [...biteText.matchAll(/scale\(([\d.]+)\)/g)].map((m) => parseFloat(m[1]));
        return {
          tPress: root.getPropertyValue('--t-press').trim(),
          tFast: root.getPropertyValue('--t-fast').trim(),
          tPanel: root.getPropertyValue('--t-panel').trim(),
          tCeremony: root.getPropertyValue('--t-ceremony').trim(),
          easeDetent: root.getPropertyValue('--ease-detent').trim(),
          easeSheet: root.getPropertyValue('--ease-sheet').trim(),
          easeExit: root.getPropertyValue('--ease-exit').trim(),
          btnTransProps: btnCs.transitionProperty,
          btnTransDur: btnCs.transitionDuration,
          hasActiveDetent: /:active:not\(:disabled\)[^}]*scale\(0\.975\)/.test(cssAll),
          hasHoverMedia: /@media\s*\(hover:\s*hover\)/.test(cssAll),
          hasToastShow: /#toast\.show\s*\{[^}]*toast-in/.test(cssAll),
          hasLivewellDrop: /#livewell-drawer[^}]*drawer-drop/.test(cssAll),
          badAnimProps,
          biteMaxScale: scaleMatches.length ? Math.max(...scaleMatches) : 0,
        };
      });
      t.equal([cssAudit.tPress, cssAudit.tFast, cssAudit.tPanel, cssAudit.tCeremony], ['45ms', '120ms', '180ms', '240ms'], 'ONE 4-token timing table declared in :root');
      t.expect(/cubic-bezier\(0\.2,\s*0\.85,\s*0\.3,\s*1(\.0)?\)/.test(cssAudit.easeDetent) && /cubic-bezier\(0\.16,\s*1(\.0)?,\s*0\.3,\s*1(\.0)?\)/.test(cssAudit.easeSheet) && /cubic-bezier\(0\.4,\s*0(\.0)?,\s*1(\.0)?,\s*1(\.0)?\)/.test(cssAudit.easeExit), `zero-overshoot easing tokens locked (${cssAudit.easeDetent} / ${cssAudit.easeSheet} / ${cssAudit.easeExit})`);
      t.expect(/transform/.test(cssAudit.btnTransProps) && /background-color/.test(cssAudit.btnTransProps) && /0\.045s/.test(cssAudit.btnTransDur), `buttons wire compositor-only press/fast transitions (${cssAudit.btnTransProps} @ ${cssAudit.btnTransDur})`);
      t.equal([cssAudit.hasActiveDetent, cssAudit.hasHoverMedia, cssAudit.hasToastShow, cssAudit.hasLivewellDrop, cssAudit.badAnimProps.length], [true, true, true, true, 0], 'tactile press detents, hover lift, #toast.show, #livewell-drawer, and zero layout-thrashing keyframes present');
      t.expect(cssAudit.biteMaxScale > 1 && cssAudit.biteMaxScale <= 1.03, `.ph-bite ring-glow scale capped <= 1.03 (got ${cssAudit.biteMaxScale})`);

      // 2. Spatial-origin entrances on #card, #livewell-drawer, #toast.show, and steady non-flashing #hud-clock.warn + one-shot 220ms #hud-well flash
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 74, settings: { motion: 'full' } });
      await t.game('act', 'select', 'h-garvan');
      const cardAnim = await t.page.evaluate(() => getComputedStyle(document.getElementById('card')).animationName);
      t.equal(cardAnim, t.viewport === 'desktop' ? 'card-in-x' : 'card-in-y', `#card uses viewport-matched spatial-origin entrance (${cardAnim})`);

      await t.page.locator('#mapbar [data-act="scan"]').click();
      const toastAnim = await t.page.evaluate(() => {
        const el = document.getElementById('toast');
        const cs = getComputedStyle(el);
        return { show: el.classList.contains('show'), anim: cs.animationName, dur: cs.animationDuration };
      });
      t.equal(toastAnim, { show: true, anim: 'toast-in', dur: '0.18s' }, '#toast.show animates with 180ms spatial toast-in');

      await t.page.locator('#hud-well').click();
      await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell drawer open');
      const lwAnim = await t.page.evaluate(() => {
        const el = document.getElementById('livewell-drawer');
        return el ? { id: el.id, anim: getComputedStyle(el).animationName, dur: getComputedStyle(el).animationDuration } : null;
      });
      t.equal(lwAnim, { id: 'livewell-drawer', anim: 'drawer-drop', dur: '0.18s' }, '#livewell-drawer drops cleanly from #hud-well in 180ms');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // Steady non-flashing #hud-clock.warn (zero animation) + one-shot 220ms Gold livewell flash when kept weight rises
      const s0 = await t.state();
      await t.game('setState', { day: { clock: s0.day.end - 10 } });
      const clockWarn = await t.page.evaluate(() => {
        const el = document.getElementById('hud-clock');
        const cs = getComputedStyle(el);
        return { warn: el.classList.contains('warn'), anim: cs.animationName };
      });
      t.equal(clockWarn, { warn: true, anim: 'none' }, '#hud-clock.warn uses steady high-contrast styling with zero flashing animation');

      await t.game('act', 'keepFish', { sp: 'largemouth', w: 3.8 });
      const wellFlash = await t.page.evaluate(() => {
        // renderHUD runs on next state sync; trigger immediately via setState/layout if needed
        const el = document.getElementById('hud-well');
        return { cls: el.classList.contains('well-flash'), anim: getComputedStyle(el).animationName, iter: getComputedStyle(el).animationIterationCount, dur: getComputedStyle(el).animationDuration };
      });
      // Allow 1 frame for render() HUD sync if keepFish hasn't painted yet
      let wf = wellFlash;
      if (!wf.cls) {
        await t.waitFrames(2);
        wf = await t.page.evaluate(() => {
          const el = document.getElementById('hud-well');
          return { cls: el.classList.contains('well-flash'), anim: getComputedStyle(el).animationName, iter: getComputedStyle(el).animationIterationCount, dur: getComputedStyle(el).animationDuration };
        });
      }
      t.equal(wf, { cls: true, anim: 'well-gold-flash', iter: '1', dur: '0.22s' }, '#hud-well fires one-shot 220ms Gold flash when kept weight increases');

      // 3. Restrained <=1.03 .ph-bite ring-glow & non-blocking staggered catchCard reveal
      await fishAt(t, 'h-garvan');
      await t.game('pause');
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.4);
      const biteBtn = await t.page.evaluate(() => {
        const el = document.getElementById('action');
        const cs = getComputedStyle(el);
        return { phBite: el.classList.contains('ph-bite'), anim: cs.animationName };
      });
      t.equal(biteBtn, { phBite: true, anim: 'bite-ring' }, '#action.ph-bite uses restrained bite-ring glow animation');

      await t.game('act', 'setHook');
      await t.game('resume');
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card open');
      const catchMotion = await t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet.catch');
        const hero = sheet.querySelector('.catch-hero');
        const wt = sheet.querySelector('.weight');
        const rib = sheet.querySelector('.ribbons');
        const keepBtn = sheet.querySelector('[data-act="keep"]');
        return {
          sheetAnim: getComputedStyle(sheet).animationName,
          heroDelay: getComputedStyle(hero).animationDelay,
          wtDelay: getComputedStyle(wt).animationDelay,
          ribDelay: getComputedStyle(rib).animationDelay,
          keepDisabled: keepBtn ? keepBtn.disabled : true,
        };
      });
      t.equal(catchMotion, { sheetAnim: 'sheet-in', heroDelay: '0s', wtDelay: '0.07s', ribDelay: '0.13s', keepDisabled: false }, 'catchCard staggers hero/weight/ribbons non-blockingly while Keep is actionable at 0ms');
      await t.page.waitForFunction(() => document.getElementById('modal').getAnimations({ subtree: true }).every((a) => a.playState === 'finished'), null, { timeout: 2000 });
      await t.shot('14b-w5-s4-01-catch-motion');
      await t.page.locator('#modal [data-act="keep"]').click();
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: 'unified 0ms reduced-motion via .reduced class: 0ms tokens, static 3px double-ring halo, static Canvas starburst & DANGER collar, zero 60 rad/s bite jitter (W5-S4-04)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 75, settings: { motion: 'reduced', graphics: 'auto' } });

      // 1. All 4 CSS motion tokens forced to 0ms under .reduced, #status/#toast remain centered, zero running CSS animations
      const tok = await t.page.evaluate(() => {
        const rs = getComputedStyle(document.documentElement);
        const bs = getComputedStyle(document.body);
        const btn = document.querySelector('#mapbar .btn');
        return {
          root: [rs.getPropertyValue('--t-press').trim(), rs.getPropertyValue('--t-fast').trim(), rs.getPropertyValue('--t-panel').trim(), rs.getPropertyValue('--t-ceremony').trim()],
          body: [bs.getPropertyValue('--t-press').trim(), bs.getPropertyValue('--t-fast').trim(), bs.getPropertyValue('--t-panel').trim(), bs.getPropertyValue('--t-ceremony').trim()],
          btnDur: btn ? getComputedStyle(btn).transitionDuration : '',
          runningCssAnimations: document.getAnimations().filter((a) => a.playState === 'running').length,
        };
      });
      t.equal(tok.root, ['0ms', '0ms', '0ms', '0ms'], 'root CSS motion tokens all resolve to 0ms under .reduced');
      t.equal(tok.body, ['0ms', '0ms', '0ms', '0ms'], 'body CSS motion tokens all resolve to 0ms under .reduced');
      t.expect(/^(0s)(,\s*0s)*$/.test(tok.btnDur), `all transition durations resolve to 0s under .reduced (${tok.btnDur})`);
      t.equal(tok.runningCssAnimations, 0, 'zero running CSS animations under .reduced on map');

      // Open #card, #toast.show, and #livewell-drawer: zero running CSS animations and #toast stays centered
      await t.game('act', 'select', 'h-docks');
      await t.page.locator('#mapbar [data-act="scan"]').click();
      const overlayRed = await t.page.evaluate(() => {
        const toast = document.getElementById('toast');
        const tr = toast.getBoundingClientRect();
        return {
          running: document.getAnimations().filter((a) => a.playState === 'running').length,
          toastAnim: getComputedStyle(toast).animationName,
          cardAnim: getComputedStyle(document.getElementById('card')).animationName,
          toastCentered: Math.abs((tr.left + tr.right) / 2 - innerWidth / 2) <= 12,
        };
      });
      t.equal(overlayRed, { running: 0, toastAnim: 'none', cardAnim: 'none', toastCentered: true }, '#card and #toast run zero animations while preserving #toast centering under .reduced');

      // 2. Fishing BITE! & Snag Pop-Free: static 3px double-ring halo (#14283A inner + #F6F3EC outer), runningCssAnimations:0, static 6-point Strike Coral starburst, zero pulsing rings
      await fishAt(t, 'h-docks');
      await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready');
      await t.game('pause');
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.5);
      await t.waitFrames(3);
      const biteDom = await t.page.evaluate(() => {
        const act = document.getElementById('action');
        const cs = getComputedStyle(act);
        return {
          anim: cs.animationName,
          shadow: cs.boxShadow,
          running: document.getAnimations().filter((a) => a.playState === 'running').length,
        };
      });
      t.equal(biteDom.anim, 'none', '#action.ph-bite disables pulse animation under .reduced');
      t.expect(/rgb\(20,\s*40,\s*58\)[^,]*3px/.test(biteDom.shadow) && /rgb\(246,\s*243,\s*236\)[^,]*6px/.test(biteDom.shadow), `#action.ph-bite renders static 3px double-ring halo (#14283A + #F6F3EC): ${biteDom.shadow}`);
      t.equal(biteDom.running, 0, 'runningCssAnimations === 0 during active BITE! under .reduced');

      const bite3dA = (await t.game('act', 'layout')).fishHud.bite;
      await t.waitFrames(4);
      const bite3dB = (await t.game('act', 'layout')).fishHud.bite;
      t.equal([bite3dA.starburstPoints, bite3dA.starburstStatic, bite3dA.ringDrawn, bite3dA.ringRad], [6, true, false, 0], `3D BITE! renders static 6-point Strike Coral starburst with zero pulsing ring (${JSON.stringify(bite3dA)})`);
      t.equal(bite3dB.starburstOuter, bite3dA.starburstOuter, '3D BITE! starburst radius stays completely static across frames under .reduced');
      await t.shot('11d-w5-s4-04-reduced-bite', { wait: false });

      // 2D fallback BITE!: zero 60 rad/s lure jitter and zero pulsing bite rings across frames (W5-P-N05)
      await t.game('setState', { settings: { graphics: '2d' } });
      await t.waitFrames(2);
      const bite2dA = (await t.game('act', 'layout')).fishHud.bite;
      await t.waitFrames(5);
      const bite2dB = (await t.game('act', 'layout')).fishHud.bite;
      t.equal([bite2dA.lureJitter, bite2dA.ringDrawn, bite2dA.ringRad, bite2dA.starburstPoints, bite2dA.starburstStatic], [false, false, 0, 6, true], `2D BITE! disables 60 rad/s jitter & pulsing ring, keeping static 6-point starburst (${JSON.stringify(bite2dA)})`);
      t.equal([bite2dB.lureX, bite2dB.lureY, bite2dB.starburstOuter], [bite2dA.lureX, bite2dA.lureY, bite2dA.starburstOuter], '2D BITE! lure coordinates and starburst stay frozen across frames under .reduced');
      await t.game('setState', { settings: { graphics: 'auto' } });

      // Snag Pop-Free: static 3px double-ring halo and zero running animations
      await t.game('setState', { fish: { phase: 'retrieve', bite: null, lureP: { x: 0.5, y: 0.36, depth: 5 } } });
      await t.game('act', 'forceSnag', 'brush');
      await t.waitFrames(2);
      const snagDom = await t.page.evaluate(() => {
        const act = document.getElementById('action');
        const cs = getComputedStyle(act);
        return {
          cls: act.classList.contains('ph-snag-pop'),
          anim: cs.animationName,
          shadow: cs.boxShadow,
          running: document.getAnimations().filter((a) => a.playState === 'running').length,
        };
      });
      t.equal([snagDom.cls, snagDom.anim, snagDom.running], [true, 'none', 0], 'Snag Pop-Free disables animation under .reduced (runningCssAnimations === 0)');
      t.expect(/rgb\(20,\s*40,\s*58\)[^,]*3px/.test(snagDom.shadow) && /rgb\(246,\s*243,\s*236\)[^,]*6px/.test(snagDom.shadow), `Snag Pop-Free renders static 3px double-ring halo: ${snagDom.shadow}`);

      // Fight DANGER collar: static glow and zero needle tremor
      await t.game('setState', { fish: { phase: 'retrieve', snag: null, lureP: { x: 0.5, y: 0.36, depth: 5 } } });
      await t.game('act', 'forceBite', 'largemouth', 4.0);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 45, stamina: 0.7, tension: 0.94, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.waitFrames(3);
      const gRed = (await t.game('act', 'layout')).fishHud.gauge;
      t.equal([gRed.collar, gRed.collarStatic, gRed.tremor], ['danger', true, 0], `Canvas radial gauge renders static DANGER collar glow with zero tremor (${JSON.stringify(gRed)})`);
      await t.game('resume');
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: 'unified 0ms reduced-motion via OS prefers-reduced-motion: reduce and instant finishWeigh (W5-S4-04)',
    reducedMotion: true,
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 76 });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      await t.waitFrames(2);
      // Even if .reduced class were absent, @media (prefers-reduced-motion: reduce) alone enforces 0ms tokens, static 3px halo, and runningCssAnimations: 0
      const mqRes = await t.page.evaluate(() => {
        document.documentElement.classList.remove('reduced');
        document.body.classList.remove('reduced');
        const rs = getComputedStyle(document.documentElement);
        const act = document.getElementById('action');
        const cs = getComputedStyle(act);
        const out = {
          tokens: [rs.getPropertyValue('--t-press').trim(), rs.getPropertyValue('--t-fast').trim(), rs.getPropertyValue('--t-panel').trim(), rs.getPropertyValue('--t-ceremony').trim()],
          anim: cs.animationName,
          shadow: cs.boxShadow,
          running: document.getAnimations().filter((a) => a.playState === 'running').length,
        };
        document.documentElement.classList.add('reduced');
        document.body.classList.add('reduced');
        return out;
      });
      t.equal(mqRes.tokens, ['0ms', '0ms', '0ms', '0ms'], '@media (prefers-reduced-motion: reduce) sets all 4 CSS motion tokens to 0ms');
      t.equal([mqRes.anim, mqRes.running], ['none', 0], '@media (prefers-reduced-motion: reduce) enforces animation:none and runningCssAnimations:0');
      t.expect(/rgb\(20,\s*40,\s*58\)[^,]*3px/.test(mqRes.shadow) && /rgb\(246,\s*243,\s*236\)[^,]*6px/.test(mqRes.shadow), `@media (prefers-reduced-motion: reduce) adds static 3px double-ring halo: ${mqRes.shadow}`);
      await t.game('resume');
      await t.game('act', 'setHook');
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card opens immediately');
      t.equal(await t.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length), 0, 'catchCard opens with 0 running CSS animations under OS reduced motion');
      await t.page.locator('#modal [data-act="keep"]').click();
      await t.game('act', 'endDay');
      const s = await t.state();
      t.equal([s.scene, s.ui.wi.done], ['weighin', true], 'instant finishWeigh() preserved under OS prefers-reduced-motion: reduce');
    },
  },
  {
    name: 'reduced motion keeps SVG transform attributes: 7-seg weigh-in digit slots and partly-cloudy HUD icon (in-game Reduced setting, W5-S4-04 follow-up)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'partly' }, seed: 78, settings: { motion: 'reduced' } });
      t.equal((await t.state()).ui.reduced, true, 'in-game Reduced setting active');
      await reducedSvgGeometry(t, 'Reduced setting');
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: 'reduced motion keeps SVG transform attributes: 7-seg weigh-in digit slots and partly-cloudy HUD icon (OS prefers-reduced-motion, W5-S4-04 follow-up)',
    reducedMotion: true,
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'partly' }, seed: 79, settings: { motion: 'auto' } });
      t.equal((await t.state()).ui.reduced, true, 'reduced motion from the system');
      // the @media (prefers-reduced-motion) block alone must also leave SVG geometry intact
      await t.page.evaluate(() => { document.documentElement.classList.remove('reduced'); document.body.classList.remove('reduced'); });
      await reducedSvgGeometry(t, 'OS reduced motion (media query only)');
    },
  },
  {
    name: '2D fallback bite and snag ripples hold a static fading collar under reduced motion (W5-S4-04 / W4-S3-02 follow-up)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 80, settings: { motion: 'full', graphics: '2d' } });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      // control: with motion on, the 2D bite ripple expands (so the measurement can see growth)
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      let [a, b] = await rippleTrack(t, 'coral', 0.3);
      t.expect(!!(a && b) && a.t < 0.2 && b.rx > a.rx + 3, `motion on: 2D bite ripple expands (${JSON.stringify([a, b])})`);
      await waitRipplesGone(t, 'coral');

      // reduced motion: bite ripple keeps one size and only fades
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { phase: 'retrieve', bite: null, lureP: { x: 0.5, y: 0.36, depth: 5 } } });
      t.equal((await t.state()).ui.reduced, true, 'reduced motion active');
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      [a, b] = await rippleTrack(t, 'coral', 0.3);
      t.expect(!!(a && b) && b.t - a.t >= 0.15, `reduced: bite ripple sampled twice at least 150 ms apart (${JSON.stringify([a, b])})`);
      t.equal(b && [b.rx, b.ry], a && [a.rx, a.ry], 'reduced: 2D bite ripple does not expand');
      t.expect(!!(a && b) && b.alpha < a.alpha, `reduced: 2D bite ripple fades instead (${a && a.alpha} -> ${b && b.alpha})`);
      await waitRipplesGone(t, 'coral');

      // reduced motion: snag ripple keeps one size and only fades
      await t.game('setState', { fish: { phase: 'retrieve', bite: null, lureP: { x: 0.5, y: 0.36, depth: 5 } } });
      await t.game('act', 'forceSnag', 'brush');
      [a, b] = await rippleTrack(t, 'coral', 0.3);
      t.expect(!!(a && b) && b.t - a.t >= 0.15, `reduced: snag ripple sampled twice at least 150 ms apart (${JSON.stringify([a, b])})`);
      t.equal(b && [b.rx, b.ry], a && [a.rx, a.ry], 'reduced: 2D snag ripple does not expand');
      t.expect(!!(a && b) && b.alpha < a.alpha, `reduced: 2D snag ripple fades instead (${a && a.alpha} -> ${b && b.alpha})`);
      await t.game('resume');
      await t.game('setState', { settings: { motion: 'auto', graphics: 'auto' } });
    },
  },
  {
    name: 'interrupt hygiene: modal pauses boat-run & weigh-in, flushes CHARGE.start/holds, and guards st.catchT (W4-P-N03)',
    async run(t) {
      // 1. Opening Pause during an active boat run pauses D.run completely across stepped ticks and resumes cleanly on close
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 84, settings: { motion: 'full' } });
      await t.game('pause');
      await t.game('act', 'runTo', 'h-upper');
      await t.game('step', 10);
      let s = await t.state();
      t.expect(!!s.day.run && s.day.run.t > 0 && s.day.run.t < 0.9, `boat run started (t=${s.day.run && s.day.run.t.toFixed(3)})`);
      await t.page.locator('#btn-menu').click();
      s = await t.state();
      t.equal(s.ui.modal, 'pause', 'Pause modal opened mid-boat-run');
      const runT0 = s.day.run.t;
      await t.game('step', 120);
      s = await t.state();
      t.expect(!!s.day.run && Math.abs(s.day.run.t - runT0) < 1e-6, `D.run stays frozen while Pause modal is open (${runT0.toFixed(3)} -> ${s.day.run && s.day.run.t.toFixed(3)})`);
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await t.game('step', 15);
      s = await t.state();
      t.expect(!s.day.run || s.day.run.t > runT0 + 0.05, 'D.run advances again after closing Pause');
      await t.game('act', 'finishAnim');

      // 2. Opening Pause/Tackle Box while charging cast flushes CHARGE.start, F.charge, st.ptr and blocks background pointerup cast
      await fishAt(t, 'h-upper');
      const [wx, wy] = await t.game('act', 'toScreen', 0.5, 0.42);
      await t.page.evaluate(([x, y]) => {
        document.getElementById('cv').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, pointerType: 'mouse', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }, [wx, wy]);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge != null, s.ui.inputs.ptr, s.ui.inputs.chargeStart], ['aim', true, true, true], 'pointerdown on water arms charge, ptr, and CHARGE.start');
      await t.page.locator('#btn-menu').click();
      s = await t.state();
      t.equal([s.ui.modal, s.fish.charge, s.ui.inputs.ptr, s.ui.inputs.chargeStart], ['pause', null, false, false], 'opening Pause flushes F.charge, st.ptr, and CHARGE.start');
      // Dispatching pointerup behind open Pause must NOT cast
      await t.page.evaluate(([x, y]) => {
        document.getElementById('cv').dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'mouse', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }, [wx, wy]);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge], ['aim', null], 'pointerup while Pause is open does not cast behind modal');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // Same check with Tackle Box modal while holding Space charge
      await t.page.focus('#cv');
      await t.page.keyboard.down(' ');
      s = await t.state();
      t.equal([s.fish.charge != null, s.ui.inputs.chargeStart], [true, true], 'Space hold arms CHARGE.start');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      s = await t.state();
      t.equal([s.ui.modal, s.fish.charge, s.ui.inputs.chargeStart], ['tackle', null, false], 'Tackle Box flushes F.charge and CHARGE.start');
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.equal(s.fish.phase, 'aim', 'Space keyup behind Tackle Box does not cast');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // 3. Keyup while modal is open still clears st.keys so steering never stays latched after closing Pause
      await hookFish(t, 'largemouth', 3.2);
      await t.page.focus('#cv');
      await t.page.keyboard.down('ArrowLeft');
      s = await t.state();
      t.equal([s.fish.rod, s.ui.inputs.keysLeft], [-1, true], 'ArrowLeft held in fight');
      await t.page.locator('#btn-menu').click();
      s = await t.state();
      t.equal([s.ui.modal, s.fish.rod, s.ui.inputs.keysLeft], ['pause', 0, false], 'Pause flushes rod and st.keys.left');
      await t.page.keyboard.up('ArrowLeft');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await t.game('step', 3);
      s = await t.state();
      t.equal([s.fish.rod, s.ui.inputs.keysLeft], [0, false], 'closing Pause after keyup keeps rod centered with zero latched key');

      // 4. st.catchT callback checks !G.S.ui.modal so a pending landed timer never overwrites an open modal
      await t.game('resume');
      await t.page.evaluate(() => {
        window.__game.act('land');
        window.__game.setState({ fish: { phase: 'aim' } });
        document.getElementById('btn-menu').click();
        window.__game.setState({ fish: { phase: 'landed' } });
      });
      await t.page.waitForTimeout(420);
      s = await t.state();
      t.equal([s.ui.modal, s.ui.catchPending], ['pause', false], 'st.catchT guards !G.S.ui.modal and refuses to overwrite an open modal');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await t.game('act', 'keep');

      // 5. Opening Pause during weigh-in pauses ui.UI.wi LED step ticks until Pause closes
      await t.game('pause');
      await t.game('act', 'endDay');
      s = await t.state();
      t.equal([s.scene, s.ui.wi && s.ui.wi.done], ['weighin', false], 'weigh-in counting active');
      await t.page.evaluate(() => { document.getElementById('btn-menu').click(); });
      s = await t.state();
      t.equal(s.ui.modal, 'pause', 'Pause modal opened during weigh-in');
      const wiStep0 = s.ui.wi.step;
      const wiT0 = s.ui.wi.t;
      await t.game('step', 90);
      s = await t.state();
      t.equal([s.ui.wi.step, s.ui.wi.t, s.ui.wi.done], [wiStep0, wiT0, false], 'weigh-in ui.UI.wi ticks stay frozen while modal is open');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await t.game('step', 45);
      s = await t.state();
      t.expect(s.ui.wi.step > wiStep0 || s.ui.wi.t > wiT0, `weigh-in resumes ticking after modal closes (step ${wiStep0} -> ${s.ui.wi.step})`);
      await t.game('resume');
    },
  },
  {
    name: '2D fallback measured: bite lure holds still with no Strike Coral ring pixels under reduced motion, clamped PULL pill previews surgeWindup in Alert Gold, damped 2D gauge (W5-P-N05)',
    viewports: ['desktop'],
    async run(t) {
      // Frames are stepped by hand: animAt freezes the loop's dt at 0, so only renderDt advances canvas time.
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 86, settings: { motion: 'full', graphics: '2d' } });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.4);
      await t.game('act', 'animAt', 0);
      // Red-dominant pixels in the lower half of a 9..46 px annulus round the drawn lure: the bite ring (the
      // starburst sits above the lure, the lure dot is inside 9 px, and the water, boat and line are never red).
      const coralRing = (b) => t.page.evaluate((p) => {
        const cv = document.getElementById('cv');
        const k = cv.width / cv.getBoundingClientRect().width;
        const r0 = 9 * k, r1 = 46 * k, cx = p.x * k, cy = p.y * k;
        const x0 = Math.max(0, Math.floor(cx - r1)), y0 = Math.max(0, Math.floor(cy + 4 * k));
        const w = Math.min(cv.width - x0, Math.ceil(2 * r1)), h = Math.min(cv.height - y0, Math.ceil(r1));
        const d = cv.getContext('2d').getImageData(x0, y0, w, h).data;
        let n = 0;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
          const dx = x0 + i - cx, dy = y0 + j - cy, rr = Math.hypot(dx, dy);
          if (rr < r0 || rr > r1) continue;
          const o = (j * w + i) * 4;
          if (d[o] > 120 && d[o] > d[o + 1] + 60 && d[o] > d[o + 2] + 60) n++;
        }
        return n;
      }, { x: b.lureX, y: b.lureY });
      const biteFrames = async (n, dt) => {
        const out = [];
        for (let i = 0; i < n; i++) {
          await t.game('act', 'renderDt', dt);
          const b = (await t.game('act', 'layout')).fishHud.bite;
          out.push({ x: b.lureX, y: b.lureY, ring: await coralRing(b), star: b.starburstOuter, is3D: b.is3D });
        }
        return out;
      };
      const spread = (a) => Math.round((Math.max(...a) - Math.min(...a)) * 10) / 10;

      // control, motion on: the lure jitters and the ring shows (so the measurement can see both)
      await biteFrames(6, 0.25); // 1.5 s: the bite's own coral ripple has expired
      const full = await biteFrames(10, 1 / 60);
      t.equal(full[0].is3D, false, 'the 2D fallback draws the spot');
      t.expect(spread(full.map((f) => f.x)) >= 2 && spread(full.map((f) => f.y)) >= 1, `motion on: the 2D bite lure jitters (x spread ${spread(full.map((f) => f.x))} px, y spread ${spread(full.map((f) => f.y))} px)`);
      t.expect(full.filter((f) => f.ring > 0).length >= 5, `motion on: Strike Coral ring pixels in >= 5 of 10 frames (${full.map((f) => f.ring).join(',')})`);

      // reduced motion: zero jitter, zero ring pixels, one starburst size, lure at its true position
      await t.game('setState', { settings: { motion: 'reduced' } });
      t.equal((await t.state()).ui.reduced, true, 'reduced motion active');
      await biteFrames(6, 0.25);
      const red = await biteFrames(10, 1 / 60);
      const s = await t.state();
      const lay = await t.game('act', 'layout');
      const trueX = Math.round((lay.water.x + s.fish.lureP.x * lay.water.w) * 10) / 10;
      const trueY = Math.round((lay.water.y + s.fish.lureP.y * lay.water.h) * 10) / 10;
      t.equal([spread(red.map((f) => f.x)), spread(red.map((f) => f.y))], [0, 0], 'reduced: the 2D bite lure moves 0 px over 10 frames of 1/60 s');
      t.expect(Math.abs(red[0].x - trueX) <= 0.11 && Math.abs(red[0].y - trueY) <= 0.11, `reduced: the lure is drawn at its true spot (${red[0].x}, ${red[0].y}) vs (${trueX}, ${trueY})`);
      t.equal(red.map((f) => f.ring), red.map(() => 0), 'reduced: no Strike Coral ring pixels round the lure in any frame');
      t.equal([spread(red.map((f) => f.star)), red[0].star], [0, 27], 'reduced: one static 6-point starburst (outer radius r + 10 = 27 px)');

      // 2D fight, motion on: the opposing PULL pill eases 140 ms, previews nextHeading in Alert Gold, and stays inside the water
      await t.game('setState', { settings: { motion: 'full' } });
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 45, stamina: 0.8, tension: 0.35, heading: 1, nextHeading: null, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99, jump: 0, jumpWindup: 0, x: 0.5, y: 0.45 } } });
      for (let i = 0; i < 20; i++) await t.game('act', 'renderDt', 1 / 60);
      const goldIn = (c) => t.page.evaluate((q) => {
        const cv = document.getElementById('cv');
        const k = cv.width / cv.getBoundingClientRect().width;
        const x0 = Math.max(0, Math.floor((q.x0 - 8) * k)), y0 = Math.max(0, Math.floor((q.y0 - 8) * k));
        const w = Math.ceil((q.x1 - q.x0 + 16) * k), h = Math.ceil((q.y1 - q.y0 + 16) * k);
        const d = cv.getContext('2d').getImageData(x0, y0, w, h).data;
        let n = 0;
        for (let o = 0; o < d.length; o += 4) if (Math.abs(d[o] - 242) < 30 && Math.abs(d[o + 1] - 165) < 34 && d[o + 2] < 115) n++;
        return n;
      }, c);
      let L2 = await t.game('act', 'layout');
      let ch = L2.fishHud.chevron;
      const inside = (c, w) => c.x0 >= w.x + 8 && c.x1 <= w.x + w.w - 8 && c.y0 >= w.y + 30 && c.y1 <= w.y + w.h - 20;
      t.expect(!!ch && ch.label === '< PULL' && ch.flipT === 1 && inside(ch, L2.water), `2D fight: '< PULL' opposes a fish running right, inside the water (${JSON.stringify(ch)})`);
      const goldCalm = await goldIn(ch);
      await t.game('setState', { fish: { fight: { surgeWindup: 0.3, nextHeading: -1 } } });
      await t.game('act', 'renderDt', 1 / 60);
      L2 = await t.game('act', 'layout');
      ch = L2.fishHud.chevron;
      t.expect(ch.pullDir === 1 && ch.windup === true && ch.flipT > 0.1 && ch.flipT < 0.14 && ch.dispDir > -1 && ch.dispDir < 1, `2D windup: pill previews 'PULL >' and starts the 140 ms flip (flipT ${ch.flipT} after 1/60 s, dispDir ${ch.dispDir})`);
      for (let i = 0; i < 8; i++) await t.game('act', 'renderDt', 1 / 60);
      L2 = await t.game('act', 'layout');
      ch = L2.fishHud.chevron;
      const goldWind = await goldIn(ch);
      t.expect(ch.label === 'PULL >' && ch.flipT === 1 && ch.dispDir === 1 && inside(ch, L2.water), `2D windup: the flip settles at 'PULL >' inside the water after 9 frames (${JSON.stringify(ch)})`);
      t.expect(goldWind >= 40 && goldCalm <= 4, `2D windup: Alert Gold pixels round the pill ${goldCalm} -> ${goldWind}`);
      await t.shot('12g-w5-p-n05-2d-pull-windup', { wait: false });

      // 2D gauge: a tension step eases in (critically damped) instead of snapping, and never overshoots
      await t.game('setState', { fish: { fight: { surgeWindup: 0, tension: 0.94 } } });
      await t.game('act', 'renderDt', 1 / 60);
      const g1 = (await t.game('act', 'layout')).fishHud.gauge;
      let gMax = g1.needleTension, gEnd = g1;
      for (let i = 0; i < 30; i++) {
        await t.game('act', 'renderDt', 1 / 60);
        gEnd = (await t.game('act', 'layout')).fishHud.gauge;
        gMax = Math.max(gMax, gEnd.needleTension);
      }
      t.expect(g1.needleTension > 0.36 && g1.needleTension < 0.5, `2D gauge: one 1/60 s frame after 0.35 -> 0.94 the needle reads ${g1.needleTension}, not 0.94`);
      t.expect(Math.abs(gEnd.needleTension - 0.94) <= 0.01 && gMax <= 0.941, `2D gauge: settles at 0.94 with no overshoot (end ${gEnd.needleTension}, max ${gMax})`);
      t.log(`motion on: lure spread ${spread(full.map((f) => f.x))}/${spread(full.map((f) => f.y))} px, ring px ${full.map((f) => f.ring).join(',')}; reduced: spread ${spread(red.map((f) => f.x))}/${spread(red.map((f) => f.y))} px, ring px ${red.map((f) => f.ring).join(',')}, star ${red[0].star}; gold ${goldCalm} -> ${goldWind}; needle ${g1.needleTension} -> ${gEnd.needleTension} (max ${gMax})`);

      await t.game('act', 'animAt', null);
      await t.game('resume');
      await t.game('setState', { settings: { motion: 'auto', graphics: 'auto' } });
    },
  },
  {
    name: 'folded #btn-help moves How to Play right under Resume in the Pause menu, measured at 390, 320 and 130% text (W5-S3-08)',
    viewports: ['mobile'],
    async run(t) {
      const orig = t.page.viewportSize();
      const readPause = async () => {
        await t.page.locator('#btn-menu').click();
        await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause modal open');
        return t.page.evaluate(() => {
          const help = document.getElementById('btn-help');
          const r = help.getBoundingClientRect();
          const hud = document.getElementById('hud');
          return {
            helpShown: getComputedStyle(help).display !== 'none' && r.width >= 44 && r.height >= 44,
            hudOverflow: hud.scrollWidth > hud.clientWidth + 1,
            items: [...document.querySelectorAll('#modal .menu button')].map((b) => b.textContent.trim()),
          };
        });
      };
      const closePause = async () => {
        await t.page.locator('#modal [data-act="closeModal"]').click();
        await waitFor(t, (q) => !q.ui.modal, 2000, 'pause modal closed');
      };
      try {
        await quick(t, { mode: 'free', lake: 'hamilton', month: 5, hour: 7 * 60 + 6, seed: 61, settings: { textScale: 1 } });
        // 390x844 @ 100%: #btn-help stays in the HUD, so the Pause menu keeps its usual order.
        let m = await readPause();
        t.equal(m.helpShown, true, '390px @ 100% keeps the 44x44 #btn-help in the HUD');
        t.equal(m.items.slice(0, 3), ['Resume', 'Journal', 'How to Play'], `390px Pause menu keeps its usual order (${m.items.join(' | ')})`);
        await closePause();

        // 320x568 @ 100%: #btn-help folds out of the HUD; How to Play is the first item under Resume.
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.waitFrames(3);
        m = await readPause();
        t.equal(m.helpShown, false, '320px folds #btn-help out of the HUD (CD-WF5-08)');
        t.equal(m.hudOverflow, false, '320px #hud has zero overflow');
        t.equal(m.items.slice(0, 2), ['Resume', 'How to Play'], `320px Pause menu puts How to Play right under Resume (${m.items.join(' | ')})`);
        t.equal(m.items.filter((x) => x === 'How to Play').length, 1, 'How to Play appears exactly once');
        await t.page.locator('#modal [data-act="go"][data-to="help"]').click();
        await waitFor(t, (q) => q.scene === 'help', 2000, 'help scene from the folded Pause entry');
        await t.shot('08d-w5-s3-08-320-help-from-pause');
        await t.page.keyboard.press('Escape');
        await waitFor(t, (q) => q.scene === 'map', 2000, 'back to the map');

        // 390x844 @ 130% text: #btn-help folds; How to Play again sits under Resume.
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.game('setState', { settings: { textScale: 1.3 } });
        await t.waitFrames(3);
        m = await readPause();
        t.equal(m.helpShown, false, '390px @ 130% folds #btn-help out of the HUD (CD-WF5-08)');
        t.equal(m.hudOverflow, false, '390px @ 130% #hud has zero overflow');
        t.equal(m.items.slice(0, 2), ['Resume', 'How to Play'], `130% Pause menu puts How to Play right under Resume (${m.items.join(' | ')})`);
        await closePause();
      } finally {
        await t.game('setState', { settings: { textScale: 1 } });
        await t.page.setViewportSize(orig);
      }
    },
  },
];
