// Models: GLB assets from the asset packs (Blender sources in art-src/blender/) with procedural stand-ins,
// so a scene can render before (or without) the packs. Units are metres; +x is forward for boats.
/* global THREE */
import { MODELS } from './modelpack.js';

// Canonical unified tournament bass boat livery (Navy #1F3F8A + Cream/Silver #F6F3EC / #E8E6DF; W3-S1-03 / W2-S2-08)
export const BOAT_LIVERY = { hullHex: 0x1f3f8a, trimHex: 0xe8e6df, hullCss: '#1F3F8A', creamCss: '#F6F3EC', trimCss: '#E8E6DF' };

// The bass boat: the Blender model when the models pack is loaded, else the procedural stand-in.
export function makeBoat(colors = {}) {
  if (MODELS.boat) {
    const b = MODELS.boat.clone(true);
    b.userData.length = 6.2;
    b.userData.motor = b.getObjectByName('motor');
    b.userData.liveryHullHex = BOAT_LIVERY.hullHex;
    // Clone ONLY the bow/dash sonar 'screen' material instance to add a diegetic backlight in the HUD sonar-column blue without mutating shared MODELS.boat (CD-WF6-04).
    // Exact name match: the glass 'windscreen' material must stay unlit (W3-S3-04).
    let screenLit = false;
    b.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const patch = (m) => {
        if (!m || m.name !== 'screen') return m;
        const c = m.clone();
        c.userData = {};
        c.emissive = new THREE.Color(0x1d5878);
        c.emissiveIntensity = 0.55;
        screenLit = true;
        return c;
      };
      if (Array.isArray(o.material)) o.material = o.material.map(patch);
      else o.material = patch(o.material);
    });
    b.userData.screenBacklit = screenLit;
    return b;
  }
  return proceduralBoat(colors);
}
// A procedural bass boat: lofted hull, deck, console, outboard, trolling motor.
function proceduralBoat(colors = {}) {
  const g = new THREE.Group();
  const hullHex = colors.paint ?? BOAT_LIVERY.hullHex;
  const trimHex = colors.trim ?? BOAT_LIVERY.trimHex;
  const paint = new THREE.Color(hullHex), trim = new THREE.Color(trimHex), dark = new THREE.Color(0x1d2024);
  g.userData.liveryHullHex = hullHex;
  g.userData.liveryTrimHex = trimHex;
  const Lb = 6.2, B = 2.35;
  const halfW = (t) => (t < 0.72 ? B / 2 * (0.92 + 0.08 * Math.sin(t / 0.72 * Math.PI / 2)) : B / 2 * Math.cos((t - 0.72) / 0.28 * Math.PI / 2) ** 0.8);
  const keel = (t) => -0.42 + 0.3 * Math.max(0, (t - 0.75) / 0.25) ** 2;
  const N = 24, pos = [], col = [], idx = [];
  const ring = (t) => { const x = t * Lb - Lb * 0.45, w = halfW(t), k = keel(t); return [[x, 0.32, -w], [x, -0.05, -w * 0.96], [x, k, 0], [x, -0.05, w * 0.96], [x, 0.32, w]]; };
  for (let i = 0; i <= N; i++) { const t = i / N; for (const [j, p] of ring(t).entries()) { pos.push(...p); const c = j === 0 || j === 4 ? trim : paint; col.push(c.r, c.g, c.b); } }
  for (let i = 0; i < N; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const hull = new THREE.BufferGeometry(); hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hull.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); hull.setIndex(idx); hull.computeVertexNormals();
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.3, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(hull, hullMat));
  // deck: carpet grey
  const deckShape = new THREE.Shape(); for (let i = 0; i <= N; i++) { const t = i / N; i ? deckShape.lineTo(t * Lb - Lb * 0.45, halfW(t) * 0.97) : deckShape.moveTo(-Lb * 0.45, halfW(0) * 0.97); }
  for (let i = N; i >= 0; i--) { const t = i / N; deckShape.lineTo(t * Lb - Lb * 0.45, -halfW(t) * 0.97); }
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(deckShape), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
  deck.rotation.x = -Math.PI / 2; deck.position.y = 0.3; deck.scale.z = -1; g.add(deck);
  const box = (w, h, d, c, x, y, z, m = {}) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...m })); o.position.set(x, y, z); g.add(o); return o; };
  box(0.7, 0.55, 0.5, trim, 0.1, 0.58, 0.55);                 // console
  box(0.05, 0.3, 0.45, 0x2b3a44, 0.42, 0.95, 0.55, { metalness: 0.2, roughness: 0.1, transparent: true, opacity: 0.6 }); // windscreen
  box(0.55, 0.35, 0.6, dark, -0.6, 0.5, -0.45); box(0.55, 0.35, 0.6, dark, -0.6, 0.5, 0.45); // seats
  const motor = box(0.5, 0.9, 0.42, dark, -Lb * 0.45 - 0.25, 0.55, 0, { metalness: 0.4, roughness: 0.35 });
  box(0.18, 0.7, 0.12, dark, -Lb * 0.45 - 0.3, -0.15, 0);       // lower unit
  box(0.5, 0.08, 0.14, 0xb8b8b8, -Lb * 0.45 - 0.15, 0.92, 0, { metalness: 0.8, roughness: 0.3 }); // cowl stripe
  // trolling motor stowed on the port bow
  const tm = box(1.3, 0.07, 0.07, 0x222222, Lb * 0.43, 0.42, -0.62); tm.rotation.y = 0.12;
  box(0.32, 0.16, 0.18, 0x222222, Lb * 0.5, 0.48, -0.66);
  box(0.4, 0.12, 0.14, 0x2a2a2a, Lb * 0.33, 0.4, -0.55);
  g.userData.motor = motor; g.userData.length = Lb;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  return g;
}

