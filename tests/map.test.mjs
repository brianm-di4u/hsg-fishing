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
  {
    name: '4-lake rewarding Scan (45-min intel + HD Chart +50%) and 16 rewarded landmarks (W2-S5-02)',
    async run(t) {
      // 1. Scan (10 min) is rewarding on all 4 lakes (never prints "nothing new here")
      for (const [lake, month] of [['catherine', 3], ['hamilton', 5], ['degray', 1], ['ouachita', 10]]) {
        await quick(t, { lake, month, hour: 10 * 60, weather: { sky: 'clear' } });
        await t.page.locator('#mapbar [data-act="scan"]').click();
        const toastTxt = await t.page.locator('#toast').innerText();
        t.expect(!/nothing new here/i.test(toastTxt), `${lake}: Scan toast is never a dead-end (${toastTxt})`);
        t.expect(/45-min/i.test(toastTxt) && /intel/i.test(toastTxt), `${lake}: Scan toast announces 45-min intel (${toastTxt})`);
        let s = await t.state();
        t.expect(s.day.lastScan && s.day.lastScan.scanned.length >= 2, `${lake}: Scan logs ambient intel on >= 2 nearby spots (${s.day.lastScan && s.day.lastScan.scanned.length})`);
        const firstId = s.day.lastScan.scanned[0];
        const scanObj = s.day.spots[firstId].scan;
        t.expect(!!scanObj && scanObj.until === s.day.clock + 45 && scanObj.depthBand.length === 2 && scanObj.top.length >= 1, `${lake}: spot ${firstId} stores 45-min depth-band & species activity`);
        const lay = await t.game('act', 'layout');
        const pin = lay.mapOverlay.pins.find((p) => p.id === firstId);
        t.equal(pin && pin.scanned, true, `${lake}: scanned spot pin shows live scan indicator`);
        await t.game('act', 'select', firstId);
        const cardTxt = await t.page.locator('#card').innerText();
        t.expect(/Live sonar intel/i.test(cardTxt) && /ft/.test(cardTxt), `${lake}: spot card renders Live sonar intel (${cardTxt.replace(/\s+/g, ' ').slice(0, 120)})`);
        if (lake === 'hamilton') {
          await t.shot('06g-scan-intel-card');
          // Tier-2 HD Structure Chart expands scan radius by +50%
          const baseR = s.day.lastScan.intelR;
          await t.game('setState', { profile: { upgrades: { hdChart: true } } });
          await t.game('act', 'scan');
          s = await t.state();
          t.equal(s.day.lastScan.intelR, Math.round(baseR * 1.5), `HD Structure Chart expands scan radius +50% (${baseR} -> ${s.day.lastScan.intelR})`);
          // After 46 minutes, scan intel expires cleanly
          await t.game('act', 'spend', 46, 'test');
          const layExp = await t.game('act', 'layout');
          const pinExp = layExp.mapOverlay.pins.find((p) => p.id === firstId);
          t.equal(pinExp && pinExp.scanned, false, 'scan intel expires cleanly after 45 min');
        }
      }

      // 2. Ouachita Scan still reveals hidden cedar brush piles AND logs live intel
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('setState', { profile: { upgrades: { sonar: false, hdChart: false } }, day: { boat: { x: 520, y: 360, at: 'o-geo' } } });
      await t.page.locator('#mapbar [data-act="scan"]').click();
      let s = await t.state();
      t.expect(s.day.lastScan.found.length >= 2 && s.day.lastScan.scanned.length >= 2, `Ouachita Scan reveals hidden brush (${s.day.lastScan.found.length}) + logs intel (${s.day.lastScan.scanned.length})`);

      // 3. 16 rewarded landmarks: Catherine Carpenter Dam & Hamilton Carpenter Dam track separately, persist across reload, show tie-in button, and appear in Journal X/16 tracker
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 17 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'select', 'lm:carpenter');
      let cardTxt = await t.page.locator('#card').innerText();
      t.expect(/Visited/i.test(cardTxt) && /1\/16 Landmarks/.test(cardTxt), `landmark card shows Visited & 1/16 Landmarks (${cardTxt.replace(/\s+/g, ' ').slice(0, 120)})`);
      t.expect(/Angler tie-in:/i.test(cardTxt), 'landmark card shows 1-line angler tie-in derived from data.js');
      const tieBtn = t.page.locator('#card .btn.primary[data-act="selectPt"]');
      t.equal(await tieBtn.count(), 1, 'landmark card offers actionable adjacent-spot tie-in button');
      await t.shot('06h-landmark-nook');
      await tieBtn.click();
      s = await t.state();
      t.equal(s.ui.card, 'c-tail', 'clicking Carpenter Dam tie-in button opens Carpenter Dam Tailrace card');
      const layCat = await t.game('act', 'layout');
      const lmCat = layCat.mapOverlay.landmarks.find((l) => l.id === 'carpenter');
      t.equal(lmCat && lmCat.visited, true, 'visited landmark badge displays permanent visited check pip');

      // Visit Hamilton Carpenter Dam -> tracked separately as 2/16
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'select', 'lm:carpenter');
      s = await t.state();
      t.equal(Object.keys(s.profile.journal.landmarks).sort(), ['catherine:carpenter', 'hamilton:carpenter'], 'all 16 landmarks keyed uniquely per lake (both Carpenter Dam entries tracked)');
      // Persistence across reload
      await t.reload();
      s = await t.state();
      t.equal(Object.keys(s.profile.journal.landmarks).sort(), ['catherine:carpenter', 'hamilton:carpenter'], 'visited landmarks persist in profile.journal.landmarks across reload');
      // Journal Landmarks tab displays 2/16 tracker
      await t.game('scene', 'journal');
      await t.page.locator('[data-act="jtab"][data-v="landmarks"]').click();
      const jTxt = await t.page.locator('#scene-journal').innerText();
      t.expect(/2\/16 Landmarks/.test(jTxt) && /Lake Catherine/.test(jTxt) && /DeGray Lake/.test(jTxt), 'Journal Landmarks tab renders 2/16 tracker across all four lakes');
      await t.shot('35c-journal-landmarks');
    },
  },
  {
    name: '3D map hides duplicate 3D boat, offsets parked boat 18-22 px toward open water, and skips 2D night veil (W2-P-N03)',
    async run(t) {
      // 1. Lake Hamilton parked at ramp: 3D m.boat is hidden and parked 2D boat is offset 18-22 px toward open water
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Hamilton 3D map ready');
      await t.waitFrames(3);
      let s = await t.state();
      t.equal(s.gfx.dbg && s.gfx.dbg.boat3dVisible, false, '3D m.boat is hidden while crisp 2D HUD boat marker renders');
      let lay = await t.game('act', 'layout');
      const bRamp = lay.mapOverlay && lay.mapOverlay.boat;
      t.expect(!!bRamp && bRamp.parked === true && bRamp.at === 'ramp', `parked boat telemetry reported at ramp (${JSON.stringify(bRamp)})`);
      t.expect(bRamp.offsetPx >= 18 && bRamp.offsetPx <= 22, `parked ramp boat offset 18-22 px clear of anchor icon (${bRamp.offsetPx} px)`);
      t.equal(bRamp.boat3dVisible, false, 'overlay telemetry confirms 3D boat hidden');
      await t.shot('50d-parked-offset-ramp');

      // 2. During an active 3D boat run: 3D m.boat stays hidden, 3D m.wake stays active, and 2D boat tracks exact route position (offset 0)
      await t.game('act', 'runTo', 'h-garvan');
      await t.waitFrames(4);
      lay = await t.game('act', 'layout');
      const bRun = lay.mapOverlay && lay.mapOverlay.boat;
      t.expect(!!bRun && bRun.parked === false && bRun.offsetPx === 0, `running boat tracks exact path without parked offset (${JSON.stringify(bRun)})`);
      t.equal([bRun.boat3dVisible, bRun.wakeActive], [false, true], '3D run hides duplicate 3D hull while keeping 3D wake active');
      await t.shot('50e-run3d-no-ghost', { wait: false });
      await t.game('act', 'finishAnim');
      await t.waitFrames(2);

      // 3. Parked at h-garvan spot: 2D boat offsets 18-22 px toward open water leaving cover pictogram 100% uncovered
      lay = await t.game('act', 'layout');
      const bSpot = lay.mapOverlay && lay.mapOverlay.boat;
      t.expect(!!bSpot && bSpot.parked === true && bSpot.at === 'h-garvan', `boat parked at h-garvan (${JSON.stringify(bSpot)})`);
      t.expect(bSpot.offsetPx >= 18 && bSpot.offsetPx <= 22, `parked spot boat offset 18-22 px clear of cover pictogram (${bSpot.offsetPx} px)`);
      const overlap = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      for (const lbl of lay.mapOverlay.labels) {
        t.expect(!overlap(lbl, lay.mapOverlay.exclusions.boat), `label "${lbl.text}" clears offset parked boat`);
      }
      await t.shot('50f-parked-offset-spot');

      // 4. Ch. 1 March dusk (7:42 PM, isNight===true): 3D map holds ambI >= 0.48 and skips 2D night veil overlay
      await quick(t, { lake: 'catherine', month: 3, tier: 'club', hour: 19 * 60 + 42, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && q.gfx.dbg && q.gfx.dbg.light, 15000, 'Catherine 3D dusk map ready');
      await t.waitFrames(2);
      s = await t.state();
      t.expect(s.gfx.dbg.light.ambI >= 0.48, `3D dusk map holds twilight floor ambI >= 0.48 (${s.gfx.dbg.light.ambI})`);
      const veilAlpha = await t.page.evaluate(() => {
        const cv = document.getElementById('cv');
        return cv.getContext('2d').getImageData(4, 4, 1, 1).data[3];
      });
      t.equal(veilAlpha, 0, '3D dusk map does not stack redundant 2D night veil');
    },
  },
];
