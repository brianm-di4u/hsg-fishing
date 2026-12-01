// Small three.js helpers.
/* global THREE */

// Merge geometries that may differ in attributes: keeps position, normal and color (filling white), drops the rest.
export function mergeGeo(list) {
  const ps = [], ns = [], cs = [], uvs = [], idx = []; let off = 0;
  for (const g0 of list) {
    const g = g0.index ? g0 : g0; g.computeVertexNormals && !g.attributes.normal && g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      ps.push(p.getX(i), p.getY(i), p.getZ(i)); ns.push(n.getX(i), n.getY(i), n.getZ(i));
      if (c) cs.push(c.getX(i), c.getY(i), c.getZ(i)); else cs.push(1, 1, 1);
      if (uv) uvs.push(uv.getX(i), uv.getY(i)); else uvs.push(0, 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off); else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); out.setIndex(idx);
  return out;
}
export const GPU_STATS = { sharedDisposed: 0, ownTexDisposed: 0, rtDisposed: 0 };
const isShared = (x) => !!(x && x.userData && x.userData.shared === true);
const isOwnedTex = (t) => !!(t && t.isTexture && t.userData && t.userData.own === true && !t.userData.shared);

// Tag a shared cached BufferGeometry, Material, Texture, or Object3D subtree so disposeTree() never frees it.
export function markShared(obj) {
  if (!obj) return obj;
  if (obj.isBufferGeometry || obj.isMaterial || obj.isTexture) {
    obj.userData = obj.userData || {};
    obj.userData.shared = true;
    delete obj.userData.own;
    if (!obj.userData._sharedWatch && typeof obj.addEventListener === 'function') {
      obj.userData._sharedWatch = true;
      obj.addEventListener('dispose', () => { if (obj.userData && obj.userData.shared === true) GPU_STATS.sharedDisposed++; });
    }
    return obj;
  }
  if (typeof obj.traverse === 'function') {
    obj.traverse((o) => {
      if (o.geometry) markShared(o.geometry);
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          markShared(m);
          for (const k in m) { const v = m[k]; if (v && v.isTexture) markShared(v); }
          if (m.uniforms) {
            for (const k in m.uniforms) {
              const u = m.uniforms[k];
              if (!u) continue;
              if (Array.isArray(u.value)) { for (const item of u.value) if (item && item.isTexture) markShared(item); }
              else if (u.value && u.value.isTexture) markShared(u.value);
            }
          }
        }
      }
    });
  }
  return obj;
}

export function disposeTree(root) {
  if (!root) return;
  const seen = new Set();
  const dropTex = (t) => {
    if (!isOwnedTex(t) || seen.has(t)) return;
    seen.add(t);
    t.dispose();
    GPU_STATS.ownTexDisposed++;
  };
  root.traverse((o) => {
    if (o.geometry && !isShared(o.geometry) && !seen.has(o.geometry)) {
      seen.add(o.geometry);
      o.geometry.dispose();
    }
    if (o.isInstancedMesh && typeof o.dispose === 'function' && !seen.has(o)) {
      seen.add(o);
      o.dispose();
    }
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || isShared(m) || seen.has(m)) continue;
        seen.add(m);
        if (m.map) dropTex(m.map);
        if (m.uniforms) {
          for (const k in m.uniforms) {
            const u = m.uniforms[k];
            if (!u) continue;
            const v = u.value;
            if (Array.isArray(v)) { for (const item of v) dropTex(item); }
            else dropTex(v);
          }
        }
        m.dispose();
      }
    }
  });
}

// A glTF scene → one BufferGeometry (world transforms applied) with a colour attribute from each material's base
// colour (or its vertex colours), ready for instancing with a vertex-colour material.
export function geoFromScene(root, filter, tagMesh) {
  root.updateMatrixWorld(true); const parts = [];
  root.traverse((o) => {
    if (!o.isMesh || (filter && !filter(o))) return;
    const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const m = Array.isArray(o.material) ? o.material[0] : o.material; const c = (m && m.color) ? m.color : new THREE.Color(1, 1, 1);
    const n = g.attributes.position.count; const col = new Float32Array(n * 3); const vc = g.attributes.color;
    // vertex colours carry the shading when present (the Blender trees); otherwise the material's base colour
    for (let i = 0; i < n; i++) { col[i * 3] = vc ? vc.getX(i) : c.r; col[i * 3 + 1] = vc ? vc.getY(i) : c.g; col[i * 3 + 2] = vc ? vc.getZ(i) : c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (tagMesh) tagMesh(g, o, m);
    parts.push(g);
  });
  const out = parts.length ? mergeGeo(parts) : null;
  for (const g of parts) g.dispose();
  return out;
}
