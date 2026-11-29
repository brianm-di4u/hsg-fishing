// DOM screens, HUD, spot card, fishing controls, modals and toasts.
import { G } from './state.js';
import { LAKES, LAKE_IDS, MONTHS, TIERS, CHAPTERS, SPECIES, ABUNDANCE, HABITAT, LURES, SPOT_TYPES, UPGRADES, LURE_PRICES, STATE_RECORDS, RECORD_RULE, LIMITS_TEXT, EVENT_TEXT, CLIMATE } from './data.js';
import { getLake } from './lakes.js';
import { fmtW, fmtWShort, fmtClock, fmtMoney, esc, clamp } from './util.js';
import { airTemp, phaseOf, troutSeason, kickerActive, genAt } from './sim.js';
import { runHome, runMinutes, limits, standings, playerBag, tournamentPace, generating, canFish, lureList, TOTAL_LANDMARKS, tier2Unlocked, endowmentTier } from './game.js';
import { drawFish, SCENES as ART_SCENES } from './art.js';
import { stopAllContinuous } from './audio.js';

const $ = (s) => document.querySelector(s);
export const UI = { wi: null, cardFor: null, noteIdx: 0, journalTab: 'species', lastScene: null, currentNote: null, noteKey: null, fieldNotes: {} };
let NOTES = [];
export function setNotes(n) { NOTES = n; }
export function nextNote() { const n = NOTES[UI.noteIdx % NOTES.length]; UI.noteIdx++; if (n && G.S) G.S.profile.journal.notes[n.id] = 1; return n; }
export function resetNoteCache() { UI.noteKey = null; UI.currentNote = null; }
function sceneNote(key) {
  if (UI.noteKey === key && UI.currentNote) return UI.currentNote;
  UI.noteKey = key;
  UI.currentNote = nextNote();
  return UI.currentNote;
}

const I_SUN = '<circle cx="12" cy="12" r="4.5" fill="#F2A541"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="#F2A541" stroke-width="2" stroke-linecap="round"/>';
const I_CLOUD = '<path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.2 4.4 4.4 0 0 0 7 18z" fill="#C3D3DF" stroke="#14283A" stroke-width="1.2"/>';
const icon = (inner) => `<svg class="wxi" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
const LM_ICON_PATHS = {
  dam: 'M3 16V8h18v8M6 16v-5m4 5v-5m4 5v-5m4 5v-5M2 16h20',
  park: 'M12 3L6 12h3.5L5 18h14l-4.5-6H18L12 3zM12 18v3',
  house: 'M4 11l8-6 8 6v8H4v-8zM9 19v-5h6v5',
  garden: 'M12 6a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM12 11v8M8 14c1.5 0 3 1 4 2M16 14c-1.5 0-3 1-4 2',
  hatchery: 'M4 12c3-4 8-5 13-2l3-2v8l-3-2c-5 3-10 2-13-2z',
  creek: 'M4 9c3-2 5 2 8 0s5 2 8 0M4 15c3-2 5 2 8 0s5 2 8 0',
  town: 'M5 19V9l7-4 7 4v10H5zM10 14h4',
  crystal: 'M12 3l6 6-6 12-6-12 6-6zM12 3v18',
};
export const lmSvg = (kind, sz = 18) => `<svg class="lm-ico" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${LM_ICON_PATHS[kind] || LM_ICON_PATHS.town}"/></svg>`;
const UI_ICON_PATHS = {
  anchor: '<circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V20M7.5 10.5h9M5.5 14.5a6.5 6.5 0 0 0 13 0M4.5 15l1-1.5 1.5 1M19.5 15l-1-1.5-1.5 1"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11M12 14.5v2.2"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a2 2 0 0 0 0 4h3M16 6h3a2 2 0 0 1 0 4h-3M12 13v4M8.5 20h7M10 17h4"/>',
  check: '<path d="M5 13l4.5 4.5L19 7"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  warn: '<path d="M12 3.5L2.8 19.5h18.4L12 3.5zM12 10v4.2M12 17.2h.01"/>',
  shield: '<path d="M12 3l7 3v5.5c0 4.6-3 7.8-7 9.5-4-1.7-7-4.9-7-9.5V6l7-3zM9.2 12.2l2 2 3.8-4"/>',
  sonar: '<circle cx="6.5" cy="17.5" r="1.6" fill="currentColor" stroke="none"/><path d="M10.5 17.5a4 4 0 0 0-4-4M14.5 17.5a8 8 0 0 0-8-8M18.5 17.5a12 12 0 0 0-12-12"/>',
  star: '<path d="M12 3.5l2.5 5.1 5.6.8-4.1 4 .9 5.6L12 16.3 7.1 19l.9-5.6-4.1-4 5.6-.8L12 3.5z"/>',
};
export const uiSvg = (kind, sz = 18) => `<svg class="ui-ico ui-ico-${kind}" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICON_PATHS[kind] || ''}</svg>`;
// Cover-type pictograms mirroring main.js pinIcon() 1:1 for the Spot List & Icon Legend drawer (W5-S3-11).
const PIN_ICON_PATHS = {
  docks: '<path d="M5 10.5L12 4.5l7 6M8 13v5.5M16 13v5.5"/><rect x="6.5" y="10.5" width="11" height="2.4" fill="currentColor" stroke="none"/>',
  brush: '<path d="M12 18.5V5.5M12 13L6 8.5M12 13l6-4.5M12 9.5L8.5 5.5M12 9.5l3.5-4"/>',
  point: '<path d="M5 17L12 6l7 11z" fill="currentColor" stroke="none"/>',
  grass: '<path d="M7 18.5L5.5 7M12 18.5V7M17 18.5L18.5 7"/>',
  riprap: '<circle cx="8.5" cy="14.5" r="3" fill="currentColor" stroke="none"/><circle cx="15.5" cy="14.5" r="3" fill="currentColor" stroke="none"/><circle cx="12" cy="9" r="3" fill="currentColor" stroke="none"/>',
  tailrace: '<circle cx="8.5" cy="13" r="2.7" fill="currentColor" stroke="none"/><circle cx="15.5" cy="13" r="2.7" fill="currentColor" stroke="none"/><circle cx="12" cy="8" r="2.7" fill="currentColor" stroke="none"/><path d="M5 18.5h14"/>',
  channel: '<path d="M5 8.5h6v7h8"/>',
  cove: '<path d="M6 6.5v5.5a6 6 0 0 0 12 0V6.5"/>',
  flat: '<path d="M5 9.5h14M5 14.5h14"/>',
  creek: '<path d="M5 8.5l4.5 3.5L14 9.5l5 3.5M5 14.5l4.5 3.5L14 15.5l5 3.5"/>',
  island: '<ellipse cx="12" cy="15.5" rx="7" ry="2.6" fill="currentColor" stroke="none"/><path d="M8.5 14.5L12 5.5l3.5 9z" fill="currentColor" stroke="none"/>',
  open: '<path d="M6 13.5a7.5 7.5 0 0 1 12 0M6.5 17.5a7 7 0 0 1 11 0"/>',
  ramp: UI_ICON_PATHS.anchor,
};
export const pinSvg = (type, sz = 16) => `<svg class="pin-ico pin-ico-${type}" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PIN_ICON_PATHS[type] || PIN_ICON_PATHS.open}</svg>`;
const CHAMPION_CUP_SVG = '<svg class="trophy-svg" width="76" height="76" viewBox="0 0 76 76" aria-hidden="true"><defs><linearGradient id="cup-brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F6E0A8"/><stop offset="48%" stop-color="#D4AF37"/><stop offset="100%" stop-color="#8A6A3A"/></linearGradient></defs><circle cx="38" cy="38" r="35" fill="rgba(20,40,58,0.88)" stroke="#8A6A3A" stroke-width="2.5"/><path d="M23 18h30v14c0 9-6.7 16-15 16s-15-7-15-16V18z" fill="url(#cup-brass)" stroke="#14283A" stroke-width="1.8" stroke-linejoin="round"/><path d="M23 22h-7c-2.5 0-4 2-4 4.5 0 4.5 3.5 8 11 8.5M53 22h7c2.5 0 4 2 4 4.5 0 4.5-3.5 8-11 8.5" fill="none" stroke="#D4AF37" stroke-width="3" stroke-linecap="round"/><rect x="35.5" y="47" width="5" height="10" rx="1" fill="url(#cup-brass)"/><path d="M27 61h22l-3-4.5H30L27 61z" fill="url(#cup-brass)" stroke="#8A6A3A" stroke-width="1.4" stroke-linejoin="round"/><path d="M38 24l2.2 4.4 4.8.7-3.5 3.4.8 4.8-4.3-2.3-4.3 2.3.8-4.8-3.5-3.4 4.8-.7L38 24z" fill="#F6F3EC" stroke="#8A6A3A" stroke-width="1.2"/></svg>';
const SKY = {
  clear: [icon(I_SUN), 'Clear'],
  partly: [icon('<g transform="translate(-3 -3) scale(.8)">' + I_SUN + '</g>' + I_CLOUD), 'Partly cloudy'],
  overcast: [icon(I_CLOUD), 'Overcast'],
  rain: [icon(I_CLOUD + '<path d="M9 20l-1 3M13 20l-1 3M17 20l-1 3" stroke="#4C8FA8" stroke-width="2" stroke-linecap="round"/>'), 'Rain'],
  storm: [icon(I_CLOUD + '<path d="M12 17l-2 4h3l-2 3" stroke="#F2A541" stroke-width="2" fill="none" stroke-linecap="round"/>'), 'Storms'],
  snow: [icon(I_CLOUD + '<path d="M8 21h0M12 22h0M16 21h0" stroke="#F6F3EC" stroke-width="3" stroke-linecap="round"/>'), 'Snow'],
};
const SCENES = ['title', 'campaign', 'setup', 'briefing', 'weighin', 'results', 'shop', 'journal', 'help', 'settings'];
const units = () => G.S.settings.units;
const W = (w) => fmtW(w, units());

function noteHTML(n) {
  if (!n) return '';
  return `<aside class="note"><h3>${uiSvg('anchor', 16)} Dock Note</h3><p class="q">${esc(n.q)} <b>${esc(n.a)}.</b></p><p>${esc(n.text)}</p><p class="src">Source: ${esc(n.source)}${n.claim ? ' <span class="badge">claim</span>' : ''}</p></aside>`;
}
function titleNoteHTML(n) {
  if (!n) return '';
  return `<aside class="note title-note" data-expanded="false"><div class="note-head"><h3>${uiSvg('anchor', 16)} Dock Note</h3><span class="note-preview">${esc(n.q)} <b>${esc(n.a)}.</b></span><button type="button" class="note-toggle" data-act="toggleTitleNote" aria-expanded="false" aria-label="Read full Dock Note">Read</button></div><div class="note-body"><p class="q">${esc(n.q)} <b>${esc(n.a)}.</b></p><p>${esc(n.text)}</p><p class="src">Source: ${esc(n.source)}${n.claim ? ' <span class="badge">claim</span>' : ''}</p></div></aside>`;
}
function aboutFactsCard() {
  return `<section class="card about-facts"><h3>About Facts &amp; Estimates</h3>
    <p><b>Real Hot Springs &amp; Arkansas facts:</b> lake sizes, dam history, climate normals, species lists, statewide limits, state records and Dock Notes come from the project's research files and audited trivia bank.</p>
    <p><b>Game estimates:</b> water temperatures, fish weights, spawn windows beyond the sourced crappie values, bite odds and Carpenter Dam generation schedules are game logic. Lake Catherine's non-trout species follow the Ouachita River list.</p>
    <p><b>Game fiction:</b> fishing spots, launch ramps, Razorstone Tackle, livewell checks, tournament rules, purses and the angler field are fictional.</p></section>`;
}

// ---------- scene switching ----------
export function syncPrefs() {
  const S = G.S; const sc = S.scene;
  const html = document.documentElement;
  const themeChanged = !!(html.dataset.theme && html.dataset.theme !== S.ui.theme);
  document.body.className = `scene-${sc}` + (S.ui.reduced ? ' reduced' : '') + (S.settings.textScale >= 1.3 ? ' ts-large' : '') + (document.body.classList.contains('portrait') ? ' portrait' : '') + (document.body.classList.contains('short-land') ? ' short-land' : '');
  html.classList.toggle('reduced', !!S.ui.reduced);
  if (themeChanged) {
    html.classList.add('theme-snap');
    html.dataset.theme = S.ui.theme;
    void html.offsetWidth;
    html.classList.remove('theme-snap');
  } else {
    html.dataset.theme = S.ui.theme;
  }
  html.style.setProperty('--ts', S.settings.textScale);
}
export function renderScene() {
  const S = G.S; const sc = S.scene;
  syncPrefs();
  for (const id of SCENES) { const el = $('#scene-' + id); if (el) el.hidden = id !== sc; }
  const play = sc === 'map' || sc === 'fish';
  const cvEl = $('#cv'); if (cvEl) cvEl.tabIndex = play ? 0 : -1;
  $('#hud').hidden = !play;
  $('#mapbar').hidden = sc !== 'map';
  $('#fishbar').hidden = sc !== 'fish';
  if (sc !== 'map') { $('#card').hidden = true; }
  const fresh = UI.lastScene !== sc; UI.lastScene = sc;
  if (fresh) resetNoteCache();
  const fn = R[sc]; if (fn) { $('#scene-' + sc).innerHTML = fn(); if (fresh) focusFirst('#scene-' + sc); }
  if (play) renderHUD();
  if (sc === 'map') { renderMapbar(); renderCard(); }
  if (sc === 'fish') renderFishbar();
  if (sc === 'weighin') paintWeighFish();
  syncMapStatusOffset();
}
function pickFocus(root) { return root && (root.querySelector('[autofocus]') || root.querySelector('.btn.primary') || root.querySelector('button')); }
export function focusScene() { focusFirst('#scene-' + G.S.scene); }
function focusFirst(sel) { const el = pickFocus($(sel)); if (el) try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }

