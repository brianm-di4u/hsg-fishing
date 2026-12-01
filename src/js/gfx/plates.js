// Loads painted scene backdrops ("scenes") on Title boot and defers the 20 painted species plates ("fish")
// until entering gameplay/journal/weigh-in or idle after Title settle (W3-S4-03).
import { PLATES, SCENES } from '../art.js';
import { SPECIES } from '../data.js';
import { loadPack, image } from './assets.js';

const SCENE_NAMES = ['title-wide', 'title-tall', 'weighin', 'dam-remmel', 'dam-carpenter', 'dam-blakely', 'dam-degray'];
export const PLATE_STATE = { scenesReady: false, fishReady: false, scenesLoading: false, fishLoading: false, loading: false, ready: false };

function syncPlateState() {
  PLATE_STATE.loading = !!(PLATE_STATE.scenesLoading || PLATE_STATE.fishLoading);
  PLATE_STATE.ready = !!(PLATE_STATE.scenesReady && PLATE_STATE.fishReady);
}
const artDisabled = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('art') === '0';

export function loadScenePlates() {
  if (PLATE_STATE.scenesLoading || PLATE_STATE.scenesReady) return PLATE_STATE.scenesP || Promise.resolve();
  if (artDisabled()) { PLATE_STATE.scenesReady = true; PLATE_STATE.fishReady = true; syncPlateState(); return Promise.resolve(); }
  PLATE_STATE.scenesLoading = true;
  syncPlateState();
  PLATE_STATE.scenesP = loadPack('scenes')
    .then(() => Promise.all(SCENE_NAMES.map((n) => image('scene-' + n).then((img) => { if (img) SCENES[n] = img; }))))
    .then(() => { PLATE_STATE.scenesLoading = false; PLATE_STATE.scenesReady = true; syncPlateState(); });
  return PLATE_STATE.scenesP;
}

export function loadFishPlates() {
  if (PLATE_STATE.fishLoading || PLATE_STATE.fishReady) return PLATE_STATE.fishP || Promise.resolve();
  if (artDisabled()) { PLATE_STATE.fishReady = true; syncPlateState(); return Promise.resolve(); }
  PLATE_STATE.fishLoading = true;
  syncPlateState();
  PLATE_STATE.fishP = loadPack('fish')
    .then(() => Promise.all(Object.keys(SPECIES).map((sp) => image('fish-' + sp).then((img) => { if (img) PLATES[sp] = img; }))))
    .then(() => { PLATE_STATE.fishLoading = false; PLATE_STATE.fishReady = true; syncPlateState(); });
  return PLATE_STATE.fishP;
}

export function loadPlates() {
  return Promise.all([loadScenePlates(), loadFishPlates()]);
}
