// Spot view rendering: top-down water with cover, boat bow, cast, line, fish, tension gauge, sonar strip.
import { G } from './state.js';
import { LURES, SPECIES } from './data.js';
import { sceneFor, ringAt, sweetSpot, ROD, BOAT, SPOOL_WARN, ambientFishHere } from './fishing.js';
import { getLake, hex } from './lakes.js';
import { makeRng, clamp, lerp, hash32 } from './util.js';
import { makeLine, updateLine, drawLine, LINE_HZ } from './line.js';
import { drawFish } from './art.js';
import { genAt, isNight } from './sim.js';

const CHEVRON_FLIP_DUR = 0.14;
const NEEDLE_TAU = 0.035;
export const FX = {
  ripples: [], drops: [], line: makeLine(), lastPhase: null, time: 0,
  anim: { pullDir: 0, pullFrom: 0, pullTo: 0, pullT: 1, needleVal: null, needleVel: 0 },
  hud: { release: null, bite: null, chevron: null, gauge: null, sonar: null, underwater: null, snagPop: null, line: null },
};
function resetFightAnim() {
  FX.anim.pullDir = 0; FX.anim.pullFrom = 0; FX.anim.pullTo = 0; FX.anim.pullT = 1;
  FX.anim.needleVal = null; FX.anim.needleVel = 0;
}
function stepNeedle(target, dt) {
  if (FX.anim.needleVal == null) {
    FX.anim.needleVal = target;
    FX.anim.needleVel = 0;
    return target;
  }
  if (dt > 0) {
    const w = 1 / NEEDLE_TAU;
    const x0 = FX.anim.needleVal - target;
    const v0 = FX.anim.needleVel;
    const b = v0 + w * x0;
    const e = Math.exp(-w * dt);
    FX.anim.needleVal = target + (x0 + b * dt) * e;
    FX.anim.needleVel = (v0 - w * b * dt) * e;
  }
  return FX.anim.needleVal;
}
function drawStarburst(ctx, cx, cy, points, rOut, rIn, rot = -Math.PI / 2) {
  ctx.beginPath();
  const n = points * 2;
  for (let i = 0; i < n; i++) {
    const a = rot + (i * Math.PI) / points;
    const rr = i % 2 === 0 ? rOut : rIn;
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
}
const bgCache = { key: '', cv: null };

const depthCol = (d) => {
  const stops = [[0, [120, 190, 206]], [6, [84, 156, 182]], [15, [62, 128, 166]], [30, [46, 102, 148]], [60, [34, 82, 128]], [140, [24, 60, 100]]];
  for (let i = 1; i < stops.length; i++) if (d <= stops[i][0]) { const [a, c0] = stops[i - 1], [b, c1] = stops[i]; const t = (d - a) / (b - a); return `rgb(${lerp(c0[0], c1[0], t) | 0},${lerp(c0[1], c1[1], t) | 0},${lerp(c0[2], c1[2], t) | 0})`; }
  return 'rgb(22,56,92)';
};

export function addRipple(x, y, big, style = 'cream') { FX.ripples.push({ x, y, t: 0, big: !!big, style }); }
export function fxBusy() { return FX.ripples.length > 0 || FX.drops.length > 0; }

// Static layer: water, shore, cover. Cached per spot/size/DPR/state that changes it.
function background(sc, R, dpr, month, gen, clarity) {
  const key = `${sc.id}|${R.w}x${R.h}|${dpr}|${month}|${gen}|${clarity}`;
  if (bgCache.key === key) return bgCache.cv;
  const cv = document.createElement('canvas'); cv.width = Math.ceil(R.w * dpr); cv.height = Math.ceil(R.h * dpr);
  const c = cv.getContext('2d'); c.scale(dpr, dpr);
  const X = (x) => x * R.w, Y = (y) => y * R.h;
  // water rows
  const rows = 48;
  for (let i = 0; i < rows; i++) {
    const y = i / rows;
    c.fillStyle = depthCol(sc.bottom(0.5, y + 0.5 / rows));
    c.fillRect(0, Y(y), R.w, R.h / rows + 1);
  }
  if (clarity === 'muddy') { c.fillStyle = 'rgba(156,122,85,0.2)'; c.fillRect(0, 0, R.w, R.h); }
  else if (clarity === 'stained') { c.fillStyle = 'rgba(92,122,58,0.12)'; c.fillRect(0, 0, R.w, R.h); }
  const r = makeRng(hash32(sc.id + 'bg'));
  // ledge
  if (sc.ledgeY != null) {
    const g = c.createLinearGradient(0, Y(sc.ledgeY - 0.05), 0, Y(sc.ledgeY + 0.08));
    g.addColorStop(0, 'rgba(14,34,51,0)'); g.addColorStop(0.5, 'rgba(14,34,51,0.45)'); g.addColorStop(1, 'rgba(14,34,51,0.15)');
    c.fillStyle = g; c.fillRect(0, Y(sc.ledgeY - 0.05), R.w, Y(0.13));
    c.strokeStyle = 'rgba(246,243,236,0.25)'; c.setLineDash([6, 6]); c.beginPath(); c.moveTo(0, Y(sc.ledgeY)); c.lineTo(R.w, Y(sc.ledgeY)); c.stroke(); c.setLineDash([]);
  }
  // submerged cover first
  for (const k of sc.cover) {
    if (k.k === 'brush') {
      c.save(); c.translate(X(k.x), Y(k.y)); c.globalAlpha = 0.55;
      c.strokeStyle = '#1F3324'; c.lineCap = 'round';
      for (let i = 0; i < 22; i++) { const a = r.range(0, Math.PI * 2), l = r.range(0.4, 1) * k.r; c.lineWidth = r.range(1.5, 3.5); c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * X(l), Math.sin(a) * Y(l)); c.stroke();
        c.lineWidth = 1; for (let j = 0; j < 3; j++) { const t = r.range(0.4, 0.95); const bx = Math.cos(a) * X(l) * t, by = Math.sin(a) * Y(l) * t; const b = a + r.range(-0.9, 0.9); c.beginPath(); c.moveTo(bx, by); c.lineTo(bx + Math.cos(b) * 10, by + Math.sin(b) * 10); c.stroke(); } }
      c.restore();
    } else if (k.k === 'grass') {
      for (let i = 0; i < 260; i++) { const a = r.range(0, Math.PI * 2), d = Math.sqrt(r.next()) * k.r; const x = X(k.x + Math.cos(a) * d), y = Y(k.y + Math.sin(a) * d * 0.8); c.fillStyle = r.chance(0.5) ? 'rgba(92,122,58,0.8)' : 'rgba(47,74,44,0.75)'; c.fillRect(x, y, 2.5, 4); }
    } else if (k.k === 'stump') {
      c.fillStyle = 'rgba(62,53,40,0.7)'; c.beginPath(); c.ellipse(X(k.x), Y(k.y), X(k.r), Y(k.r), 0, 0, 7); c.fill();
      c.strokeStyle = 'rgba(156,122,85,0.6)'; c.lineWidth = 1; c.stroke();
    }
  }
  // shore
  if (sc.shore) {
    c.beginPath(); c.moveTo(0, 0);
    for (let i = 0; i <= 60; i++) { const x = i / 60; c.lineTo(X(x), Y(sc.shoreY(x))); }
    c.lineTo(R.w, 0); c.closePath();
    c.fillStyle = month === 10 || month === 11 ? '#3A4A2A' : '#2F4A2C'; c.fill();
    c.save(); c.clip();
    for (let i = 0; i < 160; i++) { const x = r.next(), y = r.next() * 0.4; if (y > sc.shoreY(x) - 0.02) continue; const s = r.range(6, 14); c.fillStyle = (month === 10 || month === 11) && r.chance(0.3) ? r.pick(['#C8501F', '#B5654A', '#D9A23A']) : r.chance(0.5) ? '#1F3324' : '#26402A'; c.beginPath(); c.moveTo(X(x), Y(y) - s); c.lineTo(X(x) + s * 0.6, Y(y) + s * 0.5); c.lineTo(X(x) - s * 0.6, Y(y) + s * 0.5); c.closePath(); c.fill(); }
    c.restore();
    // rock / bank edge (novaculite white highlights)
    c.lineWidth = sc.type === 'riprap' || sc.type === 'tailrace' ? 10 : 5; c.strokeStyle = '#8C877C';
    c.beginPath(); for (let i = 0; i <= 60; i++) { const x = i / 60; const y = Y(sc.shoreY(x)); i ? c.lineTo(X(x), y) : c.moveTo(X(x), y); } c.stroke();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(237,234,226,0.7)'; c.stroke();
    if (sc.type === 'riprap' || sc.type === 'tailrace' || sc.type === 'point') {
      for (let i = 0; i < 70; i++) { const x = r.next(); const y = sc.shoreY(x) + r.range(-0.01, 0.05); c.fillStyle = r.chance(0.5) ? '#8C877C' : '#A8A296'; c.beginPath(); c.ellipse(X(x), Y(y), r.range(3, 7), r.range(2, 5), r.range(0, 3), 0, 7); c.fill(); }
    }
    if (sc.type === 'tailrace') {
      // dam wall and turbine outlets
      c.fillStyle = '#D9D4CA'; c.fillRect(0, 0, R.w, Y(0.07)); c.fillStyle = '#8C877C'; for (let i = 0; i < 5; i++) c.fillRect(X(0.12 + i * 0.18), Y(0.045), X(0.06), Y(0.03));
      if (gen) { c.fillStyle = 'rgba(246,243,236,0.55)'; for (let i = 0; i < 90; i++) { const x = r.range(0.05, 0.95), y = r.range(0.08, 0.32); c.beginPath(); c.ellipse(X(x), Y(y), r.range(3, 10), r.range(2, 4), 0, 0, 7); c.fill(); } }
    }
  }
  // docks and laydowns above water
  for (const k of sc.cover) {
    if (k.k === 'dock') {
      const x0 = X(k.x - k.w / 2), w = X(k.w), y1 = Y(k.y1);
      c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x0 + 5, 0, w, y1 + 6);
      c.fillStyle = '#9C7A55'; c.fillRect(x0, 0, w, y1);
      c.strokeStyle = 'rgba(62,53,40,0.7)'; c.lineWidth = 1; for (let y = 4; y < y1; y += 7) { c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); }
      c.fillStyle = '#5B4632'; for (const px of [x0 - 2, x0 + w - 3]) for (let y = 14; y < y1; y += 26) c.fillRect(px, y, 5, 5);
      c.fillStyle = '#F6F3EC'; c.fillRect(x0 + w * 0.3, y1 - 12, w * 0.4, 8);
    } else if (k.k === 'laydown') {
      const sy = sc.shoreY(k.x); const ex = k.x + Math.cos(k.ang) * k.len, ey = sy + Math.sin(k.ang) * k.len;
      c.strokeStyle = '#5B4632'; c.lineWidth = 7; c.lineCap = 'round'; c.beginPath(); c.moveTo(X(k.x), Y(sy)); c.lineTo(X(ex), Y(ey)); c.stroke();
      c.lineWidth = 2.5; for (let i = 0; i < 6; i++) { const t = 0.3 + i * 0.12; const bx = lerp(k.x, ex, t), by = lerp(sy, ey, t); const a = k.ang + (i % 2 ? 0.9 : -0.9); c.beginPath(); c.moveTo(X(bx), Y(by)); c.lineTo(X(bx) + Math.cos(a) * 16, Y(by) + Math.sin(a) * 16); c.stroke(); }
    }
  }
  bgCache.key = key; bgCache.cv = cv;
  return cv;
}

