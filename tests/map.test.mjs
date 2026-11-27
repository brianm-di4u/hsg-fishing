// Lake map: real click/tap selection, spot card, running, HUD (AC6, AC8).
import { quick, waitFor } from './helpers.mjs';

export const tests = [
  {
    name: 'select a spot and run there',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await t.waitForStable(); // the lake's terrain decodes asynchronously; pins move once the 3D map takes over
      let lay = await t.game('act', 'layout');
      const p = lay.points.find((q) => q.id === 'h-garvan');
      t.expect(!!p, 'Garvan Point marker');
      if (t.viewport === 'mobile') await t.tap([p.x, p.y]); else await t.page.mouse.click(p.x, p.y);
      let s = await t.state();
      t.equal(s.ui.card, 'h-garvan', 'tapping the marker opens its card');
      const txt = await t.page.locator('#card').innerText();
      t.expect(/Main-lake point/.test(txt) && /18 ft/.test(txt), 'card shows structure and depth');
      const m = txt.match(/Run here\s*(\d+) min/);
      t.expect(!!m, 'card shows the run time');
      await t.shot('06-spot-card');
      const before = s.day.clock;
      await t.page.locator('#card .btn.primary').click();
      await t.page.waitForTimeout(250);
      s = await t.state();
      t.expect(!!s.day.run, 'boat is running');
      await t.shot('06b-boat-running', { wait: false });
      await t.game('act', 'finishAnim');
      s = await t.state();
      t.equal(s.day.boat.at, 'h-garvan', 'boat arrived');
      t.equal(s.day.clock - before, m ? +m[1] : -1, 'clock advanced by the run cost');
      t.expect(s.derived.runHome > 0, 'run home is now nonzero');
    },
  },
  {
    name: 'keyboard spot selection',
    viewports: ['desktop'],
    async run(t) {
      await quick(t, { lake: 'catherine', month: 3, tier: 'club' });
      await t.page.focus('#cv');
      await t.page.keyboard.press('ArrowRight');
      let s = await t.state();
      t.expect(!!s.ui.card, 'arrow key selects a point and opens its card');
      const first = s.ui.card;
      await t.page.keyboard.press('ArrowRight');
      s = await t.state();
      t.expect(s.ui.card !== first, 'next arrow moves the selection');
      await t.page.keyboard.press('Escape');
      s = await t.state();
      t.equal(s.ui.card, null, 'Esc closes the card');
    },
  },
  {
    name: 'hud',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5 });
      await t.game('act', 'runTo', 'h-channel');
      await t.game('act', 'finishAnim');
      const hud = await t.page.locator('#hud').innerText();
      t.expect(/AM|PM/.test(hud), 'clock shown');
      t.expect(/in by 2:00 PM/.test(hud), 'check-in shown');
      t.expect(/\dm run/.test(hud), 'run time home shown');
      t.expect(/0 \/ 5 bass/.test(hud), 'livewell shown');
      t.expect(/water \d+° est\./.test(hud), 'water temperature labeled as an estimate');
      await t.shot('08-hud');
      await t.checkLayout();
    },
  },
  {
    name: '3D map UV borders, label exclusions, A* route preview, and pin states (W2-S3-04)',
    async run(t) {
      // 1. Lake Hamilton 3D map: verify bottom/outer UV apron has no blue otherW river smear
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Hamilton 3D map ready');
      await t.waitFrames(3);
      const smear = await t.page.evaluate(() => {
        const gl = document.getElementById('gl');
        const c = document.createElement('canvas'); c.width = 160; c.height = 100;
        const cx = c.getContext('2d'); cx.drawImage(gl, 0, 0, 160, 100);
        // Bottom 6% border band (outside USGS [0,1] frame where Hamilton's otherW river bar smeared)
        const d = cx.getImageData(0, 94, 160, 6).data;
        let blueSmear = 0, total = 0;
        for (let i = 0; i < d.length; i += 4) {
          total++;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if (b - r > 22 && b > 105 && b > g) blueSmear++;
        }
        return { blueSmear, total };
      });
      t.equal(smear.blueSmear, 0, `Lake Hamilton 3D bottom border has zero clamped otherW blue smear pixels (${smear.blueSmear}/${smear.total})`);

      // 2. Selecting h-garvan renders dashed A* route preview + mid-path run-minute pill
      await t.game('act', 'select', 'h-garvan');
      await t.waitFrames(2);
      let lay = await t.game('act', 'layout');
      const rp = lay.mapOverlay && lay.mapOverlay.routePreview;
      t.expect(!!rp && rp.to === 'h-garvan' && rp.min > 0 && rp.pts >= 2, `A* route preview active for h-garvan (${JSON.stringify(rp)})`);
      const pillAlpha = await t.page.evaluate(([mx, my]) => {
        const cv = document.getElementById('cv');
        const cx = cv.getContext('2d');
        const dpr = cv.width / window.innerWidth;
        const d = cx.getImageData(Math.round(mx * dpr), Math.round(my * dpr), 1, 1).data;
        return d[3];
      }, rp.mid);
      t.expect(pillAlpha > 150, `mid-path run-minute pill painted on overlay canvas (alpha=${pillAlpha})`);
      await t.shot('06c-route-preview');

      // 3. Lake Ouachita: sonar-sweep swath preview + zero label overlap with boat, markers, compass, scale, #mapbar, #card
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Ouachita 3D map ready');
      await t.game('act', 'revealAll');
      await t.game('act', 'runTo', 'o-p28');
      await t.game('act', 'finishAnim');
      await t.game('act', 'select', 'o-p30');
      await t.waitFrames(2);
      lay = await t.game('act', 'layout');
      const mo = lay.mapOverlay;
      t.expect(!!mo.routePreview && mo.routePreview.sonarSwath === true, 'Ouachita selection shows sonar-sweep swath preview');
      const overlap = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      const ex = mo.exclusions;
      t.expect(!!ex && !!ex.boat && !!ex.compass && !!ex.scale && !!ex.mapbar && !!ex.card, 'all exclusion rects registered in placeLabels()');
      for (const lbl of mo.labels) {
        t.expect(!overlap(lbl, ex.boat), `label "${lbl.text}" does not overlap boat icon`);
        if (ex.routePill) t.expect(!overlap(lbl, ex.routePill), `label "${lbl.text}" does not overlap mid-path minute pill`);
        if (lbl.pri >= 9) continue; // forced fallback only if all slots blocked
        t.expect(!overlap(lbl, ex.compass), `label "${lbl.text}" does not overlap compass`);
        t.expect(!overlap(lbl, ex.scale), `label "${lbl.text}" does not overlap scale bar`);
        t.expect(!overlap(lbl, ex.mapbar), `label "${lbl.text}" does not overlap #mapbar`);
        t.expect(!overlap(lbl, ex.card), `label "${lbl.text}" does not overlap active #card`);
        for (const mb of ex.markers) t.expect(!overlap(lbl, mb), `label "${lbl.text}" does not overlap island marker`);
      }

      // 4. Non-color-only pin states + Ch. 1 Partner pick + muted ochre #D89A48 (CD-WF2-03)
      await quick(t, { mode: 'campaign', chapter: 'ch1', hour: 17 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Catherine 3D map ready');
      await t.game('setState', { day: { spots: { 'c-docks': { pressure: 0.45, fished: true } } } });
      await t.game('act', 'select', 'c-bluff');
      await t.waitFrames(2);
      lay = await t.game('act', 'layout');
      const pins = lay.mapOverlay.pins;
      const bluff = pins.find((p) => p.id === 'c-bluff');
      const docks = pins.find((p) => p.id === 'c-docks');
      const gravel = pins.find((p) => p.id === 'c-gravel');
      t.expect(!!bluff && bluff.partnerPick === true && bluff.fill === '#D89A48', `Ch. 1 c-bluff has Partner pick highlight & muted ochre fill (${JSON.stringify(bluff)})`);
      t.expect(!!gravel && gravel.fill === '#D89A48' && !gravel.pressured && !gravel.fished, `fresh open spot uses muted ochre #D89A48, not #F2A541 (${JSON.stringify(gravel)})`);
      t.expect(!!docks && docks.pressured === true && docks.fished === true, `pressured/fished spot encodes both pressured tick ring and fished check pip (${JSON.stringify(docks)})`);
      await t.shot('06d-pin-states-ch1');
    },
  },
  {
    name: 'map landmark repulsion, hero badges, Ouachita marker de-collision, and spot cross-links (W2-P-N02)',
    async run(t) {
      const minSep = t.viewport === 'mobile' ? 34 : 24;
      let totalLandmarks = 0;
      let leaderCount = 0;
      for (const [lake, month, reveal] of [['catherine', 3, false], ['hamilton', 5, false], ['ouachita', 10, true], ['degray', 1, false]]) {
        await quick(t, { lake, month, hour: 10 * 60, weather: { sky: 'clear' } });
        await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, `${lake} 3D map ready`);
        if (reveal) await t.game('act', 'revealAll');
        await t.waitFrames(2);
        const lay = await t.game('act', 'layout');
        const mo = lay.mapOverlay;
        t.expect(mo.landmarks && mo.landmarks.length >= 3, `${lake}: exposes landmark layout metadata (${mo.landmarks && mo.landmarks.length})`);
        totalLandmarks += mo.landmarks.length;
        for (const lm of mo.landmarks) {
          t.expect(lm.minSpotDist >= minSep - 0.1, `${lake} landmark "${lm.id}" clears every spot pin by >= ${minSep} px (got ${lm.minSpotDist} px)`);
          if (lm.kind === 'dam' || lm.kind === 'park') {
            t.equal([lm.hero, lm.size, lm.pri], [true, 18, 5], `${lake} Hero ${lm.kind} "${lm.id}" elevated to 18x18 at pri:5`);
          }
          if (lm.displaced > 14) {
            t.equal(lm.leader, true, `${lake} displaced landmark "${lm.id}" (${lm.displaced} px) draws 1 px leader tick`);
            leaderCount++;
          }
        }
        if (lake === 'ouachita') {
          const mks = mo.markers || [];
          t.expect(mks.length >= 10, `Ouachita island markers reported (${mks.length})`);
          let minMkDist = 1e9;
          for (let i = 0; i < mks.length; i++) {
            for (let j = i + 1; j < mks.length; j++) {
              const d = Math.hypot(mks[i].x - mks[j].x, mks[i].y - mks[j].y);
              if (d < minMkDist) minMkDist = d;
              t.expect(d >= 18.5, `Ouachita island markers ${mks[i].n}/${mks[j].n} do not collide (${d.toFixed(1)} px)`);
            }
          }
          t.log(`Ouachita min island-marker pair distance: ${minMkDist.toFixed(1)} px`);
          // Tapping Blakely Mountain Dam (previously buried 10.4 u from o-dam) opens its landmark card
          const blakely = mo.landmarks.find((l) => l.id === 'blakely');
          if (t.viewport === 'mobile') await t.tap([blakely.x, blakely.y]); else await t.page.mouse.click(blakely.x, blakely.y);
          let s = await t.state();
          t.equal(s.ui.card, 'lm:blakely', 'Blakely Mountain Dam badge is directly tappable without hitting o-dam');
          await t.shot('06e-ouachita-landmarks');
        }
        if (lake === 'degray') {
          // DeGray State Park (previously 7.6 u from d-lodge) is tappable, and d-lodge cross-links to it
          const lodge = mo.landmarks.find((l) => l.id === 'lodge');
          if (t.viewport === 'mobile') await t.tap([lodge.x, lodge.y]); else await t.page.mouse.click(lodge.x, lodge.y);
          let s = await t.state();
          t.equal(s.ui.card, 'lm:lodge', 'DeGray State Park badge is directly tappable without hitting d-lodge');
          await t.game('act', 'select', 'd-lodge');
          const linkBtn = t.page.locator('#card .lm-link[data-id="lm:lodge"]');
          t.equal(await linkBtn.count(), 1, 'd-lodge spot card cross-links to adjacent DeGray Lake Resort State Park');
          await linkBtn.click();
          s = await t.state();
          t.equal(s.ui.card, 'lm:lodge', 'clicking spot-card landmark cross-link opens the landmark card');
          await t.shot('06f-degray-landmarks');
        }
      }
      t.equal(totalLandmarks, 16, 'all 16 landmarks across 4 lakes checked');
      const minLeaders = t.viewport === 'mobile' ? 4 : 2;
      t.expect(leaderCount >= minLeaders, `previously buried dams/landmarks displaced with 1 px leader ticks (${leaderCount} >= ${minLeaders})`);
    },
  },
];
