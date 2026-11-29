// Procedural props for the spot scene (metres): trees, rocks, docks/boathouses, laydowns, stumps, brush, grass,
// the rod, a screen-space fishing line, lures, a painted-plate fish and splash particles.
/* global THREE */
import { mergeGeo, markShared } from './util3d.js';
import { LOOK } from './sky.js';

let _shoreTex = null;
// Module-cached 256x256 RepeatWrapping procedural CanvasTextures for 3D boathouses & seawalls (0 KB bundle,
// userData.shared = true per CD-WF3-02, CD-WF3-04 & CD-WF6-04 — never disposed on spot switches).
export function shoreTextures() {
  if (_shoreTex) return _shoreTex;
  const make = (draw) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    draw(cv.getContext('2d'));
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    markShared(tex);
    return tex;
  };
  const prng = (seed) => { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
  // 1. Weathered cedar planks: warm sun-bleached slats, grain lines, plank gaps, subtle nail-line grime
  const cedar = make((x) => {
    const r = prng(101);
    x.fillStyle = '#ddd2be'; x.fillRect(0, 0, 256, 256);
    const rows = 8, rh = 256 / rows;
    for (let i = 0; i < rows; i++) {
      const y0 = i * rh;
      const v = Math.round(202 + (r() - 0.5) * 28);
      x.fillStyle = `rgb(${v + 12},${v + 2},${v - 14})`;
      x.fillRect(0, y0, 256, rh);
      for (let g = 0; g < 16; g++) {
        x.fillStyle = r() < 0.55 ? `rgba(74,54,36,${0.06 + r() * 0.10})` : `rgba(250,242,226,${0.05 + r() * 0.08})`;
        x.fillRect(0, y0 + r() * rh, 256, 1 + r() * 2);
      }
      // plank seam + nail-line grime
      x.fillStyle = 'rgba(42,30,20,0.44)'; x.fillRect(0, y0, 256, 2);
      const buttX = Math.floor((r() * 0.7 + 0.15) * 256);
      x.fillStyle = 'rgba(42,30,20,0.34)'; x.fillRect(buttX, y0, 2, rh);
      x.fillStyle = 'rgba(38,28,20,0.38)';
      for (const nx of [buttX - 6, buttX + 6]) for (const ny of [y0 + 8, y0 + rh - 8]) { x.beginPath(); x.arc(nx, ny, 1.5, 0, 7); x.fill(); }
    }
  });
  // 2. Matte corrugated / standing-seam metal roof ribs (neutral light base tinted by 4 regional roof vertex colors)
  const roof = make((x) => {
    const r = prng(203);
    x.fillStyle = '#dadcdc'; x.fillRect(0, 0, 256, 256);
    const ribs = 16, rw = 256 / ribs;
    for (let i = 0; i < ribs; i++) {
      const x0 = i * rw;
      const g = x.createLinearGradient(x0, 0, x0 + rw, 0);
      g.addColorStop(0.0, 'rgba(32,36,40,0.28)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.22)');
      g.addColorStop(0.55, 'rgba(220,224,226,0.06)');
      g.addColorStop(0.85, 'rgba(36,40,44,0.20)');
      g.addColorStop(1.0, 'rgba(26,30,34,0.30)');
      x.fillStyle = g; x.fillRect(x0, 0, rw, 256);
    }
    for (let i = 0; i < 42; i++) {
      x.fillStyle = r() < 0.5 ? `rgba(60,52,44,${0.04 + r() * 0.08})` : `rgba(248,246,240,${0.04 + r() * 0.07})`;
      x.fillRect(r() * 256, 0, 1.5 + r() * 5, 256);
    }
    x.fillStyle = 'rgba(30,34,38,0.22)'; x.fillRect(0, 126, 256, 2);
  });
  // 3. Streaked form-board concrete for seawalls (horizontal pour seams, vertical streaks, waterline mineral stain)
  const concrete = make((x) => {
    const r = prng(307);
    x.fillStyle = '#d4cec2'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 70; i++) {
      x.fillStyle = r() < 0.58 ? `rgba(68,62,52,${0.05 + r() * 0.12})` : `rgba(238,234,224,${0.05 + r() * 0.10})`;
      x.fillRect(r() * 256, 0, 2 + r() * 9, 256);
    }
    for (let y = 0; y < 256; y += 32) {
      x.fillStyle = 'rgba(54,48,40,0.22)'; x.fillRect(0, y, 256, 2);
      x.fillStyle = 'rgba(242,238,228,0.14)'; x.fillRect(0, y + 2, 256, 1.5);
    }
    // subtle dark wet/algae band at waterline bottom
    const wg = x.createLinearGradient(0, 186, 0, 256);
    wg.addColorStop(0, 'rgba(42,50,38,0)');
    wg.addColorStop(1, 'rgba(42,50,38,0.34)');
    x.fillStyle = wg; x.fillRect(0, 186, 256, 70);
  });
  // 4. Soft warm-grey Ouachita shale/novaculite riprap talus (sRGB 0.38-0.54, stroke alpha LOOK.riprap.strokeAlpha <= 0.20 per W3-S4-02 / CD-WF3-02)
  const riprapStrokeAlpha = LOOK.riprap.strokeAlpha;
  const riprap = make((x) => {
    const r = prng(409);
    x.fillStyle = '#7c776e'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 240; i++) {
      const g0 = Math.round(102 + r() * 34); // sRGB 0.40..0.53
      const cx = r() * 256, cy = r() * 256;
      const rx = 8 + r() * 12, ry = 5 + r() * 8, ang = r() * Math.PI;
      x.fillStyle = `rgb(${g0 + 4},${g0},${g0 - 5})`;
      x.strokeStyle = `rgba(46,42,36,${riprapStrokeAlpha})`;
      x.lineWidth = 0.85;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
        if (cx + ox < -24 || cx + ox > 280 || cy + oy < -24 || cy + oy > 280) continue;
        x.beginPath(); x.ellipse(cx + ox, cy + oy, rx, ry, ang, 0, Math.PI * 2); x.fill(); x.stroke();
      }
    }
  });
  riprap.userData.strokeAlpha = riprapStrokeAlpha;
  _shoreTex = { cedar, roof, concrete, riprap };
  return _shoreTex;
}
export function shoreTexDebug() {
  if (!_shoreTex) return { count: 0, keys: [], allShared: true };
  const keys = Object.keys(_shoreTex);
  const allShared = keys.every((k) => { const t = _shoreTex[k]; return !!(t && t.userData && t.userData.shared === true && !t.userData.own); });
  return { count: keys.length, keys, allShared };
}

// Scale BoxGeometry UVs proportionally to world metres so repeated cedar/roof/concrete tiles never stretch.
export function boxUV(geo, w, h, d, tileU = 2.0, tileV = tileU, fitV = false) {
  const uv = geo.attributes.uv;
  if (!uv || uv.count < 24) return geo;
  const faces = [
    [d / tileU, fitV ? 1 : h / tileV], // +X
    [d / tileU, fitV ? 1 : h / tileV], // -X
    [w / tileU, d / tileV],            // +Y
    [w / tileU, d / tileV],            // -Y
    [w / tileU, fitV ? 1 : h / tileV], // +Z
    [w / tileU, fitV ? 1 : h / tileV], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faces[f];
    for (let k = 0; k < 4; k++) {
      const idx = f * 4 + k;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

const rnd = (r, a, b) => a + r() * (b - a);
// colour each vertex of a geometry
function tint(geo, c) { const n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo; }
const C = (h) => new THREE.Color(h);
// a foliage blob with soft spherical normals and darker undersides (reads as a mass of leaves, not facets)
function blob(r, x, y, z, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail); const p = g.attributes.position, n = g.attributes.normal; const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i); const l = Math.hypot(vx, vy, vz) || 1; n.setXYZ(i, vx / l, vy / l, vz / l); const ao = 0.55 + 0.45 * (vy / l + 1) / 2; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.translate(x, y, z); return g;
}

// Encode a 1-bit canopy mask in UV.x (0 = bark, 1 = canopy/foliage/bush/grass) for foliageMaterial() (W3-P-N05).
export function setCanopyMask(geo, mask) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 2);
  if (mask) for (let i = 0; i < n; i++) a[i * 2] = mask;
  geo.setAttribute('uv', new THREE.BufferAttribute(a, 2));
  return geo;
}