const R = {};
R.title = () => {
  const S = G.S; const n = sceneNote('title');
  const saveNotice = G.newerSave
    ? 'Saved by a newer version — leaving your save untouched; this visit will not save.'
    : !G.storage
      ? 'Browser storage is off — progress lasts for this session only.'
      : '';
  return `<div class="title-wrap">
    <h1><span class="t1">Ouachita</span> <span class="t2">Bass Classic</span></h1>
    <p class="sub">A fishing tournament on the lakes around Hot Springs, Arkansas</p>
    <nav class="menu" aria-label="Main menu">
      ${S.resume ? `<button class="btn primary" data-act="resume">Resume: ${esc(S.resume.event.name)}</button>` : ''}
      <button class="btn ${S.resume ? '' : 'primary'}" data-act="go" data-to="campaign" ${S.resume ? '' : 'autofocus'}>Follow the River <small>campaign</small></button>
      <button class="btn" data-act="setup" data-mode="quick">Quick Tournament</button>
      <button class="btn" data-act="setup" data-mode="free">Free Fish</button>
      <div class="row"><button class="btn ghost" data-act="go" data-to="journal">Journal</button><button class="btn ghost" data-act="go" data-to="help">How to Play</button><button class="btn ghost" data-act="go" data-to="settings">Settings</button></div>
    </nav>
    ${saveNotice ? `<p class="save-notice" role="status">${saveNotice}</p>` : ''}
    ${titleNoteHTML(n)}
    <p class="credit">Hot Springs Games · MIT · Facts from the project's research files; spots, ramps, rules, purses, anglers and estimates are game fiction. Species plates, title, weigh-in and dam art were generated with AI image tools.</p>
  </div>`;
};

R.campaign = () => {
  const P = G.S.profile, C = P.campaign;
  const node = (ch) => {
    const L = LAKES[ch.lake]; const T = TIERS[ch.tier];
    const open = C.unlocked.includes(ch.id); const best = C.best[ch.id]; const passed = C.passed[ch.id];
    const prev = CHAPTERS[CHAPTERS.indexOf(ch) - 1];
    const lockTxt = ch.id === 'side' ? 'Finish top 5 at Lake Catherine to take the side trip.' : prev ? `Finish top ${prev.need} in ${prev.event} to open${prev.gate ? ' ' + prev.gate : ' this event'}.` : '';
    return `<li class="chain-node ${open ? 'open' : 'locked'} ${passed ? 'passed' : ''} ${ch.side ? 'side' : ''}">
      ${(() => { const art = ART_SCENES['dam-' + { catherine: 'remmel', hamilton: 'carpenter', ouachita: 'blakely', degray: 'degray' }[ch.lake]];
        return art ? `<div class="dam art" style="background-image:url('${art.src}')"><span class="cap"><b>${esc(L.dam)}</b> ${L.damYear}</span></div>` : `<div class="dam"><b>${esc(L.dam)}</b><span>${L.damYear}</span></div>`; })()}
      <div class="lake-card">
        <h3>${esc(L.name)} <small>${MONTHS[ch.month - 1]}</small></h3>
        <p class="ev">${esc(ch.event)} · ${esc(T.name)}${T.days ? ' · 2 days' : ''}${T.pairs ? ' · pairs' : ''}</p>
        <p>${esc(ch.blurb)}</p>
        ${open ? `<p class="need">${ch.id === 'ch4' ? 'Win it all.' : ch.side ? 'Top 3 pays.' : `Need: top ${ch.need}`}${best ? ` · Best: ${ord(best)}` : ''}${passed ? ' · <b>Cleared</b>' : ''}</p>
          <button class="btn primary" data-act="play" data-ch="${ch.id}">${best ? 'Fish it again' : 'Fish it'}</button>`
        : `<p class="lock">${uiSvg('lock', 16)} ${esc(lockTxt)}</p>`}
      </div></li>`;
  };
  return `<div class="page">
    <header class="page-h"><button class="btn ghost back" data-act="go" data-to="title" aria-label="Back to title">← Title</button><h2>Follow the River</h2><span class="money">${fmtMoney(P.money)}</span></header>
    <p class="lede">Climb the Ouachita River's dam chain: Lake Catherine below Carpenter Dam, Lake Hamilton below Blakely Mountain Dam, then the championship on Lake Ouachita. DeGray Lake on the Caddo River is a side trip.</p>
    ${C.champion ? `<p class="banner win">${uiSvg('trophy', 18)} Ouachita Classic champion!</p>` : ''}
    <ol class="chain">${CHAPTERS.filter((c) => !c.side).map(node).join('')}</ol>
    <h3 class="side-h">Side trip</h3>
    <ol class="chain">${node(CHAPTERS.find((c) => c.side))}</ol>
    <div class="row center"><button class="btn" data-act="go" data-to="shop">Razorstone Tackle (shop)</button></div>
  </div>`;
};

// Read-only lake checklist count (W1-S4-15): species logged on a lake out of the species documented there.
export function lakeTally(lake) {
  const J = G.S.profile.journal, ids = Object.keys(ABUNDANCE[lake] || {});
  return { got: ids.filter((id) => J.species[id] && (J.species[id].lakes || []).includes(lake)).length, of: ids.length };
}
const lakeTallyChip = (lake) => { const c = lakeTally(lake); return `<span class="badge lake-tally" data-lake="${lake}">${uiSvg('check', 13)} ${esc(LAKES[lake].short)} ${c.got}/${c.of} species</span>`; };
const lakeTallyRow = (lake) => `<p class="hint lake-tally-row">Journal: ${lakeTallyChip(lake)}</p>`;
R.setup = () => {
  const o = UI.setup || (UI.setup = { mode: 'quick', lake: 'hamilton', month: 5, tier: 'regional' });
  const chip = (name, val, cur, label) => `<button class="chip ${val === cur ? 'on' : ''}" aria-pressed="${val === cur}" data-act="pick" data-k="${name}" data-v="${val}">${label}</button>`;
  const tierSub = (t) => {
    const T = TIERS[t];
    if (T.pairs) return 'pairs, evening';
    if (T.derby) return `1 fish, ${T.field} boats`;
    if (T.days > 1) return `${T.days} days, ${T.field} boats`;
    return `1 day, ${T.field} boats`;
  };
  return `<div class="page">
    <header class="page-h"><button class="btn ghost back" data-act="go" data-to="title">← Title</button><h2>${o.mode === 'free' ? 'Free Fish' : 'Quick Tournament'}</h2></header>
    <fieldset><legend>Lake</legend><div class="chips lakes">${LAKE_IDS.map((id) => chip('lake', id, o.lake, `<b>${LAKES[id].name}</b><small>${LAKES[id].acres}</small>`)).join('')}</div>${o.mode === 'free' ? lakeTallyRow(o.lake) : ''}</fieldset>
    <fieldset><legend>Month</legend><div class="chips months">${MONTHS.map((m, i) => chip('month', i + 1, o.month, m.slice(0, 3))).join('')}</div>
      <p class="hint month-hint">${monthHint(o.lake, o.month)}</p></fieldset>
    ${o.mode === 'quick' ? `<fieldset><legend>Tier</legend><div class="chips">${['club', 'regional', 'finale', 'championship', 'derby'].map((t) => chip('tier', t, o.tier, `<b>${TIERS[t].name}</b><small>${tierSub(t)}</small>`)).join('')}</div></fieldset>` : `<p class="hint">Statewide limits apply: ${esc(LIMITS_TEXT)}</p>`}
    <div class="row center"><button class="btn primary" data-act="startSetup">Go fishing</button></div>
  </div>`;
};
function monthHint(lake, m) {
  const c = CLIMATE[m - 1];
  const bits = [`Normals: high ${c.hi}°F, low ${c.lo}°F, ${c.p} in of rain.`];
  if (lake === 'catherine' && troutSeason(m)) bits.push('Rainbow trout are stocked in the Carpenter Dam tailrace.');
  if ((lake === 'ouachita' || lake === 'degray') && (m === 12 || m <= 2)) bits.push('Eagle season.');
  if (kickerActive(lake, m)) bits.push('Post-spawn kicker month.');
  if (c.hi >= 90) bits.push('Summer heat: fish go deep at midday.');
  return esc(bits.join(' '));
}

R.briefing = () => {
  const S = G.S, E = S.event, D = S.day, L = LAKES[E.lake], T = TIERS[E.tier];
  const w = D.weather; const sky = SKY[w.sky];
  const pace = tournamentPace();
  const formatLines = [];
  if (T.free) {
    formatLines.push(`Fish ${fmtClock(D.start)}–${fmtClock(D.end)} from ${esc(getLake(E.lake).ramp.name)}.`);
    formatLines.push('Statewide limits: 10 black bass (max 4 smallmouth), 30 crappie.');
  } else {
    formatLines.push(`${fmtClock(D.start)} launch · Check in by <b>${fmtClock(D.end)}</b> at ${esc(getLake(E.lake).ramp.name)}.`);
    formatLines.push(T.derby
      ? `One fish wins: heaviest game fish · ${T.field} boats.`
      : `${T.limit}-bass limit, cull as you go · ${T.field} ${T.pairs ? 'teams' : 'boats'}${E.days > 1 ? ` · Day ${E.day} of ${E.days}` : ''}.${T.pairs ? ` Pairs: you and ${esc(E.partner.name)} of ${esc(E.partner.town)} share a livewell.` : ''}`);
    formatLines.push(`Late: −1 lb/min (>15 min DQ).${pace && !pace.isDay2 ? ` Projected top-${pace.cutRank} cut: ~<b>${W(pace.cutTarget)}</b>.` : ''}`);
  }
  const hooks = [];
  if (pace && pace.isDay2) {
    const gapTxt = pace.day1Deficit > 0 ? `${W(pace.day1Deficit)} behind 1st (${W(pace.day1Leader)})` : `leading by ${W(pace.day1Lead)}`;
    hooks.push(['day2', `Day 1 standing: ${ord(pace.day1Rank)} of ${pace.fieldSize} (${W(pace.day1Total)}) — ${gapTxt}. Projected top-${pace.cutRank} cut: ~${W(pace.cutTarget)}.`]);
  }
  if (D.snow) hooks.push(['snow', EVENT_TEXT.snow]);
  if (E.lake === 'catherine') {
    hooks.push(['gen', `Carpenter Dam generation board: ${D.gen.map(([a, b]) => `${fmtClock(a)}–${fmtClock(b)}`).join(', ')} (tailrace closes while running).${troutSeason(E.month) ? ' Trout stocked Nov–Apr.' : ''}`]);
  }
  if (E.chapter === 'ch1' && !S.profile.onboarded) {
    const pn = E.partner ? E.partner.name.split(' ')[0] : 'Partner';
    const Lk = getLake(E.lake);
    const bluff = Lk.spot('c-bluff');
    const bMin = bluff ? runMinutes(Lk.ramp, bluff) : 10;
    hooks.push(['partner', `${pn}'s pick: start at Bluff Bank Bend — ${bMin}-min run, 14 ft prespawn rock point, snag-safe.`]);
  }
  if (w.clarity === 'muddy') hooks.push(['mud', EVENT_TEXT.mud]);
  if (w.hi >= 90) hooks.push(['heat', EVENT_TEXT.heat]);
  if (kickerActive(E.lake, E.month)) hooks.push(['kicker', EVENT_TEXT.kicker]);
  if (E.lake === 'ouachita') hooks.push(['slow', EVENT_TEXT.slow]);
  if (D.eagle) hooks.push(['eagle', 'Eagle season: watch for a bald eagle circling over baitfish.']);
  if (!hooks.length) {
    const ph = phaseOf('largemouth', w.water, E.month);
    hooks.push(['season', `Bass pattern: ${ph} (${Math.round(w.water)}°F est.). Sunrise ${fmtClock(D.sun.rise)}, sunset ${fmtClock(D.sun.set)}.`]);
  }
  const n = sceneNote('briefing');
  return `<div class="page brief">
    <header class="page-h"><button class="btn ghost back" data-act="quit">← Quit</button><h2>${esc(E.name)}</h2></header>
    ${(() => { const art = ART_SCENES['dam-' + { catherine: 'remmel', hamilton: 'carpenter', ouachita: 'blakely', degray: 'degray' }[E.lake]]; return art ? `<div class="hero-banner" style="background-image:url('${art.src}')" role="img" aria-label="${esc(L.dam)}, painted"><span class="cap">${esc(L.name)} · ${esc(L.dam)} (${L.damYear}) · ${esc(L.acres)}</span></div>` : ''; })()}
    <div class="cols brief-cards">
      <section class="card"><h3>Format &amp; Target</h3>${formatLines.map((l) => `<p>${l}</p>`).join('')}</section>
      <section class="card wx"><h3>Water &amp; Sky</h3>
        <p class="big"><span aria-hidden="true">${sky[0]}</span> ${sky[1]} · high ${w.hi}°F, low ${w.lo}°F · wind ${w.wind} mph</p>
        <p>Water <b>${Math.round(w.water)}°F</b> <span class="est">game estimate</span> · ${w.clarity} water · Sunset ${fmtClock(D.sun.set)}.</p></section>
      <section class="card hook-card"><h3>Today's Hook</h3>${hooks.map(([k, t]) => `<p class="hook-line ev-${k}">${esc(t)}</p>`).join('')}</section>
    </div>
    <div class="row center brief-cta">${D.snow ? '<button class="btn primary" data-act="snowDelay">Wait a day</button>' : `<button class="btn primary" data-act="launch" autofocus>Launch from ${esc(getLake(E.lake).ramp.name)}</button>`}</div>
    <details class="card facts-drawer">
      <summary>Lake facts &amp; water notes · ${esc(L.name)} (${esc(L.acres)})</summary>
      <ul class="facts">${L.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <p class="hint">Air temperatures follow Hot Springs' monthly normals; water temperatures and generation times are game estimates.</p>
    </details>
    ${noteHTML(n)}
  </div>`;
};

