// Fish textures for the 3D scenes: the painted species plate when its asset is loaded, else the procedural
// vector fish, drawn into a tier-scaled canvas (1024×512 aniso 4 high / 512×256 aniso 1 low, head right)
// (one 2:1 texture size per tier, cutting low-tier VRAM by 75%, W3-S4-03). The card itself is fitted to each
// species' drawn content (W3-S1-04): fit = the alpha >= 0.5 bounds in texture UV, aspect = their true width/height,
// so a deep 1.75:1 bluegill and a slender 3:1 gar no longer share one padded 2:1 card.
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
  let drawn = null;
  if (painted) {
    const im = PLATES[sp];
    const pad = high ? 24 : 12;
    const k = Math.min((w - pad) / im.width, (h - pad) / im.height);
    drawn = [Math.floor(w / 2 - im.width * k / 2), Math.floor(h / 2 - im.height * k / 2), Math.ceil(im.width * k), Math.ceil(im.height * k)];
    x.drawImage(im, w / 2 - im.width * k / 2, h / 2 - im.height * k / 2, im.width * k, im.height * k);
  } else {
    drawFish(x, sp, w / 2, h / 2, (high ? 780 : 390) / (SPECIES[sp] ? SPECIES[sp].art.len : 1), { dpr: 1 });
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso; markShared(tex);
  const fit = contentFit(x, w, h, painted ? drawn : null);
  return (cache[sp] = { tex, aspect: fit.aspect, cardAspect: w / h, fit: fit.uv, fitBy: fit.by, plate: painted ? [PLATES[sp].naturalWidth || PLATES[sp].width, PLATES[sp].naturalHeight || PLATES[sp].height] : null, painted, w, h, aniso });
}
// Bounds of the pixels the fish shader keeps (alpha >= 0.5), padded 2 px; v runs bottom-up like the texture UV.
// Falls back to the plate's drawn rectangle (or the whole card) if the canvas cannot be read.
function contentFit(x, w, h, rect) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, by = 'alpha';
  try {
    const d = x.getImageData(0, 0, w, h).data;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (d[(j * w + i) * 4 + 3] >= 128) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
  } catch (e) { x1 = -1; }
  if (x1 < x0 || y1 < y0) { by = rect ? 'rect' : 'card'; [x0, y0, x1, y1] = rect ? [rect[0], rect[1], rect[0] + rect[2] - 1, rect[1] + rect[3] - 1] : [0, 0, w - 1, h - 1]; }
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(w, x1 + 3); y1 = Math.min(h, y1 + 3);
  return { aspect: (x1 - x0) / (y1 - y0), uv: [x0 / w, x1 / w, 1 - y1 / h, 1 - y0 / h], by };
}
export function fishTexDebug() {
  const entries = {};
  for (const sp in cache) {
    const e = cache[sp], t = e && e.tex;
    entries[sp] = { aspect: Math.round(e.aspect * 1000) / 1000, fit: e.fit.map((v) => Math.round(v * 10000) / 10000), fitBy: e.fitBy, plate: e.plate, painted: !!e.painted, shared: !!(t && t.userData && t.userData.shared === true), own: !!(t && t.userData && t.userData.own === true), w: t && t.image ? t.image.width : 0, h: t && t.image ? t.image.height : 0, aniso: t ? t.anisotropy : 0 };
  }
  return { count: Object.keys(entries).length, supersededDisposed, entries };
}