// Wind-swayed instanced foliage material (vertex colours × masked instance colour, sway grows with height on canopy only,
// warm half-Lambert wrap 0.35 + 0.65*dotNL + sky-ambient underside lift 0.18 per W2-S1-02 / W3-S2-02 / W3-P-N05 / CD-WF3-05).
export function foliageMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.userData.halfLambert = true;
  m.userData.undersideLift = 0.18;
  m.userData.canopyMask = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.time = { value: 0 };
    sh.uniforms.wind = { value: 0.5 };
    sh.uniforms.uSkyAmb = { value: new THREE.Color(0.38, 0.44, 0.50) };
    m.userData.sh = sh;
    const colorVert = THREE.ShaderChunk.color_vertex.replace(
      'vColor.xyz *= instanceColor.xyz;',
      'vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, uv.x);',
    );
    sh.vertexShader = 'uniform float time; uniform float wind;\n' + sh.vertexShader
      .replace('#include <color_vertex>', colorVert)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float sway = (sin(time * 1.3 + ip.x * 0.37 + ip.z * 0.21) + 0.5 * sin(time * 2.7 + ip.z)) * wind * 0.02 * max(position.y, 0.0) * uv.x;
        transformed.x += sway; transformed.z += sway * 0.6;
      #endif`);
    const lambertPars = THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
      'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
      'float dotNL = 0.35 + 0.65 * saturate( dot( geometryNormal, directLight.direction ) );',
    );
    sh.fragmentShader = 'uniform vec3 uSkyAmb;\n' + sh.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>', lambertPars)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAmb * 0.18;`);
  };
  return m;
}
// Shortleaf pine (the Ouachitas' native pine): tall bare trunk, a high irregular crown.
export function pineGeo() {
  const parts = [setCanopyMask(tint(new THREE.CylinderGeometry(0.12, 0.22, 9, 5).translate(0, 4.5, 0), C(0x4a3626)), 0)];
  // clumped needle masses on a high crown
  const cl = [[0, 10.2, 0, 1.9], [1.2, 9.4, 0.5, 1.3], [-1.1, 9.6, -0.4, 1.4], [0.4, 11.6, -0.3, 1.4], [-0.5, 12.6, 0.3, 1.0], [0.9, 8.6, -0.8, 1.0]];
  for (const [x, y, z, r] of cl) { const g = setCanopyMask(blob(r, x, y, z, 1), 1); const c = g.attributes.color; for (let i = 0; i < c.count; i++) { const a = c.getX(i); c.setXYZ(i, a * 0.17, a * 0.29, a * 0.17); } parts.push(g); }
  return mergeGeo(parts);
}
// Oak / hickory: a rounded crown of a few blobs.
export function hardwoodGeo() {
  const parts = [setCanopyMask(tint(new THREE.CylinderGeometry(0.16, 0.3, 5, 5).translate(0, 2.5, 0), C(0x4d3b2b)), 0)];
  const blobs = [[0, 6.2, 0, 2.6], [1.3, 5.4, 0.4, 1.9], [-1.2, 5.6, -0.3, 2.0], [0.3, 7.2, -0.8, 1.7], [-0.4, 5.0, 1.2, 1.6]];
  for (const [x, y, z, r] of blobs) parts.push(setCanopyMask(blob(r, x, y, z), 1));
  return mergeGeo(parts);
}
// Eastern redcedar (also the brush-pile cedar).
export function cedarGeo() {
  return mergeGeo([setCanopyMask(tint(new THREE.CylinderGeometry(0.1, 0.16, 2, 5).translate(0, 1, 0), C(0x5a4030)), 0), setCanopyMask(tint(new THREE.ConeGeometry(1.4, 5.5, 8).translate(0, 4.2, 0), C(0x2c4a30)), 1)]);
}
// Canopy shadow map (W3-S4-04): tree crowns painted top-down into a 512x320 canvas covering X -150..150, Z -170..20.
// One direct pass per list, in the old order (pines, then hardwoods, then cedars, then bushes) with the old radii
// (pine crowns 2.4 m x s, broadleaf and cedar crowns 3.4 m x s), so the image is unchanged and the bake is O(N), not
// O(N^2) from a pines.includes(t) lookup per tree. Returns measured counts of what it painted.
export function paintCanopyShadow(shx, pines, hards, cedars, bushes) {
  const W = shx.canvas ? shx.canvas.width : 512, Hh = shx.canvas ? shx.canvas.height : 320;
  shx.fillStyle = '#000'; shx.fillRect(0, 0, W, Hh);
  const out = { pines: 0, broad: 0, bushes: 0, visits: 0 };
  const crown = (t, radM) => {
    out.visits++;
    if (t.x < -160 || t.x > 160 || t.z < -180 || t.z > 25) return false;
    const px = (t.x + 150) / 300 * W, py = (t.z + 170) / 190 * Hh, rr = radM * t.s / 300 * W;
    const g = shx.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    shx.fillStyle = g; shx.beginPath(); shx.arc(px, py, rr, 0, 7); shx.fill();
    return true;
  };
  for (let i = 0; i < pines.length; i++) if (crown(pines[i], 2.4)) out.pines++;
  for (const list of [hards, cedars]) for (let i = 0; i < list.length; i++) if (crown(list[i], 3.4)) out.broad++;
  for (let i = 0; i < bushes.length; i++) {
    const b = bushes[i]; out.visits++;
    shx.fillStyle = 'rgba(255,255,255,0.25)'; shx.beginPath(); shx.arc((b.x + 150) / 300 * W, (b.z + 170) / 190 * Hh, b.s * 1.2 / 300 * W, 0, 7); shx.fill();
    out.bushes++;
  }
  return out;
}
// Understory bush: asymmetric low-poly organic shrub cluster (<= 140 tris, breaking up spherical blob silhouettes per W2-S1-02).
function shrubLobe(rx, ry, rz, ox, oy, oz, seed) {
  let s = seed * 9301 + 17;
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
    const k = 0.68 + r() * 0.56;
    const flatY = vy < -0.2 ? vy * 0.45 : vy * (0.82 + r() * 0.36);
    p.setXYZ(i, vx * rx * k + ox, flatY * ry + oy, vz * rz * k + oz);
    const ao = 0.60 + 0.40 * Math.max(0, Math.min(1, (vy + 1) * 0.5));
    col[i * 3] = ao * 0.94; col[i * 3 + 1] = ao * 0.96; col[i * 3 + 2] = ao * 0.90;
  }
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return setCanopyMask(g, 1);
}
export function bushGeo(variant = 0) {
  const v = ((variant | 0) % 3 + 3) % 3;
  if (v === 1) {
    // Low sprawling streamside alder/fern mound (100 tris <= 140)
    return mergeGeo([
      shrubLobe(1.12, 0.44, 0.82, 0.0, 0.34, 0.0, 11),
      shrubLobe(0.76, 0.38, 0.62, 0.78, 0.28, 0.18, 12),
      shrubLobe(0.70, 0.40, 0.58, -0.72, 0.30, -0.20, 13),
      shrubLobe(0.56, 0.50, 0.54, 0.14, 0.52, -0.44, 14),
      shrubLobe(0.54, 0.36, 0.60, -0.22, 0.26, 0.52, 15),
    ]);
  }
  if (v === 2) {
    // Upright asymmetrical viburnum/sapling clump (80 tris <= 140)
    return mergeGeo([
      shrubLobe(0.76, 0.74, 0.66, 0.0, 0.62, 0.0, 21),
      shrubLobe(0.58, 0.62, 0.52, 0.52, 0.52, -0.26, 22),
      shrubLobe(0.54, 0.48, 0.62, -0.48, 0.38, 0.30, 23),
      shrubLobe(0.46, 0.58, 0.44, 0.18, 0.92, 0.22, 24),
    ]);
  }
  // Broad irregular dogwood/sumac cluster (100 tris <= 140)
  return mergeGeo([
    shrubLobe(0.95, 0.58, 0.72, 0.0, 0.48, 0.0, 1),
    shrubLobe(0.68, 0.48, 0.54, 0.64, 0.36, 0.24, 2),
    shrubLobe(0.62, 0.44, 0.66, -0.58, 0.34, -0.22, 3),
    shrubLobe(0.52, 0.62, 0.46, -0.18, 0.68, 0.36, 4),
    shrubLobe(0.58, 0.42, 0.48, 0.26, 0.32, -0.50, 5),
  ]);
}
// Build an indexed low-poly box with optional top/bottom caps (saves hidden tris so 3 house variants stay <= 80 tris).
function openBox(w, h, d, { top = false, bottom = false, tileU = 2.5, tileV = 2.5, tagUv = null, col = null, tx = 0, ty = 0, tz = 0 } = {}) {
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const ps = [], ns = [], uvs = [], idx = [];
  const addQuad = (a, b, c, e, n, su, sv) => {
    const o = ps.length / 3;
    ps.push(...a, ...b, ...c, ...e);
    for (let k = 0; k < 4; k++) ns.push(...n);
    if (tagUv) { for (let k = 0; k < 4; k++) uvs.push(tagUv[0], tagUv[1]); }
    else uvs.push(0, 0, su, 0, su, sv, 0, sv);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  // +Z front, -Z back, +X right, -X left
  addQuad([-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd], [0, 0, 1], w / tileU, h / tileV);
  addQuad([hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd], [0, 0, -1], w / tileU, h / tileV);
  addQuad([hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd], [1, 0, 0], d / tileU, h / tileV);
  addQuad([-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd], [-1, 0, 0], d / tileU, h / tileV);
  if (top) addQuad([-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd], [0, 1, 0], w / tileU, d / tileV);
  if (bottom) addQuad([-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd], [0, -1, 0], w / tileU, d / tileV);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  if (tx || ty || tz) g.translate(tx, ty, tz);
  return col != null ? tint(g, C(col)) : g;
}
function tagUvGeo(geo, u, v) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = u; a[i * 2 + 1] = v; }
  geo.setAttribute('uv', new THREE.BufferAttribute(a, 2));
  return geo;
}
function tagQuad(w, h, x, y, z, col, tagUv, rotY = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return tagUvGeo(tint(g, C(col)), tagUv[0], tagUv[1]);
}
function deckRailingParts(deckW, deckD, deckTopY, deckCenterZ, col = 0x6f5438) {
  const rH = 1.00, zFront = deckCenterZ + deckD / 2 - 0.06, hw = deckW / 2 - 0.06;
  const topY = deckTopY + rH - 0.05, postY = deckTopY + rH / 2;
  return [
    tagQuad(deckW, 0.11, 0, topY, zFront, col, [-1, 1], 0),
    tagQuad(deckD, 0.11, hw, topY, deckCenterZ, col, [-1, 1], Math.PI / 2),
    tagQuad(deckD, 0.11, -hw, topY, deckCenterZ, col, [-1, 1], -Math.PI / 2),
    tagQuad(0.11, rH, -hw, postY, zFront, col, [-1, 1], 0),
    tagQuad(0.11, rH, hw, postY, zFront, col, [-1, 1], 0),
    tagQuad(0.10, rH, -hw * 0.36, postY, zFront, col, [-1, 1], 0),
    tagQuad(0.10, rH, hw * 0.36, postY, zFront, col, [-1, 1], 0),
  ];
}
function concretePier(x, z, topY = 1.2) {
  const h = topY + 4.0;
  const g = new THREE.CylinderGeometry(0.28, 0.30, h, 3, 1, true);
  g.translate(x, topY - h / 2, z);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.8, uv.getY(i) * (h / 2.4));
  return tint(g, C(0xb8b2a6));
}

