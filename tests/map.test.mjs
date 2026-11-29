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
      if (t.viewport === 'mobile') {
        t.expect(/\d:\d\d[ap]/.test(hud), `mobile compact clock shown (${hud})`);
        t.expect(/in 2:00·\dm/.test(hud), `mobile compact check-in & run time shown (${hud})`);
        t.expect(/0 \/ 5 bass/.test(hud), 'livewell shown');
        t.expect(/\d+° wtr/.test(hud), `mobile compact water temp shown (${hud})`);
        const wxAria = await t.page.locator('#hud-wx').getAttribute('aria-label');
        t.expect(/water \d+°F est\./.test(wxAria || ''), `mobile water temperature aria-label keeps est. (${wxAria})`);
      } else {
        t.expect(/AM|PM/.test(hud), 'clock shown');
        t.expect(/in by 2:00 PM/.test(hud), 'check-in shown');
        t.expect(/\dm run/.test(hud), 'run time home shown');
        t.expect(/0 \/ 5 bass/.test(hud), 'livewell shown');
        t.expect(/water \d+° est\./.test(hud), 'water temperature labeled as an estimate');
      }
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
  {
    name: 'portrait mobile map labels, own-pin clearance, and Spot List cover pictograms & legend (W5-S3-11)',
    async run(t) {
      const overlap = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      const lakes = [['catherine', 3, false], ['hamilton', 5, false], ['ouachita', 10, true], ['degray', 1, false]];
      for (const [lake, month, reveal] of lakes) {
        await quick(t, { lake, month, hour: 10 * 60, weather: { sky: 'clear' } });
        await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, `${lake} 3D map ready`);
        if (reveal) await t.game('act', 'revealAll');
        await t.waitFrames(2);
        const lay = await t.game('act', 'layout');
        const mo = lay.mapOverlay;
        const spotLbls = mo.labels.filter((l) => l.kind === 'spot');
        const heroLmLbls = mo.labels.filter((l) => l.kind === 'landmark' && l.pri >= 5);
        t.expect(spotLbls.length >= 2, `${t.viewport} ${lake}: placeLabels() draws >= 2 spot labels without L.wide gate (got ${spotLbls.length})`);
        t.expect(heroLmLbls.length >= 1, `${t.viewport} ${lake}: placeLabels() draws >= 1 Hero Dam/Park label (got ${heroLmLbls.length})`);
        const ex = mo.exclusions;
        for (const lbl of mo.labels) {
          if (lbl.pri < 9) {
            // Own-pin clearance: portrait negative-dy extended slots must never invert onto their own pin (e.g. Ouachita Long Point)
            const ownR = lbl.kind === 'landmark' ? (lbl.pri >= 5 ? 9 : 7) : 11;
            const ownBox = { x0: lbl.px - ownR, y0: lbl.py - ownR, x1: lbl.px + ownR, y1: lbl.py + ownR };
            t.expect(!overlap(lbl, ownBox), `${t.viewport} ${lake}: label "${lbl.text}" clears its own pin (${lbl.px},${lbl.py})`);
            t.expect(!overlap(lbl, ex.boat), `${t.viewport} ${lake}: label "${lbl.text}" clears boat`);
            t.expect(!overlap(lbl, ex.compass), `${t.viewport} ${lake}: label "${lbl.text}" clears compass`);
            t.expect(!overlap(lbl, ex.scale), `${t.viewport} ${lake}: label "${lbl.text}" clears scale bar`);
            t.expect(!overlap(lbl, ex.mapbar), `${t.viewport} ${lake}: label "${lbl.text}" clears #mapbar`);
            if (ex.card) t.expect(!overlap(lbl, ex.card), `${t.viewport} ${lake}: label "${lbl.text}" clears #card`);
            if (ex.status) t.expect(!overlap(lbl, ex.status), `${t.viewport} ${lake}: label "${lbl.text}" clears #status`);
          }
        }
        if (lake === 'hamilton') await t.shot('06l-portrait-map-labels');
      }

      // 2. #mapbar 'Spots' button >= 44 px & Spot List drawer lists revealed spots, cover pictograms, run times, sticky Close, and Icon Legend
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Hamilton ready for Spot List');
      const spotsBtnRect = await t.page.locator('#mapbar [data-act="spotList"]').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), text: el.innerText.trim() };
      });
      t.expect(spotsBtnRect.w >= 44 && spotsBtnRect.h >= 44, `#mapbar Spots button meets >= 44 px (${spotsBtnRect.w}x${spotsBtnRect.h})`);
      await t.page.locator('#mapbar [data-act="spotList"]').click();
      await waitFor(t, (q) => q.ui.modal === 'spotlist', 2000, 'spotlist drawer opened');
      const drawerInfo = await t.page.evaluate(() => {
        const modal = document.getElementById('modal');
        const closeBtn = modal.querySelector('.sl-head [data-act="closeModal"]');
        const closeR = closeBtn ? closeBtn.getBoundingClientRect() : null;
        const rows = [...modal.querySelectorAll('.sl-row')].map((b) => {
          const r = b.getBoundingClientRect();
          const pin = b.querySelector('.sl-pin');
          const svg = pin && pin.querySelector('svg.pin-ico');
          return {
            id: b.dataset.id,
            cover: b.dataset.cover,
            pinCover: pin && pin.dataset.cover,
            hasSvg: !!svg,
            h: Math.round(r.height),
            text: b.innerText.trim(),
          };
        });
        const keyItems = [...modal.querySelectorAll('.sl-cover-key .sl-key-item')].map((li) => ({
          cover: li.dataset.cover,
          hasSvg: !!li.querySelector('svg.pin-ico'),
          text: li.innerText.trim(),
        }));
        const rawEmoji = /[\u{1F300}-\u{1FAFF}\u{2693}]/u.test(modal.innerText);
        return {
          closeVisible: !!(closeR && closeR.top >= 0 && closeR.bottom <= window.innerHeight && closeR.width >= 44 && closeR.height >= 44),
          rows,
          keyItems,
          rawEmoji,
        };
      });
      t.equal(drawerInfo.closeVisible, true, 'Spot List sticky header Close button is >= 44 px and visible without scrolling');
      t.equal(drawerInfo.rawEmoji, false, 'Spot List drawer uses inline SVGs with zero raw OS emojis');
      t.equal(drawerInfo.rows.length, 10, `Lake Hamilton Spot List lists all 10 revealed spots (got ${drawerInfo.rows.length})`);
      for (const row of drawerInfo.rows) {
        t.expect(row.hasSvg && row.pinCover === row.cover, `spot "${row.id}" displays matching inline SVG cover pictogram (${row.cover})`);
        t.expect(/\d+ min run|Boat here/.test(row.text), `spot "${row.id}" displays run time (${row.text.replace(/\s+/g, ' ')})`);
        t.expect(row.h >= 44, `spot row "${row.id}" meets >= 44 px touch height (${row.h}px)`);
      }
      const uniqueCovers = ['ramp', ...new Set(drawerInfo.rows.map((r) => r.cover))];
      t.equal(drawerInfo.keyItems.map((k) => k.cover).sort(), uniqueCovers.slice().sort(), 'Cover pictograms legend decodes ramp + every revealed cover type on the lake');
      t.expect(drawerInfo.keyItems.every((k) => k.hasSvg && k.text.length > 0), 'every cover legend entry renders its inline SVG pictogram and label');
      await t.shot('06m-spot-list-pictograms');
      if (t.viewport === 'mobile') {
        await t.page.locator('#modal .sheet').evaluate((el) => { el.scrollTop = el.scrollHeight; });
        await t.shot('06n-spot-list-legend');
      }
      // Selecting a spot from the list closes the drawer and opens its card
      await t.page.locator('#modal [data-act="pickSpotFromList"][data-id="h-garvan"]').click();
      let s = await waitFor(t, (q) => q.ui.modal === null && q.ui.card === 'h-garvan', 2000, 'spot card opened from Spot List');
      t.equal(s.ui.card, 'h-garvan', 'tapping a Spot List row opens that spot card');

      // 3. Pin state visual parity inside Spot List (closed tailrace, pressured spot, revealed hidden brush)
      await quick(t, { lake: 'ouachita', month: 10, hour: 10 * 60, weather: { sky: 'clear' } });
      await t.game('act', 'revealAll');
      await t.game('setState', { day: { spots: { 'o-long': { pressure: 0.5, fished: true } } } });
      await t.page.locator('#mapbar [data-act="spotList"]').click();
      await waitFor(t, (q) => q.ui.modal === 'spotlist', 2000, 'Ouachita spotlist open');
      const ouClasses = await t.page.evaluate(() => ({
        hiddenBrush: !!document.querySelector('#modal .sl-row[data-id="o-p28"] .sl-pin.hidden-brush svg.pin-ico-brush'),
        pressured: !!document.querySelector('#modal .sl-row[data-id="o-long"] .sl-pin.pressured svg.pin-ico-point'),
      }));
      t.equal(ouClasses, { hiddenBrush: true, pressured: true }, 'Spot List pin badges mirror hidden-brush and pressured map pin states');
      await t.page.locator('#modal [data-act="closeModal"]').click();
    },
  },
  {
    name: 'W4-S2-04: 3D map boat climbs onto plane with the run speed (d/dt easeIO) and settles at the end, with no first- or last-frame pitch or lift snap',
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading && q.gfx.dbg && q.gfx.dbg.boatPlane, 15000, 'Hamilton 3D map ready');
      await t.waitFrames(2);
      let b = (await t.state()).gfx.dbg.boatPlane;
      t.equal([b.pitch, b.lift], [0, 0.25], 'a parked hull rests level at 0.25');
      await t.game('pause'); // run.t only moves when the test sets it
      t.expect(await t.game('act', 'runTo', 'h-garvan'), 'run to Garvan Point starts');
      const dur = (await t.state()).day.run.dur, frameT = 1 / (60 * dur);
      const read = async (rt) => { await t.game('setState', { day: { run: { t: rt } } }); await t.waitFrames(1); return (await t.state()).gfx.dbg.boatPlane; };
      const first = await read(0);
      t.equal([first.pitch, first.lift], [0, 0.25], 'the first run frame has not snapped onto plane (was 0.08 rad / 0.6)');
      let prev = first, maxDP = 0, maxDL = 0, peak = first;
      for (let rt = frameT; rt < 1 + frameT / 2; rt += frameT) {
        const cur = await read(Math.min(1, rt));
        maxDP = Math.max(maxDP, Math.abs(cur.pitch - prev.pitch)); maxDL = Math.max(maxDL, Math.abs(cur.lift - prev.lift));
        if (cur.pitch > peak.pitch) peak = cur;
        prev = cur;
      }
      t.expect(Math.abs(peak.pitch - 0.08) < 1e-3 && Math.abs(peak.lift - 0.6) < 1e-3, `mid-run the hull is fully on plane (pitch ${peak.pitch} rad, lift ${peak.lift})`);
      t.expect(maxDP <= 0.02 && maxDL <= 0.09, `no 60 Hz run frame (${dur.toFixed(2)} s run) moves the hull more than 0.02 rad / 0.09 (max ${maxDP.toFixed(4)} rad, ${maxDL.toFixed(3)})`);
      t.equal([prev.pitch, prev.lift], [0, 0.25], 'the last run frame has already settled off plane');
      await t.game('resume');
      await waitFor(t, (q) => !q.day.run && q.day.boat.at === 'h-garvan', 8000, 'run finished at Garvan Point');
      await t.waitFrames(2);
      b = (await t.state()).gfx.dbg.boatPlane;
      t.equal([b.pitch, b.lift], [0, 0.25], 'the parked hull at the spot rests level');
    },
  },
  {
    name: 'desktop #card docks away from top-right pins and is a hard placeLabels() exclusion (W5-S3-20)',
    viewports: ['desktop'],
    async run(t) {
      const overlap = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      const W = t.vp.width, H = t.vp.height;
      const seen = { left: 0, right: 0 }, log = [];
      const PIN_R = 12; // the game's CARD_PIN_R: a pin is hidden when its centre lies within 12 px of the card box
      const hides = (c, p) => p.x > c.x - PIN_R && p.x < c.x + c.w + PIN_R && p.y > c.y - PIN_R && p.y < c.y + c.h + PIN_R;
      const check = async (lake, id, forced) => {
        await t.game('act', 'select', id);
        await t.waitFrames(2);
        // the dock is measured on the resting card: wait until its 180 ms card-in-x slide (translateX from ±14 px) has
        // finished, or a box read mid-slide sits up to 14 px off its dock (the after-W4-B18 suite read 7.5 and 2 px)
        await t.page.evaluate(() => { const el = document.getElementById('card'); return el && !el.hidden ? Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true) : false; });
        const lay = await t.game('act', 'layout');
        const ex = lay.mapOverlay.exclusions, c = lay.card, mb = lay.mapbar;
        if (!c || !ex.selPin) { t.fail(`${lake} ${id}: #card open with a projected pin (card ${!!c}, pin ${!!ex.selPin})`); return null; }
        const [px, py] = ex.selPin;
        const topRight = px >= W / 2 && py < H / 2;
        const tag = `${lake} ${id} pin (${px},${py})${forced ? ` forced ${forced}` : ''}`;
        // measured dock: the live #card box, not the flag
        const side = c.x + c.w / 2 < W / 2 ? 'left' : 'right';
        t.equal(ex.cardDock, side, `${tag}: the dock flag matches the measured #card side ${side} (card x ${Math.round(c.x)}..${Math.round(c.x + c.w)})`);
        if (forced) t.equal(side, forced, `${tag}: the test hook pins #card ${forced}`);
        if (side === 'left') {
          t.expect(Math.abs(c.x - 12) <= 1 && c.x + c.w < W / 2, `${tag}: left dock sits 12 px from the left edge (x ${c.x})`);
          if (mb) t.expect(c.y + c.h <= mb.y - 11, `${tag}: left-docked #card stops above #mapbar (card bottom ${Math.round(c.y + c.h)}, mapbar top ${Math.round(mb.y)})`);
        } else t.expect(Math.abs(W - (c.x + c.w) - 12) <= 1, `${tag}: right dock sits 12 px from the right edge (right ${c.x + c.w})`);
        t.expect(c.y + c.h <= H && c.x >= 0 && c.x + c.w <= W, `${tag}: #card stays on screen`);
        const pinUnder = px > c.x && px < c.x + c.w && py > c.y && py < c.y + c.h;
        // W6-S4-12: every spot and landmark pin the measured card box hides (centre within PIN_R px of it)
        const hidden = lay.points.filter((p) => hides(c, p)).map((p) => p.id);
        const selPt = lay.points.find((p) => p.id === id);
        const selHidden = pinUnder || hides(c, { x: px, y: py }) || (!!selPt && hides(c, selPt));
        // hard exclusion: no label of any priority (including the selected pin's forced fallback) sits behind #card
        for (const lbl of lay.mapOverlay.labels) t.expect(!overlap(lbl, ex.card), `${tag}: label "${lbl.text}" (pri ${lbl.pri}) clears #card`);
        if (!forced) log.push(`${id}:${side}${hidden.length ? `[${hidden.join(',')}]` : ''}`);
        return { topRight, pinUnder, side, hidden, selHidden };
      };
      // the side chosen for a selection against the other side, forced with the test hook and measured the same way
      const both = async (lake, id) => {
        const r = await check(lake, id, null);
        if (!r) return null;
        const other = r.side === 'left' ? 'right' : 'left';
        t.equal(await t.game('act', 'cardDock', other), other, `${lake} ${id}: test hook pins #card ${other}`);
        const f = await check(lake, id, other);
        await t.game('act', 'cardDock', null);
        if (!f) return r;
        const tag = `${lake} ${id}: docked ${r.side} hides ${r.hidden.length} pin(s) [${r.hidden.join(',')}], ${other} would hide ${f.hidden.length} [${f.hidden.join(',')}]`;
        t.expect(!r.selHidden || f.selHidden, `${tag}; the selected pin is never hidden behind #card`);
        if (r.selHidden === f.selHidden) {
          t.expect(r.hidden.length < f.hidden.length || (r.hidden.length === f.hidden.length && r.side === 'right'),
            `${tag}; the chosen side hides no more pins than the other, and a tie docks right`);
        }
        if (f.selHidden) forcedUnder++;
        return r;
      };
      let forcedUnder = 0, garvan = null;
      for (const [lake, month] of [['hamilton', 5], ['ouachita', 10], ['catherine', 3], ['degray', 1]]) {
        await quick(t, { lake, month, hour: 10 * 60, weather: { sky: 'clear' } });
        await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, `${lake} 3D map ready`);
        await t.game('act', 'revealAll');
        await t.waitFrames(2);
        const ids = (await t.game('act', 'layout')).points.map((p) => p.id);
        let leftId = null;
        for (const id of ids) {
          // each selection is also checked with the card forced to the other side: when that hides the selected pin,
          // the forced pri >= 9 fallback label must still never be placed behind the card (hard exclusion)
          const r = await both(lake, id);
          if (r) seen[r.side]++;
          if (r && r.side === 'left') leftId = id;
          if (lake === 'hamilton' && id === 'h-garvan' && r) garvan = r;
        }
        if (leftId) {
          // the left dock releases (class and height cap) once the card closes
          await t.game('act', 'select', leftId); await t.waitFrames(2);
          const on = await t.page.evaluate(() => { const el = document.getElementById('card'); return [el.classList.contains('dock-left'), el.style.maxHeight !== '']; });
          if (lake === 'hamilton') await t.shot('06d-w5-s3-20-card-dock-left');
          await t.game('act', 'select', null); await t.waitFrames(2);
          const off = await t.page.evaluate(() => { const el = document.getElementById('card'); return [el.hidden, el.classList.contains('dock-left'), el.style.maxHeight]; });
          t.equal([on, off], [[true, true], [true, false, '']], `${lake}: left dock applies to ${leftId} and releases when #card closes`);
        }
      }
      t.log(`docks: ${JSON.stringify(seen)}; forced other-side selected pins under #card: ${forcedUnder}; ${log.join(' ')}`);
      t.expect(seen.left >= 1 && seen.right >= 1, `both dock sides exercised across the four lakes (${JSON.stringify(seen)})`);
      t.expect(forcedUnder >= 1, `at least one forced other-side check puts the selected pin under #card, so the hard rule is exercised (${forcedUnder})`);
      // the finding's own case (06-spot-card.png): Garvan Point on Hamilton must not leave the Hot Springs landmark pin under #card
      t.expect(!!garvan && !garvan.hidden.includes('lm:hotsprings'),
        `Hamilton h-garvan: #card (docked ${garvan && garvan.side}) leaves the Hot Springs landmark pin visible (hidden: ${garvan && garvan.hidden.join(',')})`);
    },
  },
  {
    name: 'selected-spot A* route preview measured on the overlay canvas: dashed cream line on a dark casing, gone on deselect (W6-S4-12)',
    viewports: ['desktop'], // same canvas code on both; on a portrait phone the open bottom-sheet #card covers most of a short route
    async run(t) {
      await quick(t, { lake: 'hamilton', month: 5, hour: 10 * 60, weather: { sky: 'clear' } });
      await waitFor(t, (q) => q.gfx && q.gfx.map3d && !q.gfx.loading, 15000, 'Hamilton 3D map ready');
      await t.game('act', 'select', 'h-garvan');
      await t.waitFrames(2);
      await t.page.evaluate(() => { const el = document.getElementById('card'); return el && !el.hidden ? Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true) : false; });
      const lay = await t.game('act', 'layout');
      const rp = lay.mapOverlay.routePreview;
      t.expect(!!rp && rp.to === 'h-garvan' && Array.isArray(rp.trace) && rp.trace.length >= 2, `route preview exposes its screen polyline (${rp ? rp.trace && rp.trace.length : 'none'} vertices)`);
      if (!rp || !rp.trace) return;
      // skip samples where something else is drawn over the line: pins, labels, boat, markers, pill, compass, scale, DOM panels
      const ex = lay.mapOverlay.exclusions;
      const boxes = [...lay.mapOverlay.labels, ...(ex.markers || []), ex.boat, ex.routePill, ex.compass, ex.scale, ex.card, ex.mapbar, ex.status, ex.lakePill]
        .filter(Boolean).map((b) => [b.x0 - 2, b.y0 - 2, b.x1 + 2, b.y1 + 2]);
      for (const p of lay.points) boxes.push([p.x - 16, p.y - 16, p.x + 16, p.y + 16]);
      // walk the stroked polyline in 1 px steps over 10-90% of its length and classify the overlay pixels under it
      const measure = (trace) => t.page.evaluate(([trace, boxes]) => {
        const cv = document.getElementById('cv'), cx = cv.getContext('2d'), dpr = cv.width / window.innerWidth;
        const segs = []; let len = 0;
        for (let i = 1; i < trace.length; i++) { const [ax, ay] = trace[i - 1], [bx, by] = trace[i]; const l = Math.hypot(bx - ax, by - ay); segs.push([ax, ay, bx, by, len, l]); len += l; }
        // cased: cream or casing anywhere in the 3x3 px around the sample; dashes: the centre pixel alone, so a 1 px
        // neighbourhood does not smear the 5 px gaps
        const out = { len: Math.round(len), n: 0, cased: 0, cream: 0, dashes: 0 };
        let prev = null;
        for (let d = len * 0.1; d <= len * 0.9; d += 1) {
          const s = segs.find((q) => d <= q[4] + q[5]) || segs[segs.length - 1];
          const u = s[5] ? (d - s[4]) / s[5] : 0, x = s[0] + (s[2] - s[0]) * u, y = s[1] + (s[3] - s[1]) * u;
          if (x < 2 || y < 2 || x > window.innerWidth - 2 || y > window.innerHeight - 2 || boxes.some((b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])) { prev = null; continue; }
          const px = cx.getImageData(Math.round(x * dpr) - 1, Math.round(y * dpr) - 1, 3, 3).data;
          const isCream = (i) => px[i + 3] >= 200 && px[i] >= 215 && px[i + 1] >= 210 && px[i + 2] >= 200;
          const isDark = (i) => px[i + 3] >= 120 && px[i] < 90 && px[i + 1] < 110 && px[i + 2] < 130;
          let cased = false;
          for (let i = 0; i < px.length; i += 4) if (isCream(i) || isDark(i)) cased = true;
          const k = isCream(16) ? 'cream' : 'gap';
          out.n++; if (cased) out.cased++; if (k === 'cream') out.cream++;
          if (k === 'cream' && prev === 'gap') out.dashes++;
          prev = k;
        }
        return out;
      }, [trace, boxes]);
      const on = await measure(rp.trace);
      const f = (k) => (on.n ? on[k] / on.n : 0);
      t.log(`h-garvan route ${on.len} px, ${on.n} samples: cased ${on.cased}, cream centre ${on.cream}, dashes ${on.dashes}`);
      t.expect(on.n >= 40, `enough unobstructed route to measure (${on.n} px)`);
      t.expect(f('cased') >= 0.9, `the preview is stroked along the whole measured route (cream or casing at ${f('cased').toFixed(2)} of samples)`);
      t.expect(f('cream') >= 0.35 && f('cream') <= 0.8, `the cream line is dashed, not solid: 7 px dash / 5 px gap (cream centre ${f('cream').toFixed(2)} of samples)`);
      const expectDashes = on.n / 12; // setLineDash([7, 5]): one dash per 12 px
      t.expect(on.dashes >= expectDashes * 0.6 && on.dashes <= expectDashes * 1.4, `dash rhythm is ~12 px (${on.dashes} dashes over ${on.n} px, ~${expectDashes.toFixed(1)} expected)`);
      // deselecting removes the preview: the same pixels go clear
      await t.game('act', 'select', null);
      await t.waitFrames(2);
      await t.game('act', 'layout');
      const off = await measure(rp.trace);
      t.expect(!(await t.game('act', 'layout')).mapOverlay.routePreview, 'no route preview without a selection');
      t.expect(off.n > 0 && off.cased / off.n <= 0.1, `deselected, the route pixels clear (cream or casing at ${off.cased}/${off.n})`);
    },
  },
];
