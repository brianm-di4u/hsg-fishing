// The fishing spot in 3D (metres, x right, y up, z toward the camera). Spot space (0–1, 0–1) is a 100 ft
// (30.48 m) square: x → X = (x − 0.5)·P, y → Z = (y − 1)·P, so the boat sits at the origin facing −Z.
// The scene is placed in the real lake, facing the nearest shore: the real terrain (USGS 3DEP) rises behind a
// procedural bank built from the sim's own shoreline curve, and the water reflects both.
/* global THREE */
import { GFX, ensureSkyIBL } from './gl.js';
import { lakeRes, terrainMaterial, seasonColors, applyLight } from './lake3d.js';
import { lightFor, makeSky, setC, LOOK } from './sky.js';
import { makeBoat, BOAT_LIVERY } from './models.js';
import { foliageMaterial, setCanopyMask, paintCanopyShadow, pineGeo, hardwoodGeo, cedarGeo, rockGeo, bushGeo, houseGeo, houseMaterial, makePrecip, scatter, boathouse, laydown, makeRod, makeLine, makeLure, makeSpray, makeCrownFans, makeSubmergedBubbles, precipSlant, fishGeo, fishMaterial, fishArchetype, shoreTextures, boxUV } from './props.js';
import { fishTexture } from './fishtex.js';
import { disposeTree, geoFromScene, GPU_STATS } from './util3d.js';
import { MODELS } from './modelpack.js';
import { PLATES } from '../art.js';
import { getLake, landcover } from '../lakes.js';
import { LAKES, LURES, SPECIES, REEL_CADENCE } from '../data.js';
import { sceneFor, ROD, BOAT, MAX_CAST_D, ringAt, sweetSpot } from '../fishing.js';
import { clamp, lerp, makeRng, hash32 } from '../util.js';

export const P = 30.48;
const toW = (x, y) => [(x - 0.5) * P, (y - 1) * P];
let S3 = null; let V = null; // current scene; scratch vectors (created once three.js has loaded)
const LURE_HEX = { 'green pumpkin': 0x5c6b2e, shad: 0xc3d3df, 'red craw': 0xb5452b, chartreuse: 0xd7e84a, 'black/blue': 0x1e2a5a, natural: 0xc88a6a };

// direction (lake radians, x east / y south) from a point to the nearest land, and the distance (lake units)
function facing(L, x, y) {
  let best = null;
  for (let a = 0; a < 360; a += 4) {
    const r = a * Math.PI / 180, dx = Math.cos(r), dy = Math.sin(r); let t = 0;
    while (t < 400 && L.water(x + dx * t, y + dy * t)) t += L.grid.cell * 0.5;
    if (!best || t < best.t) best = { t, ang: r };
  }
  return best;
}