// Shared-concrete instanced material for hillside lake houses: maps shared formboard_concrete onto foundation skirts
// (uv.x >= 0), tints siding walls by instanceColor (uv = -1,0), and illuminates 2800K dusk window bays (uv.x < -1.5)
// when lt.day < 0.35 (W3-S3-02 / CD-WF3-02 / CD-WF3-04).
export function houseMaterial() {
  const stex = shoreTextures();
  const m = new THREE.MeshLambertMaterial({ map: stex.concrete, vertexColors: true });
  m.userData.houseMat = true;
  m.userData.skirtTextured = true;
  m.userData.duskWindows = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDusk = { value: 0 };
    m.userData.sh = sh;
    const colorVert = THREE.ShaderChunk.color_vertex.replace(
      'vColor.xyz *= instanceColor.xyz;',
      'float houseWall = step(-1.5, uv.x) * step(uv.x, -0.5) * step(uv.y, 0.5); vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, houseWall);',
    );
    sh.vertexShader = 'varying vec2 vHouseTag;\n' + sh.vertexShader
      .replace('#include <color_vertex>', colorVert)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvHouseTag = uv;');
    sh.fragmentShader = 'uniform float uDusk;\nvarying vec2 vHouseTag;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vMapUv );
        float isSkirt = step(0.0, vHouseTag.x);
        diffuseColor.rgb *= mix(vec3(1.0), sampledDiffuseColor.rgb, isSkirt);
      #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float isWin = step(vHouseTag.x, -1.5);
        totalEmissiveRadiance += vec3(0.95, 0.54, 0.16) * isWin * uDusk * 1.25;`);
  };
  return m;
}

// 3 modular skirted lake-house configs (hip-roof, ranch gable, steep A-frame), each <= 80 tris with a 4.0 m
// concrete/stone foundation skirt below y=0, grounded deck piers, 2.10 m entry door, 1.20x1.10 m dusk-lit window
// bays, and 1.00 m deck railings, facing +z (W3-S4-02 / W3-S3-01 / W3-S3-02).
export function houseGeo(variant = 0) {
  const v = ((variant | 0) % 3 + 3) % 3;
  const winCol = 0x3b4d5e, doorCol = 0x4f3624;
  let out;
  if (v === 1) {
    // Variant 1: Ranch gable lake cabin (70 tris <= 80)
    const skirt = openBox(10.8, 4.1, 5.9, { tileU: 2.6, tileV: 2.2, col: 0xc2bcb0, ty: -1.95 });
    const pierL = concretePier(-4.1, 5.0, 1.15), pierR = concretePier(4.1, 5.0, 1.15);
    const walls = openBox(11.0, 3.6, 6.0, { tagUv: [-1, 0], col: 0xffffff, ty: 1.8 });
    const roof = tagUvGeo(tint(new THREE.CylinderGeometry(3.8, 3.8, 11.6, 3, 1).rotateY(Math.PI / 2).rotateZ(Math.PI / 2).scale(1, 0.55, 1).translate(0, 4.65, 0), C(0x4e5952)), -1, 1);
    const deck = openBox(9.2, 0.3, 2.6, { top: true, tagUv: [-1, 1], col: 0x8e6f4c, ty: 1.1, tz: 4.1 });
    const door = tagQuad(1.0, 2.1, 0, 2.30, 3.04, doorCol, [-1, 1]);
    const winL = tagQuad(1.2, 1.1, -3.1, 2.45, 3.04, winCol, [-2, 1]);
    const winR = tagQuad(1.2, 1.1, 3.1, 2.45, 3.04, winCol, [-2, 1]);
    out = mergeGeo([skirt, pierL, pierR, walls, roof, deck, door, winL, winR, ...deckRailingParts(9.2, 2.6, 1.25, 4.1)]);
  } else if (v === 2) {
    // Variant 2: Steep A-frame Ouachita chalet (64 tris <= 80)
    const skirt = openBox(7.8, 4.1, 7.6, { tileU: 2.6, tileV: 2.2, col: 0xbcb6aa, ty: -1.95 });
    const pierL = concretePier(-2.9, 5.8, 1.15), pierR = concretePier(2.9, 5.8, 1.15);
    const aframe = tagUvGeo(tint(new THREE.CylinderGeometry(4.6, 4.6, 8.0, 3, 1).rotateY(Math.PI).rotateX(Math.PI / 2).translate(0, 2.3, 0), C(0x5b4a3d)), -1, 1);
    const front = tagQuad(4.2, 3.3, 0, 1.75, 4.04, 0xf2ece0, [-1, 0]);
    const deck = openBox(6.8, 0.3, 2.8, { top: true, tagUv: [-1, 1], col: 0x886846, ty: 1.1, tz: 5.0 });
    const door = tagQuad(1.0, 2.1, 0, 2.30, 4.08, doorCol, [-1, 1]);
    const winL = tagQuad(1.2, 1.1, -1.35, 2.55, 4.08, winCol, [-2, 1]);
    const winR = tagQuad(1.2, 1.1, 1.35, 2.55, 4.08, winCol, [-2, 1]);
    out = mergeGeo([skirt, pierL, pierR, aframe, front, deck, door, winL, winR, ...deckRailingParts(6.8, 2.8, 1.25, 5.0)]);
  } else {
    // Variant 0: Hip-roof lake house (66 tris <= 80)
    const skirt = openBox(8.9, 4.1, 6.9, { tileU: 2.6, tileV: 2.2, col: 0xc6c0b4, ty: -1.95 });
    const pierL = concretePier(-3.1, 5.9, 1.25), pierR = concretePier(3.1, 5.9, 1.25);
    const walls = openBox(9.0, 4.5, 7.0, { tagUv: [-1, 0], col: 0xffffff, ty: 2.25 });
    const roof = tagUvGeo(tint(new THREE.CylinderGeometry(0.01, 6.2, 3.0, 4, 1, true).rotateY(Math.PI / 4).scale(1.05, 1, 0.82).translate(0, 5.9, 0), C(0x5a4a42)), -1, 1);
    const deck = openBox(7.0, 0.3, 3.0, { top: true, tagUv: [-1, 1], col: 0x8a6a48, ty: 1.2, tz: 4.8 });
    const door = tagQuad(1.0, 2.1, 0, 2.40, 3.54, doorCol, [-1, 1]);
    const winL = tagQuad(1.2, 1.1, -2.35, 2.65, 3.54, winCol, [-2, 1]);
    const winR = tagQuad(1.2, 1.1, 2.35, 2.65, 3.54, winCol, [-2, 1]);
    out = mergeGeo([skirt, pierL, pierR, walls, roof, deck, door, winL, winR, ...deckRailingParts(7.0, 3.0, 1.35, 4.8)]);
  }
  out.userData.houseDetails = { variant: v, doorH: 2.1, windowCount: 2, windowSize: [1.2, 1.1], railH: 1.0, skirtConcrete: true, skirtMinY: -4.0 };
  return out;
}
// Novaculite and sandstone rocks.
export function rockGeo(seed = 1) {
  let s = seed * 9301; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const g = new THREE.IcosahedronGeometry(1, 1); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 0.75 + r() * 0.45; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.7, p.getZ(i) * k); }
  g.computeVertexNormals(); return tint(g, C(0xffffff));
}

// A scatter of instances: items [{x, y, z, s, sx, sy, sz, rx, ry, rz, c}] -> InstancedMesh with per-instance colour.
// Strictly enforces positive scales (no negative-scale mirroring on single-sided meshes per CD-WF3-04).
export function scatter(geo, mat, items) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length)); const o = new THREE.Object3D();
  items.forEach((it, i) => {
    o.position.set(it.x, it.y, it.z);
    o.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
    const base = Math.max(1e-3, Math.abs(it.s ?? 1));
    const sx = Math.max(1e-3, Math.abs(it.sx ?? 1)) * base;
    const sy = Math.max(1e-3, Math.abs(it.sy ?? 1)) * base;
    const sz = Math.max(1e-3, Math.abs(it.sz ?? 1)) * base;
    o.scale.set(sx, sy, sz);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    m.setColorAt(i, it.c || C(0xffffff));
  });
  m.count = items.length; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.userData.anisotropicSafe = true;
  return m;
}

// Hamilton-style covered boathouse on pilings with a walkway from the bank and 1.75 m human-scale touchpoints
// (1.0 m walkway handrails, 0.22 m corner cleats, rubber bumpers, 0.45 m 2-rung swim ladder, -0.10..+0.45 m piling
// waterline rot/algae collars, and outer eave sconce hood). Built along -z, then turned to face the water (+z).
export function boathouse(len, w, rng) {
  const out = new THREE.Group(); const g0 = boathouseInner(len, w, rng); g0.rotation.y = Math.PI; out.add(g0);
  out.userData.touchpoints = g0.userData.touchpoints;
  return out;
}
function boathouseInner(len, w, rng) {
  const g = new THREE.Group();
  const wood = new THREE.MeshLambertMaterial({ color: 0xa48664 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x4a3a2c });
  const rotMat = new THREE.MeshLambertMaterial({ color: 0x2d3324 });
  const ironMat = new THREE.MeshLambertMaterial({ color: 0x2e3338 });
  const rubberMat = new THREE.MeshLambertMaterial({ color: 0x1e2126 });
  const alumMat = new THREE.MeshLambertMaterial({ color: 0xc6ccd0 });
  const roofCol = [0x8898a2, 0x4b6a54, 0x9b4638, 0xc2bcb0][Math.floor(rng() * 4)];
  const roof = new THREE.MeshLambertMaterial({ color: roofCol });
  const deckL = Math.min(len * 0.55, 9), walkL = len - deckL;
  const walk = new THREE.Mesh(boxUV(new THREE.BoxGeometry(1.2, 0.12, walkL), 1.2, 0.12, walkL, 1.8), wood); walk.position.set(0, 0.7, -walkL / 2); walk.userData.texBucket = 'cedar'; g.add(walk);
  const deck = new THREE.Mesh(boxUV(new THREE.BoxGeometry(w, 0.16, deckL), w, 0.16, deckL, 2.0), wood); deck.position.set(0, 0.7, -walkL - deckL / 2); deck.userData.texBucket = 'cedar'; g.add(deck);
  // 1.0 m walkway handrails along both sides of the shore walkway (human-scale cue above 0.76 m deck surface)
  let hasHandrails = false;
  if (walkL >= 1.2) {
    hasHandrails = true;
    const topGeo = boxUV(new THREE.BoxGeometry(0.08, 0.07, walkL), 0.08, 0.07, walkL, 1.6);
    const midGeo = boxUV(new THREE.BoxGeometry(0.05, 0.05, walkL), 0.05, 0.05, walkL, 1.6);
    const postGeo = boxUV(new THREE.BoxGeometry(0.08, 1.0, 0.08), 0.08, 1.0, 0.08, 1.4);
    for (const sx of [-0.56, 0.56]) {
      const topR = new THREE.Mesh(topGeo, wood); topR.position.set(sx, 1.72, -walkL / 2); topR.userData.texBucket = 'cedar'; g.add(topR);
      const midR = new THREE.Mesh(midGeo, wood); midR.position.set(sx, 1.26, -walkL / 2); midR.userData.texBucket = 'cedar'; g.add(midR);
      const nPosts = Math.max(2, Math.round(walkL / 2.2) + 1);
      for (let pi = 0; pi < nPosts; pi++) {
        const pz = -(pi / (nPosts - 1)) * walkL;
        const rp = new THREE.Mesh(postGeo, wood); rp.position.set(sx, 1.24, pz); rp.userData.texBucket = 'cedar'; g.add(rp);
      }
    }
  }
  const zs = []; for (let z = 0; z < len - 0.5; z += 2.6) zs.push(z); zs.push(len - 0.12);
  const pileGeo = new THREE.CylinderGeometry(0.11, 0.11, 3.5, 5);
  // Waterline rot/algae collar spanning -0.10..+0.45 m around every piling
  const collarGeo = new THREE.CylinderGeometry(0.128, 0.132, 0.55, 5);
  let rotCollars = 0;
  for (const z of zs) for (const x of z < walkL ? [-0.6, 0.6] : [-w / 2, w / 2]) {
    const p = new THREE.Mesh(pileGeo, dark); p.position.set(x, -1, -z); g.add(p);
    const col = new THREE.Mesh(collarGeo, rotMat); col.position.set(x, 0.175, -z); g.add(col);
    rotCollars++;
  }
  const posts = [[-w / 2, -walkL - 0.3], [w / 2, -walkL - 0.3], [-w / 2, -len + 0.3], [w / 2, -len + 0.3]];
  const postBox = boxUV(new THREE.BoxGeometry(0.16, 2.6, 0.16), 0.16, 2.6, 0.16, 1.6);
  for (const [x, z] of posts) { const p = new THREE.Mesh(postBox, wood); p.position.set(x, 2.0, z); p.userData.texBucket = 'cedar'; g.add(p); }
  const rGeo = boxUV(new THREE.BoxGeometry(w * 0.56, 0.08, deckL + 0.6), w * 0.56, 0.08, deckL + 0.6, 2.2);
  const r1 = new THREE.Mesh(rGeo, roof); r1.position.set(-w * 0.24, 3.55, -walkL - deckL / 2); r1.rotation.z = 0.32; r1.userData.texBucket = 'roof'; g.add(r1);
  const r2 = r1.clone(); r2.position.x = w * 0.24; r2.rotation.z = -0.32; r2.userData.texBucket = 'roof'; g.add(r2);
  // 4 corner mooring cleats (0.22 m) + 4 dark rubber dock bumpers along slip edges
  const cleatGeo = new THREE.BoxGeometry(0.07, 0.07, 0.22);
  const bumperGeo = new THREE.BoxGeometry(0.11, 0.44, 0.15);
  const cx = Math.max(0.4, w / 2 - 0.16);
  for (const [x, z] of [[-cx, -walkL - 0.55], [cx, -walkL - 0.55], [-cx, -len + 0.55], [cx, -len + 0.55]]) {
    const cl = new THREE.Mesh(cleatGeo, ironMat); cl.position.set(x, 0.81, z); g.add(cl);
  }
  for (const [x, z] of [[-w / 2 - 0.04, -len + 0.45], [w / 2 + 0.04, -len + 0.45], [-w / 2 - 0.04, -walkL - deckL * 0.5], [w / 2 + 0.04, -walkL - deckL * 0.5]]) {
    const bp = new THREE.Mesh(bumperGeo, rubberMat); bp.position.set(x, 0.54, z); g.add(bp);
  }
  // 0.45 m wide 2-rung aluminum swim ladder mounted on the outer slip edge
  const lx = w * 0.26, lz = -len - 0.04;
  const railGeo = new THREE.BoxGeometry(0.035, 1.25, 0.035);
  const rungGeo = new THREE.BoxGeometry(0.45, 0.035, 0.045);
  for (const dx of [-0.225, 0.225]) { const sr = new THREE.Mesh(railGeo, alumMat); sr.position.set(lx + dx, 0.27, lz); g.add(sr); }
  for (const ry of [0.18, 0.48]) { const rg = new THREE.Mesh(rungGeo, alumMat); rg.position.set(lx, ry, lz); g.add(rg); }
  // Outer gable eave sconce hood housing the 2800K dusk lamp anchor
  const sconce = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.22), ironMat);
  sconce.position.set(0, 3.24, -len + 0.15);
  g.add(sconce);
  if (rng() < 0.6) { const lift = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, 0.1, deckL * 0.7), new THREE.MeshLambertMaterial({ color: 0xd8d8d8 })); lift.position.set(0, 1.1, -walkL - deckL / 2); g.add(lift); }
  g.userData.touchpoints = { handrailH: hasHandrails ? 1.0 : 0, cleatLen: 0.22, cleats: 4, bumpers: 4, ladderWidth: 0.45, ladderRungs: 2, rotCollars, rotCollarRange: [-0.10, 0.45], eaveSconce: true };
  return g;
}

// Fallen tree reaching from the bank into the water along +z (1:1 with fishing.js:sc.coverAt).
export function laydown(len, rng) {
  const g = new THREE.Group(); const bark = new THREE.MeshLambertMaterial({ color: 0x5a4a3a });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.32, len, 6), bark); trunk.rotation.x = Math.PI / 2; trunk.position.z = len / 2; g.add(trunk);
  for (let i = 0; i < 7; i++) { const t = 0.25 + i * 0.1, bl = rnd(rng, 1, 2.4); const b = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.08, bl, 4), bark); b.position.set((i % 2 ? 1 : -1) * bl * 0.4, rnd(rng, -0.2, 0.5), len * t); b.rotation.z = (i % 2 ? -1 : 1) * rnd(rng, 0.7, 1.2); g.add(b); }
  return g;
}

// ---------- rod: a tapered satin-graphite tube with sky rim highlight, warm cork grip,
// pinch-free parallel-transport frame, zero per-frame allocations, and WF-4 RigSockets (W3-S5-02) ----------
export function makeRod() {
  const seg = 18, rad = 6; const geo = new THREE.BufferGeometry();
  const pos = new Float32Array((seg + 1) * rad * 3); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  // analytic outward ring normals written in place (W3-S4-04): computeVertexNormals() built 8 Vector3s per call
  const nrm = new Float32Array((seg + 1) * rad * 3); geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3).setUsage(THREE.DynamicDrawUsage));
  const idx = []; for (let i = 0; i < seg; i++) for (let j = 0; j < rad; j++) { const a = i * rad + j, b = i * rad + (j + 1) % rad; idx.push(a, a + rad, b, b, a + rad, b + rad); } geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({ color: 0x3a4654, metalness: 0.25, roughness: 0.38 });
  mat.userData.hasSkyRim = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRimCol = { value: new THREE.Color(0x9ab8d4) };
    mat.userData.sh = sh;
    sh.fragmentShader = 'uniform vec3 uRimCol;\n' + sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float rodRim = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 2.2);
      outgoingLight += uRimCol * rodRim * 0.45;
      #include <opaque_fragment>`,
    );
  };
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
  const reel = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.09, 12), new THREE.MeshStandardMaterial({ color: 0xc8ced4, metalness: 0.72, roughness: 0.28 })); body.rotation.z = Math.PI / 2; reel.add(body);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.09), new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.4, roughness: 0.4 })); handle.position.set(0.06, 0, 0); reel.add(handle);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.016, 0.28, 8), new THREE.MeshStandardMaterial({ color: 0x9c7a55, roughness: 0.85, metalness: 0.0 }));
  // 4 low-poly ceramic/gunmetal line-guide rings along the tapered graphite blank (36 tris each, total rod ~452 tris)
  const guideMat = new THREE.MeshStandardMaterial({ color: 0x353c45, metalness: 0.72, roughness: 0.28 });
  const guideIdxs = [5, 9, 13, 17];
  const guideRads = [0.012, 0.0095, 0.0075, 0.0058];
  const guides = guideIdxs.map((si, k) => {
    const gm = new THREE.Mesh(new THREE.TorusGeometry(guideRads[k], 0.0022, 3, 6), guideMat);
    gm.frustumCulled = false;
    return { mesh: gm, idx: si, rad: guideRads[k] };
  });
  const g = new THREE.Group(); g.add(mesh, reel, grip, ...guides.map((x) => x.mesh));
  const socketState = { rodYaw: 0, rodYawDeg: 0, rodRoll: 0, rodRollDeg: 0, basePitch: 0, flexExp: 2.0, castPull: 0, castWhip: 0, twitch: 0, hookSet: 0, snagPop: 0, snapRecoil: 0, surgeShake: 0, handleRotX: 0 };
  const rodTris = seg * rad * 2 + 60 + 32 + guides.length * 36;
  g.userData = { mesh, reel, grip, handle, guides, guideCount: guides.length, tris: rodTris, blankMat: mat, gripMat: grip.material, parallelTransport: true, sockets: socketState, tip: [0, 0, 0] };
  g.sockets = socketState;
  const P = [];
  for (let i = 0; i <= seg; i++) P.push(new THREE.Vector3());
  const UP = new THREE.Vector3(0, 1, 0), ALT_UP = new THREE.Vector3(1, 0, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);
  const wButt = new THREE.Vector3(), wDir = new THREE.Vector3(), wBend = new THREE.Vector3();
  const rightAxis = new THREE.Vector3(), tang = new THREE.Vector3(), prevTang = new THREE.Vector3();
  const n1 = new THREE.Vector3(), n2 = new THREE.Vector3(), ptQ = new THREE.Quaternion(), gQ = new THREE.Quaternion(), rollQ = new THREE.Quaternion();
  const cosT = new Float32Array(rad), sinT = new Float32Array(rad);
  for (let j = 0; j < rad; j++) { const th = j / rad * Math.PI * 2; cosT[j] = Math.cos(th); sinT[j] = Math.sin(th); }
  const MAX_YAW = 22 * Math.PI / 180;
  const MAX_ROLL = 10 * Math.PI / 180;
  // butt, rest direction (unit), length, bend vector (world offset of tip), reel spin (rad), animTime (s), optional 2-layer RigSockets
  g.pose = (butt, dir, len, bend, spin, animTime, sockets = null) => {
    const rodYaw = sockets && Number.isFinite(sockets.rodYaw) ? Math.max(-MAX_YAW, Math.min(MAX_YAW, sockets.rodYaw)) : 0;
    const rodRoll = sockets && Number.isFinite(sockets.rodRoll) ? Math.max(-MAX_ROLL, Math.min(MAX_ROLL, sockets.rodRoll)) : 0;
    const basePitch = sockets && Number.isFinite(sockets.basePitch) ? Math.max(-0.45, Math.min(0.60, sockets.basePitch)) : 0;
    const flexExp = sockets && Number.isFinite(sockets.flexExp) ? Math.max(1.55, Math.min(2.35, sockets.flexExp)) : 2.0;
    const castPull = sockets && Number.isFinite(sockets.castPull) ? Math.max(0, Math.min(1, sockets.castPull)) : 0;
    const castWhip = sockets && Number.isFinite(sockets.castWhip) ? Math.max(-0.35, Math.min(1, sockets.castWhip)) : 0;
    const twitch = sockets && Number.isFinite(sockets.twitch) ? Math.max(0, Math.min(1.2, sockets.twitch)) : 0;
    const hookSet = sockets && Number.isFinite(sockets.hookSet) ? Math.max(0, Math.min(1, sockets.hookSet)) : 0;
    const snagPop = sockets && Number.isFinite(sockets.snagPop) ? Math.max(0, Math.min(1.2, sockets.snagPop)) : 0;
    const snapRecoil = sockets && Number.isFinite(sockets.snapRecoil) ? Math.max(-0.55, Math.min(0.55, sockets.snapRecoil)) : 0;
    const surgeShake = sockets && Number.isFinite(sockets.surgeShake) ? Math.max(-0.2, Math.min(0.2, sockets.surgeShake)) : 0;
    socketState.rodYaw = rodYaw;
    socketState.rodYawDeg = Math.round((rodYaw * 180 / Math.PI) * 100) / 100;
    socketState.rodRoll = rodRoll;
    socketState.rodRollDeg = Math.round((rodRoll * 180 / Math.PI) * 100) / 100;
    socketState.basePitch = Math.round(basePitch * 1000) / 1000;
    socketState.flexExp = Math.round(flexExp * 1000) / 1000;
    socketState.castPull = Math.round(castPull * 1000) / 1000;
    socketState.castWhip = Math.round(castWhip * 1000) / 1000;
    socketState.twitch = Math.round(twitch * 1000) / 1000;
    socketState.hookSet = Math.round(hookSet * 1000) / 1000;
    socketState.snagPop = Math.round(snagPop * 1000) / 1000;
    socketState.snapRecoil = Math.round(snapRecoil * 1000) / 1000;
    socketState.surgeShake = Math.round(surgeShake * 10000) / 10000;
    socketState.handleRotX = Math.round(spin * 1000) / 1000;

    wDir.copy(dir).normalize();
    // Apply yaw around world UP (-rodYaw rotates forward -Z toward +X right when rodYaw > 0)
    const totalYaw = rodYaw + castPull * 0.16;
    if (Math.abs(totalYaw) > 1e-5) wDir.applyAxisAngle(UP, -totalYaw);
    // Local right axis for pitch sockets (basePose + cast pullback/whip + additive impulses)
    rightAxis.crossVectors(wDir, UP);
    if (rightAxis.lengthSq() < 1e-6) rightAxis.set(1, 0, 0); else rightAxis.normalize();
    const flick = Math.max(twitch, snagPop);
    const pitch = basePitch + castPull * 0.26 - castWhip * 0.34 + flick * 0.26 + hookSet * 0.34 - snapRecoil;
    if (Math.abs(pitch) > 1e-5) wDir.applyAxisAngle(rightAxis, pitch).normalize();

    wButt.copy(butt);
    if (castPull > 1e-4) wButt.addScaledVector(wDir, -0.12 * castPull);

    wBend.copy(bend);
    if (castPull > 1e-4) wBend.y += 0.14 * castPull;
    if (Math.abs(castWhip) > 1e-4) { wBend.addScaledVector(wDir, 0.32 * castWhip); wBend.y -= 0.18 * castWhip; }
    if (flick > 1e-4) wBend.y += 0.18 * flick;
    if (hookSet > 1e-4) wBend.y += 0.28 * hookSet;
    if (Math.abs(snapRecoil) > 1e-4) wBend.y -= 0.36 * snapRecoil;
    if (Math.abs(surgeShake) > 1e-5) wBend.addScaledVector(rightAxis, surgeShake);

    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const flex = i === 0 ? 0 : Math.pow(t, flexExp);
      P[i].copy(wButt).addScaledVector(wDir, len * t).addScaledVector(wBend, flex);
    }
    // normals refresh on a deterministic 0.033 s animTime cadence (W4-P-N01), now with no allocations
    const tNow = animTime != null ? animTime : (g.userData.normalsT ?? 0) + 0.033;
    const doNormals = g.userData.normalsT == null || tNow - g.userData.normalsT >= 0.033 || tNow < g.userData.normalsT;
    // Pinch-free parallel-transport frame along the curved rod blank with rodRoll (zero per-frame allocations)
    for (let i = 0; i <= seg; i++) {
      const t = i / seg; const r = 0.012 * (1 - t) + 0.0022 * t;
      const a = P[Math.max(0, i - 1)], b = P[Math.min(seg, i + 1)];
      tang.subVectors(b, a).normalize();
      if (i === 0) {
        n1.crossVectors(tang, Math.abs(tang.dot(UP)) > 0.98 ? ALT_UP : UP).normalize();
        if (Math.abs(rodRoll) > 1e-5) {
          rollQ.setFromAxisAngle(tang, -rodRoll);
          n1.applyQuaternion(rollQ).normalize();
        }
        n2.crossVectors(n1, tang).normalize();
        prevTang.copy(tang);
      } else {
        ptQ.setFromUnitVectors(prevTang, tang);
        n1.applyQuaternion(ptQ);
        n1.addScaledVector(tang, -n1.dot(tang)).normalize();
        n2.crossVectors(n1, tang).normalize();
        prevTang.copy(tang);
      }
      for (let j = 0; j < rad; j++) {
        const c = cosT[j], sn = sinT[j], o = (i * rad + j) * 3;
        pos[o] = P[i].x + (n1.x * c + n2.x * sn) * r;
        pos[o + 1] = P[i].y + (n1.y * c + n2.y * sn) * r;
        pos[o + 2] = P[i].z + (n1.z * c + n2.z * sn) * r;
        // n1 and n2 are orthonormal and perpendicular to the blank, so the ring direction is the outward unit normal
        // (the 0.012 -> 0.0022 m taper over 2.1 m tilts the true surface normal by under 0.3 deg)
        if (doNormals) { nrm[o] = n1.x * c + n2.x * sn; nrm[o + 1] = n1.y * c + n2.y * sn; nrm[o + 2] = n1.z * c + n2.z * sn; }
      }
      for (let gi = 0; gi < guides.length; gi++) {
        if (guides[gi].idx === i) {
          const gm = guides[gi].mesh;
          const off = r + guides[gi].rad * 0.72;
          gm.position.set(P[i].x + n2.x * off, P[i].y + n2.y * off, P[i].z + n2.z * off);
          gQ.setFromUnitVectors(Z_AXIS, tang);
          gm.quaternion.copy(gQ);
        }
      }
    }
    geo.attributes.position.needsUpdate = true;
    if (doNormals) {
      geo.attributes.normal.needsUpdate = true;
      g.userData.normalsT = tNow;
      g.userData.normalsCount = (g.userData.normalsCount || 0) + 1;
    }
    reel.position.copy(wButt).addScaledVector(wDir, 0.18); reel.position.y -= 0.05; reel.lookAt(P[4]);
    if (Math.abs(rodRoll) > 1e-5) reel.rotateZ(-rodRoll);
    handle.rotation.x = spin;
    grip.position.copy(wButt).addScaledVector(wDir, 0.05); grip.quaternion.setFromUnitVectors(UP, wDir);
    g.userData.tip[0] = Math.round(P[seg].x * 1000) / 1000;
    g.userData.tip[1] = Math.round(P[seg].y * 1000) / 1000;
    g.userData.tip[2] = Math.round(P[seg].z * 1000) / 1000;
    return P[seg];
  };
  return g;
}

