// Spot view simulation: local scene, aim/cast/flight, retrieve and lure depth, bites, hook-set, fight (MECHANICS §5).
import { G } from './state.js';
import { LURES, SPECIES, FIGHT_ARCHETYPES, SPEEDS, SPOT_TYPES } from './data.js';
import { makeRng, hash32, clamp, lerp, dist, makeNoise } from './util.js';
import { biteTable, ambientTable, sampleWeight, BASE_TICK, airTemp, genAt, pickW } from './sim.js';
import { getLake } from './lakes.js';
import { spend, bus, logCatch, keepFish, keepInfo, timeUp, lureList } from './game.js';

export const FT = 100;            // local unit = 100 ft
export const BOAT = { x: 0.5, y: 1.0 };
export const ROD = { x: 0.5, y: 0.94 };
export const MAX_CAST_D = 0.95;
export const RING_PERIOD = 1.1;
export const ASSIST_RING_PERIOD = 1.8;
export const SWEET_SPOT = 0.15;
export const ASSIST_SWEET_SPOT = 0.22;
export const ringPeriod = () => (G.S && G.S.settings && G.S.settings.assist ? ASSIST_RING_PERIOD : RING_PERIOD);
export const sweetSpot = () => (G.S && G.S.settings && G.S.settings.assist ? ASSIST_SWEET_SPOT : SWEET_SPOT);
export const SPOOL_WARN = 155;
export const SPOOL_MAX = 190;
export const SURGE_WINDUP = 0.35;
export const JUMP_WINDUP = 0.40;
export const TWITCH_CD = 0.45;
export const SNAG_WIN = 0.90;
export const SNAG_ASSIST_T = 0.18;
export const SNAG_MISS_WAIT = 0.40;
export const LOSS_MSG_SEC = 4.0; // a lost-fish tip stays readable; it never blocks input and clears once the next cast leaves aim
export const ROD_DEADZONE = 0.08;
export const ROD_TAU_ATTACK = 0.045;
export const ROD_TAU_RELEASE = 0.065;
export const BITE_GRACE = 0.08;
export const BITE_RELEASE_MIN = 0.08;
export const FLIGHT_REEL_BUF = 0.20;
export const HOOK_HOLD_CARRY = 0.12;
export const RECOVERY_CANCEL_T = 0.55;
// Skill beats (W1-S4-12): short status beats for cover-edge casts, follow reaction strikes and clean jump bows.
export const BEAT_SEC = 1.4;
export const FOLLOW_T = 1.6;
export const JUMP_BOW_FLOOR = 0.25;
const LAST_RUN_SPECIES = new Set(['striper', 'hybrid', 'pike', 'muskie']);
// Moving water in fights (W1-S5-14): every fish hooked in a tailrace or creek mouth is pushed downstream (+X), twice as
// hard while the dam generates. Current darters keep their own stronger bias (prof.currentBias); other species get a gentle one.
export const FIGHT_CURRENT_BIAS = 0.3;
export const GEN_CURRENT_MUL = 2;
export function fightCurrent(sc) {
  const D = G.S.day;
  return sc.current > 0 ? sc.current * (D && genAt(D.gen, D.clock) ? GEN_CURRENT_MUL : 1) : 0;
}
export function qualifiesLastRun(spId, w) {
  const sp = SPECIES[spId];
  if (!sp) return false;
  if (sp.bass) return w >= 4.0;
  return LAST_RUN_SPECIES.has(spId) && w >= 10.0;
}

const profileCache = new Map();
export function fightProfile(spId) {
  if (profileCache.has(spId)) return profileCache.get(spId);
  const sp = SPECIES[spId];
  const base = (sp && FIGHT_ARCHETYPES[sp.archetype]) || FIGHT_ARCHETYPES.acrobatic_black_bass;
  const prof = sp && sp.fightStyle ? { ...base, ...sp.fightStyle, id: base.id, label: base.label } : { ...base };
  prof.jumps = sp ? (sp.fightStyle && sp.fightStyle.jumps != null ? !!sp.fightStyle.jumps : !!sp.jumps) : !!base.jumps;
  profileCache.set(spId, prof);
  return prof;
}

function pickHeading(prof, curH, current = 0) {
  const mag = prof.headingMag || [0.45, 1.0];
  const m = G.rng.range(mag[0], mag[1]);
  // Downstream (+X) current bias for tailrace/creek darters
  if (prof.currentBias > 0 && current > 0) {
    const curK = clamp(current / 0.06, 0.3, 1.2) * prof.currentBias;
    const downProb = clamp(0.5 + 0.34 * curK, 0.5, 0.86);
    if (G.rng.chance(downProb)) return m;
    return -m * 0.85;
  }
  const curSign = curH >= 0 ? 1 : -1;
  const flip = G.rng.chance(prof.headingFlipProb ?? 0.65);
  return (flip ? -curSign : curSign) * m;
}