// Debug for the 2D fallback line (W4-P-N05): its fixed step rate, the steps this frame took, and the line time it has integrated.
function lineHud() { FX.hud.line = { hz: LINE_HZ, steps: FX.line.steps, simT: Math.round(FX.line.simT * 1e4) / 1e4 }; }

// R = water rect, SR = sonar rect, t = real seconds, dt = frame seconds, opts {dpr, reduced, night}
// opts.overlay = { project(x, y, depthFt) → [sx, sy] }: the 3D scene draws the world; only the HUD layer is drawn here.
export function drawSpot(ctx, R, SR, dt, opts) {
  const S = G.S, F = S.fish, D = S.day; if (!F) return;
  const L = getLake(D.lake); const spot = L.spot(F.spot); const sc = sceneFor(spot);
  const gen = genAt(D.gen, D.clock) && spot.type === 'tailrace';
  FX.time += dt;
  if (F.phase !== 'fight') resetFightAnim();
  FX.hud.release = null; FX.hud.bite = null; FX.hud.chevron = null; FX.hud.gauge = null; FX.hud.sonar = null; FX.hud.underwater = null; FX.hud.snagPop = null; FX.hud.line = null;
  if (opts.overlay) { drawSpotHud(ctx, R, SR, F, sc, dt, opts); return; }
  const X = (x) => R.x + x * R.w, Y = (y) => R.y + y * R.h;
  ctx.drawImage(background(sc, R, opts.dpr, D.month, gen, D.weather.clarity), R.x, R.y, R.w, R.h);
  ctx.save(); ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
  // ambient surface glints
  if (!opts.reduced) {
    ctx.strokeStyle = 'rgba(246,243,236,0.10)'; ctx.lineWidth = 1.2;
    const gr = makeRng(7);
    for (let i = 0; i < 26; i++) { const x = gr.next(), y = gr.range(0.25, 1); if (y < sc.shoreY(x) + 0.03) continue; const ph = FX.time * 0.6 + i; const w = 10 + 8 * Math.sin(ph); ctx.beginPath(); ctx.moveTo(X(x) - w, Y(y)); ctx.quadraticCurveTo(X(x), Y(y) - 3 * Math.sin(ph * 1.3), X(x) + w, Y(y)); ctx.stroke(); }
  }
  // current lines
  if (sc.current) {
    ctx.strokeStyle = gen ? 'rgba(246,243,236,0.45)' : 'rgba(246,243,236,0.18)'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) { const y = 0.15 + i * 0.06; const off = opts.reduced ? 0 : (FX.time * (gen ? 0.25 : 0.08) + i * 0.13) % 1; ctx.beginPath(); ctx.moveTo(X(off - 0.1), Y(y)); ctx.lineTo(X(off + 0.12), Y(y + 0.01)); ctx.stroke(); }
  }
  // schooling fish breaking (open water)
  if (sc.school && !opts.reduced) { const ph = (FX.time / 3) % 1; if (ph < 0.3) { ctx.fillStyle = 'rgba(246,243,236,0.5)'; for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(X(0.3 + i * 0.05), Y(0.35 + (i % 2) * 0.03), 2 + ph * 8, 0, 7); ctx.fill(); } } }
  // follow shadow
  if (F.follow && F.lureP && F.phase === 'retrieve') {
    drawShadow(ctx, X(F.lureP.x + F.follow.ox), Y(F.lureP.y - 0.06), 30, Math.PI / 2);
  }
  // ripples: decelerating easeOutExpo snap-out curves + 180 ms bright foam-crest collar (W4-S3-02)
  for (const rp of FX.ripples) { rp.t += dt; }
  FX.ripples = FX.ripples.filter((rp) => rp.t < (rp.big ? 1.2 : 0.9));
  const ripHud = [];
  for (const rp of FX.ripples) {
    const dur = rp.big ? 1.2 : 0.9;
    const k = clamp(rp.t / dur, 0, 1);
    // reduced motion: a static collar that only fades (no expansion, no crest pulse), per CD-WF4-03 / CD-WF5-06
    const ease = opts.reduced ? 0.35 : 1 - Math.exp(-k * 4.5);
    const crest = opts.reduced ? 0 : clamp(1 - rp.t / 0.18, 0, 1);
    const alpha = clamp((0.72 + crest * 0.28) * (1 - k), 0, 1);
    const rgb = rp.style === 'coral' ? '232,93,74' : rp.style === 'gold' ? '242,165,65' : '246,243,236';
    const rx = 6 + ease * (rp.big ? 52 : 30), ry = 3 + ease * (rp.big ? 22 : 13);
    ripHud.push({ style: rp.style, t: Math.round(rp.t * 1000) / 1000, rx: Math.round(rx * 100) / 100, ry: Math.round(ry * 100) / 100, alpha: Math.round(alpha * 1000) / 1000 });
    ctx.strokeStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
    ctx.lineWidth = 1.8 + crest * 1.4;
    ctx.beginPath(); ctx.ellipse(X(rp.x), Y(rp.y), rx, ry, 0, 0, 7); ctx.stroke();
    if (rp.style === 'vwake') {
      ctx.beginPath(); ctx.moveTo(X(rp.x) - rx * 0.7, Y(rp.y) - ry * 0.8); ctx.lineTo(X(rp.x), Y(rp.y) + ry * 0.6); ctx.lineTo(X(rp.x) + rx * 0.7, Y(rp.y) - ry * 0.8); ctx.stroke();
    }
  }
  FX.hud.ripCurve = 'easeOutExpo';
  FX.hud.ripples = ripHud;
  for (const d of FX.drops) { d.t += dt; d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 600 * dt; }
  FX.drops = FX.drops.filter((d) => d.t < 0.6);
  ctx.fillStyle = 'rgba(246,243,236,0.85)'; for (const d of FX.drops) { ctx.beginPath(); ctx.arc(d.x, d.y, 2.2, 0, 7); ctx.fill(); }
  // eagle
  if (D.eagle && D.eagle.spot === spot.id) drawEagle(ctx, X(0.5) + Math.cos(FX.time * (opts.reduced ? 0 : 0.5)) * R.w * 0.25, Y(0.22) + Math.sin(FX.time * (opts.reduced ? 0 : 0.5)) * R.h * 0.08, 34);
  // freshwater jellyfish (Ouachita 18 s sighting, 2D fallback parity)
  if ((D.jellyRem || 0) > 0) {
    const jt = opts.reduced ? 0 : FX.time;
    for (let i = 0; i < 4; i++) {
      const jx = X(0.28 + i * 0.14 + Math.sin(jt * 0.4 + i * 1.7) * 0.03);
      const jy = Y(0.76 + (i % 2) * 0.06 + Math.cos(jt * 0.5 + i) * 0.015);
      const jr = 7 + (i % 2) * 2 + (opts.reduced ? 0 : Math.sin(jt * 2.6 + i) * 1.1);
      ctx.save();
      ctx.fillStyle = 'rgba(220,242,248,0.48)'; ctx.strokeStyle = 'rgba(246,243,236,0.75)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(jx, jy, jr, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(220,242,248,0.5)'; ctx.lineWidth = 1;
      for (const dx of [-3, 0, 3]) { ctx.beginPath(); ctx.moveTo(jx + dx, jy); ctx.lineTo(jx + dx * 1.2, jy + 8); ctx.stroke(); }
      ctx.restore();
    }
  }
  // boat bow and rod (unified Navy #1F3F8A + Cream/Silver #F6F3EC/#E8E6DF livery per W3-S1-03 / W2-S2-08)
  const bw = Math.min(R.w * 0.32, 180), bh = Math.min(R.h * 0.18, 110);
  ctx.fillStyle = '#F6F3EC'; ctx.strokeStyle = '#14283A'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(X(0.5), Y(1.0) - bh); ctx.quadraticCurveTo(X(0.5) + bw * 0.5, Y(1.0) - bh * 0.5, X(0.5) + bw * 0.52, Y(1.0) + 4); ctx.lineTo(X(0.5) - bw * 0.52, Y(1.0) + 4); ctx.quadraticCurveTo(X(0.5) - bw * 0.5, Y(1.0) - bh * 0.5, X(0.5), Y(1.0) - bh); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#1F3F8A'; ctx.fillRect(X(0.5) - bw * 0.32, Y(1.0) - bh * 0.36, bw * 0.64, 7);
  ctx.fillStyle = '#E8E6DF'; ctx.fillRect(X(0.5) - bw * 0.28, Y(1.0) - bh * 0.28, bw * 0.56, 3);
  ctx.fillStyle = '#55585C'; ctx.fillRect(X(0.5) - bw * 0.22, Y(1.0) - bh * 0.24, bw * 0.44, bh * 0.24);
  const shakeX = F.fight && F.fight.surgeWindup > 0 && !opts.reduced ? Math.sin(FX.time * 42) * 5 : 0;
  const aimLean = F.phase === 'aim' && F.aim ? (F.aim.x - 0.5) * 28 : 0;
  const castPullY = F.phase === 'aim' && F.charge != null ? (1 - ringAt(F.charge)) * 16 : 0;
  const castWhipY = F.phase === 'flight' && F.flight && F.flight.t <= 0.12 ? -Math.sin(clamp(F.flight.t / 0.12, 0.14, 1) * Math.PI * 0.85) * 18 : 0;
  const fightFlex = F.fight ? clamp(F.fight.tension || 0, 0, 1.1) : (F.phase === 'snag' ? 0.7 : 0);
  const tip = { x: X(ROD.x) + (F.fight ? (F.fight.rodNow || 0) * 40 : aimLean) + shakeX, y: Y(ROD.y) - 8 + castPullY + castWhipY - fightFlex * 12 };
  const bx0 = X(0.5), by0 = Y(1.0);
  const ctrlX = lerp(bx0, tip.x, 0.45) + (F.fight ? (F.fight.rodNow || 0) * 14 : 0);
  const ctrlY = lerp(by0, tip.y, 0.55) - fightFlex * 16;
  ctx.strokeStyle = '#3A4654'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(bx0, by0); ctx.quadraticCurveTo(ctrlX, ctrlY, tip.x, tip.y); ctx.stroke();
  // aim
  if (F.phase === 'aim') {
    const ax = X(F.aim.x), ay = Y(F.aim.y);
    ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(246,243,236,0.55)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.quadraticCurveTo((tip.x + ax) / 2, Math.min(tip.y, ay) - 60, ax, ay); ctx.stroke(); ctx.setLineDash([]);
    const ring = F.charge != null ? ringAt(F.charge) : 1;
    const sw = sweetSpot();
    const rr = 10 + ring * Math.max(30, R.w * 0.07);
    ctx.strokeStyle = F.charge != null ? (ring < sw ? '#F2A541' : '#F6F3EC') : 'rgba(246,243,236,0.8)'; ctx.lineWidth = F.charge != null ? 3 : 2;
    ctx.beginPath(); ctx.arc(ax, ay, rr, 0, 7); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = '#F6F3EC'; ctx.beginPath(); ctx.moveTo(ax - 8, ay); ctx.lineTo(ax + 8, ay); ctx.moveTo(ax, ay - 8); ctx.lineTo(ax, ay + 8); ctx.stroke();
    if (F.charge != null && ring < sw) drawReleaseCue(ctx, R, ax, ay - rr - 6, '700 13px system-ui, sans-serif', false, false, opts);
    FX.line.init = false;
  }
  // flight
  let lureS = null;
  if (F.phase === 'flight' && F.flight) {
    const f = F.flight, u = clamp(f.t / f.dur, 0, 1);
    const uX = 1 - Math.pow(1 - u, 1.45);
    const x = X(lerp(f.x0, f.x1, uX)), yb = Y(lerp(f.y0, f.y1, uX)), h = 4 * u * (1 - u) * Math.min(160, R.h * 0.3);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(x, yb, 5, 2.5, 0, 0, 7); ctx.fill();
    lureS = { x, y: yb - h };
    ctx.strokeStyle = 'rgba(246,243,236,0.8)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.quadraticCurveTo((tip.x + x) / 2, Math.min(tip.y, yb - h) - 30, x, yb - h); ctx.stroke();
    drawLureDot(ctx, lureS.x, lureS.y, F, 0);
    FX.line.init = false;
  }
  // lure in water
  if ((F.phase === 'retrieve' || F.phase === 'bite' || F.phase === 'snag' || F.phase === 'back') && F.lureP) {
    let lx = X(F.lureP.x), ly = Y(F.lureP.y);
    const biteJitter = F.phase === 'bite' && !opts.reduced;
    if (biteJitter) { lx += Math.sin(FX.time * 60) * 3; ly += Math.cos(FX.time * 47) * 2; }
    lureS = { x: lx, y: ly };
    updateLine(FX.line, tip, lureS, F.reel ? 0.7 : 0.25, 0.3, dt);
    lineHud();
    drawLine(ctx, FX.line, 'rgba(246,243,236,0.85)', 1.3);
    drawLureDot(ctx, lx, ly, F, F.lureP.depth);
    if (F.fouled) { ctx.strokeStyle = '#5C7A3A'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(lx - 8, ly - 4); ctx.lineTo(lx + 8, ly + 5); ctx.moveTo(lx - 6, ly + 6); ctx.lineTo(lx + 7, ly - 6); ctx.stroke(); }
    if (F.phase === 'bite') drawBiteCue(ctx, R, lx, ly, 34, 17, 24, false, opts, biteJitter);
    if (F.phase === 'snag' && F.snag && !F.snag.missed) drawSnagCue(ctx, R, lx, ly, F.snag, opts.reduced);
  }
  // fight
  if (F.phase === 'fight' && F.fight) {
    const f = F.fight; const fx = X(f.x), fy = Y(f.y);
    const len = clamp(34 + 16 * Math.sqrt(f.w), 34, 120) * Math.min(1, R.w / 700 + 0.3);
    if (f.jump > 0) {
      const u = clamp(1 - f.jump / (f.jumpDur || 0.7), 0, 1); const uG = clamp(u + 0.16 * Math.sin(2 * Math.PI * u), 0, 1);
      const h = 4 * uG * (1 - uG) * 70;
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(fx, fy, len * 0.4, len * 0.12, 0, 0, 7); ctx.fill();
      drawFish(ctx, f.sp, fx, fy - h, len * 1.5, { dir: f.heading >= 0 ? 1 : -1, rot: (uG - 0.5) * 1.15 * (f.heading >= 0 ? 1 : -1), dpr: opts.dpr });
      lureS = { x: fx + (f.heading >= 0 ? 1 : -1) * len * 0.45, y: fy - h };
    } else {
      drawShadow(ctx, fx, fy, len, f.ang + Math.PI + f.heading * 0.6);
      lureS = { x: fx, y: fy };
      if (f.surgeWindup > 0) { ctx.strokeStyle = 'rgba(242,165,65,0.85)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(fx, fy, len * 0.55 + (opts.reduced ? 0 : Math.sin(FX.time * 36) * 4), 0, 7); ctx.stroke(); }
      if (f.jumpWindup > 0) { const p = 1 - clamp(f.jumpWindup / 0.4, 0, 1); const pe = 1 - Math.pow(1 - p, 4); ctx.strokeStyle = 'rgba(246,243,236,0.9)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(fx, fy, 8 + pe * len * 0.55, 0, 7); ctx.stroke(); }
      if (f.surge > 0 && !opts.reduced) { ctx.strokeStyle = 'rgba(246,243,236,0.5)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(fx, fy, len * 0.6, 0, 7); ctx.stroke(); }
    }
    updateLine(FX.line, tip, lureS, f.tension, 0.3, dt);
    lineHud();
    const dangerLine = f.tension > 0.85 && !(f.jumpWindup > 0);
    const lineW2d = dangerLine ? (2.1 + (opts.reduced ? 0.2 : (0.5 + 0.5 * Math.sin(FX.time * 22)) * 0.5)) : 1.6;
    drawLine(ctx, FX.line, f.jumpWindup > 0 ? '#F2A541' : dangerLine ? '#E85D4A' : 'rgba(246,243,236,0.95)', lineW2d);
    // opposing-action pull cue (previews nextHeading during surgeWindup), clamped inside R
    drawPullCue(ctx, R, fx, fy, f, dt, opts.reduced);
  }
  if (F.phase === 'lost' && F.lost && F.lost.why === 'snap' && (F.lostT || 0) < 0.25) {
    // 250 ms Strike Coral line-snap whip-recoil arc (2D fallback parity, W4-S3-02)
    const u = clamp((F.lostT || 0) / 0.25, 0, 1);
    const ease = 1 - Math.pow(1 - u, 4);
    const endX = lerp(X(0.5), tip.x, 0.2 + 0.72 * ease);
    const endY = lerp(Y(0.45), tip.y, 0.2 + 0.72 * ease);
    const wave = opts.reduced ? 0 : Math.sin(u * 14) * 24 * (1 - u);
    ctx.save();
    ctx.strokeStyle = `rgba(232,93,74,${(1 - u * 0.85).toFixed(3)})`;
    ctx.lineWidth = lerp(2.5, 1.3, u);
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo((tip.x + endX) * 0.5 + wave, (tip.y + endY) * 0.5 - Math.abs(wave) * 0.6, endX, endY);
    ctx.stroke();
    ctx.restore();
  }
  if (F.phase === 'landed' && F.catch) {
    drawFish(ctx, F.catch.sp, X(0.5), Y(0.62), clamp(R.w * 0.28, 120, 300), { dpr: opts.dpr });
  }
  // weather overlay
  const sky = D.weather.sky;
  if ((sky === 'rain' || sky === 'storm') && !opts.reduced) { ctx.strokeStyle = 'rgba(214,224,232,0.35)'; ctx.lineWidth = 1; const rr = makeRng(Math.floor(FX.time * 12)); for (let i = 0; i < 60; i++) { const x = R.x + rr.next() * R.w, y = R.y + rr.next() * R.h; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 4, y + 12); ctx.stroke(); } }
  if (isNight(D.clock, D.month)) { ctx.fillStyle = 'rgba(10,16,40,0.45)'; ctx.fillRect(R.x, R.y, R.w, R.h); }
  else if (D.clock > D.sun.set - 40 || D.clock < D.sun.rise + 30) { ctx.fillStyle = 'rgba(181,86,143,0.16)'; ctx.fillRect(R.x, R.y, R.w, R.h); }
  ctx.restore();
  if (F.phase === 'fight' && F.fight) drawGauge(ctx, R, F.fight, dt, opts.reduced);
  if (SR) drawSonar(ctx, SR, F, sc);
}

function drawShadow(ctx, x, y, len, ang) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = 'rgba(14,30,44,0.5)';
  ctx.beginPath(); ctx.ellipse(0, 0, len * 0.5, len * 0.17, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-len * 0.45, 0); ctx.lineTo(-len * 0.68, -len * 0.16); ctx.lineTo(-len * 0.68, len * 0.16); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawEagle(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#2B2A27';
  ctx.beginPath(); ctx.moveTo(-s, 0); ctx.quadraticCurveTo(-s * 0.5, -s * 0.35, 0, -s * 0.05); ctx.quadraticCurveTo(s * 0.5, -s * 0.35, s, 0); ctx.quadraticCurveTo(s * 0.5, -s * 0.1, 0, s * 0.12); ctx.quadraticCurveTo(-s * 0.5, -s * 0.1, -s, 0); ctx.fill();
  ctx.fillStyle = '#F6F3EC'; ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.1, 0, 7); ctx.fill(); ctx.fillRect(-s * 0.08, s * 0.08, s * 0.16, s * 0.14);
  ctx.restore();
}
const LURE_COLOR = { 'green pumpkin': '#5C6B2E', shad: '#C3D3DF', 'red craw': '#B5452B', chartreuse: '#D7E84A', 'black/blue': '#1E2A5A', natural: '#C88A6A' };
function drawLureDot(ctx, x, y, F, depth) {
  const a = clamp(1 - depth / 30, 0.35, 1);
  ctx.globalAlpha = a;
  ctx.fillStyle = LURE_COLOR[F.color] || '#F2A541'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(x, y, 6, 4, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.globalAlpha = 1;
}

// Opposing-action fight chevron pill ('< PULL' / 'PULL >') with 140 ms directional flip ease and Alert Gold surgeWindup pulse (W5-S4-03).
function drawPullCue(ctx, R, fx, fy, f, dt = 0, reduced = false) {
  const steerH = (f.surgeWindup > 0 && f.nextHeading != null) ? f.nextHeading : f.heading;
  const fishDir = steerH >= 0 ? 1 : -1;
  const pullDir = -fishDir; // pull rod opposite the fish's swim direction
  const a = FX.anim;
  if (a.pullTo === 0 || reduced) {
    a.pullFrom = pullDir; a.pullTo = pullDir; a.pullDir = pullDir; a.pullT = 1;
  } else if (pullDir !== a.pullTo) {
    a.pullFrom = a.pullDir; a.pullTo = pullDir; a.pullT = 0;
  }
  if (a.pullT < 1 && dt > 0) {
    a.pullT = Math.min(1, a.pullT + dt / CHEVRON_FLIP_DUR);
    const ease = 1 - Math.pow(1 - a.pullT, 3);
    a.pullDir = lerp(a.pullFrom, a.pullTo, ease);
  }
  const dispDir = a.pullDir;
  const w = 78, h = 26;
  const padX = Math.min(56, R.w * 0.5 - 2);
  const cx = clamp(fx + dispDir * 44, R.x + padX, R.x + R.w - padX);
  const cy = clamp(fy, R.y + 52, R.y + R.h - 44);
  const windup = f.surgeWindup > 0;
  const hot = f.surge > 0 || windup;
  const wPulse = windup ? (reduced ? 1 : 0.5 + 0.5 * Math.sin(FX.time * 24)) : 0;
  const flipSettle = a.pullT < 1 ? 1 - 0.12 * Math.sin(a.pullT * Math.PI) : 1;
  const pillScale = windup && !reduced ? 1 + 0.045 * wPulse : 1;
  const col = hot ? '#F2A541' : '#F6F3EC';
  const arrowDir = dispDir >= 0 ? 1 : -1;
  ctx.save();
  ctx.translate(cx, cy);
  if (windup) {
    const pad = reduced ? 3.5 : 2 + wPulse * 4.5;
    ctx.strokeStyle = reduced ? '#F2A541' : `rgba(242,165,65,${(0.4 + 0.55 * wPulse).toFixed(3)})`;
    ctx.lineWidth = 2.2;
    roundRect(ctx, -(w / 2 + pad), -(h / 2 + pad), w + pad * 2, h + pad * 2, 13 + pad * 0.6);
    ctx.stroke();
  }
  ctx.scale(pillScale, pillScale * flipSettle);
  ctx.fillStyle = 'rgba(14,34,51,0.88)';
  roundRect(ctx, -w / 2, -h / 2, w, h, 13);
  ctx.fill();
  ctx.strokeStyle = hot ? '#F2A541' : 'rgba(246,243,236,0.45)';
  ctx.lineWidth = windup ? 2.4 : 1.5;
  ctx.stroke();
  ctx.strokeStyle = col; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const ax = arrowDir * 24;
  ctx.beginPath();
  ctx.moveTo(ax - arrowDir * 5, -5.5);
  ctx.lineTo(ax + arrowDir * 2.5, 0);
  ctx.lineTo(ax - arrowDir * 5, 5.5);
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.font = '800 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PULL', -arrowDir * 7, 0.5);
  ctx.restore();
  FX.hud.chevron = {
    fishDir, pullDir,
    dispDir: Math.round(dispDir * 1000) / 1000,
    flipT: Math.round(a.pullT * 1000) / 1000,
    flipDur: CHEVRON_FLIP_DUR,
    windup,
    windupPulse: Math.round(wPulse * 1000) / 1000,
    label: pullDir < 0 ? '< PULL' : 'PULL >',
    cx: Math.round(cx), cy: Math.round(cy),
    x0: Math.round(cx - w / 2), y0: Math.round(cy - h / 2),
    x1: Math.round(cx + w / 2), y1: Math.round(cy + h / 2),
  };
}

