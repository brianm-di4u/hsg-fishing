// Campaign: River Chain, briefing, hidden brush piles, gates, shop, stocking, championship, derby (AC2–AC4, AC7, AC31–AC34).
import { quick, waitFor } from './helpers.mjs';

async function playChapter(t, ch, weights, { species = 'largemouth', seed = 5 } = {}) {
  await t.seed(seed);
  await t.game('newGame', { mode: 'campaign', chapter: ch, seed });
  let s = await t.state();
  if (s.scene === 'briefing') await t.game('act', 'start');
  for (let d = 0; d < (s.event.days || 1); d++) {
    for (const w of weights) await t.game('act', 'keepFish', { sp: species, w });
    await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
    s = await t.state();
    if (s.event.day < s.event.days) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
  }
  await t.page.locator('[data-act="finish"]').click();
  return t.state();
}

export const tests = [
  {
    name: 'river chain',
    async run(t) {
      await t.game('scene', 'campaign');
      const txt = await t.page.locator('#scene-campaign').innerText();
      for (const k of ['Lake Catherine', 'Lake Hamilton', 'Lake Ouachita', 'DeGray Lake', 'Remmel Dam', '1924', 'Carpenter Dam', '1931', 'Blakely Mountain Dam', '1953']) t.expect(txt.includes(k), `chain shows ${k}`);
      t.expect(/Finish top 5 in Remmel Rally Weeknight Club to open Carpenter Dam/.test(txt), 'locked gate states the finish needed');
      t.equal(await t.page.locator('#scene-campaign [data-act="play"]').count(), 1, 'only chapter 1 open at first');
      await t.shot('02-river-chain');
      await t.checkLayout({ allowScrollY: true });
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4', 'side'], passed: { ch1: 2, ch2: 6 } } } });
      await t.game('scene', 'campaign');
      t.equal(await t.page.locator('#scene-campaign [data-act="play"]').count(), 5, 'all open');
      await t.shot('02b-river-chain-unlocked');
    },
  },
  {
    name: 'briefing',
    async run(t) {
      await t.game('scene', 'campaign');
      await t.page.locator('[data-act="play"][data-ch="ch1"]').click();
      const s = await t.state();
      t.equal(s.scene, 'briefing', 'briefing scene');
      const txt = await t.page.locator('#scene-briefing').innerText();
      for (const re of [/4:30 PM launch/, /8:00 PM/, /5-bass limit/, /Pairs: you and/, /high \d+°F, low \d+°F/, /game estimate/, /1,940 acres/, /generation board/i]) t.expect(re.test(txt), `briefing shows ${re}`);
      await t.shot('04-briefing');
      await t.checkLayout({ allowScrollY: true });
      await t.page.locator('[data-act="launch"]').click();
      t.equal((await t.state()).scene, 'map', 'launch goes to the map');
    },
  },
  {
    name: 'hidden brush piles',
    async run(t) {
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(3);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 3, start: true });
      let s = await t.state();
      const hidden = Object.keys(s.day.spots).filter((k) => !s.day.spots[k].revealed);
      t.equal(hidden.length, 6, 'six brush piles hidden at launch');
      let lay = await t.game('act', 'layout');
      t.equal(lay.points.filter((p) => hidden.includes(p.id)).length, 0, 'hidden piles not drawn');
      await t.shot('07-ouachita-hidden');
      await t.game('act', 'runTo', 'o-geo'); await t.game('act', 'finishAnim');
      await t.game('act', 'scan');
      s = await t.state();
      const now = Object.keys(s.day.spots).filter((k) => k.startsWith('o-p') && s.day.spots[k].revealed);
      t.expect(now.length >= 2, `sonar reveals piles near Island Markers 28–36 (${now.length})`);
      lay = await t.game('act', 'layout');
      t.expect(lay.points.some((p) => now.includes(p.id)), 'revealed piles drawn');
      await t.game('act', 'select', now[0]);
      t.expect(/Island Marker 3\d|Island Marker 28/.test(await t.page.locator('#card').innerText()), 'card names the island marker');
      await t.shot('07b-ouachita-revealed');
    },
  },
  {
    name: 'gate opens and retry',
    async run(t) {
      let s = await playChapter(t, 'ch1', [4, 4, 4, 4, 4]);
      t.equal(s.scene, 'results', 'results');
      t.expect(s.event.outcome.passed, `top 5 passes (rank ${s.event.outcome.rank})`);
      t.expect(s.profile.campaign.unlocked.includes('ch2') && s.profile.campaign.unlocked.includes('side'), 'Hamilton and the DeGray side trip unlock');
      t.expect(/Carpenter Dam is open/.test(await t.page.locator('#scene-results').innerText()), 'gate message');
      t.expect(s.profile.money > 300, 'payout banked');
      await t.shot('31-results-advance');
      s = await playChapter(t, 'ch1', [], { seed: 9 });
      t.equal(s.event.outcome.passed, false, 'an empty bag misses the cut');
      t.equal(await t.page.locator('#scene-results [data-act="play"][data-ch="ch1"]').count(), 1, 'retry offered');
      await t.shot('31b-results-retry');
    },
  },
  {
    name: 'shop and upgrades',
    async run(t) {
      await t.game('setState', { profile: { money: 3000 } });
      await t.game('scene', 'shop');
      await t.shot('32-shop');
      await t.checkLayout({ allowScrollY: true });
      await t.page.locator('[data-act="buy"][data-id="whetstone"]').click();
      let s = await t.state();
      t.equal(s.profile.upgrades.whetstone, true, 'whetstone owned');
      t.equal(s.profile.money, 2750, 'paid $250');
      t.equal(await t.game('act', 'buy', 'motor'), true, 'motor bought');
      t.equal(await t.game('act', 'buy', 'jerk'), true, 'jerkbait bought');
      s = await t.state();
      t.expect(s.profile.lures.includes('jerk'), 'lure added to the tackle box');
      t.equal(await t.game('act', 'buy', 'motor'), false, 'cannot buy twice');
      // effects: run time (long Ouachita run) and hook-set window
      await t.game('newGame', { mode: 'quick', lake: 'ouachita', month: 10, tier: 'regional', seed: 4, start: true });
      await t.game('act', 'select', 'o-upper');
      const fast = +(await t.page.locator('#card').innerText()).match(/(\d+) min/)[1];
      await t.game('setState', { profile: { upgrades: { motor: false } } });
      await t.game('act', 'select', 'o-shad'); await t.game('act', 'select', 'o-upper');
      const slow = +(await t.page.locator('#card').innerText()).match(/(\d+) min/)[1];
      t.expect(fast < slow, `bigger outboard shortens runs (${fast} vs ${slow} min)`);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 4, start: true });
      await t.game('act', 'runTo', 'c-bluff'); await t.game('act', 'finishAnim'); await t.game('act', 'fishHere');
      await t.game('act', 'cast', 0.5, 0.4); await t.game('act', 'finishAnim'); await t.game('act', 'forceBite', 'largemouth', 2);
      s = await t.state();
      t.equal(s.fish.bite.win, 0.75, 'whetstone widens the hook-set window to 0.75 s');
    },
  },
  {
    name: 'stocking choice',
    async run(t) {
      await t.game('setState', { profile: { money: 4000, campaign: { unlocked: ['ch1', 'ch2', 'ch3'] } } });
      const s = await playChapter(t, 'ch3', [5, 5, 5, 5, 5]);
      t.expect(s.event.outcome.passed, 'finale passed');
      await waitFor(t, (q) => q.ui.modal === 'stock', 3000, 'stocking modal');
      t.expect(/stocked every year/.test(await t.page.locator('#modal').innerText()), 'explains why stripers are stocked');
      await t.shot('33-stocking');
      await t.page.locator('[data-act="stock"][data-v="yes"]').click();
      const s2 = await t.state();
      t.equal(s2.profile.stocking, true, 'stocking chosen');
      const ctx = { lake: 'ouachita', month: 10, Tw: 72, min: 600, sky: 'clear', clarity: 'clear', air: 75, spot: { type: 'channel', depth: 30 }, lure: 'swim', color: 'shad', speed: 'fast', lureDepth: 18, bottom: 30, nearCover: false, pressure: 0 };
      const a = (await t.game('act', 'table', { ...ctx, stocking: true })).rows.find((r) => r.sp === 'striper').v;
      const b = (await t.game('act', 'table', { ...ctx, stocking: false })).rows.find((r) => r.sp === 'striper').v;
      t.expect(a > b * 1.5, 'more stripers with the stocking fund');
    },
  },
  {
    name: 'championship and derby',
    async run(t) {
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4', 'side'] } } });
      let s = await playChapter(t, 'ch4', [6, 6, 6, 6, 6]);
      t.equal(s.event.outcome.rank, 1, 'won the championship');
      t.equal(s.profile.campaign.champion, true, 'champion flag');
      t.expect(/Champion!/.test(await t.page.locator('#scene-results').innerText()), 'champion screen');
      await t.shot('34-champion');
      await t.game('scene', 'campaign');
      t.expect(/champion/i.test(await t.page.locator('#scene-campaign').innerText()), 'River Chain shows the title');
      s = await playChapter(t, 'side', [], {});
      await t.seed(2);
      await t.game('newGame', { mode: 'campaign', chapter: 'side', seed: 2, start: true });
      t.equal((await t.game('act', 'keepInfo', { sp: 'blueCat', w: 30 })).ok, false, 'derby: no catfish');
      await t.game('act', 'keepFish', { sp: 'hybrid', w: 9 });
      await t.game('act', 'keepFish', { sp: 'hybrid', w: 11.5 });
      s = await t.state();
      t.equal(s.day.livewell.length, 1, 'derby keeps one fish');
      t.equal(s.day.livewell[0].w, 11.5, 'the heavier one');
      await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
      await t.shot('34b-derby');
    },
  },
  {
    name: 'Remmel Rally onboarding funnel, above-fold briefing, mobile map labels, spot list, and 0-lb weigh-in guard (W2-S4-01)',
    async run(t) {
      // 1. Attempt-1 Ch. 1 Carpenter Dam generation grace window >= 6:45 PM (1125 min) across seeds, while staying active before 8:00 PM
      await t.game('act', 'clear');
      for (const sd of [1, 7, 12, 23, 42]) {
        await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: sd });
        const s0 = await t.state();
        t.expect(s0.day.gen.length >= 1, `seed ${sd}: Ch. 1 has Carpenter Dam generation schedule`);
        const [gStart] = s0.day.gen[0];
        t.expect(gStart >= 18 * 60 + 45 && gStart < 20 * 60, `seed ${sd}: attempt-1 Ch. 1 generation starts >= 6:45 PM and < 8:00 PM (got ${gStart} min)`);
      }

      // 2. Condensed 3-card Briefing keeps Launch strictly above the fold on 390x844 mobile with collapsible Lake Facts drawer
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 12 });
      t.equal(await t.page.locator('#scene-briefing .brief-cards > .card').count(), 3, 'briefing renders 3 crisp dockside cards');
      const factsOpen0 = await t.page.locator('#scene-briefing details.facts-drawer').evaluate((el) => el.open);
      t.equal(factsOpen0, false, 'Lake Facts drawer starts collapsed below Launch');
      const launchRect = await t.page.locator('#scene-briefing [data-act="launch"]').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight };
      });
      t.expect(launchRect.top >= 0 && launchRect.bottom <= launchRect.vh, `Launch button is above the fold with 0 scroll (${launchRect.top}..${launchRect.bottom} in ${launchRect.vh}px)`);
      await t.shot('04b-briefing-above-fold');
      await t.checkLayout({ allowScrollY: true });
      await t.page.locator('#scene-briefing details.facts-drawer summary').click();
      t.equal(await t.page.locator('#scene-briefing details.facts-drawer').evaluate((el) => el.open), true, 'Lake Facts drawer expands on tap');

      // 3. Partner-led map #status funnel recommending Bluff Bank Bend (c-bluff) + 4 auto-advancing spot beats + additive profile.onboarded persistence
      await t.page.locator('#scene-briefing [data-act="launch"]').click();
      await waitFor(t, (q) => q.scene === 'map', 2000, 'launched to Ch. 1 map');
      const mapStVis = await t.page.locator('#status').evaluate((el) => {
        const cs = getComputedStyle(el);
        return { hidden: el.hidden, display: cs.display, text: el.textContent.trim() };
      });
      t.expect(!mapStVis.hidden && mapStVis.display !== 'none' && /Bluff Bank Bend/.test(mapStVis.text), `map #status visible and recommends Bluff Bank Bend (${JSON.stringify(mapStVis)})`);
      const skipBox = await t.page.locator('#status .skip-tips').evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
      t.expect(skipBox.w >= 44 && skipBox.h >= 44, `Skip tips chip meets >= 44 px touch target (${skipBox.w}x${skipBox.h})`);
      await t.game('act', 'select', 'c-bluff');
      t.expect(/Partner pick/.test(await t.page.locator('#card').innerText()), 'Bluff Bank Bend card displays Partner pick callout');
      t.expect(/Run here/i.test(await t.page.locator('#status').innerText()), 'map #status advances to Run here prompt when c-bluff is selected');
      await t.shot('06k-map-onboarding-ch1');

      // 4. Early 0-lb Weigh-In confirmation when livewell is empty with > 30 min remaining (CD-WF2-07)
      await t.page.locator('#mapbar [data-act="endDay"]').click();
      let s = await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'early 0-lb weigh-in confirm modal');
      t.equal(s.scene, 'map', 'clicking Weigh in now with 0 lb and >30 min remaining holds on map behind confirm modal');
      t.expect(/Weigh in with 0 lb\?/.test(await t.page.locator('#modal').innerText()), 'confirm modal explains 0-lb early weigh-in');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'closeModal', 'safe Keep fishing button is autofocused');
      await t.shot('06j-early-weighin-confirm');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'confirm modal dismissed via Keep fishing');

      // Run to Bluff Bank Bend and step through the 4 auto-advancing contextual spot beats
      await t.game('act', 'runTo', 'c-bluff');
      await t.game('act', 'finishAnim');
      t.expect(/Fish here/i.test(await t.page.locator('#status').innerText()), 'arriving at c-bluff prompts Fish here');
      await t.game('act', 'fishHere');
      await waitFor(t, (q) => q.scene === 'fish', 2000, 'entered c-bluff');
      t.expect(/1\/4 Cast/.test(await t.page.locator('#status').innerText()), 'Beat 1/4 Cast shown on first spot entry');
      await t.game('act', 'cast', 0.5, 0.35);
      await t.game('act', 'finishAnim');
      t.expect(/2\/4 Work it/.test(await t.page.locator('#status').innerText()), 'Beat 2/4 Work it shown on retrieve');
      await t.game('act', 'forceBite', 'largemouth', 2.5);
      t.expect(/3\/4 Bite!/.test(await t.page.locator('#status').innerText()), 'Beat 3/4 Bite! shown on bite');
      await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { tension: 0.5, surge: 0, surgeWindup: 0, jump: 0, jumpWindup: 0, dist: 45, surgeT: 99, jumpT: 99 } } });
      t.expect(/4\/4 Fight/.test(await t.page.locator('#status').innerText()), 'Beat 4/4 Fight shown on fight');
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'first catch card open');
      await t.page.locator('#modal [data-act="keep"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'first catch resolved');
      s = await t.state();
      t.equal(s.profile.onboarded, true, 'resolving first Ch. 1 catch marks profile.onboarded = true');
      t.expect(/livewell/i.test(await t.page.locator('#toast').innerText()), 'partner toast points to livewell pace and check-in');
      t.expect(!/1\/4 Cast/.test(await t.page.locator('#status').innerText()), 'standard hints resume after onboarding completes');

      // Reload verifies profile.onboarded persisted in save
      await t.reload();
      s = await t.state();
      t.equal(s.profile.onboarded, true, 'profile.onboarded persists across reload');

      // 5. 1-tap Skip tips chip sets profile.onboarded = true, hides map #status, and clears Partner pick highlight
      await t.game('setState', { profile: { onboarded: false } });
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 14, start: true });
      await t.page.locator('#status .skip-tips').click();
      s = await t.state();
      t.equal(s.profile.onboarded, true, '1-tap Skip tips sets profile.onboarded = true');
      t.equal(await t.page.locator('#status').evaluate((el) => el.hidden), true, 'Skip tips immediately hides map #status');
      const layAfterSkip = await t.game('act', 'layout');
      const bluffPin = layAfterSkip.mapOverlay.pins.find((p) => p.id === 'c-bluff');
      t.equal(bluffPin && bluffPin.partnerPick, false, 'Skip tips clears Partner pick highlight');

      // Confirming early 0-lb weigh-in proceeds to weighin; <=30 min remaining skips confirm
      await t.page.locator('#mapbar [data-act="endDay"]').click();
      await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'early weigh-in confirm open');
      await t.page.locator('#modal [data-act="confirmEndDay"]').click();
      s = await waitFor(t, (q) => q.scene === 'weighin', 2000, 'confirming 0-lb weigh-in enters weigh-in');
      t.equal(s.scene, 'weighin', 'confirmed 0-lb weigh-in reached weigh-in');

      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 18 });
      s = await t.state();
      await t.game('setState', { day: { clock: s.day.end - 20 } });
      await t.page.locator('#mapbar [data-act="endDay"]').click();
      s = await waitFor(t, (q) => q.scene === 'weighin', 2000, '<=30 min remaining skips confirm modal');
      t.equal(s.scene, 'weighin', '<=30 min remaining proceeds directly to weigh-in');

      // 6. Portrait mobile & desktop map labels via placeLabels() (no L.wide gate) + 1-tap #mapbar Spot List & Legend drawer
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Hamilton 3D map ready');
      await t.waitFrames(2);
      const layHam = await t.game('act', 'layout');
      const spotLbls = layHam.mapOverlay.labels.filter((l) => l.kind === 'spot');
      const lmLbls = layHam.mapOverlay.labels.filter((l) => l.kind === 'landmark');
      t.expect(spotLbls.length >= 2, `${t.viewport}: renders multiple non-ramp spot labels via placeLabels() (got ${spotLbls.length})`);
      t.expect(lmLbls.length >= 1, `${t.viewport}: renders Hero Dam/landmark labels via placeLabels() (got ${lmLbls.length})`);
      await t.page.locator('#mapbar [data-act="spotList"]').click();
      await waitFor(t, (q) => q.ui.modal === 'spotlist', 2000, 'spot list & legend drawer open');
      const slTxt = await t.page.locator('#modal').innerText();
      t.expect(/Lake Hamilton spots & legend/.test(slTxt) && /Garvan Point/.test(slTxt) && /Map legend/.test(slTxt), 'Spot List & Legend drawer lists spots and legend');
      await t.shot('06i-spot-list-drawer');
      await t.page.locator('#modal [data-act="pickSpotFromList"][data-id="h-garvan"]').click();
      s = await waitFor(t, (q) => q.ui.modal === null && q.ui.card === 'h-garvan', 2000, 'picking spot from drawer opens its spot card');
      t.equal(s.ui.card, 'h-garvan', 'Spot List drawer opens selected spot card cleanly');
    },
  },
];