// ---------- local scene for a spot (deterministic per spot) ----------
const scenes = new Map();
export function sceneFor(spot) {
  if (scenes.has(spot.id)) return scenes.get(spot.id);
  const r = makeRng(hash32(spot.id));
  const n = makeNoise(hash32(spot.id) & 0xffff);
  const T = SPOT_TYPES[spot.type];
  const sc = { id: spot.id, type: spot.type, shore: T.shore, depth: spot.depth, cover: [], current: 0 };
  const s0 = spot.type === 'point' || spot.type === 'island' ? 0.1 : spot.type === 'riprap' || spot.type === 'tailrace' ? 0.14 : spot.type === 'cove' ? 0.2 : 0.16;
  sc.shoreY = (x) => {
    if (!sc.shore) return -1;
    let y = s0 + (n(x * 6, 1) - 0.5) * 0.05;
    if (spot.type === 'point' || spot.type === 'island') y += 0.24 * Math.max(0, 1 - Math.abs(x - 0.5) / 0.28);
    if (spot.type === 'cove') y -= 0.08 * Math.max(0, 1 - Math.abs(x - 0.5) / 0.4);
    return y;
  };
  if (spot.type === 'docks') for (let i = 0; i < 3; i++) { const x = 0.18 + i * 0.3 + r.range(-0.05, 0.05); sc.cover.push({ k: 'dock', x, y0: 0, y1: 0.36 + r.range(0, 0.12), w: r.range(0.11, 0.14) }); }
  if (spot.type === 'brush' || spot.type === 'island' || (spot.type === 'cove' && spot.id.includes('ccc'))) {
    const nb = spot.type === 'brush' ? 2 : 1;
    for (let i = 0; i < nb; i++) sc.cover.push({ k: 'brush', x: nb === 1 ? r.range(0.35, 0.65) : 0.32 + i * 0.36 + r.range(-0.05, 0.05), y: r.range(0.38, 0.55), r: r.range(0.08, 0.11) });
  }
  if (spot.type === 'grass') for (let i = 0; i < 4; i++) sc.cover.push({ k: 'grass', x: r.range(0.12, 0.88), y: r.range(0.28, 0.62), r: r.range(0.09, 0.15) });
  if (spot.type === 'cove' || spot.type === 'creek') for (let i = 0; i < 2; i++) { const x = r.range(0.15, 0.85); sc.cover.push({ k: 'laydown', x, y: 0.2, ang: r.range(0.6, 2.5), len: r.range(0.22, 0.32) }); }
  if (spot.type === 'flat') for (let i = 0; i < 7; i++) sc.cover.push({ k: 'stump', x: r.range(0.1, 0.9), y: r.range(0.3, 0.75), r: 0.025 });
  if (spot.type === 'riprap' || spot.type === 'point' || spot.type === 'tailrace') sc.cover.push({ k: 'rock' });
  if (spot.type === 'channel') sc.ledgeY = 0.45 + r.range(-0.05, 0.05);
  if (spot.type === 'tailrace' || spot.type === 'creek') sc.current = spot.type === 'tailrace' ? 0.06 : 0.025;
  if (spot.type === 'open') sc.school = true;
  sc.bottom = (x, y) => {
    let d;
    if (sc.shore) {
      const sy = sc.shoreY(x); const u = clamp((y - sy) / (1.02 - sy), 0, 1);
      d = 0.5 + (spot.depth * 1.25 - 0.5) * Math.pow(u, 0.85);
      if (spot.type === 'riprap' || spot.type === 'tailrace') d = 1 + (spot.depth * 1.15 - 1) * Math.pow(u, 0.6);
    } else if (sc.ledgeY != null) d = y < sc.ledgeY ? spot.depth * 0.55 : spot.depth * 1.35;
    else d = spot.depth + (y - 0.5) * 4;
    for (const c of sc.cover) if (c.k === 'brush') { const q = dist(x, y, c.x, c.y) / (c.r * 1.6); if (q < 1) d -= 2.5 * (1 - q); }
    return Math.max(0.5, d);
  };
  // which cover is the lure in / near
  sc.coverAt = (x, y, depth) => {
    let inC = null, near = false, foot = false, edge = null;
    const sy = sc.shoreY(x);
    // edge: the closest cover whose near-halo (the 1.6x cover bonus) holds the lure while the lure sits outside every cover footprint; gap in local units
    const halo = (k, gap) => { if (!edge || gap < edge.gap) edge = { k, gap }; };
    for (const c of sc.cover) {
      if (c.k === 'dock') { if (Math.abs(x - c.x) < c.w / 2 && y < c.y1) { inC = inC || 'dock'; foot = true; } if (Math.abs(x - c.x) < c.w / 2 + 0.07 && y < c.y1 + 0.07) { near = true; halo('dock', Math.max(Math.abs(x - c.x) - c.w / 2, y - c.y1)); } }
      else if (c.k === 'brush' || c.k === 'grass' || c.k === 'stump') { const d = dist(x, y, c.x, c.y); if (d < c.r && (c.k !== 'brush' || depth > sc.bottom(x, y) - 6)) inC = inC || c.k; if (d < c.r) foot = true; if (d < c.r + 0.08) { near = true; halo(c.k, d - c.r); } }
      else if (c.k === 'laydown') { const ex = c.x + Math.cos(c.ang) * c.len, ey = sy + Math.sin(c.ang) * c.len; const t = clamp(((x - c.x) * (ex - c.x) + (y - sy) * (ey - sy)) / ((ex - c.x) ** 2 + (ey - sy) ** 2), 0, 1); const d = dist(x, y, c.x + t * (ex - c.x), sy + t * (ey - sy)); if (d < 0.03 && depth > 1) inC = inC || 'laydown'; if (d < 0.03) foot = true; if (d < 0.1) { near = true; halo('laydown', d - 0.03); } }
      else if (c.k === 'rock') { if (y - sy < 0.06 && depth > sc.bottom(x, y) - 1.5) inC = inC || 'rock'; if (y - sy < 0.06) foot = true; if (y - sy < 0.16) { near = true; halo('rock', y - sy - 0.06); } }
    }
    if (sc.ledgeY != null && Math.abs(y - sc.ledgeY) < 0.07) near = true;
    return { inC, near, edge: foot ? null : edge };
  };
  scenes.set(spot.id, sc);
  return sc;
}

// ---------- entering and leaving ----------
export function enterSpot(spot) {
  const S = G.S;
  const prev = S.fish;
  const lures = lureList();
  const lure = prev && lures.includes(prev.lure) ? prev.lure : lures[0];
  S.fish = {
    spot: spot.id, phase: 'aim', lure, color: prev ? prev.color : LURES[lure].colors[0], speed: prev ? prev.speed : 'med',
    aim: { x: 0.5, y: 0.45 }, charge: null, sweetPinged: false, lureP: null, flight: null, reel: false, rod: 0, wet: 0, stillT: 0, twitchCd: 0, grassT: 0, fouled: false,
    bite: null, biteGrace: null, biteGraceT: 0, flightBuf: 0, hookHoldT: 0, lostT: 0, snagMissT: 0,
    snag: null, snagImmune: 0, fight: null, catch: null, msg: null, msgT: 0, follow: null, forced: null, t: 0, lastAcc: null, beat: null,
  };
  S.scene = 'fish';
  bus.emit('enter', spot);
}
export function canSwapLure(F = G.S.fish) {
  return !!(F && (F.phase === 'aim' || F.phase === 'back'));
}
export function setLure(id, color) {
  const F = G.S.fish; if (!canSwapLure(F) || !LURES[id]) return false;
  F.lure = id; F.color = color && LURES[id].colors.includes(color) ? color : LURES[id].colors[0];
  return true;
}

const freeFish = () => !!(G.S.event && G.S.event.kind === 'free');
const ctxFor = (F, x, y, depth, speed, nearCover) => {
  const S = G.S, D = S.day, L = getLake(D.lake), spot = L.spot(F.spot);
  return {
    lake: D.lake, month: D.month, Tw: D.weather.water + (spot.depth < 10 && D.clock > 13 * 60 ? 1 : 0), min: D.clock, sky: D.weather.sky,
    clarity: D.weather.clarity, air: airTemp(D.weather, D.clock), spot, lure: F.lure, color: F.color, speed,
    lureDepth: depth, bottom: sceneFor(spot).bottom(x, y), nearCover, eagle: D.eagle && D.eagle.spot === spot.id,
    gen: genAt(D.gen, D.clock), pressure: D.spots[spot.id] ? D.spots[spot.id].pressure : 0, stocking: !!S.profile.stocking, free: freeFish(),
    stillT: F.stillT || 0,
  };
};
export function oddsHere(over = {}) {
  const F = G.S.fish; const x = over.x ?? 0.5, y = over.y ?? 0.5;
  const sc = sceneFor(getLake(G.S.day.lake).spot(F.spot));
  const depth = over.depth ?? sc.bottom(x, y) * 0.9;
  const ctx = ctxFor(F, x, y, depth, over.speed || F.speed, over.nearCover ?? sc.coverAt(x, y, depth).near);
  if (over.stillT != null) ctx.stillT = over.stillT;
  return biteTable({ ...ctx, ...over.ctx });
}
// Lure-decoupled ambient fish presence at (sx, sy) for 3-station sonar & 4-lake Scan (W2-S5-03 / W2-S5-02).
export function ambientFishHere(spot, sx = 0.5, sy = 0.5) {
  const S = G.S, D = S && S.day;
  if (!D) return { total: 0, rows: [], bottom: 0, nearCover: false, inCover: null };
  const L = getLake(D.lake);
  const spObj = typeof spot === 'string' ? L.spot(spot) : (spot || (S.fish ? L.spot(S.fish.spot) : null));
  if (!spObj || spObj.id === 'ramp') return { total: 0, rows: [], bottom: 0, nearCover: false, inCover: null };
  const sc = sceneFor(spObj);
  const bottom = sc.bottom(sx, sy);
  const cov = sc.coverAt(sx, sy, bottom * 0.8);
  const tab = ambientTable({
    lake: D.lake, month: D.month,
    Tw: D.weather.water + (spObj.depth < 10 && D.clock > 13 * 60 ? 1 : 0),
    min: D.clock, sky: D.weather.sky, air: airTemp(D.weather, D.clock),
    spot: spObj, bottom, nearCover: cov.near,
    eagle: !!(D.eagle && D.eagle.spot === spObj.id),
    gen: genAt(D.gen, D.clock),
    pressure: D.spots[spObj.id] ? D.spots[spObj.id].pressure : 0,
    stocking: !!S.profile.stocking, free: freeFish(),
  });
  return { ...tab, bottom, nearCover: cov.near, inCover: cov.inC };
}