// Angular Strike Coral diamond pulse for the 0.9 s 1-tap 'Pop free!' Snag Recovery window (W1-S4-08 / CD-WF4-05).
function drawSnagCue(ctx, R, lx, ly, sg, reduced) {
  const frac = clamp(1 - sg.t / Math.max(0.05, sg.win), 0, 1);
  const cx = clamp(lx, R.x + 42, R.x + R.w - 42);
  const cy = clamp(ly - 42, R.y + 52, R.y + R.h - 32);
  const pulse = reduced ? 0 : Math.sin(FX.time * 18) * 3;
  const r = 18 + pulse;
  ctx.save();
  // Outer angular diamond ring at snagged lure position
  const dR = 13 + (reduced ? 4 : (1 - frac) * 14);
  ctx.strokeStyle = '#E85D4A'; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(lx, ly - dR); ctx.lineTo(lx + dR, ly); ctx.lineTo(lx, ly + dR); ctx.lineTo(lx - dR, ly); ctx.closePath(); ctx.stroke();
  // High-contrast Strike Coral diamond badge ('POP!')
  ctx.fillStyle = '#B83222'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 1.45, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 1.45, cy); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#FFFFFF'; ctx.font = '900 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('POP!', cx, cy + 0.5);
  // Crisp remaining-window bar underneath
  const bw = 44, bh = 4;
  ctx.fillStyle = 'rgba(20,40,58,0.85)'; ctx.fillRect(cx - bw / 2, cy + r + 4, bw, bh);
  ctx.fillStyle = '#F2A541'; ctx.fillRect(cx - bw / 2, cy + r + 4, bw * frac, bh);
  ctx.restore();
  FX.hud.snagPop = { cx: Math.round(cx), cy: Math.round(cy), frac: Math.round(frac * 100) / 100 };
}