// ---------- fishing line: a ribbon with constant screen-space width ----------
export function makeLine(n = 32) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 2 * 3), nxt = new Float32Array(n * 2 * 3), side = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { side[i * 2] = -1; side[i * 2 + 1] = 1; }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('nxt', new THREE.BufferAttribute(nxt, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('side', new THREE.BufferAttribute(side, 1));
  const idx = []; for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { res: { value: new THREE.Vector2(1, 1) }, width: { value: 1.6 }, col: { value: new THREE.Color(0xf2f4f0) }, alpha: { value: 0.9 } },
    vertexShader: `attribute vec3 nxt; attribute float side; uniform vec2 res; uniform float width;
      void main(){ vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vec4 b = projectionMatrix * modelViewMatrix * vec4(nxt, 1.0);
        vec2 sa = a.xy / a.w, sb = b.xy / b.w; vec2 d = normalize((sb - sa) * res + 1e-6); vec2 nrm = vec2(-d.y, d.x) / res * width * 2.0;
        a.xy += nrm * side * a.w; gl_Position = a; }`,
    fragmentShader: `uniform vec3 col; uniform float alpha; void main(){ gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 5;
  const tmp = new THREE.Vector3();
  // from a to b with sag (metres, downward), optional water-entry point: below the surface the line straightens
  mesh.set = (a, b, sag) => {
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1); tmp.lerpVectors(a, b, t); tmp.y -= sag * 4 * t * (1 - t);
      pos.set([tmp.x, tmp.y, tmp.z, tmp.x, tmp.y, tmp.z], i * 6);
    }
    for (let i = 0; i < n; i++) { const j = Math.min(n - 1, i + 1), k = i === n - 1 ? n - 2 : i; const src = i === n - 1 ? k : j; const f = i === n - 1 ? -1 : 1; void f; nxt.set(pos.subarray(src * 6, src * 6 + 6), i * 6); }
    // last point's "next" is mirrored so its direction stays valid
    const L = (n - 1) * 6, P = (n - 2) * 6; for (let c = 0; c < 3; c++) { nxt[L + c] = 2 * pos[L + c] - pos[P + c]; nxt[L + 3 + c] = nxt[L + c]; }
    geo.attributes.position.needsUpdate = true; geo.attributes.nxt.needsUpdate = true;
  };
  // 250 ms Strike Coral line-snap whip-recoil arc snapping from brokenEnd back toward tip (0 GC; W4-S3-02)
  mesh.setWhip = (tip, brokenEnd, u, reduced = false) => {
    const ease = 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 4);
    const reach = 0.92 - 0.78 * ease;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const frac = t * reach;
      tmp.lerpVectors(tip, brokenEnd, frac);
      if (!reduced) {
        const wave = Math.sin(t * Math.PI * 2.5 - u * 12.0) * t * (1 - u * 0.55);
        tmp.x += wave * 0.38;
        tmp.y += Math.abs(wave) * 0.24 + t * (1 - t) * 0.22 * (1 - u);
      }
      const o = i * 6;
      pos[o] = pos[o + 3] = tmp.x;
      pos[o + 1] = pos[o + 4] = tmp.y;
      pos[o + 2] = pos[o + 5] = tmp.z;
    }
    for (let i = 0; i < n; i++) { const src = i === n - 1 ? n - 2 : i + 1; nxt.set(pos.subarray(src * 6, src * 6 + 6), i * 6); }
    const L = (n - 1) * 6, P = (n - 2) * 6; for (let c = 0; c < 3; c++) { nxt[L + c] = 2 * pos[L + c] - pos[P + c]; nxt[L + 3 + c] = nxt[L + c]; }
    geo.attributes.position.needsUpdate = true; geo.attributes.nxt.needsUpdate = true;
  };
  return mesh;
}

// ---------- 7-class modular lures (<= 80 tris each, nose eyelet at local +X tip, grass-foul overlay; W3-S1-02 / CD-WF3-01) ----------
function geoTris(geo) { return Math.round((geo.index ? geo.index.count : geo.attributes.position.count) / 3); }
export function makeLure(type, color) {
  const g = new THREE.Group(); const col = new THREE.Color(color);
  const rimCol = col.clone().lerp(new THREE.Color(0xc8eef4), 0.55);
  const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.4, metalness: 0.12, emissive: rimCol, emissiveIntensity: 0.05 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.45, metalness: 0.55 });
  const accentMat = new THREE.MeshStandardMaterial({ color: col.clone().offsetHSL(0, 0.04, 0.14), roughness: 0.45, metalness: 0.08, emissive: rimCol, emissiveIntensity: 0.04 });
  g.userData.rimMat = mat;
  let lureClass = 'crank_jerk', noseX = 0.044;
  if (/^craw$/.test(type)) {
    // Class 1a: twin-claw Texas-rigged craw
    lureClass = 'craw_jig'; noseX = 0.044;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.007, 0.052, 6), mat); body.rotation.z = -Math.PI / 2; body.position.x = 0.004; g.add(body);
    const weight = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.016, 5), darkMat); weight.rotation.z = -Math.PI / 2; weight.position.x = 0.036; g.add(weight);
    const claws = [];
    for (const sgn of [-1, 1]) {
      const claw = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.005, 0.011), accentMat);
      claw.position.set(-0.032, 0, sgn * 0.011); claw.rotation.y = sgn * 0.32;
      claw.userData.baseRotY = sgn * 0.32; claw.userData.sgn = sgn;
      g.add(claw); claws.push(claw);
    }
    g.userData.claws = claws;
  } else if (/^jig$/.test(type)) {
    // Class 1b: skirted bass jig + twin craw trailer
    lureClass = 'craw_jig'; noseX = 0.042;
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.013, 0), darkMat); head.position.x = 0.030; g.add(head);
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.036, 6, 1, true), mat); skirt.rotation.z = -Math.PI / 2; skirt.position.x = 0.006; skirt.material.side = THREE.DoubleSide; g.add(skirt);
    const claws = [];
    for (const sgn of [-1, 1]) {
      const tr = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.004, 0.009), accentMat);
      tr.position.set(-0.024, -0.002, sgn * 0.009); tr.rotation.y = sgn * 0.25;
      tr.userData.baseRotY = sgn * 0.25; tr.userData.sgn = sgn;
      g.add(tr); claws.push(tr);
    }
    g.userData.claws = claws;
  } else if (/dropshot|crawler|waxworm|worm/.test(type)) {
    // Class 2: slender finesse worm / nightcrawler / grub
    lureClass = 'worm_finesse'; noseX = 0.044;
    const nose = new THREE.Mesh(new THREE.OctahedronGeometry(0.006, 0), darkMat); nose.position.x = 0.038; g.add(nose);
    const seg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0055, 0.030, 5), mat); seg1.rotation.z = -Math.PI / 2; seg1.position.x = 0.020; g.add(seg1);
    const seg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0045, 0.028, 5), mat); seg2.rotation.z = -Math.PI / 2; seg2.position.set(-0.008, -0.003, 0.003); seg2.rotation.y = 0.18; g.add(seg2);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.026, 5), accentMat); tail.rotation.z = Math.PI / 2; tail.position.set(-0.032, -0.005, 0.006); tail.rotation.y = -0.22; g.add(tail);
  } else if (/tube/.test(type)) {
    // Class 3: tentacled crappie tube jig
    lureClass = 'tube'; noseX = 0.036;
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.009, 0), darkMat); head.position.x = 0.028; g.add(head);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.0095, 0.036, 6), mat); body.rotation.z = -Math.PI / 2; body.position.x = 0.006; g.add(body);
    const tentacles = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.0028, 0.024, 3, 1, true), accentMat);
      t.rotation.z = Math.PI / 2; t.position.set(-0.022, Math.sin(a) * 0.006, Math.cos(a) * 0.006);
      t.rotation.y = Math.cos(a) * 0.25;
      t.userData.baseRotY = Math.cos(a) * 0.25; t.userData.spreadY = Math.cos(a); t.userData.spreadZ = Math.sin(a);
      g.add(t); tentacles.push(t);
    }
    g.userData.tentacles = tentacles;
  } else if (/eggfly|dough/.test(type)) {
    // Class 4: buoyant eggfly / trout dough bead cluster (fixes crankbait fallthrough)
    lureClass = 'egg_bead'; noseX = 0.024;
    const beadCol = /eggfly/.test(type) ? new THREE.Color(0xf08c4a) : new THREE.Color(0xe8d99a);
    const beadMat = new THREE.MeshStandardMaterial({ color: beadCol, roughness: 0.28, metalness: 0.05, emissive: beadCol.clone().multiplyScalar(0.35), emissiveIntensity: 0.14 });
    g.userData.rimMat = beadMat;
    const shank = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.0022, 0.0022), darkMat); shank.position.x = 0.006; g.add(shank);
    for (const [bx, by, bz, r] of [[0.008, 0.005, 0, 0.0105], [-0.005, 0.003, 0.007, 0.0095], [-0.006, -0.005, -0.006, 0.0095]]) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), beadMat); b.position.set(bx, by, bz); g.add(b);
    }
  } else if (/popper/.test(type)) {
    // Class 5: cupped topwater popper with feathered tail
    lureClass = 'popper'; noseX = 0.034;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.009, 0.056, 6), mat); body.rotation.z = -Math.PI / 2; g.add(body);
    const cup = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.010, 6, 1, true), darkMat); cup.rotation.z = Math.PI / 2; cup.position.x = 0.028; cup.material.side = THREE.DoubleSide; g.add(cup);
    const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.010, 0.022, 5, 1, true), accentMat); tuft.rotation.z = -Math.PI / 2; tuft.position.x = -0.036; tuft.material.side = THREE.DoubleSide; g.add(tuft);
  } else if (/spinner/.test(type)) {
    // Class 6: L-wire spinning-blade spinnerbait (strictly separated from swimbait)
    lureClass = 'spinnerbait'; noseX = 0.042;
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.012, 0), mat); head.position.set(0.024, -0.010, 0); g.add(head);
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.034, 6, 1, true), accentMat); skirt.rotation.z = -Math.PI / 2; skirt.position.set(0.002, -0.010, 0); skirt.material.side = THREE.DoubleSide; g.add(skirt);
    const wireMat = new THREE.MeshStandardMaterial({ color: 0xc8ced4, metalness: 0.85, roughness: 0.2 });
    const armLow = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0022, 0.0022), wireMat); armLow.position.set(0.024, 0.004, 0); armLow.rotation.z = 0.55; g.add(armLow);
    const armTop = new THREE.Mesh(new THREE.BoxGeometry(0.040, 0.0022, 0.0022), wireMat); armTop.position.set(0.016, 0.020, 0); armTop.rotation.z = -0.18; g.add(armTop);
    const blade = new THREE.Mesh(new THREE.CircleGeometry(0.017, 6), new THREE.MeshStandardMaterial({ color: 0xe2d9b6, metalness: 0.92, roughness: 0.14, side: THREE.DoubleSide }));
    blade.scale.set(1.55, 0.82, 1); blade.position.set(-0.008, 0.024, 0); g.add(blade); g.userData.blade = blade;
  } else if (/swim/.test(type)) {
    // Class 7: elongated wagging paddle-tail swimbait (zero spinnerbait blade)
    lureClass = 'swimbait'; noseX = 0.038;
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.016, 0), mat); body.scale.set(2.3, 1.0, 0.55); body.position.x = 0.004; g.add(body);
    const dorsal = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.008, 0.003), accentMat); dorsal.position.set(0.002, 0.015, 0); g.add(dorsal);
    const tailGrp = new THREE.Group(); tailGrp.position.set(-0.026, 0, 0);
    const wrist = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.007, 0.004), mat); wrist.position.x = -0.010; tailGrp.add(wrist);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.020, 0.016), accentMat); boot.position.set(-0.022, -0.002, 0); boot.rotation.z = 0.32; tailGrp.add(boot);
    g.add(tailGrp); g.userData.tail = tailGrp;
  } else {
    // Class 8: shallow/deep crankbaits and slender suspending jerkbait
    const isJerk = /jerk/.test(type), isDeep = /crankD/.test(type);
    lureClass = isJerk ? 'jerkbait' : isDeep ? 'crank_deep' : 'crank_shallow';
    noseX = isDeep ? 0.054 : isJerk ? 0.048 : 0.044;
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(isJerk ? 0.013 : 0.017, 0), mat);
    body.scale.set(isJerk ? 3.1 : 1.9, isJerk ? 0.72 : 1.05, isJerk ? 0.50 : 0.72); g.add(body);
    const lipLen = isDeep ? 0.032 : isJerk ? 0.014 : 0.018;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(lipLen, 0.002, isJerk ? 0.010 : 0.015), new THREE.MeshStandardMaterial({ color: 0xe4eaee, transparent: true, opacity: 0.72 }));
    lip.position.set(isJerk ? 0.042 : 0.036 + lipLen * 0.25, -0.008, 0); lip.rotation.z = isDeep ? -0.78 : -0.52; g.add(lip); g.userData.lip = lip;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.012, 0.003), accentMat); tail.position.x = isJerk ? -0.042 : -0.034; g.add(tail);
  }
  // Visible grass-foul strands toggled when F.fouled === true (4 tris total)
  const foulMat = new THREE.MeshLambertMaterial({ color: 0x3f642c, side: THREE.DoubleSide });
  const foul = new THREE.Group();
  for (const ang of [0.55, -0.65]) {
    const strand = new THREE.Mesh(new THREE.PlaneGeometry(0.055, 0.010), foulMat);
    strand.rotation.set(ang, ang * 0.7, ang * 1.1); foul.add(strand);
  }
  foul.visible = false; g.add(foul); g.userData.foulMesh = foul;
  let tris = 0;
  g.traverse((o) => { if (o.isMesh && o.geometry) tris += geoTris(o.geometry); });
  g.userData.lureClass = lureClass;
  g.userData.tris = tris;
  g.userData.noseX = noseX;
  g.userData.hasBlade = !!g.userData.blade;
  g.userData.hasPaddleTail = !!g.userData.tail;
  g.userData.hasLip = !!g.userData.lip;
  g.scale.setScalar(2.6);
  return g;
}

// ---------- 6 biological species fight archetypes (WF-1 / WF-3 §1.A / WF-4 §1.C) ----------
const ARCH_GROUPS = {
  largemouth: 'acrobatic_black_bass', spotted: 'acrobatic_black_bass', smallmouth: 'acrobatic_black_bass',
  striper: 'temperate_open_water_runner', hybrid: 'temperate_open_water_runner', whiteBass: 'temperate_open_water_runner', yellowBass: 'temperate_open_water_runner',
  channelCat: 'bottom_bulldog', blueCat: 'bottom_bulldog', flathead: 'bottom_bulldog', drum: 'bottom_bulldog',
  pike: 'ambush_sprinter', muskie: 'ambush_sprinter',
  trout: 'tailrace_current_darter', walleye: 'tailrace_current_darter', gar: 'tailrace_current_darter',
  whiteCrappie: 'panfish_flutter', blackCrappie: 'panfish_flutter', bluegill: 'panfish_flutter', redear: 'panfish_flutter',
};
export function fishArchetype(spId, spDef = null) {
  const id = ARCH_GROUPS[spId] || 'acrobatic_black_bass';
  const artH = spDef && spDef.art && spDef.art.h ? spDef.art.h : 0.34;
  // Vertical bulge window derived from SPECIES[sp].art.h, calibrated to WF-3 §1.A species silhouettes
  const vHalf = Math.max(0.15, Math.min(0.35, artH * 0.72));
  const defVMin = Math.round((0.5 - vHalf) * 100) / 100;
  const defVMax = Math.round((0.5 + vHalf) * 100) / 100;
  switch (id) {
    case 'acrobatic_black_bass':
      return { id, thick: 0.16, vMin: 0.22, vMax: 0.78, yShallow: -0.35, yDeep: -0.80, bottomHug: false, uFreq: spId === 'smallmouth' ? 12.0 : 10.5, uAmp: 0.12, uHeadLock: 0.78, yawRate: 11.0, turnRoll: 0.30, windupHz: 26, mouthX: 0.44 };
    case 'temperate_open_water_runner':
      return { id, thick: 0.17, vMin: 0.22, vMax: 0.78, yShallow: -0.90, yDeep: -1.80, bottomHug: false, uFreq: 14.0, uAmp: 0.10, uHeadLock: 0.78, yawRate: 9.0, turnRoll: 0.24, windupHz: 34, mouthX: 0.44 };
    case 'bottom_bulldog':
      return { id, thick: spId === 'drum' ? 0.15 : 0.22, vMin: spId === 'drum' ? 0.18 : 0.24, vMax: spId === 'drum' ? 0.82 : 0.76, yShallow: -1.10, yDeep: -2.60, bottomHug: true, uFreq: 6.2, uAmp: 0.13, uHeadLock: 0.72, yawRate: 5.5, turnRoll: 0.14, windupHz: 12, mouthX: 0.44 };
    case 'ambush_sprinter':
      return { id, thick: 0.11, vMin: 0.32, vMax: 0.68, yShallow: -0.55, yDeep: -1.30, bottomHug: false, uFreq: 15.5, uFreqGlide: 7.5, uAmp: 0.12, uHeadLock: 0.76, yawRate: 12.0, turnRoll: 0.26, windupHz: 18, mouthX: 0.46 };
    case 'tailrace_current_darter':
      return { id, thick: spId === 'gar' ? 0.10 : 0.13, vMin: spId === 'gar' ? 0.35 : 0.26, vMax: spId === 'gar' ? 0.65 : 0.74, yShallow: -0.40, yDeep: -1.10, bottomHug: false, uFreq: 13.5, uAmp: 0.10, uHeadLock: spId === 'gar' ? 0.62 : 0.76, yawRate: 14.0, turnRoll: 0.32, windupHz: 30, mouthX: spId === 'gar' ? 0.48 : 0.44 };
    case 'panfish_flutter':
      return { id, thick: 0.11, vMin: 0.16, vMax: 0.84, yShallow: -0.45, yDeep: -1.00, bottomHug: false, uFreq: 15.5, uAmp: 0.07, uHeadLock: 0.74, yawRate: 15.0, turnRoll: 0.34, windupHz: 38, mouthX: 0.44 };
    default:
      return { id, thick: Math.max(0.10, Math.min(0.22, 0.08 + artH * 0.25)), vMin: defVMin, vMax: defVMax, yShallow: -0.40, yDeep: -1.00, bottomHug: false, uFreq: 10.5, uAmp: 0.11, uHeadLock: 0.76, yawRate: 10.0, turnRoll: 0.25, windupHz: 26, mouthX: 0.44 };
  }
}

// ---------- fish: a painted species plate on a bulged card, alpha-cut to the silhouette, swimming by a body wave ----------
export function fishMaterial(tex) {
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: false,
    uniforms: {
      map: { value: tex }, time: { value: 0 }, swim: { value: 1 }, tint: { value: new THREE.Color(1, 1, 1) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, light: { value: 1 }, murk: { value: 0 },
      murkCol: { value: new THREE.Color(0.2, 0.3, 0.3) }, rimCol: { value: new THREE.Color(0.75, 0.84, 0.90) },
      uFreq: { value: 10.5 }, uAmp: { value: 0.12 }, uHeadLock: { value: 0.78 }, uBendCap: { value: 0.25 },
    },
    vertexShader: `uniform float time, swim, uFreq, uAmp, uHeadLock, uBendCap; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){ vUv = uv; vec3 p = position; float u = uv.x; // 0 tail -> 1 head
        float flex = clamp((uHeadLock - u) / max(0.05, uHeadLock), 0.0, 1.0);
        float bend = sin(u * 5.0 - time * uFreq) * flex * flex * uAmp * swim;
        p.z += clamp(bend, -uBendCap, uBendCap);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 tint, sunDir, murkCol, rimCol; uniform float light, murk; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){ vec4 c = texture2D(map, vUv); if (c.a < 0.5) discard;
        vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(sunDir); vec3 V = normalize(cameraPosition - vW);
        float d = 0.62 + 0.45 * max(dot(N, L), 0.0);
        vec3 H = normalize(L + V);
        float wet = clamp(1.0 - murk, 0.0, 1.0);
        float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.28 * wet * light;
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6) * 0.24 * wet * light;
        vec3 lit = c.rgb * tint * d * light + vec3(1.0, 0.96, 0.88) * spec + rimCol * rim;
        vec3 col = mix(lit, murkCol, murk);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  m.userData.wetSheen = true;
  return m;
}
// card geometry over the plate's rectangle (aspect w/h), bulged in the middle by species archetype thickness and v-window.
// With a fit window ({ uv: [u0, u1, v0, v1], cardAspect } from fishtex.js, W3-S1-04) the card covers only the species'
// drawn content: 1 unit long (so fishLen() is the drawn fish's length) and 1/aspect tall, with its UVs cropped to the
// window. vMin/vMax and the u bulge stay in texture UV, and thickness keeps its old ratio to the fish, so every
// species bulges where it did before; only the empty, alpha-discarded margin of the card is gone.
export function fishGeo(aspect, thick = 0.18, vMin = 0.22, vMax = 0.78, fit = null) {
  const g = new THREE.PlaneGeometry(1, 1 / aspect, 24, 8); const p = g.attributes.position, uv = g.attributes.uv;
  const [u0, u1, v0, v1] = fit && fit.uv ? fit.uv : [0, 1, 0, 1];
  const zScale = fit && fit.uv ? thick / ((fit.cardAspect || aspect) * Math.max(0.05, u1 - u0)) : thick / aspect;
  if (fit && fit.uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  const vSpan = Math.max(0.1, vMax - vMin);
  for (let i = 0; i < p.count; i++) { const u = uv.getX(i), v = uv.getY(i); const body = Math.sin(Math.PI * Math.min(1, Math.max(0, (v - vMin) / vSpan))) * Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.08) / 0.84))); p.setZ(i, body * zScale); }
  g.computeVertexNormals();
  const back = g.clone(); const bp = back.attributes.position; for (let i = 0; i < bp.count; i++) bp.setZ(i, -bp.getZ(i)); back.computeVertexNormals();
  // flip winding of the back so both faces point outward
  const bi = back.index.array; for (let i = 0; i < bi.length; i += 3) { const t = bi[i]; bi[i] = bi[i + 2]; bi[i + 2] = t; }
  const merged = mergeGeo([g, back]);
  g.dispose(); back.dispose();
  merged.userData.thick = thick;
  merged.userData.vWin = [vMin, vMax];
  merged.userData.fitUv = [u0, u1, v0, v1];
  return merged;
}