// ---------- aim and cast ----------
export const ringAt = (t, period = ringPeriod()) => (1 + Math.cos((2 * Math.PI * t) / period)) / 2; // 1 = widest (worst), 0 = tightest
export function aimAt(x, y) {
  const S = G.S, F = S.fish;
  if (!F || F.phase !== 'aim') return;
  let dx = x - ROD.x, dy = y - ROD.y;
  const d = Math.hypot(dx, dy);
  if (d > MAX_CAST_D) { dx *= MAX_CAST_D / d; dy *= MAX_CAST_D / d; }
  let ax = clamp(ROD.x + dx, 0.03, 0.97);
  let ay = clamp(ROD.y + dy, 0.03, 0.9);
  if (S.day) {
    const sc = sceneFor(getLake(S.day.lake).spot(F.spot));
    if (sc.shore) {
      const minY = sc.shoreY(ax) + 0.015;
      if (ay < minY) ay = minY;
    }
  }
  F.aim.x = ax;
  F.aim.y = clamp(ay, 0.03, 0.9);
}
// A real press measures the hold in wall-clock time (fair on slow frames); main.js shifts the start across pauses.
export const CHARGE = { start: null };
// `at` is the input event's timestamp, so a busy frame between the event and its handler doesn't shorten the hold.
export function beginCharge(real = false, at = performance.now()) { const F = G.S.fish; if (!F || F.phase !== 'aim' || F.charge != null) return false; F.charge = 0; F.sweetPinged = false; CHARGE.start = real ? at : null; return true; }
export function releaseCharge(at = performance.now()) {
  const F = G.S.fish; if (!F || F.charge == null) return false;
  if (CHARGE.start != null) { F.charge = Math.max(0, (at - CHARGE.start) / 1000); CHARGE.start = null; }
  const r = ringAt(F.charge);
  const acc = (G.S && G.S.settings && G.S.settings.assist && r <= ASSIST_SWEET_SPOT)
    ? Math.max(1 - r, 0.85 + 0.15 * (1 - r / ASSIST_SWEET_SPOT))
    : 1 - r;
  F.charge = null;
  return cast(F.aim.x, F.aim.y, acc);
}
export function cast(x, y, acc = 1) {
  const S = G.S, F = S.fish; if (!F || F.phase !== 'aim') return false;
  if (timeUp()) { bus.emit('timeup'); return false; }
  const sc = sceneFor(getLake(S.day.lake).spot(F.spot));
  const rng = G.rng;
  let dx = x - ROD.x, dy = y - ROD.y; let d = Math.hypot(dx, dy) || 0.01;
  const maxD = MAX_CAST_D; if (d > maxD) { dx *= maxD / d; dy *= maxD / d; d = maxD; }
  const scatter = (1 - clamp(acc, 0, 1)) * 0.18 * d;
  const wind = (S.day.weather.wind || 0) * 0.0012;
  let lx = ROD.x + dx + rng.normal() * scatter * 0.7 + wind, ly = ROD.y + dy + rng.normal() * scatter * 0.7;
  lx = clamp(lx, 0.03, 0.97);
  let bank = false;
  const sy = sc.shoreY(lx);
  if (ly < sy + 0.015) { ly = sy + 0.015; bank = true; }
  ly = clamp(ly, 0.03, 0.9);
  F.lastAcc = Math.round(acc * 100) / 100;
  F.flight = { x0: ROD.x, y0: ROD.y, x1: lx, y1: ly, t: 0, dur: 0.45 + 0.45 * d / maxD, bank, d, acc: F.lastAcc };
  F.phase = 'flight'; F.wet = 0; F.stillT = 0; F.twitchCd = 0; F.grassT = 0; F.fouled = false; F.snag = null; F.snagImmune = 0; F.follow = null; F.reel = false; F.rod = 0; F.beat = null;
  F.biteGrace = null; F.biteGraceT = 0; F.flightBuf = 0; F.hookHoldT = 0; F.lostT = 0; F.snagMissT = 0;
  S.day.casts++;
  if (S.day.spots[F.spot]) S.day.spots[F.spot].fished = true;
  bus.emit('cast', F.flight);
  return true;
}

// ---------- per-tick update ----------
export function tickFish(dt) {
  const S = G.S, F = S.fish; if (!F || S.scene !== 'fish') return;
  F.t += dt;
  if (F.lossMsg && F.phase !== 'lost' && F.phase !== 'aim') { F.msg = null; F.msgT = 0; F.lossMsg = false; } // casting again (or any new fish) retires the last loss tip
  if (F.msgT > 0) { F.msgT -= dt; if (F.msgT <= 0) F.msg = null; }
  if (F.beat) { F.beat.t -= dt; if (F.beat.t <= 0) F.beat = null; }
  if (F.twitchCd > 0) F.twitchCd = Math.max(0, F.twitchCd - dt);
  if (F.snagImmune > 0) F.snagImmune = Math.max(0, F.snagImmune - dt);
  if (F.biteGraceT > 0) { F.biteGraceT = Math.max(0, F.biteGraceT - dt); if (F.biteGraceT === 0) F.biteGrace = null; }
  if (F.flightBuf > 0) F.flightBuf = Math.max(0, F.flightBuf - dt);
  if (F.charge != null) {
    F.charge = CHARGE.start != null ? (performance.now() - CHARGE.start) / 1000 : F.charge + dt;
    const rNow = ringAt(F.charge);
    const sw = sweetSpot();
    if (rNow < sw && !F.sweetPinged) {
      F.sweetPinged = true;
      bus.emit('castSweetSpot', { r: rNow, acc: 1 - rNow });
    } else if (rNow >= sw + 0.08) {
      F.sweetPinged = false;
    }
  }
  switch (F.phase) {
    case 'flight': {
      F.flight.t += dt;
      if (F.flight.t >= F.flight.dur) {
        F.lureP = { x: F.flight.x1, y: F.flight.y1, depth: 0 };
        F.phase = 'retrieve'; F.flight.done = true;
        const lure = LURES[F.lure];
        bus.emit('splash', { ...F.lureP, bank: !!F.flight.bank, size: lure ? lure.size : 1.0 });
        const sc = sceneFor(getLake(S.day.lake).spot(F.spot));
        const cv = sc.coverAt(F.lureP.x, F.lureP.y, 0.5);
        const hit = cv.inC;
        if ((F.flight.bank || hit === 'dock') && !lure.weedless && G.rng.chance(0.35)) snag(F.flight.bank ? 'bank' : 'dock');
        if (F.phase === 'retrieve' && !F.flight.bank && cv.edge) beat('edge', { cover: cv.edge.k, gapFt: Math.round(cv.edge.gap * FT * 10) / 10 });
        if (F.phase === 'retrieve' && F.flightBuf > 0) { F.reel = true; F.flightBuf = 0; }
      }
      break;
    }
    case 'retrieve': retrieve(dt); break;
    case 'bite': {
      F.bite.t += dt;
      if (S.settings.assist && F.bite.t >= 0.15) setHook();
      else if (F.bite.t > F.bite.win) {
        F.biteGrace = { sp: F.bite.sp, w: F.bite.w };
        F.biteGraceT = BITE_GRACE;
        F.phase = 'retrieve'; F.bite = null;
        say('Missed it! Set the hook faster.', 1.6);
        const sp = S.day.spots[F.spot]; if (sp) sp.pressure += 0.05;
        bus.emit('missed');
      }
      break;
    }
    case 'fight': {
      if (F.hookHoldT > 0) {
        F.hookHoldT = Math.max(0, F.hookHoldT - dt);
        if (F.hookHoldT === 0) F.reel = true;
      }
      fight(dt);
      break;
    }
    case 'snag': {
      if (F.snag && !F.snag.missed) {
        F.snag.t += dt;
        if (S.settings.assist && F.snag.t >= SNAG_ASSIST_T) popSnag();
        else if (F.snag.t > F.snag.win) resolveSnagMiss();
      } else {
        F.snagMissT = (F.snagMissT || 0) + dt;
        F.waitT -= dt;
        if (F.waitT <= 0) { F.phase = 'aim'; F.lureP = null; F.fight = null; F.bite = null; F.snag = null; F.snagMissT = 0; F.rod = 0; bus.emit('ready'); }
      }
      break;
    }
    case 'lost': {
      F.lostT = (F.lostT || 0) + dt;
      F.waitT -= dt;
      if (F.waitT <= 0) { F.phase = 'aim'; F.lureP = null; F.fight = null; F.bite = null; F.snag = null; F.lostT = 0; F.rod = 0; bus.emit('ready'); }
      break;
    }
    case 'back': {
      F.waitT -= dt;
      if (F.waitT <= 0) { F.phase = 'aim'; F.lureP = null; F.fight = null; F.bite = null; F.snag = null; F.rod = 0; bus.emit('ready'); }
      break;
    }
    default: break;
  }
}