// ---------- HUD ----------
function fmtClockShort(min) {
  min = Math.round(min); const h = Math.floor(min / 60) % 24, m = min % 60;
  const h12 = ((h + 11) % 12) + 1; return `${h12}:${String(m).padStart(2, '0')}${h < 12 ? 'a' : 'p'}`;
}
function fmtClockBare(min) {
  min = Math.round(min); const h = Math.floor(min / 60) % 24, m = min % 60;
  const h12 = ((h + 11) % 12) + 1; return `${h12}:${String(m).padStart(2, '0')}`;
}
let lastWellKey = null;
let lastWellRaw = 0;
let wellFlashT = 0;
export function renderHUD() {
  const S = G.S, D = S.day, E = S.event; if (!D) return;
  const T = TIERS[E.tier];
  const home = runHome(); const lm = limits(); const bag = playerBag();
  const pace = tournamentPace();
  const sky = SKY[D.weather.sky];
  const left = D.end - D.clock;
  const slack = left - home;
  const compact = window.innerWidth <= 520;
  const clockEl = $('#hud-clock');
  clockEl.innerHTML = compact
    ? `<b>${fmtClockShort(D.clock)}</b><small>${T.free ? `til ${fmtClockBare(D.end)}` : `in ${fmtClockBare(D.end)}`}${home ? `·${home}m` : ''}</small>`
    : `<b>${fmtClock(D.clock)}</b><small>${T.free ? `until ${fmtClock(D.end)}` : `in by ${fmtClock(D.end)}`}${home ? ` · ${home}m run` : ''}</small>`;
  clockEl.setAttribute('aria-label', `${fmtClock(D.clock)}, ${T.free ? 'until' : 'check-in by'} ${fmtClock(D.end)}${home ? `, ${home} minute run home` : ''}`);
  clockEl.classList.toggle('final-hour', !T.free && left <= 60 && slack > 15);
  clockEl.classList.toggle('warn', !T.free && slack <= 15 && slack > 0);
  clockEl.classList.toggle('late', !T.free && slack <= 0);
  const wellEl = $('#hud-well');
  const wellKey = `${E.lake}:${E.day}:${D.seed ?? 0}`;
  if (lastWellKey !== wellKey) {
    lastWellKey = wellKey;
    lastWellRaw = bag.raw;
    clearTimeout(wellFlashT); wellFlashT = 0;
    wellEl.classList.remove('well-flash');
  } else if (bag.raw > lastWellRaw + 1e-6) {
    lastWellRaw = bag.raw;
    if (!S.ui.reduced) {
      wellEl.classList.remove('well-flash');
      void wellEl.offsetWidth;
      wellEl.classList.add('well-flash');
      clearTimeout(wellFlashT);
      wellFlashT = setTimeout(() => { wellFlashT = 0; wellEl.classList.remove('well-flash'); }, 260);
    }
  } else {
    lastWellRaw = bag.raw;
  }
  const wellChev = `<span class="hud-well-chev" aria-hidden="true">${uiSvg('chevron', 14)}</span>`;
  if (T.derby) {
    const cutLb = Math.round(pace.cutTarget);
    wellEl.innerHTML = `<span class="hud-well-body"><b>${bag.fish.length ? W(bag.big) : '—'}</b><small>top 3 ~${cutLb} lb</small></span>${wellChev}`;
    wellEl.setAttribute('aria-label', `Livewell: ${bag.fish.length ? W(bag.big) : 'empty'}, derby top-3 pace about ${W(pace.cutTarget)}. Open breakdown.`);
  } else if (T.free) {
    wellEl.innerHTML = compact
      ? `<span class="hud-well-body"><b>${lm.bass}B · ${lm.crappie}C</b><small>lim 10/30</small></span>${wellChev}`
      : `<span class="hud-well-body"><b>${lm.bass} bass · ${lm.crappie} crappie</b><small>limits 10 / 30</small></span>${wellChev}`;
    wellEl.setAttribute('aria-label', `Livewell: ${lm.bass} bass, ${lm.crappie} crappie. Open breakdown.`);
  } else if (pace && pace.isDay2) {
    const gap = pace.day1Deficit > 0 ? `−${Math.round(pace.day1Deficit * 10) / 10}lb` : `+${Math.round(pace.day1Lead * 10) / 10}lb`;
    wellEl.innerHTML = `<span class="hud-well-body"><b>${lm.bass} / ${T.limit} bass</b><small>${fmtWShort(bag.raw)}${compact ? '·' : ' · '}D1 #${pace.day1Rank} ${gap}</small></span>${wellChev}`;
    wellEl.setAttribute('aria-label', `Livewell: ${lm.bass} of ${T.limit} bass, ${W(bag.raw)}. Day 1 ${ord(pace.day1Rank)}, ${pace.day1Deficit > 0 ? W(pace.day1Deficit) + ' behind leader' : 'leading by ' + W(pace.day1Lead)}. Open breakdown.`);
  } else {
    const cutLb = pace ? Math.round(pace.cutTarget) : 0;
    wellEl.innerHTML = `<span class="hud-well-body"><b>${lm.bass} / ${T.limit} bass</b><small>${fmtWShort(bag.raw)}${compact ? '·' : ' · '}cut ~${cutLb}lb</small></span>${wellChev}`;
    wellEl.setAttribute('aria-label', `Livewell: ${lm.bass} of ${T.limit} bass, ${W(bag.raw)}, projected top-${pace ? pace.cutRank : 5} cut about ${pace ? W(pace.cutTarget) : ''}. Open breakdown.`);
  }
  const wxEl = $('#hud-wx');
  const air = Math.round(airTemp(D.weather, D.clock));
  const wtr = Math.round(D.weather.water);
  wxEl.innerHTML = compact
    ? `<b><span aria-hidden="true">${sky[0]}</span> ${air}°</b><small>${wtr}° wtr</small>`
    : `<b><span aria-hidden="true">${sky[0]}</span> ${air}°F</b><small>water ${wtr}° est.</small>`;
  wxEl.setAttribute('aria-label', `${sky[1]}, air ${air}°F, water ${wtr}°F est.`);
  wxEl.title = 'Water temperature is a game estimate';
}

// ---------- map bar and spot card ----------
export function renderMapbar() {
  const S = G.S, D = S.day, E = S.event, T = TIERS[E.tier];
  const atRamp = D.boat.at === 'ramp';
  const slack = D.end - D.clock - runHome();
  const urgent = !T.free && slack <= 15;
  const revealedN = getLake(D.lake).spots.filter((sp) => D.spots[sp.id] && D.spots[sp.id].revealed).length;
  $('#mapbar').innerHTML = `<span class="lakename">${esc(LAKES[D.lake].name)}${E.days > 1 ? ` · day ${E.day}/${E.days}` : ''}</span>
    <div class="mapbar-btns">
      <button type="button" class="btn" data-act="spotList" aria-haspopup="dialog" title="Browse spots and map legend">Spots <small>${revealedN} open</small></button>
      <button type="button" class="btn" data-act="scan" title="Sonar scan here (10 min)"><span class="btn-lbl">${uiSvg('sonar', 15)}<span>Scan</span></span> <small>10 min</small></button>
      <button type="button" class="btn ${urgent ? 'urgent' : D.clock >= D.end ? 'primary' : ''}" data-act="endDay">${T.free ? 'Call it a day' : atRamp ? 'Weigh in now' : 'Head in'} <small>${atRamp ? 'at ramp' : runHome() + ' min'}</small></button>
    </div>`;
}
export function renderCard() {
  const S = G.S, D = S.day; const el = $('#card');
  const id = UI.cardFor; if (!id || S.scene !== 'map') { el.hidden = true; return; }
  const L = getLake(D.lake);
  if (id.startsWith('lm:')) {
    const lm = L.def.landmarks.find((x) => 'lm:' + x.id === id); if (!lm) { el.hidden = true; return; }
    const visMap = S.profile.journal.landmarks || {};
    const visCount = Object.keys(visMap).length;
    const revealedSpots = L.spots.filter((sp2) => D.spots[sp2.id] && D.spots[sp2.id].revealed);
    const adj = revealedSpots
      .map((sp2) => {
        const raw = L.def.spots.find((s) => s.id === sp2.id) || sp2;
        return { sp: sp2, d: Math.hypot(raw.x - lm.x, raw.y - lm.y) };
      })
      .sort((a, b) => a.d - b.d)[0]?.sp || null;
    let tieInHtml = '', adjBtn = '';
    if (adj) {
      const ty2 = SPOT_TYPES[adj.type];
      const hereAdj = D.boat.at === adj.id;
      const runMin = hereAdj ? 0 : runMinutes(D.boat, adj);
      const covTxt = ty2.cover.length ? `, ${ty2.cover.join('/')}` : '';
      tieInHtml = `<p class="lm-tiein"><b>Angler tie-in:</b> ${esc(adj.name)} (${esc(ty2.label.toLowerCase())}, ~${adj.depth} ft${esc(covTxt)}) is the nearest water${hereAdj ? ' — boat is here' : ` (${runMin} min run)`}.</p>`;
      adjBtn = `<button type="button" class="btn primary" data-act="selectPt" data-id="${adj.id}" autofocus>View ${esc(adj.name)}</button>`;
    }
    el.innerHTML = `<h3 class="lm-head">${lmSvg(lm.kind, 18)}<span>${esc(lm.label)}</span></h3>
      <p class="sm lm-progress"><span class="badge pace-ok">${uiSvg('check', 13)} Visited</span> ${visCount}/${TOTAL_LANDMARKS} Landmarks logged in Journal</p>
      <p>${esc(lm.text)}</p>${tieInHtml}
      <div class="row">${adjBtn}<button class="btn ${adjBtn ? 'ghost' : ''}" data-act="closeCard" ${adjBtn ? '' : 'autofocus'}>Close</button></div>`;
    el.hidden = false; return;
  }
  const sp = L.spot(id); if (!sp) { el.hidden = true; return; }
  const here = D.boat.at === sp.id; const st = D.spots[sp.id] || {};
  if (sp.hidden && !st.revealed) { el.hidden = true; return; }
  const ty = SPOT_TYPES[sp.type];
  const min = here ? 0 : runMinutes(D.boat, sp);
  const cf = canFish(sp.id);
  const extra = [];
  const rawSp = L.def.spots.find((s) => s.id === sp.id) || sp;
  const adjLms = sp.id === 'ramp' ? [] : L.def.landmarks
    .map((lm) => ({ lm, d: Math.hypot(lm.x - rawSp.x, lm.y - rawSp.y) }))
    .filter((o) => o.d <= 55)
    .sort((a, b) => a.d - b.d)
    .slice(0, 2)
    .map((o) => o.lm);
  if (sp.id === 'ramp') extra.push(`${esc(L.ramp.name)}. Launch and weigh-in are here.`);
  else {
    if (S.event && S.event.chapter === 'ch1' && !S.profile.onboarded && sp.id === 'c-bluff') {
      extra.push('<span class="partner-note"><span class="badge partner">Partner pick</span> Prespawn rock point, snag-safe and clear of dam closure.</span>');
    }
    extra.push(`${esc(ty.label)} · about ${sp.depth} ft · cover: ${esc(ty.cover.join(', ') || 'open water')}.`);
    if (sp.note) extra.push(esc(sp.note));
    if (sp.marker) extra.push(`Cedar brush pile near Island Marker ${sp.marker}.`);
    if (sp.type === 'tailrace') extra.push(`Generation board: ${D.gen.map(([a, b]) => `${fmtClock(a)}–${fmtClock(b)}`).join(', ')}.${generating() ? ' <b>Generating now: closed.</b>' : ''}`);
    if (sp.type === 'grass') extra.push('Hydrilla and milfoil: treble-hook lures foul here; weedless baits come through.');
    if (D.eagle && D.eagle.spot === sp.id) extra.push('<b>A bald eagle is circling here.</b>');
    if (st.scan && D.clock < st.scan.until) {
      const rem = Math.max(1, st.scan.until - D.clock);
      const topTxt = st.scan.top && st.scan.top.length ? st.scan.top.slice(0, 2).map((x) => x.name).join(', ') : 'mixed species';
      extra.push(`<span class="scan-intel">${uiSvg('sonar', 14)} <b>Live sonar intel (${rem}m left):</b> ${esc(st.scan.activity)} activity · ${st.scan.depthBand[0]}–${st.scan.depthBand[1]} ft · ${esc(topTxt)}.</span>`);
    }
    if (st.pressure > 0.3) extra.push('Pressured: you have worked this spot hard.');
  }
  const lmLinksHtml = adjLms.length
    ? `<div class="lm-links">${adjLms.map((lm) => `<button type="button" class="btn ghost lm-link" data-act="selectPt" data-id="lm:${lm.id}">${lmSvg(lm.kind, 16)}<span>Landmark: ${esc(lm.label)}</span></button>`).join('')}</div>`
    : '';
  el.innerHTML = `<h3>${esc(sp.name || L.ramp.name)}</h3>${extra.map((x) => `<p>${x}</p>`).join('')}${lmLinksHtml}
    <div class="row">${here ? (sp.id === 'ramp' ? '' : `<button class="btn primary" data-act="fishHere" ${cf.ok ? '' : 'disabled'} autofocus>Fish here</button>`) : `<button class="btn primary" data-act="runTo" data-id="${sp.id}" autofocus>Run here <small>${min} min</small></button>`}
    <button class="btn ghost" data-act="closeCard">Close</button></div>${!cf.ok && here && sp.id !== 'ramp' ? `<p class="why">${esc(cf.why)}</p>` : ''}`;
  el.hidden = false;
}

