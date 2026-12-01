// Campaign: River Chain, briefing, hidden brush piles, gates, shop, stocking, championship, derby (AC2–AC4, AC7, AC31–AC34).
import { quick, waitFor, fishAt, catchFish } from './helpers.mjs';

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
    name: 'Ouachita striper fund scope, Striper Steward badge and read-only lake species tally (W1-S4-15)',
    async run(t) {
      // Striper odds at the live spot, fund on vs off, through the game's own context (lure, spot, event kind).
      const striperV = async (stocking) => {
        await t.game('setState', { profile: { stocking } });
        const odds = await t.game('act', 'odds', { x: 0.5, y: 0.4, depth: 14, speed: 'med', ctx: { lure: 'swim', color: 'shad' } });
        const amb = await t.game('act', 'ambient');
        const v = (tab) => { const r = tab.rows.find((q) => q.sp === 'striper'); return r ? r.v : 0; };
        return { bite: v(odds), sonar: v(amb) };
      };
      const ratios = async (label) => {
        const on = await striperV(true), off = await striperV(false);
        t.expect(off.bite > 0 && off.sonar > 0, `${label}: stripers live here without the fund (bite ${off.bite.toFixed(4)}, sonar ${off.sonar.toFixed(4)})`);
        return { bite: on.bite / off.bite, sonar: on.sonar / off.sonar };
      };
      await quick(t, { lake: 'ouachita', month: 10, tier: 'championship', hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'revealAll');
      const tour = {};
      for (const id of ['o-p30', 'o-long', 'o-main', 'o-dam']) {
        await fishAt(t, id);
        tour[id] = await ratios(`tournament ${id}`);
        await t.game('act', 'leave');
      }
      t.log(`tournament striper fund ratios ${JSON.stringify(tour)}`);
      for (const id of ['o-p30', 'o-long']) t.expect(Math.abs(tour[id].bite - 1) < 1e-9 && Math.abs(tour[id].sonar - 1) < 1e-9, `tournament ${id} (brush pile / point) stays bass water: no fund boost (bite x${tour[id].bite.toFixed(3)}, sonar x${tour[id].sonar.toFixed(3)})`);
      for (const id of ['o-main', 'o-dam']) t.expect(Math.abs(tour[id].bite - 1.8) < 1e-9 && Math.abs(tour[id].sonar - 1.8) < 1e-9, `tournament ${id} open water gets the 1.8x fund boost (bite x${tour[id].bite.toFixed(3)}, sonar x${tour[id].sonar.toFixed(3)})`);

      await quick(t, { mode: 'free', lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'revealAll');
      await fishAt(t, 'o-p30');
      const free = await ratios('Free Fish o-p30');
      t.expect(Math.abs(free.bite - 1.8) < 1e-9 && Math.abs(free.sonar - 1.8) < 1e-9, `Free Fish brush pile gets the fund boost (bite x${free.bite.toFixed(3)}, sonar x${free.sonar.toFixed(3)})`);
      await t.game('act', 'leave');

      // Striper Steward badge in the Journal: only after chipping in.
      const historyText = async () => {
        await t.game('scene', 'journal');
        await t.page.locator('[data-act="jtab"][data-v="history"]').click();
        return t.page.locator('#scene-journal').innerText();
      };
      await t.game('setState', { profile: { stocking: false } });
      t.expect(!/Striper Steward/.test(await historyText()), 'no Striper Steward badge after keeping the money');
      await t.game('setState', { profile: { stocking: null, money: 4000 } });
      t.expect(!/Striper Steward/.test(await historyText()), 'no Striper Steward badge before the choice');
      t.equal(await t.game('act', 'stock', true), true, 'chipped in to the striper fund');
      const hist = await historyText();
      t.expect(/Ouachita Striper Steward/.test(hist) && /\$1,500/.test(hist), 'Journal History shows the Ouachita Striper Steward badge');
      await t.checkLayout({ allowScrollY: true });
      await t.shot('w1-s4-15-steward-badge');

      // Read-only lake species tally: Free Fish setup and the Journal Species tab count species logged per lake.
      const setupTally = async () => (await t.page.locator('#scene-setup .lake-tally').innerText()).trim();
      await t.game('scene', 'title');
      await t.page.locator('[data-act="setup"][data-mode="free"]').click();
      await t.page.locator('[data-act="pick"][data-k="lake"][data-v="ouachita"]').click();
      const before = await setupTally();
      const m = /Ouachita (\d+)\/8 species/.exec(before);
      t.expect(!!m, `Free Fish setup shows the Ouachita tally (${before})`);
      const got0 = m ? Number(m[1]) : 0;
      await t.page.locator('[data-act="pick"][data-k="lake"][data-v="hamilton"]').click();
      t.expect(/Hamilton \d+\/11 species/.test(await setupTally()), `tally follows the lake pick in place (${await setupTally()})`);
      t.equal(await t.page.locator('#scene-setup .lake-tally').count(), 1, 'one tally chip, patched in place');
      t.equal(await t.page.locator('#scene-setup .lake-tally button, #scene-setup .lake-tally input').count(), 0, 'tally is read-only');
      await t.checkLayout({ allowScrollY: true });
      await t.shot('w1-s4-15-free-setup-tally');

      await quick(t, { mode: 'free', lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await fishAt(t, 'o-long');
      const had = (await t.state()).profile.journal.species;
      const newSp = ['walleye', 'smallmouth', 'spotted', 'largemouth'].find((id) => !(had[id] && had[id].lakes.includes('ouachita')));
      await catchFish(t, newSp, 2.5, false);
      await catchFish(t, newSp, 2.6, false);
      await t.game('scene', 'title');
      await t.page.locator('[data-act="setup"][data-mode="free"]').click();
      await t.page.locator('[data-act="pick"][data-k="lake"][data-v="ouachita"]').click();
      t.expect(new RegExp(`Ouachita ${got0 + 1}/8 species`).test(await setupTally()), `a new Ouachita species adds exactly one (${got0} -> ${await setupTally()})`);
      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="species"]').click();
      const chips = await t.page.locator('#scene-journal .lake-tallies .lake-tally').allInnerTexts();
      t.equal(chips.length, 4, 'Journal Species tab lists a tally for each of the four lakes');
      t.expect(chips.some((c) => new RegExp(`Ouachita ${got0 + 1}/8`).test(c)), `Journal tally matches setup (${chips.join(' | ')})`);
      await t.checkLayout({ allowScrollY: true });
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
  {
    name: 'Tier-2 Razorstone Tackle catalog, Conservation Endowment prestige, and Toolbox Sweet Spot synergy (W1-S4-11)',
    async run(t) {
      // 1. Before clearing Ch. 2: Tier-2 Pro Gear & Endowment are locked and cannot be bought
      await t.game('act', 'clear');
      await t.game('setState', { profile: { money: 25000, campaign: { unlocked: ['ch1', 'ch2'], passed: { ch1: 2 }, best: { ch1: 2 } } } });
      await t.game('scene', 'shop');
      t.equal(await t.page.locator('#scene-shop .t2-lock').count(), 1, 'before Ch. 2 clear, Shop displays Tier-2 lock banner');
      t.equal(await t.page.locator('#scene-shop .t2-lock svg.ui-ico-lock').count(), 1, 'Tier-2 lock banner uses inline SVG padlock');
      t.equal(await t.game('act', 'buy', 'proMotor'), false, 'cannot purchase Tier-2 proMotor before clearing Ch. 2');
      t.equal(await t.game('act', 'buy', 'endow1'), false, 'cannot purchase Conservation Endowment before clearing Ch. 2');

      // 2. Clearing Ch. 2 unlocks all 4 mechanical Tier-2 upgrades ($7,400 total) + Endowment prestige ($2,500 / $5,000)
      await t.game('setState', { profile: { money: 20000, campaign: { unlocked: ['ch1', 'ch2', 'ch3'], passed: { ch1: 2, ch2: 4 }, best: { ch1: 2, ch2: 4 } } } });
      await t.game('scene', 'shop');
      t.equal(await t.page.locator('#scene-shop .t2-lock').count(), 0, 'after clearing Ch. 2, Tier-2 lock banner disappears');
      const shopTxt = await t.page.locator('#scene-shop').innerText();
      for (const name of ['70 mph Pro Outboard', 'HD Structure Chart', 'Carbon-Drag Tournament Reel', 'Tungsten Deep-Drop Kit', 'Conservation Endowment']) {
        t.expect(shopTxt.includes(name), `Shop lists ${name}`);
      }
      await t.shot('32b-shop-tier2');
      await t.checkLayout({ allowScrollY: true });

      // Buy all 4 mechanical Tier-2 upgrades -> exact $7,400 sink
      const money0 = (await t.state()).profile.money;
      for (const id of ['proMotor', 'hdChart', 'carbonReel', 'tungstenKit']) {
        await t.page.locator(`#scene-shop [data-act="buy"][data-id="${id}"]`).click();
      }
      let s = await t.state();
      t.equal(money0 - s.profile.money, 7400, 'all 4 Tier-2 mechanical upgrades total $7,400');
      t.equal([s.profile.upgrades.proMotor, s.profile.upgrades.hdChart, s.profile.upgrades.carbonReel, s.profile.upgrades.tungstenKit], [true, true, true, true], 'all 4 Tier-2 upgrades owned');

      // Conservation Endowment: Patron ($5,000) requires Steward ($2,500) first
      t.equal(await t.game('act', 'buy', 'endow2'), false, 'Patron ($5,000) blocked until Steward ($2,500) is owned');
      await t.page.locator('#scene-shop [data-act="buy"][data-id="endow1"]').click();
      t.equal((await t.state()).profile.upgrades.endow1, true, 'Steward ($2,500) purchased');
      await t.page.locator('#scene-shop [data-act="buy"][data-id="endow2"]').click();
      s = await t.state();
      t.equal([s.profile.upgrades.endow2, s.profile.money], [true, 20000 - 7400 - 7500], 'Patron ($5,000) purchased; total Tier-2 + prestige sink = $14,900');

      // 3. Mechanical proof A — 70 mph Pro Outboard shaves minutes off long Ouachita run vs 60 mph & 50 mph
      await t.game('newGame', { mode: 'quick', lake: 'ouachita', month: 10, tier: 'championship', seed: 11, start: true });
      const runCost = async (ups) => {
        await t.game('setState', { profile: { upgrades: ups } });
        await t.game('act', 'select', 'o-shad');
        await t.game('act', 'select', 'o-upper');
        return +(await t.page.locator('#card').innerText()).match(/(\d+) min/)[1];
      };
      const t50 = await runCost({ motor: false, proMotor: false });
      const t60 = await runCost({ motor: true, proMotor: false });
      const t70 = await runCost({ motor: true, proMotor: true });
      t.log(`Ouachita ramp->o-upper run times: 50 mph=${t50}m, 60 mph=${t60}m, 70 mph=${t70}m`);
      t.expect(t70 < t60 && t60 < t50, `70 mph Pro Outboard shaves long Ouachita run (${t70}m < ${t60}m < ${t50}m)`);

      // 4. Mechanical proof B — HD Structure Chart expands Scan +50% AND logs multi-spot sector summary in toast & Spot List
      await t.game('setState', { profile: { upgrades: { sonar: true, hdChart: false } } });
      await t.game('act', 'scan');
      const baseR = (await t.state()).day.lastScan.intelR;
      t.equal((await t.state()).day.lastScan.sector, null, 'without HD Structure Chart, no sector summary attached');
      await t.game('setState', { profile: { upgrades: { sonar: true, hdChart: true } } });
      await t.page.locator('#mapbar [data-act="scan"]').click();
      s = await t.state();
      t.equal(s.day.lastScan.intelR, Math.round(baseR * 1.5), `HD Structure Chart expands scan radius +50% (${baseR} -> ${s.day.lastScan.intelR})`);
      t.expect(!!(s.day.lastScan.sector && s.day.lastScan.sector.count >= 2 && s.day.lastScan.sector.best), `HD Structure Chart builds multi-spot sector summary (${JSON.stringify(s.day.lastScan.sector && s.day.lastScan.sector.best)})`);
      t.expect(/Sector \(\d+ spots/i.test(await t.page.locator('#toast').innerText()), 'Scan toast surfaces HD Structure Chart sector summary');
      await t.page.locator('#mapbar [data-act="spotList"]').click();
      await waitFor(t, (q) => q.ui.modal === 'spotlist', 2000, 'spot list open with sector summary');
      t.expect(/HD Structure Chart sector/i.test(await t.page.locator('#modal .sector-summary').innerText()), 'Spot List drawer displays HD Structure Chart sector summary');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // 5. Mechanical proof C — Tungsten Deep-Drop Kit (+15% sink on >=25 ft deep structure; 1.0x on shallow <25 ft)
      await t.game('act', 'runTo', 'o-main'); await t.game('act', 'finishAnim');
      await t.game('act', 'fishHere');
      await t.game('pause');
      const measureSink = async (lureId, tung) => {
        await t.game('setState', { profile: { upgrades: { tungstenKit: tung } }, fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
        await t.game('act', 'lure', lureId);
        await t.game('act', 'cast', 0.5, 0.25, 1);
        await t.game('act', 'finishAnim');
        await t.game('act', 'reel', false);
        await t.game('step', 240); // 4.0 s
        const q = await t.state();
        return q.fish.lureP.depth;
      };
      const crawBase = await measureSink('craw', false);
      const crawTung = await measureSink('craw', true);
      const swimBase = await measureSink('swim', false);
      const swimTung = await measureSink('swim', true);
      t.log(`Deep 68 ft sink (4 s): craw ${crawBase.toFixed(2)}->${crawTung.toFixed(2)} ft (+${((crawTung / crawBase - 1) * 100).toFixed(1)}%), swim ${swimBase.toFixed(2)}->${swimTung.toFixed(2)} ft (+${((swimTung / swimBase - 1) * 100).toFixed(1)}%)`);
      t.expect(Math.abs(crawTung / crawBase - 1.15) < 0.02, `Tungsten Kit speeds deep bottom sink by +15% (${crawBase.toFixed(2)} -> ${crawTung.toFixed(2)} ft)`);
      t.expect(Math.abs(swimTung / swimBase - 1.15) < 0.02, `Tungsten Kit speeds deep swimbait countdown by +15% (${swimBase.toFixed(2)} -> ${swimTung.toFixed(2)} ft)`);

      // 6. Mechanical proof D — Carbon-Drag Tournament Reel caps slipping drag <= 0.72 and adds +0.3 s slack forgiveness
      await t.game('setState', { profile: { upgrades: { reel: true, carbonReel: true } }, fish: { phase: 'aim', lureP: null, bite: null, fight: null } });
      await t.game('act', 'cast', 0.5, 0.25, 1); await t.game('act', 'finishAnim');
      await t.game('act', 'forceBite', 'muskie', 34); await t.game('act', 'setHook');
      await t.game('setState', { fish: { fight: { dist: 85, stamina: 1, heading: 1, surge: 0.9, surgeMul: 1.8, surgeT: 99, jumpT: 99 } } });
      await t.game('act', 'reel', false); await t.game('act', 'rod', 0);
      let maxCarbon = 0;
      for (let i = 0; i < 9; i++) {
        await t.game('step', 5);
        const q = await t.state();
        t.equal(q.fish.phase, 'fight', 'Carbon-Drag survives 34 lb muskie 1.8x surge');
        maxCarbon = Math.max(maxCarbon, q.fish.fight.tension);
      }
      t.expect(maxCarbon <= 0.721, `Carbon-Drag Tournament Reel caps slipping drag <= 0.72 (${maxCarbon.toFixed(3)})`);
      // Slack forgiveness: at 2.35 s slack, Smooth-Drag (2.2 s) throws while Carbon-Drag (2.5 s) still holds
      await t.game('setState', { fish: { fight: { dist: 40, stamina: 0.01, tension: 0.05, slackT: 2.3, surge: 0, surgeT: 99, jumpT: 99 } } });
      await t.game('step', 6); // +0.10 s -> slackT 2.40 < 2.50
      t.equal((await t.state()).fish.phase, 'fight', 'Carbon-Drag +0.3 s slack buffer holds at 2.40 s');
      await t.game('step', 10); // -> slackT > 2.50 -> thrown
      t.equal((await t.state()).fish.phase, 'lost', 'Carbon-Drag still throws hook once extended 2.5 s slack window expires');
      await t.game('resume');

      // 7. Conservation Endowment commendation in Journal + gold Sponsor Ribbon on weigh-in scoreboard + save persistence
      await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
      const wiRibbon = await t.page.locator('#scene-weighin .sponsor-ribbon.patron').innerText();
      t.expect(/Conservation Endowment.*Patron Sponsor/i.test(wiRibbon), `Weigh-in scoreboard displays Patron Sponsor ribbon (${wiRibbon})`);
      await t.shot('27e-weighin-sponsor-ribbon');
      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="history"]').click();
      const jEndow = await t.page.locator('#scene-journal .endow-card').innerText();
      t.expect(/Conservation Commendation/i.test(jEndow) && /Patron \(\$5,000\)/i.test(jEndow), `Journal displays Patron Conservation Commendation (${jEndow})`);
      await t.shot('35d-journal-endowment');

      // Persistence across reload + lossless upgrade of legacy v1 save missing Tier-2 keys (CD-WF0-05)
      await t.reload();
      s = await t.state();
      t.equal([s.profile.upgrades.proMotor, s.profile.upgrades.hdChart, s.profile.upgrades.carbonReel, s.profile.upgrades.tungstenKit, s.profile.upgrades.endow1, s.profile.upgrades.endow2], [true, true, true, true, true, true], 'all Tier-2 upgrades & endowments persist across reload');
      await t.page.evaluate(() => {
        const legacy = {
          v: 1,
          settings: { sound: true, volume: 0.5, motion: 'auto', textScale: 1, assist: false, units: 'lb-oz', theme: 'auto' },
          profile: {
            money: 1200,
            upgrades: { whetstone: true, reel: true, sonar: false, motor: false },
            lures: ['craw', 'jig', 'crankS', 'spinner', 'popper', 'tube', 'crawler'],
            stocking: null,
            campaign: { unlocked: ['ch1', 'ch2', 'side'], passed: { ch1: 3 }, best: { ch1: 3 }, champion: false },
            journal: { species: {}, events: {}, notes: {} },
            history: [],
          },
          resume: null,
        };
        localStorage.setItem('hsg.fishing.v1', JSON.stringify(legacy));
      });
      await t.reload();
      s = await t.state();
      t.equal([s.profile.money, s.profile.upgrades.whetstone, s.profile.upgrades.reel, s.profile.upgrades.proMotor, s.profile.upgrades.endow1], [1200, true, true, false, false], 'legacy v1 save upgrades losslessly with prior unlocks intact (CD-WF0-05)');
    },
  },
  {
    name: 'chapter-clear Results preview each opened chapter in one measured line (W2-S4-04)',
    async run(t) {
      // Measures the rendered callouts after the Results stagger has finished: text, order (right under the clear
      // banner), and line boxes counted from the text's own client rects (distinct line tops), not from a flag.
      const read = async () => {
        await waitFor(t, (q) => q.scene === 'results', 3000, 'results open');
        await t.page.waitForFunction(() => document.getElementById('scene-results').getAnimations({ subtree: true }).every((a) => a.playState === 'finished'), null, { timeout: 3000 });
        return t.page.evaluate(() => [...document.querySelectorAll('#scene-results .res-shift')].map((el) => {
          const rg = document.createRange(); rg.selectNodeContents(el);
          const tops = new Set([...rg.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
          const box = el.getBoundingClientRect(), page = el.closest('.page.res').getBoundingClientRect();
          // fill: widest text line over the paragraph's content width, logged to show how far the copy is from wrapping.
          const span = {};
          for (const r of [...rg.getClientRects()].filter((q) => q.width > 0)) {
            const k = Math.round(r.top), s = span[k] || (span[k] = [r.left, r.right]);
            s[0] = Math.min(s[0], r.left); s[1] = Math.max(s[1], r.right);
          }
          const fill = Math.max(...Object.values(span).map(([l, rt]) => rt - l)) / el.clientWidth;
          let prev = el.previousElementSibling; while (prev && prev.classList.contains('res-shift')) prev = prev.previousElementSibling;
          return { ch: el.dataset.ch, text: el.textContent, lines: tops.size, fill: Math.round(fill * 100) / 100, inside: box.left >= page.left - 0.5 && box.right <= page.right + 0.5,
            afterBanner: !!(prev && prev.matches('.banner.win')), visible: getComputedStyle(el).visibility === 'visible' && +getComputedStyle(el).opacity === 1 && box.height > 0 };
        }));
      };
      const SHIFT = {
        ch2: 'What changes: Solo in May on Hamilton: post-spawn females slide onto brush.',
        side: 'Side trip: January on DeGray: one fish wins; follow the eagles to hybrids.',
        ch3: 'What changes: Two September days, ten fish: weights from both days add up.',
        ch4: 'What changes: Deep, clear Ouachita in October: slow down and find the brush.',
      };
      const maxLines = t.viewport === 'mobile' ? 2 : 1;
      const check = (rows, ids, label) => {
        t.equal(rows.map((r) => r.ch), ids, `${label}: one callout per opened chapter (${ids.join(', ')})`);
        for (const r of rows) {
          t.log(`${label}: ${r.ch} ${r.lines} line(s), widest line fills ${r.fill} of the width`);
          t.equal(r.text, SHIFT[r.ch], `${label}: ${r.ch} callout text`);
          t.expect(r.lines >= 1 && r.lines <= maxLines, `${label}: ${r.ch} callout measures ${r.lines} line(s) (max ${maxLines} at ${t.viewport})`);
          t.expect(r.afterBanner && r.inside && r.visible, `${label}: ${r.ch} callout is visible, inside the card, right under the clear banner (${JSON.stringify(r)})`);
        }
      };

      // Ch. 1 clear opens Lake Hamilton and the DeGray side trip.
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1'] } } });
      let s = await playChapter(t, 'ch1', [4, 4, 4, 4, 4]);
      t.expect(s.event.outcome.passed && s.event.outcome.next === 'ch2', `Ch. 1 passed (rank ${s.event.outcome.rank})`);
      check(await read(), ['ch2', 'side'], 'Ch. 1 clear');
      t.expect(/Carpenter Dam is open: on to Lake Hamilton\./.test(await t.page.locator('#scene-results .banner.win').innerText()), 'gate banner itself unchanged');
      await t.shot('31d-w2-s4-04-ch1-shift');

      // Ch. 2 clear opens the two-day finale.
      s = await playChapter(t, 'ch2', [5, 5, 5, 5, 5]);
      t.expect(s.event.outcome.passed && s.event.outcome.next === 'ch3', `Ch. 2 passed (rank ${s.event.outcome.rank})`);
      check(await read(), ['ch3'], 'Ch. 2 clear');

      // Ch. 3 clear opens Lake Ouachita (stocking already chosen, so no striper-fund modal covers Results).
      await t.game('setState', { profile: { stocking: false } });
      s = await playChapter(t, 'ch3', [5, 5, 5, 5, 5]);
      t.expect(s.event.outcome.passed && s.event.outcome.next === 'ch4', `Ch. 3 passed (rank ${s.event.outcome.rank})`);
      check(await read(), ['ch4'], 'Ch. 3 clear');
      await t.shot('31e-w2-s4-04-ch3-shift');

      // No callout on a missed cut, on the championship win or on the side trip.
      s = await playChapter(t, 'ch1', [], { seed: 9 });
      t.equal(s.event.outcome.passed, false, 'empty bag misses the Ch. 1 cut');
      t.equal((await read()).length, 0, 'missed cut: no preview callout');
      s = await playChapter(t, 'ch4', [7, 7, 7, 7, 7]);
      t.equal(s.event.outcome.champion, true, 'championship won');
      t.equal((await read()).length, 0, 'Champion!: no preview callout');
      s = await playChapter(t, 'side', [], {});
      t.equal((await read()).length, 0, 'side trip Results: no preview callout');
      await t.checkLayout({ allowScrollY: true });
    },
  },
];
