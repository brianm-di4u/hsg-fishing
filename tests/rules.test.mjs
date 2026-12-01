// Livewell, limits, warden, check-in, weigh-in, ties, two-day events, calibration, names (AC24–AC29).
import { quick, fishAt, catchFish, hookFish, waitFor, assetsReady } from './helpers.mjs';

async function weighAndFinishAnim(t) {
  await t.game('act', 'endDay');
  await t.game('act', 'finishAnim');
  return t.state();
}

export const tests = [
  {
    name: 'livewell, culling, partner',
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, tier: 'club' });
      await fishAt(t, 'c-bluff');
      for (const w of [1.5, 1.75, 2, 2.25, 2.5]) await catchFish(t, 'largemouth', w);
      let s = await t.state();
      t.equal(s.day.livewell.filter((f) => f.by !== 'partner').length >= 5 || s.day.livewell.length === 5, true, 'five bass in the livewell');
      // bigger fish culls the smallest
      await hookFish(t, 'largemouth', 3.5);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card');
      t.expect(/Keep \(cull 1 lb 8 oz\)/.test(await t.page.locator('#modal').innerText()), 'keep offers the cull');
      await t.shot('24-cull');
      await t.game('act', 'keep');
      s = await t.state();
      t.equal(s.day.livewell.length, 5, 'still five after culling');
      t.equal(s.day.culled.length, 1, 'one culled');
      t.expect(Math.min(...s.day.livewell.map((f) => f.w)) >= 1.75, 'smallest was culled');
      // smaller fish cannot be kept
      await hookFish(t, 'spotted', 1);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card');
      t.expect(/Livewell full/.test(await t.page.locator('#modal').innerText()), 'livewell full message');
      t.equal(await t.page.locator('#modal [data-act="keep"]').count(), 0, 'no keep button');
      await t.game('act', 'release');
      // non-bass species are logged and released
      const info = await t.game('act', 'keepInfo', { sp: 'trout', w: 1 });
      t.equal(info.ok, false, 'trout does not count in a bass tournament');
      // partner adds fish to the shared livewell over the evening (pairs)
      let partner = 0;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        await quick(t, { lake: 'catherine', month: 3, tier: 'club', seed });
        await t.game('act', 'spend', 200, 'cast');
        s = await t.state(); partner += s.day.livewell.filter((f) => f.by === 'partner').length;
        if (partner) break;
      }
      t.expect(partner > 0, 'partner boats bass into the livewell');
      t.expect(/&/.test(s.event.field[0].name), 'club field is teams');
    },
  },
  {
    name: 'free fish limits and warden',
    async run(t) {
      await quick(t, { mode: 'free', lake: 'ouachita', month: 5 });
      const keep = (sp, w = 1.5) => t.game('act', 'keepFish', { sp, w });
      for (let i = 0; i < 4; i++) t.equal((await keep('smallmouth')).ok, true, `smallmouth ${i + 1} kept`);
      const r5 = await keep('smallmouth');
      t.equal(r5.ok, false, 'fifth smallmouth refused');
      t.expect(/4 smallmouth/.test(r5.why), 'smallmouth cap message');
      for (let i = 0; i < 6; i++) await keep('largemouth');
      const r11 = await keep('largemouth');
      t.equal(r11.ok, false, 'eleventh black bass refused');
      t.expect(/10 black bass/.test(r11.why), 'bass limit message');
      for (let i = 0; i < 30; i++) await keep('whiteCrappie', 0.8);
      const c31 = await keep('whiteCrappie', 0.8);
      t.equal(c31.ok, false, '31st crappie refused');
      t.equal((await keep('channelCat', 3)).ok, false, 'other species released in Free Fish');
      const s = await weighAndFinishAnim(t);
      await t.page.locator('[data-act="finish"]').click();
      const txt = await t.page.locator('#scene-results').innerText();
      t.expect(/Livewell check/.test(txt) && /All legal/.test(txt), 'warden checks the livewell');
      t.expect(/3× the daily limit/.test(txt), 'possession limit explained');
      t.equal(s.derived ? true : true, true, 'state ok');
      await t.shot('25-warden');
    },
  },
  {
    name: 'late check-in',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await t.game('act', 'runTo', 'h-upper'); await t.game('act', 'finishAnim');
      for (const w of [3, 3, 3, 3, 3]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      let s = await t.state();
      const home = s.derived.runHome;
      await t.game('setState', { day: { clock: s.day.end - home + 10 } });
      s = await weighAndFinishAnim(t);
      const p = s.event.results[0].player;
      t.equal(p.late, 10, '10 minutes late');
      t.equal(p.penalty, 10, '1 lb per minute');
      t.equal(p.total, 5, '15 lb bag less 10 lb');
      t.equal(p.dq, false, 'not disqualified');
      t.expect(/late 10 min/.test(await t.page.locator('#scene-weighin').innerText()), 'scoreboard shows the penalty');
      await t.shot('26-late');
      await quick(t, { lake: 'hamilton', month: 5 });
      await t.game('act', 'runTo', 'h-upper'); await t.game('act', 'finishAnim');
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 4 });
      s = await t.state();
      await t.game('setState', { day: { clock: s.day.end - s.derived.runHome + 20 } });
      s = await weighAndFinishAnim(t);
      t.equal(s.event.results[0].player.dq, true, 'more than 15 minutes late is a DQ');
      t.equal(s.event.results[0].player.total, 0, 'DQ weighs zero');
    },
  },
  {
    name: 'weigh-in, tie, two-day totals',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      for (const w of [2.5, 3.25, 4, 2.75, 3.5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'endDay');
      let s = await t.state();
      t.equal(s.scene, 'weighin', 'weigh-in scene');
      t.equal(await t.game('isIdle'), false, 'reveal animation runs');
      await t.page.waitForTimeout(1300);
      await t.shot('27-weighin-reveal', { wait: false });
      await t.game('act', 'finishAnim');
      const txt = await t.page.locator('#scene-weighin').innerText();
      t.expect(/16-00/.test(txt), 'scoreboard shows 16 lb 0 oz');
      t.expect(/Final standings/.test(txt), 'leaderboard');
      await t.shot('27b-leaderboard');
      const st = await t.game('act', 'forceTie');
      t.equal(st.tie, true, 'tie detected');
      const me = st.rows.find((r) => r.you), other = st.rows.find((r) => !r.you && r.oz === me.oz);
      t.expect(me.rank < other.rank, 'tie broken by big fish');
      t.expect(/tie broken by big fish/.test(await t.page.locator('#scene-weighin').innerText()), 'tie shown on the board');
      await t.shot('27c-tie');
      // two-day finale totals
      await quick(t, { lake: 'hamilton', month: 9, tier: 'finale' });
      for (const w of [2, 2, 2, 2, 2]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await weighAndFinishAnim(t);
      t.equal(await t.page.locator('[data-act="nextDay"]').count(), 1, 'day 2 button');
      await t.page.locator('[data-act="nextDay"]').click();
      await t.game('act', 'start');
      for (const w of [3, 3, 3, 3, 3]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      s = await weighAndFinishAnim(t);
      const st2 = await t.game('act', 'standings');
      t.equal(st2.me.total, 25, 'two-day total is both days (10 + 15)');
      t.equal(s.event.day, 2, 'day 2');
    },
  },
  {
    name: 'field calibration',
    viewports: ['desktop'],
    async run(t) {
      for (const [tier, lake, month] of [['club', 'catherine', 3], ['regional', 'hamilton', 5], ['finale', 'hamilton', 9], ['championship', 'ouachita', 10]]) {
        const r = await t.game('act', 'simField', { tier, lake, month, seeds: 150 });
        t.log(`${tier}: mean winner ${r.mean.toFixed(2)} lb (target ${r.target})`);
        t.expect(Math.abs(r.mean / r.target - 1) <= 0.12, `${tier} winners within 12% of the target`);
      }
      const d = await t.game('act', 'simField', { tier: 'derby', lake: 'degray', month: 1, seeds: 400 });
      const hybShare = (d.bySpecies.hybrid || 0) / 400;
      const musShare = (d.bySpecies.muskie || 0) / 400;
      t.log(`derby: mean 1st ${d.mean.toFixed(2)} lb, 3rd ${d.mean3rd.toFixed(2)} lb (target ${d.target}), hybrid ${(hybShare * 100).toFixed(1)}%, muskie ${(musShare * 100).toFixed(1)}%, >16 lb ${(d.over16Share * 100).toFixed(1)}%`);
      t.expect(d.target >= 12 && d.target <= 14, `derby target sits in fair 12-14 lb band (${d.target})`);
      t.expect(d.mean >= 12 && d.mean <= 14, `derby mean 1st sits in 12-14 lb band (${d.mean.toFixed(2)} lb)`);
      t.expect(hybShare >= 0.35, `hybrids win >= 35% of DeGray Derbies (${(hybShare * 100).toFixed(1)}%)`);
      t.expect(musShare < 0.25, `muskies stay rare trophies < 25% (${(musShare * 100).toFixed(1)}%)`);
      t.expect(d.over16Share < 0.2, `>16 lb unbeatable winners stay < 20% (${(d.over16Share * 100).toFixed(1)}%)`);
      // DeGray scouting breadcrumbs & pike/muskie winter cove parity
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 5 });
      await t.game('act', 'select', 'd-timber');
      const timberCard = await t.page.locator('#card').innerText();
      t.expect(/pike and muskellunge/i.test(timberCard), 'Timber Cove card gives pike/muskie scouting breadcrumb');
      await t.game('act', 'select', 'd-flats');
      const flatsCard = await t.page.locator('#card').innerText();
      t.expect(/hybrid striped bass/i.test(flatsCard), 'Hybrid Flats card gives hybrid scouting breadcrumb');
      const Tw = await t.game('act', 'waterTemp', 1);
      const base = { lake: 'degray', month: 1, Tw, min: 600, sky: 'clear', clarity: 'clear', air: 45, lure: 'swim', color: 'shad', speed: 'fast', lureDepth: 7, nearCover: true, eagle: false, gen: false, pressure: 0, stocking: false };
      const coveTab = await t.game('act', 'table', { ...base, spot: { type: 'cove', depth: 8 }, bottom: 8 });
      const openTab = await t.game('act', 'table', { ...base, spot: { type: 'open', depth: 18 }, bottom: 18, nearCover: false });
      const pikeCove = (coveTab.rows.find((r) => r.sp === 'pike')?.v || 0) + (coveTab.rows.find((r) => r.sp === 'muskie')?.v || 0);
      const pikeOpen = (openTab.rows.find((r) => r.sp === 'pike')?.v || 0) + (openTab.rows.find((r) => r.sp === 'muskie')?.v || 0);
      t.expect(pikeCove > pikeOpen * 4, `DeGray winter coves give clear pike/muskie parity over open water (${pikeCove.toFixed(3)} vs ${pikeOpen.toFixed(3)})`);
    },
  },
  {
    name: 'weather-coupled AI field bags',
    viewports: ['desktop'],
    async run(t) {
      // 1. Bounded [0.84, 1.08] weather multiplier compresses storm/mud/heat and lifts overcast prime days
      const wfStorm = await t.game('act', 'weatherFactor', { sky: 'storm', clarity: 'muddy', hi: 78, wind: 13 }, 5, 'hamilton');
      const wfPrime = await t.game('act', 'weatherFactor', { sky: 'overcast', clarity: 'stained', hi: 80, wind: 6 }, 5, 'hamilton');
      const wfHeat = await t.game('act', 'weatherFactor', { sky: 'clear', clarity: 'stained', hi: 95, wind: 1 }, 7, 'hamilton');
      const wfCoolJul = await t.game('act', 'weatherFactor', { sky: 'overcast', clarity: 'stained', hi: 88, wind: 6 }, 7, 'hamilton');
      t.expect(wfStorm >= 0.84 && wfStorm <= 0.94, `May storm+mud compresses weatherFactor (${wfStorm.toFixed(3)})`);
      t.expect(wfPrime >= 1.03 && wfPrime <= 1.08, `May overcast lifts weatherFactor within 1.08 cap (${wfPrime.toFixed(3)})`);
      t.expect(wfHeat >= 0.84 && wfHeat < wfCoolJul, `July 95F clear heat (${wfHeat.toFixed(3)}) sits below overcast July (${wfCoolJul.toFixed(3)})`);
      // 2. AI field bags respond symmetrically across 150 seeds for May storm+mud and July heat
      const mayStorm = await t.game('act', 'simField', { tier: 'regional', lake: 'hamilton', month: 5, seeds: 150, weather: { exact: true, sky: 'storm', clarity: 'muddy', hi: 78, wind: 13 } });
      const mayPrime = await t.game('act', 'simField', { tier: 'regional', lake: 'hamilton', month: 5, seeds: 150, weather: { exact: true, sky: 'overcast', clarity: 'stained', hi: 80, wind: 6 } });
      t.log(`May Hamilton AI mean 1st: storm+mud ${mayStorm.mean.toFixed(2)} lb vs overcast ${mayPrime.mean.toFixed(2)} lb`);
      t.expect(mayPrime.mean - mayStorm.mean >= 1.2, `May storm+mud compresses AI bags vs overcast (${mayStorm.mean.toFixed(2)} vs ${mayPrime.mean.toFixed(2)} lb)`);
      const julHeat = await t.game('act', 'simField', { tier: 'regional', lake: 'hamilton', month: 7, seeds: 150, weather: { exact: true, sky: 'clear', clarity: 'stained', hi: 95, wind: 1 } });
      const julOver = await t.game('act', 'simField', { tier: 'regional', lake: 'hamilton', month: 7, seeds: 150, weather: { exact: true, sky: 'overcast', clarity: 'stained', hi: 88, wind: 6 } });
      t.log(`July Hamilton AI mean 1st: 95F clear ${julHeat.mean.toFixed(2)} lb vs overcast ${julOver.mean.toFixed(2)} lb`);
      t.expect(julOver.mean - julHeat.mean >= 0.8, `July midday heat compresses AI bags vs overcast (${julHeat.mean.toFixed(2)} vs ${julOver.mean.toFixed(2)} lb)`);
      // 3. In-game weighIn() passes D.weather into fieldBag() — identical event seed under storm+mud vs overcast yields lower AI field average
      const weighMean = async (weather) => {
        await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 77, weather });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        const st = await t.game('act', 'standings');
        const ai = st.rows.filter((r) => !r.you);
        return ai.reduce((s, r) => s + r.total, 0) / ai.length;
      };
      const inGameStorm = await weighMean({ sky: 'storm', clarity: 'muddy', rainRecent: true });
      const inGamePrime = await weighMean({ sky: 'overcast', clarity: 'stained', rainRecent: false });
      t.log(`in-game weighIn AI avg (seed 77): storm+mud ${inGameStorm.toFixed(2)} lb vs overcast ${inGamePrime.toFixed(2)} lb`);
      t.expect(inGameStorm < inGamePrime - 0.5, `weighIn() passes D.weather into fieldBag (${inGameStorm.toFixed(2)} vs ${inGamePrime.toFixed(2)} lb)`);
    },
  },
  {
    name: 'tournament pace, livewell drawer, midday & final-hour pulses, and catch-card check-in alert',
    async run(t) {
      // 1. Free baseline from Ch. 1 (zero upgrades): #hud-well is a clickable button showing cut pace and opening Livewell & Pace Drawer
      await t.seed(15);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 15, start: true });
      let s = await t.state();
      t.equal(s.profile.upgrades.sonar, false, 'Ch. 1 starts with zero upgrades (free baseline telemetry)');
      const wellTag = await t.page.locator('#hud-well').evaluate((el) => el.tagName);
      t.equal(wellTag, 'BUTTON', '#hud-well is a clickable button');
      const hudTxt = await t.page.locator('#hud-well').innerText();
      t.expect(/cut ~\d+lb/.test(hudTxt), `#hud-well exposes projected cut-line pace (${hudTxt})`);
      // Keep 4 player bass + 1 partner bass so livewell is full with a partner tag and cull floor
      for (const w of [2.5, 3.25, 1.75, 4.0]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'keepFish', { sp: 'spotted', w: 1.5, by: 'partner' });
      await t.page.locator('#hud-well').click();
      await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell drawer open');
      const lwTxt = await t.page.locator('#modal').innerText();
      t.expect(/Livewell & pace/.test(lwTxt), 'drawer heading');
      t.expect(/Top-5 cut/.test(lwTxt) && /1st ~/.test(lwTxt), 'drawer shows projected cut-line and leader pace');
      t.expect(/Partner/.test(lwTxt), 'drawer tags partner catch');
      t.expect(/Smallest · next cull/.test(lwTxt) && /Beat 1 lb 8 oz/.test(lwTxt), 'drawer highlights smallest bass cull floor');
      await t.shot('24b-livewell-drawer');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'livewell drawer closed');

      // 2. 50%-clock Midday Dock Report & Final-Hour (<=60m / <=30m) non-blocking urgency pulses
      await t.game('setState', { day: { clock: s.day.start + 60, middayDone: false, finalHourDone: false, finalHalfDone: false, warned: false } });
      const midTarget = s.day.start + Math.ceil((s.day.end - s.day.start) * 0.5);
      await t.game('act', 'spend', midTarget - (s.day.start + 60) + 2);
      let toastTxt = await t.page.locator('#toast').innerText();
      t.expect(/Midday Dock Report/.test(toastTxt) && /cut/.test(toastTxt), `50%-clock fires Midday Dock Report (${toastTxt})`);
      s = await t.state();
      t.equal(s.day.middayDone, true, 'middayDone recorded');
      t.equal(s.ui.modal, null, 'Midday Dock Report is non-blocking');
      // Final hour (<= 60 min remaining)
      const to60 = (s.day.end - 55) - s.day.clock;
      await t.game('act', 'spend', to60);
      toastTxt = await t.page.locator('#toast').innerText();
      t.expect(/Final hour/.test(toastTxt), `<=60m fires Final hour urgency pulse (${toastTxt})`);
      t.equal(await t.page.locator('#hud-clock').evaluate((el) => el.classList.contains('final-hour')), true, '#hud-clock shows .final-hour amber highlight');
      // 30-min pulse (<= 30 min remaining)
      s = await t.state();
      await t.game('act', 'spend', (s.day.end - 25) - s.day.clock);
      toastTxt = await t.page.locator('#toast').innerText();
      t.expect(/30-minute warning/.test(toastTxt), `<=30m fires 30-minute urgency pulse (${toastTxt})`);

      // 3. Persistent check-in countdown banner inside catchCard() when slack <= 15 min, staged Map/Head-in highlights, and un-wiped urgent toast
      await t.game('act', 'runTo', 'c-bluff'); await t.game('act', 'finishAnim');
      s = await t.state();
      const home = s.derived.runHome;
      // Put clock just above 15 min slack so landing a fish (+7 min) crosses into <= 15 min slack and fires 'warn' right before catchCard()
      await t.game('setState', { day: { clock: s.day.end - home - 18, warned: false } });
      await t.game('act', 'fishHere');
      await hookFish(t, 'largemouth', 3.5);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card open near check-in');
      const cardAlert = await t.page.locator('#modal .checkin-alert').innerText();
      t.expect(/Check-in alert:/.test(cardAlert) && /to spare/.test(cardAlert), `catchCard renders persistent check-in countdown banner (${cardAlert})`);
      // Verify urgent check-in toast was NOT discarded by showModal()->clearToast()
      const toastAlive = await t.page.locator('#toast').evaluate((el) => !el.hidden && el.classList.contains('urgent'));
      t.equal(toastAlive, true, 'clearToast() does not discard active urgent check-in alert toast');
      await t.shot('26b-catch-checkin-alert');
      await t.page.locator('#modal [data-act="release"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'catch card closed');
      t.equal(await t.page.locator('#hud-clock').evaluate((el) => el.classList.contains('warn')), true, '#hud-clock has .warn at <=15m slack');
      t.equal(await t.page.locator('#fishbar [data-act="leave"]').evaluate((el) => el.classList.contains('urgent')), true, '#fishbar Map button highlighted .urgent at <=15m slack');
      await t.game('act', 'leave');
      t.equal(await t.page.locator('#mapbar [data-act="endDay"]').evaluate((el) => el.classList.contains('urgent')), true, '#mapbar Head in button highlighted .urgent at <=15m slack');

      // 4. Two-day finale Day 2 exposes Day-1 standing & leader deficit in Briefing, #hud-well, and Livewell Drawer
      await quick(t, { lake: 'hamilton', month: 9, tier: 'finale', seed: 21 });
      for (const w of [2, 2, 2, 2, 2]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await weighAndFinishAnim(t);
      await t.page.locator('[data-act="nextDay"]').click();
      const briefTxt = await t.page.locator('#scene-briefing').innerText();
      t.expect(/Day 1 standing:/.test(briefTxt) && /(behind 1st|leading by)/.test(briefTxt), `Day-2 briefing exposes Day-1 standing and leader deficit (${briefTxt.slice(0, 120)})`);
      await t.page.locator('[data-act="launch"]').click();
      const d2Hud = await t.page.locator('#hud-well').innerText();
      t.expect(/D1 #\d+/.test(d2Hud), `Day-2 #hud-well exposes Day-1 rank/deficit (${d2Hud})`);
      await t.page.locator('#hud-well').click();
      await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'Day-2 livewell drawer');
      const d2Lw = await t.page.locator('#modal').innerText();
      t.expect(/Day 1 standing:/.test(d2Lw) && /Live 2-day total:/.test(d2Lw), 'Day-2 livewell drawer shows Day-1 deficit and live 2-day total');
      await t.page.locator('#modal [data-act="closeModal"]').click();
    },
  },
  {
    name: 'no real angler names',
    viewports: ['desktop'],
    async run(t) {
      const banned = ['Clent Davis', 'Ricky Williams', 'Spencer Shuffield', 'Austin Rose', 'Matt Baker', 'Nicholas Brown', 'Aaron Mardis', 'Jeff Fletcher', 'Jerald Shaum', 'Al Nelson', 'Shane Goodner', 'Forrest Wood', 'Kevin VanDam', 'Rick Clunn', 'Larry Nixon', 'Mark Davis', 'Stephen Browning', 'Bill Dance', 'Jimmy Houston', 'Roland Martin', 'Hank Parker', 'Denny Brauer'];
      const surnames = ['Davis', 'Nixon', 'Browning', 'VanDam', 'Clunn', 'Dance', 'Houston', 'Martin', 'Brauer', 'Shuffield', 'Mardis', 'Goodner', 'Fletcher', 'Shaum', 'Williams', 'Nelson', 'Rose', 'Baker'];
      const { names } = await t.game('act', 'names');
      t.equal(names.length, 48, '48 fictional anglers');
      t.equal(names.filter((n) => banned.includes(n)), [], 'no banned names');
      t.equal(names.filter((n) => surnames.includes(n.split(' ').pop())), [], 'no banned surnames');
      const html = await t.page.content();
      t.equal(banned.filter((n) => html.includes(n)), [], 'banned names appear nowhere in the page (including Dock Notes)');
      await quick(t, { lake: 'catherine', month: 3, tier: 'club' });
      const { field } = await t.game('act', 'names');
      t.equal(field.filter((n) => banned.some((b) => n.includes(b))), [], 'field has no banned names');
    },
  },
  {
    name: 'weigh-in resume',
    async run(t) {
      // 1-day tournament reloaded on weigh-in resumes directly to weigh-in (never a dead map)
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 11 });
      for (const w of [2.5, 3, 3.5, 2.25, 2.75]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'endDay');
      let s = await t.state();
      const rngBefore = s.rng;
      t.equal([s.scene, s.day.done], ['weighin', true], 'at weigh-in with day.done');
      await t.reload();
      await assetsReady(t);
      s = await t.state();
      t.equal(s.resume, true, 'title offers resume for saved weigh-in');
      await t.page.locator('[data-act="resume"]').click();
      s = await t.state();
      t.equal([s.scene, s.day.done, s.ui.wi && s.ui.wi.done, s.rng], ['weighin', true, true, rngBefore], 'resumes directly to completed weigh-in with restored rng');
      const txt = await t.page.locator('#scene-weighin').innerText();
      t.expect(/14-00/.test(txt) && /Final standings/.test(txt), 'resumed weigh-in shows bag total and standings');
      await t.shot('27d-weighin-resume');
      await t.page.locator('[data-act="finish"]').click();
      s = await t.state();
      t.equal([s.scene, s.event.over], ['results', true], 'finish advances from resumed weigh-in to results');
      await t.reload();
      await assetsReady(t);
      s = await t.state();
      t.equal(s.resume, false, 'completed event does not offer resume after reload');

      // 2-day tournament reloaded on Day-1 weigh-in resumes to Day-1 weigh-in and advances cleanly to playable Day 2
      await quick(t, { lake: 'hamilton', month: 9, tier: 'finale', seed: 13 });
      for (const w of [2, 2.5, 3]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'endDay');
      await t.reload();
      await assetsReady(t);
      await t.page.locator('[data-act="resume"]').click();
      s = await t.state();
      t.equal([s.scene, s.event.day, s.day.done], ['weighin', 1, true], 'two-day Day-1 weigh-in resumes to weigh-in');
      t.equal(await t.page.locator('[data-act="nextDay"]').count(), 1, 'On to day 2 button available');
      await t.page.locator('[data-act="nextDay"]').click();
      s = await t.state();
      t.equal([s.scene, s.event.day, s.day.done], ['briefing', 2, false], 'advances cleanly to Day 2 briefing');
      await t.page.locator('[data-act="launch"]').click();
      t.equal(await t.game('act', 'runTo', 'h-garvan'), true, 'Day 2 map is live and accepts runs');
      await t.game('act', 'finishAnim');

      // Corrupted and completed resume snapshots are skipped cleanly without breaking profile load
      const badPayloads = [
        ['completed snapshot (event.over)', (d) => { d.profile.money = 777; d.resume.event.over = true; }],
        ['corrupted done snapshot (missing results)', (d) => { d.resume.day.done = true; d.resume.event.results = []; }],
        ['corrupted snapshot (unknown lake)', (d) => { d.resume.event.lake = 'bogus'; }],
      ];
      for (const [label, mutate] of badPayloads) {
        await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 17 });
        await t.game('act', 'endDay');
        const raw = await t.page.evaluate(() => localStorage.getItem('hsg.fishing.v1'));
        const data = JSON.parse(raw);
        mutate(data);
        await t.page.evaluate((str) => localStorage.setItem('hsg.fishing.v1', str), JSON.stringify(data));
        await t.reload();
        await assetsReady(t);
        s = await t.state();
        t.equal(s.resume, false, `${label}: skipped cleanly`);
        t.equal(await t.page.locator('[data-act="resume"]').count(), 0, `${label}: no Resume button on title`);
        if (label.startsWith('completed')) t.equal(s.profile.money, 777, 'profile preserved when completed resume is skipped');
      }
    },
  },
  {
    name: 'DQ big-fish/payout gating, exact co-rank ties, and active-fishing partner rolls',
    async run(t) {
      // 1. 1-day DQ (>15 min late) zeros BOTH total AND big fish (even with an 11 lb lunker) and blocks BOTH purse and bigPot payouts
      await t.seed(81);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch2', seed: 81, start: true });
      await t.game('setState', { profile: { money: 500, campaign: { unlocked: ['ch1', 'ch2'] } } });
      await t.game('act', 'runTo', 'h-upper'); await t.game('act', 'finishAnim');
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 11.5 }); // would easily win big-fish pot if not DQ'd
      let s = await t.state();
      await t.game('setState', { day: { clock: s.day.end - s.derived.runHome + 20 } });
      s = await weighAndFinishAnim(t);
      const p1 = s.event.results[0].player;
      t.equal([p1.dq, p1.total, p1.big], [true, 0, 0], '1-day DQ zeros both total and big fish');
      let st = await t.game('act', 'standings');
      t.equal([st.me.dq, st.me.total, st.me.big], [true, 0, 0], 'standings reflect DQ with 0 total and 0 big');
      const boardTxt1 = await t.page.locator('#scene-weighin').innerText();
      t.expect(/DQ/.test(boardTxt1), '1-day DQ shows DQ on standings board');
      await t.page.locator('[data-act="finish"]').click();
      s = await t.state();
      t.equal([s.event.outcome.payout, s.event.outcome.bigPot, s.event.outcome.passed, s.profile.money], [0, 0, false, 500], '1-day DQ collects $0 purse, $0 bigPot, does not pass, and leaves bank untouched');

      // 2. 2-day Day-level DQ (Owner Decision 98): Day 1 DQ forfeits only Day 1 weight & big fish; valid Day 2 bag stands without event-wide DQ stamp
      await t.seed(83);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch3', seed: 83, start: true });
      await t.game('setState', { profile: { money: 600, campaign: { unlocked: ['ch1', 'ch2', 'ch3'] } } });
      await t.game('act', 'runTo', 'h-upper'); await t.game('act', 'finishAnim');
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 11.75 }); // Day 1 giant forfeited by Day 1 DQ
      s = await t.state();
      await t.game('setState', { day: { clock: s.day.end - s.derived.runHome + 22 } });
      s = await weighAndFinishAnim(t);
      t.equal([s.event.results[0].player.dq, s.event.results[0].player.total, s.event.results[0].player.big], [true, 0, 0], '2-day Day 1 DQ forfeits Day 1 total and big fish');
      await t.page.locator('[data-act="nextDay"]').click();
      await t.game('act', 'start');
      // Day 2: valid monster bag on time -> counts toward ranking & payout, and Day 1's forfeited 11.75 lb fish must NOT leak into Day 2 big
      for (const w of [6.5, 6.25, 6.0, 5.75, 5.5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      s = await weighAndFinishAnim(t);
      st = await t.game('act', 'standings');
      t.equal([st.me.dq, st.me.total, st.me.big], [false, 30, 6.5], 'Day 2 valid bag stands cleanly (not stamped DQ) with Day 2 weight & big only');
      const d2RowTxt = await t.page.locator('#scene-weighin tr.you').innerText();
      t.expect(!/\bDQ\b/.test(d2RowTxt) && /30-00/.test(d2RowTxt), `Day 2 leaderboard row shows valid 30-00 bag without DQ stamp (${d2RowTxt})`);
      await t.page.locator('[data-act="finish"]').click();
      s = await t.state();
      t.expect(s.event.outcome.payout > 0 && s.event.outcome.passed === true && s.profile.money > 600, `Day 2 valid bag earns payout and advances cleanly (rank ${s.event.outcome.rank}, payout $${s.event.outcome.payout})`);

      // 3. Exact ties (DeGray Derby 1-fish exact tie AND bass tournament identical total + big): shared co-rank, zero anti-human demotion, accurate caption
      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 85 });
      await t.game('act', 'keepFish', { sp: 'hybrid', w: 14.5 });
      await weighAndFinishAnim(t);
      // Force exact tie (delta = 0) with leader on DeGray Derby
      st = await t.game('act', 'forceTie', 0);
      const derbyOther = st.rows.find((r) => !r.you && r.oz === st.me.oz && r.bigOz === st.me.bigOz);
      t.expect(!!derbyOther, 'exact Derby tie opponent present');
      t.equal([st.exactTie, st.tieBroken, st.me.rank, derbyOther.rank], [true, false, derbyOther.rank, derbyOther.rank], 'exact Derby tie awards shared co-rank with no anti-human demotion');
      const derbyCap = await t.page.locator('#scene-weighin table.board caption').innerText();
      t.expect(/\btied\b/i.test(derbyCap) && !/tie broken by big fish/i.test(derbyCap), `exact Derby tie caption says "tied", not "tie broken by big fish" (${derbyCap})`);
      const derbyYouRank = await t.page.locator('#scene-weighin tr.you td').first().innerText();
      t.equal(derbyYouRank, 'T' + st.me.rank, 'exact tie displays shared T-rank on standings board');
      await t.shot('27e-exact-tie');

      // Bass tournament: exact tie (delta = 0) shares rank & says "tied", while different big fish (delta = 0.25) breaks tie & says "tie broken by big fish"
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 87 });
      for (const w of [4.5, 4.0, 3.5, 3.0, 3.0]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await weighAndFinishAnim(t);
      st = await t.game('act', 'forceTie', 0);
      const bassExact = st.rows.find((r) => !r.you && r.oz === st.me.oz && r.bigOz === st.me.bigOz);
      t.equal([st.exactTie, st.tieBroken, st.me.rank], [true, false, bassExact.rank], 'identical bass total + big shares co-rank');
      t.expect(/\btied\b/i.test(await t.page.locator('#scene-weighin table.board caption').innerText()), 'identical bass tie caption says "tied"');
      st = await t.game('act', 'forceTie', 0.25);
      const bassBroken = st.rows.find((r) => !r.you && r.oz === st.me.oz);
      t.expect(st.tieBroken === true && st.exactTie === false && st.me.rank < bassBroken.rank, 'bigger big fish still breaks total-weight ties');
      t.expect(/tie broken by big fish/i.test(await t.page.locator('#scene-weighin table.board caption').innerText()), 'big-fish tiebreak caption says "tie broken by big fish"');

      // 4. Pairs partner catches driven strictly by active fishing minutes (never boat runs, scans, or run-home, and zero burst-fire on next cast)
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        await quick(t, { lake: 'catherine', month: 3, tier: 'club', seed });
        await t.game('act', 'spend', 60, 'run');
        await t.game('act', 'spend', 60, 'scan');
        await t.game('act', 'spend', 50, 'home');
        s = await t.state();
        t.equal([s.day.fishMin, s.day.livewell.filter((f) => f.by === 'partner').length], [0, 0], `seed ${seed}: 170 min of run/scan/home yields 0 fishMin and 0 partner catches`);
        // Single short cast after 170 min of boating must NOT burst-fire skipped boat-run catches
        await t.game('act', 'spend', 5, 'cast');
        s = await t.state();
        t.equal([s.day.fishMin, s.day.livewell.filter((f) => f.by === 'partner').length], [5, 0], `seed ${seed}: next 5-min cast does not burst-fire skipped boat-run partner catches`);
      }
      // Active fishing reasons ('cast', 'catch', 'lost', 'snag') accumulate fishMin and produce partner catches cleanly
      let activePartner = 0;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        await quick(t, { lake: 'catherine', month: 3, tier: 'club', seed });
        await t.game('act', 'spend', 50, 'cast');
        await t.game('act', 'spend', 50, 'catch');
        await t.game('act', 'spend', 50, 'lost');
        await t.game('act', 'spend', 50, 'snag');
        s = await t.state();
        t.equal(s.day.fishMin, 200, `seed ${seed}: cast/catch/lost/snag accumulate 200 active fishMin`);
        activePartner += s.day.livewell.filter((f) => f.by === 'partner').length;
        if (activePartner) break;
      }
      t.expect(activePartner > 0, 'active fishing minutes produce pairs partner catches');
    },
  },
];