function build(o) {
  V = V || { clear: new THREE.Color(), fog: new THREE.FogExp2(0, 1), c2: new THREE.Color(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3(), f: new THREE.Vector3(), ray: new THREE.Raycaster(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), v2: new THREE.Vector2(), jelly: [new THREE.Vector3(), new THREE.Vector3()], uwP: new THREE.Vector3(), uwQ: new THREE.Vector3() };
  const L = getLake(o.lakeId), spot = L.spot(o.spotId), sc = sceneFor(spot), def = LAKES[o.lakeId];
  const rng = makeRng(hash32(spot.id + '3d')); const r = () => rng.next();
  const high = GFX.tier === 'high';
  const scene = new THREE.Scene();
  if (high) {
    const env = ensureSkyIBL();
    if (env) { scene.environment = env; scene.environmentIntensity = 0.65; }
  }
  const aboveFog = new THREE.FogExp2(0x8899aa, LOOK.fog.spot);
  scene.fog = aboveFog;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 9000);
  const sky = makeSky(7000); scene.add(sky);
  const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x4a5a3a, 1.1), sun = new THREE.DirectionalLight(0xffffff, 2.2); scene.add(hemi, sun, sun.target);
  const season = seasonColors(o.month);
  // ---- where we are in the real lake ----
  const f = facing(L, spot.x, spot.y); const th = f.ang; const dirx = Math.cos(th), diry = Math.sin(th);
  const localShore = sc.shore ? (1 - sc.shoreY(0.5)) * P : 0;
  const shiftU = sc.shore ? Math.max(0, f.t - localShore / L.mPerUnit) : 0; // slide toward the real bank so it lines up
  const ox = spot.x + dirx * shiftU, oy = spot.y + diry * shiftU;
  const mpu = L.mPerUnit; const rotY = Math.PI / 2 + th;
  // world (X, Z) → lake (x, y): inverse of the terrain group's transform
  const cs = Math.cos(rotY), sn = Math.sin(rotY);
  const toLake = (X, Z) => { const dx = X * cs - Z * sn, dy = X * sn + Z * cs; return [ox + dx / mpu, oy + dy / mpu]; };
  const res = lakeRes(o.lakeId);
  const realH = (X, Z) => { if (!res) return 6; const [x, y] = toLake(X, Z); return res.heightAt(x, y); };
  let terrain = null;
  // Spot-centered forward-biased ±1.5 km DEM patch (128x96 high = 24.5K tris / 80x60 low = 9.6K tris per W3-S4-01 / CD-WF3-06)
  const segX = high ? 128 : 80, segZ = high ? 96 : 60;
  const patchX0 = -1500, patchX1 = 1500, patchZ0 = -2200, patchZ1 = 800;
  const holeX = ox / 1000, holeY = oy / 625, holeR = sc.shore ? 150 / (625 * mpu) : 0, holeW = 4;
  // Exact rendered DEM patch triangle height (matching spot-centered patch vertices + lake3d.js vertex hole smoothstep)
  const vtxDemH = (i, j) => {
    const X = lerp(patchX0, patchX1, clamp(i / segX, 0, 1));
    const Z = lerp(patchZ0, patchZ1, clamp(j / segZ, 0, 1));
    const [lx, ly] = toLake(X, Z);
    const u = clamp(lx / 1000, 0, 1), v = clamp(ly / 625, 0, 1);
    let h = res.heightAt(u * 1000, v * 625);
    if (holeR > 0) {
      const dd = Math.hypot((u - holeX) * (1000 / 625), v - holeY);
      const t = clamp((dd - holeR * 0.55) / (holeR - holeR * 0.55), 0, 1);
      h = lerp(Math.min(h, -holeW), h, t * t * (3 - 2 * t));
    }
    return h;
  };
  const renderedDemH = (X, Z) => {
    if (!res) return 6;
    const fx = clamp((X - patchX0) / (patchX1 - patchX0), 0, 1) * segX;
    const fz = clamp((Z - patchZ0) / (patchZ1 - patchZ0), 0, 1) * segZ;
    const i0 = Math.min(segX - 1, Math.floor(fx)), j0 = Math.min(segZ - 1, Math.floor(fz));
    const fu = fx - i0, fv = fz - j0;
    const h00 = vtxDemH(i0, j0), h10 = vtxDemH(i0 + 1, j0), h01 = vtxDemH(i0, j0 + 1), h11 = vtxDemH(i0 + 1, j0 + 1);
    if (fu + fv <= 1) return h00 + fu * (h10 - h00) + fv * (h01 - h00);
    return h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
  };
  const renderedDemCornersMin = (X, Z) => {
    if (!res) return 6;
    const fx = clamp((X - patchX0) / (patchX1 - patchX0), 0, 1) * segX;
    const fz = clamp((Z - patchZ0) / (patchZ1 - patchZ0), 0, 1) * segZ;
    const i0 = Math.min(segX - 1, Math.floor(fx)), j0 = Math.min(segZ - 1, Math.floor(fz));
    return Math.min(vtxDemH(i0, j0), vtxDemH(i0 + 1, j0), vtxDemH(i0, j0 + 1), vtxDemH(i0 + 1, j0 + 1));
  };
  const terrainPatch = { segX, segZ, tris: segX * segZ * 2, spanX: patchX1 - patchX0, spanZ: patchZ1 - patchZ0, forwardBiasZ: -(patchZ0 + patchZ1) / 2 };
  if (res) {
    const plane = new THREE.PlaneGeometry(1, 1, segX, segZ); plane.rotateX(-Math.PI / 2);
    const pos = plane.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const X = lerp(patchX0, patchX1, pos.getX(k) + 0.5);
      const Z = lerp(patchZ0, patchZ1, pos.getZ(k) + 0.5);
      const [lx, ly] = toLake(X, Z);
      pos.setXYZ(k, lx / 1000, 0, ly / 625);
    }
    pos.needsUpdate = true;
    const tmat = terrainMaterial(res, { worldW: 1000 * mpu, worldH: 625 * mpu, vScale: 1, detail: 1, sat: 1.05, winter: o.month === 12 || o.month <= 2 });
    setC(tmat.uniforms.cA.value, season.a); setC(tmat.uniforms.cB.value, season.b); setC(tmat.uniforms.cC.value, season.c); setC(tmat.uniforms.cPine.value, season.pine); tmat.uniforms.fleck.value = season.fleck;
    // sink the real terrain under the procedural bank (aspect-corrected uv radius)
    if (sc.shore) tmat.uniforms.hole.value.set(holeX, holeY, holeR, holeW);
    terrain = new THREE.Mesh(plane, tmat); terrain.scale.set(1000 * mpu, 1, 625 * mpu); terrain.position.set(-ox * mpu, 0, -oy * mpu); terrain.frustumCulled = false;
    const grp = new THREE.Group(); grp.rotation.y = rotY; grp.add(terrain); scene.add(grp);
  }
  // ---- bank and lake bed: one heightfield in local metres ----
  const shoreZ = (X) => { if (!sc.shore) return -1e4; const x01 = X / P + 0.5; const xc = clamp(x01, 0, 1); return (sc.shoreY(xc) - 1) * P - (x01 < 0 ? -x01 : x01 > 1 ? x01 - 1 : 0) * P * 0.15 * (sc.type === 'cove' ? -1 : 1); };
  const steep = { riprap: 0.62, tailrace: 0.62, point: 0.38, island: 0.36, docks: 0.22, cove: 0.17, flat: 0.12, grass: 0.12, creek: 0.14, ramp: 0.2 }[sc.type] ?? 0.25;
  const bedDepth = (X, Z) => { const x = X / P + 0.5, y = Z / P + 1; return sc.bottom(clamp(x, 0, 1), clamp(y, sc.shore ? -1 : 0, 1.05)) * 0.3048 + Math.max(0, Z) * 0.08 + Math.max(0, Math.abs(X) - P * 0.6) * 0.03; };
  const H = (X, Z) => {
    const sz = shoreZ(X), back = sz - Z; // metres behind the waterline (negative = in the water)
    if (back <= 0) return -Math.min(bedDepth(X, Z), sc.shore ? 0.25 - back * steep * 1.4 + 0.2 : 99);
    // Keep riprap/tailrace shoreline as a low rocky apron so pulled-back scenic dams frame >= 25% open sky cleanly
    if (sc.type === 'riprap' || sc.type === 'tailrace') return 0.25 + Math.min(2.2, Math.pow(back, 0.72) * 0.28);
    const rise = 0.25 + Math.pow(back, 0.85) * steep;
    const target = Math.max(2.5, realH(X, Z)); const k = clamp((back - 40) / 70, 0, 1);
    return lerp(Math.min(rise, target + 3), target, k * k);
  };
  const GX = high ? 120 : 70, GZ = high ? 90 : 52, X0 = -150, X1 = 150, Z0 = sc.shore ? -150 : -60, Z1 = 14;
  const bg = new THREE.PlaneGeometry(1, 1, GX, GZ); bg.rotateX(-Math.PI / 2);
  { const p = bg.attributes.position; for (let i = 0; i < p.count; i++) { const X = lerp(X0, X1, p.getX(i) + 0.5), Z = lerp(Z0, Z1, p.getZ(i) + 0.5); p.setXYZ(i, X, H(X, Z), Z); } bg.computeVertexNormals(); }
  const bankMat = new THREE.ShaderMaterial({
    uniforms: { ...terrainUniforms(), cA: { value: new THREE.Color() }, cB: { value: new THREE.Color() }, rockK: { value: sc.type === 'riprap' || sc.type === 'tailrace' ? 1.6 : sc.type === 'point' || sc.type === 'island' ? 0.55 : 0.15 },
      lightPool: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) },
      poolCol: { value: new THREE.Color().setRGB(...LOOK.twilight.lampCol, THREE.SRGBColorSpace) }, poolI: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 sunDir, sunCol, ambCol, fogCol, cA, cB, poolCol; uniform float sunI, ambI, fogD, rockK, poolI; uniform vec4 lightPool[4]; uniform sampler2D shadowTex; varying vec3 vN; varying vec3 vW;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
      vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
      void main(){ vec3 N = normalize(vN); float y = vW.y;
        float n = n2(vW.xz * 0.35) * 0.6 + n2(vW.xz * 1.7) * 0.4;
        vec3 ground = mix(cA, cB, n) * (0.7 + 0.3 * n2(vW.xz * 4.0));                       // leaf litter and grass
        vec3 clay = lin(mix(vec3(0.46, 0.33, 0.24), vec3(0.58, 0.44, 0.32), n));               // red Ouachita clay
        vec3 rock = lin(mix(vec3(0.40, 0.39, 0.37), vec3(0.54, 0.52, 0.49), n2(vW.xz * 2.3))); // warm mid-value shale & novaculite (W2-S1-04)
        vec3 col = mix(ground, clay, smoothstep(0.9, 0.2, y));
        col = mix(col, rock, clamp(rockK * smoothstep(3.5, 0.0, y) + smoothstep(0.55, 0.8, 1.0 - N.y), 0.0, 1.0));
        if (y < 0.0) col = lin(mix(vec3(0.52, 0.45, 0.34), vec3(0.30, 0.30, 0.26), clamp(-y / 5.0, 0.0, 1.0))) * (0.8 + 0.4 * n);
        col *= mix(0.55, 1.0, smoothstep(-0.05, 0.25, y)); // wet band at the waterline
        float dif = max(dot(N, normalize(sunDir)), 0.0);
        // canopy shade: crowns sit ~9 m up, so their shadow falls away from the sun
        vec3 L = normalize(sunDir); vec2 off = L.xz / max(L.y, 0.25) * 9.0;
        vec2 su = vec2((vW.x + off.x + 150.0) / 300.0, (vW.z + off.y + 170.0) / 190.0);
        float shade = texture2D(shadowTex, clamp(su, 0.0, 1.0)).r * step(0.0, y);
        float ao = texture2D(shadowTex, clamp(vec2((vW.x + 150.0) / 300.0, (vW.z + 170.0) / 190.0), 0.0, 1.0)).r * step(0.0, y);
        vec3 lit = col * (sunCol * min(sunI, 1.6) * 0.55 * dif * (1.0 - shade * 0.85) + ambCol * ambI * (0.55 + 0.45 * N.y) * (1.0 - ao * 0.35));
        if (poolI > 0.001) {
          vec3 poolAdd = vec3(0.0);
          for (int i = 0; i < 4; i++) {
            vec4 lp = lightPool[i];
            if (lp.w <= 0.0) continue;
            vec3 toL = lp.xyz - vW;
            float d = length(toL);
            float att = pow(clamp(1.0 - d / lp.w, 0.0, 1.0), 1.8);
            float ndl = 0.35 + 0.65 * max(dot(N, normalize(toL)), 0.0);
            poolAdd += poolCol * att * ndl;
          }
          lit += col * poolAdd * poolI * 1.15;
        }
        float f = 1.0 - exp(-length(vW - cameraPosition) * fogD);
        gl_FragColor = vec4(mix(lit, fogCol, f), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  setC(bankMat.uniforms.cA.value, [season.a[0] * 0.62, season.a[1] * 0.6, season.a[2] * 0.5]); setC(bankMat.uniforms.cB.value, [0.30, 0.24, 0.16]);
  const bank = new THREE.Mesh(bg, bankMat); scene.add(bank);
  // ---- vegetation ----
  const fol = foliageMaterial(); const pines = [], hards = [], cedars = [], rocks = [], bushes = [];
  const pineCol = () => new THREE.Color().setRGB(0.95 + r() * 0.25, 1.0 + r() * 0.25, 0.9 + r() * 0.2, THREE.SRGBColorSpace);
  const autumn = season.fleck > 0.3, winter = o.month === 12 || o.month <= 2;
  const hardCol = () => { const c = new THREE.Color(); const base = winter ? [0.42, 0.36, 0.30] : autumn ? [[0.78, 0.42, 0.12], [0.85, 0.62, 0.18], [0.55, 0.30, 0.14], [0.36, 0.44, 0.18]][Math.floor(r() * 4)] : o.month <= 4 ? [0.42, 0.58, 0.22] : [0.26, 0.42, 0.17]; c.setRGB(base[0] * (0.85 + r() * 0.3), base[1] * (0.85 + r() * 0.3), base[2] * (0.85 + r() * 0.3), THREE.SRGBColorSpace); return c; };
  if (sc.shore) {
    const n = high ? 520 : 240;
    for (let i = 0; i < n; i++) {
      const X = rnd(r, X0 + 5, X1 - 5), Z = rnd(r, Z0 + 5, 0); const back = shoreZ(X) - Z; if (back < 6 + r() * 6) continue;
      if ((sc.type === 'riprap' || sc.type === 'tailrace') && back < 130) continue; // the dam face, not forest
      const y = H(X, Z);
      const it = { x: X, y: y - 1.0, z: Z, s: 0.8 + r() * 0.6, sx: 0.85 + r() * 0.30, sy: 0.88 + r() * 0.26, sz: 0.85 + r() * 0.30, rx: (r() - 0.5) * 0.11, ry: r() * 6.28, rz: (r() - 0.5) * 0.11 };
      const pick = r() * (winter ? 0.75 : 1); if (pick < 0.5) pines.push({ ...it, c: pineCol() }); else if (pick < 0.9) hards.push({ ...it, c: hardCol() }); else cedars.push({ ...it, y: y - 0.5, s: it.s * 0.8, c: pineCol() });
    }
    // understory along the bank: dogwood, sumac and young pines (3 asymmetric organic shrub variants with anisotropic scale & lean)
    for (let i = 0; i < (sc.type === 'riprap' || sc.type === 'tailrace' ? 0 : high ? 260 : 120); i++) { const X = rnd(r, -120, 120); const back = 1.2 + Math.pow(r(), 1.5) * 14; const Z = shoreZ(X) - back; bushes.push({ x: X, y: H(X, Z) - 0.1, z: Z, s: 0.5 + r() * 0.7, sx: 0.82 + r() * 0.36, sy: 0.7 + r() * 0.5, sz: 0.82 + r() * 0.36, rx: (r() - 0.5) * 0.11, ry: r() * 6.28, rz: (r() - 0.5) * 0.11, c: o.month <= 4 && o.month >= 3 && back > 6 && r() < 0.2 ? new THREE.Color().setRGB(0.80, 0.72, 0.76, THREE.SRGBColorSpace) : hardCol() }); }
    // rocks along the waterline: dense riprap on dams, scattered elsewhere
    // CD-WF3-05 + W2-S1-04: rock.glb bakes ~0.556 sRGB vertex colors, so LOOK.riprap.rockInst (0.68-0.84 sRGB) tints land
    // final boulders squarely in WF-2's 0.38-0.54 sRGB mid-value band (<= 18% value delta vs bankMat rock 0.40-0.54 sRGB).
    const hasGlbRocks = !!(MODELS.rocks && MODELS.rocks.length);
    const ri = hasGlbRocks ? LOOK.riprap.rockInst : LOOK.riprap.rockInstFallback;
    const nr = sc.type === 'riprap' || sc.type === 'tailrace' ? (high ? 420 : 220) : sc.type === 'point' || sc.type === 'island' ? 120 : 40;
    for (let i = 0; i < nr; i++) {
      const X = rnd(r, -80, 80); const back = rnd(r, -1.5, sc.type === 'riprap' || sc.type === 'tailrace' ? 9 : 3); const Z = shoreZ(X) - back; const y = H(X, Z);
      const g = ri[0] + r() * (ri[1] - ri[0]);
      const w = r() * 0.032;
      rocks.push({ x: X, y: y + 0.05, z: Z, s: 0.35 + r() * 0.6, sx: 0.82 + r() * 0.36, sy: 0.76 + r() * 0.34, sz: 0.82 + r() * 0.36, ry: r() * 6, rx: r(), rz: (r() - 0.5) * 0.4, c: new THREE.Color().setRGB(clamp(g + w, 0, 1), clamp(g, 0, 1), clamp(g - w * 0.5, 0, 1), THREE.SRGBColorSpace), _g: g });
    }
  }
  const hasGlbRocks = !!(MODELS.rocks && MODELS.rocks.length);
  const rockVtxMean = hasGlbRocks ? LOOK.riprap.rockVtxMean : 1.0;
  let rockInstMin = 1, rockInstMax = 0;
  for (const rk of rocks) { if (rk._g < rockInstMin) rockInstMin = rk._g; if (rk._g > rockInstMax) rockInstMax = rk._g; }
  const riprapInfo = {
    hasGlbRocks,
    rockCount: rocks.length,
    instanceRangeSrgb: rocks.length ? [Math.round(rockInstMin * 1000) / 1000, Math.round(rockInstMax * 1000) / 1000] : null,
    finalRangeSrgb: rocks.length ? [Math.round(rockInstMin * rockVtxMean * 1000) / 1000, Math.round(rockInstMax * rockVtxMean * 1000) / 1000] : null,
    bankRockRangeSrgb: LOOK.riprap.bankRock.slice(),
    damRiprapStrokeAlpha: null,
  };
  // trees (and, on developed land, houses) on the real terrain in front, out to ~800 m, by NLCD land cover
  const lcData = landcover(o.lakeId), lcG = L.geo && L.geo.landcover; const houses = [];
  const lcAt = (lx, ly) => (lcData && lcG ? lcData[Math.min(lcG.h - 1, Math.max(0, Math.floor(ly / 625 * lcG.h))) * lcG.w + Math.min(lcG.w - 1, Math.max(0, Math.floor(lx / 1000 * lcG.w)))] : 2);
  const groundingInfo = { demTrees: 0, demHouses: 0, maxTreeFloat: -99, maxHouseFloat: -99, houseSkirtMinY: -4.0 };
  if (res) {
    const n = high ? 900 : 300;
    for (let i = 0; i < n; i++) {
      const a = (r() - 0.5) * 2.4, d = 60 + Math.pow(r(), 0.7) * 760; const X = Math.sin(a) * d, Z = -Math.cos(a) * d; const [lx, ly] = toLake(X, Z);
      if (L.water(lx, ly)) continue;
      if (sc.shore) {
        if (Math.abs(X) < 150 && Z > -150) continue; // covered by local procedural bank
        const dd = Math.hypot((lx / 1000 - holeX) * (1000 / 625), ly / 625 - holeY);
        if (dd < holeR * 1.05) continue; // exclude the hole-sunk collar
      }
      const meshY = renderedDemH(X, Z);
      if (meshY < 1.8) continue;
      if ((sc.type === 'riprap' || sc.type === 'tailrace') && Math.abs(X) < 160 && Z > shoreZ(0) - 140) continue;
      const lc = lcAt(lx, ly);
      if (lc === 3 || lc === 4 || lc === 8) continue;                                   // pasture, grass, bare ground
      if (lc >= 5 && lc <= 7) {
        if (r() < (lc === 5 ? 0.25 : 0.6) && renderedDemCornersMin(X, Z) >= 0.5) {
          const hy = meshY - 0.3;
          houses.push({ x: X, y: hy, z: Z, s: 0.8 + r() * 0.5, ry: rnd(r, -0.4, 0.4) + Math.atan2(X, -Z), c: new THREE.Color().setRGB(...[[0.86, 0.84, 0.78], [0.72, 0.66, 0.55], [0.55, 0.62, 0.68], [0.80, 0.74, 0.62]][Math.floor(r() * 4)], THREE.SRGBColorSpace) });
          groundingInfo.demHouses++;
          if (hy - meshY > groundingInfo.maxHouseFloat) groundingInfo.maxHouseFloat = hy - meshY;
        }
        if (r() < 0.6) continue;
      }
      const ty = meshY - 1.8; // embed DEM tree trunks -1.8 m into actual rendered terrain surface
      const it = { x: X, y: ty, z: Z, s: 1.1 + r() * 0.8, sx: 0.86 + r() * 0.28, sy: 0.88 + r() * 0.26, sz: 0.86 + r() * 0.28, rx: (r() - 0.5) * 0.11, ry: r() * 6.28, rz: (r() - 0.5) * 0.11 };
      groundingInfo.demTrees++;
      if (ty - meshY > groundingInfo.maxTreeFloat) groundingInfo.maxTreeFloat = ty - meshY;
      if (r() < 0.55) pines.push({ ...it, c: pineCol() }); else hards.push({ ...it, c: hardCol() });
    }
  }
  // canopy shadow map: tree crowns painted top-down (X −150…150, Z −170…20); the bank shader offsets it by the sun
  // (one O(N) pass per list, W3-S4-04: pines 2.4 m crowns, hardwoods and cedars 3.4 m, then bushes)
  const shCv = document.createElement('canvas'); shCv.width = 512; shCv.height = 320; const shx = shCv.getContext('2d');
  const shT0 = performance.now();
  const canopyShadow = paintCanopyShadow(shx, pines, hards, cedars, bushes);
  canopyShadow.bakeMs = Math.round((performance.now() - shT0) * 100) / 100;
  canopyShadow.trees = pines.length + hards.length + cedars.length;
  const shTex = new THREE.CanvasTexture(shCv); shTex.userData.own = true;
  bankMat.uniforms.shadowTex = { value: shTex };
  // Partition vegetation into nearTrees (<= 180 m, reflected) vs farTrees (> 180 m, excluded from planar reflections per W3-S4-01)
  const trees = new THREE.Group(); trees.name = 'trees';
  const nearTrees = new THREE.Group(); nearTrees.name = 'nearTrees';
  const farTrees = new THREE.Group(); farTrees.name = 'farTrees';
  const NEAR_R2 = 180 * 180;
  let nearTreeCount = 0, farTreeCount = 0;
  const addSplit = (geo, mat, list) => {
    const near = [], far = [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it.x * it.x + it.z * it.z <= NEAR_R2) near.push(it);
      else far.push(it);
    }
    if (near.length) { nearTrees.add(scatter(geo, mat, near)); nearTreeCount += near.length; }
    if (far.length) { farTrees.add(scatter(geo, mat, far)); farTreeCount += far.length; }
  };
  // Blender trees are modelled at full height (pine 18 m, oak 14 m); the stand-ins are smaller, so scale to match
  const pg = MODELS.pine || pineGeo(), hg = (winter && MODELS.oak_bare) || MODELS.oak || hardwoodGeo(), cg = MODELS.cedar || cedarGeo();
  const ks = MODELS.pine ? 0.62 : 1;
  if (pines.length) addSplit(pg, fol, ks === 1 ? pines : pines.map((t) => ({ ...t, s: t.s * ks })));
  if (hards.length) addSplit(hg, fol, MODELS.oak ? hards.map((t) => ({ ...t, s: t.s * 0.62 })) : hards);
  if (cedars.length) addSplit(cg, fol, cedars);
  let bushInfo = null;
  if (bushes.length) {
    const bGeos = [bushGeo(0), bushGeo(1), bushGeo(2)];
    let maxTris = 0, minCv = 99;
    bGeos.forEach((bg2, vi) => {
      const bp = bg2.attributes.position;
      let sumR = 0, sumR2 = 0;
      for (let i = 0; i < bp.count; i++) {
        const rr = Math.hypot(bp.getX(i), bp.getY(i) - 0.45, bp.getZ(i));
        sumR += rr; sumR2 += rr * rr;
      }
      const meanR = sumR / Math.max(1, bp.count);
      const stdR = Math.sqrt(Math.max(0, sumR2 / Math.max(1, bp.count) - meanR * meanR));
      const cv = stdR / Math.max(1e-4, meanR);
      const tris = Math.round((bg2.index ? bg2.index.count : bp.count) / 3);
      if (tris > maxTris) maxTris = tris;
      if (cv < minCv) minCv = cv;
      const slice = bushes.filter((_, k) => k % 3 === vi);
      if (slice.length) { nearTrees.add(scatter(bg2, fol, slice)); nearTreeCount += slice.length; }
      else bg2.dispose();
    });
    bushInfo = { variants: 3, tris: maxTris, radialCv: Math.round(minCv * 1000) / 1000, count: bushes.length };
  }
  const hGeos = [houseGeo(0), houseGeo(1), houseGeo(2)];
  let houseWorstMinY = -99, houseMaxTris = 0;
  const houseMat = houses.length ? houseMaterial() : null;
  hGeos.forEach((hg2, vi) => {
    hg2.computeBoundingBox();
    const minY = hg2.boundingBox ? hg2.boundingBox.min.y : 0;
    if (minY > houseWorstMinY) houseWorstMinY = minY;
    const tris = Math.round((hg2.index ? hg2.index.count : hg2.attributes.position.count) / 3);
    if (tris > houseMaxTris) houseMaxTris = tris;
    const slice = houses.filter((_, k) => k % 3 === vi);
    if (slice.length) addSplit(hg2, houseMat, slice);
    else hg2.dispose();
  });
  groundingInfo.houseSkirtMinY = Math.round(houseWorstMinY * 100) / 100;
  groundingInfo.houseVariants = 3;
  groundingInfo.houseMaxTris = houseMaxTris;
  groundingInfo.houseDetails = hGeos[0].userData.houseDetails || null;
  if (rocks.length) { const rg = MODELS.rocks && MODELS.rocks.length ? MODELS.rocks : [rockGeo(3)]; const rm = new THREE.MeshLambertMaterial({ vertexColors: true }); rm.userData.riprapRock = true; rg.forEach((g, i) => nearTrees.add(scatter(g, rm, rocks.filter((_, k) => k % rg.length === i)))); }
  trees.add(nearTrees, farTrees);
  scene.add(trees);
  // ---- cover from the sim's scene (partitioned into live coverAbove & coverSubmerged groups per W3-P-N02) ----
  const rawAbove = new THREE.Group();
  const rawSubmerged = new THREE.Group();
  const bark = new THREE.MeshLambertMaterial({ color: 0x5b4632 });
  let brushCedarG = null, brushMat = null, brushTipMat = null, brushTwigG = null, brushCedarGeosBuilt = 0;
  const lampAnchors = [], poolAnchors = [], pointAnchors = [], duskMats = [], dockEaves = [];
  const coverInfo = { docks: [], flankingWidths: [], laydowns: [], brushes: [], brushCedarGeosBuilt: 0 };
  for (const k of sc.cover) {
    if (k.k === 'dock') {
      const [X] = toW(k.x, 0);
      const zOuter = (k.y1 - 1) * P;
      const z0 = Math.min(shoreZ(X) - 0.6, zOuter - 6);
      const bhLen = zOuter - z0;
      const bhW = k.w * P;
      const bh = boathouse(bhLen, bhW, r); bh.position.set(X, 0, z0); rawAbove.add(bh);
      coverInfo.docks.push({ x: X, w3d: bhW, wSim: k.w * P, zOuter3d: z0 + bhLen, zOuterSim: zOuter, touchpoints: bh.userData.touchpoints || null });
      if (sc.type !== 'ramp') {
        const eave = { x: X, y: 3.15, z: z0 + bhLen - 0.15, sz: 1.45, playable: true };
        lampAnchors.push(eave); dockEaves.push(eave);
      }
    }
    else if (k.k === 'laydown') {
      const X = (k.x - 0.5) * P, Z = shoreZ(X), lenM = k.len * P;
      const ld = laydown(lenM, r);
      ld.position.set(X, 0.24, Z);
      ld.rotation.y = Math.PI / 2 - k.ang;
      ld.rotation.x = 0.06;
      rawSubmerged.add(ld);
      ld.updateMatrixWorld(true);
      const tip3 = new THREE.Vector3(0, 0, lenM).applyMatrix4(ld.matrixWorld);
      const simTipX = X + Math.cos(k.ang) * lenM, simTipZ = Z + Math.sin(k.ang) * lenM;
      coverInfo.laydowns.push({
        start3d: [X, Z], tip3d: [tip3.x, tip3.y, tip3.z],
        startSim: [X, Z], tipSim: [simTipX, simTipZ],
        tipErrM: Math.hypot(tip3.x - simTipX, tip3.z - simTipZ),
        pitchRad: ld.rotation.x,
      });
    }
    else if (k.k === 'stump') { const [X, Z] = toW(k.x, k.y); const d = bedDepth(X, Z); const s = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, d + 0.35, 7), bark); s.position.set(X, -d + (d + 0.35) / 2, Z); rawSubmerged.add(s); }
    else if (k.k === 'brush') {
      const [X, Z] = toW(k.x, k.y); const d = bedDepth(X, Z); const pile = new THREE.Group(); const ks = clamp((d - 1) / 3.2, 0.15, 1);
      if (!brushCedarG) {
        brushCedarG = cedarGeo(); brushCedarGeosBuilt++;
        brushMat = new THREE.MeshLambertMaterial({ color: 0x7a6e58 });
        brushTipMat = new THREE.MeshLambertMaterial({ color: 0x7d7364 });
        brushTwigG = new THREE.CylinderGeometry(0.014, 0.03, 0.52, 4);
      }
      for (let i = 0; i < 9; i++) { const c = new THREE.Mesh(brushCedarG, brushMat); c.scale.setScalar((0.4 + r() * 0.35) * ks); c.rotation.set(rnd(r, 1.2, 1.9), r() * 6.28, rnd(r, -0.4, 0.4)); c.position.set(rnd(r, -2, 2), 0.4, rnd(r, -2, 2)); pile.add(c); }
      // 3 emergent weathered cedar tips (0.15..0.35 m grazing/above y=0) telegraphing submerged brush snags
      const nTips = 3; let maxTipY = -99;
      for (let i = 0; i < nTips; i++) {
        const topY = 0.17 + r() * 0.16;
        const baseD = Math.min(d, 2.5);
        const h = baseD + topY;
        const ang = (i / nTips) * Math.PI * 2 + r() * 0.7;
        const rad = (0.14 + r() * 0.24) * k.r * P;
        const tx = Math.cos(ang) * rad, tz = Math.sin(ang) * rad;
        const lean = 0.12 + r() * 0.14;
        const cy = d + topY - (h * 0.5) * Math.cos(lean);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.072, h, 5), brushTipMat);
        stem.position.set(tx, cy, tz);
        stem.rotation.set(Math.sin(ang) * lean, ang, -Math.cos(ang) * lean);
        pile.add(stem);
        const twig = new THREE.Mesh(brushTwigG, brushTipMat);
        twig.position.set(tx + Math.cos(ang + 1.1) * 0.16, d + topY - 0.14, tz + Math.sin(ang + 1.1) * 0.16);
        twig.rotation.set(0.55, ang + 1.1, 0.65);
        pile.add(twig);
        if (topY > maxTipY) maxTipY = topY;
      }
      pile.position.set(X, -d, Z); rawSubmerged.add(pile);
      coverInfo.brushes.push({ x: X, z: Z, r: k.r * P, emergentTips: nTips, maxTipY, bedHaloPeak: 0 });
    }
    else if (k.k === 'grass') { const [X, Z] = toW(k.x, k.y); const items = []; const R = k.r * P; for (let i = 0; i < (high ? 160 : 80); i++) { const a = r() * 6.28, rr = Math.sqrt(r()) * R; const x = X + Math.cos(a) * rr, z = Z + Math.sin(a) * rr * 0.8; const d = bedDepth(x, z); items.push({ x, y: -d, z, s: 1, sy: d * (0.75 + r() * 0.3), ry: r() * 6, c: new THREE.Color(0.25 + r() * 0.1, 0.42 + r() * 0.12, 0.18) }); } const blade = setCanopyMask(new THREE.CylinderGeometry(0.02, 0.06, 1, 4).translate(0, 0.5, 0), 1); rawSubmerged.add(scatter(blade, fol, items)); }
  }
  let damInfo = null;
  if (sc.type === 'tailrace' || sc.type === 'riprap') {
    const damOut = { lampAnchors, poolAnchors, pointAnchors, duskMats, info: null };
    rawAbove.add(damFace(o.lakeId, sc, shoreZ, damOut));
    damInfo = damOut.info;
    if (damOut.riprapStrokeAlpha != null) riprapInfo.damRiprapStrokeAlpha = damOut.riprapStrokeAlpha;
  }
  if (sc.type === 'docks') {
    // a developed shore: textured form-board concrete seawall and covered slips beyond the fishing water (unified 11-14.5 ft single-slip width)
    const wallMat = new THREE.MeshLambertMaterial({ color: 0xc8c2b6 });
    const wallGeo = boxUV(new THREE.BoxGeometry(4.1, 1.6, 0.5), 4.1, 1.6, 0.5, 2.2, 1.6, true);
    for (let X = -140; X < 140; X += 4) { const z = shoreZ(X); const seg = new THREE.Mesh(wallGeo, wallMat); seg.position.set(X + 2, 0.35, z - 0.2); seg.rotation.y = -Math.atan2(shoreZ(X + 4) - z, 4); seg.userData.texBucket = 'concrete'; rawAbove.add(seg); }
    for (const X of [-70, -52, -36, 34, 50, 68, 90, -95]) {
      const bhLen = 9 + r() * 4, bhW = 3.35 + r() * 1.05, bx = X + rnd(r, -3, 3), bz = shoreZ(X) - 0.6;
      const bh = boathouse(bhLen, bhW, r); bh.position.set(bx, 0, bz); rawAbove.add(bh);
      coverInfo.flankingWidths.push(bhW);
      const eave = { x: bx, y: 3.15, z: bz + bhLen - 0.15, sz: 1.25, playable: false };
      lampAnchors.push(eave); dockEaves.push(eave);
    }
    const nearDocks = dockEaves.slice().sort((a, b) => (a.playable === b.playable ? Math.abs(a.x) - Math.abs(b.x) : a.playable ? -1 : 1));
    for (const d of nearDocks.slice(0, 4)) poolAnchors.push([d.x, d.y, d.z, 14]);
    for (const d of nearDocks.slice(0, 2)) pointAnchors.push({ x: d.x, y: 2.85, z: d.z + 0.7, dist: 24, decay: 1.5, peak: 16 });
  }
  // Regional landmarks (W3-S3-03 / CD-WF0-04): organic faceted pale novaculite chert outcrops (#EDEAE2 with warm underside AO) on rocky points & islands (merged into static cover vertex bucket, 0 extra draw calls)
  const landmarksInfo = { islandMarker: null, novaculiteCount: 0, garvanLightsPresent: false, garvanLightsCount: 0 };
  if (sc.type === 'point' || sc.type === 'island') {
    const novaHexes = [0xedeae2, 0xe0dbd0, 0xd4cec0];
    const novaGeos = [17, 29, 43].map((seed, gi) => {
      const g = rockGeo(seed);
      const p = g.attributes.position, c = g.attributes.color;
      const base = new THREE.Color(novaHexes[gi]);
      for (let k = 0; k < p.count; k++) {
        const ao = clamp(0.62 + 0.38 * ((p.getY(k) + 0.85) / 1.7), 0.55, 1.0);
        c.setXYZ(k, base.r * ao, base.g * ao, base.b * ao);
      }
      return g;
    });
    const novaMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const nOutcrops = 9;
    for (let i = 0; i < nOutcrops; i++) {
      const X = -20 + (i / (nOutcrops - 1)) * 40 + rnd(r, -2.0, 2.0);
      const back = 0.8 + (i % 3) * 2.0 + r() * 1.3;
      const Z = shoreZ(X) - back;
      const y = H(X, Z);
      const sx = 1.05 + r() * 0.85, sy = 0.65 + r() * 0.45, sz = 0.75 + r() * 0.55;
      const slab = new THREE.Mesh(novaGeos[i % novaGeos.length], novaMat);
      slab.scale.set(sx, sy, sz);
      slab.position.set(X, y + sy * 0.24 - 0.16, Z);
      slab.rotation.set(0.16 + r() * 0.22, rnd(r, -0.7, 0.7), (r() - 0.5) * 0.24);
      rawAbove.add(slab);
      landmarksInfo.novaculiteCount++;
    }
  }
  coverInfo.brushCedarGeosBuilt = brushCedarGeosBuilt;
  // merge static cover by material bucket (1 vertex-colored + up to 4 shared RepeatWrapping textured buckets => <= 4 static cover draw calls per CD-WF3-02).
  const coverBatches = { drawCalls: 0, buckets: [], sharedTextures: 0, unmergedTextured: 0, macroVariation: false };
  const cover = new THREE.Group(); cover.name = 'cover';
  const coverAbove = new THREE.Group(); coverAbove.name = 'coverAbove';
  const coverSubmerged = new THREE.Group(); coverSubmerged.name = 'coverSubmerged';
  {
    const stex = shoreTextures();
    const isDamSpot = sc.type === 'tailrace' || sc.type === 'riprap';
    const mergePart = (raw, dst, isAbove) => {
      const keep = [];
      raw.traverse((obj) => { if (obj.isMesh && obj.material && obj.material.map) keep.push(obj); if (obj.isInstancedMesh) keep.push(obj); });
      keep.forEach((obj) => { obj.updateMatrixWorld(true); const m = obj.matrixWorld.clone(); obj.parent.remove(obj); m.decompose(obj.position, obj.quaternion, obj.scale); });
      coverBatches.unmergedTextured += keep.filter((obj) => !obj.isInstancedMesh).length;
      const merged = geoFromScene(raw, (obj) => !obj.isInstancedMesh && !obj.userData.texBucket);
      if (merged) {
        const mMat = new THREE.MeshLambertMaterial({ vertexColors: true });
        dst.add(new THREE.Mesh(merged, mMat));
        coverBatches.drawCalls++;
        coverBatches.buckets.push('vertex');
        if (isAbove && sc.type === 'docks') duskMats.push({ mat: mMat, high: 0.03, low: 0.09 });
      }
      for (const bName of ['cedar', 'roof', 'concrete', 'riprap']) {
        const gB = geoFromScene(raw, (obj) => !obj.isInstancedMesh && obj.userData.texBucket === bName);
        if (!gB) continue;
        const tex = stex[bName];
        const bMat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true });
        if (bName === 'riprap') {
          bMat.userData.macroVariation = true;
          coverBatches.macroVariation = true;
          bMat.onBeforeCompile = (sh) => {
            sh.vertexShader = 'varying vec3 vRipW;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRipW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
            sh.fragmentShader = 'varying vec3 vRipW;\nfloat rh2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }\nfloat rn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(rh2(i),rh2(i+vec2(1,0)),f.x), mix(rh2(i+vec2(0,1)),rh2(i+vec2(1,1)),f.x), f.y); }\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
              float ripMac = rn2(vRipW.xz * 0.045) * 0.65 + rn2(vRipW.xz * 0.13 + 7.1) * 0.35;
              diffuseColor.rgb *= mix(0.84, 1.14, ripMac);`);
          };
        }
        dst.add(new THREE.Mesh(gB, bMat));
        coverBatches.drawCalls++;
        coverBatches.buckets.push(bName);
        if (tex && tex.userData && tex.userData.shared === true && !tex.userData.own) coverBatches.sharedTextures++;
        if (isAbove && sc.type === 'docks') duskMats.push({ mat: bMat, high: 0.03, low: 0.09 });
        if (isAbove && isDamSpot && bName === 'concrete') duskMats.push({ mat: bMat, high: 0.05, low: 0.10 });
      }
      keep.forEach((obj) => dst.add(obj));
      disposeTree(raw);
    };
    mergePart(rawAbove, coverAbove, true);
    mergePart(rawSubmerged, coverSubmerged, false);
    cover.add(coverAbove, coverSubmerged);
    scene.add(cover);
  }
  bark.dispose();
  // Numbered white-diamond Lake Ouachita Island Marker post (28-36) on o-p28..o-p36 (W3-S3-03)
  let islandMarkerObj = null;
  if (spot && spot.marker != null) {
    const mx = (spot.marker % 2 ? -1 : 1) * 9.5, mz = -27.5;
    islandMarkerObj = makeIslandMarker(spot.marker, Math.min(8, bedDepth(mx, mz)));
    islandMarkerObj.position.set(mx, 0, mz);
    islandMarkerObj.rotation.y = spot.marker % 2 ? 0.28 : -0.28;
    coverAbove.add(islandMarkerObj);
    landmarksInfo.islandMarker = spot.marker;
  }
  // Nov-Dec Garvan Woodland Gardens Holiday Lights peninsula glow on h-garvan at dusk (0 PointLights, 0 textures; W3-S3-03 / CD-WF0-04 / CD-WF3-03)
  let garvanLights = null;
  if (spot && spot.id === 'h-garvan' && (o.month === 11 || o.month === 12)) {
    garvanLights = makeGarvanLights(shoreZ, H, r);
    scene.add(garvanLights);
    landmarksInfo.garvanLightsPresent = true;
    landmarksInfo.garvanLightsCount = garvanLights.userData.count || 0;
  }
  // warm 2800K practical dusk floodlights on reachable dams and boathouses (<= 2 PointLights on high tier, 0 on low tier)
  const lamps = lampAnchors.length ? makeLamps(lampAnchors) : null;
  if (lamps) scene.add(lamps);
  const pointLights = high ? pointAnchors.slice(0, 2).map((p) => {
    const pl = new THREE.PointLight(LOOK.twilight.lampHex, 0, p.dist, p.decay);
    pl.position.set(p.x, p.y, p.z); pl.visible = false; pl.userData.peak = p.peak;
    scene.add(pl); return pl;
  }) : [];
  const poolCount = Math.min(4, poolAnchors.length);
  for (let i = 0; i < poolCount; i++) bankMat.uniforms.lightPool.value[i].set(...poolAnchors[i]);
  // ---- boat, rod, line, lure, 3-Read Aquatic VFX pools (W4-S3-01 / CD-WF4-05) ----
  const boat = makeBoat({ paint: 0x1f3f8a, trim: 0xe8e6df }); boat.rotation.y = Math.PI / 2; boat.position.set(0.15, 0, 2.2); scene.add(boat);
  const rod = makeRod(); scene.add(rod);
  const line = makeLine(40); scene.add(line);
  const spray = makeSpray(high ? 320 : 180); scene.add(spray);
  const crowns = makeCrownFans(high ? 32 : 20); scene.add(crowns);
  const bubbles = makeSubmergedBubbles(high ? 16 : 10); scene.add(bubbles);
  // rain/snow streaks are built on the first wet or snowy frame (renderSpot3D), so clear-sky spots allocate none (W4-S3-04)
  const precip = null, precipN = high ? 1800 : 900;
  const lures = {}; const lureFor = (type, color) => { const k = type + '|' + color; if (!lures[k]) { lures[k] = makeLure(type, LURE_HEX[color] || 0xf2a541); scene.add(lures[k]); } return lures[k]; };
  // aim ring on the water + subtle dashed 95 ft max-range arc
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), new THREE.MeshBasicMaterial({ color: 0xf6f3ec, transparent: true, opacity: 0.85, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 4; scene.add(ring);
  const cross = new THREE.Mesh(new THREE.RingGeometry(0.0, 0.12, 16), new THREE.MeshBasicMaterial({ color: 0xf6f3ec, transparent: true, opacity: 0.9, depthWrite: false })); cross.rotation.x = -Math.PI / 2; cross.renderOrder = 4; scene.add(cross);
  const rangeArc = makeRangeArc(sc, shoreZ); scene.add(rangeArc);
  const school = sc.school ? makeSchool3D() : null;
  if (school) scene.add(school);
  scene.userData.noRefl = [farTrees, coverSubmerged, boat, rod, line, spray, crowns, bubbles, ring, cross, rangeArc, ...(school ? [school] : [])]; // precip, eagle, jelly, and fishMesh join when created
  // ---- water ----
  const water = makeSpotWater(o, sc, L, res, toLake, bedDepth, shoreZ, high, poolAnchors, coverInfo.brushes);
  scene.add(water.mesh);
  return { key: o.key, lakeId: o.lakeId, spotId: o.spotId, month: o.month, scene, aboveFog, camera, sky, hemi, sun, terrain, terrainPatch, bank, canopyShadow, trees, nearTrees, farTrees, nearTreeCount, farTreeCount, fol, houseMat, bushInfo, cover, coverAbove, coverSubmerged, coverInfo, coverBatches, groundingInfo, damInfo, riprapInfo, landmarksInfo, islandMarkerObj, garvanLights, lamps, lampCount: lampAnchors.length, pointLights, poolCount, duskMats, boat, boatBase: [0.15, 0, 2.2], boatMotion: { heave: 0, roll: 0, braceY: 0, braceRoll: 0, windScale: 0.6 }, rod, line, spray, crowns, bubbles, precip, precipN, lureFor, lures, lureBladeAng: 0, jerkDir: 1, ring, cross, rangeArc, school, schoolCycle: -1, eagle: null, eagleAnim: { bank: 0, flap: 0.1, cycleS: 4.0 }, jelly: null, jellyInUw: false, jellyAnim: { pulse: 0, periodS: 1.8, curve: 'easeOutQuad' }, water, sc, shoreZ, bedDepth, envTime: 0, animTime: 0, reduced: !!o.reduced, fightYaw: 0, rodYaw: 0, rodRoll: 0, basePitch: 0, reelAngle: 0, reelVel: 0, reelPeakVel: 14, twitchT: 0, lastTwitchCd: 0, hookSetT: 0, hookLockT: 0, hookKickT: 0, hookZipT: 0, dartGlintT: 0, snagPopT: 0, snapRecoilT: 0, snapKickT: 0, snapWhipT: 0, snapTipDropPending: false, lastSnapWhipActive: false, lastTargetV: new THREE.Vector3(0, 0.1, -10), snapStart: new THREE.Vector3(0, 0.1, -10), lastCamKickRad: 0, lastSnapHoldActive: false, landedT: 0, lastPhase: '', fightRipAcc: 0, fightRipN: 0, fightRipPeriod: 0, jumpBubbleAcc: 0, lastSplash: null, lastVfxBeat: null, flightAnim: null, jumpStretch: [1, 1], jumpMag: 1, lastSurgeAmp: 0, buttOffX: 0, buttOff: [0, 0, 0], rodSockets: { rodYaw: 0, rodRoll: 0, basePitch: 0, flexExp: 2.0, castPull: 0, castWhip: 0, twitch: 0, hookSet: 0, snagPop: 0, snapRecoil: 0, surgeShake: 0 }, rodPhase: 'aim', fishMesh: null, fishSp: null, fishPainted: false, fishYaw: null, fishRoll: 0, fishMouth: [0, 0, 0], fitKey: '', toLake, lastLight: null, lastFogD: 0, lastRect: null, lastW: 0, lastH: 0, lastMainCalls: 0, lastMainTris: 0 };
}
const rnd = (r, a, b) => a + r() * (b - a);
// Soaring 3D bald eagle silhouette (dark wings/body + bright white head and fan tail) for Tier-3 sky.
function makeEagle3D() {
  const g = new THREE.Group();
  const darkM = new THREE.MeshLambertMaterial({ color: 0x24201c, emissive: 0x0b0908 });
  const whiteM = new THREE.MeshLambertMaterial({ color: 0xf6f3ec, emissive: 0x302e2a });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 1.35), darkM);
  g.add(body);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.42), whiteM);
  head.position.set(0, 0.04, 0.82); g.add(head);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 0.56), whiteM);
  tail.position.set(0, 0.02, -0.88); g.add(tail);
  const wingGeo = new THREE.BoxGeometry(1.45, 0.08, 0.58);
  const wingL = new THREE.Group();
  const mL = new THREE.Mesh(wingGeo, darkM); mL.position.set(-0.78, 0, 0.04); mL.rotation.y = 0.14; wingL.add(mL);
  const wingR = new THREE.Group();
  const mR = new THREE.Mesh(wingGeo, darkM); mR.position.set(0.78, 0, 0.04); mR.rotation.y = -0.14; wingR.add(mR);
  g.add(wingL, wingR);
  g.scale.setScalar(1.35);
  g.userData.wingL = wingL;
  g.userData.wingR = wingR;
  g.userData.tris = 60;
  return g;
}
// Breaking shad school flecks (1 InstancedMesh draw call, 96 tris total) on sc.school open-water humps.
function makeSchool3D() {
  const count = 8;
  const geo = new THREE.BoxGeometry(0.28, 0.07, 0.08);
  const mat = new THREE.MeshBasicMaterial({ color: 0xeef6fa, transparent: true, opacity: 0.92 });
  const im = new THREE.InstancedMesh(geo, mat, count);
  im.frustumCulled = false;
  im.renderOrder = 4;
  im.visible = false;
  im.userData.dummy = new THREE.Object3D();
  im.userData.tris = count * 12;
  im.userData.offsets = [
    [-2.1, -0.7, 0.0], [-1.3, 0.6, 0.15], [-0.4, -0.3, 0.3], [0.5, 0.8, 0.45],
    [1.4, -0.5, 0.6], [2.2, 0.4, 0.72], [-0.8, 1.1, 0.22], [1.0, -1.0, 0.52],
  ];
  return im;
}
// 4 translucent pulsing freshwater jellyfish (Lake Ouachita Craspedacusta sowerbii; <= 480 tris so combined wildlife trio stays <= 600 tris per W3-S1-03).
function makeJellyfish3D() {
  const grp = new THREE.Group();
  const bellGeo = new THREE.SphereGeometry(0.11, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const coreGeo = new THREE.OctahedronGeometry(0.052, 0);
  const tentGeo = new THREE.CylinderGeometry(0.004, 0.001, 0.17, 3, 1, true);
  const bellMat = new THREE.MeshLambertMaterial({ color: 0xe2f4fa, emissive: 0x3b6e80, emissiveIntensity: 0.45, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xf6f3ec, transparent: true, opacity: 0.52, depthWrite: false });
  const basePos = [
    [-1.45, -0.22, -2.65],
    [-0.45, -0.30, -3.55],
    [0.85, -0.20, -2.35],
    [1.65, -0.34, -3.20],
  ];
  const bells = [];
  for (let i = 0; i < basePos.length; i++) {
    const j = new THREE.Group();
    const bell = new THREE.Mesh(bellGeo, bellMat);
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 0.025;
    j.add(bell, core);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + i * 0.4;
      const t = new THREE.Mesh(tentGeo, coreMat);
      t.position.set(Math.cos(a) * 0.055, -0.075, Math.sin(a) * 0.055);
      j.add(t);
    }
    j.position.set(...basePos[i]);
    j.scale.setScalar(0.95 + (i % 2) * 0.22);
    j.renderOrder = 4;
    grp.add(j);
    bells.push({ node: j, base: basePos[i], phase: i * 1.55 });
  }
  const triOf = (g) => Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
  grp.userData.bells = bells;
  grp.userData.tris = basePos.length * (triOf(bellGeo) + triOf(coreGeo) + 4 * triOf(tentGeo));
  grp.visible = false;
  return grp;
}
function makeRangeArc(sc, shoreZ) {
  const [rx, rz] = toW(ROD.x, ROD.y);
  const rad = MAX_CAST_D * P;
  const xLim = 0.47 * P;
  const pts = [];
  const segs = 44;
  for (let i = 0; i < segs; i += 2) {
    const a0 = -Math.PI + 0.16 + (i / segs) * (Math.PI - 0.32);
    const a1 = -Math.PI + 0.16 + ((i + 1) / segs) * (Math.PI - 0.32);
    const x0 = rx + Math.cos(a0) * rad, z0 = rz + Math.sin(a0) * rad;
    const x1 = rx + Math.cos(a1) * rad, z1 = rz + Math.sin(a1) * rad;
    const xm = (x0 + x1) * 0.5, zm = (z0 + z1) * 0.5;
    if (Math.abs(xm) > xLim) continue;
    if (sc.shore && zm < shoreZ(xm) + 0.015 * P) continue;
    pts.push(x0, 0.052, z0, x1, 0.052, z1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xf6f3ec, transparent: true, opacity: 0, depthWrite: false });
  const arc = new THREE.LineSegments(geo, mat);
  arc.renderOrder = 4;
  arc.visible = false;
  return arc;
}
function terrainUniforms() {
  return { sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 1, 1) }, sunI: { value: 1 }, ambCol: { value: new THREE.Color(0.4, 0.45, 0.5) }, ambI: { value: 1 }, fogCol: { value: new THREE.Color(0.7, 0.8, 0.9) }, fogD: { value: 0.0002 }, zen: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, time: { value: 0 } };
}

// White-diamond Lake Ouachita Island Marker post (28-36) on o-p28..o-p36 (owned CanvasTexture disposed on spot exit).
function makeIslandMarker(num, dBed = 4) {
  const grp = new THREE.Group();
  const timber = new THREE.MeshLambertMaterial({ color: 0x4e3e2d });
  const rotM = new THREE.MeshLambertMaterial({ color: 0x2d3324 });
  const backM = new THREE.MeshLambertMaterial({ color: 0x28323c });
  const h = Math.max(4.5, dBed + 3.4);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.21, h, 6), timber);
  post.position.y = 3.4 - h * 0.5;
  grp.add(post);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.55, 6), rotM);
  collar.position.y = 0.175;
  grp.add(collar);
  // 128x128 owned CanvasTexture drawing authentic white diamond with dark border & crisp black numeral
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#f6f3ec'; cx.fillRect(0, 0, 128, 128);
  cx.strokeStyle = '#14283a'; cx.lineWidth = 10; cx.strokeRect(8, 8, 112, 112);
  cx.save();
  cx.translate(64, 64);
  cx.rotate(Math.PI / 4); // clockwise in canvas Y-down cancels Three.js +45 deg Z rotation so numeral reads upright
  cx.fillStyle = '#14283a';
  cx.font = 'bold 54px sans-serif';
  cx.textAlign = 'center'; cx.textBaseline = 'middle';
  cx.fillText(String(num), 0, 3);
  cx.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.own = true;
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.18, 0.06), backM);
  signBack.position.set(0, 2.75, 0.14);
  signBack.rotation.z = Math.PI / 4;
  grp.add(signBack);
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 1.14), new THREE.MeshLambertMaterial({ map: tex }));
  signFace.position.set(0, 2.75, 0.18);
  signFace.rotation.z = Math.PI / 4;
  grp.add(signFace);
  grp.userData.marker = num;
  return grp;
}

// Nov-Dec Garvan Woodland Gardens Holiday Lights peninsula points (warm multi-color festive glow at dusk, 1 draw call, 0 textures, 0 PointLights).
function makeGarvanLights(shoreZ, H, r) {
  const n = 52;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), sz = new Float32Array(n), ph = new Float32Array(n);
  const palette = [
    [0.95, 0.72, 0.40], // 2800K warm gold
    [1.00, 0.95, 0.82], // warm white
    [0.90, 0.39, 0.33], // holly crimson
    [0.39, 0.77, 0.47], // pine green
    [0.46, 0.68, 0.94], // winter blue
  ];
  for (let i = 0; i < n; i++) {
    const X = -34 + (i / (n - 1)) * 68 + (r() - 0.5) * 3.0;
    const back = 2.5 + Math.pow(r(), 1.2) * 20;
    const Z = shoreZ(X) - back;
    const Y = H(X, Z) + 0.6 + r() * 3.8;
    pos[i * 3] = X; pos[i * 3 + 1] = Y; pos[i * 3 + 2] = Z;
    const c = palette[i % palette.length];
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    sz[i] = 1.15 + r() * 0.85;
    ph[i] = r() * 6.283;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { alpha: { value: 0 }, scale: { value: 600 }, time: { value: 0 }, reduced: { value: 0 } },
    vertexShader: `attribute vec3 aCol; attribute float aSize; attribute float aPhase; uniform float scale, time, reduced; varying vec3 vCol; varying float vTw;
      void main(){ vCol = aCol; vTw = reduced > 0.5 ? 0.92 : (0.78 + 0.22 * sin(time * 2.2 + aPhase));
        vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(aSize * scale / max(-mv.z, 1.0), 8.0, 56.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float alpha; varying vec3 vCol; varying float vTw;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d); if (r2 > 0.25) discard;
        float core = exp(-r2 * 64.0) * 0.95; float glow = exp(-r2 * 14.0) * 0.52;
        vec3 c = mix(vCol, vec3(1.0, 0.97, 0.90), core * 0.55);
        float a = (core + glow) * alpha * vTw;
        gl_FragColor = vec4(c * a, a); }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 6; pts.visible = false;
  pts.userData.count = n;
  return pts;
}

// Emissive 2800K lamp bulbs + soft additive halos (2 draw calls total, zero textures).
function makeLamps(anchors) {
  const grp = new THREE.Group();
  const n = anchors.length;
  const bulbGeo = new THREE.SphereGeometry(0.14, 8, 6);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe6b3, fog: false });
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, n);
  const dummy = new THREE.Object3D();
  const pos = new Float32Array(n * 3), sz = new Float32Array(n);
  anchors.forEach((a, i) => {
    dummy.position.set(a.x, a.y, a.z);
    dummy.scale.setScalar(clamp((a.sz || 1.6) * 0.45, 0.55, 1.05));
    dummy.updateMatrix();
    bulbs.setMatrixAt(i, dummy.matrix);
    pos[i * 3] = a.x; pos[i * 3 + 1] = a.y; pos[i * 3 + 2] = a.z;
    sz[i] = a.sz || 1.6;
  });
  bulbs.instanceMatrix.needsUpdate = true;
  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  hGeo.setAttribute('size', new THREE.BufferAttribute(sz, 1));
  const haloMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { col: { value: new THREE.Color().setRGB(...LOOK.twilight.lampCol, THREE.SRGBColorSpace) }, alpha: { value: 1 }, scale: { value: 600 } },
    vertexShader: `attribute float size; uniform float scale; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(size * scale / max(-mv.z, 1.0), 12.0, 140.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 col; uniform float alpha; void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d); if (r2 > 0.25) discard;
      float core = exp(-r2 * 56.0) * 0.85; float glow = exp(-r2 * 13.0) * 0.48;
      vec3 c = mix(col, vec3(1.0, 0.94, 0.80), core * 0.7);
      gl_FragColor = vec4(c * (core + glow) * alpha, (core + glow) * alpha); }`,
  });
  const halos = new THREE.Points(hGeo, haloMat);
  halos.frustumCulled = false; halos.renderOrder = 6;
  grp.add(bulbs, halos);
  grp.visible = false;
  grp.userData.haloMat = haloMat;
  return grp;
}

