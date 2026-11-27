// Fish textures for the 3D scenes: the painted species plate when its asset is loaded, else the procedural
// vector fish, drawn into a tier-scaled canvas (1024×512 aniso 4 high / 512×256 aniso 1 low, head right)
// so every species shares one 2:1 card aspect while cutting low-tier VRAM by 75% (W3-S4-03).
/* global THREE */
import { drawFish, PLATES } from '../art.js';
import { SPECIES } from '../data.js';
import { GFX } from './gl.js';
import { markShared } from './util3d.js';

const cache = {};
let supersededDisposed = 0;
export function fishTexture(sp) {
  const painted = !!PLATES[sp];
  const high = GFX.tier === 'high';
  const w = high ? 1024 : 512, h = high ? 512 : 256, aniso = high ? 4 : 1;
  const c = cache[sp]; if (c && c.painted === painted && c.w === w && c.h === h) return c;
  if (c && c.tex) { delete c.tex.userData.shared; c.tex.dispose(); supersededDisposed++; }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d');
  if (painted) {
    const im = PLATES[sp];
    const pad = high ? 24 : 12;
    const k = Math.min((w - pad) / im.width, (h - pad) / im.height);
    x.drawImage(im, w / 2 - im.width * k / 2, h / 2 - im.height * k / 2, im.width * k, im.height * k);
  } else {
    drawFish(x, sp, w / 2, h / 2, (high ? 780 : 390) / (SPECIES[sp] ? SPECIES[sp].art.len : 1), { dpr: 1 });
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso; markShared(tex);
  return (cache[sp] = { tex, aspect: 2, painted, w, h, aniso });
}
export function fishTexDebug() {
  const entries = {};
  for (const sp in cache) {
    const e = cache[sp], t = e && e.tex;
    entries[sp] = { painted: !!e.painted, shared: !!(t && t.userData && t.userData.shared === true), own: !!(t && t.userData && t.userData.own === true), w: t && t.image ? t.image.width : 0, h: t && t.image ? t.image.height : 0, aniso: t ? t.anisotropy : 0 };
  }
  return { count: Object.keys(entries).length, supersededDisposed, entries };
}