// ---------- fishing bar (mounted once and patched in-place so pointer capture never detaches) ----------
let fbEls = null;
function ensureFishbar(bar) {
  if (fbEls && bar.contains(fbEls.action)) return fbEls;
  bar.innerHTML = `<button type="button" class="btn lure" data-act="lureMenu" aria-label="Change lure (L)"><span class="lname"></span><small class="lcol"></small></button>
    <div class="segs" role="group" aria-label="Retrieve speed">
      <button type="button" class="seg" data-act="speed" data-v="slow" title="Slow retrieve (1)">Slow</button>
      <button type="button" class="seg" data-act="speed" data-v="med" title="Med retrieve (2)">Med</button>
      <button type="button" class="seg" data-act="speed" data-v="fast" title="Fast retrieve (3)">Fast</button>
    </div>
    <div class="fight-row" role="group" aria-label="Fight controls">
      <button id="steer-left" type="button" class="btn steer steer-l" data-steer="-1" aria-label="Pull rod left" aria-pressed="false" hidden><span aria-hidden="true">◀</span><span>Pull Left</span></button>
      <button id="action" type="button" class="btn action" aria-label="Hold to cast (Space)">Hold to cast</button>
      <button id="steer-right" type="button" class="btn steer steer-r" data-steer="1" aria-label="Pull rod right" aria-pressed="false" hidden><span>Pull Right</span><span aria-hidden="true">▶</span></button>
    </div>
    <button type="button" class="btn ghost leave" data-act="leave" aria-label="Back to the map (Esc)"><span class="leave-lock" aria-hidden="true">${uiSvg('lock', 14)}</span><span>Map</span></button>`;
  fbEls = {
    lure: bar.querySelector('.btn.lure'),
    lname: bar.querySelector('.btn.lure .lname'),
    lcol: bar.querySelector('.btn.lure .lcol'),
    segsWrap: bar.querySelector('.segs'),
    segs: [...bar.querySelectorAll('.seg')],
    steerL: bar.querySelector('#steer-left'),
    action: bar.querySelector('#action'),
    steerR: bar.querySelector('#steer-right'),
    leave: bar.querySelector('.btn.leave'),
  };
  return fbEls;
}
export function renderFishbar() {
  const S = G.S, F = S.fish; if (!F) return;
  const lure = LURES[F.lure];
  const D = S.day, T = S.event ? TIERS[S.event.tier] : null;
  const slack = D && T && !T.free ? D.end - D.clock - runHome() : 999;
  const urgent = slack <= 15;
  const inFight = F.phase === 'fight';
  const snagPop = F.phase === 'snag' && !!(F.snag && !F.snag.missed);
  const canSwap = ['aim', 'back'].includes(F.phase);
  const label = { aim: 'Hold to cast', flight: 'Casting', retrieve: F.reel ? 'Reeling' : 'Hold to reel', bite: 'SET!', fight: F.reel ? 'Reeling' : 'Hold to reel', landed: 'Landed!', lost: 'Lost it', snag: snagPop ? 'Pop free!' : 'Snagged', back: 'Reeling in' }[F.phase] || 'Wait';
  const bar = $('#fishbar');
  const els = ensureFishbar(bar);
  bar.classList.toggle('in-fight', inFight);
  els.lure.hidden = inFight;
  els.lure.disabled = !canSwap;
  if (els.lname.textContent !== lure.short) els.lname.textContent = lure.short;
  if (els.lcol.textContent !== F.color) els.lcol.textContent = F.color;
  els.segsWrap.hidden = inFight;
  for (const b of els.segs) {
    const on = b.dataset.v === F.speed;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  const rodL = inFight && F.rod < -0.25;
  const rodR = inFight && F.rod > 0.25;
  els.steerL.hidden = !inFight;
  els.steerR.hidden = !inFight;
  els.steerL.classList.toggle('active', rodL);
  els.steerL.setAttribute('aria-pressed', String(rodL));
  els.steerR.classList.toggle('active', rodR);
  els.steerR.setAttribute('aria-pressed', String(rodR));
  const actCls = `btn action ph-${F.phase}${snagPop ? ' ph-snag-pop' : ''}`;
  if (els.action.className !== actCls) els.action.className = actCls;
  if (els.action.textContent !== label) els.action.textContent = label;
  const actAria = `${label} (Space)`;
  if (els.action.getAttribute('aria-label') !== actAria) els.action.setAttribute('aria-label', actAria);
  const mapLabel = urgent ? `Back to the map — check-in alert (${Math.max(0, slack)} min slack) (Esc)` : 'Back to the map (Esc)';
  els.leave.disabled = !canSwap;
  els.leave.classList.toggle('urgent', urgent);
  if (els.leave.getAttribute('aria-label') !== mapLabel) els.leave.setAttribute('aria-label', mapLabel);
}
export function syncMapStatusOffset() {
  const el = $('#status');
  const off = G.S && G.S.scene === 'map' && el && !el.hidden ? Math.ceil(el.getBoundingClientRect().height) + 6 : 0;
  document.documentElement.style.setProperty('--map-status-off', `${off}px`);
}
export function status(text, opts = {}) {
  const el = $('#status');
  const skip = !!(text && opts && opts.skip);
  const key = (skip ? '1:' : '0:') + (text || '');
  if (el.dataset.stKey !== key) {
    el.dataset.stKey = key;
    if (skip) {
      el.innerHTML = `<span class="st-txt">${esc(text)}</span><button type="button" class="skip-tips" data-act="skipTips">Skip tips</button>`;
    } else {
      el.textContent = text || '';
    }
    el.classList.toggle('has-skip', skip);
  }
  el.hidden = !text;
  syncMapStatusOffset();
}
let liveAssertT = 0;
const politeQueue = [];
let politeTimer = 0;
let lastPoliteAt = 0;
const POLITE_GAP = 150;
function drainPolite() {
  politeTimer = 0;
  if (!politeQueue.length) return;
  const el = $('#live-polite');
  if (!el) { politeQueue.length = 0; return; }
  const msg = politeQueue.shift();
  if (el.textContent === msg) {
    el.textContent = '';
    setTimeout(() => { el.textContent = msg; }, 20);
  } else {
    el.textContent = msg;
  }
  lastPoliteAt = performance.now();
  if (politeQueue.length) politeTimer = setTimeout(drainPolite, POLITE_GAP);
}
export function announcePolite(text) {
  if (!text) return;
  const msg = String(text);
  if (politeQueue.length && politeQueue[politeQueue.length - 1] === msg) return;
  politeQueue.push(msg);
  if (!politeTimer) {
    const wait = Math.max(0, POLITE_GAP - (performance.now() - lastPoliteAt));
    if (wait === 0) drainPolite();
    else politeTimer = setTimeout(drainPolite, wait);
  }
}
export function announce(text, priority = 'assertive') {
  if (!text) return;
  if (priority === 'polite') { announcePolite(text); return; }
  const el = $('#live');
  if (!el) return;
  clearTimeout(liveAssertT);
  el.textContent = '';
  liveAssertT = setTimeout(() => { liveAssertT = 0; el.textContent = text; }, 30);
}
let toastT = null;
let toastUrgentUntil = 0;
// One message region: a scene change or a modal clears non-urgent toasts, while active check-in alerts persist until expired or forced clear.
export function clearToast(force = false) {
  if (!force && Date.now() < toastUrgentUntil) return;
  toastUrgentUntil = 0;
  const el = $('#toast'); clearTimeout(toastT); el.classList.remove('show', 'urgent'); el.hidden = true;
}
export function toast(text, ms = 2600, opts = {}) {
  const now = Date.now();
  if (!opts.urgent && now < toastUrgentUntil) return;
  const el = $('#toast'); el.textContent = text; el.hidden = false; el.classList.add('show');
  el.classList.toggle('urgent', !!opts.urgent);
  toastUrgentUntil = opts.urgent ? now + ms : 0;
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastUrgentUntil = 0; el.classList.remove('show', 'urgent'); el.hidden = true; }, ms);
}

// ---------- modals ----------
const INERT_SELS = ['#stage', '#hud', '#scenes', '#card', '#mapbar', '#fishbar', '#btn-uw', '#status'];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let priorFocus = null;
let onModalOpen = null;
export function setOnModalOpen(fn) { onModalOpen = fn; }