function say(text, sec = 1.4) { const F = G.S.fish; F.msg = text; F.msgT = sec; F.lossMsg = false; bus.emit('say', text); }
// A skill beat never replaces an urgent cue: main.js shows it only in place of the generic retrieve or fight hint.
function beat(kind, data) { const F = G.S.fish; F.beat = { kind, t: BEAT_SEC, ...data }; bus.emit('beat', F.beat); }

function endCast(extraMin, why) {
  const F = G.S.fish;
  const min = 3 + 0.35 * F.wet + (extraMin || 0) + (F.fouled ? 2 : 0);
  spend(min, why || 'cast');
  const sp = G.S.day.spots[F.spot]; if (sp) sp.pressure += 0.02;
}

export function snagWhereLabel(where) {
  return where === 'dock' ? 'on a dock post' : where === 'bank' ? 'on the bank' : where === 'rock' ? 'in the rocks' : `in the ${where || 'cover'}`;
}

function snag(where) {
  const F = G.S.fish;
  F.phase = 'snag';
  F.reel = false;
  F.msg = null; F.msgT = 0;
  F.snag = { where, t: 0, win: SNAG_WIN, missed: false };
  F.waitT = SNAG_WIN + SNAG_MISS_WAIT;
  bus.emit('snag', F.snag);
}

export function forceSnag(where = 'brush') {
  const F = G.S.fish;
  if (!F || F.phase !== 'retrieve') return false;
  snag(where);
  return true;
}

export function popSnag() {
  const S = G.S, F = S.fish;
  if (!F || F.phase !== 'snag' || !F.snag || F.snag.missed) return false;
  const where = F.snag.where;
  spend(1, 'snag');
  const sp = S.day.spots[F.spot]; if (sp) sp.pressure += 0.02;
  if (F.lureP) {
    const p = F.lureP;
    const dx = BOAT.x - p.x, dy = BOAT.y - p.y, d = Math.hypot(dx, dy) || 1;
    const step = Math.min(0.045, Math.max(0, d - 0.1));
    p.x = clamp(p.x + (dx / d) * step, 0.03, 0.97);
    p.y = clamp(p.y + (dy / d) * step, 0.03, 0.9);
    const lure = LURES[F.lure];
    p.depth = lure && lure.kind === 'top' ? 0 : Math.max(0.5, (p.depth || 0) - 1.5);
  }
  F.snag = null;
  F.waitT = 0;
  F.stillT = 0;
  F.reel = false;
  F.snagImmune = 1.0;
  F.phase = F.lureP ? 'retrieve' : 'aim';
  say('Popped free! (1 min)', 1.2);
  bus.emit('snagPop', where);
  return true;
}

function resolveSnagMiss() {
  const S = G.S, F = S.fish;
  if (!F || !F.snag || F.snag.missed) return;
  const where = F.snag.where;
  F.snag.missed = true;
  F.snagMissT = 0;
  F.waitT = SNAG_MISS_WAIT;
  F.reel = false;
  endCast(4, 'snag'); // adds 4 min untangle + 0.02 base pressure
  const sp = S.day.spots[F.spot]; if (sp) sp.pressure += 0.04; // total +0.06 pressure on snag miss
  say(`Snagged ${snagWhereLabel(where)}: untangled (4 min).`, 1.4);
  bus.emit('snagMiss', where);
}

function lureDepthStep(F, lure, bottom, dt) {
  const p = F.lureP; const reeling = F.reel; const v = SPEEDS[F.speed];
  const sinkMul = (G.S.profile.upgrades.tungstenKit && bottom >= 25) ? 1.15 : 1;
  switch (lure.kind) {
    case 'bottom': {
      if (F.lure === 'dropshot') {
        const tgt = Math.max(0.5, bottom - (reeling ? 1.8 : 1.5));
        p.depth += clamp(tgt - p.depth, -4.0 * dt, 3.8 * sinkMul * dt);
      } else if (reeling) {
        const hop = { slow: 0.9, med: 1.15, fast: 1.4 }[F.speed] ?? 1.15;
        const tgt = Math.max(0.5, bottom - hop);
        p.depth += clamp(tgt - p.depth, -3.2 * dt, 2.6 * sinkMul * dt);
      } else {
        p.depth = Math.min(bottom, p.depth + 3.9 * sinkMul * dt);
      }
      break;
    }
    case 'bait': {
      if (F.lure === 'dough') {
        // Weighted bottom-leader floating rig (CD-WF1-08): hits 6 ft tailrace trout in 8 ft water and deep 15-35 ft catfish
        const tgt = Math.min(bottom, Math.max(1.5, bottom - (reeling ? 2.4 : 2.0)));
        p.depth += clamp(tgt - p.depth, -3.5 * dt, 3.8 * sinkMul * dt);
      } else if (F.lure === 'eggfly') {
        // Neutral drift in 2-6 ft band riding current
        const lo = Math.min(2, Math.max(0.5, bottom - 0.4));
        const hi = Math.min(6, Math.max(lo, bottom - 0.5));
        const tgt = reeling ? lo : hi;
        p.depth += clamp(tgt - p.depth, -1.2 * dt, 0.8 * dt);
      } else {
        const sink = (F.lure === 'waxworm' ? 2.5 : 3.8) * sinkMul;
        if (reeling) {
          const tgt = Math.max(0.5, bottom - 0.6);
          p.depth += clamp(tgt - p.depth, -2.2 * dt, sink * 0.7 * dt);
        } else {
          p.depth = Math.min(bottom, p.depth + sink * dt);
        }
      }
      break;
    }
    case 'crank': { const tgt = Math.min(lure.dive, bottom - 0.3); if (reeling) p.depth += (tgt - p.depth) * Math.min(1, 0.22 * v * dt); else p.depth = Math.max(0, p.depth - 0.6 * dt); break; }
    case 'spinner': { const tgt = Math.min({ slow: 6, med: 3.5, fast: 1.5 }[F.speed], bottom - 0.3); if (reeling) p.depth += clamp(tgt - p.depth, -2 * dt, 2 * dt); else p.depth = Math.min(bottom, p.depth + 1.2 * dt); break; }
    case 'top': p.depth = 0; break;
    case 'jerk': { const tgt = Math.min(5, bottom - 0.3); if (reeling || p.depth < tgt * 0.5) p.depth += clamp(tgt - p.depth, -2.5 * dt, 2.5 * dt); break; }
    case 'swim': {
      const tgt = Math.min({ slow: 22, med: 14, fast: 7 }[F.speed] ?? 14, Math.max(0.5, bottom - 1));
      if (reeling) {
        const rise = F.speed === 'slow' ? 1.0 : 2.0;
        p.depth += clamp(tgt - p.depth, -rise * dt, 2.2 * sinkMul * dt);
      } else p.depth = Math.min(bottom, p.depth + 2.2 * sinkMul * dt);
      break;
    }
    case 'tube': p.depth = reeling ? Math.max(0, p.depth - 0.25 * dt) : Math.min(bottom, p.depth + 1.2 * sinkMul * dt); break;
    default: break;
  }
  p.depth = clamp(p.depth, 0, bottom);
}