// ---------- 3-Read Aquatic Splash VFX pools (zero per-frame GC, deterministic PRNG, userData.own=true; W4-S3-01 / CD-WF4-05) ----------
function makeDetRng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

// Tertiary Read: pooled ballistic water droplets clamped strictly to gl_PointSize [1.5, 18.0] px (320 high / 180 low)
export function makeSpray(max = 320) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const life = new Float32Array(max), size = new Float32Array(max), tint = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('life', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('tint', new THREE.BufferAttribute(tint, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { scale: { value: 400 }, light: { value: 1 }, bodyCol: { value: new THREE.Color(0x264a3e) } },
    vertexShader: `attribute float life; attribute float size; attribute float tint; uniform float scale; varying float vL; varying float vTint;
      void main(){ vL = life; vTint = tint; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * scale / max(0.35, -mv.z), 1.5, 18.0) * step(0.001, life);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float light; uniform vec3 bodyCol; varying float vL; varying float vTint;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
        float a = smoothstep(0.5, 0.14, r) * clamp(vL * 2.4, 0.0, 1.0);
        vec3 cream = mix(vec3(0.965, 0.953, 0.925), bodyCol, 0.20) * light;
        vec3 col = mix(cream, vec3(0.91, 0.365, 0.29), vTint);
        gl_FragColor = vec4(col, a * 0.88); }`,
  });
  geo.userData.own = true; mat.userData.own = true;
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 6; pts.visible = false;
  pts.userData.own = true; pts.userData.max = max; pts.userData.pointSizeRange = [1.5, 18.0];
  const rnd = makeDetRng(73091);
  let head = 0;
  pts.burst = (x, y, z, n, speed, up, sz = 0.05, opts = null) => {
    const count = Math.min(max, Math.max(0, n | 0));
    const hasDir = !!(opts && (opts.dirX != null || opts.dirZ != null));
    const baseAng = hasDir ? Math.atan2(opts.dirZ || 0, opts.dirX || 0) : 0;
    const spread = hasDir ? (opts.spread ?? 0.65) : Math.PI;
    const ringR = (opts && opts.ringR) || 0;
    const pTint = (opts && opts.tint) || 0;
    for (let i = 0; i < count; i++) {
      const k = head++ % max;
      const a = hasDir ? baseAng + (rnd() - 0.5) * 2 * spread : rnd() * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const s = speed * (0.45 + rnd() * 0.75);
      const k3 = k * 3;
      pos[k3] = x + ca * ringR; pos[k3 + 1] = y; pos[k3 + 2] = z + sa * ringR;
      vel[k3] = ca * s; vel[k3 + 1] = up * (0.55 + rnd() * 0.75); vel[k3 + 2] = sa * s;
      life[k] = 0.42 + rnd() * 0.46;
      size[k] = sz * (0.65 + rnd() * 0.75);
      tint[k] = pTint;
    }
    if (count > 0) {
      pts.visible = true;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.life.needsUpdate = true;
      geo.attributes.size.needsUpdate = true;
      geo.attributes.tint.needsUpdate = true;
    }
  };
  pts.step = (dt) => {
    let any = false;
    for (let k = 0; k < max; k++) {
      if (life[k] <= 0) continue;
      life[k] -= dt;
      const k3 = k * 3;
      vel[k3 + 1] -= 9.8 * dt;
      pos[k3] += vel[k3] * dt;
      pos[k3 + 1] += vel[k3 + 1] * dt;
      pos[k3 + 2] += vel[k3 + 2] * dt;
      if (pos[k3 + 1] < 0 || life[k] <= 0) life[k] = 0;
      else any = true;
    }
    pts.visible = any;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.life.needsUpdate = true;
    return any;
  };
  pts.busy = () => { for (let k = 0; k < max; k++) if (life[k] > 0) return true; return false; };
  pts.activeCount = () => { let n = 0; for (let k = 0; k < max; k++) if (life[k] > 0) n++; return n; };
  pts.clear = () => { life.fill(0); pts.visible = false; geo.attributes.life.needsUpdate = true; };
  return pts;
}