// Live bottom edge of #status pill so shallow shoreline RELEASE / BITE! cues never collide with #status (W5-P-N04).
function statusFloor(R, opts) {
  if (opts && typeof opts.statusBottom === 'number') return Math.max(R.y, opts.statusBottom);
  const el = typeof document !== 'undefined' ? document.getElementById('status') : null;
  if (!el || el.hidden) return R.y;
  const b = el.getBoundingClientRect();
  return b.height > 0 ? Math.max(R.y, Math.ceil(b.bottom)) : R.y;
}
function drawReleaseCue(ctx, R, x, y, font, stroke, is3D, opts) {
  const sBot = statusFloor(R, opts);
  const maxY = R.y + R.h - 24;
  const minY = Math.min(maxY, sBot + 24);
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  const padX = Math.max(28, Math.ceil(ctx.measureText('RELEASE').width / 2) + 4);
  const rx = clamp(x, R.x + padX, R.x + R.w - padX);
  const ry = clamp(y, minY, maxY);
  if (stroke) { ctx.strokeStyle = 'rgba(14,34,51,0.8)'; ctx.lineWidth = 3; ctx.strokeText('RELEASE', rx, ry); }
  ctx.fillStyle = '#F2A541';
  ctx.fillText('RELEASE', rx, ry);
  ctx.restore();
  FX.hud.release = { cx: Math.round(rx), cy: Math.round(ry), statusBottom: Math.round(sBot), is3D };
}