function retrieve(dt) {
  const S = G.S, F = S.fish, D = S.day; const L = getLake(D.lake); const spot = L.spot(F.spot); const sc = sceneFor(spot);
  const lure = LURES[F.lure]; const p = F.lureP;
  F.wet += dt;
  if (F.reel) {
    F.stillT = 0;
    const v = SPEEDS[F.speed] / FT;
    const dx = BOAT.x - p.x, dy = BOAT.y - p.y, d = Math.hypot(dx, dy) || 1;
    p.x += (dx / d) * v * dt; p.y += (dy / d) * v * dt;
  } else {
    F.stillT = (F.stillT || 0) + dt;
  }
  if (sc.current) {
    const driftMul = (F.lure === 'eggfly' ? 1.8 : 1) * (genAt(D.gen, D.clock) ? 3 : 1);
    p.x = clamp(p.x + sc.current * dt * driftMul, 0.02, 0.98);
  }
  const bottom = sc.bottom(p.x, p.y);
  lureDepthStep(F, lure, bottom, dt);
  // done when the lure reaches the boat
  if (dist(p.x, p.y, BOAT.x, BOAT.y) < 0.08) { F.phase = 'back'; F.waitT = 0.25; endCast(0, 'cast'); bus.emit('back'); if (timeUp()) bus.emit('timeup'); return; }
  const cov = sc.coverAt(p.x, p.y, p.depth);
  if (cov.inC && cov.inC !== 'grass' && !lure.weedless && !(F.snagImmune > 0)) {
    const rate = lure.treble ? (lure.kind === 'crank' && lure.dive > 10 && cov.inC === 'brush' ? 0.45 : 0.3) : 0.12;
    if (G.rng.chance(rate * dt)) { snag(cov.inC); return; }
  }
  if (cov.inC === 'grass' && lure.treble && !F.fouled) { F.grassT += dt; if (F.grassT > 0.8) { F.fouled = true; say('Fouled with grass: reel in and clean it (2 min).', 2); bus.emit('foul'); } }
  if (F.fouled) return;
  // bites
  const speed = F.reel ? F.speed : 'pause';
  const tab = biteTable(ctxFor(F, p.x, p.y, p.depth, speed, cov.near));
  if (F.follow) { F.follow.t -= dt; if (F.follow.t <= 0) F.follow = null; }
  else if (tab.total > 0.35 && G.rng.chance(0.25 * dt)) F.follow = { sp: tab.rows[0].sp, t: FOLLOW_T, ox: G.rng.range(-0.04, 0.04) };
  let p1 = BASE_TICK * tab.total * (dt * 60) * (F.follow ? 1.5 : 1);
  if (F.forced) p1 = 1;
  if (G.rng.next() < p1 && (tab.rows.length || F.forced)) {
    const sp = F.forced ? F.forced.sp : pickW(G.rng, tab.rows.map((r) => [r.sp, r.v]));
    const w = F.forced && F.forced.w ? F.forced.w : sampleWeight(G.rng, sp, { lake: D.lake, month: D.month, lure: F.lure, color: F.color, hab: SPOT_TYPES[spot.type].hab });
    F.forced = null;
    strike(sp, w);
  }
}

function strike(sp, w) {
  const S = G.S, F = S.fish;
  F.bite = { sp, w, t: 0, win: 0.55 + (S.profile.upgrades.whetstone ? 0.2 : 0), heldBeforeBite: !!F.reel };
  F.biteGrace = null; F.biteGraceT = 0;
  F.phase = 'bite'; F.follow = null; F.beat = null; // a bite supersedes an edge-cast beat; the BITE cue stays clean
  bus.emit('bite', F.bite);
}
export function forceBite(sp, w) { const F = G.S.fish; if (!F) return false; if (F.phase === 'retrieve') { strike(sp, w); return true; } F.forced = { sp, w }; return true; }

function twitchProfile(lureId, lure) {
  if (lureId === 'dropshot') return { pull: 0.015, lift: 0.5, strike: 0.32 };
  if (lureId === 'eggfly') return { pull: 0.015, lift: 0.3, strike: 0.22 };
  switch (lure.kind) {
    case 'jerk': return { pull: 0.035, lift: 0.2, strike: 0.40 };
    case 'top': return { pull: 0.025, lift: 0, strike: 0.38 };
    case 'crank': return { pull: 0.03, lift: 0.6, strike: 0.35 };
    case 'bottom': return { pull: 0.025, lift: 1.2, strike: 0.34 };
    case 'tube': return { pull: 0.02, lift: 1.0, strike: 0.32 };
    case 'spinner': return { pull: 0.03, lift: 0.7, strike: 0.30 };
    case 'swim': return { pull: 0.032, lift: 0.6, strike: 0.30 };
    case 'bait': return { pull: 0.015, lift: 0.4, strike: 0.15 };
    default: return { pull: 0.03, lift: 0.8, strike: 0.30 };
  }
}