// Secondary Read: pooled angled water-tinted crown-fan quads (32 high / 20 low, 1 draw call, 0 GC, userData.own=true)
export function makeCrownFans(max = 32) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 4 * 3);
  const uv = new Float32Array(max * 4 * 2);
  const alpha = new Float32Array(max * 4);
  const tint = new Float32Array(max * 4);
  const idx = new Uint16Array(max * 6);
  for (let i = 0; i < max; i++) {
    const v = i * 4, uo = v * 2, io = i * 6;
    uv[uo] = 0; uv[uo + 1] = 0; uv[uo + 2] = 1; uv[uo + 3] = 0;
    uv[uo + 4] = 1; uv[uo + 5] = 1; uv[uo + 6] = 0; uv[uo + 7] = 1;
    idx[io] = v; idx[io + 1] = v + 1; idx[io + 2] = v + 2;
    idx[io + 3] = v; idx[io + 4] = v + 2; idx[io + 5] = v + 3;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { light: { value: 1 }, bodyCol: { value: new THREE.Color(0x264a3e) } },
    vertexShader: `attribute float aAlpha; attribute float aTint; varying vec2 vUv; varying float vA; varying float vTint;
      void main(){ vUv = uv; vA = aAlpha; vTint = aTint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float light; uniform vec3 bodyCol; varying vec2 vUv; varying float vA; varying float vTint;
      void main(){ if (vA < 0.004) discard;
        float x = (vUv.x - 0.5) * 2.0; float y = vUv.y;
        float halfW = mix(0.45, 0.96, pow(y, 0.65));
        float edge = 1.0 - smoothstep(halfW - 0.22, halfW, abs(x));
        float crest = 1.0 - smoothstep(0.68, 1.0, y + 0.14 * sin(vUv.x * 15.7));
        float stem = smoothstep(0.0, 0.16, y);
        float shape = edge * crest * stem;
        if (shape < 0.02) discard;
        vec3 cream = mix(vec3(0.965, 0.953, 0.925), bodyCol, 0.22) * light;
        vec3 col = mix(cream, vec3(0.91, 0.365, 0.29), vTint);
        gl_FragColor = vec4(col, shape * vA * 0.78); }`,
  });
  geo.userData.own = true; mat.userData.own = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.visible = false;
  mesh.userData.own = true; mesh.userData.max = max;
  const ox = new Float32Array(max), oy = new Float32Array(max), oz = new Float32Array(max);
  const dx = new Float32Array(max), dz = new Float32Array(max);
  const rad0 = new Float32Array(max), rad1 = new Float32Array(max);
  const w0 = new Float32Array(max), h1 = new Float32Array(max);
  const age = new Float32Array(max), dur = new Float32Array(max), tilt = new Float32Array(max), qTint = new Float32Array(max);
  const rnd = makeDetRng(91243);
  let head = 0;
  const writeQuad = (i, aVal) => {
    const v = i * 4, p0 = v * 3;
    if (aVal <= 0.001) {
      alpha[v] = alpha[v + 1] = alpha[v + 2] = alpha[v + 3] = 0;
      return;
    }
    const u = Math.min(1, age[i] / dur[i]);
    const ease = 1 - Math.pow(1 - u, 3);
    const rr = rad0[i] + (rad1[i] - rad0[i]) * ease;
    const h = h1[i] * Math.sin(Math.min(1, u * 1.12) * Math.PI * 0.78);
    const hw = w0[i] * (0.65 + 0.55 * ease);
    const dxi = dx[i], dzi = dz[i];
    const tx = -dzi * hw, tz = dxi * hw;
    const bx = ox[i] + dxi * rr, by = oy[i], bz = oz[i] + dzi * rr;
    const st = Math.sin(tilt[i] + u * 0.42), ct = Math.cos(tilt[i] + u * 0.42);
    const ux = dxi * st * h, uy = ct * h, uz = dzi * st * h;
    pos[p0] = bx - tx; pos[p0 + 1] = by; pos[p0 + 2] = bz - tz;
    pos[p0 + 3] = bx + tx; pos[p0 + 4] = by; pos[p0 + 5] = bz + tz;
    pos[p0 + 6] = bx + tx * 1.35 + ux; pos[p0 + 7] = by + uy; pos[p0 + 8] = bz + tz * 1.35 + uz;
    pos[p0 + 9] = bx - tx * 1.35 + ux; pos[p0 + 10] = by + uy; pos[p0 + 11] = bz - tz * 1.35 + uz;
    const ti = qTint[i];
    alpha[v] = alpha[v + 1] = alpha[v + 2] = alpha[v + 3] = aVal;
    tint[v] = tint[v + 1] = tint[v + 2] = tint[v + 3] = ti;
  };
  mesh.burst = (x, y, z, n, opts = null) => {
    const count = Math.min(max, Math.max(0, n | 0));
    const hasDir = !!(opts && (opts.dirX != null || opts.dirZ != null));
    const baseAng = hasDir ? Math.atan2(opts.dirZ || 0, opts.dirX || 0) : rnd() * Math.PI * 2;
    const spread = hasDir ? (opts.spread ?? 0.65) : Math.PI;
    const r0 = (opts && opts.rad0) ?? 0.12;
    const r1 = (opts && opts.rad1) ?? 0.55;
    const ww = (opts && opts.w0) ?? 0.15;
    const hh = (opts && opts.h1) ?? 0.48;
    const dd = (opts && opts.dur) ?? 0.24;
    const tl = (opts && opts.tilt) ?? 0.46;
    const pTint = (opts && opts.tint) || 0;
    for (let i = 0; i < count; i++) {
      const k = head++ % max;
      const frac = count > 1 ? i / count : 0;
      const a = hasDir
        ? baseAng + ((frac - 0.5) * 1.6 + (rnd() - 0.5) * 0.35) * spread
        : baseAng + frac * Math.PI * 2 + (rnd() - 0.5) * 0.28;
      ox[k] = x; oy[k] = y; oz[k] = z;
      dx[k] = Math.cos(a); dz[k] = Math.sin(a);
      rad0[k] = r0 * (0.85 + rnd() * 0.3);
      rad1[k] = r1 * (0.82 + rnd() * 0.36);
      w0[k] = ww * (0.82 + rnd() * 0.36);
      h1[k] = hh * (0.78 + rnd() * 0.42);
      dur[k] = dd * (0.85 + rnd() * 0.3);
      age[k] = dur[k] * 0.16;
      tilt[k] = tl + (rnd() - 0.5) * 0.22;
      qTint[k] = pTint;
      writeQuad(k, 1);
    }
    if (count > 0) {
      mesh.visible = true;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
      geo.attributes.aTint.needsUpdate = true;
    }
  };
  mesh.step = (dt) => {
    let any = false;
    for (let k = 0; k < max; k++) {
      if (dur[k] <= 0) continue;
      age[k] += dt;
      if (age[k] >= dur[k]) { dur[k] = 0; age[k] = 0; writeQuad(k, 0); continue; }
      any = true;
      const u = age[k] / dur[k];
      writeQuad(k, (1 - u) * (1 - u * 0.35));
    }
    mesh.visible = any;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    return any;
  };
  mesh.busy = () => { for (let k = 0; k < max; k++) if (dur[k] > 0) return true; return false; };
  mesh.activeCount = () => { let n = 0; for (let k = 0; k < max; k++) if (dur[k] > 0) n++; return n; };
  mesh.clear = () => {
    dur.fill(0); age.fill(0); alpha.fill(0); mesh.visible = false;
    geo.attributes.aAlpha.needsUpdate = true;
  };
  return mesh;
}

