// Title, setup, journal, help, settings, juice frames (AC1, AC3, AC35–AC37, AC46).
import { quick, fishAt, castTo, hookFish, catchFish, waitFor, assetsReady, fishPlatesReady } from './helpers.mjs';

export const tests = [
  {
    name: 'title dark',
    colorScheme: 'dark',
    async run(t) {
      const s = await t.state();
      t.equal(s.ui.theme, 'dark', 'dark theme from the system');
      await t.shot('01b-title-dark');
    },
  },
  {
    name: 'setup',
    async run(t) {
      await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
      t.equal((await t.state()).scene, 'setup', 'setup scene');
      await t.page.locator('[data-act="pick"][data-k="lake"][data-v="catherine"]').click();
      await t.page.locator('[data-act="pick"][data-k="month"][data-v="12"]').click();
      await t.page.locator('[data-act="pick"][data-k="tier"][data-v="club"]').click();
      const txt = await t.page.locator('#scene-setup').innerText();
      t.expect(/Normals: high 55.4°F/.test(txt), 'month hint shows the normals');
      t.expect(/trout are stocked/i.test(txt), 'trout season hint');
      await t.shot('03-setup');
      await t.checkLayout({ allowScrollY: true });
      await t.page.locator('[data-act="startSetup"]').click();
      const s = await t.state();
      t.equal([s.event.lake, s.event.month, s.event.tier], ['catherine', 12, 'club'], 'event built from the setup');
      // Free Fish setup
      await t.game('scene', 'title');
      await t.page.locator('[data-act="setup"][data-mode="free"]').click();
      t.expect(/Statewide limits apply/.test(await t.page.locator('#scene-setup').innerText()), 'free setup states the limits');
    },
  },
  {
    name: 'journal',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await catchFish(t, 'largemouth', 3.5);
      await catchFish(t, 'whiteCrappie', 0.9, false);
      await t.game('scene', 'journal');
      let txt = await t.page.locator('#scene-journal').innerText();
      t.expect(/Largemouth bass/.test(txt) && /best 3 lb 8 oz/.test(txt), 'species with best weight');
      t.expect(/White crappie/.test(txt), 'released fish are logged too');
      t.expect(/\?\?\?/.test(txt), 'uncaught species hidden');
      await t.shot('35-journal');
      await t.page.locator('[data-act="jtab"][data-v="records"]').click();
      txt = await t.page.locator('#scene-journal').innerText();
      t.expect(/legal-for-trade scale/.test(txt) && /64 lb 8 oz/.test(txt), 'state-record board with the certification rule');
      t.expect(!/Mardis|Fletcher|Shaum|Nelson/.test(txt), 'record holders are not named');
      await t.page.locator('[data-act="jtab"][data-v="notes"]').click();
      t.expect(await t.page.locator('#scene-journal .note').count() >= 1, 'Dock Notes read are listed');
      await t.page.locator('[data-act="jtab"][data-v="events"]').click();
      await t.checkLayout({ allowScrollY: true });
    },
  },
  {
    name: 'help',
    async run(t) {
      await t.page.locator('[data-act="go"][data-to="help"]').click();
      const txt = await t.page.locator('#scene-help').innerText();
      for (const re of [/Mouse \/ touch/, /Keyboard/, /Hold Space/, /GOOD/, /SLACK/, /DANGER/, /Game estimates/, /fictional/, /56°F/]) t.expect(re.test(txt), `help covers ${re}`);
      await t.shot('36-help');
      await t.checkLayout({ allowScrollY: true });
      await t.page.keyboard.press('Escape');
      t.equal((await t.state()).scene, 'title', 'Esc goes back');
    },
  },
  {
    name: 'settings persist',
    async run(t) {
      await t.game('scene', 'settings');
      await t.page.locator('[data-act="set"][data-k="sound"]').click();
      await t.page.locator('[data-act="set"][data-k="textScale"][data-v="1.15"]').click();
      await t.page.locator('[data-act="set"][data-k="assist"]').click();
      await t.page.locator('[data-act="set"][data-k="units"][data-v="lb"]').click();
      await t.page.locator('[data-act="set"][data-k="motion"][data-v="reduced"]').click();
      let s = await t.state();
      t.equal([s.settings.sound, s.settings.textScale, s.settings.assist, s.settings.units, s.ui.reduced], [false, 1.15, true, 'lb', true], 'settings applied');
      await t.shot('37-settings');
      await t.reload();
      s = await t.state();
      t.equal([s.settings.sound, s.settings.textScale, s.settings.assist, s.settings.units], [false, 1.15, true, 'lb'], 'settings persist after reload');
      // assist mode sets the hook automatically
      await quick(t, { lake: 'hamilton', month: 5 });
      await fishAt(t, 'h-hump');
      await t.game('pause');
      await castTo(t, 0.5, 0.3);
      await t.game('act', 'forceBite', 'largemouth', 2);
      await t.game('step', 12);
      t.equal((await t.state()).fish.phase, 'fight', 'assist mode auto hook-set');
      await t.game('resume');
    },
  },
  {
    name: 'juice frames',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, weather: { sky: 'clear', clarity: 'stained', rainRecent: false } });
      await fishAt(t, 'h-docks');
      await t.game('act', 'cast', 0.45, 0.42);
      await waitFor(t, (q) => q.fish.phase === 'retrieve', 3000, 'splashdown');
      await t.page.waitForTimeout(90);
      await t.shot('46-splash', { wait: false });
      await t.game('pause');
      await hookFish(t, 'largemouth', 4);
      await t.game('setState', { fish: { fight: { jump: 0.4, jumpT: 99, surgeT: 99, tension: 0.5, dist: 30 } } });
      await t.game('step', 1);
      await t.shot('46b-jump');
      await t.game('resume');
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [7, 7, 7, 7, 7]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      await t.page.waitForTimeout(400);
      await t.shot('46c-confetti', { wait: false });
    },
  },
  {
    name: '3-station lure-decoupled sonar, Tackle Box conditions strip, and Journal breadcrumbs (W2-S5-03)',
    async run(t) {
      // 1. Pre-upgrade Ch. 1 free baseline depth-band clouds & 3-station transect across channel ledge
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear', clarity: 'stained' } });
      await fishAt(t, 'h-channel');
      await t.game('setState', { profile: { upgrades: { sonar: false } } });
      await t.game('act', 'aim', 0.5, 0.15);
      await t.game('act', 'lure', 'craw', 'green pumpkin');
      await t.game('act', 'speed', 'slow');
      let lay1 = await t.game('act', 'layout');
      const st1 = lay1.fishHud && lay1.fishHud.sonar && lay1.fishHud.sonar.stations;
      t.expect(Array.isArray(st1) && st1.length === 3, `sonar samples 3 transect stations (${st1 && st1.length})`);
      t.equal(st1.map((x) => x.t), [0.35, 0.6, 0.85], 'transect stations sit at t = 0.35, 0.60, 0.85');
      t.expect(st1.every((x) => x.mode === 'clouds'), 'pre-upgrade sonar renders free depth-band clouds (CD-WF1-05)');
      t.expect(st1.some((x) => x.marks.length >= 1), 'free baseline sonar shows holding depth-band clouds');
      t.expect(st1[0].bottom > st1[2].bottom + 10, `stations use true channel-ledge bottom depths (${st1[0].bottom} ft vs ${st1[2].bottom} ft)`);
      await t.shot('10b-sonar-clouds-free');

      // Lure/color/speed invariance: switching to mismatched eggfly/natural/fast leaves ambient sonar marks identical
      await t.game('act', 'lure', 'eggfly', 'natural');
      await t.game('act', 'speed', 'fast');
      let lay2 = await t.game('act', 'layout');
      const st2 = lay2.fishHud.sonar.stations;
      t.equal(st2, st1, 'ambient sonar marks are 100% invariant to equipped lure, color, and speed');

      // Upgraded Side-Scan Sonar ($500): crisp strength-coded arches across all 3 stations
      await t.game('setState', { profile: { upgrades: { sonar: true } } });
      let lay3 = await t.game('act', 'layout');
      const st3 = lay3.fishHud.sonar.stations;
      t.expect(st3.every((x) => x.mode === 'arches'), 'upgraded Side-Scan Sonar switches to crisp arches');
      t.expect(st3.some((x) => x.marks.length >= 1 && ['strong', 'medium'].includes(x.marks[0].strength)), 'upgraded sonar renders strength-coded arches');
      await t.shot('10c-sonar-arches-upgraded');

      // 2. Tackle Box 1-line Spot Conditions Strip (depth, cover, temp+phase, clarity + color-class cue)
      await t.game('act', 'leave');
      await fishAt(t, 'h-hatch');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      await waitFor(t, (q) => q.ui.modal === 'tackle', 2000, 'tackle modal open');
      let condTxt = await t.page.locator('#modal .spot-cond').innerText();
      t.expect(/Hatchery Cove Brush/.test(condTxt) && /~16 ft/.test(condTxt) && /brush/i.test(condTxt) && /°F est\./.test(condTxt) && /stained water/i.test(condTxt), `Tackle Box pins Spot Conditions Strip (${condTxt})`);
      await t.shot('10d-tackle-conditions');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await t.game('setState', { day: { weather: { clarity: 'muddy' } } });
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      condTxt = await t.page.locator('#modal .spot-cond').innerText();
      t.expect(/muddy water.*bright\/dark/i.test(condTxt), `muddy water shows bright/dark + thump color cue (${condTxt})`);
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // 3. Journal breadcrumbs (Species & Sightings) + clean X / N Dock Notes collected counter
      await t.game('scene', 'journal');
      const spTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(/\?\?\?/.test(spTxt), 'uncaught species keep mystery ??? title');
      t.expect(!/not caught yet/i.test(spTxt), 'uncaught species replace bare "not caught yet" with breadcrumbs');
      t.expect(/Lakes?:.*ft/.test(spTxt) && /Nov–Apr stocked/.test(spTxt), 'uncaught species display lake/habitat/season breadcrumbs from data.js');
      await t.page.locator('[data-act="jtab"][data-v="events"]').click();
      const evTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(!/Not seen yet\./.test(evTxt), 'unseen sightings replace bare "Not seen yet." with breadcrumbs');
      t.expect(/Ouachita/.test(evTxt) && /Garvan Woodland Gardens/.test(evTxt), 'unseen sightings display lake/season breadcrumbs');
      await t.page.locator('[data-act="jtab"][data-v="notes"]').click();
      const notesCountTxt = await t.page.locator('#scene-journal .notes-count').innerText();
      t.expect(/\d+\s*\/\s*\d+\s+Dock Notes collected/.test(notesCountTxt), `Dock Notes shows clean X / N counter (${notesCountTxt})`);
      t.equal(await t.page.locator('#scene-journal .notes li.locked').count(), 0, 'zero unread placeholder Dock Note rows rendered');
      await t.shot('35b-journal-breadcrumbs');
    },
  },
  {
    name: 'Golden-Hour Ouachita Field Guide framing, unified display headings, and inline SVG iconography (W2-S2-01)',
    async run(t) {
      const hasRawEmoji = (sel) => t.page.evaluate((s) => {
        const el = document.querySelector(s);
        const txt = el ? el.innerText : '';
        return /[\u2693\u{1F512}\u{1F3C6}]/u.test(txt);
      }, sel);
      const isDisplayFont = (ff) => /Bahnschrift|DIN|Roboto Condensed|Arial Narrow/i.test(ff || '');

      // 1. Title: inline SVG anchor on Dock Note, zero raw OS anchor emoji
      await t.game('setState', { settings: { theme: 'light' } });
      await t.game('scene', 'title');
      t.equal(await t.page.locator('#scene-title .note h3 svg.ui-ico-anchor').count(), 1, 'Title Dock Note uses unified inline SVG anchor');
      t.equal(await hasRawEmoji('#scene-title'), false, 'Title contains zero raw OS emojis (CD-WF1-02)');

      // 2. Campaign: warm dogwood-cream paper (not #E9EEF1), inline SVG padlock on locked chapters, inline SVG trophy on champion banner
      await t.game('setState', { profile: { campaign: { champion: true, unlocked: ['ch1'], passed: {}, best: {} } } });
      await t.game('scene', 'campaign');
      const campStyle = await t.page.evaluate(() => {
        const page = document.querySelector('#scene-campaign .page');
        const h2 = document.querySelector('#scene-campaign .page-h h2');
        const cs = getComputedStyle(page);
        return { bg: cs.backgroundColor, h2Font: getComputedStyle(h2).fontFamily };
      });
      t.equal(campStyle.bg, 'rgba(237, 229, 212, 0.95)', `Campaign page uses warm Field-Guide Paper rgba(237,229,212,0.95) instead of cold #E9EEF1 (${campStyle.bg})`);
      t.expect(isDisplayFont(campStyle.h2Font), `Campaign h2 uses unified display font (${campStyle.h2Font})`);
      t.expect(await t.page.locator('#scene-campaign .lock svg.ui-ico-lock').count() >= 3, 'locked campaign chapters use inline SVG padlock');
      t.equal(await t.page.locator('#scene-campaign .banner.win svg.ui-ico-trophy').count(), 1, 'champion banner uses inline SVG trophy');
      t.equal(await hasRawEmoji('#scene-campaign'), false, 'Campaign screen contains zero raw OS emojis');
      await t.shot('02c-river-chain-field-guide');

      // 3. Map spot card & HUD: brass framing + unified display heading on #card h3
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, settings: { theme: 'light' } });
      await t.game('act', 'select', 'h-docks');
      const mapStyle = await t.page.evaluate(() => {
        const card = document.getElementById('card');
        const h3 = card.querySelector('h3');
        const hud = document.getElementById('hud');
        return {
          cardBorder: getComputedStyle(card).borderTopColor,
          h3Font: getComputedStyle(h3).fontFamily,
          hudBorderB: getComputedStyle(hud).borderBottomColor,
        };
      });
      t.equal(mapStyle.cardBorder, 'rgb(138, 106, 58)', `spot #card framed in antique brass #8A6A3A (${mapStyle.cardBorder})`);
      t.equal(mapStyle.hudBorderB, 'rgb(138, 106, 58)', `#hud framed with antique brass rail (${mapStyle.hudBorderB})`);
      t.expect(isDisplayFont(mapStyle.h3Font), `#card h3 unified onto display font (${mapStyle.h3Font})`);

      // 4. Fishing disabled Map button: inline SVG lock, zero CSS ::before raw padlock emoji
      await fishAt(t, 'h-docks');
      await castTo(t, 0.48, 0.36);
      const lockInfo = await t.page.evaluate(() => {
        const btn = document.querySelector('#fishbar .btn.leave');
        const bef = getComputedStyle(btn, '::before').content;
        const ico = btn.querySelector('.leave-lock svg.ui-ico-lock');
        const icoDisp = ico ? getComputedStyle(btn.querySelector('.leave-lock')).display : 'none';
        return { disabled: btn.disabled, before: bef, hasSvg: !!ico, icoDisp };
      });
      t.equal(lockInfo.disabled, true, 'Map button disabled during retrieve');
      t.equal(lockInfo.hasSvg, true, 'disabled Map button uses inline SVG padlock');
      t.expect(lockInfo.icoDisp !== 'none', `disabled Map button displays inline SVG padlock (${lockInfo.icoDisp})`);
      t.expect(!/🔒/.test(lockInfo.before || ''), `Map button has zero ::before raw padlock emoji (${lockInfo.before})`);

      // 5. Champion! Results: Brass-Trimmed Lodge Glass card, unified display heading, bespoke 76x76 Antique Brass Champion Cup SVG, zero raw trophy emoji
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [7, 7, 7, 7, 7]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      const resInfo = await t.page.evaluate(() => {
        const res = document.querySelector('#scene-results .page.res');
        const h2 = res.querySelector('h2');
        const cs = getComputedStyle(res);
        return {
          bg: cs.backgroundColor,
          border: cs.borderTopColor,
          h2Font: getComputedStyle(h2).fontFamily,
          cupSvg: !!res.querySelector('.trophy svg.trophy-svg'),
        };
      });
      t.equal(resInfo.bg, 'rgba(14, 34, 51, 0.9)', `Results card uses Brass-Trimmed Lodge Glass (${resInfo.bg})`);
      t.equal(resInfo.border, 'rgb(138, 106, 58)', `Results card framed in antique brass #8A6A3A (${resInfo.border})`);
      t.expect(isDisplayFont(resInfo.h2Font), `.res h2 unified onto display font (${resInfo.h2Font})`);
      t.equal(resInfo.cupSvg, true, 'Champion! renders bespoke Antique Brass Champion Cup inline SVG');
      t.equal(await hasRawEmoji('#scene-results'), false, 'Champion! results contains zero raw OS emojis');
      await t.shot('34c-champion-lodge-glass', { wait: false });
    },
  },
  {
    name: 'regional voice provenance consolidation, clean Champion! celebration, and audited Dock Notes (W1-S1-03)',
    async run(t) {
      // 1. Title credit consolidates provenance alongside plain AI-art disclosure (CD-WF0-02)
      await t.game('scene', 'title');
      const creditTxt = (await t.page.locator('#scene-title .credit').innerText()).trim();
      t.expect(/rules, purses, anglers and estimates/i.test(creditTxt), `Title credit consolidates provenance (${creditTxt})`);
      t.expect(/Species plates, title, weigh-in and dam art were generated with AI image tools\./.test(creditTxt), 'Title credit preserves plain AI-art disclosure');

      // 2. Help & Journal consolidate provenance into dedicated About Facts & Estimates cards
      await t.game('scene', 'help');
      const helpCard = t.page.locator('#scene-help .about-facts');
      t.equal(await helpCard.count(), 1, 'Help renders dedicated About Facts & Estimates card');
      const helpCardTxt = await helpCard.innerText();
      t.expect(/About Facts & Estimates/.test(helpCardTxt) && /Game estimates/i.test(helpCardTxt) && /fictional/i.test(helpCardTxt), 'Help About Facts & Estimates card consolidates facts, estimates, and fiction');

      await t.game('scene', 'journal');
      const spTabTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(!/our sources/i.test(spTabTxt), 'Journal Species tab omits "our sources" developer wording');
      await t.page.locator('[data-act="jtab"][data-v="records"]').click();
      const jRecCard = t.page.locator('#scene-journal .about-facts');
      t.equal(await jRecCard.count(), 1, 'Journal Records & rules tab renders About Facts & Estimates card');
      const jRecTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(/About Facts & Estimates/.test(jRecTxt), 'Journal About Facts & Estimates heading visible');
      t.expect(!/in our sources|our sources/i.test(jRecTxt), 'Journal Records & rules tab omits "in our sources" developer footnotes');

      // 3. Audited Dock Notes inlined in runtime bundle (29 active notes, hs-0136 retired, hs-0131 updated, hs-0140 verbatim)
      const notesInfo = await t.page.evaluate(() => {
        const d = typeof DOCK_NOTES !== 'undefined' ? DOCK_NOTES : null; // eslint-disable-line no-undef
        const list = d ? d.notes : [];
        return {
          from: d && d.from,
          count: list.length,
          has136: list.some((n) => n.id === 'hs-0136'),
          n131: list.find((n) => n.id === 'hs-0131') || null,
          n140: list.find((n) => n.id === 'hs-0140') || null,
        };
      });
      t.equal(notesInfo.count, 29, 'runtime DOCK_NOTES contains 29 audited notes');
      t.equal(notesInfo.has136, false, 'retired hs-0136 absent from runtime DOCK_NOTES (CD-WF6-02)');
      t.expect(notesInfo.n131 && !/According to Wikipedia/i.test(notesInfo.n131.q), `hs-0131 question updated per Decision 31 (${notesInfo.n131 && notesInfo.n131.q})`);
      t.equal(notesInfo.n140 && notesInfo.n140.a, 'Texas-rigged Zoom Speed Craw', 'hs-0140 wording preserved verbatim per Decision 97');
      await t.page.locator('[data-act="jtab"][data-v="notes"]').click();
      t.expect(/\/\s*29\s+Dock Notes collected/.test(await t.page.locator('#scene-journal .notes-count').innerText()), 'Journal Dock Notes counter reflects 29 audited notes');

      // 4. Active Briefing, Map cards (ramp & tailrace), Derby refusal, and Shop strip inline "(fictional ...)" and "in our sources"
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 12 });
      await t.page.locator('#scene-briefing details.facts-drawer summary').click();
      const briefTxt = await t.page.locator('#scene-briefing').innerText();
      t.expect(!/fictional/i.test(briefTxt) && !/in our sources/i.test(briefTxt), 'Ch. 1 Briefing & Lake Facts omit inline fictional / in our sources footnotes');
      await t.page.locator('#scene-briefing [data-act="launch"]').click();
      await waitFor(t, (q) => q.scene === 'map', 2000, 'Ch. 1 map');
      const wxTxt = await t.page.locator('#hud-wx').innerText();
      const wxAria = await t.page.locator('#hud-wx').getAttribute('aria-label');
      if (t.viewport === 'mobile') {
        t.expect(/\d+° wtr/.test(wxTxt) && /est\./.test(wxAria || ''), `mobile HUD keeps compact water-temp chip & est. aria-label (${wxTxt} / ${wxAria})`);
      } else {
        t.expect(/water \d+° est\./.test(wxTxt), 'HUD keeps clean est. water-temp chip');
      }
      await t.game('act', 'select', 'ramp');
      const rampTxt = await t.page.locator('#card').innerText();
      t.expect(!/fictional/i.test(rampTxt), `Ramp card omits "(fictional ramp)" (${rampTxt})`);
      await t.game('act', 'select', 'c-tail');
      const tailTxt = await t.page.locator('#card').innerText();
      t.expect(!/fictional/i.test(tailTxt) && /Generation board:/.test(tailTxt), `Tailrace card omits "(fictional)" (${tailTxt})`);

      await t.game('scene', 'shop');
      const shopTxt = await t.page.locator('#scene-shop').innerText();
      t.expect(!/fictional/i.test(shopTxt) && /razor stone/i.test(shopTxt), 'Razorstone Tackle omits "A fictional bait shop" while keeping novaculite voice');

      await quick(t, { lake: 'degray', month: 1, tier: 'derby', seed: 4 });
      const derbyRefusal = await t.game('act', 'keepInfo', { sp: 'blueCat', w: 20 });
      t.expect(!derbyRefusal.ok && !/fictional/i.test(derbyRefusal.why || ''), `Derby refusal omits "(fictional)" (${derbyRefusal.why})`);

      // 5. Free Fish Warden Results & non-champion Results omit inline "(fictional)" while keeping Dock Note on non-champion Results
      await quick(t, { mode: 'free', lake: 'hamilton', month: 5, seed: 8 });
      await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
      await t.page.locator('[data-act="finish"]').click();
      const freeResTxt = await t.page.locator('#scene-results').innerText();
      t.expect(/A wildlife officer checks your livewell/.test(freeResTxt) && !/fictional/i.test(freeResTxt) && !/our sources/i.test(freeResTxt), 'Free Fish Warden check omits inline "(fictional)" and "our sources"');
      t.equal(await t.page.locator('#scene-results .note').count(), 1, 'Free Fish Results still shows a Dock Note');

      await t.game('setState', { profile: { campaign: { unlocked: ['ch1'] } } });
      await t.game('newGame', { mode: 'campaign', chapter: 'ch1', seed: 5, start: true });
      for (const w of [4, 4, 4, 4, 4]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
      await t.page.locator('[data-act="finish"]').click();
      const ch1ResTxt = await t.page.locator('#scene-results').innerText();
      t.expect(/Payout \$/.test(ch1ResTxt) && !/fictional/i.test(ch1ResTxt), 'Tournament Results omits "(fictional purse)"');
      t.equal(await t.page.locator('#scene-results .note').count(), 1, 'Non-champion Results still renders a Dock Note');

      // 6. Champion! victory celebration omits Dock Note clutter and "(fictional purse)" (CD-WF1-02)
      await t.game('setState', { profile: { campaign: { unlocked: ['ch1', 'ch2', 'ch3', 'ch4'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch4', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [7, 7, 7, 7, 7]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      const champTxt = await t.page.locator('#scene-results').innerText();
      t.expect(/Champion!/.test(champTxt) && !/fictional/i.test(champTxt), 'Champion! omits "(fictional purse)"');
      t.equal(await t.page.locator('#scene-results .note').count(), 0, 'Champion! victory screen omits Dock Note clutter (CD-WF1-02)');
      await t.shot('34d-champion-clean', { wait: false });
    },
  },
  {
    name: 'Quit confirmation guards (active casts/catches & Day 2 briefing) and mid-event Pause Journal access (W5-S1-02)',
    async run(t) {
      // 1. Fresh Day-1 briefing with 0 casts/catches quits immediately without extra modal friction
      await t.game('newGame', { mode: 'quick', lake: 'hamilton', month: 5, tier: 'regional', seed: 61 });
      await t.page.locator('#scene-briefing [data-act="quit"]').click();
      let s = await waitFor(t, (q) => q.scene === 'title', 2000, 'fresh Day-1 quit returns directly to title');
      t.equal([s.scene, s.event, s.ui.modal], ['title', null, null], 'fresh Day-1 0-cast quit goes directly to title');

      // 2. Pause -> Journal on map and fish returns cleanly to exact prior scene via st.back
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 62 });
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause menu open on map');
      t.equal(await t.page.locator('#modal [data-act="go"][data-to="journal"]').count(), 1, 'Pause menu offers Journal button');
      await t.shot('35e-pause-with-journal');
      await t.page.locator('#modal [data-act="go"][data-to="journal"]').click();
      s = await waitFor(t, (q) => q.scene === 'journal', 2000, 'journal opened from map pause');
      t.equal(s.scene, 'journal', 'Pause -> Journal opens Journal mid-event');
      await t.page.locator('#scene-journal [data-act="back"]').click();
      s = await waitFor(t, (q) => q.scene === 'map', 2000, 'journal back restores map');
      t.equal(s.scene, 'map', 'Journal Back restores map scene');

      await fishAt(t, 'h-docks');
      await castTo(t, 0.48, 0.36);
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause menu open on fish');
      await t.page.locator('#modal [data-act="go"][data-to="journal"]').click();
      await waitFor(t, (q) => q.scene === 'journal', 2000, 'journal opened from fish pause');
      await t.page.keyboard.press('Escape');
      s = await waitFor(t, (q) => q.scene === 'fish', 2000, 'Escape from journal restores fish scene');
      t.equal([s.scene, s.fish && s.fish.spot], ['fish', 'h-docks'], 'Journal Back/Esc restores exact active fishing spot');

      // 3. Active-event Quit (after casts/catches) opens 1-tap confirm modal with Keep fishing autofocused
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause menu open after cast');
      await t.page.locator('#modal [data-act="quit"]').click();
      s = await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'quit confirm modal open');
      t.equal(s.scene, 'fish', 'active-cast Quit holds behind confirm modal instead of wiping event');
      t.expect(/Quit to title\?/.test(await t.page.locator('#modal').innerText()), 'confirm modal asks before quitting');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'closeModal', 'safe Keep fishing button is autofocused on Quit confirm');
      await t.shot('35f-quit-confirm');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      s = await waitFor(t, (q) => q.ui.modal === null, 2000, 'quit confirm dismissed');
      t.equal([s.scene, s.day.casts >= 1], ['fish', true], 'cancelling Quit preserves active event and casts');

      // Confirming Quit clears event and returns to Title
      await t.page.locator('#btn-menu').click();
      await waitFor(t, (q) => q.ui.modal === 'pause', 2000, 'pause menu re-opened');
      await t.page.locator('#modal [data-act="quit"]').click();
      await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'quit confirm re-opened');
      await t.page.locator('#modal [data-act="confirmQuit"]').click();
      s = await waitFor(t, (q) => q.scene === 'title', 2000, 'confirmed quit goes to title');
      t.equal([s.scene, s.event, s.day, s.resume], ['title', null, null, false], 'confirming Quit clears event, day, and resume');

      // 4. Day-2 Briefing Quit (E.day > 1, even with 0 casts today) requires confirmation
      await quick(t, { lake: 'hamilton', month: 9, tier: 'finale', seed: 63 });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 3.5 });
      await t.game('act', 'endDay');
      await t.game('act', 'finishAnim');
      await t.page.locator('[data-act="nextDay"]').click();
      s = await waitFor(t, (q) => q.scene === 'briefing' && q.event.day === 2, 2000, 'Day 2 briefing');
      await t.page.locator('#scene-briefing [data-act="quit"]').click();
      s = await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'Day 2 briefing quit confirm');
      t.expect(/Day 2 of 2/.test(await t.page.locator('#modal').innerText()), 'Day 2 Quit confirm warns about Day 1 standings');
      t.equal(await t.page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'closeModal', 'Keep fishing autofocused on Day 2 Quit confirm');
      await t.page.locator('#modal [data-act="closeModal"]').click();
      s = await waitFor(t, (q) => q.ui.modal === null, 2000, 'Day 2 quit cancelled');
      t.equal([s.scene, s.event.day], ['briefing', 2], 'cancelling Day 2 Quit keeps Day 2 briefing intact');
      await t.page.locator('#scene-briefing [data-act="quit"]').click();
      await waitFor(t, (q) => q.ui.modal === 'confirm', 2000, 'Day 2 quit confirm re-opened');
      await t.page.locator('#modal [data-act="confirmQuit"]').click();
      s = await waitFor(t, (q) => q.scene === 'title', 2000, 'confirmed Day 2 quit goes to title');
      t.equal([s.scene, s.event], ['title', null], 'confirmed Day 2 Quit returns to title cleanly');
    },
  },
  {
    name: 'Tackle Box sticky header & in-place pickLure, hub Escape navigation, and Ch. 3 stock modal Escape lock (W5-P-N03)',
    async run(t) {
      // 1. Quick Tournament (14 lures): Tackle Box pins sticky header + Done button and patches .on in-place preserving scrollTop and focus
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 71 });
      await fishAt(t, 'h-docks');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      await waitFor(t, (q) => q.ui.modal === 'tackle', 2000, 'tackle box open');
      const headInfo = await t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet.tackle');
        const head = sheet && sheet.querySelector('.tackle-head');
        const done = head && head.querySelector('[data-act="closeModal"]');
        const cond = head && head.querySelector('.spot-cond');
        const dr = done && done.getBoundingClientRect();
        return {
          rowCount: sheet ? sheet.querySelectorAll('.lure-row').length : 0,
          closeCount: sheet ? sheet.querySelectorAll('[data-act="closeModal"]').length : 0,
          sticky: head ? getComputedStyle(head).position : null,
          hasCond: !!cond,
          doneW: dr ? Math.round(dr.width) : 0,
          doneH: dr ? Math.round(dr.height) : 0,
        };
      });
      t.equal([headInfo.rowCount, headInfo.closeCount, headInfo.sticky, headInfo.hasCond], [14, 1, 'sticky', true], 'Tackle Box has 14 lures, 1 sticky Done button, and Spot Conditions in sticky header');
      t.expect(headInfo.doneW >= 44 && headInfo.doneH >= 44, `Tackle Box sticky Done button >= 44px (${headInfo.doneW}x${headInfo.doneH})`);

      // Scroll down to late lure ('swim'), focus a color chip, activate via Enter, and confirm scrollTop + DOM node + focus survive
      const beforePick = await t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet.tackle');
        const chip = sheet.querySelector('[data-act="pickLure"][data-id="swim"]');
        chip.scrollIntoView({ block: 'center' });
        const st0 = sheet.scrollTop;
        window.__swimChip = chip;
        chip.focus({ preventScroll: true });
        return { st0, maxScroll: sheet.scrollHeight - sheet.clientHeight };
      });
      t.expect(beforePick.st0 > 120, `Tackle Box scrolled down to late lure (scrollTop=${beforePick.st0})`);
      await t.page.keyboard.press('Enter');
      const afterPick = await t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet.tackle');
        const chip = sheet.querySelector('[data-act="pickLure"][data-id="swim"]');
        const row = sheet.querySelector('.lure-row[data-lure-id="swim"]');
        const done = sheet.querySelector('.tackle-head [data-act="closeModal"]');
        const sr = sheet.getBoundingClientRect();
        const dr = done.getBoundingClientRect();
        return {
          sameNode: chip === window.__swimChip,
          keptFocus: document.activeElement === chip,
          scrollTop: sheet.scrollTop,
          chipOn: chip.classList.contains('on'),
          chipPressed: chip.getAttribute('aria-pressed'),
          rowOn: row.classList.contains('on'),
          doneVisible: dr.top >= sr.top - 2 && dr.bottom <= sr.bottom + 2,
        };
      });
      t.equal([afterPick.sameNode, afterPick.keptFocus, afterPick.chipOn, afterPick.chipPressed, afterPick.rowOn, afterPick.doneVisible], [true, true, true, 'true', true, true], 'pickLure patches in-place preserving chip node, focus, .on state, and visible sticky Done');
      t.expect(Math.abs(afterPick.scrollTop - beforePick.st0) <= 2, `pickLure preserves Tackle Box scrollTop (${beforePick.st0} -> ${afterPick.scrollTop})`);
      await t.shot('10e-tackle-sticky-scrolled');
      await t.page.evaluate(() => { delete window.__swimChip; });
      await t.page.locator('#modal [data-act="closeModal"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'tackle box closed via sticky Done');

      // 2. Escape returns cleanly from campaign -> title, setup -> title, and shop -> campaign
      await t.game('scene', 'campaign');
      await t.page.keyboard.press('Escape');
      t.equal((await t.state()).scene, 'title', 'Escape on campaign returns to title');
      await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
      t.equal((await t.state()).scene, 'setup', 'opened quick setup');
      await t.page.keyboard.press('Escape');
      t.equal((await t.state()).scene, 'title', 'Escape on setup returns to title');
      await t.game('scene', 'shop');
      await t.page.keyboard.press('Escape');
      t.equal((await t.state()).scene, 'campaign', 'Escape on shop returns to campaign');

      // 3. Escape is blocked on Ch. 3 Striper Fund 'stock' modal until an explicit Yes/No choice is made
      await t.game('setState', { profile: { money: 4000, stocking: null, campaign: { unlocked: ['ch1', 'ch2', 'ch3'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch3', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [5, 5, 5, 5, 5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      await waitFor(t, (q) => q.ui.modal === 'stock', 3000, 'Ch. 3 stocking modal open');
      await t.page.keyboard.press('Escape');
      let s = await t.state();
      t.equal([s.ui.modal, s.profile.stocking], ['stock', null], 'Escape cannot silently dismiss Ch. 3 Striper Fund modal');
      await t.page.locator('#modal [data-act="stock"][data-v="no"]').click();
      s = await waitFor(t, (q) => q.ui.modal === null, 2000, 'explicit choice closes stocking modal');
      t.equal(s.profile.stocking, false, 'explicit Keep the money records stocking=false');
    },
  },
  {
    name: 'Settings ambienceVol/graphics/uwcam wiring and Journal Sightings Landmarks tracker (W5-S1-04)',
    async run(t) {
      // 1. defaultSettings exposes graphics='auto', uwcam=true, ambienceVol=0.55 and Settings renders #amb-vol with live aria-valuetext/output
      await t.game('act', 'clear');
      let s = await t.state();
      t.equal([s.settings.graphics, s.settings.uwcam, s.settings.ambienceVol, s.audio.ambVol], ['auto', true, 0.55, 0.55], 'defaultSettings & audio initialize graphics=auto, uwcam=true, ambienceVol=0.55');
      await t.game('scene', 'settings');
      const amb0 = await t.page.evaluate(() => {
        const el = document.getElementById('amb-vol');
        window.__ambEl = el;
        return {
          exists: !!el,
          val: el ? Number(el.value) : null,
          vt: el ? el.getAttribute('aria-valuetext') : null,
          out: document.getElementById('amb-vol-out')?.textContent || null,
        };
      });
      t.equal(amb0, { exists: true, val: 0.55, vt: '55%', out: '55%' }, 'Settings renders #amb-vol at 55% default');
      await t.shot('37b-settings-ambience');
      await t.checkLayout({ allowScrollY: true });

      // Adjust #amb-vol -> updates state, audio.ambVol, aria-valuetext, and output in-place and persists across reload
      await t.page.locator('#amb-vol').evaluate((el) => { el.value = '0.35'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      s = await t.state();
      const amb1 = await t.page.evaluate(() => ({
        sameEl: document.getElementById('amb-vol') === window.__ambEl,
        vt: document.getElementById('amb-vol')?.getAttribute('aria-valuetext'),
        out: document.getElementById('amb-vol-out')?.textContent,
      }));
      t.equal([s.settings.ambienceVol, s.audio.ambVol, amb1.sameEl, amb1.vt, amb1.out], [0.35, 0.35, true, '35%', '35%'], '#amb-vol updates state, audio.ambVol, and UI live in-place');
      await t.page.evaluate(() => { delete window.__ambEl; });
      await t.reload();
      s = await t.state();
      t.equal([s.settings.ambienceVol, s.audio.ambVol], [0.35, 0.35], 'ambienceVol persists across reload');

      // Legacy v1 save missing ambienceVol/graphics/uwcam inherits defaults losslessly
      await t.page.evaluate(() => {
        localStorage.setItem('hsg.fishing.v1', JSON.stringify({
          v: 1,
          settings: { sound: true, volume: 0.7, motion: 'auto', textScale: 1, assist: false, units: 'lb', theme: 'light' },
          profile: { money: 450 },
          resume: null,
        }));
      });
      await t.reload();
      s = await t.state();
      t.equal([s.settings.volume, s.settings.units, s.settings.ambienceVol, s.settings.graphics, s.settings.uwcam, s.profile.money], [0.7, 'lb', 0.55, 'auto', true, 450], 'legacy v1 save keeps existing prefs and inherits ambienceVol/graphics/uwcam defaults');

      // 2. Journal Sightings tab displays live 'X / 16 Landmarks visited' tracker
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 74 });
      await t.game('act', 'select', 'lm:carpenter');
      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="events"]').click();
      const sightTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(/1 \/ 16 Landmarks visited/.test(sightTxt), `Sightings tab displays live 1 / 16 Landmarks visited tracker (${sightTxt.slice(0, 120)})`);
    },
  },
  {
    name: 'unified 24x24 stroke-2 inline SVG iconography across HUD, Map, Tackle, Shop, and Alerts (W5-S2-03)',
    async run(t) {
      const checkSvgGrammar = (sel) => t.page.evaluate((s) => {
        const svgs = [...document.querySelectorAll(s)];
        return {
          count: svgs.length,
          allValid: svgs.length > 0 && svgs.every((el) =>
            el.getAttribute('viewBox') === '0 0 24 24'
            && el.getAttribute('stroke-width') === '2'
            && el.getAttribute('stroke-linecap') === 'round'
            && el.getAttribute('stroke-linejoin') === 'round'),
        };
      }, sel);

      // 1. Livewell drawer chevron (#hud-well), Scan sonar wave (#mapbar), and Visited checkmark (#card)
      await quick(t, { mode: 'campaign', chapter: 'ch1', hour: 17 * 60, weather: { sky: 'clear' } });
      t.equal(await checkSvgGrammar('#hud-well svg.ui-ico-chevron'), { count: 1, allValid: true }, '#hud-well renders unified 24x24 stroke-2 livewell chevron SVG');
      t.equal(await checkSvgGrammar('#mapbar [data-act="scan"] svg.ui-ico-sonar'), { count: 1, allValid: true }, '#mapbar Scan button renders unified 24x24 stroke-2 sonar wave SVG');
      await t.page.locator('#mapbar [data-act="scan"]').click();
      const scannedId = (await t.state()).day.lastScan.scanned[0];
      await t.game('act', 'select', scannedId);
      t.equal(await checkSvgGrammar('#card .scan-intel svg.ui-ico-sonar'), { count: 1, allValid: true }, 'spot card live sonar intel renders sonar wave SVG');
      await t.game('act', 'select', 'lm:carpenter');
      t.equal(await checkSvgGrammar('#card .lm-progress svg.ui-ico-check'), { count: 1, allValid: true }, 'visited landmark card renders checkmark SVG');

      // Spot List drawer uses inline SVG star/check/sonar with zero raw Unicode ★/✓/emojis
      await t.page.locator('#mapbar [data-act="spotList"]').click();
      await waitFor(t, (q) => q.ui.modal === 'spotlist', 2000, 'spotlist open');
      const slCheck = await t.page.evaluate(() => {
        const m = document.getElementById('modal');
        return {
          rawGlyph: /[\u2693\u{1F512}\u{1F3C6}\u2605\u2713]/u.test(m.innerText),
          hasCheck: m.querySelectorAll('svg.ui-ico-check').length >= 2,
          hasStar: m.querySelectorAll('svg.ui-ico-star').length >= 2,
          hasSonar: m.querySelectorAll('svg.ui-ico-sonar').length >= 1,
        };
      });
      t.equal(slCheck, { rawGlyph: false, hasCheck: true, hasStar: true, hasSonar: true }, 'Spot List badges and legend use unified inline SVGs with zero raw ★/✓/emojis');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // 2. Tackle Box weedless shield SVG & Check-in urgency warning triangle SVG (catchCard + livewellDrawer)
      await fishAt(t, 'c-bluff');
      await t.page.locator('#fishbar [data-act="lureMenu"]').click();
      await waitFor(t, (q) => q.ui.modal === 'tackle', 2000, 'tackle box open');
      const shieldRes = await checkSvgGrammar('#modal .lure-tag.weedless svg.ui-ico-shield');
      t.expect(shieldRes.count >= 2 && shieldRes.allValid, `Tackle Box weedless lures display unified 24x24 stroke-2 shield SVG (${JSON.stringify(shieldRes)})`);
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // Trigger check-in urgency (<= 15 min slack) and verify warning triangle in Livewell Drawer and Catch Card
      const s0 = await t.state();
      await t.game('setState', { day: { clock: s0.day.end - 12 } });
      await t.page.locator('#hud-well').click();
      await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell drawer open');
      t.equal(await checkSvgGrammar('#modal .checkin-alert svg.ui-ico-warn'), { count: 1, allValid: true }, 'Livewell Drawer check-in alert renders unified warning triangle SVG');
      await t.page.locator('#modal [data-act="closeModal"]').click();

      await hookFish(t, 'largemouth', 2.8);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'catch card open');
      t.equal(await checkSvgGrammar('#modal .checkin-alert svg.ui-ico-warn'), { count: 1, allValid: true }, 'Catch Card check-in urgency banner renders unified warning triangle SVG');
      await t.page.locator('#modal [data-act="keep"]').click();

      // 3. Shop Owned checkmark SVG (initial render and in-place purchase patch) + Journal Landmarks Visited checkmark SVG
      await t.game('setState', { profile: { money: 1000, upgrades: { whetstone: true, reel: false } } });
      await t.game('scene', 'shop');
      const shopCheck0 = await checkSvgGrammar('#scene-shop .owned svg.ui-ico-check');
      t.expect(shopCheck0.count >= 1 && shopCheck0.allValid, 'Shop Owned status renders unified checkmark SVG');
      await t.page.locator('#scene-shop [data-act="buy"][data-id="reel"]').click();
      const shopCheck1 = await checkSvgGrammar('#scene-shop .shop-row[data-shop-id="reel"] .owned svg.ui-ico-check');
      t.equal(shopCheck1, { count: 1, allValid: true }, 'Shop in-place purchase patches Owned checkmark SVG');

      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="landmarks"]').click();
      t.equal(await checkSvgGrammar('#scene-journal .badge.pace-ok svg.ui-ico-check'), { count: 1, allValid: true }, 'Journal Landmarks Visited badge renders unified checkmark SVG');
    },
  },
  {
    name: 'dual-surface Warm Paper / Brass-Trimmed Lodge Glass unification and custom cedar/brass range sliders (W5-S2-01)',
    async run(t) {
      const surfaceInfo = (sel) => t.page.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const cs = getComputedStyle(el);
        const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
        const p = m ? m[1].split(',').map((x) => parseFloat(x)) : [0, 0, 0, 0];
        return {
          bg: cs.backgroundColor,
          r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1,
          borderTop: cs.borderTopColor,
          borderBottom: cs.borderBottomColor,
          color: cs.color,
          minHeight: cs.minHeight,
        };
      }, sel);
      const isLodgeGlass = (x) => !!(x && x.r <= 20 && x.g <= 40 && x.b <= 60 && x.a >= 0.86);
      const isBrass = (col) => col === 'rgb(138, 106, 58)';

      // 1. Warm Field-Guide Paper tokens on Light mode + dark uncaught Journal silhouette filter
      await t.game('setState', { settings: { theme: 'light' } });
      await t.game('scene', 'setup');
      const paper = await surfaceInfo('#scene-setup .page');
      t.equal(paper && paper.bg, 'rgba(237, 229, 212, 0.95)', `Light page surface uses Warm Field-Guide Paper rgba(237,229,212,0.95) (${paper && paper.bg})`);

      await t.game('setState', { settings: { theme: 'dark' } });
      await t.game('scene', 'journal');
      const silFilter = await t.page.evaluate(() => {
        const cv = document.querySelector('#scene-journal .species li:not(.got) canvas');
        return cv ? getComputedStyle(cv).filter : '';
      });
      t.expect(/invert\(0\.75\)/.test(silFilter), `Dark uncaught Journal silhouettes invert cleanly for contrast (${silFilter})`);

      // 2. Settings custom cedar/brass range sliders (zero Chromium default blue) + live --range-pct fill
      await t.game('setState', { settings: { theme: 'light' } });
      await t.game('scene', 'settings');
      const sliderCheck = await t.page.evaluate(() => {
        const vol = document.getElementById('vol');
        const amb = document.getElementById('amb-vol');
        let cssText = '';
        for (const sheet of document.styleSheets) {
          try { for (const r of sheet.cssRules) cssText += r.cssText + '\n'; } catch (e) { /* ignore */ }
        }
        return {
          volApp: getComputedStyle(vol).appearance,
          ambApp: getComputedStyle(amb).appearance,
          volPct: vol.style.getPropertyValue('--range-pct').trim(),
          ambPct: amb.style.getPropertyValue('--range-pct').trim(),
          hasTrack: /::-webkit-slider-runnable-track/.test(cssText),
          hasThumb: /::-webkit-slider-thumb/.test(cssText),
        };
      });
      t.equal(sliderCheck, { volApp: 'none', ambApp: 'none', volPct: '50%', ambPct: '55%', hasTrack: true, hasThumb: true }, 'Settings range sliders use custom appearance:none cedar/brass tracks & thumbs');
      await t.page.locator('#vol').evaluate((el) => { el.value = '0.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      t.equal(await t.page.evaluate(() => document.getElementById('vol').style.getPropertyValue('--range-pct').trim()), '80%', 'Volume drag updates --range-pct fill live');
      await t.shot('37c-settings-cedar-sliders');

      // 3. Brass-Trimmed Lodge Glass across #hud, #mapbar buttons, #card, #status, #toast, #fishbar, and Livewell Drawer in Light mode
      await quick(t, { mode: 'campaign', chapter: 'ch1', hour: 17 * 60, weather: { sky: 'clear' }, settings: { theme: 'light' } });
      await t.game('act', 'select', 'c-bluff');
      await t.page.locator('#mapbar [data-act="scan"]').click();
      const hudS = await surfaceInfo('#hud');
      const mbBtnS = await surfaceInfo('#mapbar [data-act="spotList"]');
      const cardS = await surfaceInfo('#card');
      const statusS = await surfaceInfo('#status');
      const toastS = await surfaceInfo('#toast');
      t.expect(isLodgeGlass(hudS) && isBrass(hudS.borderBottom), `#hud uses Brass-Trimmed Lodge Glass (${JSON.stringify(hudS)})`);
      t.expect(isLodgeGlass(mbBtnS) && isBrass(mbBtnS.borderTop), `#mapbar buttons use Brass-Trimmed Lodge Glass (${JSON.stringify(mbBtnS)})`);
      t.expect(isLodgeGlass(cardS) && isBrass(cardS.borderTop), `#card uses Brass-Trimmed Lodge Glass instead of white slab (${JSON.stringify(cardS)})`);
      t.expect(isLodgeGlass(statusS) && isBrass(statusS.borderTop), `#status uses Brass-Trimmed Lodge Glass (${JSON.stringify(statusS)})`);
      t.expect(isLodgeGlass(toastS) && isBrass(toastS.borderTop), `#toast uses Brass-Trimmed Lodge Glass (${JSON.stringify(toastS)})`);
      await t.shot('06m-lodge-glass-map-card');

      await t.page.locator('#hud-well').click();
      await waitFor(t, (q) => q.ui.modal === 'livewell', 2000, 'livewell open');
      const lwS = await surfaceInfo('#modal .sheet.livewell');
      t.expect(isLodgeGlass(lwS) && isBrass(lwS.borderTop), `Livewell Drawer uses Brass-Trimmed Lodge Glass (${JSON.stringify(lwS)})`);
      await t.page.locator('#modal [data-act="closeModal"]').click();

      // 4. Ch. 3 Striper Fund stockModal & Results (.page.res min-height: auto) use Brass-Trimmed Lodge Glass
      await t.game('setState', { profile: { money: 4000, stocking: null, campaign: { unlocked: ['ch1', 'ch2', 'ch3'] } } });
      await t.seed(5);
      await t.game('newGame', { mode: 'campaign', chapter: 'ch3', seed: 5, start: true });
      for (let d = 0; d < 2; d++) {
        for (const w of [5, 5, 5, 5, 5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
        await t.game('act', 'endDay'); await t.game('act', 'finishAnim');
        if (d === 0) { await t.page.locator('[data-act="nextDay"]').click(); await t.game('act', 'start'); }
      }
      await t.page.locator('[data-act="finish"]').click();
      await waitFor(t, (q) => q.ui.modal === 'stock', 3000, 'stockModal open');
      const stockS = await surfaceInfo('#modal .sheet.stock');
      const resS = await surfaceInfo('#scene-results .page.res');
      t.expect(isLodgeGlass(stockS) && isBrass(stockS.borderTop), `stockModal uses Brass-Trimmed Lodge Glass (${JSON.stringify(stockS)})`);
      const resH = await t.page.evaluate(() => ({ h: Math.round(document.querySelector('#scene-results .page.res').getBoundingClientRect().height), vh: window.innerHeight }));
      t.expect(isLodgeGlass(resS) && isBrass(resS.borderTop) && (resS.minHeight === 'auto' || resS.minHeight === '0px') && resH.h < resH.vh, `.page.res uses Brass-Trimmed Lodge Glass with min-height:auto and lets pavilion breathe (${JSON.stringify({ ...resS, ...resH })})`);
      await t.shot('33b-stock-modal-lodge-glass');
      await t.page.locator('#modal [data-act="stock"][data-v="no"]').click();
    },
  },
  {
    name: 'WCAG-verified color semantics across themes and unified Strike Coral Canvas/DOM bite cue (W5-S2-02)',
    async run(t) {
      // 1. Light & Dark --primary, dark .btn.primary brass border, and dark .chip.on #2C5677 + brass
      await t.game('setState', { settings: { theme: 'light' } });
      await t.game('scene', 'title');
      const lightPrimary = await t.page.evaluate(() => {
        const b = document.querySelector('#scene-title .btn.primary');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, color: cs.color };
      });
      t.equal(lightPrimary, { bg: 'rgb(142, 54, 34)', color: 'rgb(255, 255, 255)' }, 'Light --primary locked to #8E3622 with #FFFFFF ink (7.78:1)');

      await t.game('setState', { settings: { theme: 'dark' } });
      await t.game('scene', 'title');
      const darkPrimary = await t.page.evaluate(() => {
        const b = document.querySelector('#scene-title .btn.primary');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor };
      });
      t.equal(darkPrimary, { bg: 'rgb(181, 71, 42)', color: 'rgb(255, 255, 255)', border: 'rgb(138, 106, 58)' }, 'Dark --primary locked to WCAG #B5472A + #8A6A3A brass border (never #F2A541 or #C95D3E)');

      await t.game('scene', 'settings');
      const darkChip = await t.page.evaluate(() => {
        const c = document.querySelector('#scene-settings .chip.on');
        const cs = getComputedStyle(c);
        return { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor };
      });
      t.equal(darkChip, { bg: 'rgb(44, 86, 119)', color: 'rgb(246, 243, 236)', border: 'rgb(138, 106, 58)' }, 'Dark .chip.on uses #2C5677 + #8A6A3A brass border with #F6F3EC ink (7.01:1)');

      // 2. Unified Strike Coral Canvas BITE! '!' AND #action.ph-bite in Light 3D, Dark 3D, and 2D fallback (zero Gold/Coral split)
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, settings: { theme: 'light', graphics: 'auto' } });
      await fishAt(t, 'h-docks');
      await t.game('pause');
      await castTo(t, 0.5, 0.38);
      await t.game('act', 'forceBite', 'largemouth', 3.0);
      const layLight = await t.game('act', 'layout');
      const domLightBite = await t.page.evaluate(() => {
        const b = document.getElementById('action');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, color: cs.color };
      });
      t.equal(domLightBite, { bg: 'rgb(240, 110, 91)', color: 'rgb(20, 40, 58)' }, 'Light #action.ph-bite uses WCAG Strike Coral #F06E5B + #14283A ink (5.08:1)');
      t.expect(layLight.fishHud.bite && layLight.fishHud.bite.fill === '#F06E5B' && layLight.fishHud.bite.ink === '#14283A' && layLight.fishHud.bite.stroke === '#E85D4A', `Light 3D Canvas BITE! cue unifies onto Strike Coral (${JSON.stringify(layLight.fishHud.bite)})`);
      await t.shot('11b-bite-unified-coral');

      await t.game('setState', { settings: { theme: 'dark' } });
      const layDark = await t.game('act', 'layout');
      const domDarkBite = await t.page.evaluate(() => {
        const b = document.getElementById('action');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, color: cs.color };
      });
      t.equal(domDarkBite, { bg: 'rgb(255, 123, 107)', color: 'rgb(20, 40, 58)' }, 'Dark #action.ph-bite uses WCAG Strike Coral #FF7B6B + #14283A ink (5.95:1)');
      t.expect(layDark.fishHud.bite && layDark.fishHud.bite.fill === '#FF7B6B' && layDark.fishHud.bite.ink === '#14283A' && layDark.fishHud.bite.stroke === '#E85D4A', `Dark 3D Canvas BITE! cue unifies onto Strike Coral (${JSON.stringify(layDark.fishHud.bite)})`);

      // 2D fallback parity
      await t.game('setState', { settings: { theme: 'light', graphics: '2d' } });
      const lay2d = await t.game('act', 'layout');
      t.expect(lay2d.fishHud.bite && lay2d.fishHud.bite.is3D === false && lay2d.fishHud.bite.fill === '#F06E5B' && lay2d.fishHud.bite.stroke === '#E85D4A', `2D fallback Canvas BITE! cue unifies onto Strike Coral (${JSON.stringify(lay2d.fishHud.bite)})`);
      await t.game('setState', { settings: { graphics: 'auto' } });
      await t.game('resume');
    },
  },
  {
    name: 'resting badges, decorative borders and the map compass stay off pure Alert Gold #F2A541 (W5-S2-02 follow-up)',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' }, seed: 81, settings: { theme: 'light' } });
      const GOLD = 'rgb(242, 165, 65)', OCHRE = 'rgb(216, 154, 72)';
      // computed colours of the real classes (rendered off-screen, removed again)
      const css = await t.page.evaluate(() => {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:-9999px;top:0';
        host.innerHTML = '<span class="badge r-claim">claim</span><span class="badge new r-new">New species</span><span class="badge cull-tag r-cull">cull</span>'
          + '<div class="banner r-banner">b</div><div class="endow-card r-endow">e</div><div class="brief-cards"><p class="hook-line r-hook">h</p></div>';
        document.body.appendChild(host);
        const g = (c, prop) => getComputedStyle(host.querySelector(c))[prop];
        const out = { badge: g('.r-claim', 'backgroundColor'), badgeInk: g('.r-claim', 'color'), badgeNew: g('.r-new', 'backgroundColor'), cull: g('.r-cull', 'backgroundColor'),
          banner: g('.r-banner', 'borderLeftColor'), endow: g('.r-endow', 'borderLeftColor'), hook: g('.r-hook', 'borderLeftColor') };
        host.remove();
        return out;
      });
      t.equal([css.badge, css.badgeInk, css.badgeNew], [OCHRE, 'rgb(20, 40, 58)', OCHRE], 'resting .badge (claim, Eagle, ribbons) uses muted ochre #D89A48 with #14283A ink (6.2:1), not Alert Gold');
      t.equal([css.banner, css.endow, css.hook], [OCHRE, OCHRE, OCHRE], 'decorative banner, endowment-card and briefing hook-line rails use ochre, not Alert Gold');
      t.equal(css.cull, GOLD, 'the cull-warning tag keeps Alert Gold (an active warning)');
      // the map compass arrow, read back from the canvas pixels
      const lay = await t.game('act', 'layout');
      const px = await t.page.evaluate((o) => {
        const cv = document.getElementById('cv');
        const k = cv.width / cv.getBoundingClientRect().width;
        const x = innerWidth - 34 - o.safeR, y = o.hud + 34;
        const [sx, sy] = o.portrait ? [x + 6, y] : [x, y - 6];
        const d = cv.getContext('2d').getImageData(Math.round(sx * k), Math.round(sy * k), 1, 1).data;
        return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
      }, { safeR: lay.safe.r || 0, hud: lay.hud, portrait: !!lay.portrait });
      t.equal(px, OCHRE, `map compass arrow is drawn in resting ochre (${px})`);
    },
  },
  {
    name: 'Results .page.res pavilion reveal and portrait Title angler framing with compact expandable Dock Note (W5-S3-05)',
    async run(t) {
      // 1. Title screen framing
      await t.game('setState', { settings: { theme: 'light' } });
      await t.game('scene', 'title');
      await t.waitFrames(2);
      if (t.viewport === 'mobile') {
        const pTitle = await t.page.evaluate(() => {
          const menu = document.querySelector('#scene-title .menu').getBoundingClientRect();
          const note = document.querySelector('#scene-title .title-note');
          const nr = note.getBoundingClientRect();
          const tog = note.querySelector('.note-toggle');
          const tr = tog.getBoundingClientRect();
          const bodyDisp = getComputedStyle(note.querySelector('.note-body')).display;
          return {
            menuBottom: Math.round(menu.bottom),
            noteTop: Math.round(nr.top),
            noteH: Math.round(nr.height),
            openGap: Math.round(nr.top - menu.bottom),
            expanded: note.dataset.expanded,
            bodyDisp,
            togW: Math.round(tr.width),
            togH: Math.round(tr.height),
            notesCount: Object.keys(window.__game.getState().profile.journal.notes).length,
          };
        });
        t.equal([pTitle.expanded, pTitle.bodyDisp], ['false', 'none'], 'portrait Title Dock Note starts collapsed');
        t.expect(pTitle.noteH <= 64, `collapsed portrait Dock Note stays compact single-line (${pTitle.noteH}px <= 64px)`);
        t.expect(pTitle.openGap >= 220, `portrait Title leaves wide open golden-water band for painted bass boat & angler (${pTitle.openGap}px between menu ${pTitle.menuBottom} and note ${pTitle.noteTop})`);
        t.expect(pTitle.togW >= 44 && pTitle.togH >= 44, `Dock Note Read toggle >= 44px (${pTitle.togW}x${pTitle.togH})`);
        await t.shot('01d-title-portrait-framing');

        // Tap Read -> expands in-place without burning a Dock Note; tap Hide -> collapses cleanly
        await t.page.locator('#scene-title .note-toggle').click();
        const expanded = await t.page.evaluate(() => {
          const note = document.querySelector('#scene-title .title-note');
          return {
            expanded: note.dataset.expanded,
            aria: note.querySelector('.note-toggle').getAttribute('aria-expanded'),
            bodyDisp: getComputedStyle(note.querySelector('.note-body')).display,
            h: Math.round(note.getBoundingClientRect().height),
            notesCount: Object.keys(window.__game.getState().profile.journal.notes).length,
          };
        });
        t.equal([expanded.expanded, expanded.aria, expanded.notesCount], ['true', 'true', pTitle.notesCount], 'tapping Read expands Dock Note in-place without burning notes');
        t.expect(expanded.bodyDisp !== 'none' && expanded.h > pTitle.noteH + 30, `expanded Dock Note reveals full body (${expanded.h}px > ${pTitle.noteH}px)`);
        await t.page.locator('#scene-title .note-toggle').click();
        t.equal(await t.page.locator('#scene-title .title-note').getAttribute('data-expanded'), 'false', 'tapping Hide collapses Dock Note cleanly');

        // Portrait tablet (768x1024) keeps painted angler band unobstructed
        const orig = t.page.viewportSize();
        try {
          await t.page.setViewportSize({ width: 768, height: 1024 });
          await t.waitFrames(3);
          const tabGap = await t.page.evaluate(() => {
            const m = document.querySelector('#scene-title .menu').getBoundingClientRect();
            const n = document.querySelector('#scene-title .title-note').getBoundingClientRect();
            return { gap: Math.round(n.top - m.bottom), noteH: Math.round(n.height) };
          });
          t.expect(tabGap.gap >= 260 && tabGap.noteH <= 64, `portrait tablet (768x1024) preserves open angler framing (${JSON.stringify(tabGap)})`);
          await t.shot('01e-title-tablet-portrait');
        } finally {
          await t.page.setViewportSize(orig);
          await t.waitFrames(2);
        }
      } else {
        const dTitle = await t.page.evaluate(() => {
          const note = document.querySelector('#scene-title .title-note');
          return {
            bodyDisp: getComputedStyle(note.querySelector('.note-body')).display,
            togDisp: getComputedStyle(note.querySelector('.note-toggle')).display,
          };
        });
        t.equal([dTitle.bodyDisp !== 'none', dTitle.togDisp], [true, 'none'], 'desktop wide Title displays full Dock Note without toggle chrome');
      }

      // 2. Results .page.res hugs content (min-height: auto) revealing painted dusk pavilion below
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 91 });
      await t.game('act', 'keepFish', { sp: 'largemouth', w: 3.5 });
      await t.game('act', 'endDay');
      await t.game('act', 'finishAnim');
      await t.page.locator('[data-act="finish"]').click();
      await waitFor(t, (q) => q.scene === 'results', 2000, 'results open');
      const resBox = await t.page.evaluate(() => {
        const el = document.querySelector('#scene-results .page.res');
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          minH: cs.minHeight,
          marginTop: parseFloat(cs.marginTop),
          marginBottom: parseFloat(cs.marginBottom),
          h: Math.round(r.height),
          bottom: Math.round(r.bottom),
          vh: window.innerHeight,
        };
      });
      t.expect(resBox.minH === 'auto' || resBox.minH === '0px', `.page.res overrides min-height: 100% (got ${resBox.minH})`);
      t.equal([resBox.marginTop, resBox.marginBottom], [24, 32], '.page.res applies 24px top / 32px bottom margin');
      t.expect(resBox.bottom < resBox.vh - 100, `.page.res hugs content and reveals painted dusk pavilion below (bottom=${resBox.bottom} < vh=${resBox.vh})`);
      await t.shot('31c-results-pavilion-framing');
    },
  },
  {
    name: 'portrait weigh-in scoreboard sits over the painted sky; pavilion bays, weigh-in table and spectators stay framed (W2-S2-08)',
    async run(t) {
      // Landmarks in the painted weigh-in scene (fractions of the 1280x853 painting, read off the art):
      // pavilion bay openings start at y 0.42, crowd heads at y 0.52; the near spectator pair, the weigh-in
      // table and the crowd beside it span x 0.18-0.46.
      const BAY_TOP = 0.42, CROWD_HEADS = 0.52, FRAME_X0 = 0.18, FRAME_X1 = 0.46;
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 93, settings: { motion: 'full' } });
      for (const w of [4, 3.5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('act', 'animAt', 0); // freeze wall-clock frames; the reveal advances only by stepped ticks
      await t.game('act', 'endDay');
      await waitFor(t, (q) => q.scene === 'weighin' && q.gfx.scenesReady, 8000, 'weigh-in scene with painted backdrop');
      await t.game('step', 70); // 0.55 s per reveal step: both fish on the scoreboard, standings not yet shown
      const s = await t.state();
      t.equal([s.ui.wi && s.ui.wi.step, s.ui.wi && s.ui.wi.done], [2, false], 'weigh-in reveal holds at both fish shown');
      await t.page.evaluate(() => { const el = document.getElementById('scene-weighin'); if (el) el.scrollTop = 0; });
      const lay = await t.game('act', 'layout');
      const m = await t.page.evaluate(() => {
        const b = document.querySelector('#scene-weighin .scoreboard').getBoundingClientRect();
        const a = document.querySelector('#scene-weighin .wi-actions').getBoundingClientRect();
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), actBottom: Math.round(a.bottom), vw: window.innerWidth, vh: window.innerHeight };
      });
      const bd = lay.backdrop;
      t.expect(!!bd && bd.w > 0 && bd.h > 0, `painted weigh-in backdrop drawn (${JSON.stringify(bd)})`);
      if (!bd) return;
      const at = (fx, fy) => [Math.round(bd.x + fx * bd.w), Math.round(bd.y + fy * bd.h)];
      const bayTop = at(0, BAY_TOP)[1], crowdY = at(0, CROWD_HEADS)[1];
      const x0 = at(FRAME_X0, 0)[0], x1 = at(FRAME_X1, 0)[0];
      if (t.viewport === 'mobile') {
        t.expect(m.vh > m.vw * 1.1, `mobile viewport is portrait (${m.vw}x${m.vh})`);
        t.expect(m.bottom <= bayTop, `scoreboard (2 fish) ends above the painted pavilion bays (bottom ${m.bottom} <= bay top ${bayTop})`);
        t.expect(m.actBottom < crowdY, `scoreboard and Skip leave the weigh-in crowd uncovered (actions bottom ${m.actBottom} < crowd heads ${crowdY})`);
        t.expect(x0 >= 0 && x1 <= m.vw, `near spectators, weigh-in table and crowd stay in frame (painting x ${FRAME_X0}-${FRAME_X1} -> ${x0}..${x1} px within 0..${m.vw})`);
        await t.shot('27g-portrait-weighin-framing', { wait: false });
      } else {
        // landscape keeps the centred cover fit
        t.expect(Math.abs((bd.x + bd.w / 2) - m.vw / 2) <= 1 && Math.abs((bd.y + bd.h / 2) - m.vh / 2) <= 1, `landscape weigh-in backdrop stays centred (${JSON.stringify(bd)})`);
      }
      t.log(`W2-S2-08 measured: ${JSON.stringify({ vw: m.vw, vh: m.vh, board: [m.top, m.bottom], actBottom: m.actBottom, bayTop, crowdY, frameX: [x0, x1], backdrop: bd })}`);
      await t.game('act', 'animAt', null);
      await t.game('act', 'finishAnim');
    },
  },
  {
    name: 'in-place solenoid weigh-in mograph, staged catchCard reveal, and Pavilion Results trophy staging (W5-S4-02)',
    async run(t) {
      // 1. In-place solenoid weigh-in ceremony: .scoreboard, .neon, .seg7, already-weighed .bag li, and Skip persist across ticks
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 94, settings: { motion: 'full' } });
      for (const w of [2.5, 3.25, 4.0, 2.75, 3.5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('pause');
      await t.game('act', 'endDay');

      const init = await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        const sb = root.querySelector('.scoreboard');
        const neon = sb.querySelector('.neon');
        const svg = neon.querySelector('svg.seg7');
        const sr = neon.querySelector('.sr-only');
        const path0 = svg.querySelector('path[data-seg]');
        const bag = sb.querySelector('ul.bag');
        const skip = root.querySelector('[data-act="skipWeigh"]');
        window.__w5s402 = { sb, neon, svg, sr, path0, bag, skip };
        return {
          ariaLive: neon.getAttribute('aria-live'),
          srTxt: sr.textContent,
          slots: Number(svg.dataset.slots),
          bagLen: bag.children.length,
          boardCount: root.querySelectorAll('table.board').length,
          hasSkip: !!skip,
          segTrans: getComputedStyle(path0).transitionProperty,
        };
      });
      t.equal([init.ariaLive, init.srTxt, init.slots, init.bagLen, init.boardCount, init.hasSkip], ['polite', '0-00', 5, 0, 0, true], 'weigh-in mounts .scoreboard, .neon[aria-live="polite"], fixed-slot .seg7, empty .bag, and Skip once');
      t.expect(/opacity/.test(init.segTrans), `.seg7 segments transition GPU-composited opacity (${init.segTrans})`);

      // Tick 1: first fish (2-08) appends in-place with 160ms bag-in animation without recreating shell/svg/Skip
      await t.game('step', 34);
      const t1 = await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        const r = window.__w5s402;
        const li0 = r.bag.children[0];
        const cv0 = li0 && li0.querySelector('canvas[data-fish]');
        r.li0 = li0;
        r.cv0 = cv0;
        const cs = li0 ? getComputedStyle(li0) : null;
        return {
          sameSb: root.querySelector('.scoreboard') === r.sb,
          sameNeon: root.querySelector('.neon') === r.neon,
          sameSvg: root.querySelector('svg.seg7') === r.svg,
          sameSr: root.querySelector('.neon .sr-only') === r.sr,
          samePath0: r.svg.querySelector('path[data-seg]') === r.path0,
          sameBag: root.querySelector('ul.bag') === r.bag,
          sameSkip: root.querySelector('[data-act="skipWeigh"]') === r.skip,
          srTxt: r.sr.textContent,
          bagLen: r.bag.children.length,
          li0Enter: !!(li0 && li0.classList.contains('bag-enter')),
          li0Anim: cs ? cs.animationName : null,
          li0Dur: cs ? cs.animationDuration : null,
          cv0Painted: cv0 ? cv0.dataset.painted : null,
        };
      });
      t.equal([t1.sameSb, t1.sameNeon, t1.sameSvg, t1.sameSr, t1.samePath0, t1.sameBag, t1.sameSkip], [true, true, true, true, true, true, true], 'tick 1 preserves .scoreboard, .neon, .seg7, path, .bag, and Skip DOM node identity');
      t.equal([t1.srTxt, t1.bagLen, t1.li0Enter, t1.li0Anim, t1.li0Dur, t1.cv0Painted], ['4-00', 1, true, 'bag-in', '0.16s', '1'], 'tick 1 updates .sr-only to 4-00 (heaviest fish first) and appends newly weighed .bag li with 160ms bag-in animation');

      // Ticks 2..4: bag crosses 10 lb (4.0 + 3.5 + 3.25 + 2.75 = 13-08); slot 0 lights up in-place and earlier .bag li/canvas stay untouched
      await t.game('step', 34);
      await t.game('step', 34);
      await t.game('step', 34);
      const t4 = await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        const r = window.__w5s402;
        const slot0On = [...r.svg.querySelectorAll('g[data-slot="0"] path.on')].map((p) => p.dataset.seg).sort().join('');
        return {
          sameSb: root.querySelector('.scoreboard') === r.sb,
          sameSvg: root.querySelector('svg.seg7') === r.svg,
          samePath0: r.svg.querySelector('path[data-seg]') === r.path0,
          sameLi0: r.bag.children[0] === r.li0,
          sameCv0: r.bag.children[0].querySelector('canvas[data-fish]') === r.cv0,
          sameSkip: root.querySelector('[data-act="skipWeigh"]') === r.skip,
          srTxt: r.sr.textContent,
          bagLen: r.bag.children.length,
          slot0On,
          boardCount: root.querySelectorAll('table.board').length,
        };
      });
      t.equal([t4.sameSb, t4.sameSvg, t4.samePath0, t4.sameLi0, t4.sameCv0, t4.sameSkip], [true, true, true, true, true, true], 'ticks 2..4 keep scoreboard, 7-seg SVG, fish 1 canvas, and Skip DOM identity across 4->5 char transition');
      t.equal([t4.srTxt, t4.bagLen, t4.slot0On, t4.boardCount], ['13-08', 4, 'bc', 0], 'tick 4 illuminates leading "1" (bc) in-place at 13-08 before leaderboard mounts');
      await t.shot('27f-w5-s4-02-weighin-inplace', { wait: false });

      // Ticks 5..7: fish 5 (16-00), fanfare, then leaderboard mounts once with 200ms slide-up and Results CTA
      await t.game('step', 34);
      await t.game('step', 34);
      await t.game('step', 34);
      const tDone = await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        const r = window.__w5s402;
        const board = root.querySelector('table.board');
        const cs = board ? getComputedStyle(board) : null;
        return {
          sameSb: root.querySelector('.scoreboard') === r.sb,
          sameSvg: root.querySelector('svg.seg7') === r.svg,
          sameLi0: r.bag.children[0] === r.li0,
          srTxt: r.sr.textContent,
          bagLen: r.bag.children.length,
          boardEnter: !!(board && board.classList.contains('board-enter')),
          boardAnim: cs ? cs.animationName : null,
          boardDur: cs ? cs.animationDuration : null,
          hasFinish: !!root.querySelector('[data-act="finish"]'),
        };
      });
      t.equal([tDone.sameSb, tDone.sameSvg, tDone.sameLi0, tDone.srTxt, tDone.bagLen, tDone.boardEnter, tDone.boardAnim, tDone.boardDur, tDone.hasFinish], [true, true, true, '16-00', 5, true, 'wi-board-in', '0.2s', true], 'ceremony mounts leaderboard once with 200ms wi-board-in slide-up while keeping scoreboard & bag nodes intact');

      // 2. Instant Skip resolves in-place with zero entrance delay on remaining fish/board
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 95, settings: { motion: 'full' } });
      for (const w of [2.5, 3.25, 4.0, 2.75, 3.5]) await t.game('act', 'keepFish', { sp: 'largemouth', w });
      await t.game('pause');
      await t.game('act', 'endDay');
      await t.game('step', 34);
      await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        window.__w5s402Skip = { sb: root.querySelector('.scoreboard'), svg: root.querySelector('svg.seg7'), li0: root.querySelector('ul.bag li') };
      });
      await t.page.locator('#scene-weighin [data-act="skipWeigh"]').click();
      const skipRes = await t.page.evaluate(() => {
        const root = document.getElementById('scene-weighin');
        const r = window.__w5s402Skip;
        const bag = root.querySelector('ul.bag');
        const board = root.querySelector('table.board');
        return {
          sameSb: root.querySelector('.scoreboard') === r.sb,
          sameSvg: root.querySelector('svg.seg7') === r.svg,
          sameLi0: bag.children[0] === r.li0,
          bagLen: bag.children.length,
          li4Enter: bag.children[4].classList.contains('bag-enter'),
          boardEnter: board ? board.classList.contains('board-enter') : null,
          srTxt: root.querySelector('.neon .sr-only').textContent,
          wiDone: window.__game.getState().ui.wi.done,
          hasFinish: !!root.querySelector('[data-act="finish"]'),
        };
      });
      t.equal(skipRes, { sameSb: true, sameSvg: true, sameLi0: true, bagLen: 5, li4Enter: false, boardEnter: false, srTxt: '16-00', wiDone: true, hasFinish: true }, 'Skip resolves weigh-in instantaneously in-place without rebuilding DOM or animating skipped items');
      await t.game('resume');

      // 3. Staged catchCard reveal (0/70/130ms, Check-In Urgency immediate, Keep/Release clickable at 0ms)
      await quick(t, { lake: 'hamilton', month: 5, tier: 'regional', seed: 96, settings: { motion: 'full' } });
      await t.game('act', 'runTo', 'h-garvan'); await t.game('act', 'finishAnim');
      const sMap = await t.state();
      await t.game('setState', { day: { clock: sMap.day.end - sMap.derived.runHome - 12 } });
      await fishAt(t, 'h-garvan');
      await hookFish(t, 'largemouth', 4.5);
      await t.game('act', 'land');
      await waitFor(t, (q) => q.ui.modal === 'catch', 3000, 'staged catchCard open');
      const catchInfo = await t.page.evaluate(() => {
        const sheet = document.querySelector('#modal .sheet.catch');
        const hero = sheet.querySelector('.catch-hero.reveal-s1');
        const wt = sheet.querySelector('.weight.reveal-s2');
        const rib = sheet.querySelector('.ribbons.reveal-s3');
        const alertEl = sheet.querySelector('.checkin-alert');
        const keep = sheet.querySelector('[data-act="keep"]');
        const rel = sheet.querySelector('[data-act="release"]');
        return {
          heroAnim: hero ? getComputedStyle(hero).animationName : null,
          heroDelay: hero ? getComputedStyle(hero).animationDelay : null,
          wtAnim: wt ? getComputedStyle(wt).animationName : null,
          wtDelay: wt ? getComputedStyle(wt).animationDelay : null,
          wtTab: wt ? getComputedStyle(wt).fontVariantNumeric : null,
          ribAnim: rib ? getComputedStyle(rib).animationName : null,
          ribDelay: rib ? getComputedStyle(rib).animationDelay : null,
          alertAnim: alertEl ? getComputedStyle(alertEl).animationName : null,
          keepEnabled: !!(keep && !keep.disabled),
          relEnabled: !!(rel && !rel.disabled),
        };
      });
      t.equal(catchInfo, {
        heroAnim: 'catch-specimen',
        heroDelay: '0s',
        wtAnim: 'catch-rise',
        wtDelay: '0.07s',
        wtTab: 'tabular-nums',
        ribAnim: 'catch-rise',
        ribDelay: '0.13s',
        alertAnim: 'none',
        keepEnabled: true,
        relEnabled: true,
      }, 'catchCard applies non-blocking 0/70/130ms reveal classes, immediate Check-In Urgency banner, and 0ms clickable Keep/Release');
      await t.page.locator('#modal [data-act="keep"]').click();
      await waitFor(t, (q) => q.ui.modal === null, 2000, 'Keep actionable immediately at 0ms');

      // 4. Staged Pavilion Results card + Champion! brass SVG trophy sheen + reduced-motion zero running animations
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
      const resStage = await t.page.evaluate(() => {
        const card = document.querySelector('#scene-results .page.res.res-enter');
        const s1 = card.querySelector('.res-s1');
        const s2 = card.querySelector('.res-s2');
        const cup = card.querySelector('.trophy.res-trophy svg.trophy-svg');
        const sheen = getComputedStyle(card.querySelector('.trophy.res-trophy'), '::after');
        const actBtn = card.querySelector('.res-actions .btn');
        return {
          cardAnim: getComputedStyle(card).animationName,
          cardDur: getComputedStyle(card).animationDuration,
          s1Delay: getComputedStyle(s1).animationDelay,
          s1Tab: getComputedStyle(s1).fontVariantNumeric,
          s2Delay: getComputedStyle(s2).animationDelay,
          cupAnim: getComputedStyle(cup).animationName,
          cupDelay: getComputedStyle(cup).animationDelay,
          sheenAnim: sheen.animationName,
          sheenIter: sheen.animationIterationCount,
          actEnabled: !!(actBtn && !actBtn.disabled),
        };
      });
      t.equal(resStage, {
        cardAnim: 'res-card-in',
        cardDur: '0.24s',
        s1Delay: '0.07s',
        s1Tab: 'tabular-nums',
        s2Delay: '0.13s',
        cupAnim: 'cup-sheen',
        cupDelay: '0.06s',
        sheenAnim: 'trophy-sheen',
        sheenIter: '1',
        actEnabled: true,
      }, 'Champion! Pavilion Results stages card, payout, banner, and one-shot brass SVG trophy sheen while keeping CTAs actionable');
      await t.page.waitForFunction(() => document.getElementById('scene-results').getAnimations({ subtree: true }).every((a) => a.playState === 'finished'), null, { timeout: 2000 });
      await t.shot('34d-w5-s4-02-champion-staged', { wait: false });

      // Reduced motion suppresses all ceremony animations (runningCssAnimations === 0)
      await t.game('setState', { settings: { motion: 'reduced' } });
      const redRes = await t.page.evaluate(() => ({
        cardAnim: getComputedStyle(document.querySelector('#scene-results .page.res')).animationName,
        cupAnim: getComputedStyle(document.querySelector('#scene-results .trophy-svg')).animationName,
        sheenAnim: getComputedStyle(document.querySelector('#scene-results .trophy.res-trophy'), '::after').animationName,
        running: document.getAnimations().filter((a) => a.playState === 'running').length,
      }));
      t.equal(redRes, { cardAnim: 'none', cupAnim: 'none', sheenAnim: 'none', running: 0 }, 'reduced motion disables all Results/trophy animations (runningCssAnimations === 0)');
      await t.game('setState', { settings: { motion: 'auto' } });
    },
  },
  {
    name: 'quick tournament setup exposes finale and derby tiers (W1-S2-12)',
    async run(t) {
      await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
      t.equal((await t.state()).scene, 'setup', 'setup scene');
      const chips = await t.page.evaluate(() => [...document.querySelectorAll('#scene-setup [data-act="pick"][data-k="tier"]')].map((b) => ({
        v: b.dataset.v,
        name: b.querySelector('b')?.textContent || '',
        sub: b.querySelector('small')?.textContent || '',
      })));
      t.equal(chips.map((c) => c.v), ['club', 'regional', 'finale', 'championship', 'derby'], 'all 5 tournament tiers appear in Quick Setup');
      t.equal(chips.find((c) => c.v === 'finale'), { v: 'finale', name: 'Regional finale', sub: '2 days, 40 boats' }, 'finale chip displays 2-day format sublabel');
      t.equal(chips.find((c) => c.v === 'derby'), { v: 'derby', name: 'Big-fish derby', sub: '1 fish, 30 boats' }, 'derby chip displays 1-fish format sublabel');
      await t.checkLayout({ allowScrollY: true });

      // Launch a 2-Day Finale on an arbitrary lake/month (Lake Ouachita, July)
      await t.page.locator('#scene-setup [data-act="pick"][data-k="lake"][data-v="ouachita"]').click();
      await t.page.locator('#scene-setup [data-act="pick"][data-k="month"][data-v="7"]').click();
      await t.page.locator('#scene-setup [data-act="pick"][data-k="tier"][data-v="finale"]').click();
      await t.shot('03b-w1-s2-12-setup-tiers');
      await t.page.locator('[data-act="startSetup"]').click();
      let s = await t.state();
      t.equal([s.scene, s.event.lake, s.event.month, s.event.tier, s.event.days, s.event.field.length], ['briefing', 'ouachita', 7, 'finale', 2, 39], 'finale launches 2-day 40-boat Quick Tournament on chosen lake/month');
      t.expect(/Day 1 of 2/.test(await t.page.locator('#scene-briefing').innerText()), 'finale briefing confirms Day 1 of 2');

      // Launch a Big-Fish Derby on an arbitrary lake/month (Lake Hamilton, November)
      await t.game('scene', 'title');
      await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
      await t.page.locator('#scene-setup [data-act="pick"][data-k="lake"][data-v="hamilton"]').click();
      await t.page.locator('#scene-setup [data-act="pick"][data-k="month"][data-v="11"]').click();
      await t.page.locator('#scene-setup [data-act="pick"][data-k="tier"][data-v="derby"]').click();
      await t.page.locator('[data-act="startSetup"]').click();
      s = await t.state();
      t.equal([s.scene, s.event.lake, s.event.month, s.event.tier, s.event.days, s.event.field.length], ['briefing', 'hamilton', 11, 'derby', 1, 29], 'derby launches 1-fish 30-boat Quick Tournament on chosen lake/month');
      t.expect(/One fish wins/i.test(await t.page.locator('#scene-briefing').innerText()), 'derby briefing confirms one-fish-wins format');
      await t.page.locator('[data-act="launch"]').click();
      s = await t.state();
      t.equal([s.scene, s.derived.limits.derby, s.derived.limits.limit], ['map', true, 1], 'derby rules active on launched map');
    },
  },
  {
    name: 'Dark Journal: uncaught species silhouettes measured on screen read >= 2.4:1 against their row, where the light-mode filter gives ~1.2:1 (W5-P-N05)',
    viewports: ['desktop'],
    async run(t) {
      await assetsReady(t);
      await fishPlatesReady(t);
      await t.game('setState', { settings: { theme: 'dark' } });
      await t.game('scene', 'journal');
      // Screenshot one uncaught silhouette as composited (CSS filter applied), and take its shape from the canvas's
      // own unfiltered alpha. Silhouette = opaque canvas pixels, row = transparent ones, both eroded 2 px off the edge.
      const measure = async (inlineFilter) => {
        const rect = await t.page.evaluate((f) => {
          const cvs = [...document.querySelectorAll('#scene-journal .species li:not(.got) canvas')];
          const opaque = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] >= 250) n++; return n; };
          const cv = cvs.find((c) => opaque(c) > 300);
          if (!cv) return null;
          cvs.forEach((c) => { c.style.filter = ''; });
          cv.style.filter = f || '';
          cv.id = 'w5pn05-sil';
          cv.scrollIntoView({ block: 'center' });
          const r = cv.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height, fish: cv.dataset.fish, filter: getComputedStyle(cv).filter };
        }, inlineFilter);
        if (!rect) return null;
        await t.waitFrames(2);
        const png = await t.page.screenshot({ clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h } });
        const m = await t.page.evaluate(async (b64) => {
          const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const bmp = await createImageBitmap(new Blob([u8], { type: 'image/png' }));
          const W = bmp.width, H = bmp.height;
          const a = document.createElement('canvas'); a.width = W; a.height = H; const ax = a.getContext('2d'); ax.drawImage(bmp, 0, 0);
          const shot = ax.getImageData(0, 0, W, H).data;
          const b = document.createElement('canvas'); b.width = W; b.height = H; const bx = b.getContext('2d'); bx.drawImage(document.getElementById('w5pn05-sil'), 0, 0, W, H);
          const al = bx.getImageData(0, 0, W, H).data;
          const A = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : al[(y * W + x) * 4 + 3]);
          const all = (x, y, ok) => { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (!ok(A(x + dx, y + dy))) return false; return true; };
          const fg = [0, 0, 0], bg = [0, 0, 0]; let nf = 0, nb = 0;
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 4;
            if (all(x, y, (v) => v >= 250)) { fg[0] += shot[o]; fg[1] += shot[o + 1]; fg[2] += shot[o + 2]; nf++; }
            else if (all(x, y, (v) => v === 0)) { bg[0] += shot[o]; bg[1] += shot[o + 1]; bg[2] += shot[o + 2]; nb++; }
          }
          const mean = (c, n) => c.map((v) => Math.round(v / Math.max(1, n)));
          const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
          const F = mean(fg, nf), B = mean(bg, nb);
          const l1 = lum(F), l2 = lum(B);
          return { nf, nb, sil: F, row: B, ratio: Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100 };
        }, png.toString('base64'));
        return { ...rect, ...m };
      };
      let dark = null;
      for (let i = 0; i < 40 && !(dark && dark.nf > 150 && dark.nb > 150); i++) { dark = await measure(''); if (!(dark && dark.nf > 150)) await t.waitFrames(3); }
      t.expect(!!dark && dark.nf > 150 && dark.nb > 150, `an uncaught silhouette and its row were both measured (${JSON.stringify(dark)})`);
      t.expect(/invert\(0\.75\)/.test(dark.filter), `the dark stylesheet filter applies (${dark.filter})`);
      t.expect(dark.ratio >= 2.4, `Dark: uncaught silhouette reads ${dark.ratio}:1 against its row (sil ${dark.sil}, row ${dark.row})`);
      // control: the light-mode filter on the same dark row collapses (so the measurement can see the failure)
      const legacy = await measure('brightness(0) opacity(0.35)');
      t.expect(!!legacy && legacy.ratio < 1.5, `control: the light-mode filter on the dark row reads only ${legacy && legacy.ratio}:1`);
      t.expect(dark.ratio >= legacy.ratio * 1.8, `Dark filter at least 1.8x the light-mode filter's contrast (${dark.ratio} vs ${legacy.ratio})`);
      t.log(`dark ${dark.fish}: ${dark.ratio}:1 (sil ${dark.sil}, row ${dark.row}, ${dark.nf}/${dark.nb} px); light-mode filter on dark row ${legacy.ratio}:1`);
      await t.page.evaluate(() => { const c = document.getElementById('w5pn05-sil'); if (c) { c.style.filter = ''; c.removeAttribute('id'); } });
      await t.shot('35e-w5-p-n05-dark-journal');
    },
  },
  {
    name: 'Quick Setup tier sublabels lead with the format each tier actually launches, and the 5 chips fit 320/360/390 px at 100-130% text (W5-S1-05)',
    async run(t) {
      // Every sublabel leads with a format word (pairs/evening, N day(s), 1 fish) that must match what the tier really
      // launches: days, boats (field + you), derby rules, evening start. Read from the launched game, not from TIERS.
      const openSetup = async () => {
        await t.game('scene', 'title');
        await t.page.locator('[data-act="setup"][data-mode="quick"]').click();
        await waitFor(t, (s) => s.scene === 'setup', 8000, 'setup scene');
      };
      await openSetup();
      const chips = await t.page.evaluate(() => [...document.querySelectorAll('#scene-setup [data-act="pick"][data-k="tier"]')].map((b) => ({ v: b.dataset.v, sub: b.querySelector('small')?.textContent || '' })));
      t.equal(chips.map((c) => c.v), ['club', 'regional', 'finale', 'championship', 'derby'], 'all 5 locked tiers (WF-1 CONTRACT §2)');
      for (const c of chips) {
        await openSetup();
        await t.page.locator(`#scene-setup [data-act="pick"][data-k="tier"][data-v="${c.v}"]`).click();
        await t.page.locator('[data-act="startSetup"]').click();
        await waitFor(t, (s) => s.scene === 'briefing', 8000, `${c.v} briefing`);
        const ev = (await t.state()).event;
        const brief = await t.page.locator('#scene-briefing').innerText();
        await t.page.locator('[data-act="launch"]').click();
        const s = await waitFor(t, (st) => st.scene === 'map', 8000, `${c.v} map`);
        const boats = ev.field.length + 1;
        const lead = c.sub.split(',')[0].trim();
        if (c.v === 'club') {
          t.equal(c.sub, 'pairs, evening', 'club sublabel (work order, character for character)');
          t.expect(s.day.clock >= 16 * 60 && /partner|pairs|team/i.test(brief), `club launches an evening pairs event (start ${s.day.clock} min, briefing names partner/pairs/team)`);
          t.equal(ev.days || 1, 1, 'club is 1 day');
        } else if (c.v === 'derby') {
          t.equal(lead, '1 fish', `derby sublabel leads with its 1-fish format (${c.sub})`);
          t.equal([s.derived.limits.derby, s.derived.limits.limit], [true, 1], 'derby launches 1-fish derby rules');
          t.expect(c.sub.endsWith(`${boats} boats`), `derby sublabel boats ${c.sub} = launched field ${boats}`);
        } else {
          const days = ev.days || 1;
          t.equal(lead, days === 1 ? '1 day' : `${days} days`, `${c.v} sublabel leads with its launched length (${c.sub}; launched ${days} day(s))`);
          t.expect(c.sub.endsWith(`${boats} boats`), `${c.v} sublabel boats ${c.sub} = launched field ${boats}`);
          t.equal(s.derived.limits.derby, false, `${c.v} is a 5-bass limit event, not a derby`);
        }
      }

      // Fit: each tier chip shows its whole label (no clipped text), is >= 44x44 and sits inside the viewport, with
      // no page overflow, at the narrow sizes the WF-5 CONTRACT budgets (#btn-help itself is W5-S3-08's, a38394c).
      const orig = t.page.viewportSize();
      const sizes = t.viewport === 'mobile'
        ? [[320, 568, 1], [360, 740, 1.15], [390, 844, 1.3], [390, 844, 1]]
        : [[1280, 800, 1], [1280, 800, 1.3]];
      try {
        for (const [w, h, ts] of sizes) {
          await t.page.setViewportSize({ width: w, height: h });
          await t.game('setState', { settings: { textScale: ts } });
          await openSetup();
          await t.waitFrames(3);
          const m = await t.page.evaluate(() => {
            const vw = document.documentElement.clientWidth;
            const out = [...document.querySelectorAll('#scene-setup [data-act="pick"][data-k="tier"]')].map((b) => {
              const r = b.getBoundingClientRect();
              const clip = [b, ...b.querySelectorAll('b, small')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible');
              const kids = [...b.querySelectorAll('b, small')].map((e) => e.getBoundingClientRect());
              const spill = kids.some((k) => k.left < r.left - 1 || k.right > r.right + 1 || k.top < r.top - 1 || k.bottom > r.bottom + 1);
              return { v: b.dataset.v, w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right), clip, spill };
            });
            return { vw, pageScrollW: document.documentElement.scrollWidth, chips: out };
          });
          const bad = m.chips.filter((c) => c.w < 44 || c.h < 44 || c.left < 0 || c.right > m.vw + 1 || c.clip || c.spill);
          t.equal(bad, [], `${w}x${h} @ ${Math.round(ts * 100)}%: 5 tier chips >= 44x44, inside ${m.vw}px, whole labels (${JSON.stringify(m.chips.map((c) => [c.v, c.w, c.h]))})`);
          t.expect(m.pageScrollW <= m.vw + 1, `${w}x${h} @ ${Math.round(ts * 100)}%: no horizontal page overflow (${m.pageScrollW}/${m.vw})`);
          t.log(`${w}x${h} @ ${Math.round(ts * 100)}%: ${m.chips.map((c) => `${c.v} ${c.w}x${c.h}`).join(', ')}; page ${m.pageScrollW}/${m.vw}`);
          if (w === 320) {
            await t.page.evaluate(() => document.querySelector('#scene-setup [data-k="tier"]').closest('fieldset').scrollIntoView({ block: 'center' }));
            await t.shot('03c-w5-s1-05-setup-tiers-320');
          }
        }
      } finally {
        await t.page.setViewportSize(orig);
        await t.game('setState', { settings: { textScale: 1 } });
      }
    },
  },
  {
    name: 'shop bank and Buy prices use tabular numerals (measured digit advances), display shop heading, serif Dock Note kept (W5-S2-04)',
    async run(t) {
      // #card h3 and .res h2 on --font-display, .bag li b and .res .big on tabular-nums are already guarded by the
      // W2-S2-01 and W5-S4-02 tests. This adds .money and .shop-row .btn (WF-5 CONTRACT, Tabular Numerals) and
      // measures the digits: an absolutely placed probe inside each element inherits its live cascade, and every digit
      // string of the same length must advance the same width. Also logs the proportional-nums spread of that font.
      const digitProbe = (sel) => t.page.evaluate((q) => [...document.querySelectorAll(q)].map((el) => {
        const w = (txt, fvn) => {
          const p = document.createElement('span');
          p.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;visibility:hidden;display:inline-block;' + (fvn ? `font-variant-numeric:${fvn};` : '');
          p.textContent = txt;
          el.appendChild(p);
          const width = p.getBoundingClientRect().width;
          p.remove();
          return width;
        };
        const runs = ['1111111111', '0000000000', '8888888888', '4444444444'];
        const live = runs.map((r) => w(r));
        const prop = runs.map((r) => w(r, 'proportional-nums'));
        const spread = (a) => Math.round((Math.max(...a) - Math.min(...a)) * 100) / 100;
        return { text: el.textContent.trim(), fvn: getComputedStyle(el).fontVariantNumeric, font: getComputedStyle(el).fontFamily.split(',')[0], spread: spread(live), propSpread: spread(prop) };
      }), sel);

      await t.game('setState', { profile: { money: 1200, upgrades: { whetstone: false, reel: false } } });
      await t.game('scene', 'shop');
      await waitFor(t, (s) => s.scene === 'shop', 4000, 'shop scene');
      const check = async (label) => {
        const money = await digitProbe('#scene-shop .page-h .money');
        const buys = await digitProbe('#scene-shop .shop-row .btn[data-act="buy"]');
        t.equal(money.length, 1, `${label}: one bank readout in the shop header`);
        t.expect(buys.length >= 4, `${label}: shop lists Buy price buttons (${buys.length})`);
        const bad = [...money, ...buys].filter((m) => !/tabular-nums/.test(m.fvn) || m.spread > 0.5);
        t.equal(bad, [], `${label}: .money and every .shop-row Buy button set tabular-nums and 10-digit runs of 1/0/8/4 advance within 0.5 px`);
        t.log(`${label}: .money "${money[0]?.text}" ${money[0]?.font} spread ${money[0]?.spread}px (proportional ${money[0]?.propSpread}px); Buy ${buys[0]?.font} max spread ${Math.max(...buys.map((b) => b.spread))}px (proportional ${Math.max(...buys.map((b) => b.propSpread))}px)`);
      };
      await check('shop open');
      // In-place buy patch (a11y test 5) swaps .money text and re-labels Buy buttons; numerals must stay tabular.
      await t.page.locator('#scene-shop [data-act="buy"][data-id="whetstone"]').click();
      const s = await waitFor(t, (q) => q.profile.upgrades.whetstone === true, 4000, 'whetstone bought');
      t.expect(s.profile.money < 1200, `buy spent the bank (${s.profile.money})`);
      await check('after buy');

      const heads = await t.page.evaluate(() => ({ shopH2: getComputedStyle(document.querySelector('#scene-shop .page-h h2')).fontFamily }));
      t.expect(/Bahnschrift|DIN|Roboto Condensed|Arial Narrow/i.test(heads.shopH2), `shop .page-h h2 on --font-display (${heads.shopH2})`);
      await t.shot('36-w5-s2-04-shop-tabular');

      // --font-serif stays the heritage accent on Dock Notes (CD-WF5-08 forbids banning it there).
      await t.game('scene', 'title');
      const note = await t.page.evaluate(() => { const n = document.querySelector('#scene-title .note'); return n ? getComputedStyle(n).fontFamily : null; });
      t.expect(/Palatino|Book Antiqua|Georgia/i.test(note || ''), `title Dock Note keeps the --font-serif heritage accent (${note})`);
    },
  },
  {
    name: 'caught Journal species open an in-place Naturalist Field Note built from data.js facts (W5-S5-05)',
    async run(t) {
      await quick(t, { mode: 'free', lake: 'hamilton', month: 5, hour: 9 * 60, seed: 62 });
      await t.game('setState', { profile: { journal: { species: {
        largemouth: { n: 3, best: 4.2, lakes: ['hamilton', 'ouachita'] },
        striper: { n: 1, best: 12.5, lakes: ['ouachita'] },
      } } } });
      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="species"]').click();
      const read = (id) => t.page.evaluate((sid) => {
        const li = document.querySelector(`#scene-journal .species li[data-sp="${sid}"]`);
        const btn = li && li.querySelector('button.sp-card');
        const panel = li && li.querySelector('.field-note');
        const pr = panel ? panel.getBoundingClientRect() : null;
        return {
          tag: btn ? btn.tagName : null,
          expanded: btn ? btn.getAttribute('aria-expanded') : null,
          controls: btn ? btn.getAttribute('aria-controls') : null,
          panelId: panel ? panel.id : null,
          panelRole: panel ? panel.getAttribute('role') : null,
          panelShown: !!pr && pr.height > 40 && !panel.hidden,
          panelText: panel && !panel.hidden ? [...panel.querySelectorAll('dl > div')].map((d) => `${d.querySelector('dt').textContent} ${d.querySelector('dd').textContent}`).concat([...panel.querySelectorAll('.sm')].map((x) => x.textContent)).join(' | ') : '',
          btnH: btn ? Math.round(btn.getBoundingClientRect().height) : 0,
          focused: !!btn && document.activeElement === btn,
          marked: !!li && li.dataset.w5s505 === '1',
        };
      }, id);

      // Uncaught species stay non-interactive '???' cards with data breadcrumbs; caught ones are real buttons.
      const census = await t.page.evaluate(() => {
        const lis = [...document.querySelectorAll('#scene-journal .species li')];
        return {
          total: lis.length,
          caughtButtons: lis.filter((li) => li.querySelector('button.sp-card[data-act="fieldNote"]')).length,
          uncaughtButtons: lis.filter((li) => !li.classList.contains('got') && li.querySelector('button')).length,
          uncaughtMystery: lis.filter((li) => !li.classList.contains('got') && /\?\?\?/.test(li.innerText)).length,
        };
      });
      t.equal(census.caughtButtons, 2, 'both caught species render as Field Note buttons');
      t.equal(census.uncaughtButtons, 0, 'uncaught species cards carry no button');
      t.equal(census.uncaughtMystery, census.total - 2, 'every uncaught species keeps its ??? title');

      let m = await read('largemouth');
      t.equal([m.tag, m.expanded, m.controls, m.panelId, m.panelRole, m.panelShown], ['BUTTON', 'false', 'fn-largemouth', 'fn-largemouth', 'region', false], 'closed card: button with aria-expanded=false controls its hidden field-note region');
      t.expect(m.btnH >= 44, `caught card button is a >=44px target (${m.btnH}px)`);

      // Click opens it in place: same <li> node, focus stays on the button, Field-Guide Page Brush cue.
      await t.page.evaluate(() => { document.querySelector('#scene-journal .species li[data-sp="largemouth"]').dataset.w5s505 = '1'; });
      const brush0 = ((await t.state()).audio.uiCueCounts || {}).uiBrush || 0;
      await t.page.locator('#scene-journal .species li[data-sp="largemouth"] button.sp-card').click();
      m = await read('largemouth');
      t.equal([m.expanded, m.panelShown, m.marked, m.focused], ['true', true, true, true], 'click opens the Field Note in place (same node, focus kept on the card)');
      t.expect(/Your log 3 caught/.test(m.panelText), `Field Note shows the player's own log (${m.panelText})`);
      t.expect(/Found in Lake Catherine, Lake Hamilton, Lake Ouachita, DeGray Lake/.test(m.panelText), `Found in lists every lake ABUNDANCE documents for largemouth (${m.panelText})`);
      t.expect(/Where to look .*ft across the year/.test(m.panelText), `habitat and depth come from HABITAT (${m.panelText})`);
      t.expect(/Season spawns ~62–70°F/.test(m.panelText), `season comes from SPECIES.spawn (${m.panelText})`);
      t.expect(/Daily limit Counts toward 10 black bass/.test(m.panelText) && !/smallmouth/.test(m.panelText), `largemouth limit row from the statewide limits (${m.panelText})`);
      t.expect(/Arkansas record 16 lb 4 oz .*Mallard Lake/.test(m.panelText), `state record row from STATE_RECORDS (${m.panelText})`);
      t.expect(/game estimates/.test(m.panelText), 'Field Note labels the habitat model as game estimates');
      const s = await t.state();
      t.expect(((s.audio.uiCueCounts || {}).uiBrush || 0) > brush0, `opening a Field Note plays the Field-Guide Page Brush (uiBrush ${brush0} -> ${(s.audio.uiCueCounts || {}).uiBrush})`);
      await t.checkLayout({ allowScrollY: true });
      await t.shot('35c-w5-s5-05-journal-field-note');

      // Keyboard: Enter opens the striper note, Space closes it; no limit row for a non-limited species.
      await t.page.locator('#scene-journal .species li[data-sp="striper"] button.sp-card').focus();
      await t.page.keyboard.press('Enter');
      m = await read('striper');
      t.equal([m.expanded, m.panelShown, m.focused], ['true', true, true], 'Enter opens the striper Field Note');
      t.expect(/Arkansas record 64 lb 8 oz/.test(m.panelText) && !/Daily limit/.test(m.panelText), `striper shows its record and no bass/crappie limit row (${m.panelText})`);
      await t.page.keyboard.press(' ');
      m = await read('striper');
      t.equal([m.expanded, m.panelShown], ['false', false], 'Space closes it again');

      // Open state survives a tab round trip (patched panel, no full re-render).
      await t.page.locator('[data-act="jtab"][data-v="records"]').click();
      await t.page.locator('[data-act="jtab"][data-v="species"]').click();
      m = await read('largemouth');
      t.equal([m.expanded, m.panelShown], ['true', true], 'largemouth Field Note stays open after Records -> Species');
      t.equal(await t.page.locator('#scene-journal .species li[data-sp="striper"] .field-note').isHidden(), true, 'closed striper note stays closed');
      await t.page.locator('#scene-journal .species li[data-sp="largemouth"] button.sp-card').click();
      t.equal((await read('largemouth')).expanded, 'false', 'second click closes it');
    },
  },
];