// tap during retrieve = twitch; during a bite = hook-set; during active snag = pop free
export function setHook() {
  const S = G.S, F = S.fish; if (!F) return false;
  if (F.phase === 'bite') { startFight(); return true; }
  if (F.phase === 'retrieve' && F.biteGraceT > 0 && F.biteGrace) {
    F.bite = { sp: F.biteGrace.sp, w: F.biteGrace.w, t: 0, win: 0.55 };
    F.biteGrace = null; F.biteGraceT = 0;
    F.msg = null; F.msgT = 0;
    const sp = S.day && S.day.spots && S.day.spots[F.spot];
    if (sp) sp.pressure = Math.max(0, sp.pressure - 0.05);
    startFight();
    return true;
  }
  if (F.phase === 'snag' && F.snag && !F.snag.missed) return popSnag();
  if (F.phase === 'retrieve') {
    if (F.fouled || (F.twitchCd || 0) > 0) return false;
    F.twitchCd = TWITCH_CD;
    const pauseS = F.stillT || 0;
    F.stillT = 0;
    const lure = LURES[F.lure];
    const tp = twitchProfile(F.lure, lure);
    const p = F.lureP; const dx = BOAT.x - p.x, dy = BOAT.y - p.y, d = Math.hypot(dx, dy) || 1;
    p.x += dx / d * tp.pull; p.y += dy / d * tp.pull;
    p.depth = lure.kind === 'top' ? 0 : Math.max(0, p.depth - tp.lift);
    if (F.follow && tp.strike > 0 && G.rng.chance(tp.strike)) {
      const spot = getLake(S.day.lake).spot(F.spot);
      const followS = Math.max(0, FOLLOW_T - F.follow.t);
      const w = sampleWeight(G.rng, F.follow.sp, { lake: S.day.lake, month: S.day.month, lure: F.lure, color: F.color, hab: SPOT_TYPES[spot.type].hab });
      strike(F.follow.sp, w);
      F.bite.reaction = { pauseS: Math.round(pauseS * 100) / 100, followS: Math.round(followS * 100) / 100 };
    }
    bus.emit('twitch', { kind: lure.kind, depth: p.depth, x: p.x, y: p.y });
    return false;
  }
  return false;
}

function startFight() {
  const S = G.S, F = S.fish; const sp = SPECIES[F.bite.sp];
  const prof = fightProfile(F.bite.sp);
  const sc = sceneFor(getLake(S.day.lake).spot(F.spot));
  const d = dist(F.lureP.x, F.lureP.y, BOAT.x, BOAT.y) * FT;
  const Pw = (0.4 + 0.2 * Math.log(1 + F.bite.w)) * sp.fight;
  const cur = fightCurrent(sc);
  const initH = (prof.currentBias > 0 && cur > 0) ? pickHeading(prof, 1, cur) : G.rng.range(-1, 1);
  const jumpWin = prof.firstJump || [2.5, 5];
  F.fight = { sp: F.bite.sp, w: F.bite.w, Pw, arch: prof.id, archLabel: prof.label, dist: d, d0: d, stamina: 1, tension: 0.35, heading: initH, nextHeading: null,
    headingT: prof.headingCadence ? G.rng.range(prof.headingCadence[0], prof.headingCadence[1]) : 1e9,
    surge: 0, surgeWindup: 0, surgeT: G.rng.range(prof.firstSurge[0], prof.firstSurge[1]), surgeMul: 1,
    glide: 0, headShake: 0, softMouthWarn: false,
    lastRunDone: false, lastRun: false, lastRunAt: qualifiesLastRun(F.bite.sp, F.bite.w) ? G.rng.range(12, 18) : -1,
    lunge: false, lungeDone: false, lungeAt: prof.boatsideLunge ? G.rng.range(12, 18) : -1,
    jumpT: prof.jumps ? G.rng.range(jumpWin[0], jumpWin[1]) : 1e9, jump: 0, jumpDur: prof.jumpDur || 0.7, jumpWindup: 0, jumpSlack: null, jumpMinT: null, slackT: 0, overT: 0, spoolWarn: false, rodNow: 0, t: 0, x: F.lureP.x, y: F.lureP.y,
    ang: Math.atan2(F.lureP.y - BOAT.y, F.lureP.x - BOAT.x) };
  const reaction = F.bite.reaction;
  F.phase = 'fight'; F.bite = null; F.biteGrace = null; F.biteGraceT = 0; F.flightBuf = 0;
  bus.emit('hooked', F.fight);
  if (reaction) beat('reaction', reaction);
}

// Gated release-to-set (CD-WF4-04): fires only if player was holding reel before the bite AND >= 80 ms elapsed
export function releaseBiteSet() {
  const F = G.S.fish;
  if (!F || F.phase !== 'bite' || !F.bite) return false;
  if (!F.bite.heldBeforeBite || F.bite.t < BITE_RELEASE_MIN) return false;
  return setHook();
}

// Frame-1 (0 ms) cancel on `back`; >= 550 ms cancel on `lost` & post-miss `snag` settle (never truncates 900 ms Pop-Free per CD-WF1-07)
export function cancelRecovery() {
  const F = G.S.fish;
  if (!F) return false;
  const canBack = F.phase === 'back';
  const canLost = F.phase === 'lost' && (F.lostT || 0) >= RECOVERY_CANCEL_T;
  const canSnagMiss = F.phase === 'snag' && (!F.snag || F.snag.missed) && (F.snagMissT || 0) >= RECOVERY_CANCEL_T;
  if (!canBack && !canLost && !canSnagMiss) return false;
  F.phase = 'aim'; F.lureP = null; F.fight = null; F.bite = null; F.snag = null;
  F.waitT = 0; F.lostT = 0; F.snagMissT = 0; F.rod = 0; F.reel = false;
  bus.emit('ready');
  return true;
}

export function setRod(v) {
  const F = G.S.fish; if (!F) return;
  F.rod = clamp(v, -1, 1);
}

