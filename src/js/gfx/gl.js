// WebGL layer: loads the vendored three.js after first paint, owns the renderer and the quality tier,
// and falls back to the 2D canvas renderer when WebGL is missing, too slow, or turned off (?gl=0 / Settings).
/* global THREE */
import { G } from '../state.js';
import { loadModels } from './modelpack.js';
import { markShared } from './util3d.js';

// loading stays true until initGL settles (3D ready or 2D fallback)
export const GFX = { mode: '2d', want: '3d', ready: false, loading: true, tier: 'high', renderer: null, envMap: null, envRT: null, envCount: 0, error: null, gpu: '', slow: 0, frames: 0, ms: 0, contextLost: false, restores: 0 };

// Static high-tier 32x16 equirectangular sky-ground PMREM cubemap generated ONCE per WebGL context (CD-WF3-03; 0 PMREM on low tier).
export function ensureSkyIBL() {
  if (GFX.tier !== 'high' || !GFX.renderer || GFX.contextLost || GFX.envMap) return GFX.envMap;
  if (typeof THREE === 'undefined' || !THREE.PMREMGenerator) return null;
  const W = 32, H = 16, data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = 1 - (y + 0.5) / H; // 1 zenith -> 0 nadir
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      let r, g, b;
      if (v >= 0.5) {
        const t = Math.pow((v - 0.5) * 2, 0.6); // 0 horizon -> 1 zenith
        r = 218 + (58 - 218) * t; g = 212 + (111 - 212) * t; b = 196 + (181 - 196) * t;
        // warm golden-hour sun patch near u=0.25, v=0.68
        const du = Math.min(Math.abs(u - 0.25), 1 - Math.abs(u - 0.25));
        const dv = v - 0.68;
        const sun = Math.exp(-(du * du * 24 + dv * dv * 32));
        r = Math.min(255, r + sun * 90); g = Math.min(255, g + sun * 72); b = Math.min(255, b + sun * 42);
      } else {
        const t = (0.5 - v) * 2; // 0 horizon -> 1 nadir (lake & pine bounce)
        r = 168 + (38 - 168) * t; g = 174 + (62 - 174) * t; b = 166 + (58 - 166) * t;
      }
      const k = (y * W + x) * 4;
      data[k] = r | 0; data[k + 1] = g | 0; data[k + 2] = b | 0; data[k + 3] = 255;
    }
  }
  const eq = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  eq.mapping = THREE.EquirectangularReflectionMapping;
  eq.colorSpace = THREE.SRGBColorSpace;
  eq.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(GFX.renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(eq);
  eq.dispose();
  pmrem.dispose();
  markShared(rt.texture);
  GFX.envRT = rt;
  GFX.envMap = rt.texture;
  GFX.envCount++;
  return GFX.envMap;
}
function dropSkyIBL() {
  if (GFX.envRT) {
    if (GFX.envMap && GFX.envMap.userData) delete GFX.envMap.userData.shared;
    GFX.envRT.dispose();
    GFX.envRT = null;
    GFX.envMap = null;
  }
}
const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
let canvas = null, loadP = null, glInitAttempted = false;
let ctxHooks = { onLost: null, onRestored: null };
export function setContextHooks(hooks = {}) { ctxHooks = { onLost: hooks.onLost || null, onRestored: hooks.onRestored || null }; }

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('failed to load ' + src)); document.head.appendChild(s); });
}
function webglOK() {
  try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch (e) { return false; }
}
// Which renderer the player asked for: Settings "graphics" (auto/high/low/2d), overridden by ?gl=0 or ?q=high|low.
export function wanted() {
  if (params.get('gl') === '0') return '2d';
  const g = (G.S && G.S.settings.graphics) || 'auto';
  return g === '2d' ? '2d' : '3d';
}
export function pickTier(gpu = GFX.gpu) {
  const q = params.get('q'); if (q === 'high' || q === 'low') return q;
  const g = (G.S && G.S.settings.graphics) || 'auto'; if (g === 'high' || g === 'low') return g;
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  const small = Math.min(window.innerWidth, window.innerHeight) < 600 || /Mobi|Android/i.test(navigator.userAgent);
  return small ? 'low' : 'high';
}