// Unified Strike Coral Canvas BITE! '!' badge with easeOutExpo snap-out ring and angular 6-point Strike Coral starburst (W5-S2-02 / W5-S4-03 / W5-P-N04).
function drawBiteCue(ctx, R, lx, ly, offsetY, r, fontSize, is3D, opts, lureJitter = false) {
  const reduced = !!(opts && opts.reduced);
  const dark = !!(G.S && G.S.ui && G.S.ui.theme === 'dark');
  const fill = dark ? '#FF7B6B' : '#F06E5B';
  const ink = '#14283A';
  const stroke = '#E85D4A';
  const sBot = statusFloor(R, opts);
  const maxY = R.y + R.h - 24;
  const minY = Math.min(maxY, sBot + 24);
  const cx = clamp(lx, R.x + 28, R.x + R.w - 28);
  const cy = clamp(ly - offsetY, minY, maxY);
  const k = reduced ? 0 : (FX.time * 3) % 1;
  const ease = reduced ? 1 : (1 - Math.exp(-k * 4.5));
  const ringRad = reduced ? 0 : (is3D ? 12 + ease * 32 : 10 + ease * 28);
  const starOut = r + (reduced ? 10 : 8 + ease * 5);
  const starIn = r + 2;
  ctx.save();
  // Non-text Strike Coral easeOutExpo water ring (#E85D4A strictly for non-text geometry; suppressed under reduced motion)
  if (!reduced) {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = 1 - k * 0.65;
    ctx.lineWidth = 3 - k * 1.2;
    if (is3D) { ctx.beginPath(); ctx.ellipse(lx, ly, ringRad, ringRad * 0.4, 0, 0, 7); ctx.stroke(); }
    else { ctx.beginPath(); ctx.arc(lx, ly, ringRad, 0, 7); ctx.stroke(); }
    ctx.restore();
  }
  // Angular 6-point Strike Coral starburst behind '!' medallion (static under reduced motion)
  drawStarburst(ctx, cx, cy, 6, starOut, starIn, -Math.PI / 2);
  ctx.fillStyle = stroke;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 7);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', cx, cy + 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
  FX.hud.bite = {
    cx: Math.round(cx), cy: Math.round(cy), r, statusBottom: Math.round(sBot),
    fill, ink, stroke, is3D,
    curve: 'easeOutExpo',
    ringK: Math.round(k * 1000) / 1000,
    ringEase: Math.round(ease * 1000) / 1000,
    ringRad: Math.round(ringRad * 10) / 10,
    ringDrawn: !reduced,
    starburstPoints: 6,
    starburstOuter: Math.round(starOut * 10) / 10,
    starburstStatic: reduced,
    lureJitter: !!lureJitter,
    lureX: Math.round(lx * 10) / 10,
    lureY: Math.round(ly * 10) / 10,
  };
}

