// The one serializable state object, plus save/load (MECHANICS §2, §10).
import { makeRng, clone } from './util.js';
import { START_LURES, LAKES, TIERS } from './data.js';

export const SAVE_KEY = 'hsg.fishing.v1';

// Mutable container: modules import G and read/write G.S (never reassign exported bindings).
export const G = { S: null, rng: makeRng(1), storage: true, newerSave: false, listeners: [] };

export function defaultSettings() {
  return { sound: true, volume: 0.5, ambienceVol: 0.55, motion: 'auto', textScale: 1, assist: false, units: 'lb-oz', theme: 'auto', graphics: 'auto', uwcam: true };
}
export function defaultProfile() {
  return {
    money: 300, upgrades: { whetstone: false, reel: false, sonar: false, motor: false, proMotor: false, hdChart: false, carbonReel: false, tungstenKit: false, endow1: false, endow2: false },
    lures: START_LURES.slice(), stocking: null, onboarded: false,
    campaign: { unlocked: ['ch1'], passed: {}, best: {}, champion: false },
    journal: { species: {}, events: {}, notes: {}, landmarks: {} },
    history: [],
  };
}
export function freshState() {
  return { v: 1, scene: 'title', rng: 1, settings: defaultSettings(), profile: defaultProfile(), event: null, day: null, fish: null, ui: { modal: null, card: null, toast: null, reduced: false, theme: 'light', note: 0 } };
}

function store() { try { return window.localStorage; } catch (e) { return null; } }

export function validResume(r) {
  if (!r || typeof r !== 'object') return false;
  const E = r.event, D = r.day;
  if (!E || typeof E !== 'object' || !D || typeof D !== 'object') return false;
  if (E.over) return false;
  if (!LAKES[E.lake] || !LAKES[D.lake] || !TIERS[E.tier]) return false;
  if (typeof E.name !== 'string' || !E.name) return false;
  if (typeof E.day !== 'number' || !Number.isInteger(E.day) || E.day < 1) return false;
  if (!Array.isArray(E.field) || !Array.isArray(E.results)) return false;
  if (!D.boat || typeof D.boat.x !== 'number' || typeof D.boat.y !== 'number') return false;
  if (!D.weather || typeof D.weather !== 'object' || !D.sun || typeof D.sun !== 'object') return false;
  if (!D.spots || typeof D.spots !== 'object' || !Array.isArray(D.livewell)) return false;
  if (typeof D.clock !== 'number' || typeof D.end !== 'number') return false;
  if (D.done) {
    if (E.results.length !== E.day) return false;
    for (let i = 0; i < E.day; i++) {
      const res = E.results[i];
      if (!res || !res.player || !Array.isArray(res.player.fish) || typeof res.player.total !== 'number') return false;
    }
    if (!TIERS[E.tier].free) {
      for (const a of E.field) {
        if (!a || !Array.isArray(a.days) || a.days.length < E.day) return false;
        for (let i = 0; i < E.day; i++) {
          if (!a.days[i] || typeof a.days[i].total !== 'number') return false;
        }
      }
    }
  }
  return true;
}

export function load() {
  const S = freshState();
  const ls = store();
  G.storage = false;
  G.newerSave = false;
  if (ls) {
    let raw = null;
    try {
      raw = ls.getItem(SAVE_KEY);
      ls.setItem(SAVE_KEY + '.probe', '1'); ls.removeItem(SAVE_KEY + '.probe');
      G.storage = true;
    } catch (e) { G.storage = false; }
    if (G.storage && raw) {
      try {
        const d = JSON.parse(raw);
        if (d && typeof d.v === 'number' && d.v > 1) {
          G.newerSave = true;
        } else if (d && d.v === 1) {
          applySave(S, d);
        }
      } catch (e) { /* damaged JSON: leave fresh state with G.storage = true so it repairs cleanly */ }
    }
  }
  G.S = S;
  return S;
}

// Copy a v1 save's settings, profile and resume onto S (fresh defaults underneath). Shared by load() and the two-tab sync.
function applySave(S, d) {
  Object.assign(S.settings, d.settings || {});
  Object.assign(S.profile, d.profile || {});
  S.profile.upgrades = { ...defaultProfile().upgrades, ...(d.profile && d.profile.upgrades) };
  S.profile.campaign = { ...defaultProfile().campaign, ...(d.profile && d.profile.campaign) };
  S.profile.journal = { ...defaultProfile().journal, ...(d.profile && d.profile.journal) };
  if (!S.profile.journal.landmarks) S.profile.journal.landmarks = {};
  if (d.profile && d.profile.onboarded == null && (Object.keys(S.profile.campaign.passed).length || S.profile.history.length)) {
    S.profile.onboarded = true;
  }
  if (validResume(d.resume)) S.resume = d.resume;
}

// Two tabs, one save (W6-S6-06). The browser fires 'storage' in every OTHER tab of this origin when one tab writes
// SAVE_KEY. onChange gets { newer: true } for a save from a newer version, or the parsed v1 save as
// { settings, profile, resume } on fresh defaults. Removals, clears, other keys and damaged JSON are ignored.
export function watchOtherTabs(onChange) {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('storage', (e) => {
    if (e.key !== SAVE_KEY || e.newValue == null) return;
    let d = null;
    try { d = JSON.parse(e.newValue); } catch (err) { return; }
    if (d && typeof d.v === 'number' && d.v > 1) { onChange({ newer: true }); return; }
    if (!d || d.v !== 1) return;
    const S = { settings: defaultSettings(), profile: defaultProfile(), resume: null };
    applySave(S, d);
    onChange({ settings: S.settings, profile: S.profile, resume: S.resume });
  });
}

export function save() {
  const S = G.S; if (!S) return false;
  if (G.newerSave) return false;
  const ls = store(); if (!ls) { G.storage = false; return false; }
  try {
    // A live event saves as the resume point; otherwise keep a not-yet-taken Resume (Title) instead of writing it away
    const resume = S.event && S.day && !S.event.over ? { event: clone(S.event), day: clone(S.day), rng: G.rng.state }
      : S.resume && validResume(S.resume) ? S.resume : null;
    ls.setItem(SAVE_KEY, JSON.stringify({ v: 1, settings: S.settings, profile: S.profile, resume }));
    G.storage = true; return true;
  } catch (e) { G.storage = false; return false; }
}