// Strictly submerged (y <= -0.05) rising air-bubble pool for underwater inset clarity (16 high / 10 low, gl_PointSize 2..6 px, alpha <= 0.45)
export function makeSubmergedBubbles(max = 16) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const life = new Float32Array(max), size = new Float32Array(max), phase = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('life', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { scale: { value: 260 }, light: { value: 1 } },
    vertexShader: `attribute float life; attribute float size; uniform float scale; varying float vL;
      void main(){ vL = life; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * scale / max(0.25, -mv.z), 2.0, 6.0) * step(0.001, life);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float light; varying float vL;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
        float rim = smoothstep(0.5, 0.28, r) * (0.45 + 0.55 * smoothstep(0.12, 0.36, r));
        float a = rim * clamp(vL * 1.8, 0.0, 1.0) * 0.45;
        gl_FragColor = vec4(vec3(0.88, 0.96, 0.98) * max(light, 0.55), a); }`,
  });
  geo.userData.own = true; mat.userData.own = true;
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 5; pts.visible = false;
  pts.userData.own = true; pts.userData.max = max; pts.userData.pointSizeRange = [2.0, 6.0]; pts.userData.maxAlpha = 0.45; pts.userData.maxYCap = -0.05;
  const rnd = makeDetRng(55109);
  let head = 0;
  pts.burst = (x, y, z, n, opts = null) => {
    const count = Math.min(max, Math.max(0, n | 0));
    const spreadR = (opts && opts.spreadR) ?? 0.16;
    const spreadY = (opts && opts.spreadY) ?? 0.18;
    const riseMin = (opts && opts.riseMin) ?? 0.28;
    const riseMax = (opts && opts.riseMax) ?? 0.62;
    for (let i = 0; i < count; i++) {
      const k = head++ % max;
      const a = rnd() * Math.PI * 2, rr = rnd() * spreadR;
      const k3 = k * 3;
      const sy = Math.min(-0.08, y - rnd() * spreadY);
      pos[k3] = x + Math.cos(a) * rr;
      pos[k3 + 1] = sy;
      pos[k3 + 2] = z + Math.sin(a) * rr;
      vel[k3] = (rnd() - 0.5) * 0.12;
      vel[k3 + 1] = riseMin + rnd() * (riseMax - riseMin);
      vel[k3 + 2] = (rnd() - 0.5) * 0.12;
      life[k] = 0.42 + rnd() * 0.42;
      size[k] = 0.014 + rnd() * 0.016;
      phase[k] = rnd() * Math.PI * 2;
    }
    if (count > 0) {
      pts.visible = true;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.life.needsUpdate = true;
      geo.attributes.size.needsUpdate = true;
    }
  };
  pts.step = (dt) => {
    let any = false;
    for (let k = 0; k < max; k++) {
      if (life[k] <= 0) continue;
      life[k] -= dt;
      phase[k] += dt * 5.2;
      const k3 = k * 3;
      pos[k3] += (vel[k3] + Math.sin(phase[k]) * 0.06) * dt;
      pos[k3 + 1] += vel[k3 + 1] * dt;
      pos[k3 + 2] += (vel[k3 + 2] + Math.cos(phase[k]) * 0.06) * dt;
      // Strictly submerged cap: kill any bubble rising past y = -0.05
      if (pos[k3 + 1] > -0.05 || life[k] <= 0) { life[k] = 0; pos[k3 + 1] = -0.05; }
      else any = true;
    }
    pts.visible = any;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.life.needsUpdate = true;
    return any;
  };
  pts.busy = () => { for (let k = 0; k < max; k++) if (life[k] > 0) return true; return false; };
  pts.activeCount = () => { let n = 0; for (let k = 0; k < max; k++) if (life[k] > 0) n++; return n; };
  pts.maxY = () => { let m = null; for (let k = 0; k < max; k++) if (life[k] > 0) m = m == null ? pos[k * 3 + 1] : Math.max(m, pos[k * 3 + 1]); return m != null ? Math.round(m * 1000) / 1000 : null; };
  pts.clear = () => { life.fill(0); pts.visible = false; geo.attributes.life.needsUpdate = true; };
  return pts;
}