// Foam wake ribbon: a strip that follows a list of world points with widening, fading width. The foam breakup is
// smooth bilinear value noise (smoothstep-faded lattice, two octaves), not one flat hash per floor() cell, and the V opens
// with sqrt(age): fast behind the transom, easing out downstream (W4-S3-04 / WF-4 CONTRACT §B.8).
export function makeWake(maxPts = 64) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxPts * 2 * 3), aux = new Float32Array(maxPts * 2 * 2);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aux', new THREE.BufferAttribute(aux, 2).setUsage(THREE.DynamicDrawUsage));
  const idx = []; for (let i = 0; i < maxPts - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); } geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { time: { value: 0 }, light: { value: 1 } },
    vertexShader: `attribute vec2 aux; varying vec2 vA; void main(){ vA = aux; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float time, light; varying vec2 vA;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y); }
      void main(){ float age = vA.x, side = abs(vA.y * 2.0 - 1.0);
        float edge = smoothstep(1.0, 0.55, side) * (0.35 + 0.65 * smoothstep(0.2, 0.95, side));
        vec2 np = vec2(vA.y * 7.0, age * 16.0 - time * 1.4);
        float n = 0.65 * vnoise(np) + 0.35 * vnoise(np * 2.03 + vec2(5.2, 1.3));
        float a = edge * (1.0 - age) * (0.55 + 0.45 * n);
        gl_FragColor = vec4(vec3(0.92, 0.95, 0.96) * light, a * 0.85); }`,
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2;
  const pts = [];
  mesh.reset = () => { pts.length = 0; geo.setDrawRange(0, 0); mesh.userData.n = 0; };
  // p: [x, z] world; dir: heading radians; w0/w1: start/end half-width; y: water height
  mesh.push = (x, z, t) => { pts.unshift({ x, z, t }); if (pts.length > maxPts) pts.pop(); };
  mesh.update = (now, life, w0, w1, y = 0.02) => {
    while (pts.length && now - pts[pts.length - 1].t > life) pts.pop();
    const n = pts.length; if (n < 2) { geo.setDrawRange(0, 0); mesh.userData.n = 0; return; }
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[Math.min(n - 1, i + 1)], r = pts[Math.max(0, i - 1)];
      let dx = r.x - q.x, dz = r.z - q.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const age = Math.min(1, (now - p.t) / life), w = w0 + (w1 - w0) * Math.sqrt(age);
      pos.set([p.x - dz * w, y, p.z + dx * w, p.x + dz * w, y, p.z - dx * w], i * 6); aux.set([age, 0, age, 1], i * 4);
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.aux.needsUpdate = true; geo.setDrawRange(0, (n - 1) * 6);
    mat.uniforms.time.value = now; mesh.userData.w0 = w0; mesh.userData.w1 = w1; mesh.userData.n = n;
  };
  // Measured V profile: each live ribbon point's age and half-width (m), read back from the position buffer.
  mesh.measure = () => {
    const n = mesh.userData.n || 0, out = [];
    for (let i = 0; i < n && i < pts.length; i++) {
      const k = i * 6, hw = Math.hypot(pos[k + 3] - pos[k], pos[k + 5] - pos[k + 2]) / 2;
      out.push([Math.round(aux[i * 4] * 1000) / 1000, Math.round(hw * 1000) / 1000]);
    }
    return { w0: mesh.userData.w0 ?? null, w1: mesh.userData.w1 ?? null, pts: out, noise: /vnoise\(np\)/.test(mat.fragmentShader) && !/h2\(floor\(/.test(mat.fragmentShader) ? 'bilinear' : 'cell' };
  };
  return mesh;
}
