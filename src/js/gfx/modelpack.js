// Blender models (asset pack "models"): parsed once after three.js loads, then used by the scenes in place of the
// procedural stand-ins. Trees and rocks become merged, vertex-coloured geometries for instancing; the boat stays a scene.
/* global THREE */
import { loadPack, PACKS, ASSETS } from './assets.js';
import { geoFromScene, markShared } from './util3d.js';

const glbCache = {};
// Parse a GLB that an asset pack registered (base64) and resolve its scene.
export function glb(name) {
  if (glbCache[name]) return glbCache[name];
  const a = ASSETS.get(name); if (!a) return (glbCache[name] = Promise.resolve(null));
  const bin = Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0)).buffer;
  glbCache[name] = new Promise((res) => new THREE.GLTFLoader().parse(bin, '', (g) => res(g.scene), () => res(null)));
  return glbCache[name];
}

export const MODELS = { ready: false, loading: false };
export function loadModels() {
  if (MODELS.p) return MODELS.p;
  if (!PACKS.includes('models')) { MODELS.ready = true; return (MODELS.p = Promise.resolve()); }
  MODELS.loading = true;
  MODELS.p = loadPack('models').then(() => Promise.all(['boat', 'pine', 'oak', 'oak_bare', 'cedar', 'rock'].map((n) => glb(n).then((sc) => {
    if (!sc) return;
    if (n === 'boat') { MODELS.boat = markShared(sc); return; }
    if (n === 'rock') { MODELS.rocks = ['rock0', 'rock1', 'rock2'].map((k) => { const o = sc.getObjectByName(k); if (!o) return null; const c = o.clone(); c.position.set(0, 0, 0); return markShared(geoFromScene(c)); }).filter(Boolean); return; }
    // Encode a 1-bit canopy mask in the unused UV.x channel (0 = bark, 1 = canopy leaves/needles/foliage)
    // so foliageMaterial() applies seasonal instanceColor and wind sway strictly to canopy vertices (W3-P-N05 / CD-WF3-05).
    const isTree = n === 'pine' || n === 'oak' || n === 'oak_bare' || n === 'cedar';
    let barkVerts = 0, canopyVerts = 0, barkR = 0, barkG = 0, barkB = 0;
    const g = geoFromScene(sc, null, isTree ? (geo, _obj, mat) => {
      const mName = (mat && mat.name) || '';
      const isCanopy = /leaf|leaves|needle|foliage/i.test(mName) ? 1 : 0;
      const cnt = geo.attributes.position.count;
      const uvs = new Float32Array(cnt * 2);
      if (isCanopy) {
        for (let i = 0; i < cnt; i++) uvs[i * 2] = 1;
        canopyVerts += cnt;
      } else {
        const vc = geo.attributes.color;
        if (vc) for (let i = 0; i < cnt; i++) { barkR += vc.getX(i); barkG += vc.getY(i); barkB += vc.getZ(i); }
        barkVerts += cnt;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    } : null);
    if (g && isTree) {
      const toSrgb = (v) => Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 1000) / 1000;
      g.userData.canopyMask = {
        barkVerts,
        canopyVerts,
        barkMeanSrgb: barkVerts ? [toSrgb(barkR / barkVerts), toSrgb(barkG / barkVerts), toSrgb(barkB / barkVerts)] : null,
      };
    }
    MODELS[n] = markShared(g);
  })))).catch(() => null).then(() => { MODELS.loading = false; MODELS.ready = true; });
  return MODELS.p;
}
export function modelsDebug() {
  let boatMeshes = 0, boatSharedGeo = 0, boatSharedMat = 0, boatGeoVerts = 0;
  if (MODELS.boat) {
    MODELS.boat.traverse((o) => {
      if (!o.isMesh) return;
      boatMeshes++;
      if (o.geometry && o.geometry.userData && o.geometry.userData.shared === true && !o.geometry.userData.own) boatSharedGeo++;
      if (o.geometry && o.geometry.attributes && o.geometry.attributes.position) boatGeoVerts += o.geometry.attributes.position.count;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.length && mats.every((m) => m && m.userData && m.userData.shared === true && !m.userData.own)) boatSharedMat++;
    });
  }
  const okGeo = (g) => !!(g && g.userData && g.userData.shared === true && !g.userData.own && g.attributes && g.attributes.position && g.attributes.position.count > 0);
  const geoms = { pine: okGeo(MODELS.pine), oak: okGeo(MODELS.oak), oak_bare: okGeo(MODELS.oak_bare), cedar: okGeo(MODELS.cedar) };
  if (MODELS.rocks) MODELS.rocks.forEach((g, i) => { geoms['rock' + i] = okGeo(g); });
  const maskOf = (g) => (g && g.userData && g.userData.canopyMask ? { ...g.userData.canopyMask } : null);
  const canopyMasks = { pine: maskOf(MODELS.pine), oak: maskOf(MODELS.oak), oak_bare: maskOf(MODELS.oak_bare), cedar: maskOf(MODELS.cedar) };
  return { ready: !!MODELS.ready, boat: { meshes: boatMeshes, sharedGeo: boatSharedGeo, sharedMat: boatSharedMat, verts: boatGeoVerts }, geoms, canopyMasks };
}
