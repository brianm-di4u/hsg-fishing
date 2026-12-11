// The fishing loop: cast (mouse, touch, keys), retrieve and depth, bite and hook-set, fight, snags, catch card (AC9–AC14).
import { quick, fishAt, castTo, hookFish, waitFor } from './helpers.mjs';

// spot space → screen through the game (a 3D projection when WebGL is up, the flat water rect in 2D)
const toScreen = (t, x, y) => t.game('act', 'toScreen', x, y);

// The cast scatters by (1 − accuracy) (fishing.js: σ = (1 − acc)·0.18·distance·0.7 per axis), so the tolerance is
// 3σ plus a margin: an input test checks that the lure goes where it was aimed, not how well the ring was timed.
async function landedNear(t, x, y) {
  const s = await waitFor(t, (q) => q.fish && q.fish.phase === 'retrieve', 4000, 'lure in the water');
  const d = Math.hypot(s.fish.lureP.x - x, s.fish.lureP.y - y);
  const reach = Math.min(0.95, Math.hypot(x - 0.5, y - 0.94)), acc = s.fish.lastAcc ?? 1;
  const tol = 0.04 + (1 - acc) * 0.18 * reach * 0.7 * 3 * Math.SQRT2;
  t.expect(d < tol, `lure landed near the aim (off by ${d.toFixed(3)}, allowed ${tol.toFixed(3)} at accuracy ${acc})`);
  return s;
}
// Bring the hold to just before the ring's tightest point (0.55 s), so the real release lands near it even with the
// input latency of a software-rendered headless run (the harness drives SwiftShader at a few frames a second).
async function holdToTight(t) {
  await t.game('act', 'chargeAt', 0.44);
}