function setBackgroundInert(flag) {
  for (const sel of INERT_SELS) {
    const el = $(sel);
    if (el) el.inert = flag;
  }
}
function modalFocusables(m) {
  return [...m.querySelectorAll(FOCUSABLE)].filter((el) => !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0);
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const m = $('#modal');
  if (!m || m.hidden) return;
  const list = modalFocusables(m);
  if (!list.length) {
    e.preventDefault();
    const sheet = m.querySelector('.sheet');
    if (sheet) try { sheet.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    return;
  }
  const first = list[0], last = list[list.length - 1], cur = document.activeElement;
  if (e.shiftKey) {
    if (cur === first || !m.contains(cur)) {
      e.preventDefault();
      try { last.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
  } else if (cur === last || !m.contains(cur)) {
    e.preventDefault();
    try { first.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
  }
});

const isCatchLocked = () => G.S.ui.modal === 'catch' || !!(G.S.fish && G.S.fish.phase === 'landed');
export function showModal(html, cls = '') {
  if (cls !== 'catch' && isCatchLocked()) return;
  const m = $('#modal');
  const alreadyOpen = !m.hidden && !!G.S.ui.modal;
  if (!alreadyOpen) {
    const ae = document.activeElement;
    priorFocus = ae && ae !== document.body && !m.contains(ae) ? ae : null;
  }
  if (onModalOpen) onModalOpen();
  stopAllContinuous();
  m.innerHTML = `<div class="sheet ${cls}"${cls === 'livewell' ? ' id="livewell-drawer"' : ''} role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  const sheet = m.querySelector('.sheet');
  const heading = sheet && sheet.querySelector('h2');
  if (sheet && heading) {
    if (!heading.id) heading.id = 'modal-title';
    sheet.setAttribute('aria-labelledby', heading.id);
  }
  setBackgroundInert(true);
  m.hidden = false;
  clearToast(); status('');
  G.S.ui.modal = cls || 'modal';
  const b = pickFocus(m) || sheet;
  if (b) try { b.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}
export function closeModal(restoreFocus = true) {
  const m = $('#modal');
  const wasOpen = !m.hidden || !!G.S.ui.modal;
  const prev = priorFocus;
  priorFocus = null;
  m.hidden = true;
  m.innerHTML = '';
  G.S.ui.modal = null;
  setBackgroundInert(false);
  if (!wasOpen || !restoreFocus) return;
  const sc = G.S && G.S.scene;
  let target = null;
  if (sc === 'fish') {
    target = $('#cv') || $('#action');
  } else if (prev && prev.isConnected && !prev.disabled && !prev.closest('[hidden]')) {
    target = prev;
  } else if (sc === 'map') {
    target = $('#cv');
  } else {
    target = pickFocus($('#scene-' + sc));
  }
  if (target) try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}

export function catchCard(fish) {
  const S = G.S; const sp = SPECIES[fish.sp]; const J = S.profile.journal.species[fish.sp];
  const pb = J && J.best === fish.w && J.n > 1;
  const first = J && J.n === 1;
  const info = fish.info;
  const keepLabel = info.ok ? (info.cull ? `Keep (cull ${W(info.cull.w)})` : 'Keep') : 'Keep';
  // length from the largemouth standard-weight curve (log10 W[g] = −5.528 + 3.273 log10 L[mm]), shape-adjusted: a game estimate
  const lenIn = Math.pow(10, (Math.log10(fish.w * 453.6) + 5.528) / 3.273) / 25.4 * Math.cbrt(0.36 / sp.art.h);
  const spot = getLake(S.day.lake).spot(S.fish ? S.fish.spot : 'ramp');
  const T = S.event ? TIERS[S.event.tier] : null;
  const home = S.day ? runHome() : 0;
  const slack = S.day && T && !T.free ? S.day.end - S.day.clock - home : 999;
  const checkinBanner = slack <= 15
    ? `<p class="checkin-alert${slack <= 0 ? ' late' : ''}" role="alert">${uiSvg('warn', 18)}<span>${slack <= 0
      ? `Late for check-in (${Math.abs(slack)} min over)! Head to the ramp now — 1 lb/min penalty, >15 min is a DQ.`
      : `Check-in alert: ${slack} min to spare after the ${home}-min run home (check-in ${fmtClock(S.day.end)}).`}</span></p>`
    : '';
  showModal(`<div class="catch-hero reveal-s1"><canvas id="catch-cv" aria-hidden="true"></canvas></div><h2>${esc(sp.name)}</h2>
    <p class="weight reveal-s2">${W(fish.w)}<span class="len">about ${Math.round(lenIn)} in</span></p>
    <p class="sm where">${esc(spot ? spot.name : '')} · ${esc(LAKES[S.day.lake].name)}</p>
    ${info.ok && info.cull ? `<p class="cull">Culls your smallest fish: <b>${W(info.cull.w)}</b> (${esc(SPECIES[info.cull.sp].name.toLowerCase())})</p>` : ''}
    <p class="ribbons reveal-s3">${first ? '<span class="badge new">New species for your journal!</span>' : pb ? '<span class="badge new">New personal best!</span>' : ''}${sp.bass && fish.w >= 5 ? '<span class="badge kick">Kicker</span>' : ''}${S.day && S.day.livewell.length && fish.w > Math.max(...S.day.livewell.map((f) => f.w)) ? '<span class="badge big">Big fish of the day</span>' : ''}</p>
    <p class="sm">${esc(LURES[fish.lure].short)}, ${esc(fish.color)} · ${fmtClock(fish.t)}</p>
    ${info.ok ? '' : `<p class="why">${esc(info.why)}</p>`}
    ${checkinBanner}
    <div class="row center catch-actions">${info.ok ? `<button class="btn primary" data-act="keep" autofocus>${keepLabel}</button>` : ''}<button class="btn ${info.ok ? '' : 'primary'}" data-act="release" ${info.ok ? '' : 'autofocus'}>Release</button></div>`, 'catch');
  const cv = document.getElementById('catch-cv'); const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.min(520, window.innerWidth - 64), ch = Math.round(cw * 0.42);
  cv.width = cw * dpr; cv.height = ch * dpr; cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
  // the fish's size on the card grows with its weight relative to the species' range
  const k = clamp(Math.cbrt(fish.w / sp.max), 0.28, 1);
  const c = cv.getContext('2d'); c.scale(dpr, dpr); drawFish(c, fish.sp, cw / 2, ch / 2, (cw * (0.42 + 0.48 * k)) / (sp.art.len * 1.08), { dpr });
}

export function livewellDrawer() {
  if (isCatchLocked()) return;
  const S = G.S, D = S.day, E = S.event; if (!D || !E) return;
  const T = TIERS[E.tier], lm = limits(), bag = playerBag(), pace = tournamentPace();
  const home = runHome(), slack = D.end - D.clock - home;
  const lw = D.livewell;
  const bassFull = !T.free && !T.derby && lm.bass >= T.limit;
  const cullIdx = bassFull ? lw.reduce((best, f, i) => (SPECIES[f.sp].bass && (best < 0 || f.w < lw[best].w) ? i : best), -1) : (T.derby && lw.length ? 0 : -1);
  let paceHtml = '';
  if (T.free) {
    paceHtml = `<div class="lw-pace"><p><b>Statewide limits:</b> ${lm.bass} / 10 black bass (${lm.small} / 4 smallmouth) · ${lm.crappie} / 30 crappie.</p>
      <p class="sm">Total kept weight: <b>${W(bag.raw)}</b> · Day ends at ${fmtClock(D.end)}.</p></div>`;
  } else if (pace) {
    const statusBadge = pace.inCut
      ? `<span class="badge pace-ok">On top-${pace.cutRank} pace</span>`
      : `<span class="badge pace-need">Need ~${W(pace.cutGap)} for top ${pace.cutRank}</span>`;
    const day2Line = pace.isDay2
      ? `<p><b>Day 1 standing:</b> ${ord(pace.day1Rank)} of ${pace.fieldSize} (${W(pace.day1Total)}) — ${pace.day1Deficit > 0 ? `${W(pace.day1Deficit)} behind 1st (${W(pace.day1Leader)})` : `leading by ${W(pace.day1Lead)}`}. Live 2-day total: <b>${W(pace.liveTotal)}</b>.</p>`
      : '';
    const checkinLine = slack <= 15
      ? `<p class="checkin-alert${slack <= 0 ? ' late' : ''}" role="alert">${uiSvg('warn', 18)}<span>${slack <= 0 ? `Late for check-in (${Math.abs(slack)} min over)! Head to the ramp now.` : `Check-in alert: ${slack} min to spare after the ${home}-min run home.`}</span></p>`
      : `<p class="sm">Check-in ${fmtClock(D.end)} · ${home ? `${home} min run home · ` : ''}${slack} min to spare.</p>`;
    paceHtml = `<div class="lw-pace">
      <p><b>Today's bag:</b> ${W(bag.raw)} (${T.derby ? `${bag.fish.length} / 1 derby fish` : `${lm.bass} / ${T.limit} bass`}) ${statusBadge}</p>
      <p><b>Projected pace:</b> Top-${pace.cutRank} cut ~<b>${W(pace.cutTarget)}</b> · 1st ~<b>${W(pace.leaderTarget)}</b>${pace.wxNote ? ` <span class="sm">${esc(pace.wxNote)}</span>` : ''}</p>
      ${day2Line}
      ${checkinLine}
    </div>`;
  }
  const rowsHtml = lw.length
    ? `<ul class="lw-list">${lw.map((f, i) => {
      const isCull = i === cullIdx;
      const tags = `${f.by === 'partner' ? '<span class="badge partner">Partner</span>' : ''}${isCull ? '<span class="badge cull-tag">Smallest · next cull</span>' : ''}`;
      return `<li class="lw-row${isCull ? ' cull-floor' : ''}"><div><span class="lw-name">#${i + 1} ${esc(SPECIES[f.sp].name)}</span> <span class="lw-meta">${tags}</span></div><span class="lw-w">${W(f.w)}</span></li>`;
    }).join('')}</ul>`
    : `<p class="sm">Livewell is empty. ${T.free ? 'Catch and keep legal bass or crappie.' : T.derby ? 'Land your heaviest game fish.' : `Keep your best ${T.limit} black bass.`}</p>`;
  const cullFoot = cullIdx >= 0 ? `<p class="sm">Beat <b>${W(lw[cullIdx].w)}</b> to upgrade your bag.${D.culled.length ? ` Culled today: ${D.culled.length}.` : ''}</p>` : (D.culled.length ? `<p class="sm">Culled today: ${D.culled.length}.</p>` : '');
  showModal(`<h2>${T.free ? 'Livewell' : 'Livewell &amp; pace'}</h2>${paceHtml}${rowsHtml}${cullFoot}<div class="row center"><button class="btn primary" data-act="closeModal" autofocus>Close</button></div>`, 'livewell');
}

export function spotListDrawer() {
  if (isCatchLocked()) return;
  const S = G.S, D = S.day, E = S.event; if (!D || !E) return;
  const L = getLake(D.lake);
  const onboarding = !!(E.chapter === 'ch1' && !S.profile.onboarded);
  const items = L.spots
    .filter((sp) => D.spots[sp.id] && D.spots[sp.id].revealed)
    .map((sp) => {
      const st = D.spots[sp.id] || {};
      const here = D.boat.at === sp.id;
      const min = here ? 0 : runMinutes(D.boat, sp);
      const partnerPick = onboarding && sp.id === 'c-bluff' && !(st.fished || st.pressure > 0);
      return { sp, st, here, min, partnerPick };
    })
    .sort((a, b) => (b.partnerPick - a.partnerPick) || (b.here - a.here) || (a.min - b.min));
  const spotRows = items.map(({ sp, st, here, min, partnerPick }) => {
    const ty = SPOT_TYPES[sp.type];
    const closed = sp.type === 'tailrace' && generating();
    const eagle = !!(D.eagle && D.eagle.spot === sp.id);
    const scanned = !!(st.scan && D.clock < st.scan.until);
    const fished = !!(st.fished || st.pressure > 0);
    const pressured = st.pressure > 0.3;
    const tags = [
      partnerPick ? `<span class="badge partner">${uiSvg('star', 12)} Partner pick</span>` : '',
      here ? '<span class="badge pace-ok">Here</span>' : '',
      closed ? '<span class="badge pace-need">Closed</span>' : '',
      eagle ? '<span class="badge">Eagle</span>' : '',
      scanned ? `<span class="badge pace-ok">${uiSvg('sonar', 12)} Scan ${st.scan.depthBand[0]}–${st.scan.depthBand[1]} ft</span>` : '',
      pressured ? '<span class="badge pressured">Pressured</span>' : fished ? '<span class="sm">Fished</span>' : '',
    ].filter(Boolean).join(' ');
    const pinCls = closed ? ' closed' : sp.hidden ? ' hidden-brush' : pressured ? ' pressured' : partnerPick ? ' partner-pick' : '';
    return `<li><button type="button" class="btn sl-row" data-act="pickSpotFromList" data-id="${sp.id}" data-cover="${sp.type}">
      <span class="sl-pin${pinCls}" data-cover="${sp.type}" aria-hidden="true">${pinSvg(sp.type, 16)}</span>
      <span class="sl-info">
        <span class="sl-main"><b>${esc(sp.name)}</b> <span class="sl-tags">${tags}</span></span>
        <small>${esc(ty.label)} · ~${sp.depth} ft · ${here ? 'Boat here' : `${min} min run`}</small>
      </span>
    </button></li>`;
  }).join('');
  const visMap = S.profile.journal.landmarks || {};
  const lmChips = L.def.landmarks.map((lm) => {
    const got = !!visMap[`${D.lake}:${lm.id}`];
    return `<button type="button" class="chip sl-lm" data-act="pickSpotFromList" data-id="lm:${lm.id}">${lmSvg(lm.kind, 16)}<span>${esc(lm.label)}</span>${got ? uiSvg('check', 14) : ''}</button>`;
  }).join('');
  const lakeTypes = ['ramp', ...new Set(items.map(({ sp }) => sp.type))];
  const coverKeyHtml = lakeTypes.map((t) => {
    const ty2 = SPOT_TYPES[t];
    const cls = t === 'ramp' ? ' ramp' : '';
    return `<li class="sl-key-item" data-cover="${t}"><span class="sl-pin sm-pin${cls}" aria-hidden="true">${pinSvg(t, 13)}</span><span>${esc(ty2 ? ty2.label : t)}</span></li>`;
  }).join('');
  const legend = `<div class="sl-legend"><h3>Cover pictograms</h3><ul class="sl-cover-key">${coverKeyHtml}</ul><h3>Map legend</h3><ul class="sl-state-key">
    <li><b>Ochre pin + icon:</b> Open spot (shape shows cover)</li>
    <li><b>Dashed outer ring:</b> Pressured spot</li>
    <li><b>Top-right ${uiSvg('check', 13)} pip:</b> Fished today</li>
    <li><b>Lower-right ${uiSvg('sonar', 13)} pip:</b> Live 45-min sonar intel</li>
    <li><b>Green pin + dashed halo &amp; diamond:</b> Revealed cedar brush pile</li>
    <li><b>Crimson pin + slash &amp; X:</b> Closed tailrace (generating)</li>
    <li><b>Double white ring + ${uiSvg('star', 13)}:</b> Ch. 1 Partner pick</li>
    <li><b>Framed square badge:</b> Historic landmark (${uiSvg('check', 13)} visited)</li>
  </ul></div>`;
  const sec = D.lastScan && D.lastScan.sector && D.clock < D.lastScan.until ? D.lastScan.sector : null;
  const secHtml = sec && sec.best
    ? `<p class="sector-summary"><b>HD Structure Chart sector (${sec.count} spots · ${sec.depthBand[0]}–${sec.depthBand[1]} ft):</b> Strongest return at ${esc(sec.best.name)} (${esc(sec.best.activity)} activity, ${sec.best.depthBand[0]}–${sec.best.depthBand[1]} ft).</p>`
    : '';
  showModal(`<div class="sl-head"><h2>${esc(L.def.name)} spots &amp; legend</h2><button type="button" class="btn primary sl-close" data-act="closeModal" autofocus>Close</button></div>
    ${secHtml}
    <ul class="sl-list">${spotRows}</ul>
    <h3 class="sl-sub">Landmarks</h3><div class="chips sl-lms">${lmChips}</div>
    ${legend}`, 'spotlist');
}

export function confirmEndDayModal() {
  if (isCatchLocked()) return;
  const S = G.S, D = S.day; if (!D) return;
  const left = Math.max(0, D.end - D.clock);
  showModal(`<h2>Weigh in with 0 lb?</h2>
    <p>Your livewell is empty and you still have <b>${left} minutes</b> before ${fmtClock(D.end)} check-in. Weighing in early records 0 lb for today.</p>
    <div class="row center">
      <button type="button" class="btn primary" data-act="closeModal" autofocus>Keep fishing</button>
      <button type="button" class="btn" data-act="confirmEndDay">Weigh in with 0 lb</button>
    </div>`, 'confirm');
}
export function confirmQuitModal() {
  if (isCatchLocked()) return;
  const S = G.S, E = S && S.event; if (!E) return;
  const note = E.day > 1
    ? `You are on Day ${E.day} of ${E.days} in ${esc(E.name)}. Quitting now abandons your Day 1 standings and clears your saved event.`
    : `Quitting ${esc(E.name)} now abandons today's progress and clears your saved event.`;
  showModal(`<h2>Quit to title?</h2>
    <p>${note}</p>
    <div class="row center">
      <button type="button" class="btn primary" data-act="closeModal" autofocus>Keep fishing</button>
      <button type="button" class="btn" data-act="confirmQuit">Quit to title</button>
    </div>`, 'confirm');
}

export function lureMenu() {
  if (isCatchLocked()) return;
  const F = G.S.fish; if (!F || !['aim', 'back'].includes(F.phase)) return;
  const D = G.S.day, sp = D ? getLake(D.lake).spot(F.spot) : null;
  const ty = sp ? SPOT_TYPES[sp.type] : null;
  let condStrip = '';
  if (sp && D && ty) {
    const coverList = ty.cover.length ? ty.cover.join('/') : 'open water';
    const snagNote = ['brush', 'docks', 'cove', 'creek'].includes(sp.type) ? ' (weedless safest)' : sp.type === 'grass' ? ' (fouls trebles)' : '';
    const phase = phaseOf('largemouth', D.weather.water, D.month);
    const clar = D.weather.clarity;
    const colCue = clar === 'clear' ? 'natural colors' : clar === 'muddy' ? 'bright/dark + thump' : 'natural or bright';
    condStrip = `<p class="spot-cond" aria-label="Spot conditions">${esc(sp.name)} · ~${sp.depth} ft · ${esc(coverList + snagNote)} · ${Math.round(D.weather.water)}°F est. (${esc(phase)}) · ${esc(clar)} water → ${esc(colCue)}</p>`;
  }
  const ids = lureList();
  showModal(`<div class="tackle-head"><div class="tackle-top"><h2>Tackle box</h2><button type="button" class="btn primary tackle-done" data-act="closeModal" aria-label="Close tackle box (Done)">Done</button></div>${condStrip}</div><div class="lures">${ids.map((id) => {
    const L = LURES[id];
    const wTag = L.weedless ? `<span class="lure-tag weedless">${uiSvg('shield', 14)} Weedless</span>` : '';
    return `<div class="lure-row ${F.lure === id ? 'on' : ''}" data-lure-id="${id}"><div><div class="lure-head"><b>${esc(L.name)}</b>${wTag}</div><p>${esc(L.tip)}</p></div><div class="chips">${L.colors.map((c) => `<button type="button" class="chip ${F.lure === id && F.color === c ? 'on' : ''}" aria-pressed="${F.lure === id && F.color === c}" data-act="pickLure" data-id="${id}" data-c="${c}">${esc(c)}</button>`).join('')}</div></div>`;
  }).join('')}</div>`, 'tackle');
}
export function patchLureMenu() {
  const F = G.S.fish;
  const sheet = $('#modal .sheet.tackle');
  if (!F || !sheet) { lureMenu(); return; }
  sheet.querySelectorAll('.lure-row[data-lure-id]').forEach((row) => {
    row.classList.toggle('on', row.dataset.lureId === F.lure);
  });
  sheet.querySelectorAll('[data-act="pickLure"]').forEach((b) => {
    const on = b.dataset.id === F.lure && b.dataset.c === F.color;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

export function pauseMenu() {
  if (isCatchLocked()) return;
  stopAllContinuous();
  const S = G.S, T = S.event ? TIERS[S.event.tier] : null;
  // W5-S3-08 / CD-WF5-08: when the narrow or 130% text-scale HUD folds #btn-help away, How to Play moves up to sit right under Resume.
  const helpEl = document.getElementById('btn-help');
  const helpFolded = !!helpEl && getComputedStyle(helpEl).display === 'none';
  const helpBtn = `<button class="btn" data-act="go" data-to="help">How to Play</button>`;
  showModal(`<h2>Paused</h2><div class="menu${helpFolded ? ' help-folded' : ''}">
    <button class="btn primary" data-act="closeModal" autofocus>Resume</button>
    ${helpFolded ? helpBtn : ''}
    <button class="btn" data-act="go" data-to="journal">Journal</button>
    ${helpFolded ? '' : helpBtn}
    <button class="btn" data-act="go" data-to="settings">Settings</button>
    ${S.day && !S.day.done ? `<button class="btn" data-act="endDay">${T && T.free ? 'Call it a day' : 'Head in and weigh in'}</button>` : ''}
    <button class="btn ghost" data-act="quit">Quit to title</button></div>`, 'pause');
}

// ---------- weigh-in ----------
// Seven-segment display (SVG): mounted once with fixed digit slots and patched in-place so LED segments transition smoothly.
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
const SEG_PATHS = {
  a: 'M4,0 h14 l3,3 -3,3 h-14 l-3,-3z',
  b: 'M22,4 l3,3 v13 l-3,3 -3,-3 v-13z',
  c: 'M22,26 l3,3 v13 l-3,3 -3,-3 v-13z',
  d: 'M4,46 h14 l3,3 -3,3 h-14 l-3,-3z',
  e: 'M0,26 l3,3 v13 l-3,3 -3,-3 v-13z',
  f: 'M0,4 l3,3 v13 l-3,3 -3,-3 v-13z',
  g: 'M4,23 h14 l3,3 -3,3 h-14 l-3,-3z',
};
const SEG_KEYS = Object.keys(SEG_PATHS);
function sevenSeg(text, slots = 0) {
  const s = String(text);
  const n = Math.max(slots || 0, s.length);
  const chars = s.padStart(n, ' ').split('');
  const W = 32;
  const body = chars.map((ch, i) => {
    const on = SEG[ch] || '';
    return `<g data-slot="${i}" transform="translate(${6 + i * W},4) skewX(-6)">${SEG_KEYS.map((k) => `<path data-seg="${k}" d="${SEG_PATHS[k]}" class="${on.includes(k) ? 'on' : 'off'}"/>`).join('')}</g>`;
  }).join('');
  return `<svg class="seg7" data-slots="${n}" viewBox="0 0 ${n * W + 8} 60" aria-hidden="true">${body}</svg>`;
}
function patchSevenSeg(svg, text) {
  const s = String(text);
  const groups = svg.querySelectorAll('g[data-slot]');
  const n = groups.length;
  if (!n || s.length > n) {
    svg.outerHTML = sevenSeg(s, Math.max(n, s.length));
    return;
  }
  const chars = s.padStart(n, ' ').split('');
  for (let i = 0; i < n; i++) {
    const on = SEG[chars[i]] || '';
    const paths = groups[i].querySelectorAll('path[data-seg]');
    for (let j = 0; j < paths.length; j++) {
      const lit = on.includes(paths[j].dataset.seg);
      paths[j].classList.toggle('on', lit);
      paths[j].classList.toggle('off', !lit);
    }
  }
}
function weighState(E, res, T, wi) {
  const bag = res.player;
  const shown = Math.min(bag.fish.length, wi.step);
  const counting = wi.step > bag.fish.length;
  const sum = counting ? bag.total : bag.fish.slice(0, shown).reduce((acc, f) => acc + f.w, 0);
  const digits = fmtWShort(sum);
  const slots = Math.max(4, fmtWShort(bag.raw).length, fmtWShort(bag.total).length, digits.length);
  const showBoard = !T.free && wi.step > bag.fish.length + 1;
  const done = !!(wi.step >= 99 || wi.done);
  return { bag, shown, counting, digits, slots, showBoard, done };
}
function weighBagItemInner(f) {
  return `<canvas data-fish="${f.sp}" data-w="${f.w}" width="96" height="44" aria-hidden="true"></canvas><span>${esc(SPECIES[f.sp].name)}</span><b>${fmtWShort(f.w)}</b>`;
}
function weighBoardHTML(E, T, enter = false) {
  const st = standings(); const top = st.rows.slice(0, 10); if (!top.includes(st.me)) top.push(st.me);
  const tieNote = st.exactTie && st.tieBroken ? ' · <b>tied (other tie broken by big fish)</b>' : st.exactTie ? ' · <b>tied</b>' : st.tieBroken ? ' · <b>tie broken by big fish</b>' : '';
  return `<table class="board${enter ? ' board-enter' : ''}"><caption>${E.days > 1 ? `Standings after day ${E.day}` : 'Final standings'}${tieNote}</caption>
    <thead><tr><th>#</th><th>${T.pairs ? 'Team' : 'Angler'}</th><th>${T.derby ? 'Fish' : 'Total'}</th><th>Big</th></tr></thead><tbody>
    ${top.map((r) => `<tr class="${r.you ? 'you' : ''}"><td>${r.tied && !r.dq && r.oz > 0 ? 'T' + r.rank : r.rank}</td><td>${esc(r.name)}<small>${esc(r.town)}</small></td><td>${r.dq ? 'DQ' : fmtWShort(r.total)}</td><td>${fmtWShort(r.big)}</td></tr>`).join('')}</tbody></table>`;
}
function weighActionHTML(E, T, done) {
  if (!done) return '<button class="btn" data-act="skipWeigh">Skip</button>';
  return E.day < E.days && !T.free
    ? '<button class="btn primary" data-act="nextDay" autofocus>On to day 2</button>'
    : '<button class="btn primary" data-act="finish" autofocus>Results</button>';
}
R.weighin = () => {
  const S = G.S, E = S.event, res = E.results[E.day - 1], T = TIERS[E.tier];
  const wi = UI.wi || { step: 99, done: true };
  const { bag, shown, digits, slots, showBoard, done } = weighState(E, res, T, wi);
  const board = showBoard ? weighBoardHTML(E, T, false) : '';
  const endow = endowmentTier(S.profile);
  const sponsorRibbon = endow
    ? `<p class="sponsor-ribbon ${endow}">${uiSvg('trophy', 14)}<span>Ouachita Conservation Endowment · ${endow === 'patron' ? 'Patron' : 'Steward'} Sponsor</span></p>`
    : '';
  return `<div class="page wi">
    <div class="scoreboard" role="group" aria-label="Weigh-in scoreboard">
      <div class="grille" aria-hidden="true"></div>
      <h2>${esc(E.name)}${E.days > 1 ? ` · Day ${E.day}` : ''}</h2>
      ${sponsorRibbon}
      <div class="neon" aria-live="polite"><span class="sr-only">${digits}</span>${sevenSeg(digits, slots)}</div>
      <p class="neon-sub">${T.derby ? 'heaviest fish' : `${bag.fish.length} fish`}${bag.penalty ? ` · late ${bag.late} min: −${W(bag.penalty)}` : ''}${bag.dq ? ' · DISQUALIFIED (over 15 min late)' : ''}</p>
      <ul class="bag">${bag.fish.slice(0, shown).map((f) => `<li class="bag-item">${weighBagItemInner(f)}</li>`).join('')}</ul>
    </div>
    <div class="wi-board">${board}</div>
    <div class="row center wi-actions" data-wi-done="${done ? '1' : '0'}">${weighActionHTML(E, T, done)}</div>
  </div>`;
};
function paintFishCanvas(cv) {
  if (!cv || !cv.dataset.fish) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = 96 * dpr; cv.height = 44 * dpr; cv.style.width = '96px'; cv.style.height = '44px';
  const sp = SPECIES[cv.dataset.fish];
  if (!sp) return;
  const k = cv.dataset.w ? clamp(0.55 + Math.cbrt(+cv.dataset.w / sp.max) * 0.6, 0.55, 1) : 1; // bigger fish, bigger thumbnail
  const c = cv.getContext('2d'); c.scale(dpr, dpr); drawFish(c, cv.dataset.fish, 48, 22, 74 * k / sp.art.len, { dpr });
  cv.dataset.painted = '1';
}
function paintWeighFish(force = false) {
  document.querySelectorAll('canvas[data-fish]').forEach((cv) => {
    if (force || !cv.dataset.painted) paintFishCanvas(cv);
  });
}
export function patchWeighin(instant = false) {
  const S = G.S, E = S && S.event;
  const root = $('#scene-weighin');
  const sb = root && root.querySelector('.scoreboard');
  if (!E || !root || root.hidden || !sb) {
    if (S && S.scene === 'weighin') renderScene();
    return;
  }
  const res = E.results[E.day - 1];
  if (!res) return;
  const T = TIERS[E.tier];
  const wi = UI.wi || { step: 99, done: true };
  const { bag, shown, digits, showBoard, done } = weighState(E, res, T, wi);
  const animate = !instant && !S.ui.reduced;
  const neon = sb.querySelector('.neon');
  if (neon) {
    const sr = neon.querySelector('.sr-only');
    if (sr && sr.textContent !== digits) sr.textContent = digits;
    const svg = neon.querySelector('svg.seg7');
    if (svg) patchSevenSeg(svg, digits);
  }
  const bagEl = sb.querySelector('ul.bag');
  if (bagEl) {
    const existing = bagEl.children.length;
    for (let i = existing; i < shown; i++) {
      const li = document.createElement('li');
      li.className = animate ? 'bag-item bag-enter' : 'bag-item';
      li.innerHTML = weighBagItemInner(bag.fish[i]);
      bagEl.appendChild(li);
      paintFishCanvas(li.querySelector('canvas[data-fish]'));
    }
  }
  const boardWrap = root.querySelector('.wi-board');
  if (boardWrap && showBoard && !boardWrap.querySelector('table.board')) {
    boardWrap.innerHTML = weighBoardHTML(E, T, animate);
  }
  const actWrap = root.querySelector('.wi-actions');
  const doneKey = done ? '1' : '0';
  if (actWrap && actWrap.dataset.wiDone !== doneKey) {
    actWrap.dataset.wiDone = doneKey;
    actWrap.innerHTML = weighActionHTML(E, T, done);
  }
}

// One-line preview of what changes in each chapter this clear opens (W2-S4-04). Ch. 1 also opens the DeGray side trip
// (game.js finishEvent). The lines come from CHAPTERS[].shift, which only restates facts the chapter blurbs already give.
function shiftHTML(ch, o) {
  if (!o.passed || !o.next) return '';
  const ids = ch.id === 'ch1' ? [o.next, 'side'] : [o.next];
  return ids.map((id) => CHAPTERS.find((c) => c.id === id)).filter((c) => c && c.shift)
    .map((c) => `<p class="res-shift res-s2" data-ch="${c.id}"><b>${c.side ? 'Side trip' : 'What changes'}:</b> ${esc(c.shift)}</p>`).join('');
}

R.results = () => {
  const S = G.S, E = S.event, o = E.outcome || {}, T = TIERS[E.tier], P = S.profile;
  const ch = CHAPTERS.find((c) => c.id === E.chapter);
  let head = '', body = '';
  if (T.free) {
    const bag = E.results[E.results.length - 1].player;
    const lm = limits();
    head = 'Day on the water';
    body = `<p class="res-s1">You kept ${lm.bass} black bass and ${lm.crappie} crappie (${W(bag.raw)}) and caught ${S.day.caught} fish in all.</p>
      <div class="card warden res-s2"><h3>Livewell check</h3><p>A wildlife officer checks your livewell at the ramp: ${lm.bass} black bass (${lm.small} smallmouth), ${lm.crappie} crappie. <b>All legal.</b></p><p class="sm">${esc(LIMITS_TEXT)}</p></div>`;
  } else {
    head = o.champion ? 'Champion!' : `${ord(o.rank)} of ${o.of}`;
    body = `<p class="big res-s1">${E.kind === 'campaign' ? `Payout ${fmtMoney(o.payout)}${o.bigPot ? ` + big-fish pot ${fmtMoney(o.bigPot)}` : ''}` : `Payout would be ${fmtMoney(o.payout)}`}</p>`;
    if (ch && !o.champion) {
      if (o.passed) body += `<p class="banner win res-s2">${ch.gate ? `${esc(ch.gate)} is open: on to ${esc(LAKES[CHAPTERS.find((c) => c.id === o.next).lake].name)}.` : o.next ? `Qualified: ${esc(CHAPTERS.find((c) => c.id === o.next).event)} is next.` : 'Cleared!'}</p>${shiftHTML(ch, o)}`;
      else body += `<p class="banner res-s2">You needed top ${ch.need}. Try the event again with a new day on the water.</p>`;
    }
    if (o.champion) body += `<div class="trophy res-trophy" aria-hidden="true">${CHAMPION_CUP_SVG}</div><p class="banner win res-s2">You won the Ouachita Classic Championship. The whole river chain, from Remmel Dam to Blakely Mountain, is yours.</p>`;
    if (ch && ch.side && o.rank <= 3 && !o.dq) body += '<p class="res-s2">Side-trip money in the bank. The eagles say hello.</p>';
  }
  const n = o.champion ? null : sceneNote('results');
  return `<div class="page res res-enter"><h2>${head}</h2>${body}
    <div class="row center res-actions">
      ${E.kind === 'campaign' ? `${!o.passed && ch && !ch.side ? `<button class="btn primary" data-act="play" data-ch="${ch.id}" autofocus>Try again</button>` : ''}
        ${o.passed && o.next ? `<button class="btn primary" data-act="play" data-ch="${o.next}" autofocus>Next: ${esc(CHAPTERS.find((c) => c.id === o.next).event)}</button>` : ''}
        <button class="btn ${o.champion || (ch && ch.side) ? 'primary' : ''}" data-act="go" data-to="campaign">River Chain</button><button class="btn" data-act="go" data-to="shop">Tackle shop</button>`
      : `<button class="btn primary" data-act="again" autofocus>Fish again</button><button class="btn" data-act="go" data-to="title">Title</button>`}
    </div>${n ? noteHTML(n) : ''}${P.money ? `<p class="sm center">Bank: ${fmtMoney(P.money)}</p>` : ''}</div>`;
};

R.shop = () => {
  const P = G.S.profile;
  const t2Open = tier2Unlocked(P);
  const row = ([id, u]) => {
    const needReq = !!(u.requires && !P.upgrades[u.requires]);
    const reqName = needReq && UPGRADES[u.requires] ? UPGRADES[u.requires].badge || UPGRADES[u.requires].name : '';
    const act = P.upgrades[id]
      ? `<span class="owned">${uiSvg('check', 15)} Owned</span>`
      : needReq
        ? `<button class="btn" data-act="buy" data-id="${id}" disabled>Requires ${esc(reqName)}</button>`
        : `<button class="btn" data-act="buy" data-id="${id}" ${P.money < u.price ? 'disabled' : ''}>Buy ${fmtMoney(u.price)}</button>`;
    return `<li class="shop-row" data-shop-id="${id}"><div><b>${esc(u.name)}</b><p>${esc(u.effect)}</p>${u.fact ? `<p class="sm">${esc(u.fact)}</p>` : ''}</div>${act}</li>`;
  };
  const up1 = Object.entries(UPGRADES).filter(([, u]) => u.tier !== 2).map(row).join('');
  const up2 = Object.entries(UPGRADES).filter(([, u]) => u.tier === 2 && !u.prestige).map(row).join('');
  const prestige = Object.entries(UPGRADES).filter(([, u]) => u.prestige).map(row).join('');
  const lures = Object.entries(LURE_PRICES).map(([id, pr]) => `<li class="shop-row" data-shop-id="${id}"><div><b>${esc(LURES[id].name)}</b><p>${esc(LURES[id].tip)}</p></div>
    ${P.lures.includes(id) ? `<span class="owned">${uiSvg('check', 15)} Owned</span>` : `<button class="btn" data-act="buy" data-id="${id}" ${P.money < pr ? 'disabled' : ''}>Buy ${fmtMoney(pr)}</button>`}</li>`).join('');
  const t2Section = t2Open
    ? `<h3>Pro Gear (Tier 2)</h3><p class="sm">Optional late-campaign upgrades unlocked after Chapter 2. Every tournament remains winnable on Tier-1 gear.</p><ul class="shop">${up2}</ul>
       <h3>Conservation Endowment</h3><p class="sm">Optional prestige commendations supporting Arkansas reservoir conservation.</p><ul class="shop">${prestige}</ul>`
    : `<h3>Pro Gear (Tier 2)</h3><p class="card t2-lock">${uiSvg('lock', 16)} Clear Spa City Regional, Event 1 (Chapter 2) to unlock Tier-2 Pro Gear (70 mph Pro Outboard, HD Structure Chart, Carbon-Drag Reel, Tungsten Deep-Drop Kit) and the Ouachita Conservation Endowment.</p>`;
  return `<div class="page"><header class="page-h"><button class="btn ghost back" data-act="go" data-to="campaign">← River Chain</button><h2>Razorstone Tackle</h2><span class="money">${fmtMoney(P.money)}</span></header>
    <p class="lede">Named for Hot Springs novaculite — Latin for "razor stone." Upgrades and lures carry through the campaign; Quick and Free modes use your upgrades and every lure.</p>
    <h3>Upgrades</h3><ul class="shop">${up1}</ul>${t2Section}<h3>Lures</h3><ul class="shop">${lures}</ul></div>`;
};

const HAB_LABEL = { shallow: 'coves/flats', docks: 'docks', point: 'points', brush: 'brush', grass: 'grass', channel: 'channels', riprap: 'riprap', tailrace: 'tailrace', creek: 'creeks', island: 'islands', open: 'open water' };
function speciesFacts(id, sp) {
  const lakeIds = LAKE_IDS.filter((lid) => ABUNDANCE[lid] && ABUNDANCE[lid][id] > 0);
  const habTbl = HABITAT[sp.group] || {};
  const phases = Object.values(habTbl);
  const score = {};
  let minD = 999, maxD = 0;
  for (const ph of phases) {
    if (ph.d) { minD = Math.min(minD, ph.d[0]); maxD = Math.max(maxD, ph.d[1]); }
    for (const [k, v] of Object.entries(ph.h || {})) {
      if (v >= 0.7 && HAB_LABEL[k]) score[k] = Math.max(score[k] || 0, v);
    }
  }
  const topHabs = Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => HAB_LABEL[k]);
  const depthTxt = minD <= maxD ? `${minD}–${maxD} ft` : '';
  const seasonTxt = sp.group === 'trout' ? 'Nov–Apr stocked' : (sp.spawn && sp.spawn[0] > 0 ? `spawns ~${sp.spawn[0]}–${sp.spawn[1]}°F` : '');
  return { lakeIds, topHabs, depthTxt, seasonTxt };
}
function speciesHint(id, sp) {
  const { lakeIds, topHabs, depthTxt, seasonTxt } = speciesFacts(id, sp);
  const lakes = lakeIds.map((lid) => LAKES[lid].short);
  const parts = [];
  if (lakes.length) parts.push(`${lakes.length === 1 ? 'Lake' : 'Lakes'}: ${lakes.join(', ')}`);
  if (topHabs.length) parts.push(`${topHabs.join(', ')}${depthTxt ? ` (${depthTxt})` : ''}`);
  if (seasonTxt) parts.push(seasonTxt);
  return parts.join(' · ') || 'not caught yet';
}
// W5-S5-05: Naturalist Field Note for a caught species. Built only from data.js (ABUNDANCE, HABITAT, SPECIES.spawn,
// the statewide limits and STATE_RECORDS) and the player's own Journal entry, so it adds no new real-world fact (CD-WF0-04).
function fieldNoteHTML(id, sp, e, open) {
  const { lakeIds, topHabs, depthTxt, seasonTxt } = speciesFacts(id, sp);
  const rec = STATE_RECORDS.find((r) => r.sp.toLowerCase() === sp.name.toLowerCase());
  const rows = [];
  rows.push(['Your log', `${e.n} caught · best ${W(e.best)}${e.lakes.length ? ` · on ${e.lakes.map((l) => LAKES[l].short).join(', ')}` : ''}`]);
  if (lakeIds.length) rows.push(['Found in', lakeIds.map((lid) => LAKES[lid].name).join(', ')]);
  if (topHabs.length) rows.push(['Where to look', `${topHabs.join(', ')}${depthTxt ? ` · ${depthTxt} across the year` : ''}`]);
  if (seasonTxt) rows.push(['Season', seasonTxt]);
  if (sp.bass) rows.push(['Daily limit', sp.small ? 'Counts toward 10 black bass, no more than 4 of them smallmouth' : 'Counts toward 10 black bass']);
  else if (sp.crappie) rows.push(['Daily limit', 'Counts toward 30 crappie']);
  if (rec) rows.push(['Arkansas record', `${rec.w} · ${rec.water} · ${rec.date}`]);
  return `<div class="field-note" id="fn-${id}" role="region" aria-label="${esc(sp.name)} field note"${open ? '' : ' hidden'}><h4>${uiSvg('anchor', 14)} Field Note</h4><dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="sm">Habitat, depth and season are game estimates.</p></div>`;
}
function speciesCard(id, sp, e) {
  const canvas = `<canvas data-fish="${id}" width="96" height="44" aria-hidden="true"></canvas>`;
  if (!e) return `<li><div class="sp-card">${canvas}<div><b>???</b><small>${esc(speciesHint(id, sp))}</small></div></div></li>`;
  const open = !!UI.fieldNotes[id];
  return `<li class="got${open ? ' open' : ''}" data-sp="${id}"><button type="button" class="sp-card" data-act="fieldNote" data-id="${id}" aria-expanded="${open}" aria-controls="fn-${id}">${canvas}<div><b>${esc(sp.name)}</b><small>${e.n} caught · best ${W(e.best)} · ${e.lakes.map((l) => LAKES[l].short).join(', ')}</small></div><span class="sp-chev" aria-hidden="true">${uiSvg('chevron', 16)}</span></button>${fieldNoteHTML(id, sp, e, open)}</li>`;
}
// Toggled in place (CD-WF5-05): no renderScene, so focus, scroll and the painted fish canvases stay put.
export function toggleFieldNote(id) {
  const li = document.querySelector(`#scene-journal .species li[data-sp="${id}"]`);
  const btn = li && li.querySelector('.sp-card[data-act="fieldNote"]');
  const panel = li && li.querySelector('.field-note');
  if (!li || !btn || !panel) return false;
  const open = btn.getAttribute('aria-expanded') !== 'true';
  if (open) UI.fieldNotes[id] = true; else delete UI.fieldNotes[id];
  btn.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
  li.classList.toggle('open', open);
  return open;
}

function journalBody(tab) {
  const J = G.S.profile.journal;
  const visMap = J.landmarks || {};
  const visCount = Object.keys(visMap).length;
  let body = '';
  if (tab === 'species') body = `<p class="notes-count lake-tallies"><b>Species by lake</b> ${LAKE_IDS.map(lakeTallyChip).join(' ')}</p><ul class="species">${Object.entries(SPECIES).map(([id, sp]) => speciesCard(id, sp, J.species[id])).join('')}</ul><p class="sm">Weights are game estimates; only species documented for each lake appear there. See Records &amp; rules for details.</p>`;
  if (tab === 'records') body = `<table class="board"><caption>Arkansas state records (AGFC)</caption><thead><tr><th>Species</th><th>Weight</th><th>Water</th><th>Date</th></tr></thead><tbody>${STATE_RECORDS.map((r) => `<tr><td>${esc(r.sp)}</td><td>${esc(r.w)}</td><td>${esc(r.water)}</td><td>${esc(r.date)}</td></tr>`).join('')}</tbody></table>
    <p>${esc(RECORD_RULE)}</p><p>No Arkansas state records are listed from these four Hot Springs lakes, and AGFC does not publish per-lake records.</p><h3>Limits</h3><p>${esc(LIMITS_TEXT)}</p>${aboutFactsCard()}`;
  if (tab === 'events') {
    const evs = [
      ['eagle', 'Bald eagle circling', EVENT_TEXT.eagle, 'Lakes: Ouachita, DeGray · Season: Dec–Feb.'],
      ['jelly', 'Freshwater jellyfish', EVENT_TEXT.jelly, 'Lake: Ouachita · Season: Jun–Sep, out on the water.'],
      ['lights', 'Garvan Holiday Lights', EVENT_TEXT.lights, 'Lake: Hamilton (Garvan Woodland Gardens) · Season: Nov–Dec after sunset.'],
      ['generation', 'Generation at Carpenter Dam', EVENT_TEXT.generation, 'Lake: Catherine · Carpenter Dam tailrace during scheduled generation.'],
      ['snow', 'Snow day', EVENT_TEXT.snow, 'Lakes: any · Season: Dec–Feb (rare winter snow day).'],
    ];
    body = `<p class="notes-count"><b>${visCount} / ${TOTAL_LANDMARKS} Landmarks visited</b> across the four Hot Springs reservoirs.</p><ul class="events">${evs.map(([id, n, t, hint]) => `<li class="${J.events[id] ? 'got' : ''}"><b>${J.events[id] ? esc(n) : '???'}</b><p>${J.events[id] ? esc(t) : esc(hint)}</p></li>`).join('')}</ul>`;
  }
  if (tab === 'landmarks') {
    const groups = LAKE_IDS.map((lid) => {
      const Lk = LAKES[lid];
      const rows = Lk.landmarks.map((lm) => {
        const got = !!visMap[`${lid}:${lm.id}`];
        return `<li class="${got ? 'got' : ''}"><div class="lm-jhead">${lmSvg(lm.kind, 18)}<b>${esc(lm.label)}</b>${got ? `<span class="badge pace-ok">${uiSvg('check', 13)} Visited</span>` : '<span class="sm">Unvisited</span>'}</div><p>${got ? esc(lm.text) : `Tap this landmark badge on the ${esc(Lk.name)} map to log it.`}</p></li>`;
      }).join('');
      return `<h3>${esc(Lk.name)}</h3><ul class="events">${rows}</ul>`;
    }).join('');
    body = `<p class="notes-count"><b>${visCount}/${TOTAL_LANDMARKS} Landmarks</b> visited across Lake Catherine, Lake Hamilton, Lake Ouachita, and DeGray Lake.</p>${groups}`;
  }
  if (tab === 'notes') {
    const read = NOTES.filter((n) => J.notes[n.id]);
    body = `<p class="notes-count"><b>${read.length} / ${NOTES.length} Dock Notes collected</b>${read.length < NOTES.length ? ' · New notes appear on the Title, Briefing, and Results screens.' : ' · All collected!'}</p>`
      + (read.length ? `<ul class="notes">${read.map((n) => `<li>${noteHTML(n)}</li>`).join('')}</ul>` : '<p class="sm">No Dock Notes collected yet.</p>');
  }
  if (tab === 'history') {
    const endow = endowmentTier(G.S.profile);
    const endowCard = endow
      ? `<section class="card endow-card"><h3>${uiSvg('trophy', 18)} Conservation Commendation</h3><p><b>Ouachita Conservation Endowment — ${endow === 'patron' ? 'Patron ($5,000)' : 'Steward ($2,500)'}</b>: Recognized on the weigh-in scoreboard for supporting Arkansas reservoir habitat.</p></section>`
      : '';
    const stewardCard = G.S.profile.stocking === true
      ? `<section class="card endow-card steward-card"><h3>${uiSvg('shield', 18)} Ouachita Striper Steward</h3><p>You chipped in $1,500 to the Lake Ouachita striper stocking fund. Its striped bass don't reproduce there; they are stocked every year.</p></section>`
      : '';
    body = stewardCard + endowCard + (G.S.profile.history.length ? `<table class="board"><thead><tr><th>Event</th><th>Place</th><th>Bag</th></tr></thead><tbody>${G.S.profile.history.map((h) => `<tr><td>${esc(h.name)}<small>${MONTHS[h.month - 1]}</small></td><td>${h.rank ? `${ord(h.rank)} / ${h.of}` : '—'}</td><td>${fmtWShort(h.total)}</td></tr>`).join('')}</tbody></table>` : '<p>No events yet.</p>');
  }
  return body;
}
R.journal = () => {
  const J = G.S.profile.journal; const tab = UI.journalTab;
  const visCount = Object.keys(J.landmarks || {}).length;
  const tabs = [['species', 'Species'], ['records', 'Records & rules'], ['events', 'Sightings'], ['landmarks', `Landmarks (${visCount}/${TOTAL_LANDMARKS})`], ['notes', 'Dock Notes'], ['history', 'History']];
  return `<div class="page"><header class="page-h"><button class="btn ghost back" data-act="back">← Back</button><h2>Journal</h2></header>
    <div class="tabs" role="tablist">${tabs.map(([k, n]) => `<button id="jtab-${k}" role="tab" class="chip ${tab === k ? 'on' : ''}" aria-selected="${tab === k}" aria-controls="journal-panel" tabindex="${tab === k ? '0' : '-1'}" data-act="jtab" data-v="${k}">${n}</button>`).join('')}</div><div id="journal-panel" role="tabpanel" aria-labelledby="jtab-${tab}">${journalBody(tab)}</div></div>`;
};
export function paintJournal() { paintWeighFish(true); }
export function patchSetup() {
  const root = $('#scene-setup');
  if (!root || root.hidden || !UI.setup) { renderScene(); return; }
  const o = UI.setup;
  root.querySelectorAll('[data-act="pick"]').forEach((b) => {
    const on = b.dataset.v === String(o[b.dataset.k]);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const hint = root.querySelector('.month-hint');
  if (hint) hint.innerHTML = monthHint(o.lake, o.month);
  const tally = root.querySelector('.lake-tally-row');
  if (tally) tally.outerHTML = lakeTallyRow(o.lake);
}
export function patchJournal() {
  const root = $('#scene-journal');
  if (!root || root.hidden) { renderScene(); paintJournal(); return; }
  const tab = UI.journalTab;
  root.querySelectorAll('[role="tab"][data-act="jtab"]').forEach((b) => {
    const on = b.dataset.v === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  const panel = root.querySelector('#journal-panel');
  if (panel) {
    panel.setAttribute('aria-labelledby', `jtab-${tab}`);
    panel.innerHTML = journalBody(tab);
  } else {
    renderScene();
  }
  paintJournal();
}
export function patchShop() {
  const root = $('#scene-shop');
  if (!root || root.hidden) { renderScene(); return; }
  const P = G.S.profile;
  const moneyEl = root.querySelector('.page-h .money');
  if (moneyEl) moneyEl.textContent = fmtMoney(P.money);
  const ae = document.activeElement;
  let focusMoved = false;
  for (const row of root.querySelectorAll('.shop-row[data-shop-id]')) {
    const id = row.dataset.shopId;
    const u = UPGRADES[id];
    const lurePr = LURE_PRICES[id];
    const owned = u ? !!P.upgrades[id] : P.lures.includes(id);
    const btn = row.querySelector('button[data-act="buy"]');
    if (owned) {
      if (btn) {
        if (ae === btn) focusMoved = true;
        const sp = document.createElement('span');
        sp.className = 'owned';
        sp.innerHTML = `${uiSvg('check', 15)} Owned`;
        btn.replaceWith(sp);
      }
    } else if (btn) {
      const needReq = !!(u && u.requires && !P.upgrades[u.requires]);
      const reqName = needReq && UPGRADES[u.requires] ? (UPGRADES[u.requires].badge || UPGRADES[u.requires].name) : '';
      const price = u ? u.price : lurePr;
      btn.disabled = needReq || P.money < price;
      const lbl = needReq ? `Requires ${reqName}` : `Buy ${fmtMoney(price)}`;
      if (btn.textContent !== lbl) btn.textContent = lbl;
    }
  }
  if (focusMoved) {
    const next = root.querySelector('button[data-act="buy"]:not([disabled])') || root.querySelector('.page-h .back');
    if (next) try { next.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
}
export function patchSettings() {
  syncPrefs();
  const root = $('#scene-settings');
  if (!root || root.hidden) return;
  const s = G.S.settings;
  root.querySelectorAll('[data-act="set"]').forEach((b) => {
    const k = b.dataset.k;
    if (b.dataset.v == null) {
      const on = k === 'uwcam' ? s.uwcam !== false : !!s[k];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      const lbl = on ? 'On' : 'Off';
      if (b.textContent !== lbl) b.textContent = lbl;
    } else {
      const on = b.dataset.v === String(s[k]);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  });
  const vol = root.querySelector('#vol');
  if (vol) {
    vol.value = String(s.volume);
    const pct = `${Math.round(s.volume * 100)}%`;
    vol.style.setProperty('--range-pct', pct);
    vol.setAttribute('aria-valuetext', pct);
    const out = root.querySelector('#vol-out');
    if (out && out.textContent !== pct) out.textContent = pct;
  }
  const amb = root.querySelector('#amb-vol');
  if (amb) {
    const av = s.ambienceVol ?? 0.55;
    amb.value = String(av);
    const pct = `${Math.round(av * 100)}%`;
    amb.style.setProperty('--range-pct', pct);
    amb.setAttribute('aria-valuetext', pct);
    const out = root.querySelector('#amb-vol-out');
    if (out && out.textContent !== pct) out.textContent = pct;
  }
}

R.help = () => `<div class="page help"><header class="page-h"><button class="btn ghost back" data-act="back">← Back</button><h2>How to Play</h2></header>
  <section class="card"><h3>The day</h3><p>Pick a spot on the lake map and run there (running costs time). Fish it: choose a lure, color and retrieve speed, cast, work the bait and fight what bites. Keep your best five bass and get back to the ramp before check-in. The weigh-in ranks you against a field of fictional anglers.</p></section>
  <section class="card"><h3>Controls</h3><table class="keys"><thead><tr><th></th><th>Mouse / touch</th><th>Keyboard</th></tr></thead><tbody>
    <tr><td>Pick a spot</td><td>Tap a marker</td><td>Tab, arrow keys or WASD, Enter</td></tr>
    <tr><td>Aim</td><td>Press on the water and drag</td><td>Arrow keys or WASD move the target</td></tr>
    <tr><td>Cast</td><td>Hold, release when the ring is tightest</td><td>Hold Space, release</td></tr>
    <tr><td>Reel</td><td>Hold anywhere (or the big button)</td><td>Hold Space</td></tr>
    <tr><td>Twitch the lure</td><td>Quick tap while reeling</td><td>Enter</td></tr>
    <tr><td>Set the hook</td><td>Tap when you see “!”</td><td>Space or Enter</td></tr>
    <tr><td>Pop free (snag)</td><td>Quick tap during the 0.9 s window</td><td>Space or Enter</td></tr>
    <tr><td>Fight</td><td>Hold to reel; move mouse or hold Pull Left/Right pads to steer (even while easing off)</td><td>Hold Space; Left/Right arrows or A/D</td></tr>
    <tr><td>Lure / speed</td><td>Buttons</td><td>L · 1 2 3</td></tr>
    <tr><td>Map / pause</td><td>Map button / menu</td><td>Esc · M mutes</td></tr></tbody></table></section>
  <section class="card"><h3>The fight</h3><p>Keep the tension marker in the <b>GOOD</b> zone. Too long in <b>DANGER</b> snaps the line; too long in <b>SLACK</b> and the fish throws the hook. When a bass <b>jumps</b>, ease off but stay tight. Pull the rod <b>against</b> the way the fish swims (follow the <b>PULL</b> cue beside it) to tire it faster.</p></section>
  <section class="card"><h3>Reading the water</h3><p>Fish follow water temperature: crappie move shallow from about 56°F, bass and bream a few degrees warmer, catfish warmest. Outside their spawn, fish hold deep or on brush. Summer heat pushes fish deep at midday; dawn and dusk bring them up. Clear water favors natural colors; muddy water favors chartreuse, black/blue and lures that thump. Treble hooks snag brush and foul in grass; weedless baits don't. Keep the lure at the fish's depth: the sonar strip shows the bottom and your lure.</p></section>
  <section class="card"><h3>Rules</h3><p>Tournaments: five black bass, culling allowed; late check-in costs 1 lb a minute and more than 15 minutes forfeits that day's weight and big fish (DQ); ties break by big fish, and identical bags share rank. Free Fish uses Arkansas statewide limits. ${esc(LIMITS_TEXT)}</p></section>
  ${aboutFactsCard()}
</div>`;

R.settings = () => {
  const s = G.S.settings;
  const tog = (k, on, label) => `<button class="chip ${on ? 'on' : ''}" aria-pressed="${on}" data-act="set" data-k="${k}">${label}</button>`;
  const opt = (k, v, label) => `<button class="chip ${s[k] === v ? 'on' : ''}" aria-pressed="${s[k] === v}" data-act="set" data-k="${k}" data-v="${v}">${label}</button>`;
  return `<div class="page"><header class="page-h"><button class="btn ghost back" data-act="back">← Back</button><h2>Settings</h2></header>
  <div class="set"><span>Sound</span><div class="chips">${tog('sound', s.sound, s.sound ? 'On' : 'Off')}</div></div>
  <div class="set"><label for="vol">Volume</label><div class="vol-wrap"><input id="vol" type="range" min="0" max="1" step="0.1" value="${s.volume}" style="--range-pct:${Math.round(s.volume * 100)}%" aria-valuetext="${Math.round(s.volume * 100)}%" data-set="volume"><output id="vol-out" class="vol-val" for="vol">${Math.round(s.volume * 100)}%</output></div></div>
  <div class="set"><label for="amb-vol">Ambience volume</label><div class="vol-wrap"><input id="amb-vol" type="range" min="0" max="1" step="0.05" value="${s.ambienceVol ?? 0.55}" style="--range-pct:${Math.round((s.ambienceVol ?? 0.55) * 100)}%" aria-valuetext="${Math.round((s.ambienceVol ?? 0.55) * 100)}%" data-set="ambienceVol"><output id="amb-vol-out" class="vol-val" for="amb-vol">${Math.round((s.ambienceVol ?? 0.55) * 100)}%</output></div></div>
  <div class="set"><span>Motion</span><div class="chips">${opt('motion', 'auto', 'System')}${opt('motion', 'reduced', 'Reduced')}${opt('motion', 'full', 'Full')}</div></div>
  <div class="set"><span>Text size</span><div class="chips">${opt('textScale', 1, '100%')}${opt('textScale', 1.15, '115%')}${opt('textScale', 1.3, '130%')}</div></div>
  <div class="set"><span>Assist mode <small>auto hook-set &amp; snag-pop, slower cast ring, wider tension band</small></span><div class="chips">${tog('assist', s.assist, s.assist ? 'On' : 'Off')}</div></div>
  <div class="set"><span>Theme</span><div class="chips">${opt('theme', 'auto', 'System')}${opt('theme', 'light', 'Light')}${opt('theme', 'dark', 'Dark')}</div></div>
  <div class="set"><span>Graphics</span><div class="chips">${opt('graphics', 'auto', 'Auto')}${opt('graphics', 'high', 'High')}${opt('graphics', 'low', 'Low')}${opt('graphics', '2d', '2D')}</div></div>
  <div class="set"><span>Underwater cam <small>3D lure &amp; fish inset</small></span><div class="chips">${tog('uwcam', s.uwcam !== false, s.uwcam !== false ? 'On' : 'Off')}</div></div>
  <div class="set"><span>Weights</span><div class="chips">${opt('units', 'lb-oz', 'lb and oz')}${opt('units', 'lb', 'decimal lb')}</div></div>
  <p class="sm">${G.newerSave ? 'Saved by a newer version — leaving your save untouched; this visit will not save.' : G.storage ? 'Settings and progress save in this browser.' : 'Storage is unavailable: progress lasts for this session only.'}</p></div>`;
};

export function ord(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
