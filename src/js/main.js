// Entry: loop, layout, input, scene glue, map drawing and the window.__game hooks.
import { G, load, save, freshState, validResume, watchOtherTabs } from './state.js';
import { LAKES, SPECIES, LURES, SPOT_TYPES, TIERS, CHAPTERS, ANGLERS, EVENT_TEXT, REEL_CADENCE } from './data.js';
import { getLake, makeView, renderMap, pathPoint, loadDem, demHeights, route } from './lakes.js';
import { clamp, deepMerge, clone, lerp, fmtW, fmtClock, makeRng } from './util.js';
import * as game from './game.js';
import * as fishing from './fishing.js';
import { drawSpot, FX, addRipple, fxBusy } from './fishview.js';
import { drawBoat, drawTitle, drawWeighIn, PLATES, vectorFinProfile } from './art.js';
import { sfx, setAudio, setAudioTier, setAudioSpace, setAudioState, stepAmbience, unlockAudio, setDrag, stopDrag, startMotor, stopMotor, stopAllContinuous, suspendAudio, resumeAudio, audioDebug, audioList, audioRender } from './audio.js';
import { phaseOf, biteTable, fieldBag, weatherFactor, isNight, waterTempBase, genAt, sunTimes, sampleWeight, makeWeather } from './sim.js';
import * as ui from './ui.js';
import { GFX, initGL, glActive, resizeGL, frameTiming, glMemory, applyGraphicsSetting, setContextHooks } from './gfx/gl.js';
import { renderMap3D, projectMap, mapHeight, mapScalePx, mapReady, mapDebug, dropMap } from './gfx/map3d.js';
import { renderSpot3D, spotToScreen, screenToSpot, screenToMaxArc, splash3D, boil3D, twitch3D, bite3D, snag3D, clearSpotSpray, spotBusy, spotDebug, underwaterRect, fishDebug, dropSpot } from './gfx/spot3d.js';
import { loadScenePlates, loadFishPlates, PLATE_STATE } from './gfx/plates.js';
import { GPU_STATS } from './gfx/util3d.js';
import { LOOK } from './gfx/sky.js';
import { modelsDebug } from './gfx/modelpack.js';
import { fishTexDebug } from './gfx/fishtex.js';
import { lakeResDebug } from './gfx/lake3d.js';
import { shoreTexDebug } from './gfx/props.js';

const TICK = 1 / 60;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const L = { W: 0, H: 0, dpr: 1, portrait: false, wide: true, shortLand: false, compactHud: false, hud: 56, mapBottom: 0, fishbarH: 0, safe: { t: 0, r: 0, b: 0, l: 0 }, view: null, map: null, mapKey: '', R: null, SR: null, pts: [] };
let safeProbe = null;
const st = { raf: 0, last: 0, acc: 0, paused: false, hidden: false, hiddenAt: 0, t: 0, sel: null, keys: {}, ptr: null, btnPtr: null, btnX0: 0, btnDrag: false, steerPtr: null, steerDir: 0, catchT: 0, suppressTimeup: false, frozen: null, lastHUD: '', kbdFocus: false, lastPtr: null, uwExpanded: false, reelPhase: 0, prevFightDist: null, confettiStart: 0, confettiInfo: null, mapLabels: [], mapExclusions: null, cardDock: 'right', cardDockKey: '', cardDockForce: null, routePreview: null, mapPins: [], mapLandmarks: [], mapMarkers: [], boatOverlay: null, backdrop: null };
G.paused = false;