// Rain streaks or snowflakes in a box that follows the camera, animated entirely in the vertex shader (W4-S3-04):
// - a 2.5 m vertical cylinder around the camera stays clear, so no streak sweeps across the lens, the rod tip or the
//   aim reticle (positions are seeded outside it, and the shader drops any streak that a snow sway carries inside);
// - the rain streak slant follows weather.wind (mph) instead of one fixed 0.06 m lean;
// - rain alpha is capped at 0.28 (storm 0.28, rain 0.196), snow keeps its flake read;
// - placement uses a seeded PRNG, so every spot build lays the same streaks.
// spot3d.js builds it lazily, only on the first rain/storm/snow frame of a spot.
export const PRECIP_CLEAR_R = 2.5;
export const RAIN_ALPHA_MAX = 0.28;
const PRECIP_RAIN_LEN = 0.45, PRECIP_SNOW_LEN = 0.06, PRECIP_SNOW_LEAN = 0.04, PRECIP_SNOW_SWAY = 0.8;
// horizontal lean per metre of streak: 0.04 in still air, about 0.17 at 6 mph, 0.35 at 14 mph
export function precipSlant(windMph) { const w = Number.isFinite(+windMph) ? +windMph : 6; return Math.min(0.35, Math.max(0.04, 0.04 + 0.022 * w)); }
export function makePrecip(n = 1600, seed = 40417) {
  const geo = new THREE.BufferGeometry(); const pos = new Float32Array(n * 2 * 3), end = new Float32Array(n * 2);
  const rnd = makeDetRng(seed);
  // seed rain columns outside the cylinder plus the longest rain lean (0.35 x 0.45 m), so a rain streak never needs culling
  const r0 = PRECIP_CLEAR_R + 0.35 * PRECIP_RAIN_LEN + 0.02;
  for (let i = 0; i < n; i++) {
    let x, z;
    do { x = (rnd() - 0.5) * 50; z = -rnd() * 46 + 6; } while (x * x + z * z < r0 * r0);
    const y = rnd() * 24;
    pos.set([x, y, z, x, y, z], i * 6); end[i * 2] = 0; end[i * 2 + 1] = 1;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('endp', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
    uniforms: { time: { value: 0 }, snow: { value: 0 }, amount: { value: 1 }, light: { value: 1 }, slant: { value: precipSlant(6) }, clearR: { value: PRECIP_CLEAR_R }, rainMax: { value: RAIN_ALPHA_MAX } },
    vertexShader: `attribute float endp; uniform float time, snow, slant, clearR; varying float vA;
      void main(){ vec3 p = position; float sp = mix(14.0, 1.4, snow); float y = mod(p.y - time * sp, 24.0) - 4.0;
        vec3 q = vec3(p.x + sin(time * 0.7 + p.z) * snow * ${PRECIP_SNOW_SWAY.toFixed(2)}, y, p.z);
        float len = mix(${PRECIP_RAIN_LEN.toFixed(2)}, ${PRECIP_SNOW_LEN.toFixed(2)}, snow), lean = mix(slant * len, ${PRECIP_SNOW_LEAN.toFixed(2)}, snow);
        float clear = step(clearR + abs(lean), length(q.xz));
        q.y += endp * len * clear; q.x += endp * lean * clear;
        vA = mix(0.28, 0.85, snow) * clear; gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0); }`,
    fragmentShader: `uniform float amount, light, snow, rainMax; varying float vA; void main(){ gl_FragColor = vec4(vec3(0.86, 0.9, 0.95) * light, min(vA * amount, mix(rainMax, 1.0, snow))); }` });
  const seg = new THREE.LineSegments(geo, mat); seg.frustumCulled = false; seg.renderOrder = 7;
  // Measured read of the streaks this frame: runs the vertex shader's own placement over the real position buffer and
  // the live uniforms, and reports the nearest drawn streak end to the camera axis (m), the culled count and the lean.
  seg.userData.measure = () => {
    const u = mat.uniforms, t = u.time.value, sn = u.snow.value;
    const len = PRECIP_RAIN_LEN + (PRECIP_SNOW_LEN - PRECIP_RAIN_LEN) * sn;
    const lean = u.slant.value * len + (PRECIP_SNOW_LEAN - u.slant.value * len) * sn;
    let minR = Infinity, culled = 0, drawn = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 6, qx = pos[k] + Math.sin(t * 0.7 + pos[k + 2]) * sn * PRECIP_SNOW_SWAY, qz = pos[k + 2];
      const r = Math.hypot(qx, qz);
      if (r < u.clearR.value + Math.abs(lean)) { culled++; continue; }
      drawn++;
      minR = Math.min(minR, r, Math.hypot(qx + lean, qz));
    }
    const a = Math.min((sn ? 0.85 : 0.28) * u.amount.value, sn ? 1 : u.rainMax.value);
    return { n, drawn, culled, minR: drawn ? Math.round(minR * 1000) / 1000 : null, lean: Math.round(lean * 10000) / 10000, leanPerM: Math.round(lean / len * 10000) / 10000, alpha: Math.round(a * 1000) / 1000, snow: sn };
  };
  return seg;
}