// The dam at a riprap or tailrace spot: concrete gravity (Carpenter), Ambursen buttresses (Remmel), or a grassy
// earth embankment with a riprap face (Blakely Mountain, DeGray). Positioned at scenic standoffs guaranteeing >= 25%
// top-of-frame sky clearance on desktop (1280x800) and portrait mobile (390x844), with spillways framed inside X in [-28, +28].
function damFace(lakeId, sc, shoreZ, lightsOut) {
  const g = new THREE.Group(); const dark = new THREE.MeshLambertMaterial({ color: 0x6b675e });
  const z = shoreZ(0);
  const kind = sc.type === 'tailrace' ? 'gravity' : { catherine: 'buttress', hamilton: 'gravity', ouachita: 'earth', degray: 'earth' }[lakeId];
  if (kind === 'earth') {
    // Scenic earth embankment: toe at z - 44 m, shared soft_novaculite_riprap texture (reduced tiling + world-space macro-variation shader)
    const stex = shoreTextures();
    const riprapStrokeAlpha = stex.riprap.userData.strokeAlpha ?? LOOK.riprap.strokeAlpha;
    if (lightsOut) lightsOut.riprapStrokeAlpha = riprapStrokeAlpha;
    const zToe = z - 44, zCrest = z - 100, hCrest = 12.6;
    const slopeLen = Math.hypot(zToe - zCrest, hCrest + 2);
    const slopeAng = Math.atan2(hCrest + 2, zToe - zCrest); // +angle tilts front (+Z) down into water & faces sun
    const slope = new THREE.Mesh(boxUV(new THREE.BoxGeometry(620, 0.8, slopeLen), 620, 0.8, slopeLen, 22, 12), new THREE.MeshLambertMaterial({ color: 0xe6e1d8 }));
    slope.rotation.x = slopeAng; slope.position.set(0, (hCrest - 2) * 0.5, (zToe + zCrest) * 0.5); slope.userData.texBucket = 'riprap'; g.add(slope);
    const fill = new THREE.Mesh(new THREE.BoxGeometry(620, hCrest + 2, 16), new THREE.MeshLambertMaterial({ color: 0x7b756b }));
    fill.position.set(0, (hCrest - 2) * 0.5, zCrest - 6); g.add(fill);
    const top = new THREE.Mesh(new THREE.BoxGeometry(620, 1.4, 12), new THREE.MeshLambertMaterial({ color: 0x7d8c52, emissive: 0x1a1f10 })); top.position.set(0, hCrest - 0.5, zCrest); g.add(top);
    const road = new THREE.Mesh(new THREE.BoxGeometry(620, 0.28, 6), new THREE.MeshLambertMaterial({ color: 0x4e5054 })); road.position.set(0, hCrest + 0.3, zCrest); g.add(road);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(620, 0.22, 0.2), new THREE.MeshLambertMaterial({ color: 0xd8d4cc, emissive: 0x303030 })); rail.position.set(0, hCrest + 1.15, zCrest + 2.8); g.add(rail);
    for (let i = -40; i <= 40; i++) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 0.16), rail.material); post.position.set(i * 7, hCrest + 0.72, zCrest + 2.8); g.add(post); }
    // Gated spillway + intake tower centered inside X in [-28, +28] so both frame cleanly on desktop & 390x844 mobile
    const spill = new THREE.Group(); const conc = new THREE.MeshLambertMaterial({ color: 0xd9d4c8 });
    const sw = new THREE.Mesh(boxUV(new THREE.BoxGeometry(28, hCrest + 2.4, 14), 28, hCrest + 2.4, 14, 12, 8), conc); sw.position.set(-4, (hCrest - 2.4) * 0.5, 0); sw.userData.texBucket = 'concrete'; spill.add(sw);
    for (let k = -2; k <= 2; k++) { const gate = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.6, 0.8), new THREE.MeshLambertMaterial({ color: 0x5c5a55 })); gate.position.set(-4 + k * 5.2, hCrest - 2.6, 7.2); spill.add(gate); }
    const tower = new THREE.Mesh(boxUV(new THREE.BoxGeometry(6.8, hCrest + 2.8, 6.8), 6.8, hCrest + 2.8, 6.8, 6, 8), conc); tower.position.set(19, (hCrest - 1.2) * 0.5, -2); tower.userData.texBucket = 'concrete'; spill.add(tower);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.7, 7.6), dark); cap.position.set(19, hCrest + 1.1, -2); spill.add(cap);
    spill.position.set(0, 0, zCrest + 22); g.add(spill);
    if (lightsOut) {
      lightsOut.info = { kind: 'earth', crestY: hCrest, maxTopY: hCrest + 1.45, crestZ: zCrest + 2.8, spillwayXRange: [-18, 23], guardrailH: 1.0, hasCatwalk: true };
      for (const lx of [-24, -12, 0, 12, 24]) lightsOut.lampAnchors.push({ x: lx, y: hCrest + 1.2, z: zCrest + 3.2, sz: 2.6 });
      for (const lx of [-14, -4, 6, 19]) lightsOut.lampAnchors.push({ x: lx, y: hCrest - 0.6, z: zCrest + 29.5, sz: 2.8 });
      lightsOut.poolAnchors.push([-16, 4.5, z - 6, 24], [16, 4.5, z - 6, 24]);
      lightsOut.pointAnchors.push({ x: -14, y: 6, z: z - 10, dist: 46, decay: 1.5, peak: 14 }, { x: 14, y: 6, z: z - 10, dist: 46, decay: 1.5, peak: 14 });
    }
  } else {
    // Concrete gravity (Carpenter) or Ambursen buttress (Remmel) merged into shared form-board concrete bucket (<= 2 static draw calls)
    const tail = sc.type === 'tailrace';
    const concM = new THREE.MeshLambertMaterial({ color: 0xd8d2c6 });
    const railM = new THREE.MeshLambertMaterial({ color: 0xbec2c4 });
    if (kind === 'buttress' && !tail) { // Ambursen flat-slab deck: sunlit concrete slab sloping up and away from water
      const h = 9.4, zw = z - 36, zCrest = zw - 28;
      const deckLen = Math.hypot(zw - zCrest, h + 2);
      const deck = new THREE.Mesh(boxUV(new THREE.BoxGeometry(280, 0.9, deckLen), 280, 0.9, deckLen, 16, 10), concM);
      deck.rotation.x = Math.atan2(h + 2, zw - zCrest); deck.position.set(0, (h - 2) * 0.5, (zw + zCrest) * 0.5); deck.userData.texBucket = 'concrete'; g.add(deck);
      const walk = new THREE.Mesh(boxUV(new THREE.BoxGeometry(280, 1.2, 3.2), 280, 1.2, 3.2, 16, 4), concM); walk.position.set(0, h - 0.4, zCrest); walk.userData.texBucket = 'concrete'; g.add(walk);
      // 1.1 m continuous catwalk guardrail + posts along Remmel crest
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(280, 0.14, 0.14), railM); topRail.position.set(0, h + 1.25, zCrest + 1.2); g.add(topRail);
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(280, 0.10, 0.10), railM); midRail.position.set(0, h + 0.76, zCrest + 1.2); g.add(midRail);
      const postGeo = new THREE.BoxGeometry(0.18, 1.1, 0.18);
      for (let i = -20; i <= 20; i++) { const post = new THREE.Mesh(postGeo, dark); post.position.set(i * 6.5, h + 0.75, zCrest + 1.2); g.add(post); }
      if (lightsOut) {
        lightsOut.info = { kind: 'buttress', crestY: h, maxTopY: h + 1.32, crestZ: zCrest + 1.2, spillwayXRange: null, guardrailH: 1.1, hasCatwalk: true };
        for (const lx of [-20, -10, 0, 10, 20]) lightsOut.lampAnchors.push({ x: lx, y: h + 0.9, z: zCrest + 1.6, sz: 2.6 });
        for (const lx of [-14, 0, 14]) lightsOut.lampAnchors.push({ x: lx, y: 4.2, z: zw + 1.0, sz: 2.4 });
        lightsOut.poolAnchors.push([-14, 4.0, z + 2.0, 26], [14, 4.0, z + 2.0, 26]);
        lightsOut.pointAnchors.push({ x: -12, y: 5.5, z: zw + 4.0, dist: 56, decay: 1.5, peak: 26 }, { x: 12, y: 5.5, z: zw + 4.0, dist: 56, decay: 1.5, peak: 26 });
      }
    } else {
      const h = 9.0, zw = z - 60;
      const wall = new THREE.Mesh(boxUV(new THREE.BoxGeometry(280, h + 4, 6), 280, h + 4, 6, 17.5, 6.5, true), concM); wall.position.set(0, (h - 4) * 0.5, zw); wall.userData.texBucket = 'concrete'; g.add(wall);
      const pierGeo = boxUV(new THREE.BoxGeometry(1.5, 2.8, 6.2), 1.5, 2.8, 6.2, 4, 4);
      const gateGeo = new THREE.BoxGeometry(7.3, 3.0, 0.6);
      for (let i = -6; i <= 6; i++) {
        const pier = new THREE.Mesh(pierGeo, concM); pier.position.set(i * 9, h + 0.0, zw); pier.userData.texBucket = 'concrete'; g.add(pier);
        const gate = new THREE.Mesh(gateGeo, dark); gate.position.set(i * 9 + 4.5, h - 1.2, zw + 3.1); g.add(gate);
      }
      // 1.1 m crest catwalk deck + continuous horizontal guardrail & posts along Carpenter Dam crest
      const catDeck = new THREE.Mesh(boxUV(new THREE.BoxGeometry(280, 0.35, 2.4), 280, 0.35, 2.4, 16, 4), concM); catDeck.position.set(0, h + 0.05, zw + 1.8); catDeck.userData.texBucket = 'concrete'; g.add(catDeck);
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(280, 0.14, 0.14), railM); topRail.position.set(0, h + 1.15, zw + 2.85); g.add(topRail);
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(280, 0.10, 0.10), railM); midRail.position.set(0, h + 0.68, zw + 2.85); g.add(midRail);
      const cPostGeo = new THREE.BoxGeometry(0.14, 1.1, 0.14);
      for (let i = -22; i <= 22; i++) { const cp = new THREE.Mesh(cPostGeo, dark); cp.position.set(i * 6, h + 0.60, zw + 2.85); g.add(cp); }
      if (tail) {
        const otGeo = new THREE.BoxGeometry(5.2, 3.4, 1.2);
        for (let i = 0; i < 5; i++) { const ot = new THREE.Mesh(otGeo, dark); ot.position.set(-24 + i * 12, 1.4, zw + 3.3); g.add(ot); }
      }
      if (lightsOut) {
        lightsOut.info = { kind: tail ? 'tailrace' : 'gravity', crestY: h, maxTopY: h + 1.4, crestZ: zw + 3.0, spillwayXRange: [-54, 54], guardrailH: 1.1, hasCatwalk: true };
        for (const i of [-4, -2, 0, 2, 4]) lightsOut.lampAnchors.push({ x: i * 9, y: h + 0.2, z: zw + 3.6, sz: 3.4 });
        for (const lx of [-18, 18]) lightsOut.lampAnchors.push({ x: lx, y: 5.8, z: zw + 3.6, sz: 2.9 });
        if (tail) {
          for (let i = 0; i < 5; i++) lightsOut.lampAnchors.push({ x: -24 + i * 12, y: 3.5, z: zw + 3.8, sz: 3.0 });
          lightsOut.poolAnchors.push([-18, 3.4, z + 2.0, 24], [-6, 3.4, z + 2.0, 24], [6, 3.4, z + 2.0, 24], [18, 3.4, z + 2.0, 24]);
          lightsOut.pointAnchors.push({ x: -14, y: 6.0, z: zw + 9.0, dist: 72, decay: 1.4, peak: 34 }, { x: 14, y: 6.0, z: zw + 9.0, dist: 72, decay: 1.4, peak: 34 });
        } else {
          lightsOut.poolAnchors.push([-18, 4.0, z + 2.0, 26], [0, 4.0, z + 2.0, 26], [18, 4.0, z + 2.0, 26]);
          lightsOut.pointAnchors.push({ x: -14, y: 6.0, z: zw + 9.0, dist: 70, decay: 1.4, peak: 32 }, { x: 14, y: 6.0, z: zw + 9.0, dist: 70, decay: 1.4, peak: 32 });
        }
      }
    }
  }
  return g;
}