function fight(dt) {
  const S = G.S, F = S.fish, f = F.fight, up = S.profile.upgrades, assist = S.settings.assist;
  const prof = fightProfile(f.sp);
  const sc = sceneFor(getLake(S.day.lake).spot(F.spot));
  const cur = fightCurrent(sc), curBias = cur > 0 ? (prof.currentBias || FIGHT_CURRENT_BIAS) : 0;
  f.t += dt;
  // Asymmetric frame-rate-independent exponential steering damper with 0.08 deadzone (W4-S2-02)
  const rawRod = Math.abs(F.rod) < ROD_DEADZONE ? 0 : F.rod;
  const prevRod = f.rodNow || 0;
  const attacking = Math.abs(rawRod) > Math.abs(prevRod) || (rawRod * prevRod < 0);
  const tau = attacking ? ROD_TAU_ATTACK : ROD_TAU_RELEASE;
  const alpha = dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
  const rod = prevRod + (rawRod - prevRod) * alpha;
  f.rodNow = Math.abs(rod) < 1e-4 && rawRod === 0 ? 0 : rod;
  // Boat-side last run: one telegraphed climax strictly on quality/trophy fish (>=4 lb bass or >=10 lb striper/hybrid/pike/muskie) crossing 12–18 ft out
  if (!f.lastRunDone && f.lastRunAt > 0 && f.dist <= f.lastRunAt && f.dist >= 8 && f.t >= 0.35 && f.surge <= 0 && f.surgeWindup <= 0 && f.jump <= 0 && f.jumpWindup <= 0) {
    f.lastRunDone = true;
    f.lastRun = true;
    f.glide = 0;
    if (prof.boatsideLunge) { f.lungeDone = true; f.lunge = true; }
    f.stamina = Math.max(f.stamina, 0.28);
    f.nextHeading = f.heading >= 0 ? -G.rng.range(0.55, 1) : G.rng.range(0.55, 1);
    f.surgeWindup = SURGE_WINDUP;
    bus.emit('lastRun', f);
    bus.emit('surgeWindup', f);
  } else if (prof.boatsideLunge && !f.lungeDone && !f.lastRunDone && f.lastRunAt < 0 && f.lungeAt > 0 && f.dist <= f.lungeAt && f.dist >= 8 && f.t >= 0.35 && f.surge <= 0 && f.surgeWindup <= 0 && f.jump <= 0 && f.jumpWindup <= 0) {
    // Sub-10 lb ambush sprinters (pike/muskie) still execute a telegraphed boatside lunge without altering qualifiesLastRun semantics
    f.lungeDone = true;
    f.lunge = true;
    f.glide = 0;
    f.stamina = Math.max(f.stamina, 0.24);
    f.nextHeading = f.heading >= 0 ? -G.rng.range(0.6, 1) : G.rng.range(0.6, 1);
    f.surgeWindup = SURGE_WINDUP;
    bus.emit('surgeWindup', f);
  }
  // surges: 0.35 s windup pre-commits nextHeading while holding baseline pull before surgeMul activates
  if (f.surgeWindup > 0) {
    f.surgeWindup = Math.max(0, f.surgeWindup - dt);
    if (f.surgeWindup <= 1e-6) {
      f.surgeWindup = 0;
      if (f.nextHeading != null) { f.heading = f.nextHeading; f.nextHeading = null; }
      f.glide = 0;
      const isBurst = f.lastRun || f.lunge;
      f.surge = isBurst ? (prof.lungeDur || 0.85) : G.rng.range(prof.surgeDur[0], prof.surgeDur[1]);
      f.surgeMul = isBurst
        ? G.rng.range(prof.lungeMul ? prof.lungeMul[0] : 1.25, prof.lungeMul ? prof.lungeMul[1] : 1.75)
        : G.rng.range(prof.surgeMul[0], prof.surgeMul[1]);
      f.surgeT = G.rng.range(prof.surgeInt[0], prof.surgeInt[1]);
      if (prof.headingCadence) f.headingT = G.rng.range(prof.headingCadence[0], prof.headingCadence[1]);
      bus.emit('surge', f);
    }
  } else if (f.surge > 0) {
    f.surge = Math.max(0, f.surge - dt);
    if (f.surge === 0) {
      const wasBurst = f.lastRun || f.lunge;
      f.lastRun = false;
      f.lunge = false;
      if (!wasBurst && prof.glideChance && f.stamina >= 0.2 && G.rng.chance(prof.glideChance)) {
        f.glide = G.rng.range(prof.glideDur[0], prof.glideDur[1]);
      }
    }
  } else {
    if (f.glide > 0) f.glide = Math.max(0, f.glide - dt);
    f.surgeT -= dt;
    if (f.surgeT <= 0 && f.stamina < 0.2) f.surgeT = 0.5; // a spent fish no longer runs
    else if (f.surgeT <= 0) {
      f.nextHeading = pickHeading(prof, f.heading, cur);
      f.surgeWindup = SURGE_WINDUP;
      bus.emit('surgeWindup', f);
    }
    // Independent lateral heading-cut cadence (brawler smallmouth, fluttering panfish, darting trout/gar vs steady bulldog)
    if (prof.headingCadence && f.surgeWindup <= 0 && f.jump <= 0 && f.jumpWindup <= 0) {
      f.headingT = (f.headingT ?? prof.headingCadence[0]) - dt;
      if (f.headingT <= 0) {
        f.headingT = G.rng.range(prof.headingCadence[0], prof.headingCadence[1]);
        f.heading = pickHeading(prof, f.heading, cur);
      }
    }
  }
  // jumps: 0.40 s windup before airborne breach (0.75 s total reaction window before apex check)
  if (f.jumpWindup > 0) {
    f.jumpWindup = Math.max(0, f.jumpWindup - dt);
    if (f.jumpWindup <= 1e-6) {
      f.jumpWindup = 0;
      const jd = prof.jumpDur || 0.7;
      const ji = prof.jumpInt || [3, 6];
      f.jump = jd; f.jumpDur = jd; f.jumpT = G.rng.range(ji[0], ji[1]); f.jumpChecked = false; f.jumpSlack = f.tension < 0.15;
      bus.emit('jump', f);
    }
  } else if (f.jump <= 0 && prof.jumps) {
    f.jumpT -= dt;
    const minSt = prof.jumpMinStamina ?? 0.25;
    const maxDist = prof.jumpDist ?? 60;
    if (f.jumpT <= 0 && f.dist < maxDist && f.stamina > minSt && f.surge <= 0 && f.surgeWindup <= 0) {
      f.jumpWindup = JUMP_WINDUP;
      bus.emit('jumpWindup', f);
    }
  }
  const jumping = f.jump > 0;
  if (jumping) {
    if (f.jumpSlack == null) f.jumpSlack = f.tension < 0.15;
    f.jump = Math.max(0, f.jump - dt);
  }
  const baseMul = (f.glide > 0 && f.surge <= 0) ? (prof.glidePullMul || 0.42) : 0.6;
  let shakeMod = 1;
  if (prof.headShakeAmp && f.surge <= 0) {
    f.headShake = Math.sin(f.t * (prof.headShakeHz || 4.6) * Math.PI * 2);
    shakeMod = 1 + f.headShake * prof.headShakeAmp;
  } else if (prof.digOscAmp) {
    f.headShake = Math.sin(f.t * (prof.digOscHz || 1.8) * Math.PI * 2);
    shakeMod = 1 + f.headShake * prof.digOscAmp;
  } else {
    f.headShake = 0;
  }
  const curBoost = curBias ? 1 + clamp(cur / 0.06, 0, 1.5) * 0.14 * curBias : 1;
  const pull = f.Pw * Math.sqrt(Math.max(0.05, f.stamina)) * (f.surge > 0 ? f.surgeMul : baseMul) * shakeMod * curBoost;
  const steerH = (f.surgeWindup > 0 && f.nextHeading != null) ? f.nextHeading : f.heading;
  const opposite = Math.abs(rod) > 0.25 && Math.sign(rod) === -Math.sign(steerH);
  const same = Math.abs(rod) > 0.25 && Math.sign(rod) === Math.sign(steerH);
  const side = opposite ? -0.1 : same ? 0.08 : 0;
  const dragCap = up.carbonReel ? 0.72 : up.reel ? 0.76 : 0.82;
  let target, excessSlip = 0;
  if (F.reel) {
    const reelBase = f.surge > 0 ? pull * 0.75 + 0.3 : 0.28 + 0.56 * (1 - Math.exp(-pull * 1.75));
    target = clamp(reelBase + side, 0, 1.4);
  } else {
    const baseDrag = Math.max(0, pull * 0.45 + 0.05);
    const rawDrag = side < 0 && baseDrag >= 0.18 ? Math.max(0.18, baseDrag + side) : Math.max(0, baseDrag + side);
    const dragKnee = 0.45;
    target = rawDrag <= dragKnee
      ? rawDrag
      : dragKnee + (dragCap - dragKnee) * (1 - Math.exp(-(rawDrag - dragKnee) / (dragCap - dragKnee)));
    target = Math.min(target, dragCap);
    excessSlip = Math.max(0, rawDrag - dragCap);
  }
  if ((f.surge > 0 || f.surgeWindup > 0) && !F.reel && f.tension >= 0.15 && f.stamina > 0.15) target = Math.max(target, 0.20); // easing off during an active surge keeps light fish from going dead-slack
  if (f.jumpWindup > 0 && !F.reel && f.tension >= 0.15) target = Math.max(target, 0.24); // easing off during jumpWindup keeps a taut line from collapsing to slack before breach
  if (jumping && !F.reel && !f.jumpSlack) target = Math.max(target, JUMP_BOW_FLOOR); // a taut line stays slack-free through a leap if you ease off
  f.tension += (target - f.tension) * Math.min(1, dt / 0.12);
  if (jumping && F.reel && f.tension >= 0.15) f.jumpSlack = false;
  if (jumping) f.jumpMinT = Math.min(f.jumpMinT ?? f.tension, f.tension); // measured: lowest line tension so far in this leap
  // Gentle soft-mouth over-tension warning on crappie
  const softWarn = !!(prof.softMouth && f.tension > (prof.softMouthAt || 0.56));
  if (softWarn && !f.softMouthWarn) bus.emit('softMouth', f);
  f.softMouthWarn = softWarn;
  const goodHi = up.carbonReel ? 0.89 : 0.85;
  const inBand = (f.tension >= 0.15 && f.tension <= goodHi) || (!F.reel && f.tension >= 0.15);
  f.stamina = Math.max(0, f.stamina - ((0.05 + 0.14 * (inBand ? 1 : 0)) / f.Pw) * (prof.staminaScale || 1) * (opposite ? 1.8 : same ? 0.6 : 1) * dt);
  if (F.reel) f.dist -= Math.max(0.5, 6 * (1 - 0.55 * pull)) * dt;
  else f.dist += (Math.max(0, pull - 0.55) * 4 + excessSlip * 12) * dt;
  if (f.dist >= SPOOL_WARN && !f.spoolWarn) { f.spoolWarn = true; bus.emit('spoolWarn', f); }
  else if (f.dist < SPOOL_WARN - 5) f.spoolWarn = false;
  if (f.dist >= SPOOL_MAX) { f.dist = SPOOL_MAX; return lose('spooled'); }
  f.dist = clamp(f.dist, 0, SPOOL_MAX);
  // fish position for drawing: an angle from the boat that the fish's heading swings (narrowed close-in so portrait frustum + ±22° yaw keeps the fish on screen)
  const edge = lerp(0.88, 0.66, clamp((f.dist - 8) / 52, 0, 1));
  const turnRate = prof.turnRate || 0.45;
  const surgeTurn = prof.surgeTurnMul || 1.8;
  const curPush = curBias ? cur * curBias * 1.8 : 0;
  f.ang = clamp(f.ang + (f.heading * turnRate * (f.surge > 0 ? surgeTurn : 1) + curPush) * dt, -Math.PI + edge, -edge);
  const r = f.dist / FT;
  f.x = BOAT.x + Math.cos(f.ang) * r; f.y = BOAT.y + Math.sin(f.ang) * r;
  // break-offs
  const { snapAt, slackMax } = lineLimits();
  if (f.tension > snapAt) f.overT += dt; else f.overT = Math.max(0, f.overT - dt);
  if (f.tension > snapAt + 0.15 || f.overT > 0.45) return lose('snap');
  if (f.tension < 0.15 && f.dist > 6) f.slackT += dt; else f.slackT = Math.max(0, f.slackT - dt * 0.5);
  if (f.slackT > slackMax) return lose('thrown');
  const apexT = (f.jumpDur || 0.7) * 0.5;
  if (jumping && f.jump < apexT && !f.jumpChecked) {
    f.jumpChecked = true;
    if (f.tension > 0.9 && G.rng.chance(assist ? 0.2 : 0.5)) return lose('pulled');
    if (f.tension < 0.15) return lose('thrown');
    // Clean bow: eased off at the apex and the line never went slack through the leap
    if (!F.reel && f.jumpMinT >= 0.15 && f.tension <= 0.9) beat('bow', { minTension: Math.round(f.jumpMinT * 1000) / 1000 });
  }
  if (!jumping) { f.jumpChecked = false; f.jumpSlack = null; f.jumpMinT = null; }
  if (f.dist <= 4) land();
}