// The HUD layer over the 3D spot: aim hint, bite cue, snag pop cue, fight arrow, gauge, sonar.
function drawSpotHud(ctx, R, SR, F, sc, dt, opts) {
  const pr = opts.overlay.project;
  for (const rp of FX.ripples) rp.t += 1; FX.ripples = []; FX.drops = [];
  if (F.phase === 'aim' && F.charge != null && ringAt(F.charge) < sweetSpot()) {
    const p = pr(F.aim.x, F.aim.y);
    if (p) drawReleaseCue(ctx, R, p[0], p[1] - 42, '800 15px system-ui, sans-serif', true, true, opts);
  }
  if (F.phase === 'bite' && F.lureP) {
    const p = pr(F.lureP.x, F.lureP.y, 0);
    if (p) drawBiteCue(ctx, R, p[0], p[1], 46, 19, 26, true, opts);
  }
  if (F.phase === 'snag' && F.snag && !F.snag.missed && F.lureP) {
    const p = pr(F.lureP.x, F.lureP.y, 0);
    if (p) drawSnagCue(ctx, R, p[0], p[1], F.snag, opts.reduced);
  }
  if (F.phase === 'fight' && F.fight) {
    const f = F.fight; const p = pr(f.x, f.y, f.jump > 0 ? -2 : 1);
    if (p && f.jump <= 0) {
      const [fx, fy] = p;
      drawPullCue(ctx, R, fx, fy, f, dt, opts.reduced);
      if (f.jumpWindup > 0) {
        const bp = pr(f.x, f.y, 0);
        if (bp) {
          const bx = clamp(bp[0], R.x + 44, R.x + R.w - 44);
          const by = clamp(bp[1], R.y + 52, R.y + R.h - 32);
          const q = 1 - clamp(f.jumpWindup / 0.4, 0, 1);
          const qe = 1 - Math.pow(1 - q, 4);
          ctx.strokeStyle = 'rgba(242,165,65,0.9)'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.ellipse(bx, by, 12 + qe * 22, (12 + qe * 22) * 0.42, 0, 0, 7); ctx.stroke();
          ctx.fillStyle = '#F2A541'; ctx.strokeStyle = 'rgba(14,34,51,0.85)'; ctx.lineWidth = 3;
          ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.strokeText('RISING', bx, by - 18); ctx.fillText('RISING', bx, by - 18);
        }
      }
    }
    drawGaugeRadial(ctx, R, f, dt, opts.reduced);
  }
  const uw = opts.overlay.underwater;
  if (uw) {
    FX.hud.underwater = { x: uw.x, y: uw.y, w: uw.w, h: uw.h };
    // sun shafts through clear and stained water (a light overlay on the inset)
    const clar = G.S.day.weather.clarity; if (clar !== 'muddy' && !opts.reduced) { ctx.save(); roundRect(ctx, uw.x, uw.y, uw.w, uw.h, 8); ctx.clip(); ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 5; i++) { const x0 = uw.x + uw.w * (0.1 + i * 0.2) + Math.sin(FX.time * 0.4 + i) * 10; const g = ctx.createLinearGradient(0, uw.y, 0, uw.y + uw.h); g.addColorStop(0, `rgba(190,230,230,${clar === 'clear' ? 0.16 : 0.08})`); g.addColorStop(1, 'rgba(190,230,230,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x0, uw.y); ctx.lineTo(x0 + 18, uw.y); ctx.lineTo(x0 + 46, uw.y + uw.h); ctx.lineTo(x0 + 22, uw.y + uw.h); ctx.closePath(); ctx.fill(); }
      ctx.restore(); }
    ctx.strokeStyle = '#8A6A3A'; ctx.lineWidth = 2; roundRect(ctx, uw.x, uw.y, uw.w, uw.h, 8); ctx.stroke();
    const compact = uw.w <= 140;
    ctx.fillStyle = 'rgba(14,34,51,0.90)'; ctx.fillRect(uw.x + (compact ? 6 : 8), uw.y + (compact ? 5 : 6), compact ? 88 : 92, compact ? 17 : 18);
    ctx.fillStyle = '#F6F3EC'; ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('UNDERWATER', uw.x + (compact ? 10 : 13), uw.y + (compact ? 17 : 19)); }
  if (SR) drawSonar(ctx, SR, F, sc);
}

// Radial tension gauge beside the reel (3D view): a 240° arc with hatched SLACK, solid GOOD and striped DANGER
// zones, critically damped display needle (tau=0.035s), subtle SLACK/DANGER collar accents, stamina ring and line out.
function drawGaugeRadial(ctx, R, f, dt = 0, reduced = false) {
  const shortLand = R.h <= 410 && R.w > R.h * 1.1;
  const small = R.w < 600 || shortLand;
  const rad = shortLand ? 48 : small ? 52 : 74;
  const marginR = shortLand ? 28 : small ? 30 : 32;
  const marginB = shortLand ? 16 : small ? 18 : 26;
  const cx = R.x + R.w - rad - marginR, cy = R.y + R.h - rad - marginB;
  const a0 = Math.PI * 0.75, span = Math.PI * 1.5; const ang = (v) => a0 + clamp(v / 1.1, 0, 1) * span;
  const dispTension = stepNeedle(f.tension, dt);
  const collar = f.tension > 0.85 ? 'danger' : f.tension < 0.15 ? 'slack' : (f.surgeWindup > 0 ? 'windup' : 'none');
  ctx.save();
  ctx.fillStyle = 'rgba(14,34,51,0.90)'; ctx.beginPath(); ctx.arc(cx, cy, rad + 14, 0, 7); ctx.fill();
  ctx.strokeStyle = '#8A6A3A'; ctx.lineWidth = 1.5; ctx.stroke();
  // Subtle SLACK / DANGER / surgeWindup outer collar accents (static under reduced motion)
  if (collar === 'danger') {
    const aCol = reduced ? 0.92 : 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(FX.time * 18));
    ctx.strokeStyle = `rgba(232,93,74,${aCol.toFixed(3)})`; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(cx, cy, rad + 15.5, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#FF7B6B'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cx, cy, rad + 1.5, ang(0.85), ang(1.1)); ctx.stroke();
  } else if (collar === 'slack') {
    const aCol = reduced ? 0.85 : 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(FX.time * 10));
    ctx.strokeStyle = `rgba(143,198,218,${aCol.toFixed(3)})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, rad + 15.5, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#8FC6DA'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(cx, cy, rad + 1.5, ang(0), ang(0.15)); ctx.stroke();
  } else if (collar === 'windup') {
    const aCol = reduced ? 0.8 : 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(FX.time * 24));
    ctx.strokeStyle = `rgba(242,165,65,${aCol.toFixed(3)})`; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cx, cy, rad + 15.5, 0, 7); ctx.stroke();
  }
  const band = (v0, v1, fill, pattern) => {
    ctx.beginPath(); ctx.arc(cx, cy, rad, ang(v0), ang(v1)); ctx.arc(cx, cy, rad - 16, ang(v1), ang(v0), true); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (pattern) { ctx.save(); ctx.clip(); ctx.strokeStyle = 'rgba(246,243,236,0.45)'; ctx.lineWidth = pattern === 'stripe' ? 3 : 1.5;
      for (let i = -rad * 2; i < rad * 2; i += pattern === 'stripe' ? 9 : 6) { ctx.beginPath(); if (pattern === 'stripe') { ctx.moveTo(cx + i, cy - rad - 20); ctx.lineTo(cx + i + rad + 40, cy + rad + 20); } else { ctx.moveTo(cx - rad - 20, cy + i); ctx.lineTo(cx + rad + 20, cy + i); } ctx.stroke(); }
      ctx.restore(); }
  };
  band(0, 0.15, '#4A5675', 'hatch'); band(0.15, 0.85, '#2E6A3C', null); band(0.85, 1.1, '#9A2A1C', 'stripe');
  ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, rad, a0, a0 + span); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, rad - 16, a0, a0 + span); ctx.stroke();
  // stamina ring
  ctx.strokeStyle = 'rgba(195,211,223,0.35)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(cx, cy, rad - 25, a0, a0 + span); ctx.stroke();
  ctx.strokeStyle = '#F2A541'; ctx.beginPath(); ctx.arc(cx, cy, rad - 25, a0, a0 + span * clamp(f.stamina, 0, 1)); ctx.stroke();
  // critically damped tension needle (zero tremor under reduced motion)
  const shake = f.tension > 0.85 && !reduced ? Math.sin(FX.time * 52) * 0.016 : 0;
  const a = ang(dispTension) + shake;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
  ctx.fillStyle = '#F2A541'; ctx.strokeStyle = '#14283A'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(rad + 9, 0); ctx.lineTo(rad - 22, -7); ctx.lineTo(rad - 22, 7); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  // labels (clamped inside R with >= 8 px edge clearance so DANGER never clips the viewport)
  ctx.font = `800 ${small ? 10 : 11}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#F6F3EC';
  const lab = (t, v, r2) => {
    const q = ang(v);
    const tw = ctx.measureText(t).width;
    const lx = clamp(cx + Math.cos(q) * r2, R.x + tw / 2 + 8, R.x + R.w - tw / 2 - 8);
    const ly = clamp(cy + Math.sin(q) * r2, R.y + 8, R.y + R.h - 8);
    ctx.fillText(t, lx, ly);
    return { text: t, x: Math.round(lx * 10) / 10, y: Math.round(ly * 10) / 10, left: Math.round((lx - tw / 2) * 10) / 10, right: Math.round((lx + tw / 2) * 10) / 10 };
  };
  const slackLabel = lab('SLACK', 0.03, rad + 4);
  const goodLabel = lab('GOOD', 0.55, rad + 4);
  const dangerLabel = lab('DANGER', 1.05, rad + 4);
  const lowLine = f.dist >= SPOOL_WARN;
  ctx.font = `800 ${small ? 16 : 20}px system-ui, sans-serif`; ctx.fillStyle = lowLine ? '#FF7B6B' : '#F6F3EC'; ctx.fillText(`${Math.round(f.dist)} ft`, cx, cy - 4);
  ctx.font = `600 ${small ? 10 : 11}px system-ui, sans-serif`; ctx.fillStyle = lowLine ? '#FF7B6B' : '#C3D3DF'; ctx.fillText(lowLine ? 'LOW LINE' : 'line out', cx, cy + 13); ctx.fillStyle = '#C3D3DF'; ctx.fillText('TENSION', cx, cy + rad - 2);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
  FX.hud.gauge = {
    cx: Math.round(cx), cy: Math.round(cy), rad, marginR,
    outerLeft: Math.round(cx - rad - 14), outerRight: Math.round(cx + rad + 14),
    outerTop: Math.round(cy - rad - 14), outerBottom: Math.round(cy + rad + 14),
    slackLabel, goodLabel, dangerLabel,
    needleTension: Math.round(dispTension * 1000) / 1000,
    rawTension: Math.round(f.tension * 1000) / 1000,
    needleTau: NEEDLE_TAU,
    tremor: Math.round(shake * 10000) / 10000,
    collar,
    collarStatic: !!reduced,
  };
}

// Tension gauge: vertical bar with hatched SLACK, GOOD and striped DANGER zones, labels, stamina and distance.
function drawGauge(ctx, R, f, dt = 0, reduced = false) {
  const w = R.w < 600 ? 26 : 34, h = Math.min(300, R.h * (R.w < 600 ? 0.42 : 0.6)), x = R.x + 10, y = R.y + (R.h - h) / 2;
  const dispTension = stepNeedle(f.tension, dt);
  const collar = f.tension > 0.85 ? 'danger' : f.tension < 0.15 ? 'slack' : (f.surgeWindup > 0 ? 'windup' : 'none');
  ctx.fillStyle = 'rgba(14,34,51,0.82)'; roundRect(ctx, x - 8, y - 30, w + 92, h + 70, 10); ctx.fill();
  if (collar !== 'none') {
    ctx.strokeStyle = collar === 'danger' ? '#E85D4A' : collar === 'slack' ? '#8FC6DA' : '#F2A541';
    ctx.lineWidth = collar === 'danger' ? 3 : 2;
    roundRect(ctx, x - 8, y - 30, w + 92, h + 70, 10);
    ctx.stroke();
  }
  const zy = (v) => y + h - clamp(v / 1.1, 0, 1) * h;
  ctx.fillStyle = '#2E6A3C'; ctx.fillRect(x, zy(0.85), w, zy(0.15) - zy(0.85));
  // DANGER stripes
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, zy(0.85) - y); ctx.clip(); ctx.fillStyle = '#9A2A1C'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(246,243,236,0.45)'; ctx.lineWidth = 4; for (let i = -h; i < h; i += 12) { ctx.beginPath(); ctx.moveTo(x + i, y); ctx.lineTo(x + i + h, y + h); ctx.stroke(); } ctx.restore();
  // SLACK hatching
  ctx.save(); ctx.beginPath(); ctx.rect(x, zy(0.15), w, y + h - zy(0.15)); ctx.clip(); ctx.fillStyle = '#4A5675'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(246,243,236,0.4)'; ctx.lineWidth = 2; for (let i = 0; i < h; i += 8) { ctx.beginPath(); ctx.moveTo(x, y + i); ctx.lineTo(x + w, y + i); ctx.stroke(); } ctx.restore();
  ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
  const my = zy(dispTension);
  ctx.fillStyle = '#F2A541'; ctx.strokeStyle = '#14283A'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - 6, my - 8); ctx.lineTo(x + w + 6, my - 8); ctx.lineTo(x + w + 14, my); ctx.lineTo(x + w + 6, my + 8); ctx.lineTo(x - 6, my + 8); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#F6F3EC';
  ctx.fillText('DANGER', x + w + 18, zy(0.97) + 4); ctx.fillText('GOOD', x + w + 18, zy(0.5) + 4); ctx.fillText('SLACK', x + w + 18, zy(0.06) + 4);
  ctx.textAlign = 'center'; ctx.fillText('TENSION', x + w / 2 + 30, y - 12);
  ctx.textAlign = 'left'; ctx.fillStyle = f.dist >= SPOOL_WARN ? '#FF7B6B' : '#F6F3EC'; ctx.fillText(f.dist >= SPOOL_WARN ? `${Math.round(f.dist)} ft LOW` : `${Math.round(f.dist)} ft`, x, y + h + 18);
  ctx.fillStyle = '#C3D3DF'; ctx.fillRect(x + 50, y + h + 9, 52, 8); ctx.fillStyle = '#F2A541'; ctx.fillRect(x + 50, y + h + 9, 52 * f.stamina, 8);
  ctx.fillStyle = '#F6F3EC'; ctx.font = '600 11px system-ui, sans-serif'; ctx.fillText('fish', x + 50, y + h + 30);
  FX.hud.gauge = {
    needleTension: Math.round(dispTension * 1000) / 1000,
    rawTension: Math.round(f.tension * 1000) / 1000,
    needleTau: NEEDLE_TAU,
    tremor: 0,
    collar,
    collarStatic: !!reduced,
  };
}