// Start loading three.js and create the renderer. Resolves with the renderer or null (2D fallback).
export function initGL() {
  glInitAttempted = true;
  if (loadP) return loadP;
  GFX.want = wanted();
  if (GFX.want === '2d' || !webglOK()) { GFX.mode = '2d'; GFX.loading = false; GFX.error = GFX.want === '2d' ? null : 'no WebGL2'; return (loadP = Promise.resolve(null)); }
  GFX.loading = true;
  const loadThree = typeof THREE !== 'undefined' ? Promise.resolve() : loadScript('vendor/three-0.180.0.min.js');
  loadP = loadThree.then(() => {
    canvas = document.createElement('canvas'); canvas.id = 'gl'; canvas.setAttribute('aria-hidden', 'true');
    document.getElementById('stage').prepend(canvas);
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!window.__TEST__ });
    const gl = r.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info');
    GFX.gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    GFX.tier = pickTier(GFX.gpu);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    r.autoClear = true;
    GFX.renderer = r; GFX.mode = '3d';
    if (GFX.tier === 'high') ensureSkyIBL();
    return loadModels().then(() => { GFX.ready = true; GFX.loading = false; return r; });
  }).then((r) => {
    if (!r) return null;
    resizeGL();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      GFX.contextLost = true;
      GFX.mode = '2d';
      GFX.error = 'context lost';
      dropSkyIBL();
      document.body.classList.remove('gl');
      if (ctxHooks.onLost) ctxHooks.onLost();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      GFX.contextLost = false;
      GFX.error = null;
      GFX.restores++;
      if (GFX.renderer && typeof GFX.renderer.resetState === 'function') GFX.renderer.resetState();
      GFX.want = wanted();
      if (GFX.want === '3d' && GFX.ready) {
        GFX.mode = '3d';
        GFX.tier = pickTier(GFX.gpu);
        if (GFX.tier === 'high') ensureSkyIBL();
        document.body.classList.add('gl');
        resizeGL();
      }
      if (ctxHooks.onRestored) ctxHooks.onRestored();
    });
    document.body.classList.add('gl');
    return r;
  }).catch((e) => { GFX.mode = '2d'; GFX.loading = false; GFX.error = String(e && e.message || e); return null; });
  return loadP;
}

// Apply live Settings -> Graphics changes ('auto'|'high'|'low'|'2d') without requiring a page reload.
export function applyGraphicsSetting() {
  const nextWant = wanted();
  GFX.want = nextWant;
  if (!glInitAttempted) return { changed: false, dropped: false, needInit: false };
  if (nextWant === '2d') {
    const changed = GFX.mode !== '2d' || document.body.classList.contains('gl');
    GFX.mode = '2d';
    document.body.classList.remove('gl');
    return { changed, dropped: changed, needInit: false };
  }
  if (GFX.renderer && GFX.ready && !GFX.contextLost) {
    const nextTier = pickTier(GFX.gpu);
    const modeChanged = GFX.mode !== '3d';
    const tierChanged = GFX.tier !== nextTier;
    GFX.mode = '3d';
    document.body.classList.add('gl');
    if (tierChanged) setTier(nextTier);
    else if (modeChanged) resizeGL();
    return { changed: modeChanged || tierChanged, dropped: modeChanged || tierChanged, needInit: false };
  }
  if (!GFX.renderer && !GFX.loading && !GFX.contextLost && webglOK()) {
    loadP = null;
    return { changed: true, dropped: true, needInit: true };
  }
  return { changed: false, dropped: false, needInit: false };
}

export function pixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  return Math.min(dpr, GFX.tier === 'high' ? 2 : 1.25);
}
export function resizeGL() {
  const r = GFX.renderer; if (!r) return;
  r.setPixelRatio(pixelRatio()); r.setSize(window.innerWidth, window.innerHeight, true);
}
export function setTier(t) { GFX.tier = t; if (t === 'high') ensureSkyIBL(); resizeGL(); }
export const glActive = () => GFX.mode === '3d' && GFX.ready;
export function glMemory() {
  const m = GFX.renderer && GFX.renderer.info && GFX.renderer.info.memory;
  return m ? { geometries: m.geometries, textures: m.textures } : null;
}
// Frame-time watchdog: on a sustained slow tier drop from high to low (the 2D fallback stays a Settings choice).
export function frameTiming(dtMs) {
  if (!glActive() || window.__TEST__) return;
  if (dtMs > 200 || dtMs <= 0) return; // one-off hitches (scene builds, shader compiles) don't count
  GFX.frames++; GFX.ms = GFX.ms * 0.98 + dtMs * 0.02;
  if (GFX.frames > 240 && GFX.ms > 38 && GFX.tier === 'high') { GFX.tier = 'low'; GFX.frames = 0; resizeGL(); GFX.dropped = true; }
}