// Where the line breaks (gauge tension) and how long it may stay slack (s) on this rig and setting.
function lineLimits() {
  const S = G.S, up = S.profile.upgrades, assist = S.settings.assist;
  return {
    snapAt: (assist ? 1.2 : 1.0) + (up.reel ? 0.08 : 0) + (up.carbonReel ? 0.04 : 0),
    slackMax: (assist ? 3 : 1.8) + (up.reel ? 0.4 : 0) + (up.carbonReel ? 0.3 : 0),
  };
}

// W6-S3-05: a lost fish says what broke it, measured at the moment it broke, and the one move that would have saved it.
// trigger: surge (reeled through a run), jump, tension (held in DANGER), slack, jumpSlack, run (spooled).
export function lossReport(why, f, reeling) {
  const { snapAt } = lineLimits();
  const linePct = Math.round((f.tension / snapAt) * 100);
  const slackSec = Math.round((f.slackT || 0) * 10) / 10;
  const surge = f.surge > 0 || f.surgeWindup > 0;
  const jump = f.jump > 0;
  let trigger, text;
  if (why === 'snap') {
    trigger = reeling && surge ? 'surge' : jump ? 'jump' : 'tension';
    text = trigger === 'surge' ? `Snap at ${linePct}% of break: you reeled through its run. Ease off when it surges.`
      : trigger === 'jump' ? `Snap at ${linePct}% of break on the jump. Ease off when it leaps.`
      : `Snap at ${linePct}% of break: the line sat in DANGER. Let go of the reel sooner.`;
  } else if (why === 'thrown') {
    trigger = jump ? 'jumpSlack' : 'slack';
    text = jump ? 'Slack line as it leapt: it threw the hook. Keep it tight before it jumps.'
      : `Slack for ${slackSec.toFixed(1)} s: it threw the hook. Reel when the gauge says SLACK.`;
  } else if (why === 'pulled') {
    trigger = 'jump';
    text = `It pulled the hook mid-jump at ${linePct}% of break. Ease off when it leaps.`;
  } else {
    trigger = 'run';
    text = `Spooled! It ran out all ${SPOOL_MAX} ft of line. Steer against it when line runs low.`;
  }
  return { trigger, text, linePct, slackSec, distFt: Math.round(f.dist), reeling: !!reeling };
}

function lose(why) {
  const S = G.S, F = S.fish, f = F.fight;
  const rep = lossReport(why, f, F.reel);
  F.phase = 'lost'; F.waitT = 1.4; F.lostT = 0; F.hookHoldT = 0; F.flightBuf = 0; F.reel = false; F.rod = 0;
  say(rep.text, LOSS_MSG_SEC);
  F.lossMsg = true; // the tip stays up through recovery and aim, and clears on the next cast
  F.lost = { why, sp: f.sp, trigger: rep.trigger, linePct: rep.linePct, slackSec: rep.slackSec, distFt: rep.distFt, reeling: rep.reeling, tip: rep.text };
  endCast(2, 'lost');
  const sp = S.day.spots[F.spot]; if (sp) sp.pressure += 0.08;
  bus.emit('lost', why);
}

export function land() {
  const S = G.S, F = S.fish, f = F.fight; if (!f) return;
  const fish = { sp: f.sp, w: f.w, lure: F.lure, color: F.color, spot: F.spot, t: S.day.clock, lake: S.day.lake };
  F.phase = 'landed'; F.catch = fish; F.reel = false; F.rod = 0;
  logCatch(fish);
  const sp = S.day.spots[F.spot]; if (sp) sp.pressure += 0.18;
  endCast(2 + 2, 'catch');
  fish.info = keepInfo(fish);
  bus.emit('landed', fish);
}

export function resolveCatch(keep) {
  const S = G.S, F = S.fish; if (!F || F.phase !== 'landed') return null;
  let res = { kept: false };
  if (keep) { const r = keepFish(F.catch); res = { kept: r.ok, ...r }; }
  F.catch = null; F.fight = null; F.phase = 'aim'; F.lureP = null; F.rod = 0;
  bus.emit('resolved', res);
  if (timeUp()) bus.emit('timeup');
  return res;
}