// Sonar strip: cross-section from the boat to the lure with depth scale, lure and fish marks.
function drawSonar(ctx, SR, F, sc) {
  const S = G.S;
  ctx.fillStyle = 'rgba(14,34,51,0.92)'; roundRect(ctx, SR.x, SR.y, SR.w, SR.h, 10); ctx.fill();
  ctx.strokeStyle = '#8A6A3A'; ctx.lineWidth = 1.5; ctx.stroke();
  const pad = 10, ix = SR.x + pad + 38, iw = SR.w - pad * 2 - 42, iy = SR.y + 24, ih = SR.h - 44;
  ctx.fillStyle = '#F6F3EC'; ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('SONAR', SR.x + pad, SR.y + 17);
  const fighting = F.phase === 'fight' && F.fight;
  const target = fighting ? { x: F.fight.x, y: F.fight.y } : F.lureP || (F.phase === 'aim' ? F.aim : null) || { x: 0.5, y: 0.4 };
  let maxD = 0; const N = 40, prof = [];
  for (let i = 0; i <= N; i++) { const t = i / N; const x = lerp(BOAT.x, target.x, t), y = lerp(BOAT.y, target.y, t); const d = sc.bottom(x, y); prof.push(d); maxD = Math.max(maxD, d); }
  const scaleD = Math.max(10, Math.ceil((maxD + 3) / 5) * 5);
  const DY = (d) => iy + (d / scaleD) * ih;
  // fish-finder look: deep-navy water column with faint clutter, bottom returns banded red → yellow → blue
  const wg = ctx.createLinearGradient(0, iy, 0, iy + ih); wg.addColorStop(0, '#0B2440'); wg.addColorStop(1, '#06182C');
  ctx.fillStyle = wg; ctx.fillRect(ix, iy, iw, ih);
  ctx.fillStyle = 'rgba(120,170,220,0.18)'; for (let k = 0; k < 40; k++) { const u = ((k * 0.618) % 1), v = ((k * 0.377) % 1) * 0.8; ctx.fillRect(ix + u * iw, iy + v * ih, 1.5, 1.5); }
  const bottomPath = () => { ctx.beginPath(); ctx.moveTo(ix, DY(prof[0])); prof.forEach((d, i) => ctx.lineTo(ix + (i / N) * iw, DY(d))); ctx.lineTo(ix + iw, iy + ih); ctx.lineTo(ix, iy + ih); ctx.closePath(); };
  ctx.save(); bottomPath(); ctx.clip(); ctx.fillStyle = '#14305A'; ctx.fillRect(ix, iy, iw, ih);
  // returns follow the bottom: a hard red edge, then yellow, then fading blue
  for (const [off, w, c] of [[16, 18, '#2A5FB0'], [8, 9, '#3C8CFF'], [4, 5, '#FFC23C'], [1.5, 3, '#FF5A3C']]) { ctx.beginPath(); prof.forEach((d, i) => { const x = ix + (i / N) * iw, y = DY(d) + off; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(); }
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(ix, DY(prof[0])); prof.forEach((d, i) => ctx.lineTo(ix + (i / N) * iw, DY(d))); ctx.strokeStyle = '#FFE08A'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#C3D3DF'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'right';
  const marks = ih < 50 ? [0, scaleD] : [0, scaleD / 2, scaleD];
  for (const d of marks) ctx.fillText(d === scaleD ? `${d} ft` : `${d}`, ix - 4, clamp(DY(d) + 4, iy + 8, iy + ih));
  const labelY = iy + ih + 13;
  ctx.textAlign = 'left'; ctx.fillText('boat', ix, labelY); ctx.textAlign = 'right'; ctx.fillText(fighting ? 'fish' : F.lureP ? 'lure' : 'aim', ix + iw, labelY);
  FX.hud.sonar = { x: SR.x, y: SR.y, w: SR.w, h: SR.h, iy, ih, labelY, bottomClearance: (SR.y + SR.h) - labelY };
  // brush/grass marks along the profile
  for (const c of sc.cover) if (c.k === 'brush' || c.k === 'grass') {
    for (let i = 0; i <= N; i++) { const t = i / N; const x = lerp(BOAT.x, target.x, t), y = lerp(BOAT.y, target.y, t); if (Math.hypot(x - c.x, y - c.y) < c.r) { ctx.fillStyle = c.k === 'brush' ? '#5C7A3A' : '#2F8F5B'; const d = prof[i]; ctx.fillRect(ix + t * iw - 2, DY(d) - (c.k === 'brush' ? 14 : 10), 4, c.k === 'brush' ? 14 : 10); } }
  }
  // 3-station lure-decoupled ambient sonar (t = 0.35, 0.60, 0.85): free Ch. 1 translucent depth-band clouds, crisp orange/gold arches with Side-Scan Sonar
  const sonarStations = [];
  if (S.day) {
    const upgraded = !!S.profile.upgrades.sonar;
    const stations = cachedStations(F, target, sc, prof, N);
    for (const st of stations) {
      const cx = ix + st.t * iw;
      const marks = [];
      const drawnDepths = [];
      const maxMarks = upgraded ? 2 : 1;
      for (const r of st.rows) {
        if (marks.length >= maxMarks) break;
        if (r.v < (upgraded ? 0.12 : 0.14)) continue;
        const d = clamp(Math.min(r.fishDepth, st.bottom - 1), 1, Math.max(1, st.bottom - 0.8));
        if (drawnDepths.some((prev) => Math.abs(prev - d) < 2.2)) continue;
        drawnDepths.push(d);
        const cy = clamp(DY(d), iy + 6, iy + ih - 5);
        const strong = r.v > 0.45;
        if (upgraded) {
          ctx.lineWidth = strong ? 3 : 2.5;
          ctx.lineCap = 'round';
          ctx.strokeStyle = strong ? '#FF7A3C' : '#FFC23C';
          ctx.beginPath(); ctx.arc(cx, cy + 5, 7, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
          ctx.lineCap = 'butt';
        } else {
          // free baseline translucent depth-band cloud (CD-WF1-05)
          const cw = Math.min(26, iw * 0.14), ch = Math.max(5, Math.min(11, ih * 0.14));
          ctx.save();
          ctx.fillStyle = strong ? 'rgba(242,199,122,0.24)' : 'rgba(143,198,218,0.24)';
          ctx.beginPath(); ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = strong ? 'rgba(242,199,122,0.42)' : 'rgba(143,198,218,0.38)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }
        marks.push({ sp: r.sp, v: Math.round(r.v * 1000) / 1000, depth: Math.round(d * 10) / 10, strength: strong ? 'strong' : 'medium' });
      }
      sonarStations.push({
        t: st.t, sx: Math.round(st.sx * 1000) / 1000, sy: Math.round(st.sy * 1000) / 1000,
        bottom: Math.round(st.bottom * 10) / 10, nearCover: st.nearCover,
        mode: upgraded ? 'arches' : 'clouds', marks,
      });
    }
  }
  FX.hud.sonar.stations = sonarStations;
  if (fighting) {
    ctx.fillStyle = '#F6F3EC'; ctx.textAlign = 'right'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(`fish on · ${Math.round(F.fight.dist)} ft out`, SR.x + SR.w - pad, SR.y + 17);
  } else if (F.lureP) {
    const t = 1; const ly = DY(F.lureP.depth);
    ctx.fillStyle = LURE_COLOR[F.color] || '#F2A541'; ctx.strokeStyle = '#F6F3EC'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(ix + t * iw - 6, ly, 5, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#F6F3EC'; ctx.textAlign = 'right'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(`lure ${F.lureP.depth.toFixed(1)} ft · bottom ${prof[N].toFixed(0)} ft`, SR.x + SR.w - pad, SR.y + 17);
  } else {
    ctx.fillStyle = '#F6F3EC'; ctx.textAlign = 'right'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(`bottom ${prof[N].toFixed(0)} ft`, SR.x + SR.w - pad, SR.y + 17);
  }
}
const SONAR_T = [0.35, 0.60, 0.85];
let stationCache = { k: '', stations: [] };
function cachedStations(F, target, sc, prof, N) {
  const S = G.S, D = S.day;
  const pr = D.spots[F.spot] ? D.spots[F.spot].pressure : 0;
  const eg = !!(D.eagle && D.eagle.spot === F.spot);
  // cache key intentionally omits F.lure, F.color, and F.speed (lure-decoupled ambient sonar)
  const k = `${D.lake}|${F.spot}|${D.clock}|${pr.toFixed(2)}|${Math.round(target.x * 10)}|${Math.round(target.y * 10)}|${eg}|${!!S.profile.stocking}|${S.event && S.event.kind}`;
  if (stationCache.k !== k) {
    const spot = getLake(D.lake).spot(F.spot);
    const stations = SONAR_T.map((t) => {
      const sx = lerp(BOAT.x, target.x, t), sy = lerp(BOAT.y, target.y, t);
      const bottom = prof[Math.round(t * N)];
      const amb = ambientFishHere(spot, sx, sy);
      return { t, sx, sy, bottom, nearCover: amb.nearCover, rows: amb.rows };
    });
    stationCache = { k, stations };
  }
  return stationCache.stations;
}

export function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
export { hex };