export const tests = [
  {
    name: 'rail-01 landscape shows sonar and all casting and steering controls',
    viewports: ['mobile'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      for (const phase of ['cast', 'fight']) {
        if (phase === 'fight') { await hookFish(t); await t.game('pause'); }
        for (const [width, height] of [[587, 275], [783, 304], [720, 360]]) {
          await t.page.setViewportSize({ width, height });
          const { sonar } = await t.game('act', 'layout');
          const buttons = await t.page.evaluate(() => [...document.querySelectorAll('#fishbar button')]
            .map(el => el.getBoundingClientRect().toJSON()).filter(r => r.width && r.height));
          t.expect(buttons.length >= (phase === 'cast' ? 6 : 3), phase + ': controls present');
          for (const r of buttons) t.expect(r.top >= sonar.y + sonar.h - 1 && r.bottom <= height + 1 &&
            r.left >= 0 && r.right <= width + 1, phase + ' at ' + width + ': clear of sonar and in view');
        }
      }
    },
  },
  {
    name: 'cast with the mouse',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      const lay = await t.game('act', 'layout');
      const [x, y] = await toScreen(t, 0.4, 0.4);
      await t.page.mouse.move(x - 60, y + 40);
      await t.page.mouse.down();
      await t.page.mouse.move(x, y, { steps: 6 });
      await t.page.waitForTimeout(200);
      await t.game('pause'); await t.shot('09-aim', { wait: false }); await t.game('resume'); // the shot's own time doesn't count
      await holdToTight(t);
      await t.page.mouse.up();
      let s = await t.state();
      t.equal(s.fish.phase, 'flight', 'releasing casts');
      t.expect(s.fish.lastAcc > 0.7, `release near the tight ring is accurate (${s.fish.lastAcc})`);
      await t.page.waitForTimeout(150);
      await t.shot('09b-flight', { wait: false });
      await landedNear(t, 0.4, 0.4);
    },
  },
  {
    name: 'cast with touch',
    viewports: ['mobile'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      const lay = await t.game('act', 'layout');
      const [x, y] = await toScreen(t, 0.6, 0.4);
      await t.touchDrag([x - 30, y + 30], [x, y], { steps: 5, holdMs: 520 });
      let s = await waitFor(t, (q) => q.fish.phase !== 'aim', 2000, 'cast started');
      t.expect(['flight', 'retrieve'].includes(s.fish.phase), 'touch press-drag-release casts');
      await t.shot('09-aim');
      await landedNear(t, 0.6, 0.4);
      // the big action button reels on touch
      const b = lay.action;
      t.expect(b && b.w >= 64 && b.h >= 64, `action button is large (${b && b.w}×${b && b.h})`);
    },
  },
  {
    name: 'cast with the keyboard',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-garvan');
      await t.page.focus('#cv');
      for (let i = 0; i < 3; i++) await t.page.keyboard.press('ArrowLeft');
      for (let i = 0; i < 2; i++) await t.page.keyboard.press('ArrowUp');
      let s = await t.state();
      t.expect(Math.abs(s.fish.aim.x - 0.41) < 0.005 && Math.abs(s.fish.aim.y - 0.39) < 0.005, 'arrows move the aim');
      await t.page.keyboard.down(' ');
      await holdToTight(t);
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.expect(['flight', 'retrieve'].includes(s.fish.phase), 'Space hold/release casts');
      await landedNear(t, 0.41, 0.39);
      await t.page.keyboard.down(' ');
      await t.page.waitForTimeout(300);
      s = await t.state();
      t.equal(s.fish.reel, true, 'holding Space reels');
      await t.page.keyboard.up(' ');
      s = await t.state();
      t.equal(s.fish.reel, false, 'releasing Space pauses the retrieve');
    },
  },
  {
    name: 'retrieve and lure depth',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-channel');
      await t.game('act', 'lure', 'crankD', 'shad');
      await t.game('pause');
      await castTo(t, 0.5, 0.15);
      await t.game('act', 'reel', true);
      await t.game('step', 150);
      let s = await t.state();
      t.expect(s.fish.lureP.depth > 9, `deep crank dives on a steady retrieve (${s.fish.lureP.depth.toFixed(1)} ft)`);
      t.expect(s.fish.lureP.y > 0.2, 'lure moves toward the boat');
      await t.game('act', 'reel', false);
      const d0 = s.fish.lureP.depth;
      await t.game('step', 60);
      s = await t.state();
      t.expect(s.fish.lureP.depth < d0, 'crankbait floats up when paused');
      await t.shot('10-retrieve-sonar');
      // topwater stays on the surface, bottom baits sink to the bottom
      await t.game('setState', { fish: { phase: 'aim', lureP: null } });
      await t.game('act', 'lure', 'popper', 'shad');
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'reel', true); await t.game('step', 60);
      s = await t.state(); t.equal(s.fish.lureP.depth, 0, 'popper stays on top');
      await t.game('setState', { fish: { phase: 'aim', lureP: null } });
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'reel', false); await t.game('step', 900);
      s = await t.state();
      const sc = await t.game('act', 'spotScene');
      t.expect(s.fish.lureP.depth > 15, `craw worm sinks to the bottom (${s.fish.lureP.depth.toFixed(1)} ft; scene ${JSON.stringify(sc.bottom)})`);
      await t.game('resume');
    },
  },
  {
    name: 'bite and hook-set',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'forceBite', 'largemouth', 3.25);
      let s = await t.state();
      t.equal(s.fish.phase, 'bite', 'bite phase');
      t.expect(/BITE/.test(s.derived.status), 'status says bite');
      const live = await t.page.locator('#live').textContent();
      await t.page.waitForTimeout(60);
      t.expect(/Bite!/.test(await t.page.locator('#live').textContent()) || /Bite/.test(live), 'live region announces the bite');
      await t.shot('11-bite');
      // missed: let the window pass
      await t.game('step', 40);
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'missed bite returns to the retrieve');
      t.expect(/Missed/.test(s.derived.status), 'missed message');
      // hooked by a real click on the water
      await t.game('act', 'forceBite', 'largemouth', 3.25);
      const lay = await t.game('act', 'layout');
      const p = await toScreen(t, 0.5, 0.5); if (t.viewport === 'mobile') await t.tap(p); else await t.page.mouse.click(...p);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'tap/click during the bite sets the hook');
      await t.game('resume');
    },
  },
  {
    name: 'fight: snap, slack, jump, land',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      await hookFish(t, 'largemouth', 6);
      await t.game('act', 'reel', true);
      await t.game('step', 20);
      await t.shot('12-fight');
      // a surge while reeling hard snaps the line
      await t.game('setState', { fish: { fight: { surge: 0.8, surgeMul: 1.8, surgeT: 5, jumpT: 99 } } });
      await t.game('step', 45);
      let s = await t.state();
      t.equal(s.fish.phase, 'lost', 'reeling through a surge snaps the line');
      t.equal(s.fish.lost.why, 'snap', 'snap reason');
      await t.shot('12b-snap');
      await t.game('step', 100);
      // slack: a tired fish with no reeling throws the hook
      await hookFish(t, 'largemouth', 2);
      await t.game('setState', { fish: { fight: { stamina: 0.02, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', false);
      await t.game('step', 140);
      s = await t.state();
      t.equal(s.fish.phase, 'lost', 'slack throws the hook');
      t.equal(s.fish.lost && s.fish.lost.why, 'thrown', 'thrown reason');
      await t.game('step', 100);
      // jump with heavy tension pulls the hook (seeded chance) or tension holds; jump with slack throws it
      await hookFish(t, 'largemouth', 2);
      await t.game('setState', { fish: { fight: { jump: 0.7, jumpFrom: 0.05, jumpT: 99, surgeT: 99, stamina: 0.03, tension: 0.05 } } });
      await t.game('act', 'reel', false);
      await t.game('step', 24);
      s = await t.state();
      t.equal(s.fish.phase, 'lost', 'a slack jump throws the hook');
      await t.game('step', 100);
      // side pressure: rod against the fish's heading tires it faster than rod with it
      const tire = async (rod) => {
        await hookFish(t, 'largemouth', 3);
        await t.game('setState', { fish: { fight: { heading: 1, surgeT: 99, jumpT: 99, dist: 80 } } });
        await t.game('act', 'reel', false); await t.game('act', 'rod', rod);
        await t.game('step', 90);
        const q = await t.state(); const st = q.fish.fight.stamina;
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
        return st;
      };
      const against = await tire(-1), along = await tire(1);
      t.expect(against < along, `pulling against the fish tires it faster (${against.toFixed(3)} vs ${along.toFixed(3)})`);
      // a controlled fight lands the fish: ease off on surges and jumps, pull against the fish
      await hookFish(t, 'largemouth', 3);
      let landed = false;
      for (let i = 0; i < 400 && !landed; i++) {
        s = await t.state(); const f = s.fish.fight;
        if (s.fish.phase !== 'fight') { landed = s.fish.phase === 'landed'; break; }
        await t.game('act', 'reel', f.tension < 0.62 && f.surge <= 0 && f.jump <= 0);
        await t.game('act', 'rod', f.heading >= 0 ? -1 : 1);
        await t.game('step', 6);
      }
      s = await t.state();
      t.equal(s.fish.phase, 'landed', `careful play lands the fish${s.fish.lost ? ' (lost: ' + s.fish.lost.why + ')' : ''}`);
      await t.game('resume');
      await t.shot('12c-landed');
    },
  },
  {
    name: 'snag and foul',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hatch');
      await t.game('pause');
      const sc = await t.game('act', 'spotScene');
      const b = sc.cover.find((c) => c.k === 'brush');
      await t.game('act', 'lure', 'crankD', 'shad');
      let snagged = false;
      for (let k = 0; k < 6 && !snagged; k++) {
        await castTo(t, b.x, b.y - b.r * 0.6);
        await t.game('act', 'reel', true);
        for (let i = 0; i < 30 && !snagged; i++) { await t.game('step', 10); const s = await t.state(); if (s.fish.phase === 'snag') snagged = true; if (['bite'].includes(s.fish.phase)) await t.game('step', 60); if (s.fish.phase === 'aim' || s.fish.phase === 'back') break; }
        if (!snagged) { await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null } }); }
      }
      t.expect(snagged, 'deep crankbait snags in brush');
      const s = await t.state();
      t.expect(/Snagged/.test(s.derived.status), 'snag message');
      await t.shot('13-snag');
      await t.game('step', 80);
      // weedless craw comes through the same brush without snagging (no snag phase over 3 passes)
      await t.game('setState', { fish: { phase: 'aim', lureP: null } });
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      let craw = false;
      for (let k = 0; k < 3; k++) { await castTo(t, b.x, b.y - b.r * 0.6); await t.game('act', 'reel', true); for (let i = 0; i < 25; i++) { await t.game('step', 10); const q = await t.state(); if (q.fish.phase === 'snag') craw = true; if (q.fish.phase !== 'retrieve') break; } await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } }); }
      t.expect(!craw, 'weedless craw does not snag');
      await t.game('resume');
    },
  },
  {
    name: 'grass fouls treble hooks',
    async run(t) {
      await quick(t, { lake: 'ouachita', month: 10, tier: 'championship' });
      await fishAt(t, 'o-milfoil');
      await t.game('pause');
      const sc = await t.game('act', 'spotScene');
      const g = sc.cover.filter((c) => c.k === 'grass').sort((a, b) => b.r - a.r)[0];
      await t.game('act', 'lure', 'crankS', 'shad');
      await castTo(t, g.x, g.y - g.r * 0.5);
      await t.game('act', 'reel', true);
      let fouled = false;
      for (let i = 0; i < 40 && !fouled; i++) { await t.game('step', 6); const s = await t.state(); if (s.fish.fouled) fouled = true; if (s.fish.phase === 'bite') await t.game('step', 60); }
      t.expect(fouled, 'shallow crank fouls in grass');
      await t.game('resume');
    },
  },
  {
    name: 'catch card',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await hookFish(t, 'largemouth', 4.5);
      await t.game('act', 'land');
      await waitFor(t, (s) => s.ui.modal === 'catch', 3000, 'catch card');
      const txt = await t.page.locator('#modal').innerText();
      t.expect(/Largemouth bass/.test(txt), 'species name');
      t.expect(/4 lb 8 oz/.test(txt), 'weight in lb-oz');
      t.expect(/Keep/.test(txt) && /Release/.test(txt), 'keep and release');
      await t.shot('14-catch-card');
      await t.page.locator('#modal [data-act="keep"]').click();
      const s = await t.state();
      t.equal(s.day.livewell.length, 1, 'kept fish in the livewell');
      t.equal(s.ui.modal, null, 'card closed');
    },
  },
  {
    name: 'slipping drag clutch and 190 ft spool headroom',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 19 });
      await fishAt(t, 'd-flats');
      await t.game('pause');
      // 1. Tier-1 slipping drag on 16 lb hybrid, 25 lb striper, and 34 lb muskie during 1.8x surge never snaps, caps <= 0.82, drains stamina, pays out line
      for (const [sp, w] of [['hybrid', 16], ['striper', 25], ['muskie', 34]]) {
        await hookFish(t, sp, w);
        await t.game('setState', { profile: { upgrades: { reel: false } }, fish: { fight: { dist: 85, stamina: 1, heading: 1, surge: 0.9, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
        await t.game('act', 'reel', false);
        await t.game('act', 'rod', -1);
        let maxT = 0;
        for (let i = 0; i < 9; i++) {
          await t.game('step', 5);
          const q = await t.state();
          t.equal(q.fish.phase, 'fight', `${w} lb ${sp} does not snap during non-reel 1.8x surge (step ${(i + 1) * 5})`);
          maxT = Math.max(maxT, q.fish.fight.tension);
        }
        const q = await t.state();
        t.expect(maxT <= 0.821, `${w} lb ${sp} Tier-1 slipping drag caps <= 0.82 (${maxT.toFixed(3)})`);
        t.expect(q.fish.fight.stamina < 0.88, `${w} lb ${sp} stamina drains cleanly under slipping drag (${q.fish.fight.stamina.toFixed(3)})`);
        t.expect(q.fish.fight.dist > 88, `${w} lb ${sp} excess surge pull pays out line (${q.fish.fight.dist.toFixed(1)} ft)`);
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
      }
      // 2. Smooth-Drag Reel caps slipping drag <= 0.76 even on 34 lb muskie 1.8x surge
      await hookFish(t, 'muskie', 34);
      await t.game('setState', { profile: { upgrades: { reel: true } }, fish: { fight: { dist: 85, stamina: 1, heading: 1, surge: 0.9, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', false);
      await t.game('act', 'rod', 0);
      let maxSmooth = 0;
      for (let i = 0; i < 9; i++) {
        await t.game('step', 5);
        const q = await t.state();
        t.equal(q.fish.phase, 'fight', '34 lb muskie survives 1.8x surge with Smooth-Drag Reel');
        maxSmooth = Math.max(maxSmooth, q.fish.fight.tension);
      }
      t.expect(maxSmooth <= 0.761, `Smooth-Drag Reel caps slipping drag <= 0.76 (${maxSmooth.toFixed(3)})`);
      await t.game('setState', { profile: { upgrades: { reel: false } }, fish: { phase: 'aim', fight: null, lureP: null } });
      // 3. Reeling through an active surge on a 16 lb hybrid remains lethal
      await hookFish(t, 'hybrid', 16);
      await t.game('setState', { fish: { fight: { dist: 80, stamina: 1, surge: 0.9, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', true);
      await t.game('step', 45);
      let s = await t.state();
      t.equal([s.fish.phase, s.fish.lost && s.fish.lost.why], ['lost', 'snap'], 'reeling through a 16 lb hybrid surge still snaps');
      await t.game('step', 100);
      // 4. Base Tier-1 spool headroom reaches 190 ft, warns at 155 ft, and spools out at 190 ft
      await hookFish(t, 'muskie', 34);
      await t.game('setState', { fish: { fight: { dist: 152, stamina: 1, heading: 1, surge: 4.5, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', false);
      await t.game('act', 'rod', 0);
      let warned = false, over150 = false;
      for (let i = 0; i < 60; i++) {
        await t.game('step', 6);
        s = await t.state();
        if (s.fish.phase !== 'fight') break;
        if (s.fish.fight.dist > 150) over150 = true;
        if (s.fish.fight.dist >= 155 && s.fish.fight.spoolWarn) warned = true;
      }
      t.equal(over150, true, 'spool extends cleanly past old 140 ft cap on Tier-1 gear');
      t.equal(warned, true, 'spool warning activates at >= 155 ft');
      t.equal([s.fish.phase, s.fish.lost && s.fish.lost.why], ['lost', 'spooled'], 'reaching 190 ft triggers spool-out loss');
      await t.game('resume');
    },
  },
  {
    name: 'non-surge trophy reeling and 500-seed fight fairness',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 23 });
      await fishAt(t, 'd-flats');
      await t.game('pause');
      // 1. Non-surge baseline reeling on 16-38 lb trophies settles inside 0.70-0.84 GOOD with zero snaps
      for (const [sp, w] of [['hybrid', 16], ['striper', 25], ['muskie', 34], ['striper', 38]]) {
        await hookFish(t, sp, w);
        await t.game('setState', { profile: { upgrades: { reel: false } }, fish: { fight: { dist: 85, stamina: 1, heading: 1, surge: 0, surgeT: 99, jumpT: 99 } } });
        await t.game('act', 'reel', true);
        await t.game('act', 'rod', 0);
        let peak = 0;
        for (let i = 0; i < 12; i++) {
          await t.game('step', 5);
          const q = await t.state();
          t.equal(q.fish.phase, 'fight', `${w} lb ${sp} does not snap on non-surge baseline reeling`);
          peak = Math.max(peak, q.fish.fight.tension);
        }
        t.expect(peak >= 0.68 && peak <= 0.845, `${w} lb ${sp} non-surge reeling sits in 0.70-0.84 GOOD (${peak.toFixed(3)})`);
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
      }
      // 2. 500-seed disciplined fight fairness across 16 lb hybrid, 25 lb striper, and 34 lb muskie on Tier-1 gear (200 ms human reaction)
      for (const [sp, w] of [['hybrid', 16], ['striper', 25], ['muskie', 34]]) {
        const res = await t.game('act', 'simFight', { sp, w, seeds: 500, reelUp: false, dist: 85, reactSteps: 12 });
        t.log(`500-seed ${w} lb ${sp}: ${JSON.stringify(res)}`);
        t.equal(res.snap, 0, `${w} lb ${sp}: 0 unavoidable snaps over 500 seeds`);
        t.expect(res.landed >= 475, `${w} lb ${sp}: >=95% disciplined landing rate (${res.landed}/500)`);
        t.expect(res.maxNonReelT <= 0.845, `${w} lb ${sp}: slipping drag stays below 0.85 (${res.maxNonReelT})`);
        t.expect(res.maxNonSurgeReelT <= 0.845, `${w} lb ${sp}: non-surge reeling stays below 0.85 (${res.maxNonSurgeReelT})`);
      }
      await t.game('resume');
    },
  },
  {
    name: 'surge and jump anticipation windups',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, seed: 29 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      // 1. 0.35 s surgeWindup pre-commits nextHeading, holds baseline pull, then transitions cleanly into surge
      await hookFish(t, 'hybrid', 16);
      await t.game('setState', { fish: { fight: { dist: 75, stamina: 1, heading: 1, surge: 0, surgeWindup: 0, surgeT: 0.01, jumpT: 99 } } });
      await t.game('act', 'reel', true);
      await t.game('act', 'rod', -1);
      await t.game('step', 1);
      let s = await t.state();
      const f1 = s.fish.fight;
      t.expect(f1.surgeWindup > 0.30 && f1.surgeWindup <= 0.35, `surge enters 0.35 s surgeWindup (${f1.surgeWindup.toFixed(3)})`);
      t.equal(f1.surge, 0, 'surge pull does not activate during windup');
      t.expect(typeof f1.nextHeading === 'number', 'nextHeading is pre-committed during surgeWindup');
      const committed = f1.nextHeading;
      // Mid-windup (~0.18 s): still holding baseline pull with no snap even if still reeling
      await t.game('step', 10);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'holding reel briefly into surgeWindup does not snap');
      t.expect(s.fish.fight.surgeWindup > 0 && s.fish.fight.surge === 0, 'still inside surgeWindup at 0.18 s');
      t.expect(/Surging!/.test(s.derived.status), `status telegraphs surge windup (${s.derived.status})`);
      // Release reel and steer against nextHeading before surge starts, then step past 0.35 s
      await t.game('act', 'reel', false);
      await t.game('act', 'rod', committed >= 0 ? -1 : 1);
      await t.game('step', 12);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'reacting during surgeWindup survives surge onset');
      t.expect(s.fish.fight.surge > 0 && s.fish.fight.surgeWindup === 0, 'surge activates after 0.35 s windup');
      t.equal(s.fish.fight.heading, committed, 'heading switches to pre-committed nextHeading at surge onset');
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });

      // 2. 0.40 s jumpWindup gives 0.75 s total reaction window before apex check and replaces hidden jumpFrom with active breach/apex slack check
      await hookFish(t, 'largemouth', 4);
      await t.game('setState', { fish: { fight: { dist: 40, stamina: 0.9, tension: 0.05, surgeT: 99, jump: 0, jumpWindup: 0, jumpT: 0.01 } } });
      await t.game('act', 'reel', false);
      await t.game('step', 1);
      s = await t.state();
      t.expect(s.fish.fight.jumpWindup > 0.35 && s.fish.fight.jumpWindup <= 0.40, `jump enters 0.40 s jumpWindup (${s.fish.fight.jumpWindup.toFixed(3)})`);
      t.equal(s.fish.fight.jump, 0, 'fish stays submerged during jumpWindup');
      t.expect(/Rising to jump/.test(s.derived.status), `status telegraphs jump windup (${s.derived.status})`);
      // Player reacts during jumpWindup by reeling up out of slack before breach, then eases off on breach
      await t.game('act', 'reel', true);
      await t.game('step', 24);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'reacting during jumpWindup recovers from slack before breach');
      t.expect(s.fish.fight.jump > 0 && s.fish.fight.jumpWindup === 0, 'fish breaches after 0.40 s jumpWindup');
      await t.game('act', 'reel', false);
      await t.game('step', 30);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'easing off after tightening during jumpWindup survives apex cleanly');
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });

      // 3. Stale jumpFrom < 0.15 never causes a false slack loss when active tension at breach/apex is tight
      await hookFish(t, 'largemouth', 4);
      await t.game('setState', { fish: { fight: { dist: 35, stamina: 0.8, tension: 0.45, jump: 0.7, jumpFrom: 0.02, jumpT: 99, surgeT: 99 } } });
      await t.game('act', 'reel', false);
      await t.game('step', 26);
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'stale jumpFrom < 0.15 does not throw hook when active tension is tight');
      await t.game('resume');
    },
  },
  {
    name: 'boat-side last run climax on quality and trophy fish',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 31 });
      await fishAt(t, 'd-flats');
      await t.game('pause');
      // 1. Non-qualifying fish (<4 lb bass, <10 lb hybrid, catfish) do NOT trigger a boat-side last run
      for (const [sp, w] of [['largemouth', 3.5], ['hybrid', 8.0], ['blueCat', 15.0]]) {
        await hookFish(t, sp, w);
        await t.game('setState', { fish: { fight: { dist: 20, stamina: 0.12, t: 2, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99 } } });
        await t.game('act', 'reel', true);
        await t.game('step', 120);
        const s = await t.state();
        t.equal(s.fish.fight ? s.fish.fight.lastRunDone : false, false, `${w} lb ${sp} does not trigger Boat-Side Last Run`);
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, catch: null } });
      }
      // 2. Qualifying fish (>=4.0 lb bass and >=10 lb hybrid/muskie) crossing 12-18 ft trigger ONE telegraphed 0.35s last run safely capped by slipping drag
      for (const [sp, w] of [['largemouth', 4.5], ['hybrid', 12.0], ['muskie', 18.0]]) {
        await hookFish(t, sp, w);
        let s = await t.state();
        const triggerAt = s.fish.fight.lastRunAt;
        t.expect(triggerAt >= 12 && triggerAt <= 18, `${w} lb ${sp} arms lastRunAt inside 12-18 ft (${triggerAt.toFixed(1)} ft)`);
        // Drain stamina below 0.20 (where normal surges stop) and reel from 22 ft across 12-18 ft
        await t.game('setState', { profile: { upgrades: { reel: false } }, fish: { fight: { dist: 22, stamina: 0.14, t: 2, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99 } } });
        await t.game('act', 'reel', true);
        let windupSeen = false, surgeSeen = false, maxSlipT = 0;
        for (let step = 0; step < 360; step++) {
          await t.game('step', 2);
          s = await t.state();
          if (s.fish.phase !== 'fight') break;
          const f = s.fish.fight;
          if (f.lastRun && f.surgeWindup > 0 && !windupSeen) {
            windupSeen = true;
            t.expect(f.surgeWindup <= 0.35 && f.surgeWindup > 0.25, `${w} lb ${sp} last run opens 0.35s surgeWindup (${f.surgeWindup.toFixed(3)})`);
            t.expect(/Boat-side last run/.test(s.derived.status), `status announces Boat-side last run (${s.derived.status})`);
            // Disciplined player eases off and steers opposite during windup
            await t.game('act', 'reel', false);
            await t.game('act', 'rod', (f.nextHeading ?? f.heading) >= 0 ? -1 : 1);
          }
          if (f.lastRun && f.surge > 0) {
            surgeSeen = true;
            maxSlipT = Math.max(maxSlipT, f.tension);
          }
          if (surgeSeen && !f.lastRun && f.surge <= 0) {
            // Resume reeling after last run finishes
            await t.game('act', 'reel', true);
          }
        }
        t.equal(windupSeen, true, `${w} lb ${sp} triggered telegraphed Boat-Side Last Run windup`);
        t.equal(surgeSeen, true, `${w} lb ${sp} executed Boat-Side Last Run surge`);
        t.expect(maxSlipT <= 0.821, `${w} lb ${sp} last run safely capped by Tier-1 slipping drag (${maxSlipT.toFixed(3)})`);
        t.equal(s.fish.phase, 'landed', `${w} lb ${sp} lands cleanly after surviving Boat-Side Last Run`);
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, catch: null } });
      }
      await t.game('resume');
    },
  },
  {
    name: 'active hop-pause beats AFK motionless soaking on artificial lures',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, seed: 37 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      // 1. Artificial bottom lure (craw) holds full 1.05x post-hop pause peak for 3.5 s, decays smoothly to 0.25x by 8.0 s motionless
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      const slow = (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'slow', nearCover: true, stillT: 0 })).total;
      const pause0 = (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'pause', nearCover: true, stillT: 0 })).total;
      const pause35 = (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'pause', nearCover: true, stillT: 3.5 })).total;
      const pause575 = (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'pause', nearCover: true, stillT: 5.75 })).total;
      const pause8 = (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'pause', nearCover: true, stillT: 8.0 })).total;
      t.expect(Math.abs(pause0 / slow - 1.05) < 0.005, `craw pause at 0 s holds 1.05x peak (${(pause0 / slow).toFixed(3)})`);
      t.expect(Math.abs(pause35 - pause0) < 1e-6, 'craw pause holds full 1.05x peak through 3.5 s');
      t.expect(pause575 < pause0 && pause575 > pause8, `craw pause decays smoothly mid-window (${pause575.toFixed(3)} between ${pause0.toFixed(3)} and ${pause8.toFixed(3)})`);
      t.expect(Math.abs(pause8 / slow - 0.25) < 0.005, `craw pause decays to 0.25x by 8.0 s motionless (${(pause8 / slow).toFixed(3)})`);
      // Active hop-pause cadence (1 s slow + 3 s pause) beats 15 s AFK motionless soaking by >= 1.4x
      const hopAvg = (slow * 1.0 + pause0 * 3.0) / 4.0;
      let afkSum = 0;
      for (let i = 0; i < 15; i++) {
        afkSum += (await t.game('act', 'odds', { x: 0.5, y: 0.45, depth: 20, speed: 'pause', nearCover: true, stillT: i + 0.5 })).total;
      }
      const afkAvg = afkSum / 15;
      t.expect(hopAvg >= afkAvg * 1.4, `active hop-pause (${hopAvg.toFixed(3)}) beats AFK soaking (${afkAvg.toFixed(3)}) by >= 1.4x (${(hopAvg / afkAvg).toFixed(2)}x)`);

      // 2. In-spot retrieve tracks F.stillT, displays hop/twitch nudge past 3.5 s, and resets on reel or twitch
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'reel', false);
      await t.game('step', 180); // 3.0 s motionless
      let s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.stillT >= 2.9 && s.fish.stillT <= 3.1, `stillT tracks motionless seconds (${s.fish.stillT.toFixed(2)} s)`);
      t.expect(!/sitting still/i.test(s.derived.status), 'no motionless nudge before 3.5 s');
      await t.game('step', 120); // 5.0 s motionless
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.stillT >= 4.5, `stillT advances past 3.5 s (${s.fish.stillT.toFixed(2)} s)`);
      t.expect(/hop or twitch/i.test(s.derived.status), `motionless nudge prompts hop or twitch (${s.derived.status})`);
      // Twitch resets stillT to 0 and clears nudge
      await t.game('act', 'setHook');
      s = await t.state();
      t.equal(s.fish.stillT, 0, 'twitching resets stillT to 0');
      t.expect(!/sitting still/i.test(s.derived.status), 'twitch clears motionless nudge');
      // Reeling also resets stillT to 0
      await t.game('step', 240); // 4.0 s motionless
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.stillT > 3.5, `stillT climbs again (${s.fish.stillT.toFixed(2)} s)`);
      await t.game('act', 'reel', true);
      await t.game('step', 2);
      s = await t.state();
      t.equal(s.fish.stillT, 0, 'reeling resets stillT to 0');

      // 3. Natural live/scented baits (crawler, dough, waxworm) retain indefinite soaking with zero decay and no nudge
      for (const baitId of ['crawler', 'dough', 'waxworm']) {
        const b0 = (await t.game('act', 'table', {
          lake: 'catherine', month: 3, Tw: 56, min: 10 * 60, sky: 'clear', clarity: 'stained', air: 62,
          spot: { type: 'tailrace', depth: 8 }, lure: baitId, color: 'natural', speed: 'pause',
          lureDepth: 6, bottom: 8, nearCover: true, eagle: false, gen: false, pressure: 0, stocking: false, stillT: 0,
        })).total;
        const b15 = (await t.game('act', 'table', {
          lake: 'catherine', month: 3, Tw: 56, min: 10 * 60, sky: 'clear', clarity: 'stained', air: 62,
          spot: { type: 'tailrace', depth: 8 }, lure: baitId, color: 'natural', speed: 'pause',
          lureDepth: 6, bottom: 8, nearCover: true, eagle: false, gen: false, pressure: 0, stocking: false, stillT: 15,
        })).total;
        t.expect(b0 > 0 && Math.abs(b15 - b0) < 1e-6, `${baitId} keeps full indefinite soaking at 15 s (${b0.toFixed(3)} vs ${b15.toFixed(3)})`);
      }
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'lure', 'crawler', 'natural');
      await castTo(t, 0.5, 0.35);
      await t.game('act', 'reel', false);
      await t.game('step', 300); // 5.0 s soaking live bait
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(!/sitting still/i.test(s.derived.status), 'live bait does not show motionless hop/twitch nudge');
      await t.game('resume');
    },
  },
  {
    name: 'swimbait speed-tiered depths and deep open-water countdown',
    viewports: ['desktop'],
    async run(t) {
      // 1. DeGray January Hybrid Flats (18 ft): speed-tiered depths (slow ~bottom-1, med ~14 ft, fast ~7 ft) and 2.2 ft/s countdown sink
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 41 });
      await fishAt(t, 'd-flats');
      await t.game('pause');
      await t.game('act', 'lure', 'swim', 'shad');
      // Tooltip mentions counting down and slow-rolling deep
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      const tipTxt = await t.page.locator('#modal .lure-row.on').innerText();
      t.expect(/count it down|slow-roll/i.test(tipTxt), `swimbait tooltip explains countdown & slow-rolling (${tipTxt.replace(/\s+/g, ' ')})`);
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // Pause countdown sinks at 2.2 ft/s (4 s -> ~8.8 ft)
      await castTo(t, 0.5, 0.15);
      await t.game('act', 'reel', false);
      await t.game('step', 240); // 4.0 s
      let s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.lureP.depth >= 8.2 && s.fish.lureP.depth <= 9.4, `swimbait sinks at ~2.2 ft/s when paused (${s.fish.lureP.depth.toFixed(1)} ft in 4 s)`);

      // Slow retrieve on ~18 ft Hybrid Flats runs near bottom - 1 (15.5..18 ft) instead of 8 ft ceiling
      await t.game('act', 'speed', 'slow');
      await t.game('act', 'reel', true);
      await t.game('step', 360); // 6.0 s slow-roll
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dSlow = s.fish.lureP.depth;
      t.expect(dSlow >= 15.0, `swimbait on slow reaches deep Hybrid Flats band (${dSlow.toFixed(1)} ft)`);

      // Med retrieve settles near 14 ft; fast retrieve climbs toward 7 ft
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await castTo(t, 0.5, 0.12);
      await t.game('act', 'speed', 'med');
      await t.game('act', 'reel', true);
      await t.game('step', 420); // 7.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dMed = s.fish.lureP.depth;
      t.expect(dMed >= 12.5 && dMed <= 15.0, `swimbait on med runs near 14 ft (${dMed.toFixed(1)} ft)`);

      await t.game('act', 'speed', 'fast');
      await t.game('step', 240); // 4.0 s fast
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dFast = s.fish.lureP.depth;
      t.expect(dFast >= 6.0 && dFast <= 8.5, `swimbait on fast climbs to ~7 ft (${dFast.toFixed(1)} ft)`);
      t.expect(dSlow > dMed && dMed > dFast, `speed tiers order strictly slow (${dSlow.toFixed(1)}) > med (${dMed.toFixed(1)}) > fast (${dFast.toFixed(1)})`);

      // Hybrid bite odds at slow depth beat the old 8 ft ceiling decisively
      const oOld = await t.game('act', 'odds', { x: 0.5, y: 0.4, depth: 8, speed: 'slow', nearCover: false });
      const oNew = await t.game('act', 'odds', { x: 0.5, y: 0.4, depth: dSlow, speed: 'slow', nearCover: false });
      const hyOld = (oOld.rows.find((r) => r.sp === 'hybrid') || { v: 0 }).v;
      const hyNew = (oNew.rows.find((r) => r.sp === 'hybrid') || { v: 0 }).v;
      t.expect(hyNew > hyOld * 8, `DeGray Hybrid Flats hybrid odds jump at slow swimbait depth (${hyNew.toFixed(3)} vs ${hyOld.toFixed(3)} at 8 ft)`);

      // 2. Summer Ouachita deep channel (July, 40+ ft): count down past 30 ft and slow-roll through 25-45 ft striper band
      await quick(t, { lake: 'ouachita', month: 7, tier: 'regional', seed: 43 });
      await fishAt(t, 'o-main');
      await t.game('pause');
      await t.game('act', 'lure', 'swim', 'shad');
      await castTo(t, 0.5, 0.12);
      await t.game('act', 'reel', false);
      await t.game('step', 900); // 15 s countdown -> ~33 ft
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dCount = s.fish.lureP.depth;
      t.expect(dCount >= 30, `swimbait counts down into summer 35 ft striper band (${dCount.toFixed(1)} ft)`);
      await t.game('act', 'speed', 'slow');
      await t.game('act', 'reel', true);
      await t.game('step', 360); // 6 s slow-roll stays deep (22-30 ft)
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.lureP.depth >= 21.5, `slow-rolling stays >= 22 ft on deep open water (${s.fish.lureP.depth.toFixed(1)} ft)`);
      const stOld = ((await t.game('act', 'odds', { x: 0.5, y: 0.5, depth: 8, speed: 'slow', nearCover: false })).rows.find((r) => r.sp === 'striper') || { v: 0 }).v;
      const stNew = ((await t.game('act', 'odds', { x: 0.5, y: 0.5, depth: dCount, speed: 'slow', nearCover: false })).rows.find((r) => r.sp === 'striper') || { v: 0 }).v;
      t.expect(stNew > 0.1 && stNew > stOld * 100, `summer Ouachita striper odds recover at counted-down depth (${stNew.toFixed(4)} vs ${stOld.toFixed(5)} at 8 ft)`);
      await t.game('resume');
    },
  },
  {
    name: 'phase-locked lure swaps and guarded twitching (no repeat or fouled spam)',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, seed: 47 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      // 1. Lure swaps allowed in aim and back phases
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      t.equal(await t.page.locator('#fishbar .btn.lure').isDisabled(), false, 'Lure button enabled in aim phase');
      await t.page.keyboard.press('l');
      let s = await t.state();
      t.equal(s.ui.modal, 'tackle', 'L hotkey opens Tackle Box in aim phase');
      await t.page.keyboard.press('Escape');
      await t.game('setState', { fish: { phase: 'back', waitT: 0.5 } });
      t.equal(await t.page.locator('#fishbar .btn.lure').isDisabled(), false, 'Lure button enabled in back phase');
      await t.game('act', 'lure', 'jerk', 'shad');
      s = await t.state();
      t.equal([s.fish.lure, s.fish.color], ['jerk', 'shad'], 'setLure succeeds in back phase');
      await t.game('setState', { fish: { phase: 'aim', lureP: null } });

      // 2. Lure swaps blocked across flight, retrieve, bite, fight, snag, lost, and landed phases
      const checkBlocked = async (label) => {
        const before = (await t.state()).fish.lure;
        const btn = t.page.locator('#fishbar .btn.lure');
        if (await btn.count()) t.equal(await btn.isDisabled(), true, `Lure button disabled during ${label}`);
        await t.page.keyboard.press('l');
        await t.game('act', 'lure', 'crankD', 'chartreuse');
        const q = await t.state();
        t.equal([q.ui.modal === 'tackle', q.fish.lure], [false, before], `lure swap & L hotkey blocked during ${label}`);
      };
      await t.game('act', 'cast', 0.5, 0.25, 1);
      await checkBlocked('flight');
      await t.game('act', 'finishAnim');
      await checkBlocked('retrieve');
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      await checkBlocked('bite');
      await t.game('act', 'setHook');
      await checkBlocked('fight');
      await t.game('setState', { fish: { phase: 'snag', waitT: 1.0 } });
      await checkBlocked('snag');
      await t.game('setState', { fish: { phase: 'lost', waitT: 1.0 } });
      await checkBlocked('lost');
      await t.game('setState', { fish: { phase: 'aim', lureP: null, fight: null, bite: null } });

      // 3. Enter key-repeat is ignored and twitching enforces 0.45 s cooldown
      await t.game('act', 'lure', 'jerk', 'shad');
      await castTo(t, 0.5, 0.2);
      await t.game('setState', { fish: { follow: { sp: 'largemouth', t: 5, ox: 0.02 } } });
      const y0 = (await t.state()).fish.lureP.y;
      await t.page.evaluate(() => {
        for (let i = 0; i < 10; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
      });
      s = await t.state();
      t.equal([s.fish.phase, s.fish.twitchCd, s.fish.lureP.y], ['retrieve', 0, y0], 'repeated Enter keydown events do not fire twitches');
      // One clean non-repeat Enter fires a single twitch and starts 0.45 s cooldown
      await t.page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: false, bubbles: true })); });
      s = await t.state();
      const y1 = s.fish.lureP.y;
      t.expect(y1 > y0 + 0.02, `first non-repeat Enter twitches lure forward (${y0.toFixed(3)} -> ${y1.toFixed(3)})`);
      t.expect(s.fish.twitchCd >= 0.44 && s.fish.twitchCd <= 0.45, `twitch sets 0.45 s cooldown (${s.fish.twitchCd.toFixed(3)})`);
      // Return to retrieve if follow bit on the first twitch, keeping twitchCd active to test cooldown
      if (s.fish.phase === 'bite') await t.game('setState', { fish: { phase: 'retrieve', bite: null, follow: { sp: 'largemouth', t: 5, ox: 0.02 }, twitchCd: 0.4 } });
      else await t.game('setState', { fish: { follow: { sp: 'largemouth', t: 5, ox: 0.02 } } });
      const yAfterFirst = (await t.state()).fish.lureP.y;
      for (let i = 0; i < 6; i++) await t.game('act', 'setHook');
      s = await t.state();
      t.equal([s.fish.phase, s.fish.lureP.y], ['retrieve', yAfterFirst], 'rapid twitches during 0.45 s cooldown are ignored');
      // After 0.46 s (28 frames), cooldown expires and the next twitch works
      await t.game('step', 28);
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('setState', { fish: { phase: 'retrieve', bite: null } }); s = await t.state(); }
      const yPreSecond = s.fish.lureP.y;
      t.equal(s.fish.twitchCd, 0, 'twitch cooldown expires after 0.45 s');
      await t.game('act', 'setHook');
      s = await t.state();
      t.expect(s.fish.lureP.y > yPreSecond + 0.02, 'twitch succeeds once 0.45 s cooldown clears');

      // 4. Fouled lure cannot twitch or trigger follow strikes
      await t.game('setState', { fish: { phase: 'retrieve', bite: null, fouled: true, twitchCd: 0, follow: { sp: 'largemouth', t: 5, ox: 0.02 } } });
      const yFouled = (await t.state()).fish.lureP.y;
      for (let i = 0; i < 5; i++) await t.game('act', 'setHook');
      s = await t.state();
      t.equal([s.fish.phase, s.fish.twitchCd, s.fish.lureP.y], ['retrieve', 0, yFouled], 'fouled lure blocks twitching and follow strikes');
      await t.game('resume');
    },
  },
  {
    name: 'decoupled fight steering across mouse, touch Fight Control Bar, and keyboard',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, seed: 53 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      await hookFish(t, 'largemouth', 5.0);
      await t.game('setState', { fish: { fight: { dist: 70, stamina: 1, heading: 1, surge: 0, surgeT: 99, jumpT: 99 } } });
      const lay = await t.game('act', 'layout');

      // 1. Contextual Fight Control Bar hides inert Lure & Slow/Med/Fast and shows >=48px Pull Left/Right flanking >=64px #action
      const barInfo = await t.page.evaluate(() => ({
        inFight: document.getElementById('fishbar').classList.contains('in-fight'),
        lureHidden: document.querySelector('#fishbar .btn.lure').hidden,
        segsHidden: document.querySelector('#fishbar .segs').hidden,
        steerLHidden: document.getElementById('steer-left').hidden,
        steerRHidden: document.getElementById('steer-right').hidden,
      }));
      t.equal(barInfo, { inFight: true, lureHidden: true, segsHidden: true, steerLHidden: false, steerRHidden: false }, 'Fight Control Bar replaces inert Lure/Slow/Med/Fast with steering pads');
      t.expect(lay.steerLeft && lay.steerLeft.w >= 48 && lay.steerLeft.h >= 48, `Pull Left pad >= 48 px (${lay.steerLeft && lay.steerLeft.w}x${lay.steerLeft && lay.steerLeft.h})`);
      t.expect(lay.steerRight && lay.steerRight.w >= 48 && lay.steerRight.h >= 48, `Pull Right pad >= 48 px (${lay.steerRight && lay.steerRight.w}x${lay.steerRight && lay.steerRight.h})`);
      t.expect(lay.action && lay.action.w >= 64 && lay.action.h >= 64, `Hold to Reel button >= 64 px (${lay.action && lay.action.w}x${lay.action && lay.action.h})`);
      await t.shot('12d-fight-controls');

      // 2. In-place #fishbar patching preserves the #action DOM node across reel toggle (no pointer-capture destruction)
      const sameActionNode = await t.page.evaluate(() => {
        const a0 = document.getElementById('action');
        window.__game.act('reel', true);
        const a1 = document.getElementById('action');
        window.__game.act('reel', false);
        const a2 = document.getElementById('action');
        return a0 === a1 && a1 === a2;
      });
      t.equal(sameActionNode, true, '#action DOM node is patched in-place without innerHTML rebuild');

      if (t.viewport === 'desktop') {
        // 3A. Desktop mouse: continuous canvas pointermove steers while easing off (!F.reel), survives mouseup, and zeroes on pointerleave
        const cx = lay.water.x + lay.water.w * 0.5;
        const cy = lay.water.y + lay.water.h * 0.5;
        await t.page.mouse.move(cx - lay.water.w * 0.35, cy);
        let s = await t.state();
        t.equal(s.fish.reel, false, 'desktop hover-steer works while NOT reeling');
        t.expect(s.fish.rod < -0.8, `hovering left steers rod left without reeling (${s.fish.rod.toFixed(2)})`);
        // Press, drag right, release mouse button -> rod stays steered right while easing off
        await t.page.mouse.down();
        await t.page.mouse.move(cx + lay.water.w * 0.35, cy);
        s = await t.state();
        t.equal(s.fish.reel, true, 'mousedown reels');
        t.expect(s.fish.rod > 0.8, `dragging right steers rod right (${s.fish.rod.toFixed(2)})`);
        await t.page.mouse.up();
        s = await t.state();
        t.equal(s.fish.reel, false, 'mouseup eases off reel');
        t.expect(s.fish.rod > 0.8, `mouseup preserves mouse rod steering while easing off (${s.fish.rod.toFixed(2)})`);
        // Moving mouse left after mouseup continues steering left without reeling
        await t.page.mouse.move(cx - lay.water.w * 0.35, cy);
        s = await t.state();
        t.expect(s.fish.reel === false && s.fish.rod < -0.8, `hovering left after mouseup steers left (${s.fish.rod.toFixed(2)})`);
        // Leaving canvas zeroes mouse rod steering
        await t.page.evaluate(() => {
          document.getElementById('cv').dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1, pointerType: 'mouse', bubbles: false }));
        });
        s = await t.state();
        t.equal(s.fish.rod, 0, 'pointerleave zeroes mouse rod steering');
      } else {
        // 3B. Mobile touch: Fight Control Bar pads steer without reeling, support multi-touch reel release while steering, and #action supports horizontal drag steering
        const res = await t.page.evaluate(() => {
          const padL = document.getElementById('steer-left');
          const padR = document.getElementById('steer-right');
          const act = document.getElementById('action');
          const rl = padL.getBoundingClientRect();
          const rr = padR.getBoundingClientRect();
          const ra = act.getBoundingClientRect();
          // Hold Pull Left without reeling
          padL.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 10, pointerType: 'touch', clientX: rl.x + rl.width / 2, clientY: rl.y + rl.height / 2, bubbles: true }));
          const s1 = window.__game.getState().fish;
          // Multi-touch: press #action with second finger, then release #action while still holding Pull Left
          act.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: ra.x + ra.width / 2, clientY: ra.y + ra.height / 2, bubbles: true }));
          const s2 = window.__game.getState().fish;
          act.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, pointerType: 'touch', clientX: ra.x + ra.width / 2, clientY: ra.y + ra.height / 2, bubbles: true }));
          const s3 = window.__game.getState().fish;
          padL.dispatchEvent(new PointerEvent('pointerup', { pointerId: 10, pointerType: 'touch', clientX: rl.x + rl.width / 2, clientY: rl.y + rl.height / 2, bubbles: true }));
          const s4 = window.__game.getState().fish;
          // Hold Pull Right without reeling
          padR.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, pointerType: 'touch', clientX: rr.x + rr.width / 2, clientY: rr.y + rr.height / 2, bubbles: true }));
          const s5 = window.__game.getState().fish;
          padR.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, pointerType: 'touch', clientX: rr.x + rr.width / 2, clientY: rr.y + rr.height / 2, bubbles: true }));
          // Horizontal drag on #action steers smoothly while reeling
          const ax = ra.x + ra.width / 2, ay = ra.y + ra.height / 2;
          act.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, pointerType: 'touch', clientX: ax, clientY: ay, bubbles: true }));
          act.dispatchEvent(new PointerEvent('pointermove', { pointerId: 13, pointerType: 'touch', clientX: ax - 70, clientY: ay, bubbles: true }));
          const s6 = window.__game.getState().fish;
          act.dispatchEvent(new PointerEvent('pointermove', { pointerId: 13, pointerType: 'touch', clientX: ax + 70, clientY: ay, bubbles: true }));
          const s7 = window.__game.getState().fish;
          act.dispatchEvent(new PointerEvent('pointerup', { pointerId: 13, pointerType: 'touch', clientX: ax + 70, clientY: ay, bubbles: true }));
          const s8 = window.__game.getState().fish;
          return {
            padLNoReel: [s1.reel, s1.rod],
            multiBoth: [s2.reel, s2.rod],
            multiReleaseReelKeepsSteer: [s3.reel, s3.rod],
            padLRelease: [s4.reel, s4.rod],
            padRNoReel: [s5.reel, s5.rod],
            dragLeft: [s6.reel, s6.rod],
            dragRight: [s7.reel, s7.rod],
            dragRelease: [s8.reel, s8.rod],
          };
        });
        t.equal(res.padLNoReel, [false, -1], 'Pull Left pad steers left without reeling');
        t.equal(res.multiBoth, [true, -1], 'multi-touch holds reel + Pull Left together');
        t.equal(res.multiReleaseReelKeepsSteer, [false, -1], 'releasing reel keeps Pull Left steering active');
        t.equal(res.padLRelease, [false, 0], 'releasing Pull Left zeroes rod');
        t.equal(res.padRNoReel, [false, 1], 'Pull Right pad steers right without reeling');
        t.expect(res.dragLeft[0] === true && res.dragLeft[1] <= -0.9, `horizontal drag left on #action steers left (${res.dragLeft[1].toFixed(2)})`);
        t.expect(res.dragRight[0] === true && res.dragRight[1] >= 0.9, `horizontal drag right on #action steers right (${res.dragRight[1].toFixed(2)})`);
        t.equal(res.dragRelease, [false, 0], 'releasing #action drag stops reeling and zeroes rod');
      }

      // 4. Phase end restores regular #fishbar controls and zeroes rod
      await t.game('act', 'land');
      let s = await t.state();
      t.equal(s.fish.rod, 0, 'landing zeroes F.rod');
      await t.game('act', 'release');
      const afterBar = await t.page.evaluate(() => ({
        inFight: document.getElementById('fishbar').classList.contains('in-fight'),
        lureHidden: document.querySelector('#fishbar .btn.lure').hidden,
        segsHidden: document.querySelector('#fishbar .segs').hidden,
        steerLHidden: document.getElementById('steer-left').hidden,
        steerRHidden: document.getElementById('steer-right').hidden,
      }));
      t.equal(afterBar, { inFight: false, lureHidden: false, segsHidden: false, steerLHidden: true, steerRHidden: true }, 'resolving fight restores Lure/Speed controls and hides steering pads');
      await t.game('resume');
    },
  },
  {
    name: 'lure depth physics, specialty rigs, extended twitches, and modality-aware hints',
    async run(t) {
      // 1. Bottom baits (craw): fast 3.8-4.0 ft/s deep sink, smooth 0.8-1.4 ft reel-hop off bottom, and pause-drop settle
      await quick(t, { lake: 'hamilton', month: 5, seed: 61 });
      await fishAt(t, 'h-channel');
      await t.game('pause');
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      await t.game('act', 'speed', 'med');
      await castTo(t, 0.5, 0.25);
      // Lure- and modality-aware retrieve hint on desktop vs mobile
      let s = await t.state();
      const crawHint = s.derived.status;
      t.expect(/sink|bottom|hop/i.test(crawHint), `craw retrieve hint is lure-specific (${crawHint})`);
      if (t.viewport === 'mobile') {
        t.expect(!/\(or Enter\)/i.test(crawHint), `mobile craw hint omits desktop "(or Enter)" (${crawHint})`);
      } else {
        t.expect(/\(or Enter\)/i.test(crawHint), `desktop craw hint includes "(or Enter)" (${crawHint})`);
      }
      // 4 s pause sink at 3.8-4.0 ft/s -> ~15.6 ft (well above old 1.5 ft/s = 6.0 ft)
      await t.game('act', 'reel', false);
      await t.game('step', 240); // 4.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.lureP.depth >= 14.5 && s.fish.lureP.depth <= 16.5, `craw sinks at 3.8-4.0 ft/s (${s.fish.lureP.depth.toFixed(1)} ft in 4 s)`);
      // Settle fully onto bottom (~18.7 ft at y=0.25)
      await t.game('step', 180); // +3.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dBottom = s.fish.lureP.depth;
      t.expect(dBottom >= 18.0, `craw reaches deep channel bottom cleanly (${dBottom.toFixed(1)} ft)`);
      // Reeling hops craw 0.8-1.4 ft off bottom (fixing duplicate-arg Math.max no-op)
      await t.game('act', 'reel', true);
      await t.game('step', 36); // 0.6 s reel-hop
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const lift = dBottom - s.fish.lureP.depth;
      t.expect(lift >= 0.8 && lift <= 1.45, `reeling craw hops 0.8-1.4 ft off bottom (lifted ${lift.toFixed(2)} ft from ${dBottom.toFixed(2)} to ${s.fish.lureP.depth.toFixed(2)})`);
      // Pausing drops it cleanly back to bottom
      await t.game('act', 'reel', false);
      await t.game('step', 36); // 0.6 s drop
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(Math.abs(s.fish.lureP.depth - dBottom) < 0.25, `pausing craw settles back onto bottom (${s.fish.lureP.depth.toFixed(2)} vs ${dBottom.toFixed(2)})`);

      // 2. Drop-shot: sinks 3.8 ft/s and hovers 1.5 ft off bottom
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'lure', 'dropshot', 'green pumpkin');
      await castTo(t, 0.5, 0.25);
      await t.game('act', 'reel', false);
      await t.game('step', 360); // 6.0 s -> settles at bottom - 1.5
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const dsHover = dBottom - s.fish.lureP.depth;
      t.expect(dsHover >= 1.3 && dsHover <= 1.7, `dropshot hovers ~1.5 ft off bottom (${dsHover.toFixed(2)} ft off ${dBottom.toFixed(1)} ft bottom)`);

      // 3. Weighted bottom-leader floating dough (CD-WF1-08): hits deep catfish in channel AND 6 ft trout in 8 ft tailrace
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'lure', 'dough', 'natural');
      await castTo(t, 0.5, 0.25);
      s = await t.state();
      t.expect(/dough|bottom/i.test(s.derived.status) && !/\(or Enter\)/i.test(s.derived.status), `dough retrieve hint matches rig (${s.derived.status})`);
      await t.game('act', 'reel', false);
      await t.game('step', 360); // 6.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const doughOffChan = dBottom - s.fish.lureP.depth;
      t.expect(s.fish.lureP.depth >= 15.5 && doughOffChan >= 1.8 && doughOffChan <= 2.2, `dough uses deep bottom-leader rig in channel (${s.fish.lureP.depth.toFixed(2)} ft, ${doughOffChan.toFixed(2)} ft off bottom)`);

      // Tailrace (March Lake Catherine, generation off): dough hovers ~2 ft off bottom for trout; eggfly drifts 2-6 ft riding 1.8x current
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', seed: 63 });
      await t.game('setState', { day: { gen: [] } });
      await fishAt(t, 'c-tail');
      await t.game('pause');
      await t.game('act', 'lure', 'dough', 'natural');
      await castTo(t, 0.35, 0.6);
      await t.game('act', 'reel', false);
      await t.game('step', 240); // 4.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const doughTailDepth = s.fish.lureP.depth;
      const tailTrout = ((await t.game('act', 'odds', { x: s.fish.lureP.x, y: s.fish.lureP.y, depth: doughTailDepth, speed: 'pause', nearCover: true })).rows.find((r) => r.sp === 'trout') || { v: 0 }).v;
      t.expect(doughTailDepth >= 4.0 && doughTailDepth <= 7.0 && tailTrout > 0.25, `dough hovers in tailrace trout zone (${doughTailDepth.toFixed(2)} ft, trout v=${tailTrout.toFixed(3)})`);

      // Compare tailrace drift speed: eggfly rides 1.8x current vs craw 1.0x current and stays in 2-6 ft band
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      await castTo(t, 0.25, 0.6);
      const crawX0 = (await t.state()).fish.lureP.x;
      await t.game('act', 'reel', false);
      await t.game('step', 120); // 2.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const crawDx = s.fish.lureP.x - crawX0;

      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'lure', 'eggfly', 'natural');
      await castTo(t, 0.25, 0.6);
      s = await t.state();
      t.expect(/drift|current/i.test(s.derived.status) && !/\(or Enter\)/i.test(s.derived.status), `eggfly retrieve hint matches drift rig (${s.derived.status})`);
      const eggX0 = s.fish.lureP.x;
      await t.game('act', 'reel', false);
      await t.game('step', 120); // 2.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      const eggDx = s.fish.lureP.x - eggX0;
      t.expect(eggDx > crawDx * 1.6, `eggfly rides 1.8x tailrace current (eggfly dx=${eggDx.toFixed(3)} vs craw dx=${crawDx.toFixed(3)})`);
      // Even on deep water (h-channel), eggfly drifts neutrally in 2-6 ft (never sinks flat to bottom)
      await quick(t, { lake: 'hamilton', month: 5, seed: 65 });
      await fishAt(t, 'h-channel');
      await t.game('pause');
      await t.game('act', 'lure', 'eggfly', 'natural');
      await castTo(t, 0.5, 0.25);
      await t.game('act', 'reel', false);
      await t.game('step', 600); // 10.0 s
      s = await t.state();
      if (s.fish.phase === 'bite') { await t.game('step', 45); s = await t.state(); }
      t.expect(s.fish.lureP.depth >= 2.0 && s.fish.lureP.depth <= 6.1, `eggfly stays neutrally suspended in 2-6 ft on deep water (${s.fish.lureP.depth.toFixed(2)} ft)`);

      if (t.viewport === 'desktop') {
        // 4. Extended lure-appropriate twitch hop/reaction strikes beyond ['jerk','top','crank'] + hab forwarding for May Hamilton kicker
        await quick(t, { lake: 'hamilton', month: 5, seed: 67 });
        await fishAt(t, 'h-hump');
        await t.game('pause');
        for (const lureId of ['craw', 'dropshot', 'spinner', 'swim', 'tube']) {
          await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
          await t.game('act', 'lure', lureId);
          await castTo(t, 0.5, 0.35);
          if (lureId === 'craw') {
            await t.game('step', 240); // sink craw to bottom
            const beforeDepth = (await t.state()).fish.lureP.depth;
            await t.game('setState', { fish: { phase: 'retrieve', bite: null, twitchCd: 0, follow: null } });
            await t.game('act', 'setHook');
            const afterDepth = (await t.state()).fish.lureP.depth;
            t.expect(beforeDepth - afterDepth >= 1.0, `twitching craw hops it off bottom (${beforeDepth.toFixed(2)} -> ${afterDepth.toFixed(2)} ft)`);
          }
          const hits = await t.page.evaluate(() => {
            window.__game.seed(12345);
            let n = 0;
            for (let i = 0; i < 40; i++) {
              window.__game.setState({ fish: { phase: 'retrieve', bite: null, twitchCd: 0, fouled: false, lureP: { x: 0.5, y: 0.35, depth: 10 }, follow: { sp: 'largemouth', t: 5, ox: 0.02 } } });
              window.__game.act('setHook');
              if (window.__game.getState().fish.phase === 'bite') n++;
            }
            return n;
          });
          t.expect(hits >= 4, `${lureId} triggers follow reaction strikes on twitch (${hits}/40)`);
        }
        // Verify May Hamilton brush green-pumpkin craw twitch strike forwards hab:'brush' (3x kicker rate vs shallow flat)
        const measureKicker = async (spotId) => {
          await quick(t, { lake: 'hamilton', month: 5, seed: 71 });
          await fishAt(t, spotId);
          await t.game('pause');
          await t.game('act', 'lure', 'craw', 'green pumpkin');
          await castTo(t, 0.5, 0.35);
          return t.page.evaluate(() => {
            window.__game.seed(2026);
            let bites = 0, kickers = 0;
            for (let i = 0; i < 1200; i++) {
              window.__game.setState({ fish: { phase: 'retrieve', bite: null, twitchCd: 0, fouled: false, lureP: { x: 0.5, y: 0.35, depth: 10 }, follow: { sp: 'largemouth', t: 5, ox: 0.02 } } });
              window.__game.act('setHook');
              const st = window.__game.getState().fish;
              if (st.phase === 'bite' && st.bite) { bites++; if (st.bite.w >= 6.5) kickers++; }
            }
            return { bites, kickers, share: bites ? kickers / bites : 0 };
          });
        };
        const brushKick = await measureKicker('h-hump');
        const flatKick = await measureKicker('h-upper');
        t.log(`May Hamilton craw twitch kickers: brush ${brushKick.kickers}/${brushKick.bites} (${(brushKick.share * 100).toFixed(1)}%) vs shallow ${flatKick.kickers}/${flatKick.bites} (${(flatKick.share * 100).toFixed(1)}%)`);
        t.expect(brushKick.bites >= 200 && brushKick.share > flatKick.share * 1.7, `twitch strikes forward spot hab for May Hamilton 3x kicker bonus (${(brushKick.share * 100).toFixed(1)}% vs ${(flatKick.share * 100).toFixed(1)}%)`);

        // 5. Weedless shoreline bank-skip forgiveness preserved (CD-WF1-07)
        await quick(t, { lake: 'hamilton', month: 5, seed: 73 });
        await fishAt(t, 'h-garvan');
        await t.game('pause');
        await t.game('act', 'lure', 'craw', 'green pumpkin');
        let bankSkips = 0, bankSnags = 0;
        for (let i = 0; i < 10; i++) {
          await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
          await t.game('act', 'cast', 0.5, 0.02, 1);
          await t.game('act', 'finishAnim');
          const q = await t.state();
          if (q.fish.flight && q.fish.flight.bank) bankSkips++;
          if (q.fish.phase === 'snag') bankSnags++;
        }
        t.equal([bankSkips, bankSnags], [10, 0], 'weedless shoreline bank-skips remain forgiving with 0 snags (CD-WF1-07)');
      } else {
        // Mobile popper hint also omits "(or Enter)"
        await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
        await t.game('act', 'lure', 'popper', 'shad');
        await castTo(t, 0.5, 0.3);
        const popHint = (await t.state()).derived.status;
        t.expect(/top|pop/i.test(popHint) && !/\(or Enter\)/i.test(popHint), `mobile popper hint is lure-specific and omits "(or Enter)" (${popHint})`);
      }
      await t.game('resume');
    },
  },
  {
    name: '3D aim shoreline/range clamp and horizon-safe drag (W2-P-N01)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 41 });
      await fishAt(t, 'h-garvan');
      await waitFor(t, (q) => q.gfx && q.gfx.spot && q.gfx.spot.aimRing, 15000, '3D spot ready');
      const scPoint = await t.game('act', 'spotScene');
      t.expect(scPoint.shore && scPoint.shoreMid > 0.28, `h-garvan has projecting point shore (${scPoint.shoreMid.toFixed(3)})`);

      // 1. ArrowUp / aimAt toward shore clamps strictly to >= shoreY + 0.015 (never buries at 0.02)
      await t.page.focus('#cv');
      for (let i = 0; i < 18; i++) await t.page.keyboard.press('ArrowUp');
      await t.waitFrames(2);
      let s = await t.state();
      t.expect(s.fish.aim.y >= scPoint.shoreMid + 0.014, `ArrowUp clamps aim above shoreY+0.015 (${s.fish.aim.y.toFixed(3)} >= ${(scPoint.shoreMid + 0.015).toFixed(3)})`);
      t.expect(s.gfx.spot.aimRing.vis && s.gfx.spot.aimRing.y >= 0.049, `3D aim ring sits above ripples at y=${s.gfx.spot.aimRing.y}`);

      // 2. Real drag from water upward past the horizon does NOT snap to (0.02, 0.02)
      const [sx, sy] = await toScreen(t, 0.65, 0.58);
      const lay = await t.game('act', 'layout');
      const skyX = Math.min(lay.water.x + lay.water.w - 20, Math.max(sx, lay.water.x + lay.water.w * 0.62));
      const skyY = 8; // above horizon (screenToSpot returns null)
      if (t.viewport === 'mobile') {
        await t.page.evaluate(({ x0, y0, x1, y1 }) => {
          const cv = document.getElementById('cv');
          cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: x0, clientY: y0, bubbles: true, cancelable: true }));
          cv.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, pointerType: 'touch', clientX: x1, clientY: y1, bubbles: true, cancelable: true }));
        }, { x0: sx, y0: sy, x1: skyX, y1: skyY });
      } else {
        await t.page.mouse.move(sx, sy);
        await t.page.mouse.down();
        await t.page.mouse.move(skyX, skyY, { steps: 6 });
      }
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.fish.charge != null, 'charge remains active during above-horizon drag');
      t.expect(s.fish.aim.x > 0.45, `horizon drag preserves right-side azimuth instead of snapping to 0.02 (${s.fish.aim.x.toFixed(3)})`);
      t.expect(s.fish.aim.y > 0.14, `horizon drag on shore spot stays at waterline instead of snapping to 0.02 (${s.fish.aim.y.toFixed(3)})`);
      const dShore = Math.hypot(s.fish.aim.x - 0.5, s.fish.aim.y - 0.94);
      t.expect(dShore <= 0.951, `shore-clamped aim stays within 0.95 maxD (${dShore.toFixed(3)})`);
      if (t.viewport === 'mobile') {
        await t.page.evaluate(({ x1, y1 }) => {
          const cv = document.getElementById('cv');
          cv.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, pointerType: 'touch', clientX: x1, clientY: y1, bubbles: true, cancelable: true }));
        }, { x1: skyX, y1: skyY });
      } else {
        await t.page.mouse.up();
      }
      s = await t.state();
      t.expect(['flight', 'retrieve'].includes(s.fish.phase), 'releasing after horizon drag casts cleanly');
      await t.game('act', 'finishAnim');

      // 3. Open-water spot: radial maxD = 0.95 clamp and dashed 95 ft range arc visibility
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 42 });
      await fishAt(t, 'h-channel');
      await waitFor(t, (q) => q.gfx && q.gfx.spot && q.gfx.spot.aimRing, 15000, '3D open-water spot ready');
      await t.game('act', 'aim', 0.5, 0.55);
      await t.waitFrames(2);
      s = await t.state();
      t.equal(s.gfx.spot.aimRing.rangeArcVis, false, '95 ft range arc hidden when aiming close');

      await t.game('act', 'aim', 0.0, 0.0);
      await t.waitFrames(2);
      s = await t.state();
      const dCorner = Math.hypot(s.fish.aim.x - 0.5, s.fish.aim.y - 0.94);
      t.expect(dCorner <= 0.951 && dCorner >= 0.90, `corner aim (0,0) clamps radially onto maxD=0.95 arc (d=${dCorner.toFixed(3)}, aim=${s.fish.aim.x.toFixed(3)},${s.fish.aim.y.toFixed(3)})`);
      t.expect(s.gfx.spot.aimRing.rangeArcVis && s.gfx.spot.aimRing.rangeArcOpacity > 0.25, `dashed 95 ft range arc visible near maxD (op=${s.gfx.spot.aimRing.rangeArcOpacity.toFixed(2)})`);
      await t.shot('09c-aim-range-arc');
    },
  },
  {
    name: 'open-water cast clamp, portrait fight yaw/chevron/gauge, SONAR clearance, and portrait underwater inset (W2-S3-03)',
    async run(t) {
      // 1. Open-water out-of-range clicks beyond [0,1] clamp along cast bearing to maxD=0.95 (no silent cast wall)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 79 });
      await fishAt(t, 'h-channel');
      await waitFor(t, (q) => q.gfx && q.gfx.spot && q.gfx.spot.aimRing, 15000, '3D open-water spot ready');
      let lay = await t.game('act', 'layout');
      const farWater = await toScreen(t, 0.72, -0.45);
      t.expect(farWater && farWater[0] > lay.water.x && farWater[0] < lay.water.x + lay.water.w && farWater[1] > lay.water.y && farWater[1] < lay.water.y + lay.water.h, `far open-water point projects inside water rect (${farWater && farWater.map(Math.round)})`);
      if (t.viewport === 'mobile') {
        await t.page.evaluate(([x, y]) => {
          document.getElementById('cv').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
        }, farWater);
      } else {
        await t.page.mouse.move(farWater[0], farWater[1]);
        await t.page.mouse.down();
      }
      await t.waitFrames(2);
      let s = await t.state();
      const dFar = Math.hypot(s.fish.aim.x - 0.5, s.fish.aim.y - 0.94);
      t.expect(s.fish.charge != null, 'clicking visible water beyond [0,1] starts charging instead of hitting a silent wall');
      t.expect(s.fish.aim.x > 0.54 && dFar <= 0.951 && dFar >= 0.88, `out-of-range open-water click clamps along bearing to maxD=0.95 (aim=${s.fish.aim.x.toFixed(3)},${s.fish.aim.y.toFixed(3)}, d=${dFar.toFixed(3)})`);
      t.expect(s.gfx.spot.aimRing.rangeArcVis, '95 ft dashed range arc lights up on clamped far-water click');
      if (t.viewport === 'mobile') {
        await t.page.evaluate(([x, y]) => {
          document.getElementById('cv').dispatchEvent(new PointerEvent('pointerup', { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
        }, farWater);
      } else {
        await t.page.mouse.up();
      }
      s = await t.state();
      t.expect(['flight', 'retrieve'].includes(s.fish.phase), 'releasing clamped far-water click casts cleanly');
      await t.game('act', 'finishAnim');

      // Clicking/tapping sky above horizon or SONAR strip does NOT start a cast
      await t.game('setState', { fish: { phase: 'aim', lureP: null, charge: null } });
      await t.waitFrames(2);
      const tapOrClick = async (x, y) => {
        if (t.viewport === 'mobile') await t.tap([x, y]);
        else await t.page.mouse.click(x, y);
      };
      await tapOrClick(lay.water.x + lay.water.w * 0.5, lay.water.y + 4);
      s = await t.state();
      t.equal(s.fish.phase, 'aim', 'sky click above horizon does not cast');
      await tapOrClick(lay.sonar.x + lay.sonar.w * 0.5, lay.sonar.y + lay.sonar.h * 0.5);
      s = await t.state();
      t.equal(s.fish.phase, 'aim', 'clicking SONAR strip does not cast');

      // 2. Smooth ±22° horizontal fight-camera yaw follow (disabled in reduced-motion), close-in portrait visibility, opposing clamped chevron, DANGER margin, SONAR clearance
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 83, settings: { motion: 'full' } });
      await fishAt(t, 'h-hump');
      await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready for fight');
      await t.game('pause');
      await hookFish(t, 'largemouth', 5.5);
      await t.game('setState', { fish: { fight: { dist: 20, stamina: 0.9, tension: 0.55, heading: 1, ang: -0.6, surge: 0.8, surgeMul: 1.4, surgeT: 99, jumpT: 99 } } });
      await t.game('step', 40); // swing fish hard right within 25 ft
      await t.waitFrames(18); // let smooth fight yaw follow settle
      s = await t.state();
      lay = await t.game('act', 'layout');
      const fRight = s.fish.fight;
      const spRight = await toScreen(t, fRight.x, fRight.y);
      t.expect(s.gfx.spot.fightYawDeg > 4 && s.gfx.spot.fightYawDeg <= 22.05, `fight camera pans smoothly right up to +22 deg (${s.gfx.spot.fightYawDeg} deg)`);
      t.expect(spRight[0] > lay.water.x + 8 && spRight[0] < lay.water.x + lay.water.w - 8, `close-in right-running fish (${fRight.dist.toFixed(1)} ft) stays inside frustum (fx=${Math.round(spRight[0])} in [${lay.water.x},${lay.water.x + lay.water.w}])`);
      const chR = lay.fishHud && lay.fishHud.chevron;
      t.expect(!!chR && chR.label === '< PULL' && chR.pullDir === -1, `opposing fight chevron reads '< PULL' when fish runs right (${JSON.stringify(chR)})`);
      t.expect(chR.x0 >= lay.water.x + 8 && chR.x1 <= lay.water.x + lay.water.w - 8 && chR.y0 >= lay.water.y + 30 && chR.y1 <= lay.water.y + lay.water.h - 20, `chevron stays clamped inside water rect (${JSON.stringify(chR)})`);

      // Gauge DANGER margin & SONAR bottom border clearance
      const gg = lay.fishHud && lay.fishHud.gauge;
      t.expect(!!gg && gg.dangerLabel.right <= lay.water.x + lay.water.w - 8, `DANGER label stays >= 8 px inside right edge (right=${gg && gg.dangerLabel.right}, max=${lay.water.x + lay.water.w - 8})`);
      if (t.viewport === 'mobile') {
        t.equal(gg.rad, 52, 'mobile radial gauge uses rad=52');
        t.expect(gg.marginR >= 28, `mobile radial gauge inward right margin >= 28 px (${gg.marginR} px)`);
      }
      const sn = lay.fishHud && lay.fishHud.sonar;
      t.expect(!!sn && sn.bottomClearance >= 7, `SONAR bottom labels clear bottom border by >= 7 px (${sn && sn.bottomClearance} px)`);
      if (t.viewport === 'mobile') t.equal(sn.h, 90, 'mobile SONAR height increased to 90 px');
      await t.shot('59a-fight-portrait-yaw', { wait: false });

      // Swing fish hard left: camera pans left up to -22 deg, chevron flips to 'PULL >'
      await t.game('setState', { fish: { fight: { dist: 20, stamina: 0.9, tension: 0.55, heading: -1, ang: -2.5, surge: 0.8, surgeMul: 1.4, surgeT: 99, jumpT: 99 } } });
      await t.game('step', 40);
      await t.waitFrames(22);
      s = await t.state();
      lay = await t.game('act', 'layout');
      const fLeft = s.fish.fight;
      const spLeft = await toScreen(t, fLeft.x, fLeft.y);
      t.expect(s.gfx.spot.fightYawDeg < -4 && s.gfx.spot.fightYawDeg >= -22.05, `fight camera pans smoothly left up to -22 deg (${s.gfx.spot.fightYawDeg} deg)`);
      t.expect(spLeft[0] > lay.water.x + 8 && spLeft[0] < lay.water.x + lay.water.w - 8, `close-in left-running fish stays inside frustum (fx=${Math.round(spLeft[0])})`);
      t.equal(lay.fishHud.chevron && lay.fishHud.chevron.label, 'PULL >', "opposing fight chevron flips to 'PULL >' when fish runs left");

      // Reduced-motion disables fight-camera yaw follow while keeping chevron clamped
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.waitFrames(4);
      s = await t.state();
      lay = await t.game('act', 'layout');
      t.equal(s.gfx.spot.fightYawDeg, 0, 'reduced-motion disables fight-camera yaw follow');
      t.expect(lay.fishHud.chevron && lay.fishHud.chevron.x0 >= lay.water.x + 8 && lay.fishHud.chevron.x1 <= lay.water.x + lay.water.w - 8, 'chevron stays viewport-clamped in reduced motion');
      await t.game('setState', { settings: { motion: 'full' } });

      // 3. Portrait UNDERWATER inset (128x82 bottom-left above SONAR, clear of bow & gauge) + <700px auto-collapse pill honoring Settings uwcam + <=2-line touch #status hints
      if (t.viewport === 'mobile') {
        // Check during straight-ahead retrieve & fight on 390x844
        await t.game('setState', { fish: { fight: { dist: 40, x: 0.5, y: 0.6, heading: 1, surge: 0 } } });
        await t.waitFrames(18);
        s = await t.state();
        lay = await t.game('act', 'layout');
        const uw = lay.underwater;
        const bow = s.gfx.spot.bowBox;
        t.log(`mobile 390x844 uw=${JSON.stringify(uw)} bow=${JSON.stringify(bow)} gauge=${JSON.stringify(lay.fishHud.gauge)}`);
        t.expect(!!uw && uw.w === 128 && uw.h === 82, `portrait UNDERWATER is compact 128x82 (${JSON.stringify(uw)})`);
        t.expect(uw.x === 8 && uw.y > lay.water.y + lay.water.h * 0.5 && uw.y + uw.h <= lay.water.y + lay.water.h, `portrait UNDERWATER docks bottom-left above SONAR, never top-left (${JSON.stringify(uw)})`);
        t.equal(lay.uwBtn, null, 'toggle pill hidden on >= 700 px height');
        t.expect(uw.x + uw.w < lay.fishHud.gauge.outerLeft, `portrait UNDERWATER (${uw.x + uw.w}) clears radial gauge (${lay.fishHud.gauge.outerLeft})`);
        t.expect(!!bow && bow.minX >= uw.x + uw.w, `portrait bow (${JSON.stringify(bow)}) clears UNDERWATER inset right edge (${uw.x + uw.w})`);
        await t.shot('59c-fight-portrait-straight', { wait: false });

        // Auto-collapse on <700px viewport height (390x660) with 1-tap >=44px toggle pill honoring Settings uwcam
        await t.page.setViewportSize({ width: 390, height: 660 });
        await t.waitFrames(4);
        lay = await t.game('act', 'layout');
        t.equal(lay.underwater, null, 'UNDERWATER auto-collapses on <700 px viewport height');
        t.expect(!!lay.uwBtn && lay.uwBtn.w >= 44 && lay.uwBtn.h >= 44 && lay.uwBtn.y > lay.water.y + lay.water.h * 0.5, `1-tap toggle pill appears bottom-left >=44px (${JSON.stringify(lay.uwBtn)})`);
        await t.shot('59b-uw-collapsed-660', { wait: false });
        // 1-tap expand
        await t.page.locator('#btn-uw').tap();
        await t.waitFrames(3);
        lay = await t.game('act', 'layout');
        t.expect(!!lay.underwater && lay.underwater.w === 128 && lay.underwater.h === 82, '1-tap pill expands compact 128x82 UNDERWATER inset');
        t.equal(await t.page.locator('#btn-uw').getAttribute('aria-expanded'), 'true', 'pill reflects aria-expanded=true');
        // 1-tap collapse back
        await t.page.locator('#btn-uw').tap();
        await t.waitFrames(3);
        lay = await t.game('act', 'layout');
        t.equal(lay.underwater, null, 'tapping pill again collapses UNDERWATER inset');
        // Settings uwcam: false hides both inset and toggle pill
        await t.game('setState', { settings: { uwcam: false } });
        await t.waitFrames(3);
        lay = await t.game('act', 'layout');
        t.equal([lay.underwater, lay.uwBtn], [null, null], 'Settings uwcam=false hides both UNDERWATER inset and toggle pill');
        await t.game('setState', { settings: { uwcam: true } });
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.waitFrames(3);

        // Verify ALL touch #status hints wrap to <= 2 lines on 390px mobile and omit '(or Enter)'
        await t.game('setState', { fish: { phase: 'aim', lureP: null, fight: null, bite: null } });
        await t.waitFrames(2);
        const checkStatus2Lines = async (label) => {
          const m = await t.page.evaluate(() => {
            const el = document.getElementById('status');
            const cs = getComputedStyle(el);
            const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
            const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            const h = el.getBoundingClientRect().height;
            return { text: el.textContent, lines: Math.round(((h - pad) / lh) * 10) / 10, h: Math.round(h), w: Math.round(el.getBoundingClientRect().width) };
          });
          t.expect(!/\(or Enter\)/i.test(m.text), `touch #status (${label}) omits '(or Enter)': "${m.text}"`);
          t.expect(m.lines <= 2.2, `touch #status (${label}) fits in <= 2 lines (${m.lines} lines, ${m.w}x${m.h}px): "${m.text}"`);
        };
        await checkStatus2Lines('aim');
        const allLures = ['craw', 'jig', 'dropshot', 'crankS', 'crankD', 'jerk', 'popper', 'frog', 'spinner', 'swim', 'tube', 'crawler', 'dough', 'waxworm', 'eggfly'];
        await t.game('setState', { profile: { lures: allLures } });
        for (const lid of allLures) {
          await t.game('setState', { fish: { phase: 'aim', lureP: null, fight: null, bite: null } });
          await t.game('act', 'lure', lid);
          await castTo(t, 0.5, 0.35);
          await checkStatus2Lines(`retrieve:${lid}`);
        }
      }
      await t.game('resume');
    },
  },
  {
    name: '0.9 s 1-tap Pop-Free snag recovery, miss penalty, and Assist auto-pop (W1-S4-08)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 91 });
      await fishAt(t, 'h-hatch');
      await t.game('pause');
      await t.game('act', 'lure', 'crankD', 'shad');

      // 1. Active 0.9 s Pop-Free window opens with no modal popup, shows 'Pop free!' CTA & angular canvas cue, and pops free via real tap/click for +1 min & +0.02 pressure
      await castTo(t, 0.5, 0.42);
      await t.game('step', 10);
      let s0 = await t.state();
      const clockBeforePop = s0.day.clock;
      const pressBeforePop = s0.day.spots['h-hatch'].pressure;
      await t.game('act', 'forceSnag', 'brush');
      let s = await t.state();
      t.equal(s.fish.phase, 'snag', 'snag enters snag phase');
      t.equal(s.ui.modal, null, 'snag recovery uses direct input with zero modal popup (CD-WF1-07)');
      t.expect(s.fish.snag && s.fish.snag.win === 0.9 && !s.fish.snag.missed, `snag arms 0.9 s Pop-Free window (${JSON.stringify(s.fish.snag)})`);
      t.equal(await t.page.locator('#action').innerText(), 'Pop free!', '#action reads Pop free! during 0.9 s window');
      t.expect(/Snagged in the brush/i.test(s.derived.status) && /pop free/i.test(s.derived.status), `status prompts Pop free (${s.derived.status})`);
      const laySnag = await t.game('act', 'layout');
      t.expect(!!(laySnag.fishHud && laySnag.fishHud.snagPop && laySnag.fishHud.snagPop.frac > 0.9), `canvas renders angular Strike Coral POP! cue (${JSON.stringify(laySnag.fishHud && laySnag.fishHud.snagPop)})`);
      await t.shot('13b-snag-pop-free');
      // Advance 0.35 s inside the 0.9 s window -> still active
      await t.game('step', 21);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.snag && s.fish.snag.missed], ['snag', false], 'snag Pop-Free window stays open at 0.35 s');
      // Real input (tap on mobile, Space on desktop) pops the lure free and resumes retrieve cleanly
      if (t.viewport === 'mobile') {
        const ab = laySnag.action;
        await t.tap([ab.x + ab.w / 2, ab.y + ab.h / 2]);
      } else {
        await t.page.focus('#cv');
        await t.page.keyboard.press(' ');
      }
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'Pop-Free tap/Space resumes retrieve cleanly');
      t.equal(s.fish.snag, null, 'snag state cleared after popping free');
      t.equal(s.day.clock - clockBeforePop, 1, 'popping free costs exactly 1 minute');
      t.expect(Math.abs((s.day.spots['h-hatch'].pressure - pressBeforePop) - 0.02) < 1e-6, `popping free adds +0.02 spot pressure (${(s.day.spots['h-hatch'].pressure - pressBeforePop).toFixed(3)})`);
      t.expect(s.fish.snagImmune > 0.5, 'popping free grants brief snag immunity to clear the branch');

      // 2. Enter key also pops free on desktop
      if (t.viewport === 'desktop') {
        await t.game('act', 'forceSnag', 'dock');
        await t.game('step', 12);
        await t.page.keyboard.press('Enter');
        s = await t.state();
        t.equal(s.fish.phase, 'retrieve', 'Enter key pops free during 0.9 s snag window');
      }

      // 3. Letting the 0.9 s window expire incurs 4-min untangle penalty + 0.06 pressure and settles back to aim
      await t.game('setState', { fish: { phase: 'aim', lureP: null, snag: null, snagImmune: 0, msg: null, msgT: 0 } });
      await castTo(t, 0.5, 0.42);
      s0 = await t.state();
      const clockBeforeMiss = s0.day.clock;
      const pressBeforeMiss = s0.day.spots['h-hatch'].pressure;
      await t.game('act', 'forceSnag', 'brush');
      await t.game('step', 56); // 0.933 s > 0.9 s window -> miss triggers
      s = await t.state();
      t.equal([s.fish.phase, s.fish.snag && s.fish.snag.missed], ['snag', true], 'missing 0.9 s window transitions to post-miss settle');
      t.equal(await t.page.locator('#action').innerText(), 'Snagged', '#action steps down to Snagged after miss');
      t.expect(s.day.clock - clockBeforeMiss >= 7, `missing Pop-Free incurs 4-min untangle on top of cast (elapsed ${s.day.clock - clockBeforeMiss} min)`);
      t.expect(Math.abs((s.day.spots['h-hatch'].pressure - pressBeforeMiss) - 0.06) < 1e-6, `missing Pop-Free adds +0.06 spot pressure (${(s.day.spots['h-hatch'].pressure - pressBeforeMiss).toFixed(3)})`);
      await t.game('step', 30); // finish post-miss settle -> returns to aim
      s = await t.state();
      t.equal(s.fish.phase, 'aim', 'post-miss snag settle returns cleanly to aim');

      // 4. Assist mode auto-pops cleanly within the 0.9 s window for 1 min + 0.02 pressure
      await t.game('setState', { settings: { assist: true } });
      await castTo(t, 0.5, 0.42);
      s0 = await t.state();
      const clockBeforeAssist = s0.day.clock;
      const pressBeforeAssist = s0.day.spots['h-hatch'].pressure;
      await t.game('act', 'forceSnag', 'brush');
      await t.game('step', 15); // 0.25 s >= 0.18 s Assist auto-pop
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'Assist mode auto-pops snag cleanly back to retrieve');
      t.equal(s.day.clock - clockBeforeAssist, 1, 'Assist auto-pop costs 1 minute');
      t.expect(Math.abs((s.day.spots['h-hatch'].pressure - pressBeforeAssist) - 0.02) < 1e-6, 'Assist auto-pop adds +0.02 pressure');
      await t.game('setState', { settings: { assist: false } });
      await t.game('resume');
    },
  },
  {
    name: '6 biological species fight archetypes across all 20 Arkansas fish (W1-S5-03)',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', weather: { sky: 'clear' }, seed: 97 });
      await fishAt(t, 'd-flats');
      await t.game('pause');

      // 1. All 20 species cleanly covered by the 6 canonical biological fight archetypes
      const expectedArch = {
        largemouth: 'acrobatic_black_bass', spotted: 'acrobatic_black_bass', smallmouth: 'acrobatic_black_bass',
        striper: 'temperate_open_water_runner', hybrid: 'temperate_open_water_runner', whiteBass: 'temperate_open_water_runner', yellowBass: 'temperate_open_water_runner',
        channelCat: 'bottom_bulldog', blueCat: 'bottom_bulldog', flathead: 'bottom_bulldog', drum: 'bottom_bulldog',
        pike: 'ambush_sprinter', muskie: 'ambush_sprinter',
        trout: 'tailrace_current_darter', walleye: 'tailrace_current_darter', gar: 'tailrace_current_darter',
        whiteCrappie: 'panfish_flutter', blackCrappie: 'panfish_flutter', bluegill: 'panfish_flutter', redear: 'panfish_flutter',
      };
      const profiles = await t.game('act', 'fightProfile');
      const spIds = Object.keys(profiles);
      t.equal(spIds.length, 20, 'all 20 Arkansas species have biological fight profiles');
      const archSet = new Set(spIds.map((id) => profiles[id].id));
      t.equal(archSet.size, 6, 'all 6 biological fight archetypes are represented');
      for (const id of spIds) t.equal(profiles[id].id, expectedArch[id], `${id} maps to ${expectedArch[id]}`);

      // 2. Archetype 1 (acrobatic_black_bass): largemouth punchy cuts + jumps; smallmouth faster brawler flips + higher endurance
      const lmb = await t.game('act', 'simFight', { sp: 'largemouth', w: 3.5, seeds: 80, dist: 60, reactSteps: 12 });
      const smb = await t.game('act', 'simFight', { sp: 'smallmouth', w: 3.5, seeds: 80, dist: 60, reactSteps: 12 });
      t.log(`acrobatic_black_bass LMB=${JSON.stringify(lmb)} SMB=${JSON.stringify(smb)}`);
      t.expect(lmb.avgSurgeDur >= 0.70 && lmb.avgSurgeDur <= 1.12, `largemouth executes punchy 0.7-1.1 s cuts (${lmb.avgSurgeDur} s)`);
      t.expect(lmb.avgJumps >= 0.35 && smb.avgJumps >= 0.60, `black bass execute telegraphed jumps (LMB=${lmb.avgJumps}, SMB=${smb.avgJumps})`);
      t.expect(smb.avgFlips > lmb.avgFlips * 2.0, `smallmouth brawler flips heading >2x faster than largemouth (${smb.avgFlips} vs ${lmb.avgFlips})`);
      t.expect(smb.avgDur > lmb.avgDur, `smallmouth has higher endurance than equal-weight largemouth (${smb.avgDur}s vs ${lmb.avgDur}s)`);

      // 3. Archetype 2 (temperate_open_water_runner): sustained screaming drag runs, zero jumps, slipping-drag & non-surge reel safe
      const hyb = await t.game('act', 'simFight', { sp: 'hybrid', w: 16, seeds: 80, dist: 85, reelUp: false, reactSteps: 12 });
      const str = await t.game('act', 'simFight', { sp: 'striper', w: 25, seeds: 80, dist: 85, reelUp: false, reactSteps: 12 });
      t.log(`temperate_open_water_runner HYB=${JSON.stringify(hyb)} STR=${JSON.stringify(str)}`);
      t.expect(hyb.avgSurgeDur >= 1.15 && str.avgSurgeDur >= 1.15, `temperate runners sustain long screaming runs (hyb=${hyb.avgSurgeDur}s, str=${str.avgSurgeDur}s)`);
      t.equal([hyb.avgJumps, str.avgJumps, hyb.snap, str.snap], [0, 0, 0, 0], 'temperate runners never jump and never unavoidably snap');
      t.expect(hyb.maxNonReelT <= 0.825 && str.maxNonReelT <= 0.825 && hyb.maxNonSurgeReelT <= 0.845 && str.maxNonSurgeReelT <= 0.845, 'temperate runners obey slipping-drag & non-surge reel invariants');

      // 4. Archetype 3 (bottom_bulldog): slow low-frequency deep digs, steady heading, zero jumps
      const cat = await t.game('act', 'simFight', { sp: 'flathead', w: 25, seeds: 80, dist: 85, reelUp: false, reactSteps: 12 });
      t.log(`bottom_bulldog CAT=${JSON.stringify(cat)}`);
      t.expect(profiles.flathead.surgeInt[0] >= 2.0 && profiles.flathead.surgeInt[1] <= 3.5, `flathead uses slow 2.0-3.5 s dig interval (${JSON.stringify(profiles.flathead.surgeInt)})`);
      t.expect(cat.avgFlips < 2.2 && cat.avgTurnSpeed < 0.16, `flathead holds steady heading with slow turns (flips=${cat.avgFlips}, turn=${cat.avgTurnSpeed})`);
      t.expect(cat.avgJumps === 0 && cat.snap === 0 && cat.avgHeadShake > 0.3, `flathead digs deep without jumping (jumps=${cat.avgJumps}, digOsc=${cat.avgHeadShake})`);

      // 5. Archetype 4 (ambush_sprinter): explosive short sprints + deceptive glides + boatside lunge, zero jumps
      const pik = await t.game('act', 'simFight', { sp: 'pike', w: 7, seeds: 80, dist: 60, reelUp: false, reactSteps: 12 });
      const mus = await t.game('act', 'simFight', { sp: 'muskie', w: 34, seeds: 80, dist: 85, reelUp: false, reactSteps: 12 });
      t.log(`ambush_sprinter PIKE=${JSON.stringify(pik)} MUSKIE=${JSON.stringify(mus)}`);
      t.expect(pik.avgSurgeDur <= 0.72 && mus.avgSurgeDur <= 0.72 && mus.avgSurgeDur < str.avgSurgeDur * 0.6, `ambush sprinters run explosive short sprints (pike=${pik.avgSurgeDur}s, muskie=${mus.avgSurgeDur}s vs striper=${str.avgSurgeDur}s)`);
      t.expect(pik.avgGlides >= 0.4 && mus.avgGlides >= 0.4, `ambush sprinters enter deceptive glides between sprints (pike=${pik.avgGlides}, muskie=${mus.avgGlides})`);
      t.expect(pik.avgLunges >= 0.9 && mus.avgLunges >= 0.9, `both sub-10 lb pike and trophy muskie execute boatside lunges (pike=${pik.avgLunges}, muskie=${mus.avgLunges})`);
      t.equal([pik.avgJumps, mus.avgJumps, mus.snap], [0, 0, 0], 'ambush sprinters never jump and obey slipping-drag fairness');

      // 6. Archetype 5 (tailrace_current_darter): trout responds to sc.current + light jumps; walleye steady deep head-shakes; gar surface slashes + thrash jumps
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', weather: { sky: 'clear' }, seed: 101 });
      await t.game('setState', { day: { gen: [] } });
      await fishAt(t, 'c-tail');
      await t.game('pause');
      const troutCur = await t.game('act', 'simFight', { sp: 'trout', w: 2, seeds: 80, dist: 60, spot: 'c-tail', reactSteps: 12 });
      const troutStill = await t.game('act', 'simFight', { sp: 'trout', w: 2, seeds: 80, dist: 60, spot: 'c-bluff', reactSteps: 12 });
      const wal = await t.game('act', 'simFight', { sp: 'walleye', w: 4, seeds: 80, dist: 60, spot: 'c-bluff', reactSteps: 12 });
      const gar = await t.game('act', 'simFight', { sp: 'gar', w: 10, seeds: 80, dist: 60, spot: 'c-bluff', reactSteps: 12 });
      t.log(`tailrace_current_darter TROUT_CUR=${JSON.stringify(troutCur)} TROUT_STILL=${JSON.stringify(troutStill)} WAL=${JSON.stringify(wal)} GAR=${JSON.stringify(gar)}`);
      t.expect(troutCur.downstreamShare >= 0.72 && troutCur.downstreamShare > troutStill.downstreamShare + 0.18, `trout responds strongly to sc.current downstream (${troutCur.downstreamShare} in c-tail vs ${troutStill.downstreamShare} in still water)`);
      t.expect(troutCur.avgJumps >= 0.2, `trout performs light jumps in tailrace (${troutCur.avgJumps})`);
      t.expect(wal.avgJumps === 0 && wal.avgHeadShake > 0.3 && wal.avgTurnSpeed < 0.24, `walleye holds steady deep head-shakes without jumping (shake=${wal.avgHeadShake}, turn=${wal.avgTurnSpeed})`);
      t.expect(gar.avgFlips >= 5.0 && gar.avgTurnSpeed > 0.32 && gar.avgJumps >= 0.7, `gar executes rapid surface slashes and thrash jumps (flips=${gar.avgFlips}, turn=${gar.avgTurnSpeed}, jumps=${gar.avgJumps})`);

      // 7. Archetype 6 (panfish_flutter): rapid light zigzags, zero jumps, gentle soft-mouth over-tension cue on crappie only
      const crap = await t.game('act', 'simFight', { sp: 'whiteCrappie', w: 1.2, seeds: 80, dist: 45, spot: 'c-bluff', reactSteps: 12 });
      const bg = await t.game('act', 'simFight', { sp: 'bluegill', w: 0.6, seeds: 80, dist: 45, spot: 'c-bluff', reactSteps: 12 });
      t.log(`panfish_flutter CRAPPIE=${JSON.stringify(crap)} BLUEGILL=${JSON.stringify(bg)}`);
      t.expect(crap.avgFlips >= 7.0 && bg.avgFlips >= 7.0 && crap.avgTurnSpeed >= 0.45, `panfish flutter with rapid light zigzags (crappie flips=${crap.avgFlips}, bluegill=${bg.avgFlips}, turn=${crap.avgTurnSpeed})`);
      t.equal([crap.avgJumps, bg.avgJumps], [0, 0], 'panfish never jump');

      // Live status cues: crappie soft-mouth warning fires on over-tension (>0.48), bluegill stays silent; bulldog/runner/sprinter surge cues differentiate
      await hookFish(t, 'whiteCrappie', 1.4);
      await t.game('setState', { fish: { fight: { dist: 35, stamina: 0.9, tension: 0.62, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', true);
      await t.game('step', 4);
      let s = await t.state();
      t.equal(s.fish.fight.softMouthWarn, true, 'crappie flags gentle softMouthWarn on over-tension');
      t.expect(/Soft mouth!/i.test(s.derived.status), `status shows gentle crappie soft-mouth cue (${s.derived.status})`);

      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
      await hookFish(t, 'bluegill', 1.0);
      await t.game('setState', { fish: { fight: { dist: 35, stamina: 0.9, tension: 0.62, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', true);
      await t.game('step', 4);
      s = await t.state();
      t.equal(s.fish.fight.softMouthWarn, false, 'bluegill does not trigger crappie softMouthWarn');

      for (const [sp, pat] of [['flathead', /Digging deep/i], ['striper', /Screaming run/i], ['pike', /Explosive sprint/i]]) {
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
        await hookFish(t, sp, 12);
        await t.game('setState', { fish: { fight: { dist: 50, stamina: 0.8, tension: 0.6, surge: 0.7, surgeMul: 1.4, surgeT: 99, jumpT: 99 } } });
        await t.game('act', 'reel', false);
        await t.game('step', 2);
        s = await t.state();
        t.expect(pat.test(s.derived.status), `${sp} displays archetype surge cue (${s.derived.status})`);
      }
      await t.game('resume');
    },
  },
  {
    name: 'moving water pushes every hooked fish downstream, twice as hard while generating (W1-S5-14)',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', weather: { sky: 'clear' }, seed: 101 });
      await t.game('setState', { day: { gen: [] } });
      await fishAt(t, 'c-tail');

      // 1. Live fight, heading held at 0 (no cuts, surges or jumps): only the current can move the fish. Measured in rad/s.
      const liveDrift = async () => {
        await t.game('pause');
        await hookFish(t, 'largemouth', 3.5);
        await t.game('act', 'rod', 0);
        await t.game('act', 'reel', false);
        await t.game('setState', { fish: { fight: { heading: 0, nextHeading: null, surge: 0, surgeWindup: 0, surgeT: 99, headingT: 99, jumpT: 99, jumpWindup: 0, dist: 40, ang: -1.2, stamina: 0.9, tension: 0.4 } } });
        const a = (await t.state()).fish.fight;
        await t.game('step', 30);
        const b = (await t.state()).fish.fight;
        await t.game('resume');
        return { rate: (b.ang - a.ang) / Math.max(1e-6, b.t - a.t), dt: b.t - a.t, heading: b.heading };
      };
      const tailLive = await liveDrift();
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
      await t.game('act', 'leave');
      await fishAt(t, 'c-bluff');
      const stillLive = await liveDrift();
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null } });
      t.log(`live largemouth drift: tailrace ${tailLive.rate.toFixed(4)} rad/s over ${tailLive.dt.toFixed(2)} s, still point ${stillLive.rate.toFixed(4)} rad/s`);
      t.expect(tailLive.dt > 0.3 && tailLive.heading === 0, `live fight ran with heading held at 0 (${tailLive.dt.toFixed(2)} s)`);
      t.expect(tailLive.rate > 0.02 && tailLive.rate < 0.05, `a largemouth hooked in the tailrace swings downstream gently (${tailLive.rate.toFixed(4)} rad/s)`);
      t.expect(Math.abs(stillLive.rate) < 1e-6, `no drift in still water (${stillLive.rate.toFixed(6)} rad/s)`);

      // 2. Whole fights (80 seeds, the same bot): downstream swing, a slightly heavier pull, and fairness unchanged.
      // Seeded runs: without the bias the tailrace and still-water fights are tick-for-tick identical (push exactly 0).
      await t.game('pause');
      const sim = (sp, w, spot) => t.game('act', 'simFight', { sp, w, seeds: 80, dist: 60, spot, reactSteps: 12 });
      const lmbTail = await sim('largemouth', 3.5, 'c-tail');
      const lmbStill = await sim('largemouth', 3.5, 'c-bluff');
      const catTail = await sim('drum', 4, 'c-tail');
      const catStill = await sim('drum', 4, 'c-bluff');
      const start = (await t.state()).day.start;
      await t.game('setState', { day: { gen: [[start - 10, start + 600]] } });
      const lmbGen = await sim('largemouth', 3.5, 'c-tail');
      await t.game('setState', { day: { gen: [] } });
      t.log(`largemouth tail=${JSON.stringify(lmbTail)} still=${JSON.stringify(lmbStill)} generating=${JSON.stringify(lmbGen)}`);
      t.log(`drum tail=${JSON.stringify(catTail)} still=${JSON.stringify(catStill)}`);
      const push = lmbTail.avgDownDrift - lmbStill.avgDownDrift, pushGen = lmbGen.avgDownDrift - lmbStill.avgDownDrift;
      t.expect(push > 0.004, `largemouth fights drift downstream in the tailrace (+${push.toFixed(4)} rad/s over still water)`);
      t.expect(catTail.avgDownDrift - catStill.avgDownDrift > 0.004, `drum fights drift downstream too (+${(catTail.avgDownDrift - catStill.avgDownDrift).toFixed(4)} rad/s)`);
      t.expect(pushGen / push > 1.6 && pushGen / push < 2.5, `generation roughly doubles the push (x${(pushGen / push).toFixed(2)})`);
      t.expect(lmbTail.avgTension > lmbStill.avgTension, `the current adds a little pull (${lmbTail.avgTension} vs ${lmbStill.avgTension})`);
      for (const [n, r] of [['tail', lmbTail], ['generating', lmbGen], ['drum tail', catTail]]) {
        t.equal(r.snap, 0, `${n}: no line snaps`);
        t.expect(r.maxNonReelT <= 0.825 && r.maxNonSurgeReelT <= 0.845, `${n}: slipping drag and non-surge reeling stay under the caps (${r.maxNonReelT}, ${r.maxNonSurgeReelT})`);
      }
      t.expect(lmbTail.landed >= lmbStill.landed - 4, `tailrace landings stay within 4 of still water (${lmbTail.landed} vs ${lmbStill.landed} of 80)`);

      // 3. Hamilton creek mouth (weaker current, 0.025) pushes less than the tailrace (0.06).
      await quick(t, { lake: 'hamilton', month: 5, tier: 'club', weather: { sky: 'clear' }, seed: 101 });
      await fishAt(t, 'h-creek');
      await t.game('pause');
      const lmbCreek = await sim('largemouth', 3.5, 'h-creek');
      const lmbHumpH = await sim('largemouth', 3.5, 'h-hump');
      const pushCreek = lmbCreek.avgDownDrift - lmbHumpH.avgDownDrift;
      t.log(`largemouth creek=${JSON.stringify(lmbCreek)} hump=${JSON.stringify(lmbHumpH)}`);
      t.expect(pushCreek > 0.001 && pushCreek < push, `a creek mouth pushes gently, less than the tailrace (+${pushCreek.toFixed(4)} vs +${push.toFixed(4)} rad/s)`);
      await t.game('resume');
    },
  },
  {
    name: 'active-play Canvas HUD motion: easeOutExpo BITE! starburst, 140ms fight chevron ease & surgeWindup pulse, critically damped tension needle (W5-S4-03)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 73, settings: { graphics: 'auto', motion: 'full' } });
      await fishAt(t, 'h-docks');
      await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready');
      await t.game('pause');

      // 1. BITE! easeOutExpo snap-out ring + angular 6-point Strike Coral starburst (3D and 2D fallback)
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.6);
      let sawFastOut = false;
      let biteSample = null;
      for (let i = 0; i < 24; i++) {
        await t.waitFrames(1);
        const lay = await t.game('act', 'layout');
        const bt = lay.fishHud && lay.fishHud.bite;
        if (bt) {
          biteSample = bt;
          if (bt.ringK > 0.08 && bt.ringK < 0.72) {
            const expected = 1 - Math.exp(-bt.ringK * 4.5);
            if (Math.abs(bt.ringEase - expected) < 0.015 && bt.ringEase > bt.ringK + 0.15) sawFastOut = true;
          }
        }
      }
      t.expect(!!biteSample && biteSample.curve === 'easeOutExpo' && biteSample.starburstPoints === 6 && biteSample.starburstOuter > biteSample.r + 7 && biteSample.ringDrawn === true, `3D BITE! renders easeOutExpo ring + 6-point Strike Coral starburst (${JSON.stringify(biteSample)})`);
      t.equal(sawFastOut, true, 'BITE! ring follows fast-out easeOutExpo curve (1 - exp(-k * 4.5)), strictly faster than linear k');
      await t.shot('11c-w5-s4-03-bite-starburst', { wait: false });

      // 2D fallback parity for easeOutExpo starburst
      await t.game('setState', { settings: { graphics: '2d' } });
      await t.waitFrames(2);
      const lay2dBite = await t.game('act', 'layout');
      t.expect(lay2dBite.fishHud.bite && lay2dBite.fishHud.bite.is3D === false && lay2dBite.fishHud.bite.curve === 'easeOutExpo' && lay2dBite.fishHud.bite.starburstPoints === 6, `2D fallback BITE! renders easeOutExpo + 6-point starburst (${JSON.stringify(lay2dBite.fishHud.bite)})`);
      await t.game('setState', { settings: { graphics: 'auto' } });

      // 2. Opposing fight chevron 140 ms directional flip ease + Alert Gold surgeWindup pulse (both 3D and 2D)
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 45, stamina: 0.8, tension: 0.35, heading: 1, nextHeading: null, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99, x: 0.5, y: 0.45 } } });
      await t.waitFrames(3);
      let lay = await t.game('act', 'layout');
      t.equal([lay.fishHud.chevron.pullDir, lay.fishHud.chevron.dispDir, lay.fishHud.chevron.flipT], [-1, -1, 1], 'chevron initializes settled at < PULL (-1)');

      // Flip heading to -1 -> pullDir flips to +1, starting 140 ms ease (never teleports instantaneously)
      await t.game('act', 'animAt', 0);
      await t.game('setState', { fish: { fight: { heading: -1, surgeWindup: 0.3, nextHeading: -1 } } });
      const flipStart = (await t.game('act', 'layout')).fishHud.chevron;
      t.expect(flipStart.pullDir === 1 && flipStart.flipDur === 0.14 && flipStart.flipT === 0 && flipStart.dispDir === -1, `chevron starts 140 ms ease instead of teleporting instantaneously (${JSON.stringify(flipStart)})`);
      t.expect(flipStart.windup === true && flipStart.windupPulse >= 0 && flipStart.windupPulse <= 1, `chevron activates Alert Gold pulse during 0.35 s surgeWindup (${JSON.stringify(flipStart)})`);
      await t.game('act', 'animAt', null);
      await t.waitFrames(1);
      await t.shot('12e-w5-s4-03-chevron-windup', { wait: false });
      for (let i = 0; i < 24; i++) {
        await t.waitFrames(1);
        lay = await t.game('act', 'layout');
        if (lay.fishHud.chevron && lay.fishHud.chevron.flipT >= 1) break;
      }
      t.equal([lay.fishHud.chevron.pullDir, lay.fishHud.chevron.dispDir, lay.fishHud.chevron.flipT], [1, 1, 1], 'chevron finishes 140 ms ease cleanly at PULL > (+1)');

      // 3. Critically damped tension needle (tau = 0.035 s) + SLACK / DANGER collar accents (zero tremor under reduced motion)
      await t.game('setState', { fish: { fight: { tension: 0.35, surgeWindup: 0 } } });
      for (let i = 0; i < 24; i++) {
        await t.waitFrames(1);
        lay = await t.game('act', 'layout');
        if (Math.abs(lay.fishHud.gauge.needleTension - 0.35) < 0.015) break;
      }
      // Step jump tension to 0.94 with animAt frozen: needle holds prior damped value instead of snapping raw, then converges with zero overshoot
      await t.game('act', 'animAt', 0);
      await t.game('setState', { fish: { fight: { tension: 0.94 } } });
      const gStep0 = (await t.game('act', 'layout')).fishHud.gauge;
      t.expect(gStep0.needleTau === 0.035 && gStep0.needleTension < 0.50 && gStep0.collar === 'danger', `needle holds damped state (tau=0.035s) instead of snapping raw to 0.94, with DANGER collar (${JSON.stringify(gStep0)})`);
      await t.game('act', 'animAt', null);
      let maxNeedle = gStep0.needleTension;
      let settled = gStep0;
      for (let i = 0; i < 30; i++) {
        await t.waitFrames(1);
        settled = (await t.game('act', 'layout')).fishHud.gauge;
        maxNeedle = Math.max(maxNeedle, settled.needleTension);
        if (Math.abs(settled.needleTension - 0.94) < 0.02) break;
      }
      t.expect(Math.abs(settled.needleTension - 0.94) < 0.025 && maxNeedle <= 0.945, `critically damped needle converges cleanly to 0.94 with zero overshoot (settled=${settled.needleTension}, max=${maxNeedle})`);
      await t.shot('12f-w5-s4-03-danger-collar', { wait: false });

      // SLACK collar accent
      await t.game('setState', { fish: { fight: { tension: 0.08 } } });
      await t.waitFrames(2);
      const gSlack = (await t.game('act', 'layout')).fishHud.gauge;
      t.equal(gSlack.collar, 'slack', `radial gauge activates SLACK collar below 0.15 (${JSON.stringify(gSlack)})`);

      // Reduced motion zeroes DANGER needle tremor while preserving static DANGER collar
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { fight: { tension: 0.95 } } });
      await t.waitFrames(3);
      const gRed = (await t.game('act', 'layout')).fishHud.gauge;
      t.equal([gRed.collar, gRed.collarStatic, gRed.tremor], ['danger', true, 0], `reduced motion zeroes needle tremor and keeps static DANGER collar (${JSON.stringify(gRed)})`);

      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'input feel & buffering: in-place #fishbar, asymmetric steering damper, 80ms bite grace, gated release-to-set, flight/hook-set buffers, recovery cancels & timeStamp twitch (W4-S2-02)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 61 });
      await fishAt(t, 'h-docks');
      await t.game('pause');

      // 1. In-place #fishbar DOM patching preserves #action node identity across phase changes (CD-WF4-04)
      await castTo(t, 0.5, 0.36);
      const sameBtn = await t.page.evaluate(() => {
        const b0 = document.getElementById('action');
        if (!b0) return false;
        b0.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch' }));
        const b1 = document.getElementById('action');
        window.__game.act('forceBite', 'largemouth', 3.5);
        const b2 = document.getElementById('action');
        b0.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch' }));
        return b0 === b1 && b1 === b2;
      });
      t.equal(sameBtn, true, '#fishbar patches #action in-place without rebuilding DOM or breaking pointer capture');

      // 2. Asymmetric steering damper (tauAttack=0.045s < tauRelease=0.065s) + 0.08 deadzone
      await t.game('setState', { fish: { phase: 'aim', bite: null, fight: null, lureP: null } });
      await hookFish(t, 'largemouth', 4.0);
      await t.game('setState', { fish: { fight: { dist: 45, stamina: 0.9, tension: 0.4, surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99, rodNow: 0 } } });
      await t.game('act', 'rod', 0.06); // inside 0.08 deadzone
      await t.game('step', 4);
      let s = await t.state();
      t.equal(s.fish.fight.rodNow, 0, '0.08 steering deadzone filters micro-drift to exact 0');

      await t.game('act', 'rod', 1.0);
      await t.game('step', 2); // 33.3 ms attack
      const afterAttack = (await t.state()).fish.fight.rodNow;
      await t.game('setState', { fish: { fight: { rodNow: 1.0 } } });
      await t.game('act', 'rod', 0);
      await t.game('step', 2); // 33.3 ms release
      const afterReleaseDrop = 1.0 - (await t.state()).fish.fight.rodNow;
      t.expect(afterAttack > 0.45 && afterAttack > afterReleaseDrop + 0.08, `asymmetric damper attacks faster than it releases (attack=${afterAttack.toFixed(3)}, releaseDrop=${afterReleaseDrop.toFixed(3)})`);

      // 3. Test-safe 80 ms bite coyote grace inside retrieve while keeping F.bite.win strictly 0.55 s (CD-WF4-04)
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null } });
      await castTo(t, 0.5, 0.36);
      const pressBefore = (await t.state()).day.spots['h-docks'].pressure;
      await t.game('act', 'forceBite', 'largemouth', 3.2);
      s = await t.state();
      t.equal(s.fish.bite.win, 0.55, 'F.bite.win remains strictly 0.55 s without whetstone');
      await t.game('step', 34); // 0.567 s > 0.55 s -> expires into retrieve with 0.08 s biteGraceT
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'expired bite transitions into retrieve on schedule');
      t.expect(s.fish.biteGraceT > 0.04 && s.fish.biteGraceT <= 0.08, `80 ms biteGraceT armed inside retrieve (${s.fish.biteGraceT})`);
      await t.game('step', 2); // 33 ms into grace (< 80 ms)
      const graceOk = await t.game('act', 'setHook');
      s = await t.state();
      t.equal([graceOk, s.fish.phase], [true, 'fight'], 'pressing within 80 ms coyote grace recovers the bite into fight');
      t.expect(Math.abs(s.day.spots['h-docks'].pressure - pressBefore) < 1e-6, 'coyote grace recovery undoes missed-bite pressure penalty');

      // After > 80 ms grace expires, setHook does NOT recover the bite
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.2);
      await t.game('step', 40); // 0.667 s > 0.55 + 0.08 -> grace expired
      s = await t.state();
      t.equal([s.fish.phase, s.fish.biteGraceT], ['retrieve', 0], 'coyote grace expires cleanly after 80 ms');
      await t.game('act', 'setHook');
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'pressing after grace expires performs normal twitch, not hook-set');

      // 4. Gated release-to-set (CD-WF4-04): rejects frame-0 (t < 0.08) and !heldBeforeBite, fires when heldBeforeBite && t >= 0.08
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null, reel: false } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.0); // reel was false -> heldBeforeBite = false
      await t.game('step', 6); // 0.10 s >= 0.08 s
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal(s.fish.phase, 'bite', 'release-to-set does NOT fire when player was not holding reel before bite');

      await t.game('setState', { fish: { phase: 'retrieve', bite: null, reel: true } });
      await t.game('act', 'forceBite', 'largemouth', 3.0); // reel was true -> heldBeforeBite = true
      await t.game('step', 2); // 0.033 s < 0.08 s
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal(s.fish.phase, 'bite', 'release-to-set rejects frame-0 / <80 ms release to prevent accidental instant hooks');

      await t.game('step', 4); // total 0.10 s >= 0.08 s
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal(s.fish.phase, 'fight', 'release-to-set hooks fish cleanly when heldBeforeBite && t >= 0.08 s');

      // 5. 200 ms flight -> retrieve hold buffer
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null, reel: false } });
      await t.game('act', 'cast', 0.5, 0.42, 1);
      const dur = (await t.state()).fish.flight.dur;
      await t.game('setState', { fish: { flight: { t: Math.max(0, dur - 0.12) } } });
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      await t.game('step', 10); // crosses splashdown within 200 ms buffer
      s = await t.state();
      t.equal([s.fish.phase, s.fish.reel], ['retrieve', true], '200 ms hold buffer during flight auto-engages reel on splashdown');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      // 6. 120 ms hook-set hold carryover: quick tap does not engage reel, holding >= 120 ms carries over to reel
      await t.game('act', 'forceBite', 'largemouth', 3.4);
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      await t.game('step', 3); // 50 ms < 120 ms
      s = await t.state();
      t.equal([s.fish.phase, s.fish.reel], ['fight', false], 'hook-set does not immediately reel before 120 ms carryover');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      await t.game('step', 8);
      s = await t.state();
      t.equal(s.fish.reel, false, 'releasing hook-set tap before 120 ms cancels reel carryover');

      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.4);
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      await t.game('step', 9); // 150 ms >= 120 ms while still held
      s = await t.state();
      t.equal([s.fish.phase, s.fish.reel], ['fight', true], 'holding >= 120 ms through hook-set smoothly carries over into reeling');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      // 7. Recovery cancels: Frame-1 back cancel; >= 550 ms lost & post-miss snag cancel; NEVER truncates 900 ms Pop-Free (CD-WF1-07)
      await t.game('setState', { fish: { phase: 'back', fight: null, waitT: 0.25 } });
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge != null], ['aim', true], 'Frame-1 (0 ms) cancel on back jumps directly to aim & charge');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      // Lost phase: blocked before 550 ms, cancels cleanly at >= 550 ms
      await t.game('setState', { fish: { phase: 'lost', lost: { why: 'snap', sp: 'largemouth' }, waitT: 1.4, lostT: 0, charge: null } });
      await t.game('step', 18); // 300 ms < 550 ms
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal(s.fish.phase, 'lost', 'lost phase holds recovery beat before 550 ms');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      await t.game('step', 18); // total 600 ms >= 550 ms
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge != null], ['aim', true], 'lost phase cancels cleanly into aim & charge at >= 550 ms');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      // Active 900 ms Pop-Free snag is NEVER truncated into aim cancel (CD-WF1-07), while post-miss settle cancels >= 550 ms
      await t.game('setState', { fish: { phase: 'aim', lureP: null, charge: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceSnag', 'brush');
      await t.game('step', 36); // 0.60 s inside 0.90 s Pop-Free window
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal(s.fish.phase, 'retrieve', 'active 900 ms Pop-Free window pops free into retrieve instead of canceling to aim (CD-WF1-07)');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      await t.game('setState', { fish: { phase: 'snag', snag: { where: 'brush', t: 0.95, win: 0.9, missed: true }, waitT: 1.0, snagMissT: 0.60 } });
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      s = await t.state();
      t.equal([s.fish.phase, s.fish.charge != null], ['aim', true], 'post-miss snag settle cancels cleanly into aim & charge at >= 550 ms');
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });

      // 8. Unified e.timeStamp twitch detection (< 170 ms twitches even with zero wall-clock sleep; >= 170 ms does not)
      await t.game('setState', { fish: { phase: 'aim', lureP: null, charge: null, twitchCd: 0 } });
      await castTo(t, 0.5, 0.36);
      const tw = await t.page.evaluate(() => {
        const b = document.getElementById('action');
        const fire = (type, ts) => {
          const ev = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 55, pointerType: 'mouse' });
          Object.defineProperty(ev, 'timeStamp', { value: ts });
          b.dispatchEvent(ev);
        };
        // Long hold according to e.timeStamp (250 ms) even though dispatched synchronously -> NO twitch
        fire('pointerdown', 1000);
        fire('pointerup', 1250);
        const cdLong = window.__game.getState().fish.twitchCd;
        // Quick tap according to e.timeStamp (90 ms) -> triggers twitch!
        fire('pointerdown', 2000);
        fire('pointerup', 2090);
        const cdShort = window.__game.getState().fish.twitchCd;
        return { cdLong, cdShort };
      });
      t.expect(tw.cdLong === 0 && tw.cdShort > 0.3, `twitch detection uses unified e.timeStamp (250ms hold cd=${tw.cdLong}, 90ms tap cd=${tw.cdShort})`);

      await t.game('resume');
    },
  },
  {
    name: 'anticipation & hook-set feel: rising surge/jump windup audio, 3D boil & archetype tip-shake, and 45ms non-blocking hook-set lock beat (W4-S4-13)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 79, settings: { graphics: 'auto', motion: 'full', sound: true, volume: 1.0 } });
      await fishAt(t, 'h-docks');
      await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready');
      await t.game('pause');

      // 1. Offline audioRender verifies true rising-attack anticipation envelopes (crescendo peak > 2x early 90 ms) & zero clipping at 100% volume (CD-WF4-07)
      const swAud = await t.page.evaluate(() => window.__game.audioRender('surgeWindup', 1.0, false, { vol: 1.0 }));
      const jwAud = await t.page.evaluate(() => window.__game.audioRender('jumpWindup', 1.0, false, { vol: 1.0 }));
      const mixAud = await t.page.evaluate(() => window.__game.audioRender('mix', 2.0, false, { vol: 1.0 }));
      t.expect(swAud && swAud.clippedSamples === 0 && swAud.peak > 0.03 && swAud.peak < 0.90, `surgeWindup renders cleanly at 100% vol without clipping (${JSON.stringify(swAud)})`);
      t.expect(jwAud && jwAud.clippedSamples === 0 && jwAud.peak > 0.03 && jwAud.peak < 0.90, `jumpWindup renders cleanly at 100% vol without clipping (${JSON.stringify(jwAud)})`);
      t.expect(mixAud && mixAud.clippedSamples === 0 && mixAud.peak < 0.90, `full-volume mix peak < 0.90 with 0 clipped samples (peak=${mixAud && mixAud.peak})`);
      t.expect(swAud.attackProfile[2] > swAud.attackProfile[0] * 2.5, `surgeWindup uses a true rising-attack crescendo (${JSON.stringify(swAud.attackProfile)})`);
      t.expect(jwAud.attackProfile[2] > jwAud.attackProfile[0] * 2.5, `jumpWindup uses a true rising-attack crescendo (${JSON.stringify(jwAud.attackProfile)})`);

      // 2. 45 ms crisp non-blocking hook-set line/rod lock beat (HUD & sim stay 100% live per CD-WF4-02; 0 ms in reduced motion)
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 4.8);
      await t.waitFrames(2);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const sLock = await t.state();
      const rodLock = sLock.gfx.spot.rod;
      t.equal(rodLock.hookLockActive, true, 'hook-set engages 45 ms crisp line/rod lock beat on fight entry');
      t.equal(rodLock.sockets.hookSet, 1, 'rod locks at peak hookSet=1.0 during 45 ms lock beat');
      t.expect(rodLock.lineSag === 0 && rodLock.lineWidth >= 2.2 && rodLock.lineHex === 0xfff4d2, `hook-set lock snaps 3D line taut with bright flash (${JSON.stringify({ sag: rodLock.lineSag, w: rodLock.lineWidth, hex: rodLock.lineHex })})`);
      // Verify simulation & HUD inputs stay 100% live during the 45 ms lock beat (CD-WF4-02)
      const tBefore = sLock.fish.fight.t;
      await t.game('step', 1);
      const tAfter = (await t.state()).fish.fight.t;
      t.expect(tAfter > tBefore, `simulation stays 100% live during 45 ms visual lock beat (${tBefore} -> ${tAfter})`);
      // Wait 5 frames (~83 ms > 45 ms): lock beat finishes cleanly
      await t.waitFrames(6);
      const rodPostLock = (await t.state()).gfx.spot.rod;
      t.equal(rodPostLock.hookLockActive, false, '45 ms hook-set lock beat completes cleanly without lingering');

      // Reduced motion disables the 45 ms hook-set lock beat (0 ms)
      await t.game('setState', { settings: { motion: 'reduced' }, fish: { phase: 'aim', fight: null, lureP: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 4.8);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const rodRedLock = (await t.state()).gfx.spot.rod;
      t.equal([rodRedLock.hookLockActive, rodRedLock.hookLockT], [false, 0], 'reduced motion zeroes 45 ms hook-set lock beat');
      await t.game('setState', { settings: { motion: 'full' } });

      // 3. 0.35 s surgeWindup: archetype-differentiated tip-shake Hz (bottom_bulldog 12 Hz vs panfish_flutter 38 Hz) + 3D surface swirl ripple
      await t.game('setState', { fish: { fight: { sp: 'flathead', w: 18, dist: 45, stamina: 0.9, tension: 0.45, surge: 0, surgeWindup: 0.32, jump: 0, jumpWindup: 0, surgeT: 99, jumpT: 99, x: 0.5, y: 0.45 } } });
      await t.waitFrames(3);
      const rodCat = (await t.state()).gfx.spot.rod;
      t.equal(rodCat.windupHz, 12, 'bottom_bulldog (flathead) drives slow 12 Hz surgeWindup head-shake');
      let maxCatShake = 0;
      for (let i = 0; i < 6; i++) {
        await t.waitFrames(1);
        maxCatShake = Math.max(maxCatShake, Math.abs((await t.state()).gfx.spot.rod.sockets.surgeShake));
      }
      t.expect(maxCatShake > 0.015, `surgeWindup drives visible 3D rod-tip head-shake (${maxCatShake})`);

      await t.game('setState', { fish: { fight: { sp: 'bluegill', w: 0.8, surgeWindup: 0.32 } } });
      await t.waitFrames(2);
      const rodPan = (await t.state()).gfx.spot.rod;
      t.equal(rodPan.windupHz, 38, 'panfish_flutter (bluegill) drives rapid 38 Hz surgeWindup tip buzz');

      // 4. 0.40 s jumpWindup: rising 3D fish + tightened Alert Gold line + surface boil ripples
      await t.game('setState', { fish: { fight: { sp: 'largemouth', w: 5.5, dist: 40, stamina: 0.85, tension: 0.42, surge: 0, surgeWindup: 0, jump: 0, jumpWindup: 0.36, jumpT: 99, surgeT: 99, x: 0.5, y: 0.44 } } });
      await t.waitFrames(2);
      const sJ1 = await t.state();
      const y1 = sJ1.gfx.fish3d ? sJ1.gfx.fish3d.pos[1] : -9;
      t.expect(sJ1.gfx.spot.rod.lineHex === 0xf2a541 && sJ1.gfx.spot.rod.lineWidth >= 1.8, `jumpWindup tightens and warms 3D line to Alert Gold (${JSON.stringify({ hex: sJ1.gfx.spot.rod.lineHex, w: sJ1.gfx.spot.rod.lineWidth })})`);
      await t.game('setState', { fish: { fight: { jumpWindup: 0.08 } } });
      await t.waitFrames(2);
      const sJ2 = await t.state();
      const y2 = sJ2.gfx.fish3d ? sJ2.gfx.fish3d.pos[1] : -9;
      t.expect(y2 > y1 + 0.15 && sJ2.gfx.spot.activeRipples >= 1, `jumpWindup rises fish toward surface with active 3D boil ripples (y: ${y1} -> ${y2}, ripples=${sJ2.gfx.spot.activeRipples})`);
      await t.shot('52h-w4-s4-13-windup-hooklock', { wait: false });

      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'fight-camera yaw follow (tau=0.22s), 19% jump FOV cap, hook-set/snap recoil & camera kick, tiered haptics, clamped chevron & CSS transitions (W4-S2-03)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 89, settings: { graphics: 'auto', motion: 'full' } });
      await fishAt(t, 'h-docks');
      await waitFor(t, (q) => q.gfx && q.gfx.spot, 15000, '3D spot ready');
      await t.game('pause');

      // Install navigator.vibrate spy for tiered haptic verification
      await t.page.evaluate(() => {
        window.__vibeLog = [];
        try {
          Object.defineProperty(navigator, 'vibrate', {
            configurable: true,
            value: (pat) => { window.__vibeLog.push(Array.isArray(pat) ? pat.slice() : pat); return true; },
          });
        } catch (e) {
          navigator.vibrate = (pat) => { window.__vibeLog.push(Array.isArray(pat) ? pat.slice() : pat); return true; };
        }
      });

      // 1. Bite -> Hook-set: tiered haptics + Frame-1 upward pitch kick (<= 0.025 rad, zero roll) + non-blocking lock beat
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 5.2);
      await t.waitFrames(2);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const sHook = await t.state();
      const ciHook = sHook.gfx.spot.camInfo;
      t.equal(ciHook.fightYawTau, 0.22, 'fight-camera yaw damper locks tau=0.22 s');
      t.equal(ciHook.zoomCap, 0.19, 'jump FOV zoom cap locked at 19% (inside 18-20%, replacing 55% lurch per CD-WF4-02)');
      t.expect(ciHook.camKickRad > 0 && ciHook.camKickRad <= 0.025, `hook-set applies Frame-1 upward camera pitch kick <= 0.025 rad (${ciHook.camKickRad} rad)`);
      t.expect(Math.abs(ciHook.horizonRollRad) <= 0.002, `hook-set camera kick keeps horizon roll at 0 (${ciHook.horizonRollRad} rad)`);
      t.equal(sHook.gfx.spot.rod.hookLockActive, true, 'heavy hook-set engages non-freezing rod/fish lock beat');

      // 2. Smooth ±22° damped fight-camera yaw follow + opposing clamped chevron
      await t.game('setState', { fish: { fight: { dist: 20, stamina: 0.9, tension: 0.52, heading: 1, ang: -0.65, surge: 0.6, surgeT: 99, jumpT: 99, jump: 0, jumpWindup: 0 } } });
      await t.game('step', 25);
      await t.waitFrames(1);
      const yawF1 = (await t.state()).gfx.spot.camInfo.fightYawDeg;
      await t.waitFrames(20);
      const sYaw = await t.state();
      const layYaw = await t.game('act', 'layout');
      const yawSettled = sYaw.gfx.spot.camInfo.fightYawDeg;
      t.expect(yawSettled > 4 && yawSettled <= 22.05 && Math.abs(yawSettled) > Math.abs(yawF1) * 1.2, `fight-camera yaw damps smoothly with tau=0.22s up to +22 deg (${yawF1} -> ${yawSettled} deg)`);
      t.expect(Math.abs(sYaw.gfx.spot.camInfo.horizonRollRad) <= 0.002, `fight-camera yaw maintains zero roll (${sYaw.gfx.spot.camInfo.horizonRollRad} rad)`);
      t.expect(layYaw.fishHud.chevron && layYaw.fishHud.chevron.label === '< PULL' && layYaw.fishHud.chevron.x0 >= layYaw.water.x + 8 && layYaw.fishHud.chevron.x1 <= layYaw.water.x + layYaw.water.w - 8, `opposing fight chevron '< PULL' stays clamped inside R (${JSON.stringify(layYaw.fishHud.chevron)})`);

      // 3. Live 0.7 s jump: 18-20% FOV zoom cap (zero 55% lurch), ZERO render-freeze hit-stop (CD-WF4-02), and jump haptic [35]
      await t.game('setState', { fish: { fight: { dist: 28, stamina: 0.85, tension: 0.42, heading: 1, x: 0.52, y: 0.56, surge: 0, surgeWindup: 0, surgeT: 99, jump: 0, jumpWindup: 0.03, jumpT: 99 } } });
      await t.game('step', 3); // crosses jumpWindup -> live jump and emits bus 'jump'
      let maxFovZoom = 0, envBefore = 0, envAfter = 0, jumpLockSeen = false, maxJumpRoll = 0;
      const tJump0 = (await t.state()).fish.fight.t;
      for (let i = 0; i < 20; i++) {
        await t.waitFrames(1);
        const sj = await t.state();
        if (i === 0) envBefore = sj.gfx.spot.envTime;
        envAfter = sj.gfx.spot.envTime;
        maxFovZoom = Math.max(maxFovZoom, sj.gfx.spot.camInfo.fovZoomFrac);
        maxJumpRoll = Math.max(maxJumpRoll, Math.abs(sj.gfx.spot.camInfo.horizonRollRad));
        if (sj.gfx.spot.rod.hookLockActive) jumpLockSeen = true;
        if (i === 10) await t.shot('52i-w4-s2-03-jump-fov-cam', { wait: false });
      }
      await t.game('step', 2);
      const tJump1 = (await t.state()).fish.fight.t;
      t.expect(maxFovZoom >= 0.12 && maxFovZoom <= 0.20, `jump FOV zoom caps cleanly inside 18-20% without 55% lurch (max=${(maxFovZoom * 100).toFixed(1)}%)`);
      t.equal(jumpLockSeen, false, 'CD-WF4-02: zero render-freeze hit-stop during live 0.7 s jump frames');
      t.expect(envAfter > envBefore + 0.15 && tJump1 > tJump0, `world clock and fight sim stay 100% live across jump (${envBefore.toFixed(2)} -> ${envAfter.toFixed(2)}, fightT ${tJump0.toFixed(2)} -> ${tJump1.toFixed(2)})`);
      t.expect(maxJumpRoll <= 0.002, `jump camera keeps zero roll (${maxJumpRoll} rad)`);

      // 4. Post-fight line snap: 50 ms recoil beat + <= 0.030 rad 180 ms camera kick + [60,30,80] haptic
      await t.game('setState', { fish: { fight: { tension: 1.35, overT: 0.44, jump: 0, jumpWindup: 0, dist: 35 } } });
      await t.game('step', 2); // triggers lose('snap') via simulation
      await t.waitFrames(1);
      const sSnap = await t.state();
      const ciSnap = sSnap.gfx.spot.camInfo;
      t.equal(sSnap.fish.phase, 'lost', 'over-tension transitions cleanly into lost (snap)');
      t.equal(ciSnap.snapHoldActive, true, '50 ms post-fight line-snap recoil beat activates on Frame 1');
      t.expect(ciSnap.camKickRad >= 0.015 && ciSnap.camKickRad <= 0.030, `line-snap camera kick stays > 0 and <= 0.030 rad (${ciSnap.camKickRad} rad)`);
      t.equal(ciSnap.snapKickDur, 0.18, 'line-snap camera kick duration locked at 180 ms');
      t.expect(Math.abs(ciSnap.horizonRollRad) <= 0.002, `line-snap camera kick keeps horizon roll at 0 (${ciSnap.horizonRollRad} rad)`);
      t.expect(Math.abs(sSnap.gfx.spot.rod.sockets.snapRecoil) > 0.35, `line-snap fires -28 deg rod recoil (${sSnap.gfx.spot.rod.sockets.snapRecoil} rad)`);
      await t.shot('52j-w4-s2-03-snap-recoil', { wait: false });
      await t.waitFrames(14); // ~233 ms > 180 ms
      const ciSnapEnd = (await t.state()).gfx.spot.camInfo;
      t.equal([ciSnapEnd.snapKickT, ciSnapEnd.camKickRad, ciSnapEnd.snapHoldActive], [0, 0, false], '180 ms line-snap camera kick settles cleanly back to 0');

      // Non-snap loss ('thrown') produces zero camera kick and zero snap recoil
      await t.game('setState', { fish: { phase: 'aim', lost: null, lureP: null } });
      await t.waitFrames(2);
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 3.5);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.02, slackT: 2.5, dist: 30, jump: 0 } } });
      await t.game('step', 2); // triggers lose('thrown')
      await t.waitFrames(1);
      const ciThrown = (await t.state()).gfx.spot.camInfo;
      t.equal([ciThrown.snapKickT, ciThrown.camKickRad, ciThrown.snapHoldActive], [0, 0, false], 'thrown hook loss applies zero snap camera kick');

      // Snag + Landed haptics
      await t.game('setState', { fish: { phase: 'aim', lost: null, lureP: null } });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceSnag', 'brush');
      await t.game('act', 'popSnag');
      await t.game('act', 'forceBite', 'largemouth', 4.6);
      await t.game('act', 'setHook');
      await t.game('act', 'land');

      const vibes = await t.page.evaluate(() => window.__vibeLog.slice());
      const hasPat = (p) => vibes.some((v) => JSON.stringify(v) === JSON.stringify(p));
      t.expect(hasPat(40) && hasPat([30, 20, 50]) && hasPat([35]) && hasPat([60, 30, 80]) && hasPat([25, 40, 45]) && hasPat(35), `all tiered haptics fired cleanly (${JSON.stringify(vibes)})`);

      // 5. Reduced-motion zeroes fight yaw, jump FOV zoom, hook/snap kicks, haptics, and CSS transitions
      await t.game('act', 'release');
      await t.game('setState', { settings: { motion: 'reduced' } });
      await t.page.evaluate(() => { window.__vibeLog = []; });
      await castTo(t, 0.5, 0.36);
      await t.game('act', 'forceBite', 'largemouth', 5.0);
      await t.game('act', 'setHook');
      await t.waitFrames(1);
      const ciRedHook = (await t.state()).gfx.spot.camInfo;
      t.equal([ciRedHook.camKickRad, ciRedHook.hookKickT, ciRedHook.fightYawDeg], [0, 0, 0], 'reduced-motion zeroes hook-set camera kick and fight yaw');
      await t.game('setState', { fish: { fight: { jump: 0.65, tension: 0.45, heading: 1, x: 0.85, y: 0.55 } } });
      await t.waitFrames(6);
      const ciRedJump = (await t.state()).gfx.spot.camInfo;
      t.equal([ciRedJump.zoom, ciRedJump.fovZoomFrac, ciRedJump.fightYawDeg], [0, 0, 0], 'reduced-motion zeroes jump FOV zoom and fight-camera yaw');
      await t.game('setState', { fish: { fight: { tension: 1.35, overT: 0.44, jump: 0 } } });
      await t.game('step', 2);
      await t.waitFrames(1);
      const ciRedSnap = (await t.state()).gfx.spot.camInfo;
      t.equal([ciRedSnap.snapKickT, ciRedSnap.camKickRad, ciRedSnap.snapHoldActive, ciRedSnap.snapRecoilT], [0, 0, false, 0], 'reduced-motion zeroes line-snap recoil and camera kick');
      const redVibes = await t.page.evaluate(() => window.__vibeLog.slice());
      t.equal(redVibes.length, 0, `reduced-motion suppresses all haptics (got ${JSON.stringify(redVibes)})`);

      // Verify CSS transitions on buttons/cards/toasts/modals exist in full motion and zero cleanly in reduced motion
      const cssRed = await t.page.evaluate(() => {
        const b = document.getElementById('action');
        return { dur: getComputedStyle(b).transitionDuration, tFast: getComputedStyle(document.body).getPropertyValue('--t-fast').trim(), tPanel: getComputedStyle(document.body).getPropertyValue('--t-panel').trim() };
      });
      t.equal([cssRed.tFast, cssRed.tPanel], ['0ms', '0ms'], 'reduced-motion zeroes 120-180 ms CSS transition tokens');
      await t.game('setState', { settings: { motion: 'full' } });
      const cssFull = await t.page.evaluate(() => {
        const b = document.querySelector('#fishbar .btn.lure');
        return { dur: getComputedStyle(b).transitionDuration, tFast: getComputedStyle(document.documentElement).getPropertyValue('--t-fast').trim(), tPanel: getComputedStyle(document.documentElement).getPropertyValue('--t-panel').trim() };
      });
      t.equal([cssFull.tFast, cssFull.tPanel], ['120ms', '180ms'], 'full-motion exposes 120 ms / 180 ms CSS transition tokens');
      t.expect(/0\.12s/.test(cssFull.dur), `buttons apply 120 ms CSS transitions (${cssFull.dur})`);

      await t.game('setState', { settings: { motion: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'edge cast: the near-cover halo earns the 1.6x bonus with no snag risk, and says so (W1-S4-12)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      // no wind drift on a perfect cast; heavy spot pressure keeps random bites out of the snag sampling
      await t.game('setState', { day: { weather: { wind: 0 }, spots: { 'h-docks': { pressure: 60 } } } });
      await t.game('act', 'lure', 'crankS', 'shad');
      const sc = await t.game('act', 'spotScene');
      const dock = sc.cover.find((c) => c.k === 'dock');
      const edge = [dock.x + dock.w / 2 + 0.03, dock.y1 - 0.1]; // 3 ft off the dock's side, inside its 7 ft halo
      const inside = [dock.x, dock.y1 - 0.1]; // under the dock
      const open = [0.5, 0.78]; // open water well past every dock's halo

      // 1. The halo pays the cover bonus: largemouth odds at the edge are 1.6x the same water with no cover nearby
      const oNear = await t.game('act', 'odds', { x: edge[0], y: edge[1], depth: 4, speed: 'slow' });
      const oOpen = await t.game('act', 'odds', { x: edge[0], y: edge[1], depth: 4, speed: 'slow', nearCover: false });
      const lmb = (o) => (o.rows.find((r) => r.sp === 'largemouth') || { v: 0 }).v;
      const ratio = lmb(oNear) / lmb(oOpen);
      t.expect(lmb(oOpen) > 0 && Math.abs(ratio - 1.6) < 1e-9, `edge water pays the 1.6x near-cover bonus (largemouth ${ratio.toFixed(4)}x)`);

      // 2. Skimming the halo never snags a treble crankbait; the same lure under the dock does
      const soak = async (pos, chunks) => {
        await t.seed(11);
        await t.game('setState', { fish: { phase: 'retrieve', lureP: { x: pos[0], y: pos[1], depth: 2 }, reel: false, bite: null, snag: null, follow: null, fouled: false, grassT: 0, snagImmune: 0, beat: null } });
        let secs = 0;
        for (let i = 0; i < chunks; i++) {
          await t.game('step', 60); secs += 1;
          const q = await t.state();
          if (q.fish.phase !== 'retrieve') return { phase: q.fish.phase, secs };
        }
        return { phase: 'retrieve', secs };
      };
      const halo = await soak(edge, 12);
      t.equal(halo, { phase: 'retrieve', secs: 12 }, 'a treble crankbait sitting 3 ft off a dock for 12 s never snags');
      const under = await soak(inside, 20);
      t.equal(under.phase, 'snag', `the same crankbait under the dock snags (after ${under.secs} s)`);
      await t.game('setState', { fish: { phase: 'aim', lureP: null, snag: null, bite: null } });

      // 3. Edge-cast beat: landing in the halo reports the measured gap; under the dock or in open water it stays quiet
      const castBeat = async (pos) => {
        await t.game('setState', { fish: { phase: 'aim', lureP: null, snag: null, bite: null, fight: null, msg: null, msgT: 0 } });
        await t.seed(3);
        await castTo(t, pos[0], pos[1], 1);
        await t.game('step', 1);
        return t.state();
      };
      let s = await castBeat(edge);
      t.equal([s.fish.phase, s.fish.beat && s.fish.beat.kind, s.fish.beat && s.fish.beat.cover, s.fish.beat && s.fish.beat.gapFt], ['retrieve', 'edge', 'dock', 3], `edge cast beat measures a 3 ft gap to the dock (${JSON.stringify(s.fish.beat)})`);
      t.expect(/^Edge cast! 3 ft off the dock\.$/.test(s.derived.status), `status shows the edge-cast beat (${s.derived.status})`);
      await t.shot('w1-s4-12-edge-cast', { wait: false });
      // the beat lasts 1.4 s, then the normal retrieve hint returns
      await t.game('step', 90);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.beat], ['retrieve', null], 'edge-cast beat expires after 1.4 s');
      t.expect(s.derived.status && !/Edge cast/.test(s.derived.status), `retrieve hint returns after the beat (${s.derived.status})`);
      s = await castBeat(inside);
      t.equal(s.fish.beat, null, `no edge beat for a cast under the dock (phase ${s.fish.phase})`);
      s = await castBeat(open);
      t.equal([s.fish.phase, s.fish.beat], ['retrieve', null], 'no edge beat in open water');
      await t.game('resume');
    },
  },
  {
    name: 'follow reaction strike: only a twitch over a following fish strikes, once, behind the twitch guards (W1-S4-12)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      await t.game('act', 'lure', 'crankS', 'shad');
      const N = 30;
      const trial = async (seed, o) => {
        await t.seed(seed);
        await t.game('setState', { fish: { phase: 'retrieve', lureP: { x: 0.5, y: 0.45, depth: 3 }, reel: false, bite: null, fight: null, snag: null, follow: o.follow ? { sp: 'largemouth', t: 0.9, ox: 0 } : null, twitchCd: o.cd || 0, fouled: !!o.fouled, stillT: 2.25, beat: null } });
        await t.game('act', 'setHook');
        const q = await t.state();
        return { phase: q.fish.phase, follow: q.fish.follow, reaction: q.fish.bite && q.fish.bite.reaction, lureY: q.fish.lureP.y };
      };
      let noFollow = 0, withFollow = 0, cooled = 0, fouled = 0, cleared = 0, moved = 0;
      let reaction = null;
      for (let i = 1; i <= N; i++) {
        if ((await trial(i, {})).phase === 'bite') noFollow++;
        const r = await trial(i, { follow: true });
        if (r.phase === 'bite') { withFollow++; if (r.follow === null) cleared++; reaction = reaction || r.reaction; }
        const c = await trial(i, { follow: true, cd: 0.3 });
        if (c.phase === 'bite') cooled++;
        if (c.lureY !== 0.45) moved++;
        if ((await trial(i, { follow: true, fouled: true })).phase === 'bite') fouled++;
      }
      t.log(`twitch strikes over ${N} seeds: no follow ${noFollow}, follow ${withFollow}, cooldown ${cooled}, fouled ${fouled}`);
      t.equal(noFollow, 0, 'a twitch with no following fish never conjures a strike');
      t.expect(withFollow >= N * 0.15 && withFollow <= N * 0.6, `a twitch over a following fish strikes at the crankbait's 0.35 rate (${withFollow}/${N})`);
      t.equal(cleared, withFollow, 'the follow is spent by its one strike');
      t.equal([cooled, moved], [0, 0], 'inside the 0.45 s twitch cooldown a tap neither strikes nor moves the lure');
      t.equal(fouled, 0, 'a grass-fouled lure cannot twitch a strike');
      t.equal(reaction, { pauseS: 2.25, followS: 0.7 }, `the reaction bite records the measured pause and follow time (${JSON.stringify(reaction)})`);

      // hook-set on a reaction bite shows the beat in place of the plain steer hint, never over the BITE cue
      let seed = 1, r = null;
      for (; seed <= N; seed++) { r = await trial(seed, { follow: true }); if (r.phase === 'bite') break; }
      let s = await t.state();
      t.expect(/BITE/.test(s.derived.status) && !/Reaction/.test(s.derived.status), `bite cue stays clean (${s.derived.status})`);
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { surgeT: 99, jumpT: 99 } } });
      await t.game('step', 1);
      s = await t.state();
      t.equal([s.fish.phase, s.fish.beat && s.fish.beat.kind, s.fish.beat && s.fish.beat.pauseS], ['fight', 'reaction', 2.25], 'setting the hook on a reaction bite fires the reaction-strike beat');
      t.expect(/^Reaction strike! Pull the rod (left|right)\.$/.test(s.derived.status), `status shows the beat with the steer direction (${s.derived.status})`);
      // a plain forced bite earns no beat
      await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null, beat: null } });
      await hookFish(t, 'largemouth', 2);
      await t.game('setState', { fish: { fight: { surgeT: 99, jumpT: 99 } } });
      await t.game('step', 1);
      s = await t.state();
      t.equal(s.fish.beat, null, 'an ordinary bite earns no reaction beat');
      await t.game('resume');
    },
  },
  {
    name: 'clean jump bow: easing off holds the 0.25 tension floor through a leap (W1-S4-12)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      // a tired 2 lb bass pulls so lightly that drag alone would sit near 0.09: only the bow floor keeps the line at 0.25
      const leap = async (reel) => {
        await t.game('setState', { fish: { phase: 'aim', fight: null, lureP: null, bite: null, beat: null } });
        await hookFish(t, 'largemouth', 2);
        await t.game('setState', { fish: { hookHoldT: 0, rod: 0, fight: { jump: 0.7, jumpDur: 0.7, jumpT: 99, jumpWindup: 0, jumpChecked: false, jumpSlack: false, jumpMinT: null, surge: 0, surgeWindup: 0, surgeT: 99, stamina: 0.05, tension: 0.5, dist: 40, slackT: 0, overT: 0 } } });
        await t.game('act', 'reel', reel);
        return t.page.evaluate(() => {
          const g = window.__game; const out = { min: 1, ticks: 0, beat: null, beatMin: null, status: [], after: null, phase: null };
          for (let i = 0; i < 60; i++) {
            g.step(1);
            const s = g.getState(); const f = s.fish.fight;
            if (s.fish.phase !== 'fight') { out.phase = s.fish.phase; break; }
            if (f.jump > 0 || i === 0) { out.min = Math.min(out.min, f.tension); out.ticks++; }
            else if (out.status.length < 2) out.status.push(s.derived.status); // first statuses after the leap ends
            if (s.fish.beat && !out.beat) { out.beat = s.fish.beat; out.beatMin = out.min; } // the beat fires at the apex check
          }
          const s = g.getState();
          out.phase = out.phase || s.fish.phase; out.after = s.fish.fight ? s.fish.fight.tension : null;
          return out;
        });
      };
      const bow = await leap(false);
      t.log(`eased-off leap: ${bow.ticks} ticks, min tension ${bow.min.toFixed(3)}, after ${bow.after && bow.after.toFixed(3)}, beat ${JSON.stringify(bow.beat)}`);
      t.equal(bow.phase, 'fight', 'easing off through the leap keeps the fish on');
      t.expect(bow.ticks >= 40 && bow.min >= 0.25 - 1e-9, `line tension never drops below the 0.25 bow floor during the leap (min ${bow.min.toFixed(4)} over ${bow.ticks} ticks)`);
      t.expect(bow.after < 0.25, `after the leap the same light fish lets tension sag below 0.25 (${bow.after && bow.after.toFixed(3)}): the floor, not the fish, held the line`);
      t.equal(bow.beat && bow.beat.kind, 'bow', 'a clean eased-off leap fires the clean-bow beat');
      t.expect(bow.beat && Math.abs(bow.beat.minTension - bow.beatMin) < 0.0011 && bow.beat.minTension >= 0.25, `the beat reports the minimum tension measured up to the apex (${bow.beat && bow.beat.minTension} vs ${bow.beatMin && bow.beatMin.toFixed(4)})`);
      t.expect(/^Clean bow! Pull the rod (left|right)\.$/.test(bow.status[0] || ''), `after the JUMP cue the status shows the bow beat with the steer direction (${bow.status[0]})`);
      // reeling straight through the leap is not a bow
      const reeled = await leap(true);
      t.equal(reeled.beat, null, `reeling through the leap earns no bow beat (${reeled.phase}, min ${reeled.min.toFixed(3)})`);
      await t.game('resume');
    },
  },
  {
    name: 'a lost fish names its measured trigger and a tip; the tip clears on the next cast (W6-S3-05)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 37 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      const tipOf = (s) => s.derived.status || '';
      // 1. Reeling through a surge: a 1.35 tension line snaps on the first tick (break 1.0 on the base rig, +0.15 instant break)
      await hookFish(t, 'largemouth', 6);
      await t.game('act', 'reel', true);
      await t.game('setState', { fish: { fight: { surge: 0.8, surgeMul: 1.8, surgeT: 99, jumpT: 99, jump: 0, jumpWindup: 0, tension: 1.35, overT: 0, dist: 40 } } });
      await t.game('step', 3);
      let s = await t.state();
      let L = s.fish.lost || {};
      t.equal([s.fish.phase, L.why, L.trigger, L.reeling], ['lost', 'snap', 'surge', true], `reeling through a surge reports a surge snap (${JSON.stringify(L)})`);
      t.expect(L.linePct > 115 && L.linePct <= 141, `snap reports the measured line load as % of break, between the 1.15 instant break and the 1.4 reel cap (${L.linePct}%)`);
      t.expect(Math.abs(L.distFt - 40) <= 2, `loss report carries line out in ft (${L.distFt})`);
      t.expect(tipOf(s).includes(`Snap at ${L.linePct}% of break`) && /reeled through its run/.test(tipOf(s)) && /Ease off when it surges/.test(tipOf(s)), `status names the surge and the fix (${tipOf(s)})`);
      const surgeTip = tipOf(s);
      t.log(`surge snap: ${JSON.stringify(L)} | ${surgeTip}`);
      await t.shot('w6-s3-05-loss-tip', { wait: false });
      // the tip stays up through the lost beat and back in aim (it never blocks input)
      await t.game('step', 40);
      s = await t.state();
      t.equal([s.fish.phase, tipOf(s)], ['lost', surgeTip], 'tip holds through the lost beat');
      await t.game('step', 60);
      s = await t.state();
      t.equal([s.fish.phase, tipOf(s)], ['aim', surgeTip], 'tip still readable back in aim, about 1.7 s after the loss');
      // casting again retires it
      await castTo(t);
      await t.game('step', 2);
      s = await t.state();
      t.expect(s.fish.phase !== 'aim' && tipOf(s) !== surgeTip && s.fish.msg !== surgeTip, `the next cast clears the loss tip (${s.fish.phase}: ${tipOf(s)})`);
      await t.game('setState', { fish: { phase: 'aim', lureP: null, bite: null, fight: null } });

      // 2. Holding DANGER without a surge, reel up: a tension snap, not a surge
      await hookFish(t, 'largemouth', 6);
      await t.game('act', 'reel', false);
      await t.game('setState', { fish: { fight: { surge: 0, surgeWindup: 0, surgeT: 99, jumpT: 99, jump: 0, jumpWindup: 0, tension: 1.35, overT: 0, dist: 40 } } });
      await t.game('step', 3);
      s = await t.state(); L = s.fish.lost || {};
      t.equal([s.fish.phase, L.why, L.trigger, L.reeling], ['lost', 'snap', 'tension', false], `a snap with no surge reports held tension (${JSON.stringify(L)})`);
      t.expect(tipOf(s).includes(`Snap at ${L.linePct}% of break`) && /DANGER/.test(tipOf(s)), `status names DANGER and the % of break (${tipOf(s)})`);
      t.log(`tension snap: ${JSON.stringify(L)} | ${tipOf(s)}`);
      await t.game('step', 100);

      // 3. A tired fish on a slack line: thrown after the measured slack time (1.8 s limit on the base rig)
      await hookFish(t, 'largemouth', 2);
      await t.game('setState', { fish: { fight: { stamina: 0.02, surgeT: 99, jumpT: 99, dist: 40 } } });
      await t.game('act', 'reel', false);
      let slackLost = null;
      for (let i = 0; i < 30 && !slackLost; i++) { await t.game('step', 10); const q = await t.state(); if (q.fish.phase !== 'fight') slackLost = q; }
      s = slackLost || (await t.state()); L = s.fish.lost || {};
      t.equal([s.fish.phase, L.why, L.trigger], ['lost', 'thrown', 'slack'], `slack line reports a slack throw (${JSON.stringify(L)})`);
      t.expect(L.slackSec >= 1.75 && L.slackSec <= 2.1, `slack throw reports the measured slack time (${L.slackSec} s)`);
      t.log(`slack throw: ${JSON.stringify(L)} | ${tipOf(s)}`);
      t.expect(tipOf(s).includes(`Slack for ${Number(L.slackSec).toFixed(1)} s`) && /Reel when the gauge says SLACK/.test(tipOf(s)), `status names the slack time and the fix (${tipOf(s)})`);
      await t.game('step', 100);

      // 4. A slack leap: thrown at the apex check, reported as a jump-slack throw
      await hookFish(t, 'largemouth', 2);
      await t.game('setState', { fish: { fight: { jump: 0.7, jumpDur: 0.7, jumpT: 99, surgeT: 99, stamina: 0.03, tension: 0.05, dist: 40 } } });
      await t.game('act', 'reel', false);
      await t.game('step', 30);
      s = await t.state(); L = s.fish.lost || {};
      t.equal([s.fish.phase, L.why, L.trigger], ['lost', 'thrown', 'jumpSlack'], `a slack leap reports a jump-slack throw (${JSON.stringify(L)})`);
      t.expect(/as it leapt/.test(tipOf(s)) && /Keep it tight before it jumps/.test(tipOf(s)), `status names the leap and the fix (${tipOf(s)})`);
      await t.game('step', 100);

      // 5. Spooled: the run took all 190 ft
      await hookFish(t, 'muskie', 34);
      await t.game('setState', { fish: { fight: { dist: 175, stamina: 1, heading: 1, surge: 4.5, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', false);
      await t.game('act', 'rod', 0);
      for (let i = 0; i < 60; i++) { await t.game('step', 6); s = await t.state(); if (s.fish.phase !== 'fight') break; }
      L = s.fish.lost || {};
      t.equal([s.fish.phase, L.why, L.trigger, L.distFt], ['lost', 'spooled', 'run', 190], `spool-out reports the run and 190 ft (${JSON.stringify(L)})`);
      t.expect(/ran out all 190 ft/.test(tipOf(s)) && /Steer against it/.test(tipOf(s)), `status names the spool-out and the fix (${tipOf(s)})`);
      await t.game('resume');
    },
  },
];