// ---------- boot ----------
const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const mqDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const mqCoarse = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
const isTouchModality = () => st.lastPtr === 'touch' || (st.lastPtr !== 'mouse' && !!(mqCoarse && mqCoarse.matches));
// Two tabs, one save (W6-S6-06; see that section below). Declared before load(): start-up's focusFirst() can fire the
// window 'focus' event (onForeground) while this module is still running, as it does in the site's iframe player.
const tabSync = { adopted: 0, held: 0, newer: 0, last: null, pending: '' };
load();
ui.setNotes((typeof DOCK_NOTES !== 'undefined' ? DOCK_NOTES.notes : [])); // eslint-disable-line no-undef
ui.setOnModalOpen(flushInputs);
setContextHooks({
  onLost() { dropSpot(); dropMap(); st.glDrawn = ''; L.mapKey = ''; kick(); },
  onRestored() { dropSpot(); dropMap(); st.glDrawn = ''; L.mapKey = ''; syncAudioTier(); resize(); kick(); },
});
applySettings();
resize();
window.addEventListener('resize', () => { resize(); resizeGL(); syncAudioTier(); kick(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) onBackground(false, true); else onForeground(); });
window.addEventListener('pagehide', () => onBackground(true, true));
window.addEventListener('pageshow', () => onForeground());
window.addEventListener('blur', () => onBackground(false, false));
window.addEventListener('focus', () => onForeground());
document.addEventListener('pointerdown', (e) => {
  st.kbdFocus = false;
  if (e.pointerType) st.lastPtr = e.pointerType;
  if (!document.hidden) {
    if (st.hidden) onForeground();
    else {
      resumeAudio();
      if (!G.S.ui.modal && !(e.target && e.target.closest && e.target.closest('#btn-sound')) && unlockAudio()) syncAmbience(0.60);
    }
  }
}, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') st.kbdFocus = true;
  if (!document.hidden) {
    if (st.hidden) onForeground();
    else {
      resumeAudio();
      if (!G.S.ui.modal && e.key !== 'm' && e.key !== 'M' && unlockAudio()) syncAmbience(0.60);
    }
  }
}, true);
mq && mq.addEventListener && mq.addEventListener('change', () => { applySettings(); if (G.S.scene === 'settings') ui.patchSettings(); else ui.syncPrefs(); kick(); });
mqDark && mqDark.addEventListener && mqDark.addEventListener('change', () => { applySettings(); if (G.S.scene === 'settings') ui.patchSettings(); else ui.syncPrefs(); });
ui.renderScene();
kick();
// three.js and scene backdrops load after first paint; the 1.38 MB species plate pack defers until leaving Title or idle settle (W3-S4-03)
let fishIdleTimer = 0;
function ensureFishPlates() {
  if (fishIdleTimer) { clearTimeout(fishIdleTimer); fishIdleTimer = 0; }
  if (PLATE_STATE.fishReady || PLATE_STATE.fishLoading) return;
  loadFishPlates().then(() => {
    if (G.S.scene === 'journal' || G.S.scene === 'weighin') ui.paintJournal();
    kick();
  });
}
setTimeout(() => {
  const glP = initGL().then(() => { syncAudioTier(); resize(); kick(); });
  const scP = loadScenePlates().then(() => {
    if (['campaign', 'briefing'].includes(G.S.scene)) ui.renderScene();
    kick();
  });
  Promise.all([glP, scP]).then(() => {
    if (PLATE_STATE.fishReady || PLATE_STATE.fishLoading) return;
    fishIdleTimer = setTimeout(() => {
      fishIdleTimer = 0;
      if (PLATE_STATE.fishReady || PLATE_STATE.fishLoading) return;
      const runIdle = () => { if (!PLATE_STATE.fishReady && !PLATE_STATE.fishLoading) ensureFishPlates(); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(runIdle, { timeout: 2000 });
      else runIdle();
    }, 5000);
  });
}, 0);

function flushInputs() {
  st.ptr = null;
  st.btnPtr = null;
  st.btnX0 = 0;
  st.btnDrag = false;
  st.steerPtr = null;
  st.steerDir = 0;
  st.downAt = 0;
  st.reelPhase = 0;
  st.keys = {};
  fishing.CHARGE.start = null;
  const F = G.S && G.S.fish;
  if (F) {
    const had = F.reel || F.rod !== 0 || F.charge != null || F.flightBuf > 0 || F.hookHoldT > 0;
    F.reel = false;
    F.charge = null;
    F.flightBuf = 0;
    F.hookHoldT = 0;
    fishing.setRod(0);
    if (had && G.S.scene === 'fish' && !G.S.ui.modal) { ui.renderFishbar(); statusHint(); }
  }
}
function onBackground(immediate = false, pauseSim = false) {
  if (pauseSim && !st.hidden) {
    st.hidden = true;
    st.hiddenAt = performance.now();
    st.acc = 0;
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
  }
  flushInputs();
  suspendAudio(immediate);
}
function onForeground() {
  if (document.hidden) return;
  if (st.hidden) {
    if (fishing.CHARGE.start != null && st.hiddenAt) fishing.CHARGE.start += performance.now() - st.hiddenAt;
    st.hidden = false;
    st.hiddenAt = 0;
    st.acc = 0;
    st.last = performance.now();
  }
  resumeAudio();
  if (!G.S.ui.modal) syncAmbience(0.60);
  if (tabSync.pending) { const msg = tabSync.pending; tabSync.pending = ''; ui.toast(msg, 4200); ui.announcePolite(msg); }
  kick();
}

// ---------- two tabs, one save (W6-S6-06) ----------
// Another tab saved. Outside a tournament this tab adopts that save (settings, unlocks, money, journal, Resume) so its
// next write cannot put stale progress back; it never writes in reply, so two tabs never ping-pong. During a
// tournament it keeps its own run and says so. A newer version's save turns this tab read-only (CD-WF0-01).
function tabNote(msg) {
  if (document.hidden || st.hidden) { tabSync.pending = msg; return; }
  ui.toast(msg, 4200); ui.announcePolite(msg);
}
function rerenderKeepFocus() {
  const sc = G.S.scene; const root = document.getElementById('scene-' + sc);
  const a = document.activeElement; let sel = '';
  if (root && a && root.contains(a) && a.dataset) {
    sel = ['act', 'to', 'mode', 'ch', 'k', 'v', 'id'].filter((k) => a.dataset[k] != null).map((k) => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join('');
  }
  ui.renderScene(); if (sc === 'journal') ui.paintJournal();
  const b = sel && root && root.querySelector(sel);
  if (b) try { b.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}
watchOtherTabs((o) => {
  const S = G.S;
  if (G.newerSave) return;
  if (o.newer) {
    G.newerSave = true; tabSync.newer++; tabSync.last = 'newer';
    if (!S.ui.modal) rerenderKeepFocus();
    tabNote('A newer version of the game saved in another tab: this tab will not save.');
    return;
  }
  if (S.event || S.day || S.fish) {
    tabSync.held++; tabSync.last = 'held';
    tabNote('This game is also open in another tab. Saves from this tab replace changes made there.');
    return;
  }
  S.settings = o.settings; S.profile = o.profile;
  if (o.resume) S.resume = o.resume; else delete S.resume;
  tabSync.adopted++; tabSync.last = 'adopted';
  applySettings(); updateSoundBtn();
  if (!S.ui.modal) { if (S.scene === 'settings') ui.patchSettings(); else rerenderKeepFocus(); }
  tabNote('Progress updated from the game in another tab.');
  kick();
});

function applySettings() {
  const s = G.S.settings;
  const wasReduced = G.S.ui.reduced;
  G.S.ui.reduced = s.motion === 'reduced' || (s.motion === 'auto' && !!(mq && mq.matches));
  if (G.S.ui.reduced && !wasReduced) clearSpotSpray();
  G.S.ui.theme = s.theme === 'auto' ? (mqDark && mqDark.matches ? 'dark' : 'light') : s.theme;
  setAudio(s.sound, s.volume, s.ambienceVol);
  if (s.sound && !G.S.ui.modal) syncAmbience(0.60);
  const gRes = applyGraphicsSetting();
  syncAudioTier();
  if (gRes.dropped) { dropSpot(); dropMap(); st.glDrawn = ''; L.mapKey = ''; }
  if (gRes.needInit) { initGL().then(() => { syncAudioTier(); resize(); kick(); }); }
}

function syncAudioTier() {
  const g = G.S && G.S.settings && G.S.settings.graphics;
  const explicit = g === 'high' || g === 'low' ? g : null;
  setAudioTier(explicit || (GFX.ready ? GFX.tier : 'low'));
}

function resolveAudioState() {
  const S = G.S;
  const sc = S.scene;
  if (sc === 'weighin' || sc === 'results') return 'PAVILION_RESOLUTION';
  if (sc === 'fish' && S.fish) {
    if (S.fish.phase === 'landed') return 'PAVILION_RESOLUTION';
    if (S.fish.phase === 'bite' || S.fish.phase === 'fight') return 'CLIMAX_FIGHT';
  }
  if ((sc === 'map' || sc === 'fish') && S.day) return 'LAKE_CALM';
  return 'DOCKSIDE';
}

function buildAmbienceEnv() {
  const S = G.S;
  const D = S.day;
  const sc = S.scene;
  const mode = (sc === 'weighin' || sc === 'results') ? 'pavilion' : ((sc === 'map' || sc === 'fish') && D ? 'lake' : 'dockside');
  const inSpot = sc === 'fish' && !!(D && S.fish);
  const lake = D ? D.lake : 'catherine';
  const Lk = D ? getLake(D.lake) : null;
  const sp = Lk && D ? Lk.spot(inSpot ? S.fish.spot : D.boat.at) : null;
  const spotType = sp ? sp.type : 'ramp';
  const wx = D && D.weather ? D.weather : { sky: 'clear', wind: 4 };
  return {
    mode,
    lake,
    spotType,
    inSpot,
    sky: wx.sky || 'clear',
    wind: wx.wind ?? 4,
    gen: !!(D && game.generating()),
    month: D ? D.month : 5,
    clock: D ? D.clock : 600,
    sun: (D && D.sun) || { rise: 365, set: 1210 },
    eagleAtSpot: !!(D && D.eagle && sp && D.eagle.spot === sp.id),
  };
}

function syncAmbience() {
  if (!G.S || (G.S.ui && G.S.ui.modal)) return;
  setAudioState(resolveAudioState(), buildAmbienceEnv());
}

function syncAudioSpace() {
  const S = G.S;
  let space = 'open_lake';
  if (S.scene === 'weighin' || S.scene === 'results') {
    space = 'weighin_pavilion';
  } else if (S.scene === 'fish' && S.day && S.fish) {
    const sp = getLake(S.day.lake).spot(S.fish.spot);
    if (sp && (sp.type === 'tailrace' || sp.type === 'riprap' || /dam|tail/i.test(sp.id || ''))) {
      space = 'dam_tailrace';
    }
  }
  setAudioSpace(space);
  syncAmbience(S.scene === 'weighin' || S.scene === 'results' ? 0.80 : 0.70);
}

function readSafeInsets() {
  if (!safeProbe) {
    safeProbe = document.createElement('div');
    safeProbe.setAttribute('aria-hidden', 'true');
    safeProbe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:var(--sat) var(--sar) var(--sab) var(--sal);';
    document.body.appendChild(safeProbe);
  }
  const cs = getComputedStyle(safeProbe);
  return {
    t: Math.max(0, Math.round(parseFloat(cs.paddingTop) || 0)),
    r: Math.max(0, Math.round(parseFloat(cs.paddingRight) || 0)),
    b: Math.max(0, Math.round(parseFloat(cs.paddingBottom) || 0)),
    l: Math.max(0, Math.round(parseFloat(cs.paddingLeft) || 0)),
  };
}
function measureBarHeight(id, fallback) {
  const el = document.getElementById(id);
  if (!el || el.hidden) return fallback;
  const r = el.getBoundingClientRect();
  return r.height > 0 ? Math.ceil(r.height) : fallback;
}
function syncLayout() {
  if (!L.W || !L.H) return;
  const safe = readSafeInsets();
  L.safe = safe;
  L.hud = measureBarHeight('hud', 56 + safe.t);
  ui.syncMapStatusOffset();
  let mapBottom = safe.b;
  if (!L.wide && !L.shortLand) {
    const mbEl = document.getElementById('mapbar');
    if (mbEl && !mbEl.hidden) {
      const b = mbEl.getBoundingClientRect();
      mapBottom = b.height > 0 ? Math.max(safe.b, Math.ceil(L.H - b.top) + 2) : (76 + safe.b);
    } else {
      mapBottom = 76 + safe.b;
    }
  }
  L.mapBottom = mapBottom;
  const viewRect = {
    x: 6 + safe.l,
    y: L.hud + 4,
    w: Math.max(120, L.W - 12 - safe.l - safe.r),
    h: Math.max(120, L.H - L.hud - mapBottom - 10),
  };
  const prevV = L.view && L.view.rect;
  if (!prevV || prevV.x !== viewRect.x || prevV.y !== viewRect.y || prevV.w !== viewRect.w || prevV.h !== viewRect.h || L.view.portrait !== L.portrait) {
    L.view = makeView(viewRect, L.portrait);
    L.mapKey = '';
  }
  if (L.wide) {
    const fbEl = document.getElementById('fishbar');
    const fbRect = fbEl && !fbEl.hidden ? fbEl.getBoundingClientRect() : null;
    const railW = fbRect && fbRect.width > 0 ? Math.ceil(fbRect.width) : 310;
    const rightW = railW + 20 + safe.r;
    L.fishbarH = fbRect && fbRect.height > 0 ? Math.ceil(fbRect.height) : 260;
    L.R = { x: safe.l, y: L.hud, w: Math.max(200, L.W - safe.l - rightW), h: Math.max(160, L.H - L.hud - safe.b) };
    L.SR = { x: L.W - railW - 10 - safe.r, y: L.hud + 10, w: railW, h: 200 };
  } else if (L.shortLand) {
    const fbEl = document.getElementById('fishbar');
    const fbRect = fbEl && !fbEl.hidden ? fbEl.getBoundingClientRect() : null;
    const railW = fbRect && fbRect.width > 0 ? Math.ceil(fbRect.width) : 220;
    const rightW = railW + 16 + safe.r;
    L.fishbarH = fbRect && fbRect.height > 0 ? Math.ceil(fbRect.height) : 211;
    L.R = { x: safe.l, y: L.hud, w: Math.max(200, L.W - safe.l - rightW), h: Math.max(160, L.H - L.hud - safe.b) };
    const sonarHeight = fbRect?.height ? Math.max(40, Math.min(88, fbRect.top - L.hud - 12)) : 88;
    L.SR = { x: L.W - railW - 8 - safe.r, y: L.hud + 6, w: railW, h: sonarHeight };
  } else {
    const fbEl = document.getElementById('fishbar');
    const measuredFb = measureBarHeight('fishbar', 130 + safe.b);
    const fbH = fbEl && !fbEl.hidden && fbEl.classList.contains('in-fight')
      ? Math.max(measuredFb, L.fishbarH || (130 + safe.b))
      : measuredFb;
    L.fishbarH = fbH;
    const sonarH = 90;
    const bottom = fbH + sonarH + 8;
    L.R = { x: safe.l, y: L.hud, w: Math.max(200, L.W - safe.l - safe.r), h: Math.max(120, L.H - L.hud - bottom) };
    L.SR = { x: safe.l + 8, y: L.H - bottom + 4, w: Math.max(180, L.W - safe.l - safe.r - 16), h: sonarH };
  }
}
function resize() {
  L.W = window.innerWidth; L.H = window.innerHeight; L.dpr = Math.min(2, window.devicePixelRatio || 1);
  const prevCompactHud = L.compactHud;
  L.compactHud = L.W <= 520;
  L.shortLand = L.H <= 460 && L.W > L.H * 1.1;
  L.portrait = !L.shortLand && L.H > L.W * 1.05;
  L.wide = !L.shortLand && L.W >= 900;
  document.body.classList.toggle('portrait', L.portrait);
  document.body.classList.toggle('short-land', L.shortLand);
  cv.width = Math.round(L.W * L.dpr); cv.height = Math.round(L.H * L.dpr);
  cv.style.width = L.W + 'px'; cv.style.height = L.H + 'px';
  syncLayout();
  if (L.compactHud !== prevCompactHud && (G.S.scene === 'map' || G.S.scene === 'fish')) ui.renderHUD();
  if (L.H >= 700) st.uwExpanded = false;
  L.mapKey = '';
}

// ---------- loop ----------
function kick() { if (!st.raf && !document.hidden && !st.hidden) { st.last = performance.now(); st.raf = requestAnimationFrame(frame); } }
function wantsFrames() {
  if (document.hidden || st.hidden) return false;
  const S = G.S, sc = S.scene, red = S.ui.reduced;
  if (sc === 'fish') return true;
  if (sc === 'title') return !red;
  if (sc === 'map') return !!(S.day && (S.day.run || (!red && (S.day.eagle || st.sel || gl3d())) || st.demWait || GFX.loading));
  if (sc === 'weighin') return !!(ui.UI.wi && !ui.UI.wi.done) || !red;
  if (sc === 'results') return winning() && !red;
  return fxBusy();
}
function frame(now) {
  st.raf = 0;
  if (document.hidden || st.hidden) return;
  let dt = Math.max(0, Math.min(0.25, (now - st.last) / 1000)); st.last = now; // rAF stamps can precede the kick time
  if (st.frozen != null) dt = 0;
  if (!G.paused) {
    st.acc += dt; let n = 0;
    while (st.acc >= TICK && n < 15) { tick(TICK); st.acc -= TICK; n++; } // keeps wall-clock pace down to ~4 fps
    if (n === 15) st.acc = 0;
  }
  st.t += dt;
  frameTiming(dt * 1000);
  render(dt);
  if (wantsFrames()) st.raf = requestAnimationFrame(frame);
}

function tick(dt) {
  const S = G.S;
  if (!S.ui.modal && !st.hidden) stepAmbience(dt);
  if (S.day && S.day.jellyRem > 0 && (S.scene === 'fish' || S.scene === 'map') && !S.ui.modal) {
    S.day.jellyRem = Math.max(0, S.day.jellyRem - dt);
  }
  if (S.scene === 'map' && S.day && S.day.run && !S.ui.modal) {
    const r = S.day.run; r.t += dt / (S.ui.reduced ? 0.15 : r.dur);
    if (r.t >= 1) { r.t = 1; game.finishRun(); stopMotor(); afterAction(); }
  }
  if (S.scene === 'fish' && S.fish && !S.ui.modal) {
    const before = S.fish.phase;
    const wasStill = before === 'retrieve' && !S.fish.reel && (S.fish.stillT || 0) > 3.5;
    const hadBeat = S.fish.beat;
    fishing.tickFish(dt);
    const F = S.fish;
    if (F) {
      if (F.phase === 'fight' && F.fight) {
        const f = F.fight;
        const payout = st.prevFightDist != null ? Math.max(0, (f.dist - st.prevFightDist) / Math.max(1e-4, dt)) : 0;
        st.prevFightDist = f.dist;
        const smoothDrag = !!(S.profile && S.profile.upgrades && (S.profile.upgrades.reel || S.profile.upgrades.carbonReel));
        setDrag(f.tension, true, { dt, payout, surge: f.surge > 0, smoothDrag, dist: f.dist, slackT: f.slackT || 0, x: f.x, y: f.y, heading: f.heading });
      } else {
        st.prevFightDist = null;
        stopDrag();
      }
      if (F.reel && (F.phase === 'retrieve' || F.phase === 'fight')) {
        const cad = REEL_CADENCE[F.speed] || REEL_CADENCE.med;
        const damp = F.phase === 'fight' && F.fight ? Math.max(0.35, 1 - 0.55 * clamp(F.fight.tension || 0, 0, 1)) : 1;
        st.reelPhase += dt * cad.hz * damp;
        if (st.reelPhase >= 1) {
          st.reelPhase = st.reelPhase % 1;
          sfx.reel();
        }
      } else {
        st.reelPhase = 0;
      }
      const isStill = F.phase === 'retrieve' && !F.reel && (F.stillT || 0) > 3.5;
      if (before !== F.phase) { ui.renderFishbar(); statusHint(); syncAmbience(0.50); }
      else if (wasStill !== isStill || F.phase === 'fight' || hadBeat !== F.beat) statusHint(); // a skill beat starting or expiring refreshes the hint
    }
  } else if (S.scene === 'fish' && S.ui.modal) {
    stopDrag();
  }
  if (S.scene === 'weighin' && !S.ui.modal && ui.UI.wi && !ui.UI.wi.done) {
    const wi = ui.UI.wi; wi.t += dt;
    if (wi.t >= 0.55) { wi.t = 0; advanceWeigh(); }
  }
}

function syncUwBtn(show, expanded) {
  const el = document.getElementById('btn-uw');
  if (!el) return;
  if (!show) { el.hidden = true; return; }
  el.hidden = false;
  const txt = expanded ? 'Hide cam' : 'Underwater';
  if (el.textContent !== txt) el.textContent = txt;
  el.setAttribute('aria-expanded', String(!!expanded));
  el.setAttribute('aria-label', expanded ? 'Hide underwater camera inset' : 'Show underwater camera inset');
  el.style.left = `${L.R.x + 8}px`;
  el.style.bottom = `${Math.max(8, L.H - (L.R.y + L.R.h) + (expanded ? 96 : 8))}px`;
}
function render(dt) {
  const S = G.S, sc = S.scene;
  ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
  st.backdrop = null;
  if (sc === 'map' && S.day) { syncUwBtn(false, false); drawMapScene(dt); }
  else if (sc === 'fish' && S.fish && gl3dSpot()) {
    const D = S.day, F = S.fish;
    const uwPhase = !!((F.phase === 'retrieve' && F.lureP) || (F.phase === 'fight' && F.fight && !(F.fight.jump > 0)));
    const uwAllowed = S.settings.uwcam !== false && uwPhase;
    const uwCollapse = L.H < 700;
    const uwCompact = !L.wide || L.H < 700;
    const uwRect = uwCompact
      ? { x: L.R.x + 8, y: L.R.y + L.R.h - 90, w: 128, h: 82 }
      : { x: L.R.x + 14, y: L.R.y + L.R.h - 190, w: 270, h: 176 };
    const uw = uwAllowed && (!uwCollapse || st.uwExpanded) ? uwRect : null;
    syncUwBtn(uwAllowed && uwCollapse, st.uwExpanded);
    renderSpot3D({ lakeId: D.lake, spotId: S.fish.spot, month: D.month, clock: D.clock, weather: D.weather, R: L.R, W: L.W, H: L.H, dt, reduced: S.ui.reduced, fish: S.fish, gen: game.generating(), eagle: !!(D.eagle && D.eagle.spot === S.fish.spot), jellyActive: (D.jellyRem || 0) > 0, underwater: uw });
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    drawSpot(ctx, L.R, L.SR, dt, { dpr: L.dpr, reduced: S.ui.reduced, overlay: { project: spotToScreen, underwater: underwaterRect() } });
  }
  else if (sc === 'fish' && S.fish) { syncUwBtn(false, false); ctx.fillStyle = '#0E2233'; ctx.fillRect(0, 0, L.W, L.H); drawSpot(ctx, L.R, L.SR, dt, { dpr: L.dpr, reduced: S.ui.reduced }); }
  else if (sc === 'weighin' || sc === 'results') { syncUwBtn(false, false); st.backdrop = drawWeighIn(ctx, L.W, L.H, st.t, S.ui.reduced); if (sc === 'results' && winning()) confetti(); else st.confettiInfo = null; }
  else { syncUwBtn(false, false); st.confettiInfo = null; drawTitle(ctx, L.W, L.H, st.t, S.ui.reduced || sc !== 'title'); }
  if (sc === 'fish' && S.fish && S.fish.phase === 'fight') statusHint();
  if (sc === 'map' || sc === 'fish') {
    const h = JSON.stringify([S.day && S.day.clock, S.day && S.day.boat.at, S.day && S.day.livewell.length, S.day && S.day.culled.length, S.fish && S.fish.phase]);
    if (h !== st.lastHUD) { st.lastHUD = h; ui.renderHUD(); if (sc === 'map') ui.renderMapbar(); if (sc === 'fish') ui.renderFishbar(); }
  }
}

// ---------- map ----------
const GLYPH = { cove: 'V', flat: 'F', docks: 'D', point: 'P', brush: 'B', grass: 'G', channel: 'C', riprap: 'R', tailrace: 'T', creek: 'K', island: 'I', open: 'O', ramp: 'R' };
// 3D is used for the lake when three.js is up and the lake's terrain is decoded
const gl3d = () => glActive() && G.S.day && mapReady(G.S.day.lake);
const gl3dSpot = () => glActive() && G.S.day && mapReady(G.S.day.lake);
function drawMapScene(dt) {
  const S = G.S, D = S.day, Lk = getLake(D.lake);
  if (!demHeights(D.lake) && !st.demWait) { st.demWait = true; loadDem(D.lake).then(() => { st.demWait = false; L.mapKey = ''; kick(); }); }
  let v = L.view;
  const three = gl3d();
  if (three) {
    let bx = D.boat.x, by = D.boat.y, ang = D.boat.ang || 0;
    if (D.run) { const t = S.ui.reduced ? D.run.t : easeIO(D.run.t); const p = pathPoint(D.run.path, t); bx = p.x; by = p.y; ang = p.ang; }
    renderMap3D({ lakeId: D.lake, month: D.month, clock: D.clock, weather: D.weather, rect: L.view.rect, portrait: L.portrait, W: L.W, H: L.H, dt, reduced: S.ui.reduced, boat: { x: bx, y: by, ang }, run: D.run });
    st.glDrawn = D.lake;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    // overlay positions come from the 3D camera; landmarks sit on the terrain
    v = { ...L.view, toS: (x, y) => projectMap(x, y), ang: (a) => (L.portrait ? a + Math.PI / 2 : a), s: mapScalePx() };
  } else {
    const key = `${D.lake}|${L.W}x${L.H}|${L.dpr}|${D.month}|${L.portrait}|${!!demHeights(D.lake)}`;
    if (L.mapKey !== key) { L.map = renderMap(Lk, v, L.dpr, D.month, L.W, L.H); L.mapKey = key; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(L.map, 0, 0); ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
  }
  const night = isNight(D.clock, D.month);
  if (night && !three) { ctx.fillStyle = 'rgba(10,16,40,0.42)'; ctx.fillRect(0, 0, L.W, L.H); }
  // Garvan Holiday Lights after dark (mid-Nov–Dec)
  if (D.lake === 'hamilton' && (D.month === 12 || D.month === 11) && D.clock > D.sun.set) {
    const lm = Lk.def.landmarks.find((x) => x.id === 'garvan'); const r = makeRng(9);
    for (let i = 0; i < 120; i++) { const [x, y] = v.toS(lm.x + r.range(-60, 60), lm.y - 50 + r.range(-40, 50)); ctx.fillStyle = r.pick(['#F2A541', '#FF5A5A', '#4FC3FF', '#F6F3EC', '#5FD38A']); ctx.globalAlpha = S.ui.reduced ? 0.9 : 0.5 + 0.5 * Math.sin(st.t * 3 + i); ctx.fillRect(x, y, 2.5, 2.5); }
    ctx.globalAlpha = 1;
  }
  const pts = []; const labels = []; const pinStates = [];
  const exclusions = [{ x0: 0, y0: 0, x1: L.W, y1: L.hud + 2 }];
  const domBox = (sel) => {
    const el = document.querySelector(sel);
    if (!el || el.hidden) return null;
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? { x0: b.x - 4, y0: b.y - 4, x1: b.x + b.width + 4, y1: b.y + b.height + 4 } : null;
  };
  const mapbarBox = domBox('#mapbar'); if (mapbarBox) exclusions.push(mapbarBox);
  const lakePillRaw = domBox('#mapbar .lakename');
  const lakePillBox = lakePillRaw && (!mapbarBox || lakePillRaw.y1 < mapbarBox.y0) ? lakePillRaw : null;
  if (lakePillBox) exclusions.push(lakePillBox);
  // W5-S3-20 / W6-S4-12: the selected pin's screen point; the desktop #card is docked once the spot and landmark pins
  // are placed (below), then its rect is a hard exclusion (no label, not even the forced pri >= 9 fallback, behind it)
  let selPin = null;
  if (st.sel && st.sel.startsWith('lm:')) {
    const lm = Lk.def.landmarks.find((x) => 'lm:' + x.id === st.sel);
    if (lm) selPin = three ? projectMap(lm.x, lm.y, mapHeight(lm.x, lm.y)) : v.toS(lm.x, lm.y);
  } else if (st.sel) { const p = Lk.allPoints().find((q) => q.id === st.sel); if (p) selPin = v.toS(p.x, p.y); }
  const statusBox = domBox('#status'); if (statusBox) exclusions.push(statusBox);
  const sp = (p) => v.toS(p.x, p.y);
  // boat screen position (when parked, offset 20 px toward open water so the active spot pin pictogram stays 100% readable)
  let bx = D.boat.x, by = D.boat.y, ang = D.boat.ang || 0;
  if (D.run) {
    const t = S.ui.reduced ? D.run.t : easeIO(D.run.t); const p = pathPoint(D.run.path, t); bx = p.x; by = p.y; ang = p.ang; D.boat.ang = ang;
  }
  const [boatSx, boatSy] = v.toS(bx, by);
  const mapMinX = 16 + L.safe.l, mapMaxX = L.W - 16 - L.safe.r, mapMinY = L.hud + 16, mapMaxY = L.H - Math.max(L.wide || L.shortLand ? 16 : 76, L.mapBottom + 12);
  const visible = Lk.allPoints().filter((p) => p.id === 'ramp' || D.spots[p.id].revealed);
  const spotProj = visible.map((p) => { const [x, y] = sp(p); return { p, x, y }; });
  let boatDrawX = boatSx, boatDrawY = boatSy, boatDrawAng = null, boatOffUx = 0, boatOffUy = 0, boatOffsetPx = 0;
  if (!D.run) {
    const OFF_PX = 20;
    const otherPins = spotProj.filter((s) => s.p.id !== D.boat.at);
    let bestDir = null, bestScore = -1e9;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const ca = Math.cos(a), sa2 = Math.sin(a);
      let waterDepth = 0;
      for (const d of [10, 22, 36]) {
        const px = bx + ca * d, py = by + sa2 * d;
        if (Lk.water(px, py)) waterDepth += 1 + Math.min(2, Lk.shoreDist(px, py) / 14);
      }
      const [psx, psy] = v.toS(bx + ca * 18, by + sa2 * 18);
      const sl = Math.hypot(psx - boatSx, psy - boatSy);
      if (sl < 1e-3) continue;
      const ux = (psx - boatSx) / sl, uy = (psy - boatSy) / sl;
      const cx = boatSx + ux * OFF_PX, cy = boatSy + uy * OFF_PX;
      if (cx < mapMinX + 6 || cx > mapMaxX - 6 || cy < mapMinY + 6 || cy > mapMaxY - 6) continue;
      let minOther = 1e9;
      for (const op of otherPins) { const d = Math.hypot(cx - op.x, cy - op.y); if (d < minOther) minOther = d; }
      const pinPenalty = minOther < 26 ? (26 - minOther) * 0.45 : 0;
      const score = waterDepth - pinPenalty;
      if (score > bestScore) { bestScore = score; bestDir = [ux, uy, cx, cy]; }
    }
    if (!bestDir) {
      const ux = boatSx > L.W * 0.5 ? -1 : 1, uy = 0;
      bestDir = [ux, uy, clamp(boatSx + ux * OFF_PX, mapMinX + 6, mapMaxX - 6), clamp(boatSy, mapMinY + 6, mapMaxY - 6)];
    }
    [boatOffUx, boatOffUy, boatDrawX, boatDrawY] = bestDir;
    boatOffsetPx = Math.hypot(boatDrawX - boatSx, boatDrawY - boatSy);
    // orient parked boat broadside to the pin-to-water vector so its narrow beam sits beside the pin without touching the pictogram
    boatDrawAng = Math.atan2(boatOffUy, boatOffUx) + Math.PI / 2;
  }
  const boatBox = { x0: boatDrawX - 20, y0: boatDrawY - 20, x1: boatDrawX + 20, y1: boatDrawY + 20 };
  exclusions.push(boatBox);
  const compassBox = { x0: L.W - 58 - L.safe.r, y0: L.hud + 10, x1: L.W - 10 - L.safe.r, y1: L.hud + 58 };
  exclusions.push(compassBox);
  const mi = 1000 / Lk.miles * v.s;
  const scaleSx = 16 + L.safe.l, scaleSy = !L.wide && !L.shortLand && mapbarBox ? Math.min(L.H - 78 - L.safe.b, Math.round(mapbarBox.y0 - 12)) : L.H - (L.wide || L.shortLand ? 76 : 78) - L.safe.b;
  const scaleBox = { x0: scaleSx - 4, y0: scaleSy - 22, x1: scaleSx + Math.max(mi, 52) + 6, y1: scaleSy + 8 };
  exclusions.push(scaleBox);
  // selection A* route preview (drawn under pins/boat; mid-path run-minute pill reserved in exclusions)
  let routePreview = null, routePill = null;
  if (st.sel && !st.sel.startsWith('lm:') && !D.run && st.sel !== D.boat.at) {
    const to = Lk.spot(st.sel);
    if (to) {
      const path = route(Lk, D.boat, to);
      const min = game.runMinutes(D.boat, to);
      // the screen polyline the preview strokes (61 arc-length samples on the 3D map, the A* vertices in 2D)
      const scr = three ? Array.from({ length: 61 }, (_, k) => { const q = pathPoint(path, k / 60); return v.toS(q.x, q.y); }) : path.pts.map((q) => v.toS(q[0], q[1]));
      const traceRoute = () => {
        ctx.beginPath();
        scr.forEach(([qx, qy], i) => (i ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy)));
      };
      const showSwath = D.lake === 'ouachita' || Lk.spots.some((s) => s.hidden && D.spots[s.id] && !D.spots[s.id].revealed);
      if (showSwath) {
        const sweepR = S.profile.upgrades.sonar ? 120 : 60;
        ctx.save();
        ctx.strokeStyle = 'rgba(95,211,138,0.16)';
        ctx.lineWidth = Math.max(18, sweepR * 2 * v.s);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        traceRoute(); ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(14,34,51,0.55)'; ctx.lineWidth = 4.4;
      traceRoute(); ctx.stroke();
      ctx.strokeStyle = 'rgba(246,243,236,0.92)'; ctx.lineWidth = 2.2; ctx.setLineDash([7, 5]);
      traceRoute(); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      const midPt = pathPoint(path, 0.5);
      const [mx0, my0] = v.toS(midPt.x, midPt.y);
      const pillTxt = `${min} min`;
      ctx.font = '700 11px system-ui, sans-serif';
      const pw = Math.ceil(ctx.measureText(pillTxt).width + 14), ph = 20;
      const pmx = clamp(mx0, pw / 2 + 8, L.W - pw / 2 - 8);
      const pmy = clamp(my0, L.hud + ph / 2 + 6, L.H - (L.wide ? 24 : 74) - ph / 2);
      routePill = { txt: pillTxt, x: pmx, y: pmy, w: pw, h: ph, box: { x0: pmx - pw / 2 - 2, y0: pmy - ph / 2 - 2, x1: pmx + pw / 2 + 2, y1: pmy + ph / 2 + 2 } };
      exclusions.push(routePill.box);
      routePreview = { to: st.sel, min, pts: path.pts.length, mid: [Math.round(pmx), Math.round(pmy)], sonarSwath: showSwath, trace: scr }; // trace: the stroked screen polyline, for the measured W6-S4-12 guard
    }
  }
  st.routePreview = routePreview;
  // spotProj and map bounds were computed above so parked-boat offsetting and landmark repulsion share one projection
  // island markers (deterministic pairwise collision offsetting so Ouachita 24/25, 31/32 never overlap)
  const markerPos = Lk.markers.map((m) => { const [x, y] = sp(m); return { m, ax: x, ay: y, x, y }; });
  const markerMinSep = 19;
  for (let iter = 0; iter < 16; iter++) {
    let moved = false;
    for (let i = 0; i < markerPos.length; i++) {
      for (let j = i + 1; j < markerPos.length; j++) {
        const a = markerPos[i], b = markerPos[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < markerMinSep) {
          const ux = d > 1e-3 ? dx / d : 1, uy = d > 1e-3 ? dy / d : 0;
          const push = (markerMinSep - d) * 0.52;
          a.x = clamp(a.x - ux * push, mapMinX, mapMaxX);
          a.y = clamp(a.y - uy * push, mapMinY, mapMaxY);
          b.x = clamp(b.x + ux * push, mapMinX, mapMaxX);
          b.y = clamp(b.y + uy * push, mapMinY, mapMaxY);
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  const markerBoxes = [];
  const markerMeta = [];
  ctx.font = '700 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const mk of markerPos) {
    const { m, x, y, ax, ay } = mk;
    const mb = { x0: x - 11, y0: y - 11, x1: x + 11, y1: y + 11 };
    markerBoxes.push(mb); exclusions.push(mb);
    markerMeta.push({ n: m.n, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ax: Math.round(ax * 10) / 10, ay: Math.round(ay * 10) / 10 });
    ctx.fillStyle = '#F6F3EC'; ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 8, y); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(20,40,58,0.45)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#14283A'; ctx.fillText(String(m.n), x, y + 0.5);
  }
  st.mapMarkers = markerMeta;
  // landmarks: deterministic land-side screen-space repulsion (>= 24 px desktop / >= 34 px portrait mobile from spot pins),
  // 1 px leader tick when displaced > 14 px, and elevated 18x18 inline-SVG-style badges at pri:5 for Hero Dams and Parks.
  const lmSpotSep = L.portrait ? 35 : 25;
  const lmPeerSep = L.portrait ? 26 : 22;
  const placedLandmarks = [];
  const landmarkMeta = [];
  const toScreenLm = (lx, ly) => (three ? projectMap(lx, ly, mapHeight(lx, ly)) : v.toS(lx, ly));
  for (const lm of Lk.def.landmarks) {
    const [ax, ay] = toScreenLm(lm.x, lm.y);
    const isHero = lm.kind === 'dam' || lm.kind === 'park';
    const size = isHero ? 18 : 14;
    let x = clamp(ax, mapMinX, mapMaxX), y = clamp(ay, mapMinY, mapMaxY);
    const minSpotD = (cx, cy) => spotProj.reduce((bd, s) => Math.min(bd, Math.hypot(cx - s.x, cy - s.y)), 1e9);
    const minLmD = (cx, cy) => placedLandmarks.reduce((bd, o) => Math.min(bd, Math.hypot(cx - o.x, cy - o.y)), 1e9);
    const inBounds = (cx, cy) => cx >= mapMinX && cx <= mapMaxX && cy >= mapMinY && cy <= mapMaxY;
    if (minSpotD(x, y) < lmSpotSep || minLmD(x, y) < lmPeerSep) {
      // probe 16 lake-space directions around landmark to identify land-side screen vectors
      const landDirs = [];
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const px = lm.x + Math.cos(a) * 18, py = lm.y + Math.sin(a) * 18;
        if (!Lk.water(px, py)) {
          const [sx, sy] = toScreenLm(px, py);
          const dl = Math.hypot(sx - ax, sy - ay);
          if (dl > 1e-3) landDirs.push([(sx - ax) / dl, (sy - ay) / dl]);
        }
      }
      // vector pointing away from nearest colliding spot pin
      let nearS = null, nearD = 1e9;
      for (const s of spotProj) { const d = Math.hypot(ax - s.x, ay - s.y); if (d < nearD) { nearD = d; nearS = s; } }
      let awayX = 0, awayY = -1;
      if (nearS && nearD > 1e-3) { awayX = (ax - nearS.x) / nearD; awayY = (ay - nearS.y) / nearD; }
      let best = null;
      for (let r = 8; r <= 96 && !best; r += 4) {
        let bestScore = -1e9;
        for (let k = 0; k < 24; k++) {
          const ang = (k / 24) * Math.PI * 2;
          const ux = Math.cos(ang), uy = Math.sin(ang);
          const cx = ax + ux * r, cy = ay + uy * r;
          if (!inBounds(cx, cy)) continue;
          if (minSpotD(cx, cy) < lmSpotSep || minLmD(cx, cy) < lmPeerSep) continue;
          let landAlign = 0;
          if (landDirs.length) {
            landAlign = -1;
            for (const [lx2, ly2] of landDirs) { const dot = ux * lx2 + uy * ly2; if (dot > landAlign) landAlign = dot; }
          }
          const awayDot = ux * awayX + uy * awayY;
          const score = landAlign * 2.5 + awayDot * 0.9 - (Math.hypot(cx - ax, cy - ay) * 0.01);
          if (score > bestScore) { bestScore = score; best = { x: cx, y: cy }; }
        }
      }
      if (best) { x = best.x; y = best.y; }
    }
    const displaced = Math.hypot(x - ax, y - ay);
    const hasLeader = displaced > 14;
    if (hasLeader) {
      ctx.save();
      ctx.strokeStyle = 'rgba(20,40,58,0.55)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x, y); ctx.stroke();
      ctx.strokeStyle = '#EDE3C8'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = '#EDE3C8'; ctx.strokeStyle = '#14283A'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ax, ay, 2.2, 0, 7); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    placedLandmarks.push({ id: lm.id, x, y });
    pts.push({ id: 'lm:' + lm.id, x, y, r: isHero ? 22 : 20 });
    const lmVisited = !!(S.profile.journal.landmarks && S.profile.journal.landmarks[`${D.lake}:${lm.id}`]);
    drawLandmarkBadge(ctx, lm.kind, x, y, size, isHero, lmVisited);
    const pri = st.sel === 'lm:' + lm.id ? 9 : isHero ? 5 : 1;
    labels.push({ text: lm.label, x, y, dy: isHero ? 20 : 18, fg: '#EDE3C8', bg: isHero ? 'rgba(46,38,28,0.92)' : 'rgba(62,53,40,0.85)', pri, kind: 'landmark' });
    landmarkMeta.push({
      id: lm.id, label: lm.label, kind: lm.kind, hero: isHero, size, pri, visited: lmVisited,
      x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10,
      ax: Math.round(ax * 10) / 10, ay: Math.round(ay * 10) / 10,
      displaced: Math.round(displaced * 10) / 10, leader: hasLeader,
      minSpotDist: Math.round(minSpotD(x, y) * 10) / 10,
    });
  }
  st.mapLandmarks = landmarkMeta;
  // eagle
  if (D.eagle) { const e = Lk.spot(D.eagle.spot); const [x, y] = sp(e); const a = S.ui.reduced ? 0 : st.t * 0.8; eagleIcon(x + Math.cos(a) * 26, y - 20 + Math.sin(a) * 10); }
  // spots (non-color-only state cues + muted ochre #D89A48 fresh fill per CD-WF2-03)
  for (const { p, x, y } of spotProj) {
    pts.push({ id: p.id, x, y, r: L.wide ? 22 : 26 });
    const sel = st.sel === p.id;
    const isRamp = p.id === 'ramp';
    const closed = p.type === 'tailrace' && game.generating();
    const spSt = isRamp ? null : (D.spots[p.id] || {});
    const pressured = !!(spSt && spSt.pressure > 0.3);
    const fished = !!(spSt && (spSt.fished || spSt.pressure > 0));
    const scanned = !!(spSt && spSt.scan && D.clock < spSt.scan.until);
    const partnerPick = !!(S.event && S.event.chapter === 'ch1' && !S.profile.onboarded && p.id === 'c-bluff' && !fished);
    const pinR = sel ? 14 : 12;
    const fill = isRamp ? '#9C7A55' : closed ? '#9A2A1C' : p.hidden ? '#5C7A3A' : pressured ? '#BD8842' : '#D89A48';
    const closedOverlay = closed;
    const pressuredRing = pressured && !closed;
    const revealedHalo = !!p.hidden && !closed;
    pinStates.push({ id: p.id, x: Math.round(x), y: Math.round(y), fill, pressured, fished, scanned, scanBand: scanned ? spSt.scan.depthBand : null, partnerPick, closed, hidden: !!p.hidden, ramp: isRamp, closedOverlay, pressuredRing, revealedHalo });
    if (partnerPick) {
      ctx.save();
      ctx.strokeStyle = 'rgba(14,34,51,0.7)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, pinR + 4.5, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, pinR + 8.5, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, pinR + 4.5, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, pinR + 8.5, 0, 7); ctx.stroke();
      ctx.restore();
    }
    if (pressuredRing) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#14283A'; ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.arc(x, y, pinR + 4.5, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#EDE3C8'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(x, y, pinR + 4.5, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    if (revealedHalo) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#14283A'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.arc(x, y, pinR + (pressuredRing ? 8 : 4.5), 0, 7); ctx.stroke();
      ctx.strokeStyle = '#A8E6B0'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(x, y, pinR + (pressuredRing ? 8 : 4.5), 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#14283A'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, pinR, 0, 7); ctx.fill(); ctx.stroke();
    pinIcon(p.type, x, y, isRamp || p.hidden || closed ? '#F6F3EC' : '#14283A');
    if (closedOverlay) {
      // diagonal prohibition slash across the pin + 'X' badge (non-color-only, W5-S5-03)
      const sr = pinR * 0.76;
      ctx.save();
      ctx.strokeStyle = '#14283A'; ctx.lineWidth = 4.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - sr, y - sr); ctx.lineTo(x + sr, y + sr); ctx.stroke();
      ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.moveTo(x - sr, y - sr); ctx.lineTo(x + sr, y + sr); ctx.stroke();
      const bx = x + pinR * 0.78, by = y - pinR * 0.78;
      ctx.fillStyle = '#9A2A1C'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(bx, by, 6, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#FFFFFF'; ctx.font = '800 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('X', bx, by + 0.5);
      ctx.restore();
    }
    if (revealedHalo) {
      // top-left sonar diamond pip (non-color-only, W5-S5-03)
      const dx2 = x - pinR * 0.82, dy2 = y - pinR * 0.82;
      ctx.save();
      ctx.fillStyle = '#14283A'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(dx2, dy2 - 5.5); ctx.lineTo(dx2 + 5.5, dy2); ctx.lineTo(dx2, dy2 + 5.5); ctx.lineTo(dx2 - 5.5, dy2); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    if (fished && !closed) {
      // subtle fished-today check pip (non-color-only)
      const cx = x + pinR * 0.78, cy = y - pinR * 0.78;
      ctx.save();
      ctx.fillStyle = '#14283A'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, 7); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(cx - 2.6, cy + 0.2); ctx.lineTo(cx - 0.6, cy + 2.2); ctx.lineTo(cx + 2.8, cy - 2.0); ctx.stroke();
      ctx.restore();
    }
    if (scanned && !closed) {
      // non-color-only live sonar scan wave badge at lower-right rim of pin (W2-S5-02)
      const sx3 = x + pinR * 0.82, sy3 = y + pinR * 0.82;
      ctx.save();
      ctx.fillStyle = '#14283A'; ctx.strokeStyle = '#8FC6DA'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(sx3, sy3, 5.5, 0, 7); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(sx3 - 1.2, sy3 + 1.2, 2.4, -Math.PI * 0.55, 0.05); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx3 - 1.2, sy3 + 1.2, 4.3, -Math.PI * 0.55, 0.05); ctx.stroke();
      ctx.restore();
    }
    if (partnerPick) {
      // luminous cream-white star badge (non-color-only)
      const sx2 = x - pinR * 0.82, sy2 = y - pinR * 0.82;
      ctx.save();
      ctx.fillStyle = '#14283A'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(sx2, sy2, 6.5, 0, 7); ctx.fill(); ctx.stroke();
      drawStar(ctx, sx2, sy2, 4.6, 2.0, '#F6F3EC');
      ctx.restore();
    }
    if (sel) { ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 3; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(x, y, 20, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
    const txt = partnerPick ? `${p.name} · Partner pick` : isRamp ? Lk.ramp.name : p.name;
    const spotPri = sel ? 10 : partnerPick ? 8 : (closed || (D.eagle && D.eagle.spot === p.id)) ? 6 : isRamp ? 4 : (scanned || fished) ? 3.5 : 3;
    labels.push({ text: txt, x, y, dy: L.portrait ? -24 : 24, fg: '#F6F3EC', bg: 'rgba(14,34,51,0.86)', pri: spotPri, kind: isRamp ? 'ramp' : 'spot' });
  }
  st.mapPins = pinStates;
  dockCard(selPin, mapbarBox, pts);
  const cardBox = domBox('#card'); if (cardBox) exclusions.push({ ...cardBox, hard: true });
  st.mapLabels = placeLabels(labels, pts, exclusions, mapbarBox);
  st.mapExclusions = { boat: boatBox, compass: compassBox, scale: scaleBox, mapbar: mapbarBox, lakePill: lakePillBox, card: cardBox, cardDock: cardBox ? st.cardDock || 'right' : null, selPin: selPin ? [Math.round(selPin[0] * 10) / 10, Math.round(selPin[1] * 10) / 10] : null, status: statusBox, markers: markerBoxes, routePill: routePill ? routePill.box : null };
  // mid-path route preview pill (drawn on top of pins/lines)
  if (routePill) {
    ctx.save();
    ctx.fillStyle = 'rgba(14,34,51,0.92)'; ctx.strokeStyle = '#D89A48'; ctx.lineWidth = 1.5;
    roundPill(ctx, routePill.x - routePill.w / 2, routePill.y - routePill.h / 2, routePill.w, routePill.h, 10);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#F6F3EC'; ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(routePill.txt, routePill.x, routePill.y + 0.5);
    ctx.restore();
  }
  // boat (running or parked)
  if (D.run) {
    if (three) { // dashed route drawn through projected points, densified so it follows the water in perspective
      ctx.strokeStyle = 'rgba(246,243,236,0.55)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath();
      for (let k = 0; k <= 60; k++) { const q = pathPoint(D.run.path, k / 60); const [qx, qy] = v.toS(q.x, q.y); k ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy); }
      ctx.stroke(); ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = 'rgba(246,243,236,0.5)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath();
      D.run.path.pts.forEach((q, i) => { const [x, y] = v.toS(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]);
    }
    if (!three) { const [wx, wy] = v.toS(bx, by); ctx.strokeStyle = 'rgba(246,243,236,0.6)'; ctx.lineWidth = 2; const sa = v.ang(ang);
      ctx.beginPath(); ctx.moveTo(wx - Math.cos(sa - 0.35) * 30, wy - Math.sin(sa - 0.35) * 30); ctx.lineTo(wx, wy); ctx.lineTo(wx - Math.cos(sa + 0.35) * 30, wy - Math.sin(sa + 0.35) * 30); ctx.stroke(); }
  }
  if (!D.run) {
    // subtle boat-here collar around the active parked spot pin + clean tether to the open-water offset boat
    const herePin = spotProj.find((s) => s.p.id === D.boat.at);
    const pinR = st.sel === D.boat.at ? 14 : 12;
    if (herePin) {
      ctx.save();
      ctx.strokeStyle = 'rgba(14,34,51,0.72)'; ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.arc(herePin.x, herePin.y, pinR + 3, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(herePin.x, herePin.y, pinR + 3, 0, 7); ctx.stroke();
      ctx.strokeStyle = 'rgba(246,243,236,0.75)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(herePin.x + boatOffUx * (pinR + 3), herePin.y + boatOffUy * (pinR + 3)); ctx.lineTo(boatDrawX - boatOffUx * 5, boatDrawY - boatOffUy * 5); ctx.stroke();
      ctx.restore();
    }
    drawBoat(ctx, boatDrawX, boatDrawY, boatDrawAng, L.wide ? 26 : 22);
  } else if (!three) {
    drawBoat(ctx, boatDrawX, boatDrawY, v.ang(ang), L.wide ? 26 : 22);
  } else { // at map scale a real-size boat is a pixel: mark it with the boat icon (heading from the projected route)
    const [hx, hy] = v.toS(bx + Math.cos(ang) * 4, by + Math.sin(ang) * 4); const sa = Math.atan2(hy - boatDrawY, hx - boatDrawX);
    drawBoat(ctx, boatDrawX, boatDrawY, sa, L.wide ? 28 : 24);
  }
  const dbg3 = three ? mapDebug() : null;
  st.boatOverlay = {
    parked: !D.run,
    at: D.boat.at,
    pinX: Math.round(boatSx * 10) / 10,
    pinY: Math.round(boatSy * 10) / 10,
    drawX: Math.round(boatDrawX * 10) / 10,
    drawY: Math.round(boatDrawY * 10) / 10,
    offsetPx: Math.round(boatOffsetPx * 10) / 10,
    boat3dVisible: dbg3 ? !!dbg3.boat3dVisible : false,
    wakeActive: dbg3 ? !!dbg3.wakeActive : false,
  };
  // compass and scale
  compass(L.W - 34 - L.safe.r, L.hud + 34, v.portrait);
  ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(scaleSx, scaleSy); ctx.lineTo(scaleSx + mi, scaleSy); ctx.stroke(); ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'left'; label('1 mile', scaleSx + mi / 2, scaleSy - 10, '#F6F3EC', 'rgba(14,34,51,0.75)');
  ctx.textAlign = 'center';
  L.pts = pts;
}
// Single-weight inline-SVG path icons for map landmark badges (matches ui.js LM_ICON_PATHS; zero raw Unicode symbols).
const LM_PATHS = {
  dam: 'M3 16V8h18v8M6 16v-5m4 5v-5m4 5v-5m4 5v-5M2 16h20',
  park: 'M12 3L6 12h3.5L5 18h14l-4.5-6H18L12 3zM12 18v3',
  house: 'M4 11l8-6 8 6v8H4v-8zM9 19v-5h6v5',
  garden: 'M12 6a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM12 11v8M8 14c1.5 0 3 1 4 2M16 14c-1.5 0-3 1-4 2',
  hatchery: 'M4 12c3-4 8-5 13-2l3-2v8l-3-2c-5 3-10 2-13-2z',
  creek: 'M4 9c3-2 5 2 8 0s5 2 8 0M4 15c3-2 5 2 8 0s5 2 8 0',
  town: 'M5 19V9l7-4 7 4v10H5zM10 14h4',
  crystal: 'M12 3l6 6-6 12-6-12 6-6zM12 3v18',
};
const lmPathCache = {};
function drawLandmarkBadge(c, kind, x, y, size, hero, visited) {
  const half = size / 2;
  c.save();
  c.fillStyle = hero ? '#3E2F20' : '#5B4632';
  c.strokeStyle = hero ? '#D89A48' : '#EDE3C8';
  c.lineWidth = hero ? 1.8 : 1.4;
  roundPill(c, x - half, y - half, size, size, hero ? 4 : 3);
  c.fill(); c.stroke();
  const d = LM_PATHS[kind] || LM_PATHS.town;
  const sc = (size - 4) / 24;
  c.translate(x - (size - 4) / 2, y - (size - 4) / 2);
  c.scale(sc, sc);
  c.strokeStyle = '#F6F3EC';
  c.lineWidth = hero ? 2.2 : 2.5;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (typeof Path2D !== 'undefined') {
    const p2d = lmPathCache[kind] || (lmPathCache[kind] = new Path2D(d));
    c.stroke(p2d);
  }
  c.restore();
  if (visited) {
    const cx = x + half * 0.85, cy = y - half * 0.85;
    c.save();
    c.fillStyle = '#245C32'; c.strokeStyle = '#F6F3EC'; c.lineWidth = 1.3;
    c.beginPath(); c.arc(cx, cy, 4.8, 0, 7); c.fill(); c.stroke();
    c.strokeStyle = '#F6F3EC'; c.lineWidth = 1.5; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(cx - 2.2, cy + 0.2); c.lineTo(cx - 0.5, cy + 1.9); c.lineTo(cx + 2.4, cy - 1.8); c.stroke();
    c.restore();
  }
}
// Cover-type pictograms inside the map pins (shape, not just colour or a letter).
function pinIcon(type, x, y, col) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const L = (pts) => { ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.stroke(); };
  switch (type) {
    case 'docks': L([[-6, -1], [0, -6], [6, -1]]); ctx.fillRect(-4.5, -1, 9, 1.8); L([[-3.5, 1], [-3.5, 5]]); L([[3.5, 1], [3.5, 5]]); break;
    case 'brush': L([[0, 5], [0, -5]]); L([[0, 1], [-5, -3]]); L([[0, 1], [5, -3]]); L([[0, -2], [-3, -6]]); L([[0, -2], [3, -6]]); break;
    case 'point': ctx.beginPath(); ctx.moveTo(-6, 4); ctx.lineTo(0, -5); ctx.lineTo(6, 4); ctx.closePath(); ctx.fill(); break;
    case 'grass': for (const dx of [-4, 0, 4]) L([[dx, 5], [dx + (dx ? dx * 0.4 : 0), -4]]); break;
    case 'riprap': case 'tailrace': for (const [a, b, r] of [[-3, 2, 2.6], [3, 2, 2.6], [0, -2.5, 2.6]]) { ctx.beginPath(); ctx.arc(a, b, r, 0, 7); ctx.fill(); } if (type === 'tailrace') { ctx.strokeStyle = col; L([[-6, 6], [6, 6]]); } break;
    case 'channel': L([[-6, -3], [-1, -3], [-1, 3], [6, 3]]); break;
    case 'cove': ctx.beginPath(); ctx.arc(0, -1, 5, 0, Math.PI); ctx.stroke(); L([[-5, -1], [-5, -5]]); L([[5, -1], [5, -5]]); break;
    case 'flat': L([[-6, -2], [6, -2]]); L([[-6, 2], [6, 2]]); break;
    case 'creek': L([[-6, -4], [-2, -1], [2, -3], [6, 1]]); L([[-6, 2], [-2, 5], [2, 3], [6, 6]]); break;
    case 'island': ctx.beginPath(); ctx.ellipse(0, 3, 6, 2.2, 0, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(-3, 2); ctx.lineTo(0, -6); ctx.lineTo(3, 2); ctx.closePath(); ctx.fill(); break;
    case 'open': ctx.beginPath(); ctx.arc(0, 3, 5.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 6, 5.5, Math.PI * 1.2, Math.PI * 1.8); ctx.stroke(); break;
    case 'ramp':
      ctx.beginPath(); ctx.arc(0, -4.5, 1.8, 0, 7); ctx.stroke();
      L([[0, -2.5], [0, 5.5]]); L([[-3.5, -0.8], [3.5, -0.8]]);
      ctx.beginPath(); ctx.arc(0, 1.2, 4.6, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke();
      break;
    default: ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(GLYPH[type] || '?', 0, 0.5);
  }
  ctx.restore();
}
function winning() { const E = G.S.event; return !!(E && E.outcome && (E.outcome.champion || E.outcome.rank === 1)); }
// 64-piece Golden-Hour Pavilion foil in analogous antique brass, luminous gold, ivory, and lodge bronze (W4-S3-03 / CD-WF4-05).
const PAVILION_FOIL = ['#D4AF37', '#F2A541', '#F6F3EC', '#9C7A55'];
const FOIL_COUNT = 64;
const FOIL_BURST_S = 0.35;
function confetti() {
  const red = G.S.ui.reduced;
  const age = st.frozen != null ? Math.max(0, st.frozen / 1000) : Math.max(0, st.t - (st.confettiStart || 0));
  const corners = [];
  for (let i = 0; i < FOIL_COUNT; i++) {
    const h1 = ((i * 2654435761) >>> 0) / 4294967295;
    const h2 = (((i + 17) * 2246822519) >>> 0) / 4294967295;
    const h3 = (((i + 53) * 3266489917) >>> 0) / 4294967295;
    const col = PAVILION_FOIL[(i + (i >> 2)) % PAVILION_FOIL.length];
    const fw = 5.5 + h3 * 4.5, fh = 3.0 + h2 * 2.2;
    let x, y, rot, sy = 1, alpha = 0.92;
    if (red) {
      // Static corner-framed accents (16 per corner, framing the central Pavilion card cleanly)
      const q = i & 3;
      const idx = i >> 2;
      const gx = (idx % 4 + 0.35 + h1 * 0.45) / 4;
      const gy = (Math.floor(idx / 4) + 0.35 + h2 * 0.45) / 4;
      const mx = Math.max(56, L.W * 0.20), my = Math.max(68, L.H * 0.22);
      x = (q & 1) ? L.W - 10 - gx * mx : 10 + gx * mx;
      y = (q & 2) ? L.H - 10 - gy * my : 10 + gy * my;
      rot = (h3 - 0.5) * 1.4;
      alpha = 0.82;
      corners.push([Math.round(x), Math.round(y)]);
    } else {
      // 350 ms cubic ease-out launch burst from left/right pavilion eaves -> decelerating flutter
      const side = i % 2 === 0 ? -1 : 1;
      const ox = (side < 0 ? 0.14 : 0.86) * L.W;
      const oy = Math.min(L.H * 0.28, 220);
      const uBurst = clamp(age / FOIL_BURST_S, 0, 1);
      const easeBurst = 1 - Math.pow(1 - uBurst, 3);
      const fanAng = (side < 0 ? -Math.PI * 0.18 : -Math.PI * 0.82) + (h1 - 0.5) * 1.55;
      const burstR = (0.14 + h2 * 0.34) * Math.min(L.W, L.H * 1.25);
      const bx = ox + Math.cos(fanAng) * burstR * easeBurst;
      const by = oy + Math.sin(fanAng) * burstR * 0.72 * easeBurst;
      const tF = Math.max(0, age - FOIL_BURST_S);
      const damp = 1 - Math.exp(-tF * 0.72);
      const fallDist = (44 + h3 * 36) * (damp * 1.55 + tF * 0.36);
      const driftX = side * (12 + h2 * 24) * damp + Math.sin(tF * (1.8 + h1 * 1.4) + i) * (14 * Math.exp(-tF * 0.18) + 6);
      x = ((bx + driftX) % (L.W + 40) + (L.W + 40)) % (L.W + 40) - 20;
      y = ((by + fallDist) % (L.H + 40) + (L.H + 40)) % (L.H + 40) - 20;
      rot = h3 * Math.PI * 2 + age * (1.4 + h1 * 1.8) * (0.45 + 0.55 * Math.exp(-tF * 0.5));
      sy = 0.35 + 0.65 * Math.abs(Math.cos(age * (2.6 + h2 * 2.4) + i));
      alpha = clamp(0.25 + uBurst * 0.70, 0, 0.94);
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, sy);
    ctx.fillStyle = col;
    ctx.fillRect(-fw * 0.5, -fh * 0.5, fw, fh);
    ctx.restore();
  }
  st.confettiInfo = {
    active: true,
    count: FOIL_COUNT,
    palette: PAVILION_FOIL.slice(),
    reduced: !!red,
    mode: red ? 'static-corners' : (age < FOIL_BURST_S ? 'burst' : 'flutter'),
    burstDurMs: Math.round(FOIL_BURST_S * 1000),
    age: Math.round(age * 1000) / 1000,
    cornerFramed: !!red && corners.length === FOIL_COUNT,
  };
}
const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
function drawStar(c, x, y, rOut, rIn, col) {
  c.fillStyle = col; c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? rOut : rIn;
    i ? c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath(); c.fill();
}
function roundPill(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
// W5-S3-20 / W6-S4-12: the desktop side-panel #card (L.wide) docks on the side that hides fewer spot and landmark pins
// (a pin counts when its centre is within CARD_PIN_R px of the card), never over the selected pin; a tie docks right.
// Docked left it stops 12 px above #mapbar. The side is decided once per selection and viewport size, so the card never
// flips while it stays open.
const CARD_PIN_R = 12;
function dockCard(pin, mapbarBox, pts) {
  const el = document.getElementById('card'); if (!el) return;
  const key = el.hidden || !L.wide || !pin ? '' : `${st.sel}|${L.W}x${L.H}|${st.cardDockForce || ''}`;
  if (st.cardDockKey !== key) {
    st.cardDockKey = key;
    let side = 'right';
    if (key && st.cardDockForce) side = st.cardDockForce;
    else if (key) {
      el.classList.remove('dock-left'); el.style.maxHeight = '';
      const b = el.getBoundingClientRect(); // right-docked size; the card-in slide only moves x, which is not read
      const xr = L.W - 12 - L.safe.r, xl = 12 + L.safe.l;
      const hL = mapbarBox ? Math.min(b.height, Math.max(160, mapbarBox.y0 + 4 - 12 - b.top)) : b.height;
      const R = { x0: xr - b.width, x1: xr, y0: b.top, y1: b.top + b.height };
      const Lb = { x0: xl, x1: xl + b.width, y0: b.top, y1: b.top + hL };
      const hides = (q, p) => p.x > q.x0 - CARD_PIN_R && p.x < q.x1 + CARD_PIN_R && p.y > q.y0 - CARD_PIN_R && p.y < q.y1 + CARD_PIN_R;
      const count = (q) => pts.reduce((n, p) => n + (hides(q, p) ? 1 : 0), 0);
      const at = { x: pin[0], y: pin[1] }, sp = pts.find((p) => p.id === st.sel) || at; // a moved landmark badge and its anchor
      const selR = hides(R, sp) || hides(R, at), selL = hides(Lb, sp) || hides(Lb, at);
      side = selR !== selL ? (selR ? 'left' : 'right') : count(Lb) < count(R) ? 'left' : 'right';
    }
    st.cardDock = side;
    el.classList.toggle('dock-left', st.cardDock === 'left');
  }
  let maxH = '';
  if (st.cardDock === 'left' && key && mapbarBox) maxH = `${Math.max(160, Math.floor(mapbarBox.y0 + 4 - 12 - el.getBoundingClientRect().top))}px`;
  if (el.style.maxHeight !== maxH) el.style.maxHeight = maxH;
}
// Greedy label placement: highest priority first; each label tries below, above, right and left of its pin and avoids
// pins, placed labels, boat icon, island markers, compass, scale bar, #mapbar, active #card, #status and route pill.
// Hard boxes (the open #card) are never overlapped, not even by the pri >= 9 forced fallback.
function placeLabels(list, pins, exclusions = [], mapbarBox = null) {
  const fontSz = L.wide ? 12 : 11;
  ctx.font = `600 ${fontSz}px system-ui, sans-serif`;
  const boxes = [
    ...pins.map((p) => ({ x0: p.x - 11, y0: p.y - 11, x1: p.x + 11, y1: p.y + 11, pin: p })),
    ...exclusions,
  ];
  const maxY = !L.wide && mapbarBox ? Math.max(L.hud + 24, mapbarBox.y0 - 11) : L.H - 11;
  const placedOut = [];
  const hit = (b, own) => boxes.some((o) => (!own || o.pin !== own) && b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const hardHit = (b) => boxes.some((o) => o.hard && b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const areaHit = (b, own) => boxes.reduce((acc, o) => {
    if (own && o.pin === own) return acc;
    const ox = Math.max(0, Math.min(b.x1, o.x1) - Math.max(b.x0, o.x0));
    const oy = Math.max(0, Math.min(b.y1, o.y1) - Math.max(b.y0, o.y0));
    return acc + ox * oy * (o.pin ? 1 : 12);
  }, 0);
  list.sort((a, b) => b.pri - a.pri);
  for (const l of list) {
    const w = ctx.measureText(l.text).width + 10; const own = pins.find((p) => Math.abs(p.x - l.x) < 0.5 && Math.abs(p.y - l.y) < 0.5);
    const ownR = l.kind === 'landmark' ? (Math.abs(l.dy) >= 20 ? 9 : 7) : 12;
    const ownBox = own ? { x0: own.x - ownR, y0: own.y - ownR, x1: own.x + ownR, y1: own.y + ownR } : null;
    const hitSelf = (b) => !!(ownBox && b.x0 < ownBox.x1 && b.x1 > ownBox.x0 && b.y0 < ownBox.y1 && b.y1 > ownBox.y0);
    const sgn = l.dy >= 0 ? 1 : -1, ad = Math.abs(l.dy);
    const slots = [
      [0, sgn * ad], [0, -sgn * ad], [w / 2 + 16, 0], [-w / 2 - 16, 0],
      [0, -sgn * (ad + 14)], [0, sgn * (ad + 14)],
      [w / 2 + 14, -sgn * ad], [-w / 2 - 14, -sgn * ad], [w / 2 + 14, sgn * ad], [-w / 2 - 14, sgn * ad],
      [0, -sgn * (ad + 28)], [0, sgn * (ad + 28)],
      [w / 2 + 22, -sgn * (ad + 12)], [-w / 2 - 22, -sgn * (ad + 12)], [w / 2 + 22, sgn * (ad + 12)], [-w / 2 - 22, sgn * (ad + 12)],
    ];
    let chosen = null, bestFall = null, bestOv = 1e9;
    for (const [dx, dy] of slots) {
      const cx = clamp(l.x + dx, w / 2 + 2, L.W - w / 2 - 2);
      const cy = clamp(l.y + dy, L.hud + 11, maxY);
      const b = { x0: cx - w / 2, y0: cy - 9, x1: cx + w / 2, y1: cy + 9 };
      if (!hit(b, own) && !hitSelf(b)) { chosen = { cx, cy, b }; break; }
      if (l.pri >= 9 && !hardHit(b)) {
        let ov = areaHit(b, own);
        if (ownBox) {
          const ox = Math.max(0, Math.min(b.x1, ownBox.x1) - Math.max(b.x0, ownBox.x0));
          const oy = Math.max(0, Math.min(b.y1, ownBox.y1) - Math.max(b.y0, ownBox.y0));
          ov += ox * oy * 4;
        }
        if (ov < bestOv) { bestOv = ov; bestFall = { cx, cy, b }; }
      }
    }
    if (!chosen && l.pri >= 9) chosen = bestFall;
    if (chosen) {
      boxes.push(chosen.b);
      placedOut.push({ text: l.text, pri: l.pri, kind: l.kind || 'spot', px: Math.round(l.x), py: Math.round(l.y), ...chosen.b });
      label(l.text, chosen.cx, chosen.cy, l.fg, l.bg, fontSz);
    }
  }
  return placedOut;
}
function label(text, x, y, fg, bg, fontSz = 12) {
  ctx.font = `600 ${fontSz}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 10; x = clamp(x, w / 2 + 2, L.W - w / 2 - 2);
  ctx.fillStyle = bg; ctx.fillRect(x - w / 2, y - 9, w, 18); ctx.fillStyle = fg; ctx.fillText(text, x, y + 0.5);
}
function compass(x, y, portrait) {
  ctx.save(); ctx.translate(x, y); if (portrait) ctx.rotate(Math.PI / 2);
  ctx.fillStyle = 'rgba(14,34,51,0.75)'; ctx.beginPath(); ctx.arc(0, 0, 20, 0, 7); ctx.fill();
  ctx.fillStyle = '#D89A48'; ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(6, 2); ctx.lineTo(-6, 2); ctx.closePath(); ctx.fill(); // resting ochre (CD-WF2-03)
  ctx.restore();
  // the letter stays upright, placed behind the arrow (so a rotated map doesn't turn "N" into "z")
  ctx.fillStyle = '#F6F3EC'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('N', x + (portrait ? -12 : 0), y + (portrait ? 0 : 11)); ctx.textBaseline = 'alphabetic';
}
function eagleIcon(x, y) { ctx.save(); ctx.translate(x, y); ctx.scale(1.6, 1.6); ctx.strokeStyle = 'rgba(246,243,236,0.85)'; ctx.lineWidth = 1.2; ctx.fillStyle = '#2B2A27'; ctx.beginPath(); ctx.moveTo(-14, 0); ctx.quadraticCurveTo(-7, -6, 0, 0); ctx.quadraticCurveTo(7, -6, 14, 0); ctx.quadraticCurveTo(0, 3, -14, 0); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#F6F3EC'; ctx.beginPath(); ctx.arc(0, -1.5, 2.2, 0, 7); ctx.fill(); ctx.restore(); }

function selectPoint(id, open = true, focusCard = false) {
  if (open && id && id.startsWith('lm:') && G.S.day) game.visitLandmark(G.S.day.lake, id.slice(3));
  st.sel = id; ui.UI.cardFor = open ? id : null; ui.renderCard(); statusHint(); kick();
  if (open) {
    const focusPrimary = () => {
      const b = document.querySelector('#card .btn.primary:not([disabled]), #card .btn:not([disabled])');
      if (b && (focusCard || document.activeElement !== cv)) try { b.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    };
    if (focusCard) focusPrimary();
    else setTimeout(focusPrimary, 0);
  }
}
function mapPick(sx, sy) {
  let best = null, bd = 1e9;
  for (const p of L.pts) { const d = Math.hypot(p.x - sx, p.y - sy); if (d < p.r && d < bd) { bd = d; best = p; } }
  if (best) { sfx.uiCeramic(); selectPoint(best.id); } else { selectPoint(null, false); }
}

// ---------- scene changes ----------
const catchLocked = () => {
  const S = G.S;
  return S.ui.modal === 'catch' || !!(S.fish && S.fish.phase === 'landed');
};
function clearCatchTimer() {
  clearTimeout(st.catchT);
  st.catchT = 0;
}
function forceResolveLanded() {
  clearCatchTimer();
  if (G.S.fish && G.S.fish.phase === 'landed') {
    const prev = st.suppressTimeup;
    st.suppressTimeup = true;
    try { fishing.resolveCatch(false); } finally { st.suppressTimeup = prev; }
  }
}
function goScene(name) {
  const S = G.S;
  forceResolveLanded();
  ui.closeModal(false);
  if ((name === 'map' || name === 'fish' || name === 'briefing' || name === 'weighin' || name === 'results') && !S.event) name = 'title';
  if (name === 'fish' && !S.fish) name = 'map';
  if (['help', 'settings', 'journal'].includes(name) && !['help', 'settings', 'journal'].includes(S.scene)) st.back = S.scene;
  const prev = S.scene;
  const leaving = prev !== name;
  if (leaving && !['help', 'settings', 'journal'].includes(name)) {
    ui.clearToast(!['map', 'fish'].includes(name));
    if (name !== 'fish') { dropSpot(); st.uwExpanded = false; }
  }
  if (name !== 'fish') syncUwBtn(false, false);
  if (leaving) { flushInputs(); stopDrag(true); stopMotor(true); }
  if (leaving && (name === 'title' || name === 'campaign')) { dropMap(); st.glDrawn = ''; }
  if (['campaign', 'setup', 'briefing', 'map', 'fish', 'journal', 'weighin', 'results'].includes(name)) ensureFishPlates();
  S.scene = name;
  if (name === 'results') st.confettiStart = st.t;
  else st.confettiInfo = null;
  syncAudioSpace();
  if (name !== 'fish') stopDrag();
  if (name !== 'map') stopMotor();
  ui.renderScene(); if (name === 'journal') ui.paintJournal();
  if (name === 'map' || name === 'fish') syncLayout();
  statusHint(); kick();
}
function back() { goScene(st.back && st.back !== G.S.scene ? st.back : 'title'); }

function newGame(o = {}) {
  const S = G.S;
  if (o.seed != null) G.rng.state = o.seed;
  clearCatchTimer();
  flushInputs();
  dropSpot();
  ui.resetNoteCache();
  ui.clearToast(true);
  ui.closeModal(false); S.fish = null; st.sel = null; ui.UI.cardFor = null; ui.UI.wi = null; S.resume = null;
  game.startEvent({ mode: o.mode, chapter: o.mode === 'campaign' ? (o.chapter || 'ch1') : o.chapter, lake: o.lake, month: o.month, tier: o.tier, seed: o.seed, weather: o.weather, hour: o.hour });
  if (o.start && !S.day.snow) launch(); else goScene('briefing');
  return S.event.name;
}
function launch() { const S = G.S; S.scene = 'map'; st.sel = null; ui.UI.cardFor = null; goScene('map'); save(); }

function afterAction() {
  const S = G.S;
  if (S.scene === 'map') { ui.renderCard(); ui.renderHUD(); ui.renderMapbar(); statusHint(); }
  if (game.timeUp() && S.day && !S.day.done && !TIERS[S.event.tier].free) { ui.toast('Check-in time! Running back to the ramp.'); doEndDay(); }
  else if (game.timeUp() && S.day && !S.day.done) { ui.toast('Dark: time to call it a day.'); doEndDay(); }
}

function doEndDay() {
  const S = G.S; if (!S.day || S.day.done) return;
  forceResolveLanded();
  dropSpot();
  ui.closeModal(false); S.fish = null; S.day.run = null; flushInputs(); stopAllContinuous();
  game.endDay();
  ui.UI.wi = { step: 0, t: 0, done: false };
  if (S.ui.reduced) finishWeigh();
  goScene('weighin');
}
function advanceWeigh() {
  const S = G.S, wi = ui.UI.wi, res = S.event.results[S.event.day - 1];
  const isFree = !!TIERS[S.event.tier].free;
  const st2 = isFree ? null : game.standings();
  wi.step++;
  if (wi.step <= res.player.fish.length) sfx.tick({ step: wi.step });
  else if (wi.step === res.player.fish.length + 1) sfx.fanfare({ rank: st2 ? st2.me.rank : null, free: isFree, dq: !!(res.player && res.player.dq) });
  else { wi.done = true; wi.step = 99; if (st2 && st2.me.rank <= 3) sfx.cheer(); }
  ui.patchWeighin(false); if (wi.done) ui.focusScene();
}
function finishWeigh() {
  if (ui.UI.wi) { ui.UI.wi.done = true; ui.UI.wi.step = 99; }
  if (G.S.scene === 'weighin') { ui.patchWeighin(true); ui.focusScene(); }
}

// ---------- bus: sounds, toasts, scene glue ----------
function haptic(pattern) {
  if (G.S && G.S.ui && G.S.ui.reduced) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch (e) { /* ignore */ }
  }
}
game.bus.on((type, d) => {
  const S = G.S;
  switch (type) {
    case 'castSweetSpot': sfx.castSweetSpot(d); break;
    case 'cast': sfx.cast(d); break;
    case 'splash': sfx.plop(d); addRipple(d.x, d.y); splash3D(d.x, d.y, false, S.ui.reduced); break;
    case 'twitch': sfx.twitch(d); if (d) { if (d.kind === 'top' || (d.depth || 0) < 0.25) addRipple(d.x, d.y, false, 'vwake'); twitch3D(d, S.ui.reduced); } break;
    case 'bite': { const lp = S.fish && S.fish.lureP; sfx.bite(lp ? { ...d, x: lp.x, y: lp.y } : d); if (lp) { addRipple(lp.x, lp.y, false, 'coral'); bite3D(lp.x, lp.y, S.ui.reduced); } ui.announce('Bite! Set the hook.'); haptic(40); break; }
    case 'missed': sfx.missed(S.fish && S.fish.lureP ? { x: S.fish.lureP.x, y: S.fish.lureP.y } : undefined); break;
    case 'hooked': sfx.hook(d); if (d) { addRipple(d.x, d.y, false); boil3D(d.x, d.y, 'hook', S.ui.reduced); } haptic([30, 20, 50]); ui.announce(`Fish on! Keep the tension in the good zone.`); break;
    case 'surgeWindup': sfx.surgeWindup(d && d.nextHeading != null ? { ...d, x: clamp(0.5 + d.nextHeading * 0.5, 0.02, 0.98) } : d); if (d) { addRipple(d.x, d.y, false, 'gold'); boil3D(d.x, d.y, 'surge', S.ui.reduced, d.nextHeading); } break;
    case 'lastRun': sfx.lastRun(d); ui.announce('Boat-side last run! Ease off the reel.'); break;
    case 'softMouth': sfx.softMouth(d); ui.announce('Soft mouth! Ease off to keep crappie hooked.'); break;
    case 'jumpWindup': sfx.jumpWindup(d); if (d) { addRipple(d.x, d.y, false); boil3D(d.x, d.y, 'jump', S.ui.reduced); } break;
    case 'jump': sfx.splash(d); haptic([35]); { const F = S.fish; if (F && F.fight) { addRipple(F.fight.x, F.fight.y, true); const [x, y] = [L.R.x + F.fight.x * L.R.w, L.R.y + F.fight.y * L.R.h]; if (!S.ui.reduced) for (let i = 0; i < 14; i++) FX.drops.push({ x, y, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 260, t: 0 }); } ui.announce('It jumped! Ease off but stay tight.'); } break;
    case 'lost': sfx[d === 'snap' || d === 'spooled' ? 'snap' : 'lost'](S.fish && S.fish.fight ? { x: S.fish.fight.x, y: S.fish.fight.y } : undefined); if (d === 'snap') haptic([60, 30, 80]); break;
    case 'spoolWarn': sfx.spoolWarn(d); ui.announce('Low line! Almost spooled.'); break;
    case 'landed':
      if (S.scene !== 'fish' || !S.fish || S.fish.phase !== 'landed') break;
      sfx.catch(d); haptic([25, 40, 45]); clearCatchTimer();
      st.catchT = setTimeout(() => { st.catchT = 0; if (G.S.scene === 'fish' && !G.S.ui.modal && G.S.fish && G.S.fish.phase === 'landed') ui.catchCard(d); }, S.ui.reduced ? 0 : 350);
      ui.announcePolite(`Landed a ${SPECIES[d.sp].name}, ${fmtW(d.w)}.`);
      break;
    case 'resolved':
      if (d && d.cull) sfx.livewellCull(d);
      else if (d && d.kept) sfx.livewellKeep(d);
      else sfx.livewellRelease(d);
      break;
    case 'foul': sfx.foul(S.fish && S.fish.lureP ? { x: S.fish.lureP.x, y: S.fish.lureP.y, depth: S.fish.lureP.depth } : undefined); break;
    case 'back': sfx.back(S.fish && S.fish.lureP ? { x: S.fish.lureP.x, y: S.fish.lureP.y, dFt: 8 } : undefined); break;
    case 'snag': sfx.snag(S.fish && S.fish.lureP ? { ...(d || {}), x: S.fish.lureP.x, y: S.fish.lureP.y, depth: S.fish.lureP.depth } : d); if (S.fish && S.fish.lureP) { addRipple(S.fish.lureP.x, S.fish.lureP.y, false, 'coral'); snag3D(S.fish.lureP.x, S.fish.lureP.y, 'snag', S.ui.reduced); } ui.announce('Snagged! Tap or press Space to pop free.'); haptic(35); break;
    case 'snagPop': sfx.snagPop(S.fish && S.fish.lureP ? { where: d, x: S.fish.lureP.x, y: S.fish.lureP.y, depth: S.fish.lureP.depth } : d); if (S.fish && S.fish.lureP) { addRipple(S.fish.lureP.x, S.fish.lureP.y, false, 'cream'); snag3D(S.fish.lureP.x, S.fish.lureP.y, 'pop', S.ui.reduced); } ui.announcePolite('Popped free! 1 minute.'); break;
    case 'snagMiss': sfx.snagMiss(S.fish && S.fish.lureP ? { where: d, x: S.fish.lureP.x, y: S.fish.lureP.y, depth: S.fish.lureP.depth } : d); ui.announcePolite('Untangled snag. 4 minutes.'); break;
    case 'say': ui.status(d); break;
    case 'beat': ui.announcePolite(beatText(d)); break;
    case 'partner': { sfx.partner(d); const msg = `${S.event.partner.name} boated a ${fmtW(d.fish.w, S.settings.units)} ${SPECIES[d.fish.sp].name.toLowerCase()}${d.res.ok ? '' : ' (released: yours are bigger)'}.`; ui.toast(msg); ui.announcePolite(msg); break; }
    case 'scan': sfx.scan(d); if (d && d.found && d.found.length) sfx.reveal({ found: d.found, delay: 0.22 }); break;
    case 'reveal': { sfx.reveal(d); const msg = `Sonar: ${d.length === 1 ? 'a brush pile' : d.length + ' brush piles'} marked on your map.`; ui.toast(msg); ui.announcePolite(msg); break; }
    case 'midday': {
      if (!d) break;
      sfx.midday(d);
      const u = S.settings.units;
      const msg = d.isDay2
        ? `Midday Dock Report: Day 1 leader at ${fmtW(d.day1Leader, u)}; top-${d.cutRank} cut ~${fmtW(d.cutTarget, u)}. Your 2-day total: ${fmtW(d.liveTotal, u)}.`
        : d.derby
          ? `Midday Dock Report: top-3 derby pace ~${fmtW(d.cutTarget, u)}. Your best: ${d.current ? fmtW(d.current, u) : 'none yet'}.`
          : `Midday Dock Report: top-${d.cutRank} cut ~${fmtW(d.cutTarget, u)} (1st ~${fmtW(d.leaderTarget, u)}). You have ${fmtW(d.current, u)} — ${d.inCut ? 'on cut pace' : `${fmtW(d.cutGap, u)} off the cut`}.${d.wxNote ? ' ' + d.wxNote : ''}`;
      ui.toast(msg, 4200);
      ui.announcePolite(msg);
      break;
    }
    case 'finalHour': {
      sfx.midday(d);
      const msg = `Final hour: ${d.left} min until check-in (${Math.max(0, d.slack)} min to spare after the run home).`;
      ui.toast(msg, 3500);
      ui.announcePolite(msg);
      break;
    }
    case 'finalHalf': {
      sfx.warn();
      const msg = `30-minute warning: ${d.left} min until check-in (${Math.max(0, d.slack)} min to spare after the run home).`;
      ui.toast(msg, 4000, { urgent: d.slack <= 15 });
      ui.announce(msg);
      break;
    }
    case 'warn': {
      sfx.warn();
      const msg = `Check-in soon: ${Math.max(0, d)} minutes to spare after the run home.`;
      ui.toast(msg, 4500, { urgent: true });
      ui.announce(msg);
      break;
    }
    case 'generation': sfx.siren(); game.journalEvent('generation'); if (S.scene === 'fish') { forceResolveLanded(); S.fish = null; goScene('map'); } ui.toast('Siren! Carpenter Dam is generating: leave the tailrace.', 4000); ui.announce(EVENT_TEXT.generation); break;
    case 'jelly': sfx.shimmer(); ui.toast('A harmless freshwater jellyfish drifts past (journal).', 3500); break;
    case 'lights': sfx.shimmer(); ui.toast('Garvan Holiday Lights glow across the water (journal).', 3500); break;
    case 'timeup': if (!st.suppressTimeup && S.scene === 'fish' && S.fish && ['aim', 'back', 'lost', 'snag'].includes(S.fish.phase) && !S.ui.modal) afterAction(); break;
    case 'arrived': if (S.day.eagle && S.day.eagle.spot === d.id) { sfx.eagle(); game.journalEvent('eagle'); ui.toast('A bald eagle circles here: baitfish below.'); } syncAmbience(0.60); break;
    case 'clock': case 'day': syncAmbience(0.60); break;
    default: break;
  }
  if (['bite', 'hooked', 'ready', 'cast', 'splash', 'back', 'resolved', 'twitch', 'snag', 'snagPop', 'snagMiss', 'landed', 'lost', 'missed'].includes(type)) { statusHint(); ui.renderFishbar(); syncAmbience(); }
  else if (['surgeWindup', 'surge', 'lastRun', 'jumpWindup', 'jump', 'softMouth', 'spoolWarn', 'beat'].includes(type)) statusHint();
});

function retrieveHint(F) {
  const lure = LURES[F.lure];
  const touch = isTouchModality();
  if (touch) {
    if (F.lure === 'eggfly') return 'Let egg fly drift 2–6 ft in current; hold to lift.';
    if (F.lure === 'dough') return 'Let dough hover off bottom, or hold to reel.';
    if (lure.kind === 'bait') return 'Let live bait sit near bottom, or hold to reel.';
    if (F.lure === 'dropshot') return 'Hold to lift, pause to hover. Quick tap shakes it.';
    if (lure.kind === 'bottom') return 'Sink, then reel-hop and pause. Quick tap hops it.';
    if (lure.kind === 'top') return 'Pop and pause on top: quick tap chugs; hold reels.';
    if (lure.kind === 'jerk') return 'Twitch and pause at 5 ft: quick tap darts it.';
    if (lure.kind === 'swim') return 'Pause to sink, hold to slow-roll. Quick tap kicks.';
    if (lure.kind === 'tube') return 'Let tube sink; slow-reel or quick tap to hop.';
    if (lure.kind === 'crank') return 'Hold to dive; pause to float up. Quick tap deflects.';
    if (lure.kind === 'spinner') return 'Hold to reel; slow runs deeper. Quick tap flashes.';
    return 'Hold to reel; pause to drop. Quick tap twitches.';
  }
  const tap = 'Quick tap (or Enter)';
  const tapL = 'a quick tap (or Enter)';
  if (F.lure === 'eggfly') return 'Let the egg fly drift 2–6 ft in the current; hold to lift or mend.';
  if (F.lure === 'dough') return 'Let the floating dough hover off bottom, or hold to reel in.';
  if (lure.kind === 'bait') return 'Let live bait sit near the bottom, or hold to reel it in slowly.';
  if (F.lure === 'dropshot') return `Hold to lift, pause to hover off bottom. ${tap} shakes it in place.`;
  if (lure.kind === 'bottom') return `Let it sink, then reel-hop and pause. ${tap} pops it off bottom.`;
  if (lure.kind === 'top') return `Pop and pause on top: ${tapL} chugs it; hold to reel.`;
  if (lure.kind === 'jerk') return `Twitch-and-pause at 5 ft: ${tapL} darts it; hold to pull deeper.`;
  if (lure.kind === 'swim') return `Count it down on a pause, then hold to slow-roll deep. ${tap} kicks the tail.`;
  if (lure.kind === 'tube') return `Let the tube sink, then slow-reel or hop with ${tapL}.`;
  if (lure.kind === 'crank') return `Hold for a steady dive; pause to float up. ${tap} deflects it.`;
  if (lure.kind === 'spinner') return `Hold for a steady thump; slow runs deeper. ${tap} flashes the blades.`;
  return `Hold to reel; let go to pause. ${tap} twitches the lure.`;
}
const onboardingActive = () => !!(G.S && G.S.event && G.S.event.chapter === 'ch1' && G.S.profile && !G.S.profile.onboarded);
// Skill beats (W1-S4-12): one short line for an edge cast, a follow reaction strike or a clean jump bow.
const BEAT_COVER = { dock: 'dock', brush: 'brush pile', grass: 'grass', stump: 'stumps', laydown: 'laydown', rock: 'rocks' };
function beatText(b) {
  if (!b) return '';
  if (b.kind === 'edge') return `Edge cast! ${Math.max(1, Math.round(b.gapFt))} ft off the ${BEAT_COVER[b.cover] || 'cover'}.`;
  if (b.kind === 'reaction') return 'Reaction strike!';
  if (b.kind === 'bow') return 'Clean bow!';
  return '';
}
function statusHint() {
  const S = G.S, F = S.fish;
  if (S.scene === 'map' && S.day) {
    if (onboardingActive() && !S.ui.modal) {
      const pn = S.event.partner ? S.event.partner.name.split(' ')[0] : 'Partner';
      const at = S.day.boat.at;
      const Lk = getLake(S.day.lake);
      const bluff = Lk.spot('c-bluff');
      const bMin = bluff ? game.runMinutes(S.day.boat, bluff) : 10;
      const msg = at === 'ramp'
        ? (st.sel === 'c-bluff'
          ? `${pn}: "Bluff Bank Bend is a ${bMin}-min run — tap Run here!"`
          : `${pn}: "Try Bluff Bank Bend (★ Partner pick) — ${bMin}-min run, snag-safe rock point."`)
        : at === 'c-bluff'
          ? `${pn}: "On Bluff Bank Bend — tap Fish here to drop a line!"`
          : `${pn}: "Tap Fish here to cast, or open Spots below."`;
      ui.status(msg, { skip: true });
    } else {
      ui.status('');
    }
    return;
  }
  if (S.scene !== 'fish' || !F) { ui.status(''); return; }
  if (F.msg) { ui.status(F.msg); return; }
  const touch = isTouchModality();
  const onboard = onboardingActive() && !S.ui.modal;
  if (F.phase === 'fight' && F.fight) {
    const f = F.fight; const dirH = (f.surgeWindup > 0 && f.nextHeading != null) ? f.nextHeading : f.heading;
    const surgeCue = f.arch === 'bottom_bulldog' ? 'Digging deep! Ease off the reel.'
      : f.arch === 'temperate_open_water_runner' ? 'Screaming run! Let the drag work.'
      : f.arch === 'ambush_sprinter' ? 'Explosive sprint! Ease off the reel.'
      : f.arch === 'panfish_flutter' ? (f.softMouthWarn ? 'Soft mouth! Ease off — light tension keeps crappie hooked.' : 'Fluttering run! Ease off the reel.')
      : "It's running! Ease off the reel.";
    const urgentCue = f.jump > 0 ? 'JUMP! Ease off but stay tight.'
      : f.jumpWindup > 0 ? 'Rising to jump! Get ready to ease off.'
      : f.lastRun && f.surge > 0 ? 'Boat-side last run! Ease off the reel!'
      : f.lastRun && f.surgeWindup > 0 ? `Boat-side last run! Ease off and pull ${dirH >= 0 ? 'left' : 'right'}.`
      : f.lunge && f.surge > 0 ? 'Boat-side lunge! Ease off the reel!'
      : f.lunge && f.surgeWindup > 0 ? `Boat-side lunge! Ease off and pull ${dirH >= 0 ? 'left' : 'right'}.`
      : f.surge > 0 ? surgeCue
      : f.surgeWindup > 0 ? `Surging! Ease off and pull ${dirH >= 0 ? 'left' : 'right'}.`
      : f.softMouthWarn ? 'Soft mouth! Ease off — light tension keeps crappie hooked.'
      : f.dist >= fishing.SPOOL_WARN ? (touch ? 'Low line! Steer against the fish.' : 'Low line! Steer against the fish before it spools you.')
      : f.tension > 0.85 ? 'Too much tension: let go of the reel!'
      : f.tension < 0.15 ? 'Slack line: reel!'
      : null;
    if (urgentCue) { ui.status(urgentCue); return; }
    if (onboard) {
      ui.status(touch ? '4/4 Fight: Stay in GOOD; Pull Left/Right opposite the fish.' : '4/4 Fight: Stay in GOOD; pull rod opposite the fish.', { skip: true });
      return;
    }
    const fightBeat = F.beat && (F.beat.kind === 'reaction' || F.beat.kind === 'bow') ? beatText(F.beat) : '';
    if (fightBeat) { ui.status(`${fightBeat} Pull the rod ${dirH >= 0 ? 'left' : 'right'}.`); return; }
    ui.status(`Pull the rod ${dirH >= 0 ? 'left' : 'right'}, against the fish.`);
    return;
  }
  if (F.phase === 'snag' && F.snag && !F.snag.missed) {
    const w = fishing.snagWhereLabel(F.snag.where);
    ui.status(touch ? `Snagged ${w}! Tap to pop free!` : `Snagged ${w}! Tap or press Space/Enter to pop free!`);
    return;
  }
  if (F.phase === 'retrieve' && !F.reel && !F.fouled && LURES[F.lure].kind !== 'bait' && (F.stillT || 0) > 3.5) { ui.status(touch ? 'Lure sitting still — hop or twitch it.' : 'Lure sitting still — hop or twitch it to draw a bite.'); return; }
  if (onboard) {
    if (F.phase === 'aim' || F.phase === 'flight') {
      ui.status(touch ? '1/4 Cast: Hold water, release on the tight ring.' : '1/4 Cast: Hold water (or Space), release on the tight ring.', { skip: true });
      return;
    }
    if (F.phase === 'retrieve') {
      ui.status(touch ? '2/4 Work it: Hold to reel, pause to sink. Tap twitches.' : '2/4 Work it: Hold to reel, pause to sink. Tap or Enter twitches.', { skip: true });
      return;
    }
    if (F.phase === 'bite') {
      ui.status(touch ? '3/4 Bite! Tap anywhere on “!” to set the hook!' : '3/4 Bite! Tap or press Space on “!” to set the hook!');
      return;
    }
  }
  if (F.phase === 'retrieve' && F.beat && F.beat.kind === 'edge') { ui.status(beatText(F.beat)); return; }
  const t = { aim: touch ? 'Hold on the water, release on the tight ring.' : 'Press and hold on the water, release when the ring is tightest.', flight: '', retrieve: retrieveHint(F), bite: 'BITE! Tap to set the hook!', fight: 'Keep tension in GOOD. Follow the PULL cue.', landed: '', lost: '', snag: '', back: '' }[F.phase];
  ui.status(t || '');
}

// ---------- DOM actions ----------
function playUiCue(a, ds = {}) {
  switch (a) {
    case 'speed': sfx.uiCeramic(ds.v); break;
    case 'pick': case 'selectPt': case 'pickSpotFromList': case 'set': case 'toggleUw': case 'toggleTitleNote':
      sfx.uiCeramic(); break;
    case 'lureMenu': case 'pickLure': case 'livewell':
      sfx.uiBrass(); break;
    case 'jtab': case 'fieldNote': case 'spotList': case 'pause': case 'closeModal':
      sfx.uiBrush(); break;
    case 'go':
      if (ds.to === 'journal' || ds.to === 'help' || ds.to === 'settings') sfx.uiBrush();
      else sfx.uiCedar();
      break;
    case 'quit': case 'confirmQuit': case 'closeCard':
      sfx.uiDeny(); break;
    case 'buy': case 'stock': case 'fishHere': case 'scan': case 'keep': case 'release':
      // Outcome- and event-specific cues fired inside doAct / game.bus (scan, reveal, livewellKeep/Cull/Release, shopBuy/uiDeny)
      break;
    default:
      sfx.uiCedar(); break;
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const a = b.dataset.act; playUiCue(a, b.dataset); doAct(a, b.dataset);
  if (G.S.scene === 'fish' && !G.S.ui.modal && e.detail > 0 && (b.classList.contains('seg') || b.id === 'btn-uw' || b.classList.contains('skip-tips'))) {
    try { cv.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
  }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset && (el.dataset.set === 'volume' || el.dataset.set === 'ambienceVol')) {
    const k = el.dataset.set;
    G.S.settings[k] = +el.value;
    const pct = `${Math.round(G.S.settings[k] * 100)}%`;
    el.style.setProperty('--range-pct', pct);
    el.setAttribute('aria-valuetext', pct);
    const out = el.parentElement && el.parentElement.querySelector('output');
    if (out) out.textContent = pct;
    applySettings(); save();
  }
});
function doAct(a, ds = {}) {
  const S = G.S;
  switch (a) {
    case 'go': if (catchLocked()) break; goScene(ds.to); break;
    case 'back': back(); break;
    case 'setup': ui.UI.setup = { mode: ds.mode, lake: 'hamilton', month: 5, tier: 'regional', ...(ui.UI.setup && ui.UI.setup.mode === ds.mode ? ui.UI.setup : {}) }; ui.UI.setup.mode = ds.mode; goScene('setup'); break;
    case 'pick': ui.UI.setup[ds.k] = ds.k === 'month' ? +ds.v : ds.v; ui.patchSetup(); break;
    case 'startSetup': { const o = ui.UI.setup; newGame({ mode: o.mode, lake: o.lake, month: o.month, tier: o.tier }); break; }
    case 'play': newGame({ mode: 'campaign', chapter: ds.ch }); break;
    case 'resume': {
      const r = S.resume; S.resume = null;
      if (!validResume(r)) { save(); goScene('title'); break; }
      S.event = r.event; S.day = r.day; S.day.run = null; S.fish = null;
      const seed = r.rng ?? S.day.seed ?? S.event.seed;
      if (typeof seed === 'number' && Number.isFinite(seed)) G.rng.state = seed >>> 0;
      if (S.day.done) { st.sel = null; ui.UI.cardFor = null; ui.UI.wi = { step: 99, t: 0, done: true }; goScene('weighin'); }
      else launch();
      break;
    }
    case 'launch': launch(); break;
    case 'snowDelay': game.journalEvent('snow'); game.snowDelay(); ui.resetNoteCache(); goScene('briefing'); break;
    case 'quit':
      if (!catchLocked() && game.needsQuitConfirm()) { ui.confirmQuitModal(); break; }
      clearCatchTimer(); flushInputs(); dropSpot(); dropMap(); st.glDrawn = ''; S.event = null; S.day = null; S.fish = null; stopAllContinuous(); save(); goScene('title'); break;
    case 'confirmQuit':
      clearCatchTimer(); flushInputs(); dropSpot(); dropMap(); st.glDrawn = ''; S.event = null; S.day = null; S.fish = null; stopAllContinuous(); ui.closeModal(false); save(); goScene('title'); break;
    case 'runTo': if (game.beginRun(ds.id)) { startMotor(game.mph()); ui.UI.cardFor = null; ui.renderCard(); kick(); } break;
    case 'fishHere': { if (S.scene !== 'map' || !S.day || S.day.done) break; const sp = getLake(S.day.lake).spot(S.day.boat.at); const c = game.canFish(sp.id); if (!c.ok) { sfx.uiDeny(); ui.toast(c.why); break; } sfx.uiCedar(); fishing.enterSpot(sp); FX.line.init = false; ui.UI.cardFor = null; st.sel = null; goScene('fish'); break; }
    case 'closeCard': selectPoint(null, false); try { cv.focus({ preventScroll: true }); } catch (e) { /* ignore */ } break;
    case 'selectPt': if (ds.id) selectPoint(ds.id); break;
    case 'scan': {
      const f = game.scan();
      const ls = S.day && S.day.lastScan;
      const sc = ls ? ls.scanned : [];
      const sec = ls && ls.sector;
      const secTxt = sec && sec.best ? ` Sector (${sec.count} spots, ${sec.depthBand[0]}–${sec.depthBand[1]} ft): best at ${sec.best.name} (${sec.best.activity}).` : '';
      if (f.length) {
        ui.toast(`Sonar scan: marked ${f.length === 1 ? 'a brush pile' : f.length + ' brush piles'} and logged 45-min intel on ${sc.length} nearby ${sc.length === 1 ? 'spot' : 'spots'}.${secTxt}`, 4000);
      } else if (sc.length) {
        ui.toast(`Sonar scan: logged 45-min depth & activity intel on ${sc.length} nearby ${sc.length === 1 ? 'spot' : 'spots'}.${secTxt}`, 3600);
      }
      afterAction();
      break;
    }
    case 'endDay':
      if (game.needsEarlyWeighConfirm()) { ui.confirmEndDayModal(); break; }
      ui.closeModal(false); doEndDay(); break;
    case 'confirmEndDay': ui.closeModal(false); doEndDay(); break;
    case 'spotList': if (catchLocked() || S.scene !== 'map') break; ui.spotListDrawer(); break;
    case 'pickSpotFromList': if (ds.id) { ui.closeModal(false); selectPoint(ds.id); } break;
    case 'skipTips': S.profile.onboarded = true; save(); statusHint(); if (S.scene === 'map') ui.renderCard(); kick(); break;
    case 'leave': if (S.fish && ['aim', 'back'].includes(S.fish.phase)) { S.fish = null; goScene('map'); afterAction(); } break;
    case 'toggleUw': st.uwExpanded = !st.uwExpanded; kick(); break;
    case 'toggleTitleNote': {
      const note = document.querySelector('#scene-title .title-note');
      const btn = note && note.querySelector('.note-toggle');
      if (note && btn) {
        const open = note.dataset.expanded !== 'true';
        note.dataset.expanded = String(open);
        btn.setAttribute('aria-expanded', String(open));
        btn.setAttribute('aria-label', open ? 'Collapse Dock Note' : 'Read full Dock Note');
        btn.textContent = open ? 'Hide' : 'Read';
      }
      break;
    }
    case 'speed': if (S.fish) { S.fish.speed = ds.v; ui.renderFishbar(); } break;
    case 'lureMenu': if (catchLocked() || !fishing.canSwapLure()) break; ui.lureMenu(); break;
    case 'livewell': if (catchLocked()) break; ui.livewellDrawer(); break;
    case 'pickLure': if (fishing.setLure(ds.id, ds.c)) { ui.patchLureMenu(); ui.renderFishbar(); } break;
    case 'closeModal': if (S.ui.modal === 'catch' || S.ui.modal === 'stock') break; ui.closeModal(); syncAmbience(0.50); if (S.scene === 'map' && S.day && S.day.run) startMotor(game.mph()); statusHint(); kick(); break;
    case 'keep': case 'release': {
      clearCatchTimer();
      const wasOnboarding = onboardingActive();
      const r = fishing.resolveCatch(a === 'keep');
      ui.closeModal();
      syncAmbience(0.50);
      if (wasOnboarding) {
        S.profile.onboarded = true;
        save();
        const pn = S.event && S.event.partner ? S.event.partner.name : 'Partner';
        ui.toast(`${pn}: "Nice fish! Tap the livewell up top for cut pace, and be in by ${fmtClock(S.day.end)}."`, 4200);
      }
      ui.renderFishbar(); statusHint();
      if (r && r.cull) ui.toast(`Culled a ${fmtW(r.cull.w, S.settings.units)} fish.`);
      kick(); afterAction();
      break;
    }
    case 'skipWeigh': finishWeigh(); break;
    case 'nextDay': game.nextDay(); ui.UI.wi = null; goScene('briefing'); break;
    case 'finish': { const o = game.finishEvent(); goScene('results'); if (o.champion || o.rank === 1) sfx.cheer(); if (o.stockChoice) stockModal(); break; }
    case 'again': { const E = S.event; newGame({ mode: E.kind, lake: E.lake, month: E.month, tier: E.tier }); break; }
    case 'buy': if (game.buy(ds.id)) { sfx.shopBuy(); ui.toast('Bought!'); } else sfx.uiDeny(); ui.patchShop(); break;
    case 'stock': if (ds.v === 'yes') sfx.shopBuy(); else sfx.uiCedar(); game.stock(ds.v === 'yes'); ui.closeModal(false); ui.renderScene(); ui.focusScene(); ui.toast(ds.v === 'yes' ? 'Thanks: more stripers for Lake Ouachita.' : 'You kept the money.'); break;
    case 'jtab': ui.UI.journalTab = ds.v; ui.patchJournal(); break;
    case 'fieldNote': if (S.scene === 'journal' && ds.id) ui.toggleFieldNote(ds.id); break;
    case 'set': {
      const s = S.settings; const k = ds.k;
      if (ds.v == null) s[k] = !s[k]; else s[k] = k === 'textScale' ? +ds.v : ds.v;
      applySettings(); save(); ui.patchSettings(); updateSoundBtn(); syncLayout(); L.mapKey = ''; kick(); break;
    }
    case 'pause': if (catchLocked()) break; ui.pauseMenu(); break;
    case 'mute': S.settings.sound = !S.settings.sound; applySettings(); save(); ui.toast(S.settings.sound ? 'Sound on' : 'Sound off'); ui.announcePolite(S.settings.sound ? 'Sound on' : 'Sound off'); updateSoundBtn(); break;
    default: break;
  }
}
function stockModal() {
  ui.showModal(`<h2>Lake Ouachita striper fund</h2><p>Lake Ouachita's striped bass don't reproduce there; they are stocked every year. Chip in $1,500 of your winnings to the stocking fund before the championship?</p><p class="sm">Game effect: about 80% more stripers in Lake Ouachita's open water (channel ledges and the dam riprap) for the rest of your campaign, and anywhere on the lake in Free Fish. The brush piles stay bass water. Stripers don't count in a bass bag, but they're great fun.</p>
    <div class="row center"><button class="btn primary" data-act="stock" data-v="yes" ${G.S.profile.money < 1500 ? 'disabled' : ''}>Chip in $1,500</button><button class="btn" data-act="stock" data-v="no">Keep the money</button></div>`, 'stock');
}
function updateSoundBtn() { const b = document.getElementById('btn-sound'); if (b) { b.setAttribute('aria-label', G.S.settings.sound ? 'Mute sound (M)' : 'Unmute sound (M)'); b.setAttribute('aria-pressed', String(!G.S.settings.sound)); b.classList.toggle('off', !G.S.settings.sound); } }
updateSoundBtn();
document.getElementById('btn-menu').addEventListener('click', () => { if (catchLocked()) return; sfx.uiBrush(); doAct('pause'); });
document.getElementById('btn-help').addEventListener('click', () => { if (catchLocked()) return; sfx.uiBrush(); doAct('go', { to: 'help' }); });
document.getElementById('btn-sound').addEventListener('click', (e) => {
  doAct('mute');
  if (G.S.scene === 'fish' && !G.S.ui.modal && e.detail > 0) {
    try { cv.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
  }
});

// ---------- pointer input ----------
const toLocal = (px, py) => (gl3dSpot() ? screenToSpot(px, py) : { x: (px - L.R.x) / L.R.w, y: (py - L.R.y) / L.R.h });
function applyNonMouseRod() {
  if (st.steerDir) { fishing.setRod(st.steerDir); return true; }
  const kd = (st.keys.right ? 1 : 0) - (st.keys.left ? 1 : 0);
  if (kd) { fishing.setRod(kd); return true; }
  return false;
}
function pDown(px, py, fromButton, at = performance.now()) {
  const S = G.S, F = S.fish; if (!F || S.ui.modal) return;
  if (F.phase === 'back' || F.phase === 'lost' || (F.phase === 'snag' && (!F.snag || F.snag.missed))) {
    const inWater = fromButton || (px >= L.R.x && px <= L.R.x + L.R.w && py >= L.R.y && py <= L.R.y + L.R.h);
    if (inWater) fishing.cancelRecovery();
  }
  if (F.phase === 'aim') {
    if (!fromButton) {
      if (px < L.R.x || px > L.R.x + L.R.w || py < L.R.y || py > L.R.y + L.R.h) return;
      const p = toLocal(px, py);
      if (!p || p.y > 1.08) return;
      fishing.aimAt(p.x, p.y);
    }
    fishing.beginCharge(true, at);
  }
  else if (F.phase === 'flight') { F.flightBuf = fishing.FLIGHT_REEL_BUF; st.downAt = at; }
  else if (F.phase === 'bite' || (F.phase === 'retrieve' && F.biteGraceT > 0 && F.biteGrace)) {
    if (fishing.setHook()) {
      F.hookHoldT = fishing.HOOK_HOLD_CARRY;
      F.reel = false;
      st.downAt = at;
      if (!fromButton) rodFrom(px);
    }
  }
  else if (F.phase === 'snag' && F.snag && !F.snag.missed) fishing.popSnag();
  else if (F.phase === 'retrieve' || F.phase === 'fight') { F.reel = true; st.downAt = at; if (F.phase === 'fight' && !fromButton) rodFrom(px); }
  ui.renderFishbar(); statusHint(); kick();
}
function pMove(px, py) {
  const S = G.S, F = S.fish; if (!F) return;
  if (F.phase === 'aim' && F.charge != null) {
    const p = toLocal(px, py);
    if (p) fishing.aimAt(p.x, p.y);
    else if (gl3dSpot()) { const arc = screenToMaxArc(px, py); if (arc) fishing.aimAt(arc.x, arc.y); }
  }
  if (F.phase === 'fight') rodFrom(px);
}
function pUp(at = performance.now(), keepMouseSteer = false, canceled = false) {
  const S = G.S, F = S.fish; if (!F) return;
  F.flightBuf = 0;
  F.hookHoldT = 0;
  if (F.phase === 'bite') {
    if (!canceled) fishing.releaseBiteSet();
    st.downAt = 0;
    F.reel = false;
    ui.renderFishbar(); statusHint();
    return;
  }
  if (F.phase === 'aim' && F.charge != null) fishing.releaseCharge(at);
  const quick = !canceled && F.phase === 'retrieve' && st.downAt > 0 && (at - st.downAt) >= 0 && (at - st.downAt) < 170;
  st.downAt = 0;
  F.reel = false;
  if (F.phase === 'fight' && !keepMouseSteer && !applyNonMouseRod()) fishing.setRod(0);
  if (quick) fishing.setHook(); // a quick tap twitches the lure (unified e.timeStamp)
  ui.renderFishbar(); statusHint();
}
function rodFrom(px) { const c = L.R.x + L.R.w / 2; fishing.setRod((px - c) / (L.R.w * 0.32)); }

cv.addEventListener('pointerdown', (e) => {
  const S = G.S;
  if (S.ui.modal) return;
  try { cv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
  if (S.scene === 'map') { mapPick(e.clientX, e.clientY); return; }
  if (S.scene === 'fish') { e.preventDefault(); st.ptr = e.pointerId; pDown(e.clientX, e.clientY, false, e.timeStamp); }
});
cv.addEventListener('pointermove', (e) => {
  const S = G.S;
  if (S.scene !== 'fish' || !S.fish || S.ui.modal) return;
  if (st.ptr === e.pointerId) { pMove(e.clientX, e.clientY); ui.renderFishbar(); return; }
  if (e.pointerType !== 'touch' && S.fish.phase === 'fight' && !st.steerDir && !st.btnDrag && !st.keys.left && !st.keys.right) {
    rodFrom(e.clientX);
    ui.renderFishbar();
  }
});
cv.addEventListener('pointerleave', (e) => {
  const S = G.S;
  if (e.pointerType !== 'touch' && S.scene === 'fish' && S.fish && S.fish.phase === 'fight' && st.ptr == null && !applyNonMouseRod()) {
    fishing.setRod(0);
    ui.renderFishbar();
  }
});
const up = (e) => {
  if (G.S.scene === 'fish' && st.ptr === e.pointerId) {
    st.ptr = null;
    if (G.S.ui.modal) return;
    const keepMouse = e.type === 'pointerup' && e.pointerType !== 'touch';
    if (keepMouse && G.S.fish && G.S.fish.phase === 'fight') rodFrom(e.clientX);
    pUp(e.timeStamp, keepMouse, e.type === 'pointercancel');
  }
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
// Fight Control Bar & action button (multi-touch steering pads + horizontal drag on #action)
const fishbar = document.getElementById('fishbar');
fishbar.addEventListener('pointerdown', (e) => {
  if (G.S.ui.modal) return;
  const pad = e.target.closest('.btn.steer');
  if (pad) {
    e.preventDefault();
    st.steerPtr = e.pointerId;
    st.steerDir = Number(pad.dataset.steer) || 0;
    try { pad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (G.S.scene === 'fish' && G.S.fish && G.S.fish.phase === 'fight' && !G.S.ui.modal) {
      fishing.setRod(st.steerDir);
      ui.renderFishbar();
      kick();
    }
    return;
  }
  const actBtn = e.target.closest('#action');
  if (actBtn) {
    e.preventDefault();
    st.btnPtr = e.pointerId;
    st.btnX0 = e.clientX;
    st.btnDrag = false;
    try { actBtn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pDown(e.clientX, e.clientY, true, e.timeStamp);
  }
});
fishbar.addEventListener('pointermove', (e) => {
  if (st.btnPtr === e.pointerId && G.S.scene === 'fish' && G.S.fish && G.S.fish.phase === 'fight' && !G.S.ui.modal && !st.steerDir) {
    const dx = e.clientX - st.btnX0;
    if (Math.abs(dx) > 6 || st.btnDrag) {
      st.btnDrag = true;
      fishing.setRod(clamp(dx / Math.max(44, L.W * 0.16), -1, 1));
      ui.renderFishbar();
    }
  }
});
const fishbarUp = (e) => {
  if (st.steerPtr === e.pointerId) {
    st.steerPtr = null;
    st.steerDir = 0;
    if (G.S.ui.modal) return;
    if (G.S.scene === 'fish' && G.S.fish && G.S.fish.phase === 'fight' && !applyNonMouseRod()) fishing.setRod(0);
    ui.renderFishbar();
    return;
  }
  if (st.btnPtr === e.pointerId) {
    st.btnPtr = null;
    st.btnDrag = false;
    if (G.S.ui.modal) return;
    pUp(e.timeStamp, false, e.type === 'pointercancel');
  }
};
fishbar.addEventListener('pointerup', fishbarUp);
fishbar.addEventListener('pointercancel', fishbarUp);

// ---------- keyboard ----------
function describeMapPoint(id) {
  const S = G.S, D = S && S.day;
  if (!D || !id) return '';
  const Lk = getLake(D.lake);
  if (id.startsWith('lm:')) {
    const lm = Lk.def.landmarks.find((x) => 'lm:' + x.id === id);
    return lm ? `Landmark: ${lm.label}, visited.` : '';
  }
  const sp = Lk.spot(id);
  if (!sp) return '';
  if (sp.id === 'ramp') return `${Lk.ramp.name}, launch ramp${D.boat.at === 'ramp' ? ', boat here' : ''}.`;
  const ty = SPOT_TYPES[sp.type];
  const here = D.boat.at === sp.id;
  const closed = sp.type === 'tailrace' && game.generating();
  const min = here ? 0 : game.runMinutes(D.boat, sp);
  return `${sp.name}, ${ty ? ty.label : sp.type}, ${sp.depth} feet, ${here ? 'boat here' : `${min} minute run`}${closed ? ', closed while generating' : ''}.`;
}
function navDir(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return null;
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') return 'left';
  if (k === 'ArrowRight' || k === 'd' || k === 'D') return 'right';
  if (k === 'ArrowUp' || k === 'w' || k === 'W') return 'up';
  if (k === 'ArrowDown' || k === 's' || k === 'S') return 'down';
  return null;
}
function syncSteerKeys() {
  st.keys.left = !!(st.keys.arrowLeft || st.keys.keyA);
  st.keys.right = !!(st.keys.arrowRight || st.keys.keyD);
}
function buttonDeferSpace() {
  const ae = document.activeElement;
  if (!ae || ae.tagName !== 'BUTTON' || ae.id === 'action') return false;
  if (!st.kbdFocus) return false;
  try { return ae.matches(':focus-visible'); } catch (e) { return true; }
}
window.addEventListener('keydown', (e) => {
  const S = G.S; const k = e.key;
  if (k === 'Escape') {
    if (S.ui.modal) { if (S.ui.modal !== 'catch' && S.ui.modal !== 'stock') { sfx.uiBrush(); ui.closeModal(); syncAmbience(0.50); if (S.scene === 'map' && S.day && S.day.run) startMotor(game.mph()); statusHint(); kick(); } return; }
    if (catchLocked()) return;
    if (S.scene === 'map' && ui.UI.cardFor) { sfx.uiDeny(); selectPoint(null, false); return; }
    if (S.scene === 'fish' && S.fish && ['aim', 'back'].includes(S.fish.phase)) { doAct('leave'); return; }
    if (S.scene === 'map' || S.scene === 'fish') { ui.pauseMenu(); return; }
    if (['help', 'settings', 'journal'].includes(S.scene)) { back(); return; }
    if (S.scene === 'campaign' || S.scene === 'setup') { goScene('title'); return; }
    if (S.scene === 'shop') { goScene('campaign'); return; }
    return;
  }
  if (S.ui.modal) return;
  if ((k === 'm' || k === 'M') && !e.ctrlKey) { doAct('mute'); return; }
  if (k === '?') { if (!catchLocked()) doAct('go', { to: 'help' }); return; }
  if (S.scene === 'journal') {
    const ae = document.activeElement;
    if (ae && ae.getAttribute('role') === 'tab' && ae.dataset.act === 'jtab') {
      const tabs = [...document.querySelectorAll('#scene-journal [role="tab"][data-act="jtab"]')];
      const idx = tabs.indexOf(ae);
      if (idx >= 0 && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) {
        e.preventDefault();
        const nextIdx = k === 'Home' ? 0 : k === 'End' ? tabs.length - 1 : (idx + (k === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
        const nextTab = tabs[nextIdx];
        ui.UI.journalTab = nextTab.dataset.v;
        sfx.uiBrush();
        ui.patchJournal();
        try { nextTab.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        return;
      }
    }
  }
  const dir = navDir(e);
  if (S.scene === 'map') {
    if (dir && (document.activeElement === cv || document.activeElement === document.body)) {
      e.preventDefault();
      const ids = L.pts.slice().sort((a, b) => a.x - b.x || a.y - b.y).map((p) => p.id);
      if (!ids.length) return;
      const i = ids.indexOf(st.sel); const n = (i + (dir === 'left' || dir === 'up' ? -1 : 1) + ids.length) % ids.length;
      const nextId = ids[n];
      if (nextId && nextId.startsWith('lm:') && S.day) game.visitLandmark(S.day.lake, nextId.slice(3));
      sfx.uiCeramic();
      st.sel = nextId; ui.UI.cardFor = nextId; ui.renderCard(); ui.announcePolite(describeMapPoint(nextId)); kick();
      return;
    }
    if (k === 'Enter' && (document.activeElement === cv || document.activeElement === document.body) && st.sel) {
      e.preventDefault();
      selectPoint(st.sel, true, true);
      return;
    }
  }
  if (S.scene === 'fish' && S.fish) {
    const F = S.fish;
    if (k === ' ' || k === 'Spacebar') { if (buttonDeferSpace()) return; e.preventDefault(); if (!e.repeat) pDown(0, 0, true, e.timeStamp); return; }
    if (k === 'Enter' && (F.phase === 'bite' || F.phase === 'retrieve' || (F.phase === 'snag' && F.snag && !F.snag.missed))) { e.preventDefault(); if (e.repeat) return; fishing.setHook(); return; }
    if (k === 'l' || k === 'L') { if (!catchLocked() && fishing.canSwapLure()) { sfx.uiBrass(); ui.lureMenu(); } return; }
    if (k === '1' || k === '2' || k === '3') { F.speed = ['slow', 'med', 'fast'][+k - 1]; sfx.uiCeramic(F.speed); ui.renderFishbar(); return; }
    if (dir) {
      e.preventDefault();
      if (F.phase === 'aim') { const d = 0.03; fishing.aimAt(F.aim.x + (dir === 'right' ? d : dir === 'left' ? -d : 0), F.aim.y + (dir === 'down' ? d : dir === 'up' ? -d : 0)); kick(); }
      else if (F.phase === 'fight') {
        if (k === 'ArrowLeft') st.keys.arrowLeft = true;
        if (k === 'a' || k === 'A') st.keys.keyA = true;
        if (k === 'ArrowRight') st.keys.arrowRight = true;
        if (k === 'd' || k === 'D') st.keys.keyD = true;
        syncSteerKeys();
        if (dir === 'left') { fishing.setRod(-1); ui.renderFishbar(); }
        if (dir === 'right') { fishing.setRod(1); ui.renderFishbar(); }
      }
    }
  }
});
window.addEventListener('keyup', (e) => {
  const k = e.key;
  const isSteerKey = k === 'ArrowLeft' || k === 'ArrowRight' || k === 'a' || k === 'A' || k === 'd' || k === 'D';
  if (k === 'ArrowLeft') st.keys.arrowLeft = false;
  if (k === 'a' || k === 'A') st.keys.keyA = false;
  if (k === 'ArrowRight') st.keys.arrowRight = false;
  if (k === 'd' || k === 'D') st.keys.keyD = false;
  if (isSteerKey) syncSteerKeys();
  const S = G.S; if (S.scene !== 'fish' || !S.fish || S.ui.modal) return;
  if (k === ' ' || k === 'Spacebar') { if (buttonDeferSpace()) return; e.preventDefault(); pUp(e.timeStamp); }
  if (isSteerKey) {
    if (!applyNonMouseRod()) fishing.setRod(0);
    ui.renderFishbar();
  }
});

// ---------- test hooks ----------
function snapshot() {
  const S = G.S;
  const s = clone({ scene: S.scene, settings: S.settings, profile: S.profile, event: S.event, day: S.day, fish: S.fish, ui: S.ui, resume: !!S.resume });
  s.storage = G.storage; s.newerSave = G.newerSave; s.tabSync = { adopted: tabSync.adopted, held: tabSync.held, newer: tabSync.newer, last: tabSync.last, pending: tabSync.pending }; s.paused = G.paused; s.hidden = !!(document.hidden || st.hidden); s.rng = G.rng.state; s.looping = !!st.raf;
  s.gfx = { mode: GFX.mode, ready: GFX.ready, loading: GFX.loading, plates: PLATE_STATE.ready, scenesReady: PLATE_STATE.scenesReady, fishReady: PLATE_STATE.fishReady, tier: GFX.tier, gpu: GFX.gpu, error: GFX.error, contextLost: !!GFX.contextLost, restores: GFX.restores || 0, map3d: !!(S.day && gl3d()), dbg: mapDebug(), spot: spotDebug(), fish3d: fishDebug(), mem: glMemory(), gpuStats: { ...GPU_STATS }, shared: { models: modelsDebug(), fishTex: fishTexDebug(), lakeRes: lakeResDebug(), shoreTex: shoreTexDebug() } };
  s.audio = audioDebug();
  s.ui.card = ui.UI.cardFor; s.ui.sel = st.sel; s.ui.wi = ui.UI.wi; s.ui.catchPending = !!st.catchT; s.ui.confetti = st.confettiInfo;
  s.ui.inputs = { ptr: st.ptr != null, btnPtr: st.btnPtr != null, steerPtr: st.steerPtr != null, keysLeft: !!st.keys.left, keysRight: !!st.keys.right, chargeStart: fishing.CHARGE.start != null };
  if (S.day && S.event) {
    const bag = game.playerBag();
    const home = game.runHome();
    s.derived = { bag: bag.total, raw: bag.raw, big: bag.big, limits: game.limits(), runHome: home, slack: S.day.end - S.day.clock - home, pace: game.tournamentPace(), generating: game.generating(), timeUp: game.timeUp(), status: document.getElementById('status').textContent };
  }
  return s;
}
function isIdle() {
  const S = G.S;
  if (st.frozen != null) return true;
  if (S.day && S.day.run) return false;
  if (S.scene === 'map' && st.demWait) return false;
  if ((S.scene === 'map' || S.scene === 'fish') && GFX.loading) return false;
  if (S.scene === 'map' && glActive() && S.day && st.glDrawn !== S.day.lake) return false;
  if (S.scene === 'weighin' && ui.UI.wi && !ui.UI.wi.done) return false;
  if (S.scene === 'fish' && S.fish && !G.paused) { const ph = S.fish.phase; if (['flight', 'bite', 'snag', 'lost', 'back'].includes(ph)) return false; if (ph === 'fight' || (ph === 'retrieve' && S.fish.reel)) return false; if (ph === 'landed' && !S.ui.modal) return false; }
  if (fxBusy() && !G.paused) return false;
  if (spotBusy() && !G.paused && S.scene === 'fish') return false;
  if (PLATE_STATE.loading) return false;
  if (S.scene === 'fish' && glActive() && S.day && !mapReady(S.day.lake)) return false;
  return true;
}
function rects() {
  const r = (sel) => { const el = document.querySelector(sel); if (!el || el.hidden) return null; const b = el.getBoundingClientRect(); return b.width ? { x: b.x, y: b.y, w: b.width, h: b.height } : null; };
  return { water: L.R, sonar: L.SR, hud: L.hud, mapBottom: L.mapBottom, fishbarH: L.fishbarH, safe: { ...L.safe }, points: L.pts.map((p) => ({ id: p.id, x: p.x, y: p.y })), action: r('#action'), steerLeft: r('#steer-left'), steerRight: r('#steer-right'), uwBtn: r('#btn-uw'), underwater: underwaterRect(), fishHud: clone(FX.hud), card: r('#card'), mapbar: r('#mapbar'), fishbar: r('#fishbar'), portrait: L.portrait, wide: L.wide, shortLand: L.shortLand,
    backdrop: st.backdrop, // painted weigh-in backdrop's drawn rect (CSS px), measured each frame (W2-S2-08)
    mapOverlay: { labels: st.mapLabels, exclusions: st.mapExclusions, routePreview: st.routePreview, pins: st.mapPins, landmarks: st.mapLandmarks, markers: st.mapMarkers, boat: st.boatOverlay },
    toScreen: G.S.fish ? null : null };
}

window.__game = {
  seed(n) { G.rng.state = n >>> 0; return n; },
  audioList,
  audioRender,
  getState: snapshot,
  setState(p) {
    const S = G.S;
    if (p.settings) { Object.assign(S.settings, p.settings); applySettings(); }
    if (p.profile) deepMerge(S.profile, p.profile);
    if (p.day && S.day) deepMerge(S.day, p.day);
    if (p.fish && S.fish) deepMerge(S.fish, p.fish);
    if (p.event && S.event) deepMerge(S.event, p.event);
    if (p.scene) { S.scene = p.scene; if (['campaign', 'setup', 'briefing', 'map', 'fish', 'journal', 'weighin', 'results'].includes(p.scene)) ensureFishPlates(); }
    syncAudioSpace();
    L.mapKey = ''; ui.renderScene(); syncLayout(); statusHint(); kick();
    return true;
  },
  isIdle,
  // the paused loop keeps drawing, so step() skips the (costly) 3D render and just advances the sim
  step(n = 1) { for (let i = 0; i < n; i++) tick(TICK); if (!glActive()) render(0); else { if (G.S.scene === 'fish') statusHint(); kick(); } return G.S.fish ? G.S.fish.phase : G.S.scene; },
  pause() { G.paused = true; st.pausedAt = performance.now(); return true; },
  resume() { if (G.paused && fishing.CHARGE.start != null && st.pausedAt) fishing.CHARGE.start += performance.now() - st.pausedAt; G.paused = false; kick(); return true; },
  scene(name) { goScene(name); return G.S.scene; },
  newGame,
  act(name, ...a) {
    const S = G.S;
    switch (name) {
      case 'start': launch(); return S.scene;
      case 'select': selectPoint(a[0]); return ui.UI.cardFor;
      case 'cardDock': st.cardDockForce = a[0] === 'left' || a[0] === 'right' ? a[0] : null; render(0); return st.cardDock; // test hook: pin the desktop #card side (W5-S3-20 guard)
      case 'runTo': { const ok = game.beginRun(a[0]); kick(); return ok; }
      case 'fishHere': doAct('fishHere'); return S.scene;
      case 'leave': doAct('leave'); return S.scene;
      case 'scan': return game.scan();
      case 'lure': fishing.setLure(a[0], a[1]); ui.renderFishbar(); return S.fish && [S.fish.lure, S.fish.color];
      case 'speed': S.fish.speed = a[0]; ui.renderFishbar(); return a[0];
      case 'aim': fishing.aimAt(a[0], a[1]); kick(); return S.fish.aim;
      // hold time so far, for input tests on slow (software-rendered) machines: the real release event still decides
      case 'chargeAt': if (fishing.CHARGE.start != null) fishing.CHARGE.start = performance.now() - a[0] * 1000; return true;
      case 'charge': fishing.aimAt(a[0], a[1]); fishing.beginCharge(); S.fish.charge = a[2] ?? 0; kick(); return true;
      case 'cast': { const ok = fishing.cast(a[0], a[1], a[2] ?? 1); kick(); return ok; }
      case 'reel': if (S.fish) S.fish.reel = !!a[0]; ui.renderFishbar(); kick(); return true;
      case 'forceBite': return fishing.forceBite(a[0], a[1]);
      case 'forceSnag': return fishing.forceSnag(a[0]);
      case 'popSnag': return fishing.popSnag();
      case 'setHook': return fishing.setHook();
      case 'rod': fishing.setRod(a[0]); return true;
      case 'land': fishing.land(); return S.fish && S.fish.catch;
      case 'keep': case 'release': doAct(name); return snapshot().day && G.S.day.livewell.length;
      case 'endDay': doEndDay(); return S.scene;
      case 'finishAnim': if (S.day && S.day.run) { S.day.run.t = 1; game.finishRun(); stopMotor(); afterAction(); } if (S.fish && S.fish.phase === 'flight') { S.fish.flight.t = S.fish.flight.dur; fishing.tickFish(0); } if (ui.UI.wi && !ui.UI.wi.done) finishWeigh(); FX.ripples = []; FX.drops = []; render(0); return true;
      case 'continue': if (S.scene === 'weighin') { if (S.event.day < S.event.days && !TIERS[S.event.tier].free) doAct('nextDay'); else doAct('finish'); } else if (S.scene === 'briefing') launch(); return S.scene;
      case 'buy': return game.buy(a[0]);
      case 'stock': doAct('stock', { v: a[0] ? 'yes' : 'no' }); return S.profile.stocking;
      case 'spend': game.spend(a[0], a[1] || 'test'); afterAction(); return S.day.clock;
      case 'odds': return S.fish ? fishing.oddsHere(a[0] || {}) : null;
      case 'ambient': return fishing.ambientFishHere(a[0] || (S.fish && S.fish.spot), a[1] ?? 0.5, a[2] ?? 0.5);
      case 'table': return biteTable(a[0]);
      case 'phase': return phaseOf(a[0], a[2] != null ? a[2] : waterTempBase(a[1]), a[1]);
      case 'waterTemp': return Math.round(waterTempBase(a[0]) * 10) / 10;
      case 'sun': return sunTimes(a[0]);
      case 'weatherFactor': return weatherFactor(a[0], a[1], a[2]);
      case 'simField': {
        const o = a[0] || {}; const T = TIERS[o.tier]; const seeds = o.seeds || 100; let sum = 0, sum3 = 0, over16 = 0; const bySpecies = {};
        for (let s = 1; s <= seeds; s++) {
          const r = makeRng(s * 7919); const sk = Array.from({ length: T.field }, () => r.normal());
          const rows = sk.map(() => ({ total: 0, sp: null }));
          for (let d = 0; d < (T.days || 1); d++) {
            let wx = o.weather && o.weather.exact ? o.weather : makeWeather(r, o.month, LAKES[o.lake], o.weather || {});
            while (!o.weather?.sky && wx.sky === 'snow') wx = makeWeather(r, o.month, LAKES[o.lake], o.weather || {});
            sk.forEach((k, i) => {
              const b = fieldBag(r, o.lake, o.month, o.tier, k, wx);
              if (T.derby) { if (b.total >= rows[i].total) { rows[i].total = b.total; rows[i].sp = b.fish[0] ? b.fish[0].sp : null; } }
              else { rows[i].total += b.total; if (b.fish[0] && !rows[i].sp) rows[i].sp = b.fish[0].sp; }
            });
          }
          rows.sort((x, y) => y.total - x.total);
          sum += rows[0].total; sum3 += (rows[2] ? rows[2].total : rows[0].total);
          if (rows[0].total > 16) over16++;
          if (rows[0].sp) bySpecies[rows[0].sp] = (bySpecies[rows[0].sp] || 0) + 1;
        }
        return { mean: sum / seeds, mean3rd: sum3 / seeds, over16Share: over16 / seeds, bySpecies, target: T.target };
      }
      case 'layout': syncLayout(); render(0); return rects(); // draw a frame first, so pins come from the current camera
      case 'geo': { // real-lake checks for tests: frame, water area, spots on water and routable, landmarks in lon/lat
        const Lk = getLake(a[0]); const g = Lk.geo; if (!g) return null; const [W, Sb, E, N] = g.frame.bbox;
        const ll = (p) => [W + p.x / 1000 * (E - W), N - p.y / 625 * (N - Sb)];
        let cells = 0; for (const v of Lk.mask) cells += v; const acres = cells * (Lk.grid.cell * Lk.mPerUnit) ** 2 / 4046.86;
        return { acres: Math.round(acres), mPerUnit: Lk.mPerUnit, miles: Lk.miles, bridges: g.bridges.length, creeks: g.creeks.map((c) => c.name), dams: g.dams.length, islands: g.islands.length,
          spots: Lk.allPoints().map((p) => { const r = p.id === 'ramp' ? null : route(Lk, Lk.ramp, p); return { id: p.id, type: p.type, water: Lk.water(p.x, p.y), shoreM: Math.round(Lk.shoreDist(p.x, p.y) * Lk.mPerUnit), routed: !!(r && r.pts.length >= 2 && r.miles > 0), miles: r ? Math.round(r.miles * 10) / 10 : 0 }; }),
          landmarks: Object.fromEntries(Lk.def.landmarks.map((l) => [l.id, ll(l)])), markers: Lk.markers.length };
      }
      case 'toScreen': if (S.scene === 'fish') render(0); return gl3dSpot() ? spotToScreen(a[0], a[1], a[2] || 0) : [L.R.x + a[0] * L.R.w, L.R.y + a[1] * L.R.h];
      case 'standings': return game.standings();
      case 'pace': return game.tournamentPace();
      case 'livewell': doAct('livewell'); return S.ui.modal;
      case 'forceTie': { const E = S.event; const res = E.results[E.day - 1]; const a0 = E.field[0]; const d = a[0] ?? 0.25; a0.days[E.day - 1] = { total: res.player.total, big: Math.max(0, res.player.big - d), n: 5 }; ui.renderScene(); return game.standings(); }
      case 'animAt': st.frozen = a[0]; if (a[0] == null) { st.frozen = null; kick(); } return true;
      case 'renderDt': render(clamp(+a[0] || 0, 0, 0.25)); return true; // one render with a chosen frame dt (slow-frame tests; the loop caps dt at 0.25 s too)
      case 'look': { // tests: read (a[0] only) or set one LOOK tuning leaf by dotted path, e.g. act('look', 'fog.spot', 0.0009); returns the old value
        const keys = String(a[0] || '').split('.'); const leaf = keys.pop(); let o = LOOK;
        for (const k of keys) { if (!o || typeof o !== 'object' || !(k in o)) return null; o = o[k]; }
        if (!o || typeof o !== 'object' || !(leaf in o)) return null;
        const old = clone(o[leaf]); if (a.length > 1) o[leaf] = clone(a[1]); return old;
      }
      case 'names': return { names: ANGLERS.slice(), field: S.event ? S.event.field.map((f) => f.name) : [] };
      case 'species': return Object.keys(SPECIES);
      case 'keepInfo': return game.keepInfo(a[0]);
      case 'keepFish': return game.keepFish(a[0]);
      case 'weights': { const o = a[0]; const r = makeRng(o.seed || 5); let sum = 0, big = 0; for (let i = 0; i < o.n; i++) { const w = sampleWeight(r, o.sp, o.opts || {}); sum += w; if (w >= (o.big || 6.5)) big++; } return { mean: sum / o.n, bigShare: big / o.n }; }
      case 'weather': { const r = makeRng(a[2] || 1); return makeWeather(r, a[0], LAKES[a[1] || 'hamilton']); }
      case 'spotScene': { const sc = fishing.sceneFor(getLake(S.day.lake).spot(a[0] || S.fish.spot)); return { cover: sc.cover, shore: sc.shore, ledgeY: sc.ledgeY ?? null, shoreMid: sc.shoreY(0.5), bottom: [0.2, 0.4, 0.6, 0.8].map((y) => Math.round(sc.bottom(0.5, y) * 10) / 10) }; }
      case 'fightProfile': return a[0] ? fishing.fightProfile(a[0]) : Object.fromEntries(Object.keys(SPECIES).map((id) => [id, fishing.fightProfile(id)]));
      case 'simFight': {
        const o = a[0] || {};
        const seeds = o.seeds || 500;
        const sp = o.sp || 'hybrid';
        const w = o.w || 16;
        const startDist = o.dist ?? 85;
        const reactSteps = o.reactSteps ?? 12;
        const saved = { fish: clone(S.fish), day: clone(S.day), prof: clone(S.profile), rng: G.rng.state };
        const fns = game.bus.fns.splice(0);
        const out = { arch: fishing.fightProfile(sp).id, landed: 0, snap: 0, spooled: 0, thrown: 0, pulled: 0, timeout: 0, maxDist: 0, maxNonReelT: 0, maxNonSurgeReelT: 0,
          avgDur: 0, avgSurges: 0, avgSurgeDur: 0, avgFlips: 0, avgJumps: 0, avgGlides: 0, avgLunges: 0, downstreamShare: 0, avgTurnSpeed: 0, softMouthWarns: 0, avgHeadShake: 0, avgDownDrift: 0, avgTension: 0 };
        let totDur = 0, totSurges = 0, totSurgeSec = 0, totFlips = 0, totJumps = 0, totGlides = 0, totLunges = 0, totDown = 0, totTicks = 0, totTurn = 0, totShake = 0, totDrift = 0, totTen = 0;
        try {
          if (o.reelUp != null) S.profile.upgrades.reel = !!o.reelUp;
          if (o.spot) S.fish.spot = o.spot;
          for (let sd = 1; sd <= seeds; sd++) {
            G.rng.state = (sd * 1009 + Math.round(w * 13)) >>> 0;
            S.day.clock = S.day.start;
            S.fish.phase = 'aim'; S.fish.fight = null; S.fish.bite = null; S.fish.lureP = null; S.fish.catch = null; S.fish.lost = null; S.fish.reel = false; S.fish.rod = 0;
            fishing.cast(0.5, 0.15, 1);
            S.fish.flight.t = S.fish.flight.dur;
            fishing.tickFish(0);
            fishing.forceBite(sp, w);
            fishing.setHook();
            S.fish.fight.dist = startDist;
            let res = 'timeout', prevSurge = 0, prevJump = 0, prevGlide = 0, prevLunge = false, prevSign = Math.sign(S.fish.fight.heading || 1), prevAng = S.fish.fight.ang, sawSoft = false, ticks = 0;
            for (let step = 0; step < 60 * 120; step++) {
              const F = S.fish;
              if (F.phase !== 'fight') { res = F.phase === 'landed' ? 'landed' : (F.lost && F.lost.why) || 'lost'; break; }
              const f = F.fight;
              if (step % reactSteps === 0) {
                F.reel = f.surge <= 0 && !(f.surgeWindup > 0) && f.jump <= 0 && !(f.jumpWindup > 0) && f.tension < 0.84;
                const h = (f.surgeWindup > 0 && f.nextHeading != null) ? f.nextHeading : f.heading;
                fishing.setRod(h >= 0 ? -1 : 1);
              }
              fishing.tickFish(TICK);
              ticks++;
              if (S.fish.phase === 'fight' && S.fish.fight) {
                const ff = S.fish.fight;
                if (ff.dist > out.maxDist) out.maxDist = ff.dist;
                if (!S.fish.reel && ff.tension > out.maxNonReelT) out.maxNonReelT = ff.tension;
                if (S.fish.reel && ff.surge <= 0 && ff.tension > out.maxNonSurgeReelT) out.maxNonSurgeReelT = ff.tension;
                if (ff.surge > 0 && prevSurge <= 0) totSurges++;
                if (ff.surge > 0) totSurgeSec += TICK;
                if (ff.jump > 0 && prevJump <= 0) totJumps++;
                if (ff.glide > 0 && prevGlide <= 0) totGlides++;
                if (ff.lunge && !prevLunge) totLunges++;
                const sgn = Math.sign(ff.heading || 1);
                if (sgn !== prevSign) { totFlips++; prevSign = sgn; }
                if (ff.heading > 0) totDown++;
                if (ff.softMouthWarn) sawSoft = true;
                totTurn += Math.abs(ff.ang - prevAng) / TICK;
                totDrift += (ff.ang - prevAng) / TICK; // signed: + swings the fish downstream (+X)
                totTen += ff.tension;
                totShake += Math.abs(ff.headShake || 0);
                totTicks++;
                prevSurge = ff.surge; prevJump = ff.jump; prevGlide = ff.glide; prevLunge = !!ff.lunge; prevAng = ff.ang;
              }
            }
            totDur += ticks * TICK;
            if (sawSoft) out.softMouthWarns++;
            out[res] = (out[res] || 0) + 1;
          }
        } finally {
          game.bus.fns.push(...fns);
          S.fish = saved.fish; S.day = saved.day; S.profile = saved.prof; G.rng.state = saved.rng;
          clearCatchTimer();
        }
        out.maxDist = Math.round(out.maxDist * 10) / 10;
        out.maxNonReelT = Math.round(out.maxNonReelT * 1000) / 1000;
        out.maxNonSurgeReelT = Math.round(out.maxNonSurgeReelT * 1000) / 1000;
        out.avgDur = Math.round((totDur / seeds) * 100) / 100;
        out.avgSurges = Math.round((totSurges / seeds) * 100) / 100;
        out.avgSurgeDur = Math.round((totSurges ? totSurgeSec / totSurges : 0) * 100) / 100;
        out.avgFlips = Math.round((totFlips / seeds) * 100) / 100;
        out.avgJumps = Math.round((totJumps / seeds) * 100) / 100;
        out.avgGlides = Math.round((totGlides / seeds) * 100) / 100;
        out.avgLunges = Math.round((totLunges / seeds) * 100) / 100;
        out.downstreamShare = Math.round((totTicks ? totDown / totTicks : 0) * 1000) / 1000;
        out.avgTurnSpeed = Math.round((totTicks ? totTurn / totTicks : 0) * 1000) / 1000;
        out.avgHeadShake = Math.round((totTicks ? totShake / totTicks : 0) * 1000) / 1000;
        out.avgDownDrift = Math.round((totTicks ? totDrift / totTicks : 0) * 10000) / 10000; // rad/s
        out.avgTension = Math.round((totTicks ? totTen / totTicks : 0) * 1000) / 1000;
        return out;
      }
      case 'vectorFins': return vectorFinProfile(a[0], a[1] || 240);
      case 'holdPlate': {
        const spId = a[0], hold = !!a[1];
        st._heldPlates = st._heldPlates || {};
        if (hold) { if (PLATES[spId] && !st._heldPlates[spId]) st._heldPlates[spId] = PLATES[spId]; delete PLATES[spId]; }
        else if (st._heldPlates[spId]) { PLATES[spId] = st._heldPlates[spId]; delete st._heldPlates[spId]; }
        return !!PLATES[spId];
      }
      case 'revealAll': for (const id in S.day.spots) S.day.spots[id].revealed = true; return true;
      case 'clear': if (st._heldPlates) { for (const k in st._heldPlates) { PLATES[k] = st._heldPlates[k]; delete st._heldPlates[k]; } } clearCatchTimer(); dropSpot(); dropMap(); st.glDrawn = ''; st.hidden = false; st.hiddenAt = 0; try { localStorage.clear(); } catch (e) { /* ignore */ } G.newerSave = false; G.S = freshState(); ui.resetNoteCache(); applySettings(); goScene('title'); return true;
      default: throw new Error('unknown act ' + name);
    }
  },
};