// Spot water: planar reflection (high tier), clarity from the sim's weather, depth from the local bed, waves,
// ripples (cast splash, jumps), rain rings, a shoreline wet edge.
function makeSpotWater(o, sc, L, res, toLake, bedDepth, shoreZ, high, poolAnchors = [], brushInfos = []) {
  const size = 8000; const geo = new THREE.PlaneGeometry(size, size, 1, 1); geo.rotateX(-Math.PI / 2);
  // local bed depth, shore distance, bank mask, and submerged brush halo (alpha) over near field (X −150…150, Z −160…40), 128²
  const N = 128, D = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const X = lerp(-150, 150, i / (N - 1)), Z = lerp(-160, 40, j / (N - 1)); const k = (j * N + i) * 4;
    const back = sc.shore ? shoreZ(X) - Z : -999; const d = back > 0 ? 0 : bedDepth(X, Z);
    let halo = 0;
    for (let bi = 0; bi < brushInfos.length; bi++) {
      const b = brushInfos[bi];
      const q = Math.hypot(X - b.x, Z - b.z) / (b.r * 1.15);
      if (q < 1) {
        const h = Math.pow(1 - q, 1.35);
        if (h > halo) halo = h;
        if (h > b.bedHaloPeak) b.bedHaloPeak = h;
      }
    }
    D[k] = clamp(Math.round(d / 30 * 255), 0, 255); D[k + 1] = clamp(Math.round(-back * 3), 0, 255); D[k + 2] = back > 0 ? 255 : 0; D[k + 3] = clamp(Math.round(halo * 255), 0, 255);
  }
  const bedTex = new THREE.DataTexture(D, N, N, THREE.RGBAFormat); bedTex.magFilter = THREE.LinearFilter; bedTex.minFilter = THREE.LinearFilter; bedTex.needsUpdate = true; bedTex.userData.own = true;
  const rt = high ? new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType }) : null;
  const clarity = (o.weather && o.weather.clarity) || 'stained';
  const vis = { clear: 4.2, stained: 1.6, muddy: 0.55 }[clarity];
  const body = { clear: [0.122, 0.337, 0.400], stained: [0.149, 0.290, 0.243], muddy: [0.361, 0.298, 0.212] }[clarity];
  const baseReflMix = LOOK.water.reflMix[clarity][0];
  const lightPool = Array.from({ length: 4 }, (_, i) => (poolAnchors[i] ? new THREE.Vector4(...poolAnchors[i]) : new THREE.Vector4(0, 0, 0, 0)));
  const uniforms = {
    ...terrainUniforms(), bedTex: { value: bedTex }, refl: { value: rt ? rt.texture : null }, useRefl: { value: rt ? 1 : 0 }, texMat: { value: new THREE.Matrix4() },
    reflMix: { value: baseReflMix }, reflTint: { value: LOOK.water.reflTint }, fresCap: { value: LOOK.water.fresCap },
    vis: { value: vis }, body: { value: new THREE.Color().setRGB(...body, THREE.SRGBColorSpace) }, wind: { value: 0.5 }, rain: { value: 0 },
    rip: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -10, 0)) },
    ripMeta: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
    ripTime: { value: 0 }, reduced: { value: 0 }, current: { value: sc.current ? 1 : 0 }, isTailrace: { value: sc.type === 'tailrace' ? 1 : 0 }, gen: { value: 0 },
    hasLedge: { value: sc.ledgeY != null ? 1 : 0 }, ledgeZ: { value: sc.ledgeY != null ? (sc.ledgeY - 1) * P : -9999 },
    lightPool: { value: lightPool }, poolCol: { value: new THREE.Color().setRGB(...LOOK.twilight.lampCol, THREE.SRGBColorSpace) }, poolI: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `uniform mat4 texMat; varying vec3 vW; varying vec4 vR; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vR = texMat * w; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform sampler2D bedTex, refl; uniform float useRefl, reflMix, reflTint, fresCap, vis, wind, rain, time, ripTime, reduced, sunI, ambI, fogD, current, isTailrace, gen, poolI, hasLedge, ledgeZ; uniform vec3 body, sunDir, sunCol, ambCol, fogCol, zen, hor, poolCol; uniform vec4 rip[8], ripMeta[8], lightPool[4];
      varying vec3 vW; varying vec4 vR;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
      vec2 gn(vec2 p){ float e = 0.35; return vec2(n2(p + vec2(e,0.0)) - n2(p - vec2(e,0.0)), n2(p + vec2(0.0,e)) - n2(p - vec2(0.0,e))) / (2.0*e); }
      void main(){
        vec2 bu = vec2((vW.x + 150.0) / 300.0, (vW.z + 160.0) / 200.0);
        vec4 bd = texture2D(bedTex, clamp(bu, 0.0, 1.0));
        float inside = step(0.0, bu.x) * step(bu.x, 1.0) * step(0.0, bu.y) * step(bu.y, 1.0);
        if (inside > 0.5 && bd.b > 0.6) discard; // under the bank
        float depth = mix(25.0, bd.r * 30.0, inside);
        float dist = length(vW - cameraPosition);
        float fade = clamp(1.0 - dist / 260.0, 0.0, 1.0);
        vec2 flow = vec2(current * (0.4 + gen * 1.6) * time, 0.0);
        vec2 g = gn(vW.xz * 0.55 + vec2(time * 0.25, time * 0.17) - flow) * 0.6 + gn(vW.xz * 1.6 - vec2(time * 0.4, -time * 0.3) - flow * 2.0) * 0.35 + gn(vW.xz * 4.5 + time * 0.7) * 0.15 * fade;
        g *= (0.25 + wind) * (0.35 + 0.65 * fade);
        // Primary Read: easeOutExpo decelerating foam-crest collars folded into rip[8] (r(age)=3.2*(1-exp(-age*1.65)) + 180 ms bright crest, driven by s.animTime)
        float ripFoam = 0.0;
        float ripStyle = 0.0;
        for (int i = 0; i < 8; i++) {
          vec4 r = rip[i]; vec4 rm = ripMeta[i];
          float rawAge = ripTime - r.z;
          if (rawAge < 0.0 || rawAge > 2.6) continue;
          vec2 d = vW.xz - r.xy; float l = length(d);
          if (l > 4.8) continue;
          if (reduced > 0.5) {
            if (rawAge > 0.65) continue;
            float ringR = 0.22 + (1.0 - exp(-rawAge * 4.5)) * (0.65 + r.w * 0.25);
            float collar = exp(-abs(l - ringR) * 7.5) * (1.0 - rawAge / 0.65) * clamp(r.w, 0.4, 1.4);
            if (collar * 0.75 > ripFoam) { ripFoam = collar * 0.75; ripStyle = rm.y; }
          } else {
            float delay = rm.x;
            if (rawAge < delay) {
              // 35-45 ms inward compression dimple reserved strictly for cast/breach splashes (delay == 0 on BITE!)
              float du = 1.0 - rawAge / max(0.001, delay);
              float dimp = exp(-l * l * 6.0) * du * clamp(r.w, 0.5, 1.5);
              g -= d / max(l, 0.02) * dimp * 0.65;
              if (dimp * 0.35 > ripFoam) { ripFoam = dimp * 0.35; ripStyle = rm.y; }
              continue;
            }
            float age = rawAge - delay;
            float rScale = clamp(0.65 + r.w * 0.35, 0.55, 1.40);
            float ringR = 3.2 * (1.0 - exp(-age * 1.65)) * rScale;
            float wv = sin((l - ringR) * 8.5) * exp(-abs(l - ringR) * 2.2) * exp(-age * 1.3) * r.w;
            // Directional bias for surgeWindup swirl or popper V-wake when rm.zw is non-zero
            float dirLen = length(rm.zw);
            float dirGain = 1.0;
            if (dirLen > 0.1 && l > 0.02) {
              float align = dot(d / l, rm.zw / dirLen);
              dirGain = 0.45 + 0.75 * smoothstep(-0.2, 0.85, align);
            }
            g += d / max(l, 0.01) * wv * 0.9 * dirGain;
            // 180 ms bright snap-out foam crest + lingering collar fade
            float crest = clamp(1.0 - age / 0.18, 0.0, 1.0);
            float collar = exp(-abs(l - ringR) * 6.2) * (crest * 0.86 + exp(-age * 3.8) * 0.34) * clamp(r.w, 0.45, 1.45) * dirGain;
            // Rising surface bulge dome for jumpWindup (style == 3)
            if (rm.y > 2.5 && age < 0.45) {
              float bulge = exp(-l * l * 2.4) * (1.0 - age / 0.45) * 0.75;
              g += d / max(l, 0.02) * bulge * 0.55;
              collar = max(collar, bulge * 0.62);
            }
            if (collar > ripFoam) { ripFoam = collar; ripStyle = rm.y; }
          }
        }
        // rain rings
        if (rain > 0.0) { vec2 c = floor(vW.xz * 1.6); vec2 f = fract(vW.xz * 1.6) - 0.5; float ph = fract(h2(c) + time * 1.3); float rr = length(f - (vec2(h2(c+3.1), h2(c+7.7)) - 0.5) * 0.6);
          g += normalize(f + 1e-4) * sin((rr - ph * 0.45) * 46.0) * (1.0 - ph) * (1.0 - ph) * smoothstep(0.3, 0.0, rr) * 0.09 * rain * fade * fade; }
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 V = normalize(cameraPosition - vW);
        // Checkerboard water reflection ceiling (W2-S1-02 / CD-WF2-01): no +0.05 floor or 1.25x boost,
        // near-zone Fresnel capped <= 0.52, planar mix <= 0.35 (0.38 max calm clear), tinted 26% toward clarity body.
        float fres = min(0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0), fresCap);
        vec3 R = reflect(-V, N);
        vec3 skyc = mix(hor, zen, pow(clamp(R.y, 0.0, 1.0), 0.5));
        vec3 rc = skyc;
        if (useRefl > 0.5) { vec4 q = vR; q.xy += N.xz * 0.6 * q.w * 0.06; rc = mix(skyc, texture2DProj(refl, q).rgb, reflMix); }
        vec3 lightCol = ambCol * ambI * 0.75 + sunCol * sunI * 0.35 * max(sunDir.y, 0.0);
        float brushHalo = inside * bd.a * step(bd.b, 0.5);
        vec3 deepC = body * lightCol * (1.0 - brushHalo * 0.48);
        if (hasLedge > 0.5) {
          float ledgeT = smoothstep(ledgeZ - 2.8, ledgeZ + 2.8, vW.z);
          deepC *= mix(vec3(1.12, 1.15, 1.05), vec3(0.70, 0.80, 0.98), ledgeT);
        }
        rc = mix(rc, deepC, reflTint);
        float a = 1.0 - exp(-depth / vis);                       // how much of the bed the water hides
        a = max(a, fres);
        vec3 col = mix(deepC, rc, fres);
        col = mix(col, deepC * 0.62, brushHalo * 0.36);
        if (hasLedge > 0.5) {
          float seamDist = abs(vW.z - ledgeZ + sin(vW.x * 0.22) * 0.85);
          float seamBand = smoothstep(1.65, 0.0, seamDist) * inside;
          float seamNoise = 0.45 + 0.55 * n2(vW.xz * 0.85 + vec2(time * 0.18, 0.0));
          col = mix(col, vec3(0.76, 0.86, 0.90) * max(lightCol, vec3(0.32)), seamBand * seamNoise * 0.32);
        }
        vec3 H = normalize(normalize(sunDir) + V);
        col += sunCol * sunI * pow(max(dot(N, H), 0.0), 380.0) * 2.5;
        // wet edge and a little foam against the bank / rocks
        float shoreM = bd.g * 255.0 / 3.0; float edge = inside * smoothstep(0.7, 0.0, shoreM) * step(bd.b, 0.5);
        col = mix(col, vec3(0.45, 0.47, 0.43), edge * (0.2 + 0.25 * n2(vW.xz * 3.0 + time)));
        a = max(a, edge);
        // subtle horizontal +X current foam streaks on tailrace/creek spots matching fishing.js:sc.current drift (W3-S2-03 / WF-3 §2.D)
        if (current > 0.01) {
          vec2 fp = vec2(vW.x * 0.14 - current * (0.4 + gen * 1.6) * time * 0.55, vW.z * 0.85);
          float streak = smoothstep(0.66, 0.90, n2(fp) * 0.65 + n2(fp * vec2(2.1, 2.8) + 3.7) * 0.35);
          float foamK = streak * current * (0.14 + gen * 0.22) * fade * inside * step(bd.b, 0.5);
          col = mix(col, vec3(0.84, 0.88, 0.88) * max(lightCol, vec3(0.28)), foamK);
          a = max(a, foamK * 0.6);
        }
        // Carpenter Dam tailrace discharge boil foam below the 5 outlet portals (intensifies under generation; W3-S3-03)
        if (isTailrace > 0.5) {
          float boilZone = inside * step(bd.b, 0.5) * smoothstep(11.5, 0.2, shoreM) * smoothstep(34.0, 22.0, abs(vW.x));
          float outletLobe = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(vW.x * 0.5236), 2.0);
          float bt = reduced > 0.5 ? 0.0 : time;
          vec2 bp = vec2(vW.x * 0.52 - bt * (0.45 + gen * 0.9), vW.z * 0.68 - bt * (0.65 + gen * 1.1));
          float boilN = n2(bp) * 0.6 + n2(bp * 2.4 + vec2(3.1, 7.4)) * 0.4;
          float boilFoam = smoothstep(0.30, 0.74, boilN) * boilZone * outletLobe * (0.58 + gen * 0.36);
          col = mix(col, vec3(0.93, 0.96, 0.96) * max(lightCol, vec3(0.35)), boilFoam);
          a = max(a, boilFoam * 0.90);
        }
        if (poolI > 0.001) {
          vec3 poolW = vec3(0.0);
          for (int i = 0; i < 4; i++) {
            vec4 lp = lightPool[i];
            if (lp.w <= 0.0) continue;
            float d = length(vW.xz - lp.xz);
            float att = pow(clamp(1.0 - d / lp.w, 0.0, 1.0), 1.8);
            vec3 toL = normalize(lp.xyz - vW);
            vec3 H2 = normalize(toL + V);
            float spec = pow(max(dot(N, H2), 0.0), 48.0) * 1.1;
            poolW += poolCol * att * (0.18 + spec);
          }
          col += poolW * poolI;
        }
        if (ripFoam > 0.001) {
          vec3 foamTint = mix(vec3(0.965, 0.953, 0.925), body, 0.20) * max(lightCol, vec3(0.28));
          if (ripStyle > 0.5 && ripStyle < 1.5) foamTint = vec3(0.91, 0.365, 0.29);
          else if (ripStyle >= 1.5 && ripStyle < 2.5) foamTint = mix(foamTint, vec3(0.949, 0.647, 0.255), 0.72);
          col = mix(col, foamTint, clamp(ripFoam, 0.0, 0.92));
          a = max(a, clamp(ripFoam, 0.0, 0.92));
        }
        float f = 1.0 - exp(-dist * fogD);
        gl_FragColor = vec4(mix(col, fogCol, f), mix(a, 1.0, f));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.renderOrder = 3; mesh.frustumCulled = false;
  // reflection camera (mirror across y = 0, Reflector-style with an oblique clip plane, zero per-frame allocations)
  const virt = new THREE.PerspectiveCamera(); const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const rLook = new THREE.Vector3(), rTgt = new THREE.Vector3(), rPlane = new THREE.Plane(), rUp = new THREE.Vector3(0, 1, 0);
  const rCp = new THREE.Vector4(), rQ = new THREE.Vector4();
  const lastCamPos = new THREE.Vector3(NaN, NaN, NaN), lastCamQuat = new THREE.Quaternion(NaN, NaN, NaN, NaN);
  let lastFov = -1, lastLightKey = '';
  const reflStats = { rendered: 0, skipped: 0, lastRendered: false, calls: 0, tris: 0 };
  const renderRefl = (renderer, scene, cam, fighting = false, lightKey = '') => {
    if (!rt) { reflStats.lastRendered = false; return; }
    // Skip planar reflection pass strictly when camera pose & lighting are stationary (!fighting && |dPos|<1e-4 && |dQuat|<1e-4)
    const posMoved = !Number.isFinite(lastCamPos.x) || cam.position.distanceToSquared(lastCamPos) >= 1e-8;
    let quatMoved = !Number.isFinite(lastCamQuat.w);
    if (!quatMoved) {
      const q = cam.quaternion, lq = lastCamQuat;
      const sgn = (q.x * lq.x + q.y * lq.y + q.z * lq.z + q.w * lq.w) < 0 ? -1 : 1;
      const dq = Math.hypot(q.x * sgn - lq.x, q.y * sgn - lq.y, q.z * sgn - lq.z, q.w * sgn - lq.w);
      quatMoved = dq >= 1e-4;
    }
    const fovMoved = Math.abs(cam.fov - lastFov) >= 1e-4;
    const lightMoved = lightKey !== lastLightKey;
    if (!fighting && !posMoved && !quatMoved && !fovMoved && !lightMoved) {
      reflStats.skipped++;
      reflStats.lastRendered = false;
      return;
    }
    lastCamPos.copy(cam.position);
    lastCamQuat.copy(cam.quaternion);
    lastFov = cam.fov;
    lastLightKey = lightKey;
    virt.copy(cam); virt.position.set(cam.position.x, -cam.position.y, cam.position.z);
    rLook.set(0, 0, -1).applyQuaternion(cam.quaternion); rTgt.copy(cam.position).add(rLook); rTgt.y = -rTgt.y;
    virt.up.set(0, 1, 0).applyQuaternion(cam.quaternion); virt.up.y = -virt.up.y; virt.lookAt(rTgt); virt.updateMatrixWorld();
    virt.projectionMatrix.copy(cam.projectionMatrix);
    // oblique near plane at the water so nothing below the surface reflects
    rPlane.set(rUp, 0).applyMatrix4(virt.matrixWorldInverse);
    rCp.set(rPlane.normal.x, rPlane.normal.y, rPlane.normal.z, rPlane.constant); const pm = virt.projectionMatrix;
    rQ.set((Math.sign(rCp.x) + pm.elements[8]) / pm.elements[0], (Math.sign(rCp.y) + pm.elements[9]) / pm.elements[5], -1, (1 + pm.elements[10]) / pm.elements[14]);
    rCp.multiplyScalar(2 / rCp.dot(rQ)); pm.elements[2] = rCp.x; pm.elements[6] = rCp.y; pm.elements[10] = rCp.z + 1; pm.elements[14] = rCp.w;
    uniforms.texMat.value.copy(bias).multiply(virt.projectionMatrix).multiply(virt.matrixWorldInverse);
    const hide = scene.userData.noRefl || []; const was = hide.map((o) => o.visible); hide.forEach((o) => { o.visible = false; });
    mesh.visible = false; const old = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, virt);
    reflStats.rendered++; reflStats.lastRendered = true; reflStats.calls = renderer.info.render.calls; reflStats.tris = renderer.info.render.triangles;
    renderer.setRenderTarget(old); mesh.visible = true;
    hide.forEach((o, i) => { o.visible = was[i]; });
  };
  return { mesh, uniforms, renderRefl, reflStats, rt, ripN: 0 };
}

// ---------- per-frame ----------
const FIGHT_YAW_TAU = 0.22;     // smooth ±22° horizontal fight-camera yaw follow time constant (s)
const JUMP_FOV_ZOOM = 0.19;     // 19% jump FOV zoom cap (18-20%, replacing 55% lurch per CD-WF4-02)
const HOOK_KICK_DUR = 0.14;     // subtle upward hook-set camera pitch kick duration (s)
const HOOK_KICK_MAX = 0.022;    // <= 0.025 rad upward pitch kick, zero roll
const SNAP_HOLD_DUR = 0.05;     // 50 ms post-fight line-snap recoil beat
const SNAP_KICK_DUR = 0.18;     // 180 ms line-snap camera kick duration (s)
const SNAP_KICK_MAX = 0.028;    // <= 0.030 rad camera pitch kick, zero roll
const JUMP_MAG = 1.35;          // airborne fish plate read (x body length) at the top of a leap
const JUMP_MAG_EDGE = 0.18;     // share of the leap (each end) that eases the read in and out (126 ms on a 0.7 s jump)
const FIGHT_RIP_CALM_S = 0.35;  // fight surface ripple period while the fish holds (s, frame-time accumulator)
const FIGHT_RIP_SURGE_S = 0.18; // fight surface ripple period during a surge (s)
const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// o: { lakeId, spotId, month, clock, weather, R (view rect), W, H, portrait, dt, reduced, fish (S.fish), gen }
export function renderSpot3D(o) {
  const key = `${o.lakeId}|${o.spotId}|${o.month}|${o.weather && o.weather.clarity}|${GFX.tier}`;
  if (!S3 || S3.key !== key) { if (S3) dropSpot(); o.key = key; S3 = build(o); }
  const s = S3, r = GFX.renderer, F = o.fish;
  s.animTime += o.dt;
  if (!o.reduced) s.envTime += o.dt;
  if (o.reduced && !s.reduced) { s.spray.clear(); s.crowns.clear(); s.bubbles.clear(); }
  s.reduced = !!o.reduced;
  // camera over the bow, composed into the view rect
  const fk = `${o.W}x${o.H}|${o.R.x},${o.R.y},${o.R.w},${o.R.h}`;
  if (s.fitKey !== fk) {
    s.fitKey = fk; const cam = s.camera; const portrait = o.R.h > o.R.w * 1.1;
    cam.aspect = o.W / o.H;
    const hfov = portrait ? 62 : 58; const rAsp = o.R.w / o.R.h; const vfov = 2 * Math.atan(Math.tan(hfov * Math.PI / 360) / rAsp) * 180 / Math.PI;
    cam.fov = clamp(vfov * (o.H / o.R.h), 30, 110); // the full-screen fov that gives this fov inside the rect
    // Subtle portrait bow/camera right/lower offset keeps bow, bottom-left UNDERWATER inset, and bottom-right radial gauge clear
    s.boatBase = [portrait ? 0.42 : 0.15, portrait ? -0.18 : 0, portrait ? 2.55 : 2.2];
    s.boat.position.set(s.boatBase[0], s.boatBase[1], s.boatBase[2]);
    cam.position.set(portrait ? 0.25 : 0.42, portrait ? 2.28 : 2.25, portrait ? 1.15 : 2.7);
    s.look0 = new THREE.Vector3(0, portrait ? -0.7 : 0.15, -15); s.look = s.look0.clone(); s.fov0 = cam.fov; s.zoom = 0; s.fightYaw = 0;
    cam.lookAt(s.look0);
    cam.updateProjectionMatrix();
    const offX = (o.W / 2) - (o.R.x + o.R.w / 2), offY = (o.H / 2) - (o.R.y + o.R.h / 2);
    cam.setViewOffset(o.W, o.H, offX, offY, o.W, o.H); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    s.portrait = portrait;
  }
  s.lastRect = o.R; s.lastW = o.W; s.lastH = o.H;
  // Detect deterministic phase & impulse edges BEFORE camera lookAt so Frame-1 impact beats fire with 0 ms lag (W4-S2-01 / W4-S2-03 / W4-S4-13)
  const inFight = !!(F && F.phase === 'fight' && F.fight);
  const curPhase = F ? (F.phase === 'aim' && F.charge != null ? 'charge' : F.phase) : 'aim';
  const rawPhase = F ? F.phase : 'aim';
  s.rodPhase = curPhase;
  const curTwitchCd = (F && F.twitchCd) || 0;
  const justTwitched = !!(F && F.phase === 'retrieve' && curTwitchCd > (s.lastTwitchCd || 0) + 0.05);
  if (justTwitched) { s.twitchT = 0.11; s.jerkDir = -(s.jerkDir || 1); }
  s.lastTwitchCd = curTwitchCd;
  // Frame-1 shows the full 110 ms flick; decay uses the same 35 ms-capped impulse step as hookSet/snagPop/snapRecoil
  // so a slow (software-WebGL) frame can never swallow the whole twitch beat (W4-S1-01)
  if (rawPhase !== 'retrieve' || curTwitchCd <= 0) s.twitchT = 0;
  else if (!justTwitched && s.twitchT > 0) s.twitchT = Math.max(0, s.twitchT - Math.min(o.dt, 0.035));
  const justEnteredFight = rawPhase === 'fight' && s.lastPhase !== 'fight';
  if (justEnteredFight) {
    s.hookSetT = 0.12;
    s.hookLockT = (!o.reduced && F && F.fight && F.fight.w >= 4) ? 0.045 : 0; // 40-45 ms crisp non-blocking hook-set lock beat on w >= 4 lb (CD-WF4-02)
    s.hookLockDur = s.hookLockT; // armed hold-frame length for this hook-set (0 on < 4 lb or reduced motion)
    s.hookKickT = o.reduced ? 0 : HOOK_KICK_DUR; // subtle upward camera pitch kick, zero roll
    s.hookLockFishTime = s.envTime;
  } else if (rawPhase !== 'fight') {
    s.hookLockT = 0;
    s.hookKickT = 0;
  }
  // Strictly forbid render-freeze hit-stop during live 0.7 s jump frames (CD-WF4-02 / P-F03)
  const hookLockActive = inFight && !(F.fight.jump > 0) && !o.reduced && (s.hookLockT || 0) > 0;
  s.lastHookLockActive = hookLockActive;
  const justPoppedSnag = rawPhase === 'retrieve' && s.lastPhase === 'snag';
  if (justPoppedSnag) s.snagPopT = 0.09;
  const justEnteredLost = rawPhase === 'lost' && s.lastPhase !== 'lost';
  if (justEnteredLost) {
    const isSnapRaw = !!(F && F.lost && F.lost.why === 'snap');
    const isSnap = isSnapRaw && !o.reduced;
    s.snapRecoilT = isSnap ? 0.41 : 0;         // 50 ms recoil beat + 360 ms damped backward spring
    s.snapKickT = isSnap ? SNAP_KICK_DUR : 0;  // 180 ms <= 0.030 rad camera pitch kick, zero roll
    s.snapWhipT = isSnapRaw ? 0.25 : 0;        // 250 ms Strike Coral line-snap whip-recoil arc (W4-S3-02)
    if (isSnapRaw) {
      s.snapStart.copy(s.lastTargetV);
      s.snapTipDropPending = !o.reduced;
      s.lastVfxBeat = { beat: 'snapWhip', dur: 0.25, colorHex: 0xe85d4a, tipDroplets: o.reduced ? 0 : 6 };
    }
  } else if (rawPhase !== 'lost') {
    s.snapRecoilT = 0;
    s.snapKickT = 0;
    s.snapWhipT = 0;
    s.snapTipDropPending = false;
  }
  if (rawPhase === 'landed' && s.lastPhase !== 'landed') s.landedT = 0;
  if (rawPhase === 'landed') s.landedT = o.reduced ? 0.35 : Math.min(0.35, (s.landedT || 0) + o.dt);
  else s.landedT = 0;
  s.lastPhase = rawPhase;
  let hookKickRad = 0;
  if (!o.reduced && (s.hookKickT || 0) > 0) {
    const kickStep = Math.min(Math.max(o.dt, 0.016), HOOK_KICK_DUR * 0.5);
    const uH = clamp((HOOK_KICK_DUR - s.hookKickT + kickStep) / HOOK_KICK_DUR, 0, 1);
    hookKickRad = Math.sin(uH * Math.PI) * HOOK_KICK_MAX;
  }
  let snapKickRad = 0;
  let snapHoldActive = false;
  if (!o.reduced && (s.snapKickT || 0) > 0) {
    const elS = SNAP_KICK_DUR - s.snapKickT;
    if (elS <= SNAP_HOLD_DUR) {
      snapKickRad = SNAP_KICK_MAX;
      snapHoldActive = true;
    } else {
      const kS = clamp((elS - SNAP_HOLD_DUR) / (SNAP_KICK_DUR - SNAP_HOLD_DUR), 0, 1);
      snapKickRad = SNAP_KICK_MAX * (1 - kS) * (1 - kS);
    }
  }
  if (!o.reduced && (s.snapRecoilT || 0) > 0.36) snapHoldActive = true;
  s.lastSnapHoldActive = snapHoldActive;

  // smooth ±22° damped horizontal fight-camera yaw follow (tau = 0.22 s, disabled in reduced-motion) + 19% capped jump FOV zoom + pitch-only impact kicks
  { const fi = inFight ? F.fight : null;
    const cam = s.camera;
    const MAX_YAW = 22 * Math.PI / 180;
    let wantYaw = 0;
    if (fi && !o.reduced) {
      const [fX, fZ] = toW(fi.x, fi.y);
      const baseYaw = Math.atan2(s.look0.x - cam.position.x, -(s.look0.z - cam.position.z));
      const fishYaw = Math.atan2(fX - cam.position.x, Math.max(0.5, cam.position.z - fZ));
      wantYaw = clamp(fishYaw - baseYaw, -MAX_YAW, MAX_YAW);
    }
    if (o.reduced) s.fightYaw = 0;
    else {
      const yawAlpha = o.dt > 0 ? 1 - Math.exp(-o.dt / (fi ? FIGHT_YAW_TAU : 0.28)) : 0;
      s.fightYaw = (s.fightYaw || 0) + (wantYaw - (s.fightYaw || 0)) * yawAlpha;
    }
    const dx0 = s.look0.x - cam.position.x, dz0 = s.look0.z - cam.position.z;
    const dist0 = Math.hypot(dx0, dz0);
    const cy = Math.cos(s.fightYaw), sy = Math.sin(s.fightYaw);
    const camKickRad = o.reduced ? 0 : clamp(hookKickRad + snapKickRad, -0.03, 0.03);
    s.lastCamKickRad = camKickRad;
    const basePitch = Math.atan2(s.look0.y - cam.position.y, dist0);
    const tgtY = camKickRad !== 0 ? cam.position.y + Math.tan(basePitch + camKickRad) * dist0 : s.look0.y;
    const tgt = V.c.set(cam.position.x + dx0 * cy - dz0 * sy, tgtY, cam.position.z + dx0 * sy + dz0 * cy);
    const wantZoom = fi && fi.jump > 0 && !o.reduced ? 1 : 0;
    if (o.reduced) s.zoom = 0;
    else {
      const zoomAlpha = o.dt > 0 ? 1 - Math.exp(-o.dt / (wantZoom ? 0.14 : 0.35)) : 0;
      s.zoom = (s.zoom || 0) + (wantZoom - (s.zoom || 0)) * zoomAlpha;
    }
    if (fi && s.zoom > 0.001) { const [X, Z] = toW(fi.x, fi.y); tgt.lerp(V.a.set(X, 0.8, Z), 0.70 * s.zoom); }
    cam.lookAt(tgt);
    const f = s.fov0 * (1 - JUMP_FOV_ZOOM * s.zoom);
    if (Math.abs(cam.fov - f) > 0.01) { cam.fov = f; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld(); }
  const lt = lightFor(o.clock, o.month, o.weather, { mist: (o.month <= 3 || o.month >= 10) && o.clock < 9 * 60 });
  const fogD = LOOK.fog.spot * lt.fogDensity;
  s.lastFogD = fogD;
  s.aboveFog.color.setRGB(...lt.fog, THREE.SRGBColorSpace);
  s.aboveFog.density = fogD;
  s.scene.fog = s.aboveFog;
  if (s.terrain) { applyLight(s.terrain.material, lt, s.envTime); s.terrain.material.uniforms.fogD.value = fogD; }
  for (const m of [s.bank.material, s.water.mesh.material]) applyLight(m, lt, s.envTime);
  s.bank.material.uniforms.fogD.value = fogD; s.water.mesh.material.uniforms.fogD.value = fogD;
  s.sky.update(lt, s.envTime); s.sky.position.copy(s.camera.position);
  s.hemi.intensity = 0.6 + lt.ambI * 1.1; setC(s.hemi.color, lt.zen.map((v) => v * 0.6 + 0.35)); setC(s.hemi.groundColor, [0.25, 0.27, 0.18]);
  if (lt.moon > 0) {
    const md = LOOK.twilight.moonDir;
    s.sun.position.set(md[0] * 200, md[1] * 200, md[2] * 200);
    setC(s.sun.color, lt.moonCol);
    s.sun.intensity = lt.sunI * 1.1 + lt.moonI;
  } else {
    s.sun.position.set(lt.sun.v[0] * 200, Math.max(0.05, lt.sun.v[1]) * 200, lt.sun.v[2] * 200);
    setC(s.sun.color, lt.sunCol);
    s.sun.intensity = lt.sunI * 1.1;
  }
  const hasLamps = lt.lampI > 0.005 && s.lampCount > 0;
  if (s.lamps) {
    s.lamps.visible = hasLamps;
    if (hasLamps) {
      s.lamps.userData.haloMat.uniforms.alpha.value = lt.lampI;
      s.lamps.userData.haloMat.uniforms.scale.value = o.H * 1.15;
    }
  }
  let activePointLights = 0;
  for (const pl of s.pointLights) {
    pl.intensity = hasLamps ? pl.userData.peak * lt.lampI : 0;
    pl.visible = hasLamps;
    if (pl.visible && pl.intensity > 0) activePointLights++;
  }
  s.bank.material.uniforms.poolI.value = s.poolCount ? lt.lampI : 0;
  s.water.uniforms.poolI.value = s.poolCount ? lt.lampI : 0;
  for (const dm of s.duskMats) {
    dm.mat.emissive.setHex(LOOK.twilight.lampHex);
    dm.mat.emissiveIntensity = hasLamps ? lt.lampI * (GFX.tier === 'high' ? dm.high : dm.low) : 0;
  }
  if (s.houseMat && s.houseMat.userData.sh) {
    s.houseMat.userData.sh.uniforms.uDusk.value = lt.lampI;
  }
  if (s.garvanLights) {
    const gOn = lt.lampI > 0.005;
    s.garvanLights.visible = gOn;
    if (gOn) {
      s.garvanLights.material.uniforms.alpha.value = lt.lampI;
      s.garvanLights.material.uniforms.scale.value = o.H * 1.05;
      s.garvanLights.material.uniforms.time.value = s.envTime;
      s.garvanLights.material.uniforms.reduced.value = o.reduced ? 1 : 0;
    }
  }
  s.lastLight = {
    day: lt.day, moon: lt.moon, ambI: lt.ambI, amb: lt.amb.slice(), zen: lt.zen.slice(), hor: lt.hor.slice(),
    sunCol: lt.sunCol.slice(), fogCol: lt.fog.slice(),
    sunPos: s.sun.position.toArray(), sunI: s.sun.intensity, sunHex: s.sun.color.getHex(THREE.SRGBColorSpace),
    lampI: lt.lampI, lampFixtures: s.lampCount, pointLights: s.pointLights.length, activePointLights, poolCount: s.poolCount,
  };
  if (s.fol.userData.sh) {
    s.fol.userData.sh.uniforms.time.value = s.envTime;
    s.fol.userData.sh.uniforms.wind.value = 0.3 + ((o.weather && o.weather.wind) || 6) / 14;
    setC(s.fol.userData.sh.uniforms.uSkyAmb.value, lt.amb);
    s.fol.userData.sh.uniforms.uSkyAmb.value.multiplyScalar(lt.ambI);
  }
  if (s.rod.userData.blankMat && s.rod.userData.blankMat.userData.sh) {
    const rimU = s.rod.userData.blankMat.userData.sh.uniforms.uRimCol.value;
    setC(rimU, [lerp(lt.hor[0], lt.zen[0], 0.35), lerp(lt.hor[1], lt.zen[1], 0.35), lerp(lt.hor[2], lt.zen[2], 0.35)]);
    rimU.multiplyScalar(0.55 + lt.day * 0.45);
  }
  const wu = s.water.uniforms;
  const clarity = (o.weather && o.weather.clarity) || 'stained';
  const windVal = 0.25 + ((o.weather && o.weather.wind) || 6) / 22;
  wu.wind.value = windVal; wu.rain.value = /rain|storm/.test(lt.sky) ? 1 : 0; wu.gen.value = o.gen ? 1 : 0;
  const rm = LOOK.water.reflMix[clarity] || LOOK.water.reflMix.stained; // [base, wind slope, min, max]
  wu.reflMix.value = clamp(rm[0] - windVal * rm[1], rm[2], rm[3]);
  wu.fresCap.value = LOOK.water.fresCap; wu.reflTint.value = LOOK.water.reflTint;
  r.setClearColor(V.clear.setRGB(...lt.fog, THREE.SRGBColorSpace));
  r.toneMappingExposure = 1.1 + (1 - lt.day) * 0.25 + lt.cloud * 0.12;
  // ---- 2-layer deterministic procedural rod state machine + continuous baitcaster crank (W4-S2-01 / W3-S5-02) ----
  const cam = s.camera;
  const MAX_ROD_YAW = 22 * Math.PI / 180;
  const MAX_AIM_YAW = 14 * Math.PI / 180;
  const MAX_ROD_ROLL = 10 * Math.PI / 180;

  // Layer 1: basePose across all 10 phases (aim, charge, flight, retrieve, bite, fight, snag, lost, landed, back)
  let wantRodYaw = 0, wantRodRoll = 0, wantBasePitch = 0, wantRodUp = 0;
  let castPull = 0, castWhip = 0, flexExp = 2.0, buttOffY = 0, buttOffZ = 0;
  if (rawPhase === 'aim') {
    const aimNorm = F && F.aim ? clamp((F.aim.x - 0.5) * 2, -1, 1) : 0;
    wantRodYaw = aimNorm * MAX_AIM_YAW;
    wantBasePitch = 0.08;
    castPull = F && F.charge != null ? clamp(1 - ringAt(F.charge), 0, 1) : 0;
    if (!o.reduced && castPull === 0) buttOffY = Math.sin(s.envTime * 2.1) * 0.008;
  } else if (rawPhase === 'flight' && F && F.flight) {
    const fl = F.flight;
    const aimNorm = clamp((fl.x1 - 0.5) * 2, -1, 1);
    wantRodYaw = aimNorm * MAX_AIM_YAW * 0.6;
    if (fl.t <= 0.12) {
      // 0 ms post-release delay: Frame-1 forward whip immediately unloads tip (+0.36 m) over 120 ms (W4-S1-01)
      const uWhip = clamp(fl.t / 0.12, 0.14, 1);
      castWhip = Math.sin(uWhip * Math.PI * 0.85);
    } else if (fl.t <= 0.32 && !o.reduced) {
      const ft = fl.t - 0.12;
      castWhip = Math.sin((ft / 0.20) * Math.PI * 2) * Math.exp(-ft / 0.075) * 0.22;
    }
  } else if (rawPhase === 'retrieve') {
    const lx = F && F.lureP ? clamp((F.lureP.x - 0.5) * 2, -1, 1) : 0;
    wantRodYaw = lx * (8 * Math.PI / 180);
    wantBasePitch = 0.02;
  } else if (rawPhase === 'bite') {
    const lx = F && F.lureP ? clamp((F.lureP.x - 0.5) * 2, -1, 1) : 0;
    wantRodYaw = lx * (8 * Math.PI / 180);
    wantBasePitch = -0.14 + (o.reduced ? 0 : Math.sin(s.animTime * 14 * Math.PI * 2) * 0.035);
  } else if (inFight) {
    const fi = F.fight;
    const rawRod = clamp(fi.rodNow != null ? fi.rodNow : (F.rod || 0), -1, 1);
    wantRodUp = 1;
    wantRodYaw = rawRod * MAX_ROD_YAW;
    wantRodRoll = rawRod * MAX_ROD_ROLL;
    const massK = clamp(((fi.w || 2) - 1) / 11, 0, 1);
    flexExp = lerp(2.35, 1.55, massK);
    const loadK = clamp(fi.tension || 0, 0, 1) * (0.35 + 0.65 * massK);
    buttOffY = -0.05 * loadK;
    buttOffZ = 0.08 * loadK;
  } else if (rawPhase === 'snag') {
    const snagActive = !!(F && F.snag && !F.snag.missed);
    wantRodUp = snagActive ? 0.35 : 0.12;
    wantBasePitch = snagActive ? 0.16 : 0.04;
    flexExp = 1.75;
  } else if (rawPhase === 'lost') {
    const isSnap = !!(F && F.lost && F.lost.why === 'snap');
    wantRodUp = 0;
    wantBasePitch = isSnap ? 0 : -0.18;
  } else if (rawPhase === 'landed') {
    const uLift = o.reduced ? 1 : 1 - Math.pow(1 - clamp((s.landedT || 0) / 0.35, 0, 1), 3);
    wantRodUp = 0.72 * uLift;
    wantBasePitch = 0.30 * uLift;
  } else if (rawPhase === 'back') {
    wantRodUp = 0;
    wantBasePitch = 0.05;
  }

  const poseAlpha = o.dt > 0 ? 1 - Math.exp(-o.dt / 0.055) : 1;
  const pitchAlpha = (rawPhase === 'bite' || o.reduced) ? 1 : poseAlpha;
  s.rodYaw = (s.rodYaw || 0) + (wantRodYaw - (s.rodYaw || 0)) * poseAlpha;
  s.rodRoll = (s.rodRoll || 0) + (wantRodRoll - (s.rodRoll || 0)) * poseAlpha;
  s.basePitch = (s.basePitch || 0) + (wantBasePitch - (s.basePitch || 0)) * pitchAlpha;
  s.rodUp = (s.rodUp || 0) + (wantRodUp - (s.rodUp || 0)) * Math.min(1, o.dt * 6);

  // Layer 2: additive impulseOverlay (twitch, hookSet, snagPop, surgeWindup/surge head-shake, snapRecoil)
  const twitchImp = s.twitchT > 0 ? Math.sin(clamp(s.twitchT / 0.11, 0.15, 0.85) * Math.PI) : 0;
  const snagPopImp = s.snagPopT > 0 ? Math.sin(clamp(s.snagPopT / 0.09, 0.15, 0.85) * Math.PI) * 1.15 : 0;
  const twitchSock = Math.max(twitchImp, snagPopImp);
  const hookSetSock = hookLockActive ? 1.0 : (s.hookSetT > 0 ? Math.sin(clamp(s.hookSetT / 0.12, 0.15, 0.85) * Math.PI) : 0);
  let snapRecoil = 0;
  if (s.snapRecoilT > 0 && !o.reduced) {
    const el = 0.41 - s.snapRecoilT;
    const peakRad = -28 * Math.PI / 180; // backward snap whip
    if (el <= 0.05) snapRecoil = peakRad;
    else {
      const rt = el - 0.05;
      snapRecoil = peakRad * Math.cos((rt / 0.36) * Math.PI * 2.5) * Math.exp(-rt / 0.14);
    }
  }
  const fightArch = inFight ? fishArchetype(F.fight.sp, SPECIES[F.fight.sp]) : null;
  const windupHz = fightArch ? (fightArch.windupHz || 26) : 26;
  const fightMassK = inFight ? clamp(((F.fight.w || 2) - 1) / 11, 0, 1) : 0;
  const surgeAmp = inFight ? lerp(0.045, 0.095, fightMassK) : 0;
  // tremor runs at windupHz * 2 rad/s, i.e. windupHz / PI Hz (about 3.8-12 Hz, below the 30 Hz Nyquist limit at 60 fps)
  const surgeOmega = windupHz * 2.0;
  s.lastWindupHz = windupHz;
  s.lastSurgeHz = surgeOmega / (2 * Math.PI);
  s.lastSurgeAmp = Math.round(surgeAmp * 10000) / 10000;
  const surgeShake = (inFight && !o.reduced)
    ? (F.fight.surge > 0 ? Math.sin(s.animTime * surgeOmega) * surgeAmp : F.fight.surgeWindup > 0 ? Math.sin(s.animTime * surgeOmega) * 0.062 : 0)
    : 0;
  const rs = s.rodSockets;
  rs.rodYaw = s.rodYaw; rs.rodRoll = s.rodRoll; rs.basePitch = s.basePitch; rs.flexExp = flexExp;
  rs.castPull = castPull; rs.castWhip = castWhip; rs.twitch = twitchSock; rs.hookSet = hookSetSock;
  rs.snagPop = snagPopImp; rs.snapRecoil = snapRecoil; rs.surgeShake = surgeShake;
  // Advance impulse timers AFTER both camera kicks and Layer-2 rod sockets have sampled the current frame
  // Cap per-frame impulse step at 35 ms (no-op at >= 30 fps) so 250 ms software-WebGL stalls never skip short impact beats
  const impDt = Math.min(o.dt, 0.035);
  if (!justEnteredFight) {
    if (s.hookSetT > 0) s.hookSetT = Math.max(0, s.hookSetT - impDt);
    if (s.hookLockT > 0) s.hookLockT = o.reduced ? 0 : Math.max(0, s.hookLockT - impDt);
    if (s.hookKickT > 0) s.hookKickT = o.reduced ? 0 : Math.max(0, s.hookKickT - impDt);
  }
  if (!justPoppedSnag && s.snagPopT > 0) s.snagPopT = Math.max(0, s.snagPopT - impDt);
  if (!justEnteredLost) {
    if (s.snapRecoilT > 0) s.snapRecoilT = o.reduced ? 0 : Math.max(0, s.snapRecoilT - impDt);
    if (s.snapKickT > 0) s.snapKickT = o.reduced ? 0 : Math.max(0, s.snapKickT - impDt);
  }

  // Layer 3: continuous baitcaster crank angular phase (REEL_CADENCE 8/14/22 rad/s, fight load damping, 0.18 s coast-down)
  const reeling = !!(F && F.reel && (rawPhase === 'retrieve' || rawPhase === 'fight'));
  const speedCad = (F && REEL_CADENCE[F.speed]) || REEL_CADENCE.med;
  if (reeling) {
    const loadDamp = inFight ? (1 - 0.55 * clamp(F.fight.tension || 0, 0, 1)) : 1;
    s.reelVel = speedCad.rad * loadDamp;
    s.reelPeakVel = Math.max(8, s.reelVel);
  } else if (s.reelVel > 0) {
    if (o.reduced) s.reelVel = 0;
    else s.reelVel = Math.max(0, s.reelVel - (Math.max(8, s.reelPeakVel || 14) / 0.18) * o.dt);
  }
  s.reelAngle = (s.reelAngle || 0) + (s.reelVel || 0) * o.dt;

  // Wave-responsive boat bow buoyancy & heavy-fight brace lean applied strictly to s.boat (camera stays horizon-level; W4-S1-04 / CD-WF4-02)
  {
    const bb = s.boatBase || [0.15, 0, 2.2];
    const windScale = clamp(((o.weather && o.weather.wind) || 6) / 10, 0.4, 1.8);
    let heave = 0, roll = 0, braceY = 0, braceRoll = 0;
    if (!o.reduced) {
      heave = (Math.sin(s.envTime * 1.45) * 0.65 + Math.sin(s.envTime * 2.35 + 1.1) * 0.35) * 0.018 * windScale;
      roll = (Math.sin(s.envTime * 1.15 + 0.6) * 0.70 + Math.sin(s.envTime * 2.05 + 2.2) * 0.30) * 0.014 * windScale;
      if (inFight) {
        const braceK = clamp(F.fight.tension || 0, 0, 1) * clamp(((F.fight.w || 2) - 1) / 11, 0, 1);
        braceY = -0.025 * braceK;
        braceRoll = clamp((s.rodYaw || 0) / MAX_ROD_YAW, -1, 1) * 0.018 * braceK;
      }
      s.boat.position.set(bb[0], bb[1] + heave + braceY, bb[2]);
      s.boat.rotation.set(roll + braceRoll, Math.PI / 2, heave * 0.35);
    } else {
      s.boat.position.set(bb[0], bb[1], bb[2]);
      s.boat.rotation.set(0, Math.PI / 2, 0);
    }
    s.boatMotion.heave = Math.round(heave * 10000) / 10000;
    s.boatMotion.roll = Math.round(roll * 10000) / 10000;
    s.boatMotion.braceY = Math.round(braceY * 10000) / 10000;
    s.boatMotion.braceRoll = Math.round(braceRoll * 10000) / 10000;
    s.boatMotion.windScale = Math.round(windScale * 1000) / 1000;
  }

  // Aspect-aware rodButt + CoG brace: portrait clamps lateral shift strictly <= +-0.06 m (CD-WF4-08), desktop <= +-0.10 m
  const buttMaxX = s.portrait ? 0.055 : 0.10;
  const buttOffX = clamp((s.rodYaw / MAX_ROD_YAW) * buttMaxX, -buttMaxX, buttMaxX);
  s.buttOffX = Math.round(buttOffX * 1000) / 1000;
  s.buttOff[0] = s.buttOffX;
  s.buttOff[1] = Math.round(buttOffY * 1000) / 1000;
  s.buttOff[2] = Math.round(buttOffZ * 1000) / 1000;
  const rodButt = V.a.set(0.36 + buttOffX, (s.portrait ? -0.62 : -0.50) + buttOffY, -0.75 + buttOffZ).applyMatrix4(cam.matrixWorld);
  const rodDir = V.b.set(-0.16 - 0.18 * s.rodUp, 0.3 + 0.95 * s.rodUp, -1 + 0.25 * s.rodUp).normalize().transformDirection(cam.matrixWorld);
  let hasTarget = false, sag = 0.6, tension = 0;
  const targetV = V.d;
  const lureType = F ? (LURES[F.lure] ? (LURES[F.lure].type || F.lure) : F.lure) : 'craw';
  for (const k in s.lures) s.lures[k].visible = false;
  s.ring.visible = s.cross.visible = s.rangeArc.visible = false;
  if (F) {
    if (F.phase === 'aim') {
      const [X, Z] = toW(F.aim.x, F.aim.y); const ringK = F.charge != null ? ringAt(F.charge) : 1; const rad = 0.6 + ringK * 2.4;
      s.ring.visible = s.cross.visible = true; s.ring.position.set(X, 0.05, Z); s.ring.scale.setScalar(rad); s.cross.position.set(X, 0.055, Z);
      s.ring.material.color.set(F.charge != null && ringK < sweetSpot() ? 0xf2a541 : 0xf6f3ec);
      const aimD = Math.hypot(F.aim.x - ROD.x, F.aim.y - ROD.y);
      if (aimD >= 0.78 && s.rangeArc.geometry.attributes.position.count > 0) {
        s.rangeArc.visible = true;
        s.rangeArc.material.opacity = clamp((aimD - 0.78) / 0.17, 0, 1) * 0.58;
        s.rangeArc.material.color.set(aimD >= 0.93 ? 0xf2a541 : 0xf6f3ec);
      } else {
        s.rangeArc.material.opacity = 0;
      }
    }
    if (F.phase === 'flight' && F.flight) {
      const fl = F.flight, u = clamp(fl.t / fl.dur, 0, 1); const [X0, Z0] = toW(fl.x0, fl.y0), [X1, Z1] = toW(fl.x1, fl.y1);
      // Aerodynamic drag cast easing u_x = 1 - (1 - u)^1.45 + parabolic arc 4*u*(1-u)*arcH (W4-S1-03 / WF-4 §1.C)
      const uX = 1 - Math.pow(1 - u, 1.45);
      const arcH = 2 + Math.hypot(X1 - X0, Z1 - Z0) * 0.12;
      // Analytical rest tip avoids a duplicate mutating s.rod.pose() call per frame (wf-4/CONTRACT §1.A)
      const tip0 = V.e.copy(rodButt).addScaledVector(rodDir, 2.1);
      const arcY = lerp(tip0.y, 0.05, u) + 4 * u * (1 - u) * arcH;
      targetV.set(lerp(tip0.x, X1, uX), arcY, lerp(tip0.z, Z1, uX));
      s.flightAnim = { u: Math.round(u * 1000) / 1000, uX: Math.round(uX * 1000) / 1000, arcY: Math.round(arcY * 1000) / 1000, curve: 'aero_1.45' };
      const lm = s.lureFor(lureType, F.color); lm.visible = true; lm.position.copy(targetV); hasTarget = true; sag = 0.15;
    } else {
      s.flightAnim = null;
    }
    if ((F.phase === 'retrieve' || F.phase === 'bite' || F.phase === 'snag' || F.phase === 'back') && F.lureP) {
      const [X, Z] = toW(F.lureP.x, F.lureP.y); const dm = (F.lureP.depth || 0) * 0.3048;
      const lm = s.lureFor(lureType, F.color); lm.visible = true; lm.position.set(X, -dm + (dm < 0.05 ? 0.02 : 0), Z);
      if (F.phase === 'bite' && !o.reduced) { lm.position.x += Math.sin(s.animTime * 60) * 0.05; }
      const baseYaw = Math.atan2(-X, -Z) + Math.PI / 2;
      lm.rotation.set(0, baseYaw, 0);
      // 7-class lure kinematics (crank wobble+dive, popper dip, bottom-bait hop/flare, swimbait wag, spinner speed-scaled blade, jerk slash/suspend, finesse quiver; W4-S1-04 / WF-4 §1.D)
      const lc = lm.userData.lureClass || 'crank_shallow';
      const spdK = speedCad.rad / REEL_CADENCE.med.rad;
      let lureAnimMode = 'static', flareRad = 0;
      if (!o.reduced && F.phase !== 'snag') {
        if (lc === 'crank_shallow' || lc === 'crank_deep') {
          if (F.reel) {
            lm.rotation.x = Math.sin(s.envTime * 18 * Math.PI * 2) * 0.28;
            lm.rotation.z = lc === 'crank_deep' ? -0.34 : -0.22;
            lureAnimMode = 'crank_wobble';
          } else {
            lm.rotation.x = Math.sin(s.envTime * 2.4) * 0.04;
            lm.rotation.z = 0.10;
            lureAnimMode = 'crank_float';
          }
        } else if (lc === 'popper') {
          if (twitchImp > 0.01) {
            lm.rotation.z = -0.40 * twitchImp;
            lm.position.y -= 0.024 * twitchImp;
            lureAnimMode = 'popper_dip';
          } else {
            lm.rotation.z = F.reel ? -0.14 : Math.sin(s.envTime * 3.1) * 0.06;
            lm.position.y += Math.sin(s.envTime * 3.1) * 0.012;
            lureAnimMode = 'popper_bob';
          }
        } else if (lc === 'craw_jig' || lc === 'tube') {
          const hopK = Math.max(F.reel ? 0.65 : 0, twitchImp);
          lm.rotation.z = hopK > 0 ? (0.28 * hopK + Math.sin(s.envTime * 9) * 0.05 * hopK) : -0.06;
          if (hopK > 0) lm.position.y += 0.032 * hopK;
          flareRad = hopK > 0 ? -0.12 * hopK : (0.24 + Math.sin(s.envTime * 2.8) * 0.06);
          if (lm.userData.claws) {
            for (const cl of lm.userData.claws) {
              cl.rotation.y = cl.userData.baseRotY + cl.userData.sgn * flareRad;
              cl.rotation.z = flareRad * 0.45;
            }
          }
          if (lm.userData.tentacles) {
            for (const tn of lm.userData.tentacles) {
              tn.rotation.y = tn.userData.baseRotY + tn.userData.spreadY * flareRad;
              tn.rotation.z = Math.PI / 2 + tn.userData.spreadZ * flareRad;
            }
          }
          lureAnimMode = hopK > 0 ? 'bottom_hop' : 'bottom_flare';
        } else if (lc === 'swimbait') {
          const wagFreq = 14 * (F.reel ? spdK : 0.45);
          if (lm.userData.tail) lm.userData.tail.rotation.y = Math.sin(s.envTime * wagFreq) * (F.reel ? 0.50 : 0.16);
          lm.rotation.x = Math.sin(s.envTime * wagFreq * 0.5) * (F.reel ? 0.12 : 0.03);
          lureAnimMode = 'swimbait_wag';
        } else if (lc === 'spinnerbait') {
          s.lureBladeAng = (s.lureBladeAng || 0) + (F.reel ? speedCad.rad * 2.5 : 3.2) * o.dt;
          if (lm.userData.blade) lm.userData.blade.rotation.x = s.lureBladeAng;
          lm.rotation.x = F.reel ? Math.sin(s.envTime * 26) * 0.07 : 0;
          lureAnimMode = 'spinner_spin';
        } else if (lc === 'jerkbait') {
          const slashU = s.twitchT > 0
            ? Math.sin(clamp(s.twitchT / 0.11, 0.15, 0.85) * Math.PI)
            : (s.dartGlintT > 0 ? Math.sin(clamp(s.dartGlintT / 0.18, 0, 1) * Math.PI) : 0);
          if (slashU > 0.01) {
            lm.rotation.y = baseYaw + 0.45 * slashU * (s.jerkDir || 1);
            lm.rotation.x = 0.22 * slashU * (s.jerkDir || 1);
            lureAnimMode = 'jerk_slash';
          } else if (F.reel) {
            lm.rotation.y = baseYaw + Math.sin(s.envTime * 11 * spdK) * 0.16;
            lm.rotation.z = -0.10;
            lureAnimMode = 'jerk_swim';
          } else {
            lureAnimMode = 'jerk_suspend';
          }
        } else {
          // worm_finesse & egg_bead: subtle vertical quiver + current drift sway
          lm.rotation.z = Math.sin(s.envTime * 7.5) * 0.10;
          lm.rotation.y = baseYaw + (s.sc.current ? Math.sin(s.envTime * 4.2) * 0.15 : Math.sin(s.envTime * 3.1) * 0.05);
          lm.position.y += Math.sin(s.envTime * 3.8) * 0.008;
          lureAnimMode = 'finesse_quiver';
        }
        if (s.dartGlintT > 0 && lc !== 'jerkbait') lm.rotation.z += Math.sin((s.dartGlintT / 0.18) * Math.PI) * 0.25;
      } else {
        if (lm.userData.tail) lm.userData.tail.rotation.y = 0;
        if (lm.userData.claws) for (const cl of lm.userData.claws) { cl.rotation.y = cl.userData.baseRotY; cl.rotation.z = 0; }
        if (lm.userData.tentacles) for (const tn of lm.userData.tentacles) { tn.rotation.y = tn.userData.baseRotY; tn.rotation.z = Math.PI / 2; }
      }
      if (lm.userData.foulMesh) lm.userData.foulMesh.visible = !!F.fouled;
      lm.updateMatrixWorld(true);
      targetV.set(lm.userData.noseX || 0.04, 0, 0); lm.localToWorld(targetV);
      s.activeLure = {
        type: lureType, mesh: lm, nose: [targetV.x, targetV.y, targetV.z],
        anim: {
          mode: lureAnimMode,
          rotX: Math.round(lm.rotation.x * 1000) / 1000,
          rotY: Math.round((lm.rotation.y - baseYaw) * 1000) / 1000,
          rotZ: Math.round(lm.rotation.z * 1000) / 1000,
          bladeRotX: lm.userData.blade ? Math.round(lm.userData.blade.rotation.x * 1000) / 1000 : 0,
          tailRotY: lm.userData.tail ? Math.round(lm.userData.tail.rotation.y * 1000) / 1000 : 0,
          flareRad: Math.round(flareRad * 1000) / 1000,
        },
      };
      const snagActive = F.phase === 'snag' && F.snag && !F.snag.missed;
      hasTarget = true; sag = snagActive ? 0.04 : F.reel ? 0.08 : 0.45; tension = snagActive ? 0.72 : F.phase === 'snag' ? 0.35 : F.reel ? 0.3 : 0;
    } else {
      s.activeLure = null;
    }
    if (inFight) {
      const fi = F.fight; const [X, Z] = toW(fi.x, fi.y); tension = fi.tension;
      const fm = fishFor(s, fi.sp, fi.w); fm.visible = true;
      const arch = fm.userData.arch || fishArchetype(fi.sp, SPECIES[fi.sp]);
      const jumping = fi.jump > 0;
      // jump progress over this fish's own leap length (tailrace darters 0.58 s, gar 0.72 s), so u starts at 0 at the breach (W4-S2-04)
      const u = jumping ? clamp(1 - fi.jump / (fi.jumpDur || 0.7), 0, 1) : 0;
      const uG = jumping ? clamp(u + 0.16 * Math.sin(2 * Math.PI * u), 0, 1) : 0;
      let yy;
      if (jumping) {
        yy = 4 * uG * (1 - uG) * (0.8 + Math.sqrt(fi.w) * 0.35);
      } else {
        const bed = s.bedDepth(X, Z);
        const stK = clamp(fi.stamina, 0, 1);
        const deepFloor = arch.bottomHug ? Math.max(-bed + 0.60, arch.yDeep) : arch.yDeep;
        const baseY = lerp(arch.yShallow, deepFloor, clamp(0.30 + 0.55 * stK + (fi.surge > 0 ? 0.15 : 0), 0, 1));
        const clampedBase = clamp(baseY, Math.min(-0.25, -bed + 0.45), -0.25);
        const windK = fi.jumpWindup > 0 ? (1 - clamp(fi.jumpWindup / 0.4, 0, 1)) : 0;
        yy = windK > 0 ? lerp(clampedBase, -0.20, windK) : clampedBase;
      }
      // Smooth heading yaw interpolation (5.5-15 rad/s by archetype) + turn-banking roll
      const wantYaw = fi.heading >= 0 ? 0 : Math.PI;
      if (s.fishYaw == null) { s.fishYaw = wantYaw; s.fishRoll = 0; }
      else {
        const dYaw = ((wantYaw - s.fishYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        // 35 ms-capped step (no-op at >= 30 fps) so a slow frame still shows the turn instead of a 1-frame 180-deg snap
        const maxStep = arch.yawRate * clamp(o.dt, 0, 0.035);
        const step = clamp(dYaw, -maxStep, maxStep);
        s.fishYaw += step;
        const turnRate = o.dt > 1e-4 ? clamp(step / Math.max(1e-4, maxStep), -1, 1) : 0;
        s.fishRoll += (turnRate * arch.turnRoll - s.fishRoll) * Math.min(1, o.dt * 12);
      }
      const thrashYaw = jumping && !o.reduced ? Math.sin(s.envTime * 22) * 0.18 : 0;
      const jumpPitch = jumping ? (0.5 - uG) * 1.15 : 0;
      fm.position.set(X, yy, Z);
      if (jumping) {
        // 1.35x airborne read eased in over the first and out over the last 18% of the leap (fish sits at the waterline there),
        // so breach and re-entry no longer pop the plate 1.0x -> 1.35x in one frame (W4-S2-04)
        const magK = smooth01(u / JUMP_MAG_EDGE) * smooth01((1 - u) / JUMP_MAG_EDGE);
        const jumpMag = 1 + (JUMP_MAG - 1) * magK;
        s.jumpMag = Math.round(jumpMag * 1000) / 1000;
        const k = fishLen(fi.sp, fi.w) * jumpMag;
        // Velocity-coupled launch/plunge stretch (+-12%: +12% X / -12% Y at full launch & plunge speed, neutral 1.0 at apex hang; W4-S1-03 / WF-4 §1.C)
        const velK = o.reduced ? 0 : clamp(Math.abs(1 - 2 * uG), 0, 1);
        const stretchX = 1 + 0.12 * velK;
        const stretchY = 1 - 0.12 * velK;
        fm.scale.set(k * stretchX, k * stretchY, k);
        s.jumpStretch[0] = Math.round(stretchX * 1000) / 1000;
        s.jumpStretch[1] = Math.round(stretchY * 1000) / 1000;
      } else {
        s.jumpStretch[0] = 1; s.jumpStretch[1] = 1; s.jumpMag = 1;
      }
      fm.rotation.set(jumping ? 0 : s.fishRoll, s.fishYaw + thrashYaw, jumpPitch);
      fm.updateMatrixWorld(true);
      fm.material.uniforms.swim.value = jumping ? 1.8 : arch.id === 'temperate_open_water_runner' ? (fi.surge > 0 ? 2.2 : 1.6) : 1 + (fi.surge > 0 ? 1.2 : 0);
      fm.material.uniforms.murk.value = jumping ? 0 : 0.48;
      updateFishUniforms(s, fm, lt, o, arch, jumping, fi.surge > 0, hookLockActive);
      if (fi.jumpWindup > 0) {
        const wk = 1 - clamp(fi.jumpWindup / 0.4, 0, 1);
        if (wk >= 0.45 && !s.jumpBoilMid) {
          s.jumpBoilMid = true;
          addRipple(s, X, Z, 1.25, { delay: 0, style: 3 });
          if (!o.reduced) s.spray.burst(X, 0.04, Z, 8, 0.85, 1.35, 0.042);
        }
        if (!o.reduced) {
          s.jumpBubbleAcc = (s.jumpBubbleAcc || 0) + o.dt;
          if (s.jumpBubbleAcc >= 0.11) {
            s.jumpBubbleAcc -= 0.11;
            s.bubbles.burst(X, Math.min(-0.18, yy), Z, 3, { spreadR: 0.22, spreadY: 0.28, riseMin: 0.45, riseMax: 0.88 });
          }
        }
      } else {
        s.jumpBoilMid = false;
        s.jumpBubbleAcc = 0;
      }
      if (jumping && !s.wasJump) {
        // 3-Read Jump Breach: 40 ms dimple + rip[8] breach collar + 14 angled crown-fan quads clear of silhouette + 20 clamped droplets + submerged bubbles
        addRipple(s, X, Z, 1.35, { delay: 0.04, style: 0 });
        if (!o.reduced) {
          s.crowns.burst(X, 0.02, Z, 14, { rad0: 0.38, rad1: 1.22, w0: 0.25, h1: 1.02, dur: 0.28, tilt: 0.48 });
          s.spray.burst(X, 0.05, Z, 20, 1.9, 3.0, 0.06, { ringR: 0.34 });
          s.bubbles.burst(X, -0.22, Z, 6, { spreadR: 0.28 });
        }
        s.lastSplash = { kind: 'breach', crowns: o.reduced ? 0 : 14, droplets: o.reduced ? 0 : 20, delay: 0.04 };
      }
      if (!jumping && s.wasJump) {
        // 3-Read Jump Re-Entry: 1.15x wider re-entry collar + 15 crown-fan quads + 22 clamped droplets + submerged bubbles
        addRipple(s, X, Z, 1.80, { delay: 0.04, style: 0 });
        if (!o.reduced) {
          s.crowns.burst(X, 0.02, Z, 15, { rad0: 0.40, rad1: 1.40, w0: 0.27, h1: 0.90, dur: 0.30, tilt: 0.56 });
          s.spray.burst(X, 0.05, Z, 22, 2.1, 2.4, 0.062, { ringR: 0.36 });
          s.bubbles.burst(X, -0.28, Z, 8, { spreadR: 0.34 });
        }
        s.lastSplash = { kind: 'reentry', crowns: o.reduced ? 0 : 15, droplets: o.reduced ? 0 : 22, delay: 0.04 };
      }
      s.wasJump = jumping;
      if (!jumping && !o.reduced) {
        // fight surface ripples on the frame-time clock: one every 0.35 s while the fish holds, every 0.18 s in a surge,
        // the same count per second at 30, 60 or 144 fps (W4-S3-04); at most 2 per frame after a stall
        const ripPeriod = fi.surge > 0 ? FIGHT_RIP_SURGE_S : FIGHT_RIP_CALM_S;
        s.fightRipPeriod = ripPeriod;
        s.fightRipAcc = (s.fightRipAcc || 0) + o.dt;
        for (let k = 0; k < 2 && s.fightRipAcc >= ripPeriod; k++) {
          s.fightRipAcc -= ripPeriod; s.fightRipN++;
          addRipple(s, X, Z, 0.55 + (fi.surge > 0 ? 0.55 : 0));
        }
        if (s.fightRipAcc >= ripPeriod) s.fightRipAcc %= ripPeriod;
      }
      // Anchor line directly to the fish's mouth socket in world space
      targetV.set(arch.mouthX, 0.02, 0); fm.localToWorld(targetV);
      s.fishMouth[0] = targetV.x; s.fishMouth[1] = targetV.y; s.fishMouth[2] = targetV.z;
      hasTarget = true; sag = clamp(0.5 - tension * 0.6, 0, 0.5);
    } else if (F.phase === 'retrieve' && F.follow && F.lureP) {
      // a fish trailing the lure (seen through clear water and in the underwater view)
      const [X, Z] = toW(F.lureP.x + F.follow.ox, F.lureP.y); const dm = (F.lureP.depth || 0) * 0.3048;
      const fm = fishFor(s, F.follow.sp, 2.5); fm.visible = true; fm.position.set(X, -dm - 0.15, Z - 0.9);
      const arch = fm.userData.arch || fishArchetype(F.follow.sp, SPECIES[F.follow.sp]);
      fm.rotation.set(0, Math.atan2(-X, -Z) + Math.PI / 2 + Math.PI, 0); fm.material.uniforms.swim.value = 0.8; fm.material.uniforms.murk.value = 0.65;
      updateFishUniforms(s, fm, lt, o, arch, false, false);
      s.fishYaw = null; s.fishRoll = 0;
    } else if (s.fishMesh) { s.fishMesh.visible = false; s.wasJump = false; s.fishYaw = null; s.fishRoll = 0; }
    if (F.phase === 'landed' && F.catch) {
      const fm = fishFor(s, F.catch.sp, F.catch.w); fm.visible = true;
      const arch = fm.userData.arch || fishArchetype(F.catch.sp, SPECIES[F.catch.sp]);
      const uLift = o.reduced ? 1 : 1 - Math.pow(1 - clamp((s.landedT || 0) / 0.35, 0, 1), 3);
      const liftX = lerp(0.35, 0.25, uLift);
      const liftY = lerp(0.25, 1.6, uLift) + Math.sin(uLift * Math.PI) * 0.22;
      const liftZ = lerp(-2.4, -1.6, uLift);
      fm.position.set(liftX, liftY, liftZ); fm.rotation.set(0, Math.PI, lerp(0.55, 0.25, uLift)); fm.updateMatrixWorld(true);
      fm.material.uniforms.murk.value = 0; fm.material.uniforms.swim.value = 0.6;
      updateFishUniforms(s, fm, lt, o, arch, false, false);
      targetV.set(arch.mouthX, 0.02, 0); fm.localToWorld(targetV);
      s.fishMouth[0] = targetV.x; s.fishMouth[1] = targetV.y; s.fishMouth[2] = targetV.z;
      hasTarget = true; sag = 0;
    }
  }
  // rod bend follows the line: toward the target, harder with tension (zero per-frame Vector3 allocations)
  const bend = V.f.set(0, 0, 0);
  if (hasTarget) {
    const tipRest = V.e.copy(rodButt).addScaledVector(rodDir, 2.1);
    const pull = V.c.subVectors(targetV, tipRest).normalize();
    pull.addScaledVector(rodDir, -pull.dot(rodDir)); // keep only the part across the rod: that's what loads it into a curve
    if (pull.lengthSq() > 1e-8) pull.normalize();
    bend.copy(pull).multiplyScalar(0.08 + tension * (0.85 + 0.35 * s.rodUp));
    bend.y -= tension * 0.35;
  }
  const tip = s.rod.pose(rodButt, rodDir, 2.1, bend, s.reelAngle || 0, s.animTime, rs);
  if (s.snapTipDropPending) {
    s.snapTipDropPending = false;
    if (!o.reduced) s.spray.burst(tip.x, tip.y, tip.z, 6, 1.05, 1.35, 0.036);
  }
  let lineWidth = 1.5;
  let lineHex = 0xf6f3ec;
  let lineAlpha = 0.90;
  let lineDangerPulse = 0;
  let snapWhipActive = false;
  if (hasTarget) {
    s.lastTargetV.copy(targetV);
    if (hookLockActive) {
      sag = 0;
      lineWidth = 2.3;
      lineHex = 0xfff4d2;
      lineAlpha = 0.96;
    } else if (inFight && F.fight.jumpWindup > 0) {
      const wk = 1 - clamp(F.fight.jumpWindup / 0.4, 0, 1);
      sag = Math.min(sag, lerp(sag, 0.04, wk));
      lineWidth = 1.85;
      lineHex = 0xf2a541;
      lineAlpha = 0.95;
    } else if (tension > 0.85) {
      const over = clamp((tension - 0.85) / 0.25, 0, 1);
      lineDangerPulse = o.reduced ? 0.5 : (0.5 + 0.5 * Math.sin(s.animTime * 22));
      lineHex = 0xe85d4a;
      lineWidth = Math.round((1.85 + over * 0.45 + lineDangerPulse * 0.35) * 100) / 100;
      lineAlpha = 0.96;
    }
    s.line.visible = true; s.line.set(tip, targetV, sag);
    s.line.material.uniforms.res.value.set(o.W, o.H);
    s.line.material.uniforms.width.value = lineWidth;
    s.line.material.uniforms.col.value.set(lineHex);
    s.line.material.uniforms.alpha.value = lineAlpha;
  } else if (rawPhase === 'lost' && (s.snapWhipT || 0) > 0) {
    // 250 ms Strike Coral line-snap whip-recoil arc (W4-S3-02)
    snapWhipActive = true;
    const uWhip = clamp(1 - s.snapWhipT / 0.25, 0, 1);
    lineHex = 0xe85d4a;
    lineWidth = Math.round(lerp(2.4, 1.2, uWhip) * 100) / 100;
    lineAlpha = clamp(1 - uWhip * 0.85, 0.15, 0.96);
    s.line.visible = true;
    s.line.setWhip(tip, s.snapStart, uWhip, o.reduced);
    s.line.material.uniforms.res.value.set(o.W, o.H);
    s.line.material.uniforms.width.value = lineWidth;
    s.line.material.uniforms.col.value.set(lineHex);
    s.line.material.uniforms.alpha.value = lineAlpha;
    if (!justEnteredLost) s.snapWhipT = Math.max(0, s.snapWhipT - o.dt);
  } else {
    s.line.visible = false;
  }
  s.lastSnapWhipActive = snapWhipActive;
  if (s.hookZipT > 0) s.hookZipT = Math.max(0, s.hookZipT - o.dt);
  if (s.dartGlintT > 0) s.dartGlintT = Math.max(0, s.dartGlintT - o.dt);
  s.lastLineSag = Math.round(sag * 1000) / 1000;
  s.lastLineWidth = lineWidth;
  s.lastLineHex = lineHex;
  s.lastLineDangerPulse = Math.round(lineDangerPulse * 1000) / 1000;
  // ripples, spray, and world-first ecological sightlines (W2-S5-01 / W4-S1-04: eagle thermal bank + 4 s eased wingbeat, shad gravity hops, 1.8 s easeOutQuad jellyfish)
  if (o.eagle) {
    if (!s.eagle) { s.eagle = makeEagle3D(); s.scene.add(s.eagle); s.scene.userData.noRefl.push(s.eagle); }
    s.eagle.visible = true;
    const ea = o.reduced ? 0.35 : s.envTime * 0.38;
    const ex = Math.cos(ea) * 11.5, ez = -52 + Math.sin(ea) * 7.5;
    const ey = 12.2 + (o.reduced ? 0 : Math.sin(ea * 2) * 0.7);
    const bank = o.reduced ? 0.08 : clamp(Math.sin(ea) * 0.18, -0.18, 0.18);
    s.eagle.position.set(ex, ey, ez);
    s.eagle.rotation.set(0, Math.atan2(-Math.sin(ea) * 11.5, Math.cos(ea) * 7.5), bank);
    let flap = 0.10;
    if (!o.reduced) {
      const ePh = ((s.envTime % 4.0) + 4.0) % 4.0 / 4.0;
      if (ePh < 0.38) {
        const bu = ePh / 0.38;
        const env = Math.sin(bu * Math.PI);
        flap = 0.10 + Math.sin(bu * Math.PI * 4) * 0.22 * env;
      } else {
        const gu = (ePh - 0.38) / 0.62;
        flap = 0.10 + Math.sin(gu * Math.PI) * 0.04;
      }
    }
    s.eagle.userData.wingL.rotation.z = -flap;
    s.eagle.userData.wingR.rotation.z = flap;
    s.eagleAnim.bank = Math.round(bank * 1000) / 1000;
    s.eagleAnim.flap = Math.round(flap * 1000) / 1000;
  } else if (s.eagle) {
    s.eagle.visible = false;
  }
  if (s.school) {
    const cx = -1.2, cz = -18.5;
    const d = s.school.userData.dummy;
    const offs = s.school.userData.offsets;
    if (o.reduced) {
      s.school.visible = true;
      for (let i = 0; i < offs.length; i++) {
        const [ox2, oz2] = offs[i];
        d.position.set(cx + ox2, i < 4 ? 0.03 : -10, cz + oz2);
        d.rotation.set(0, i * 0.8, 0);
        d.scale.setScalar(i < 4 ? 1 : 0.001);
        d.updateMatrix();
        s.school.setMatrixAt(i, d.matrix);
      }
      s.school.instanceMatrix.needsUpdate = true;
    } else {
      const PERIOD = 3.8;
      const cyc = Math.floor(s.envTime / PERIOD);
      const ph = (s.envTime % PERIOD) / PERIOD;
      if (cyc !== s.schoolCycle) {
        s.schoolCycle = cyc;
        addRipple(s, cx - 1.1, cz - 0.3, 0.65);
        addRipple(s, cx + 0.9, cz + 0.4, 0.72);
      }
      if (ph < 0.34) {
        s.school.visible = true;
        const u = ph / 0.34;
        for (let i = 0; i < offs.length; i++) {
          const [ox2, oz2, lag] = offs[i];
          const lu = clamp((u - lag * 0.35) / 0.65, 0, 1);
          const luG = clamp(lu + 0.16 * Math.sin(2 * Math.PI * lu), 0, 1);
          const hop = lu > 0 && lu < 1 ? 4 * luG * (1 - luG) * 0.28 : -1;
          d.position.set(cx + ox2 + lu * 0.55, hop, cz + oz2);
          d.rotation.set(0, lu * 1.2 + i, (0.5 - luG) * 0.9);
          d.scale.setScalar(hop > -0.02 ? 1.15 : 0.001);
          d.updateMatrix();
          s.school.setMatrixAt(i, d.matrix);
        }
        s.school.instanceMatrix.needsUpdate = true;
      } else {
        s.school.visible = false;
      }
    }
  }
  s.jellyInUw = false;
  if (o.jellyActive) {
    if (!s.jelly) { s.jelly = makeJellyfish3D(); s.scene.add(s.jelly); s.scene.userData.noRefl.push(s.jelly); }
    s.jelly.visible = true;
    const jt = o.reduced ? 0 : s.envTime;
    let firstPulse = 0;
    for (let bi = 0; bi < s.jelly.userData.bells.length; bi++) {
      const jb = s.jelly.userData.bells[bi];
      const [bx0, by0, bz0] = jb.base;
      let pulse = 0;
      if (!o.reduced) {
        const ph = (((jt / 1.8) + jb.phase / (Math.PI * 2)) % 1 + 1) % 1;
        if (ph < 0.35) {
          const c = ph / 0.35;
          pulse = 1 - (1 - c) * (1 - c); // 1.8 s easeOutQuad contraction
        } else {
          const rec = (ph - 0.35) / 0.65;
          pulse = 1 - (1 - (1 - rec) * (1 - rec)); // easeOutQuad recovery
        }
      }
      if (bi === 0) firstPulse = pulse;
      const dp = o.reduced ? 0 : (pulse - 0.5) * 2;
      jb.node.position.set(bx0 + Math.sin(jt * 0.25 + jb.phase) * 0.35, by0 + Math.cos(jt * 0.7 + jb.phase) * 0.05 + (o.reduced ? 0 : pulse * 0.03), bz0 + Math.cos(jt * 0.2 + jb.phase) * 0.18);
      jb.node.scale.set(1 + dp * 0.14, 1 - dp * 0.12, 1 + dp * 0.14);
    }
    s.jellyAnim.pulse = Math.round(firstPulse * 1000) / 1000;
  } else if (s.jelly) {
    s.jelly.visible = false;
  }
  const wet = /rain|storm/.test(lt.sky), snow = lt.sky === 'snow';
  if ((wet || snow) && !s.precip) { s.precip = makePrecip(s.precipN); s.scene.add(s.precip); s.scene.userData.noRefl.push(s.precip); }
  if (s.precip) {
    const pu = s.precip.material.uniforms;
    s.precip.visible = (wet || snow) && !o.reduced; s.precip.position.set(cam.position.x, 0, cam.position.z);
    pu.time.value = s.envTime; pu.snow.value = snow ? 1 : 0; pu.amount.value = lt.sky === 'storm' ? 1 : 0.7; pu.light.value = 0.5 + lt.day * 0.5;
    pu.slant.value = precipSlant(o.weather && o.weather.wind);
  }
  const vfxLight = 0.45 + lt.day * 0.55;
  s.spray.step(o.dt);
  s.spray.material.uniforms.light.value = vfxLight;
  s.spray.material.uniforms.scale.value = o.H * 0.9;
  s.spray.material.uniforms.bodyCol.value.copy(wu.body.value);
  s.crowns.step(o.dt);
  s.crowns.material.uniforms.light.value = vfxLight;
  s.crowns.material.uniforms.bodyCol.value.copy(wu.body.value);
  s.bubbles.step(o.dt);
  s.bubbles.material.uniforms.light.value = vfxLight;
  s.bubbles.material.uniforms.scale.value = o.H * 0.7;
  wu.time.value = s.envTime; wu.ripTime.value = s.animTime; wu.reduced.value = o.reduced ? 1 : 0;
  // render: reflection pass (skipped strictly on stationary non-fighting frames), then the main scene
  const reflKey = `${Math.round(o.clock)}|${lt.sky}|${Math.round(lt.lampI * 100)}|${o.gen ? 1 : 0}|${s.fitKey}`;
  s.water.renderRefl(r, s.scene, cam, inFight, reflKey);
  r.render(s.scene, cam);
  s.lastMainCalls = r.info.render.calls;
  s.lastMainTris = r.info.render.triangles;
  s.uw = null;
  s.uwInfo = null;
  if (o.underwater && F && ((F.phase === 'retrieve' && F.lureP) || (F.phase === 'fight' && F.fight && !(F.fight.jump > 0)))) s.uw = renderUnderwater(s, r, o, F, lt);
  return true;
}

// Underwater camera inset: looks at the lure (or the hooked fish) from 0.45-0.55 m beside it, below the surface,
// with subtle lure rim light, visible s.line attachment, and s.spray/s.cross hidden (W2-S1-03 / CD-WF4-05).
const UW_FOG = { clear: [0.10, 0.32, 0.38], stained: [0.16, 0.26, 0.18], muddy: [0.30, 0.25, 0.16] };
// Where the tethered s.line actually lands inside the inset (W6-S1-03): walks the drawn line buffer back from its end in
// 5 mm steps through the inset camera and reports, in inset-local CSS px, the line end, the lure nose / fish mouth it ties
// to, the length of the unbroken projected run that leaves the end inside the inset, and probe points on that run at
// 8-26% of the inset's short side from the end, clear of the lure or fish head (with the run's local direction, kept
// 4 px inside the inset's edges). Pooled vectors only (W3-S4-04).
const UW_PROBE_K = [0.08, 0.115, 0.15, 0.185, 0.22, 0.255];
// The measurement only runs in automated browsers (the test harness sets navigator.webdriver), not in normal play.
const UW_MEASURE = typeof navigator !== 'undefined' && navigator.webdriver === true;
function measureUwLine(s, c, rect, fighting) {
  if (!s.line.visible) return null;
  c.updateMatrixWorld();
  const pos = s.line.geometry.attributes.position.array; const n = pos.length / 6;
  const P = V.uwP, Q = V.uwQ; const w = rect.w, h = rect.h;
  const toPx = (v) => { v.project(c); return (v.z > -1 && v.z < 1) ? [(v.x + 1) * 0.5 * w, (1 - v.y) * 0.5 * h] : null; };
  const inside = (p, m = 0) => !!p && p[0] >= m && p[0] <= w - m && p[1] >= m && p[1] <= h - m;
  const end = toPx(P.set(pos[(n - 1) * 6], pos[(n - 1) * 6 + 1], pos[(n - 1) * 6 + 2]));
  const a = fighting ? s.fishMouth : (s.activeLure && s.activeLure.nose);
  const anchor = a ? toPx(P.set(a[0], a[1], a[2])) : null;
  const r1 = (v) => Math.round(v * 10) / 10; const S = Math.min(w, h);
  let runPx = 0, prev = inside(end) ? end : null, walked = 0, next = 0; const samples = [];
  for (let i = n - 1; prev && i > 0 && walked < 3; i--) {
    const o = i * 6, q = (i - 1) * 6;
    // stop at the first vertex behind the inset camera's near plane: the ribbon shader's screen-space width is only
    // defined between vertices in front of the camera
    if (P.set(pos[q], pos[q + 1], pos[q + 2]).applyMatrix4(c.matrixWorldInverse).z > -c.near) break;
    const segL = Math.hypot(pos[q] - pos[o], pos[q + 1] - pos[o + 1], pos[q + 2] - pos[o + 2]);
    const steps = Math.max(1, Math.ceil(segL / 0.005));
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      const p = toPx(Q.set(lerp(pos[o], pos[q], u), lerp(pos[o + 1], pos[q + 1], u), lerp(pos[o + 2], pos[q + 2], u)));
      if (!inside(p)) { prev = null; break; }
      const dl = Math.hypot(p[0] - prev[0], p[1] - prev[1]); runPx += dl;
      while (next < UW_PROBE_K.length && runPx >= UW_PROBE_K[next] * S) {
        if (inside(p, 4) && dl > 1e-6) samples.push([r1(p[0]), r1(p[1]), Math.round((p[0] - prev[0]) / dl * 1000) / 1000, Math.round((p[1] - prev[1]) / dl * 1000) / 1000]);
        next++;
      }
      prev = p;
    }
    walked += segL;
  }
  return {
    endPx: end ? [r1(end[0]), r1(end[1])] : null,
    endInInset: inside(end),
    anchorPx: anchor ? [r1(anchor[0]), r1(anchor[1])] : null,
    gapPx: end && anchor ? r1(Math.hypot(end[0] - anchor[0], end[1] - anchor[1])) : null,
    runPx: r1(runPx),
    samples,
    widthPx: s.line.material.uniforms.width.value,
    hex: s.line.material.uniforms.col.value.getHex(),
  };
}
function renderUnderwater(s, r, o, F, lt) {
  const rect = o.underwater; const clarity = (o.weather && o.weather.clarity) || 'stained';
  const vis = { clear: 5.5, stained: 2.6, muddy: 1.1 }[clarity];
  const fighting = F.phase === 'fight';
  let X, Y, Z;
  const bedAt = (x, z) => -s.bedDepth(x, z);
  if (fighting) {
    [X, Z] = toW(F.fight.x, F.fight.y);
    const bedF = bedAt(X, Z);
    Y = (s.fishMesh && s.fishMesh.visible) ? Math.min(-0.18, Math.max(bedF + 0.35, s.fishMesh.position.y)) : -0.35;
  } else {
    [X, Z] = toW(F.lureP.x, F.lureP.y);
    Y = -(F.lureP.depth || 0) * 0.3048;
  }
  Y = Math.min(-0.15, Y);
  if (!s.uwCam) s.uwCam = new THREE.PerspectiveCamera(55, 1.5, 0.04, 80);
  const c = s.uwCam; const bed = bedAt(X, Z);
  const ox = fighting ? 0.32 : 0.30, oz = fighting ? 0.42 : 0.40;
  const camY = Math.min(-0.14, Math.max(bed + 0.25, Math.min(-0.18, Y + 0.08)));
  c.aspect = rect.w / rect.h; c.fov = 50; c.position.set(X + ox, camY, Z + oz); c.lookAt(X, Y, Z); c.updateProjectionMatrix();
  const camDist = Math.hypot(c.position.x - X, c.position.y - Y, c.position.z - Z);
  const fogc = UW_FOG[clarity].map((v) => v * (0.35 + 0.65 * lt.day));
  const uwFogD = (clarity === 'muddy' ? 1.25 : 0.85) / vis;
  const sky = s.sky.visible; const lampsVis = s.lamps ? s.lamps.visible : false; const garvanVis = s.garvanLights ? s.garvanLights.visible : false;
  const eagleVis = s.eagle ? s.eagle.visible : false; const schoolVis = s.school ? s.school.visible : false;
  const sprayVis = s.spray.visible, crownsVis = s.crowns.visible, crossVis = s.cross.visible, lineVis = s.line.visible;
  const covAboveVis = s.coverAbove ? s.coverAbove.visible : false;
  const treesVis = s.trees ? s.trees.visible : false;
  const terrainVis = s.terrain ? s.terrain.visible : false;
  const boatVis = s.boat ? s.boat.visible : false;
  const rodVis = s.rod ? s.rod.visible : false;
  s.sky.visible = false; s.water.mesh.visible = false; if (s.precip) s.precip.visible = false; s.ring.visible = false; s.rangeArc.visible = false;
  s.spray.visible = false; s.crowns.visible = false; s.cross.visible = false;
  if (s.bubbles.visible) s.bubbles.material.uniforms.scale.value = rect.h * 1.1;
  if (s.coverAbove) s.coverAbove.visible = false;
  if (s.trees) s.trees.visible = false;
  if (s.terrain) s.terrain.visible = false;
  if (s.boat) s.boat.visible = false;
  if (s.rod) s.rod.visible = false;
  if (s.lamps) s.lamps.visible = false;
  if (s.garvanLights) s.garvanLights.visible = false;
  if (s.eagle) s.eagle.visible = false;
  if (s.school) s.school.visible = false;
  // Keep s.line visibly attached underwater with viewport-scaled screen width
  if (lineVis) s.line.material.uniforms.res.value.set(rect.w, rect.h);
  // Subtle underwater rim glow (+ 180 ms subsurface twitch dart glint flash) on active lure
  const glintBoost = s.dartGlintT > 0 ? 0.55 * clamp(s.dartGlintT / 0.18, 0, 1) : 0;
  const activeLures = [];
  for (const k in s.lures) {
    const lm = s.lures[k];
    if (lm.visible && lm.userData.rimMat) {
      activeLures.push({ mat: lm.userData.rimMat, prev: lm.userData.rimMat.emissiveIntensity });
      lm.userData.rimMat.emissiveIntensity = 0.28 + glintBoost;
    }
  }
  // the two bells moved into the inset are saved into pooled vectors and restored after the pass (no per-frame clones, W3-S4-04)
  let savedJellies = 0;
  if (s.jelly && s.jelly.visible) {
    const bs = s.jelly.userData.bells;
    savedJellies = Math.min(2, bs.length);
    for (let i = 0; i < savedJellies; i++) V.jelly[i].copy(bs[i].node.position);
    bs[0].node.position.set(X - 0.26, Math.min(-0.18, Y + 0.08), Z - 0.14);
    bs[1].node.position.set(X + 0.22, Math.min(-0.22, Y - 0.06), Z - 0.22);
    s.jellyInUw = true;
  }
  const oldFog = s.scene.fog; V.fog.color.setRGB(...fogc, THREE.SRGBColorSpace); V.fog.density = uwFogD; s.scene.fog = V.fog;
  const fogMats = s.fogMats || (s.fogMats = [s.bank.material, s.terrain && s.terrain.material].filter(Boolean)); const saved = s.fogSaved || (s.fogSaved = fogMats.map(() => [0, new THREE.Color()]));
  fogMats.forEach((m, i) => { saved[i][0] = m.uniforms.fogD.value; saved[i][1].copy(m.uniforms.fogCol.value); m.uniforms.fogD.value = uwFogD; m.uniforms.fogCol.value.setRGB(...fogc, THREE.SRGBColorSpace); });
  if (s.fishMesh) { s.fishMurk = s.fishMesh.material.uniforms.murk.value; s.fishMesh.material.uniforms.murk.value = 0.12; s.fishMesh.material.uniforms.murkCol.value.setRGB(...fogc, THREE.SRGBColorSpace); }
  s.uwInfo = {
    dist: Math.round(camDist * 1000) / 1000,
    targetY: Math.round(Y * 1000) / 1000,
    camY: Math.round(camY * 1000) / 1000,
    bedY: Math.round(bed * 1000) / 1000,
    lineVis,
    line: UW_MEASURE ? measureUwLine(s, c, rect, fighting) : null, // test-only: no per-frame projection in normal play
    sprayHidden: !s.spray.visible,
    crownsHidden: !s.crowns.visible,
    crossHidden: !s.cross.visible,
    bubblesVis: !!s.bubbles.visible,
    bubblesActive: s.bubbles.activeCount(),
    bubblesMaxY: s.bubbles.maxY(),
    coverAboveHidden: !!(s.coverAbove && !s.coverAbove.visible),
    coverSubmergedVis: !!(s.coverSubmerged && s.coverSubmerged.visible),
    treesHidden: !!(s.trees && !s.trees.visible),
    terrainHidden: !!(s.terrain && !s.terrain.visible),
    boatHidden: !!(s.boat && !s.boat.visible),
    fogD: Math.round(uwFogD * 1000) / 1000,
    lureRim: activeLures.length ? activeLures[0].mat.emissiveIntensity : 0,
    drawCalls: 0,
    tris: 0,
  };
  const H = o.H; const y = H - rect.y - rect.h;
  r.setScissorTest(true); r.setScissor(rect.x, y, rect.w, rect.h); r.setViewport(rect.x, y, rect.w, rect.h);
  r.setClearColor(V.c2.setRGB(...fogc, THREE.SRGBColorSpace)); r.clear();
  r.render(s.scene, c);
  s.uwInfo.drawCalls = r.info.render.calls;
  s.uwInfo.tris = r.info.render.triangles;
  r.setScissorTest(false); r.setViewport(0, 0, o.W, o.H);
  s.scene.fog = oldFog; fogMats.forEach((m, i) => { m.uniforms.fogD.value = saved[i][0]; m.uniforms.fogCol.value.copy(saved[i][1]); });
  if (s.fishMesh && s.fishMurk != null) s.fishMesh.material.uniforms.murk.value = s.fishMurk;
  for (let i = 0; i < savedJellies; i++) s.jelly.userData.bells[i].node.position.copy(V.jelly[i]);
  for (const al of activeLures) al.mat.emissiveIntensity = al.prev;
  if (lineVis) s.line.material.uniforms.res.value.set(o.W, o.H);
  s.bubbles.material.uniforms.scale.value = o.H * 0.7;
  s.sky.visible = sky; s.water.mesh.visible = true; s.line.visible = lineVis; s.spray.visible = sprayVis; s.crowns.visible = crownsVis; s.cross.visible = crossVis;
  if (s.coverAbove) s.coverAbove.visible = covAboveVis;
  if (s.trees) s.trees.visible = treesVis;
  if (s.terrain) s.terrain.visible = terrainVis;
  if (s.boat) s.boat.visible = boatVis;
  if (s.rod) s.rod.visible = rodVis;
  if (s.lamps) s.lamps.visible = lampsVis;
  if (s.garvanLights) s.garvanLights.visible = garvanVis;
  if (s.eagle) s.eagle.visible = eagleVis;
  if (s.school) s.school.visible = schoolVis;
  return rect;
}
export const underwaterRect = () => (S3 && S3.uw) || null;
function addRipple(s, X, Z, k = 1, meta = null) {
  const idx = s.water.ripN++ % 8;
  s.water.uniforms.rip.value[idx].set(X, Z, s.animTime, k);
  s.water.uniforms.ripMeta.value[idx].set(
    meta && meta.delay != null ? meta.delay : 0,
    meta && meta.style != null ? meta.style : 0,
    meta && meta.dirX != null ? meta.dirX : 0,
    meta && meta.dirZ != null ? meta.dirZ : 0,
  );
}
export function splash3D(x, y, big, reduced) {
  if (!S3) return;
  const [X, Z] = toW(x, y);
  const red = reduced != null ? reduced : S3.reduced;
  addRipple(S3, X, Z, big ? 1.45 : 0.95, { delay: 0.04, style: 0 });
  if (!red) {
    S3.crowns.burst(X, 0.02, Z, big ? 14 : 7, big
      ? { rad0: 0.34, rad1: 1.18, w0: 0.25, h1: 0.96, dur: 0.28, tilt: 0.48 }
      : { rad0: 0.10, rad1: 0.54, w0: 0.15, h1: 0.44, dur: 0.22, tilt: 0.44 });
    S3.spray.burst(X, 0.05, Z, big ? 20 : 11, big ? 1.85 : 1.05, big ? 2.85 : 1.55, big ? 0.058 : 0.042, big ? { ringR: 0.30 } : null);
    S3.bubbles.burst(X, -0.18, Z, big ? 6 : 3, { spreadR: big ? 0.32 : 0.16 });
  }
  S3.lastSplash = { kind: big ? 'big' : 'cast', crowns: red ? 0 : (big ? 14 : 7), droplets: red ? 0 : (big ? 20 : 11), delay: 0.04 };
}
export function twitch3D(d, reduced) {
  if (!S3 || !d) return;
  const [X, Z] = toW(d.x, d.y);
  const red = reduced != null ? reduced : S3.reduced;
  const isTop = d.kind === 'top' || (d.depth || 0) < 0.25;
  if (isTop) {
    // Beat 1a: topwater popper spit + directional V-wake toward boat (0 ms delay)
    const dirX = -X, dirZ = -Z;
    addRipple(S3, X, Z, 0.78, { delay: 0, style: 0, dirX, dirZ });
    if (!red) {
      S3.crowns.burst(X, 0.02, Z, 4, { dirX, dirZ, spread: 0.55, rad0: 0.06, rad1: 0.44, w0: 0.11, h1: 0.30, dur: 0.18, tilt: 0.62 });
      S3.spray.burst(X, 0.05, Z, 5, 1.15, 1.35, 0.036, { dirX, dirZ, spread: 0.50 });
    }
    S3.lastVfxBeat = { beat: 'twitch', mode: 'topwater', crowns: red ? 0 : 4, droplets: red ? 0 : 5, bubbles: 0, delay: 0 };
  } else {
    // Beat 1b: 180 ms subsurface dart glint or 120 ms bottom-hop silt/bubble puff (0 above-water droplets)
    const isBottom = d.kind === 'bottom' || d.kind === 'tube';
    const dur = isBottom ? 0.12 : 0.18;
    S3.dartGlintT = dur;
    if (!red) {
      const yy = Math.min(-0.12, -(d.depth || 1) * 0.3048);
      S3.bubbles.burst(X, yy, Z, 4, { spreadR: 0.16, spreadY: 0.12 });
    }
    S3.lastVfxBeat = { beat: 'twitch', mode: isBottom ? 'bottom_hop' : 'subsurface_glint', crowns: 0, droplets: 0, bubbles: red ? 0 : 4, glintDur: dur, delay: 0 };
  }
}
export function bite3D(x, y, reduced) {
  if (!S3) return;
  const [X, Z] = toW(x, y);
  const red = reduced != null ? reduced : S3.reduced;
  // Beat 2: Frame-1 0 ms Strike Coral immediate surface strike boil (zero pre-pop delay per CD-WF4-01 / P-F05)
  addRipple(S3, X, Z, 1.15, { delay: 0, style: 1 });
  if (!red) {
    S3.crowns.burst(X, 0.02, Z, 5, { rad0: 0.08, rad1: 0.56, w0: 0.14, h1: 0.42, dur: 0.20, tilt: 0.46, tint: 0.85 });
    S3.spray.burst(X, 0.05, Z, 6, 1.0, 1.6, 0.042, { tint: 0.65 });
  }
  S3.lastVfxBeat = { beat: 'bite', delay: 0, style: 'coral', crowns: red ? 0 : 5, droplets: red ? 0 : 6 };
}
export function snag3D(x, y, mode = 'snag', reduced) {
  if (!S3) return;
  const [X, Z] = toW(x, y);
  const red = reduced != null ? reduced : S3.reduced;
  if (mode === 'pop') {
    // Beat 5b: Pop-Free success snaps cleanly to Dogwood Cream foam collar
    addRipple(S3, X, Z, 0.95, { delay: 0, style: 0 });
    if (!red) {
      S3.crowns.burst(X, 0.02, Z, 6, { rad0: 0.08, rad1: 0.48, w0: 0.13, h1: 0.36, dur: 0.20, tilt: 0.48 });
      S3.spray.burst(X, 0.05, Z, 8, 1.0, 1.45, 0.038);
    }
    S3.lastVfxBeat = { beat: 'snagPop', style: 'cream', delay: 0 };
  } else {
    // Beat 5a: 0.9 s Snag Pop-Free Strike Coral world pulse
    addRipple(S3, X, Z, 0.95, { delay: 0, style: 1 });
    S3.lastVfxBeat = { beat: 'snag', style: 'coral', delay: 0 };
  }
}
export function boil3D(x, y, kind = 'surge', reduced, heading = null) {
  if (!S3) return;
  const [X, Z] = toW(x, y);
  const red = reduced != null ? reduced : S3.reduced;
  if (kind === 'jump') {
    // Beat 4b: 0.40 s jumpWindup rising surface bulge + underwater bubble column
    addRipple(S3, X, Z, 1.35, { delay: 0, style: 3 });
    if (!red) {
      S3.crowns.burst(X, 0.02, Z, 6, { rad0: 0.14, rad1: 0.65, w0: 0.18, h1: 0.38, dur: 0.22, tilt: 0.52 });
      S3.spray.burst(X, 0.04, Z, 10, 0.95, 1.5, 0.045);
      S3.bubbles.burst(X, -0.35, Z, 10, { spreadR: 0.26, spreadY: 0.42, riseMin: 0.42, riseMax: 0.85 });
    }
    S3.lastVfxBeat = { beat: 'jumpWindup', style: 'bulge', bubbles: red ? 0 : 10, delay: 0 };
  } else if (kind === 'hook') {
    // Beat 3: 140 ms taut-line water-cut spray zip (sheared back toward boat + ripple k=0.9)
    S3.hookZipT = 0.14;
    const dirX = -X, dirZ = -Z;
    addRipple(S3, X, Z, 0.9, { delay: 0, style: 0, dirX, dirZ });
    if (!red) {
      S3.crowns.burst(X, 0.02, Z, 4, { dirX, dirZ, spread: 0.35, rad0: 0.08, rad1: 0.62, w0: 0.14, h1: 0.42, dur: 0.14, tilt: 0.68 });
      S3.spray.burst(X, 0.05, Z, 6, 1.35, 1.55, 0.04, { dirX, dirZ, spread: 0.32 });
    }
    S3.lastVfxBeat = { beat: 'hookZip', dur: 0.14, crowns: red ? 0 : 4, droplets: red ? 0 : 6, k: 0.9, delay: 0 };
  } else {
    // Beat 4a: 0.35 s surgeWindup directional swirl oriented along nextHeading
    const dirX = heading != null ? (heading >= 0 ? 1 : -1) : 1;
    const dirZ = 0.18;
    addRipple(S3, X, Z, 1.05, { delay: 0, style: 2, dirX, dirZ });
    if (!red) {
      S3.crowns.burst(X, 0.02, Z, 4, { dirX, dirZ, spread: 0.65, rad0: 0.14, rad1: 0.64, w0: 0.18, h1: 0.32, dur: 0.24, tilt: 0.65 });
      S3.spray.burst(X, 0.03, Z, 6, 0.85, 1.1, 0.038, { dirX, dirZ, spread: 0.60 });
    }
    S3.lastVfxBeat = { beat: 'surgeWindup', dirX, style: 'gold_swirl', crowns: red ? 0 : 4, droplets: red ? 0 : 6, delay: 0 };
  }
}
export function clearSpotSpray() { if (S3) { S3.spray.clear(); S3.crowns.clear(); S3.bubbles.clear(); } }
function updateFishUniforms(s, fm, lt, o, arch, jumping, surge, hookLockActive = false) {
  const u = fm.material.uniforms;
  u.time.value = o.reduced ? 0 : (hookLockActive ? (s.hookLockFishTime ?? s.envTime) : s.envTime);
  u.sunDir.value.copy(s.sun.position).normalize();
  u.light.value = clamp(0.35 + lt.day * 0.75, 0.42, 1.15);
  setC(u.rimCol.value, [lerp(lt.hor[0], lt.zen[0], 0.4), lerp(lt.hor[1], lt.zen[1], 0.4), lerp(lt.hor[2], lt.zen[2], 0.4)]);
  u.uFreq.value = (arch.uFreqGlide && !surge && !jumping) ? arch.uFreqGlide : arch.uFreq;
  u.uAmp.value = arch.uAmp;
  u.uHeadLock.value = arch.uHeadLock;
  u.uBendCap.value = jumping ? 0.075 : 0.25;
}
function fishFor(s, sp, w) {
  const painted = !!PLATES[sp];
  if (s.fishMesh && s.fishSp === sp && s.fishPainted === painted) { const k = fishLen(sp, w); s.fishMesh.scale.setScalar(k); return s.fishMesh; }
  if (s.fishMesh) { s.scene.remove(s.fishMesh); s.fishMesh.geometry.dispose(); s.fishMesh.material.dispose(); }
  const t = fishTexture(sp); const arch = fishArchetype(sp, SPECIES[sp]);
  const m = new THREE.Mesh(fishGeo(t.aspect, arch.thick, arch.vMin, arch.vMax, { uv: t.fit, cardAspect: t.cardAspect }), fishMaterial(t.tex));
  m.userData.arch = arch; m.renderOrder = 1; s.scene.add(m); s.fishMesh = m; s.fishSp = sp; s.fishPainted = t.painted;
  s.scene.userData.noRefl = s.scene.userData.noRefl.filter((o) => o.parent).concat([m]);
  m.scale.setScalar(fishLen(sp, w)); return m;
}
// body length (m) from weight: a rough length–weight fit, scaled up 1.6× so fish read at fishing distance
const fishLen = (sp, w) => clamp(0.24 * Math.cbrt(Math.max(0.2, w)) * (SPECIES[sp] ? SPECIES[sp].art.len : 1) * 1.6, 0.18, 1.8);

// screen ↔ spot space through the 3D camera (the water plane)
export function spotToScreen(x, y, depthFt = 0) {
  if (!S3) return null; const [X, Z] = toW(x, y); V.a.set(X, -depthFt * 0.3048, Z).project(S3.camera);
  return [(V.a.x + 1) / 2 * window.innerWidth, (1 - V.a.y) / 2 * window.innerHeight];
}
export function screenToSpot(px, py) {
  if (!S3) return null; V.v2.set(px / window.innerWidth * 2 - 1, -(py / window.innerHeight) * 2 + 1);
  V.ray.setFromCamera(V.v2, S3.camera); const hit = V.ray.ray.intersectPlane(V.plane, V.b); if (!hit) return null;
  return { x: hit.x / P + 0.5, y: hit.z / P + 1 };
}
export function screenToMaxArc(px, py) {
  if (!S3) return null; V.v2.set(px / window.innerWidth * 2 - 1, -(py / window.innerHeight) * 2 + 1);
  V.ray.setFromCamera(V.v2, S3.camera); const dir = V.ray.ray.direction;
  if (dir.z >= -0.05) return null;
  const len = Math.hypot(dir.x, dir.z) || 1;
  return { x: ROD.x + (dir.x / len) * MAX_CAST_D, y: ROD.y + (dir.z / len) * MAX_CAST_D };
}
export const spot3DFor = (lakeId, spotId) => !!(S3 && S3.lakeId === lakeId && S3.spotId === spotId);
export function spotBusy() { return !!(S3 && (S3.spray.busy() || S3.crowns.busy())); }
export function dropSpot() {
  if (S3) {
    S3.scene.environment = null;
    disposeTree(S3.scene);
    if (S3.water && S3.water.rt) { S3.water.rt.dispose(); GPU_STATS.rtDisposed++; }
    S3 = null;
  }
}
export function spotDebug() {
  if (!S3) return null;
  const p = S3.line.geometry.attributes.position.array;
  const rip = S3.water.uniforms.rip.value;
  const maxAge = S3.reduced ? 0.65 : 3.0;
  let activeRipples = 0;
  for (let i = 0; i < rip.length; i++) { const age = S3.animTime - rip[i].z; if (age >= 0 && age <= maxAge) activeRipples++; }
  let dam = null;
  if (S3.damInfo && S3.lastRect && S3.lastH > 0) {
    V.a.set(0, S3.damInfo.maxTopY, S3.damInfo.crestZ).project(S3.camera);
    const crestSy = (1 - V.a.y) / 2 * S3.lastH;
    dam = {
      ...S3.damInfo,
      crestScreenY: Math.round(crestSy * 10) / 10,
      skyClearanceRect: (crestSy - S3.lastRect.y) / S3.lastRect.h,
      skyClearanceFull: crestSy / S3.lastH,
    };
  }
  let bowBox = null;
  if (S3.boat && S3.lastRect && S3.lastW > 0 && S3.lastH > 0) {
    S3.boat.updateMatrixWorld(true);
    const invCam = S3.camera.matrixWorldInverse;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, cnt = 0;
    const R0 = S3.lastRect;
    S3.boat.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes.position) return;
      const pos = obj.geometry.attributes.position;
      const step = Math.max(1, Math.floor(pos.count / 120));
      for (let i = 0; i < pos.count; i += step) {
        V.a.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        V.b.copy(V.a).applyMatrix4(invCam);
        if (V.b.z > -0.25) continue;
        V.a.project(S3.camera);
        if (V.a.z < -1 || V.a.z > 1) continue;
        const sx = (V.a.x + 1) / 2 * S3.lastW;
        const sy = (1 - V.a.y) / 2 * S3.lastH;
        if (sy < R0.y || sy > R0.y + R0.h - 2) continue;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
        cnt++;
      }
    });
    if (cnt > 0) bowBox = { minX: Math.round(minX * 10) / 10, maxX: Math.round(maxX * 10) / 10, minY: Math.round(minY * 10) / 10, maxY: Math.round(maxY * 10) / 10 };
  }
  return {
    vis: S3.line.visible,
    a: [p[0], p[1], p[2]],
    b: [p[p.length - 3], p[p.length - 2], p[p.length - 1]],
    cam: S3.camera.position.toArray(),
    fightYawDeg: Math.round(((S3.fightYaw || 0) * 180 / Math.PI) * 100) / 100,
    camInfo: {
      fov: Math.round(S3.camera.fov * 100) / 100,
      fov0: Math.round((S3.fov0 || S3.camera.fov) * 100) / 100,
      zoom: Math.round((S3.zoom || 0) * 1000) / 1000,
      zoomCap: JUMP_FOV_ZOOM,
      fovZoomFrac: S3.fov0 ? Math.round((1 - S3.camera.fov / S3.fov0) * 1000) / 1000 : 0,
      fightYawDeg: Math.round(((S3.fightYaw || 0) * 180 / Math.PI) * 100) / 100,
      fightYawTau: FIGHT_YAW_TAU,
      camKickRad: Math.round((S3.lastCamKickRad || 0) * 10000) / 10000,
      hookKickT: Math.round((S3.hookKickT || 0) * 1000) / 1000,
      snapKickT: Math.round((S3.snapKickT || 0) * 1000) / 1000,
      snapKickDur: SNAP_KICK_DUR,
      snapHoldActive: !!S3.lastSnapHoldActive,
      snapRecoilT: Math.round((S3.snapRecoilT || 0) * 1000) / 1000,
      horizonRollRad: Math.round(Math.asin(clamp(S3.camera.matrixWorld.elements[1], -1, 1)) * 10000) / 10000,
    },
    bowBox,
    envTime: S3.envTime,
    animTime: S3.animTime,
    sprayActive: S3.spray.activeCount(),
    sprayBusy: S3.spray.busy(),
    activeRipples,
    vfx: {
      sprayMax: S3.spray.userData.max,
      sprayActive: S3.spray.activeCount(),
      crownsMax: S3.crowns.userData.max,
      crownsActive: S3.crowns.activeCount(),
      bubblesMax: S3.bubbles.userData.max,
      bubblesActive: S3.bubbles.activeCount(),
      bubblesMaxY: S3.bubbles.maxY(),
      bubblesCapY: S3.bubbles.userData.maxYCap,
      pointSizeRange: S3.spray.userData.pointSizeRange,
      pointSizeClamped: /clamp\([^\n]*1\.5,\s*18\.0\)/.test(S3.spray.material.vertexShader),
      bubbleSizeRange: S3.bubbles.userData.pointSizeRange,
      bubbleMaxAlpha: S3.bubbles.userData.maxAlpha,
      ripCurve: /3\.2\s*\*\s*\(1\.0\s*-\s*exp\(-age\s*\*\s*1\.65\)\)/.test(S3.water.mesh.material.fragmentShader) ? 'easeOutExpo' : 'linear',
      ripHas180msCrest: /1\.0\s*-\s*age\s*\/\s*0\.18/.test(S3.water.mesh.material.fragmentShader),
      noReflAll: !!(S3.scene.userData.noRefl && [S3.spray, S3.crowns, S3.bubbles, S3.precip, S3.ring, S3.cross, S3.rangeArc, S3.line].filter(Boolean).every((obj) => S3.scene.userData.noRefl.includes(obj))),
      precip: S3.precip ? { allocated: true, segments: S3.precip.geometry.attributes.position.count / 2, visible: !!S3.precip.visible, inNoRefl: !!(S3.scene.userData.noRefl && S3.scene.userData.noRefl.includes(S3.precip)), clearR: S3.precip.material.uniforms.clearR.value, ...S3.precip.userData.measure() } : { allocated: false, segments: 0 },
      fightRipples: S3.fightRipN || 0,
      fightRipPeriod: S3.fightRipPeriod || 0,
      allOwn: [S3.spray, S3.crowns, S3.bubbles].every((obj) => !!(obj.userData.own && obj.geometry.userData.own && obj.material.userData.own)),
      vfxDrawCallsMax: 3,
      vfxDrawCallsActive: (S3.spray.visible ? 1 : 0) + (S3.crowns.visible ? 1 : 0) + (S3.bubbles.visible ? 1 : 0),
      lastSplash: S3.lastSplash || null,
      lastVfxBeat: S3.lastVfxBeat || null,
      hookZipT: Math.round((S3.hookZipT || 0) * 1000) / 1000,
      dartGlintT: Math.round((S3.dartGlintT || 0) * 1000) / 1000,
      snapWhipActive: !!S3.lastSnapWhipActive,
      snapWhipT: Math.round((S3.snapWhipT || 0) * 1000) / 1000,
    },
    rodNormals: S3.rod.userData.normalsCount || 0,
    canopyShadow: S3.canopyShadow ? { ...S3.canopyShadow } : null,
    light: S3.lastLight || null,
    coverInfo: S3.coverInfo || null,
    coverBatches: S3.coverBatches || null,
    coverLive: {
      attached: !!(S3.cover && S3.cover.parent === S3.scene),
      aboveAttached: !!(S3.coverAbove && S3.coverAbove.parent === S3.cover),
      submergedAttached: !!(S3.coverSubmerged && S3.coverSubmerged.parent === S3.cover),
      aboveMeshes: S3.coverAbove ? S3.coverAbove.children.length : 0,
      submergedMeshes: S3.coverSubmerged ? S3.coverSubmerged.children.length : 0,
      aboveVisible: !!(S3.coverAbove && S3.coverAbove.visible),
      submergedVisible: !!(S3.coverSubmerged && S3.coverSubmerged.visible),
      noReflSubmerged: !!(S3.scene.userData.noRefl && S3.scene.userData.noRefl.includes(S3.coverSubmerged)),
    },
    grounding: S3.groundingInfo ? {
      ...S3.groundingInfo,
      houseMatSharedConcrete: !!(S3.houseMat && S3.houseMat.map && S3.houseMat.map.userData && S3.houseMat.map.userData.shared === true && !S3.houseMat.map.userData.own),
      houseWindowDuskI: (S3.houseMat && S3.houseMat.userData.sh) ? Math.round(S3.houseMat.userData.sh.uniforms.uDusk.value * 1000) / 1000 : 0,
    } : null,
    terrainPatch: S3.terrainPatch || null,
    perf: {
      mainCalls: S3.lastMainCalls || 0,
      mainTris: S3.lastMainTris || 0,
      nearTrees: S3.nearTreeCount || 0,
      farTrees: S3.farTreeCount || 0,
      farTreesInNoRefl: !!(S3.scene.userData.noRefl && S3.scene.userData.noRefl.includes(S3.farTrees)),
      treesVisible: !!(S3.trees && S3.trees.visible),
      terrainVisible: !!(S3.terrain && S3.terrain.visible),
      boatVisible: !!(S3.boat && S3.boat.visible),
      refl: S3.water && S3.water.reflStats ? { ...S3.water.reflStats } : null,
    },
    dam,
    riprap: S3.riprapInfo ? { ...S3.riprapInfo, instanceMeasuredSrgb: (() => {
      // measured: the green channel of every rock instanceColor on the GPU buffers (linear -> sRGB), not the build-time list
      let lo = 1, hi = 0, n = 0; const c = V.c2;
      S3.trees.traverse((m) => {
        if (!m.isInstancedMesh || !m.instanceColor || !m.material || !m.material.userData.riprapRock) return;
        for (let i = 0; i < m.count; i++) { m.getColorAt(i, c); const g = Math.pow(c.g, 1 / 2.4) * 1.055 - 0.055; if (g < lo) lo = g; if (g > hi) hi = g; n++; }
      });
      return n ? { n, range: [Math.round(lo * 1000) / 1000, Math.round(hi * 1000) / 1000] } : null;
    })() } : null,
    landmarks: {
      islandMarker: S3.landmarksInfo ? S3.landmarksInfo.islandMarker : null,
      islandMarkerScreen: S3.islandMarkerObj && S3.lastW > 0 && S3.lastH > 0 ? (() => {
        V.a.set(S3.islandMarkerObj.position.x, 2.75, S3.islandMarkerObj.position.z).project(S3.camera);
        return [Math.round((V.a.x + 1) / 2 * S3.lastW), Math.round((1 - V.a.y) / 2 * S3.lastH)];
      })() : null,
      novaculiteCount: S3.landmarksInfo ? S3.landmarksInfo.novaculiteCount : 0,
      garvanLightsPresent: !!(S3.landmarksInfo && S3.landmarksInfo.garvanLightsPresent),
      garvanLightsActive: !!(S3.garvanLights && S3.garvanLights.visible),
      garvanLightsCount: S3.landmarksInfo ? S3.landmarksInfo.garvanLightsCount : 0,
    },
    waterCfg: {
      reflMix: Math.round(S3.water.uniforms.reflMix.value * 1000) / 1000,
      reflTint: S3.water.uniforms.reflTint.value,
      fresCap: S3.water.uniforms.fresCap.value,
      current: S3.water.uniforms.current.value,
      isTailrace: S3.water.uniforms.isTailrace.value,
      gen: S3.water.uniforms.gen.value,
      flowAxis: /vec2\s+flow\s*=\s*vec2\(\s*current\s*\*\s*\(0\.4\s*\+\s*gen\s*\*\s*1\.6\)\s*\*\s*time\s*,\s*0\.0\s*\)/.test(S3.water.mesh.material.fragmentShader) ? '+X' : '+Z',
      hasCurrentStreaks: /foamK/.test(S3.water.mesh.material.fragmentShader),
      hasTailraceBoil: /boilFoam/.test(S3.water.mesh.material.fragmentShader),
      noFresnelBoost: /float\s+fres\s*=\s*min\(\s*0\.02\s*\+\s*0\.98/.test(S3.water.mesh.material.fragmentShader) && !/fres\s*\*\s*1\.25/.test(S3.water.mesh.material.fragmentShader),
    },
    fog: {
      active: !!(S3.scene.fog && S3.scene.fog.isFogExp2),
      density: S3.scene.fog ? Math.round(S3.scene.fog.density * 1e6) / 1e6 : 0,
      expectedDensity: Math.round((S3.lastFogD || 0) * 1e6) / 1e6,
    },
    foliage: {
      halfLambert: !!(S3.fol && S3.fol.userData.halfLambert),
      undersideLift: (S3.fol && S3.fol.userData.undersideLift) || 0,
      canopyMask: !!(S3.fol && S3.fol.userData.canopyMask),
      shaderMaskTint: !!(S3.fol && S3.fol.userData.sh && /mix\(\s*vec3\(\s*1\.0\s*\)\s*,\s*instanceColor\.xyz\s*,\s*uv\.x\s*\)/.test(S3.fol.userData.sh.vertexShader)),
      shaderMaskSway: !!(S3.fol && S3.fol.userData.sh && /max\(\s*position\.y\s*,\s*0\.0\s*\)\s*\*\s*uv\.x/.test(S3.fol.userData.sh.vertexShader)),
      bush: S3.bushInfo || null,
      maskCounts: (() => {
        const countGeo = (g) => {
          const uv = g && g.attributes && g.attributes.uv;
          if (!uv) return { bark: 0, canopy: 0, other: 0 };
          let bark = 0, canopy = 0, other = 0;
          for (let i = 0; i < uv.count; i++) {
            const u = uv.getX(i);
            if (u === 0) bark++; else if (u === 1) canopy++; else other++;
          }
          return { bark, canopy, other };
        };
        let oak = null, bush = null, grass = null;
        S3.trees.traverse((o) => {
          if (!o.isInstancedMesh || o.material !== S3.fol) return;
          if (o.geometry === MODELS.oak || o.geometry === MODELS.oak_bare) oak = countGeo(o.geometry);
          else if (!bush && o.geometry !== MODELS.pine && o.geometry !== MODELS.cedar && o.geometry.attributes.position.count <= 320) bush = countGeo(o.geometry);
        });
        if (S3.coverSubmerged) {
          S3.coverSubmerged.traverse((o) => {
            if (o.isInstancedMesh && o.material === S3.fol) grass = countGeo(o.geometry);
          });
        }
        return { oak, bush, grass };
      })(),
    },
    modularKit: (() => {
      let instCount = 0, negDet = 0, anisoCount = 0, leanCount = 0;
      const m4 = new THREE.Matrix4(), p0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3(), e0 = new THREE.Euler();
      S3.trees.traverse((o) => {
        if (!o.isInstancedMesh || !o.count) return;
        const n = Math.min(o.count, 40);
        for (let i = 0; i < n; i++) {
          o.getMatrixAt(i, m4);
          instCount++;
          if (m4.determinant() <= 0) negDet++;
          m4.decompose(p0, q0, s0);
          if (Math.abs(s0.x - s0.z) > 0.015 || Math.abs(s0.x - s0.y) > 0.015) anisoCount++;
          e0.setFromQuaternion(q0, 'YXZ');
          if (Math.abs(e0.x) > 0.005 || Math.abs(e0.z) > 0.005) leanCount++;
        }
      });
      return {
        bushVariants: S3.bushInfo ? S3.bushInfo.variants : 0,
        houseVariants: S3.groundingInfo ? (S3.groundingInfo.houseVariants || 0) : 0,
        houseMaxTris: S3.groundingInfo ? (S3.groundingInfo.houseMaxTris || 0) : 0,
        brushCedarGeosBuilt: S3.coverInfo ? (S3.coverInfo.brushCedarGeosBuilt || 0) : 0,
        instChecked: instCount,
        negDetCount: negDet,
        anisoCount,
        leanCount,
      };
    })(),
    rod: {
      phase: S3.rodPhase || 'aim',
      blankHex: S3.rod.userData.blankMat ? S3.rod.userData.blankMat.color.getHex(THREE.SRGBColorSpace) : null,
      gripHex: S3.rod.userData.gripMat ? S3.rod.userData.gripMat.color.getHex(THREE.SRGBColorSpace) : null,
      hasSkyRim: !!(S3.rod.userData.blankMat && S3.rod.userData.blankMat.userData.hasSkyRim),
      guideCount: S3.rod.userData.guideCount || 0,
      tris: S3.rod.userData.tris || 0,
      iblActive: !!(S3.scene.environment && S3.scene.environment === GFX.envMap),
      iblIntensity: S3.scene.environment ? S3.scene.environmentIntensity : 0,
      iblCount: GFX.envCount || 0,
      parallelTransport: !!S3.rod.userData.parallelTransport,
      buttOffX: S3.buttOffX || 0,
      buttOff: S3.buttOff ? S3.buttOff.slice() : [0, 0, 0],
      reelAngle: Math.round((S3.reelAngle || 0) * 1000) / 1000,
      reelVel: Math.round((S3.reelVel || 0) * 1000) / 1000,
      handleRotX: S3.rod.userData.handle ? Math.round(S3.rod.userData.handle.rotation.x * 1000) / 1000 : 0,
      landedLift: Math.round(clamp((S3.landedT || 0) / 0.35, 0, 1) * 1000) / 1000,
      windupHz: S3.lastWindupHz || 26,
      surgeFreqHz: S3.lastSurgeHz || 26 / Math.PI, // real tremor frequency in Hz (windupHz / PI), unrounded so tests can rebuild the waveform
      surgeAmp: S3.lastSurgeAmp || 0,
      hookLockActive: !!S3.lastHookLockActive,
      hookLockT: Math.round((S3.hookLockT || 0) * 1000) / 1000,
      hookLockDur: Math.round((S3.hookLockDur || 0) * 1000) / 1000,
      lineSag: S3.lastLineSag ?? 0,
      lineWidth: S3.lastLineWidth ?? 1.5,
      lineHex: S3.lastLineHex ?? 0xf6f3ec,
      lineDangerPulse: S3.lastLineDangerPulse ?? 0,
      sockets: S3.rod.userData.sockets ? { ...S3.rod.userData.sockets } : null,
      tip: S3.rod.userData.tip ? S3.rod.userData.tip.slice() : null,
    },
    lure: S3.activeLure ? (() => {
      const lm = S3.activeLure.mesh, n = S3.activeLure.nose;
      const le = [p[p.length - 3], p[p.length - 2], p[p.length - 1]];
      return {
        type: S3.activeLure.type,
        lureClass: lm.userData.lureClass,
        tris: lm.userData.tris,
        hasBlade: !!lm.userData.hasBlade,
        hasPaddleTail: !!lm.userData.hasPaddleTail,
        hasLip: !!lm.userData.hasLip,
        fouledVis: !!(lm.userData.foulMesh && lm.userData.foulMesh.visible),
        noseLineDist: Math.round(Math.hypot(le[0] - n[0], le[1] - n[1], le[2] - n[2]) * 10000) / 10000,
        anim: S3.activeLure.anim ? { ...S3.activeLure.anim } : null,
      };
    })() : null,
    uw: S3.uwInfo || null,
    boat: {
      liveryHullHex: S3.boat ? (S3.boat.userData.liveryHullHex ?? BOAT_LIVERY.hullHex) : BOAT_LIVERY.hullHex,
      defaultHullHex: BOAT_LIVERY.hullHex,
      defaultTrimHex: BOAT_LIVERY.trimHex,
      screenBacklit: !!(S3.boat && S3.boat.userData.screenBacklit),
      glbBoat: !!(S3.boat && MODELS.boat && (() => { let n = 0; S3.boat.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.userData && o.geometry.userData.shared === true) n++; }); return n > 0; })()),
      // live scene-graph read: every boat material with a non-black emissive (W3-S3-04)
      screenGlow: S3.boat ? (() => {
        const out = [];
        S3.boat.traverse((o) => {
          if (!o.isMesh || !o.material) return;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            if (m && m.emissive && m.emissiveIntensity > 0 && m.emissive.getHex() !== 0) out.push({ name: m.name || '', emissiveHex: m.emissive.getHex(), intensity: Math.round(m.emissiveIntensity * 1000) / 1000, shared: !!(m.userData && m.userData.shared) });
          }
        });
        return out;
      })() : null,
      sourceScreenEmissiveHex: MODELS.boat ? (() => {
        let hex = null;
        MODELS.boat.traverse((o) => {
          if (!o.isMesh || !o.material) return;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && m.name === 'screen' && m.emissive) hex = m.emissive.getHex();
        });
        return hex;
      })() : null,
      pos: S3.boat ? S3.boat.position.toArray().map((v) => Math.round(v * 1000) / 1000) : null,
      rot: S3.boat ? S3.boat.rotation.toArray().slice(0, 3).map((v) => Math.round(v * 10000) / 10000) : null,
      motion: S3.boatMotion ? { ...S3.boatMotion } : null,
    },
    cues: {
      eagleVis: !!(S3.eagle && S3.eagle.visible),
      eagleTris: S3.eagle ? (S3.eagle.userData.tris || 0) : 0,
      eagleAnim: S3.eagleAnim ? { ...S3.eagleAnim } : null,
      eaglePos: S3.eagle && S3.eagle.visible ? S3.eagle.position.toArray().map((v) => Math.round(v * 100) / 100) : null,
      eagleScreen: S3.eagle && S3.eagle.visible && S3.lastW > 0 && S3.lastH > 0 ? (() => {
        V.a.copy(S3.eagle.position).project(S3.camera);
        return [Math.round((V.a.x + 1) / 2 * S3.lastW), Math.round((1 - V.a.y) / 2 * S3.lastH)];
      })() : null,
      schoolPresent: !!S3.school,
      schoolVis: !!(S3.school && S3.school.visible),
      schoolTris: S3.school ? (S3.school.userData.tris || 0) : 0,
      schoolCycle: S3.schoolCycle,
      hasLedge: S3.water.uniforms.hasLedge.value > 0.5,
      ledgeZ: S3.water.uniforms.hasLedge.value > 0.5 ? Math.round(S3.water.uniforms.ledgeZ.value * 100) / 100 : null,
      jellyVis: !!(S3.jelly && S3.jelly.visible),
      jellyCount: S3.jelly ? S3.jelly.userData.bells.length : 0,
      jellyTris: S3.jelly ? (S3.jelly.userData.tris || 0) : 0,
      jellyInUw: !!S3.jellyInUw,
      jellyAnim: S3.jellyAnim ? { ...S3.jellyAnim } : null,
      wildlifeTrisTotal: (S3.eagle ? (S3.eagle.userData.tris || 0) : 0) + (S3.school ? (S3.school.userData.tris || 0) : 0) + (S3.jelly ? (S3.jelly.userData.tris || 0) : 0),
    },
    aimRing: {
      vis: S3.ring.visible,
      x: S3.ring.position.x,
      y: S3.ring.position.y,
      z: S3.ring.position.z,
      rangeArcVis: S3.rangeArc.visible,
      rangeArcOpacity: S3.rangeArc.material.opacity,
    },
    flightAnim: S3.flightAnim ? { ...S3.flightAnim } : null,
  };
}
export function fishDebug() {
  const m = S3 && S3.fishMesh; if (!m) return null;
  m.geometry.computeBoundingBox(); const bb = m.geometry.boundingBox; m.updateMatrixWorld();
  const pr = (x, y, z) => { const v = new THREE.Vector3(x, y, z).applyMatrix4(m.matrixWorld).project(S3.camera); return [Math.round((v.x + 1) / 2 * innerWidth), Math.round((1 - v.y) / 2 * innerHeight)]; };
  const u = m.material && m.material.uniforms;
  const arch = m.userData.arch;
  const lp = S3.line.geometry.attributes.position.array;
  const le = [lp[lp.length - 3], lp[lp.length - 2], lp[lp.length - 1]];
  const fm = S3.fishMouth || [0, 0, 0];
  return {
    sp: S3.fishSp, painted: !!S3.fishPainted, vis: m.visible,
    arch: arch ? arch.id : null,
    thick: m.geometry.userData.thick ?? null,
    vWin: m.geometry.userData.vWin ? m.geometry.userData.vWin.slice() : null,
    cardAspect: Math.round((bb.max.x - bb.min.x) / Math.max(1e-6, bb.max.y - bb.min.y) * 1000) / 1000,
    cardM: [Math.round((bb.max.x - bb.min.x) * m.scale.x * 1000) / 1000, Math.round((bb.max.y - bb.min.y) * m.scale.y * 1000) / 1000],
    fitUv: m.geometry.userData.fitUv ? m.geometry.userData.fitUv.map((v) => Math.round(v * 10000) / 10000) : null,
    mouthX: arch ? arch.mouthX : null,
    mouthWorld: fm.map((v) => Math.round(v * 1000) / 1000),
    lineEnd: le.map((v) => Math.round(v * 1000) / 1000),
    mouthLineDist: Math.round(Math.hypot(le[0] - fm[0], le[1] - fm[1], le[2] - fm[2]) * 10000) / 10000,
    wetSheen: !!(m.material && m.material.userData && m.material.userData.wetSheen),
    uniforms: u ? {
      time: Math.round(u.time.value * 1000) / 1000,
      swim: Math.round(u.swim.value * 100) / 100,
      light: Math.round(u.light.value * 1000) / 1000,
      murk: Math.round(u.murk.value * 100) / 100,
      uFreq: u.uFreq.value, uAmp: u.uAmp.value, uHeadLock: u.uHeadLock.value, uBendCap: u.uBendCap.value,
      sunDir: u.sunDir.value.toArray().map((v) => Math.round(v * 1000) / 1000),
    } : null,
    pos: m.position.toArray().map((v) => Math.round(v * 100) / 100), scale: m.scale.x, scaleVec: m.scale.toArray().map((v) => Math.round(v * 1000) / 1000), jumpStretch: S3.jumpStretch ? S3.jumpStretch.slice() : [1, 1], jumpMag: S3.jumpMag ?? 1, rot: m.rotation.toArray().slice(0, 3),
    min: pr(bb.min.x, bb.min.y, 0), max: pr(bb.max.x, bb.max.y, 0), bb: [bb.min.toArray(), bb.max.toArray()],
  };
}
