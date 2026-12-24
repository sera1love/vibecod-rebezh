import { S, local, saveLocal } from './state.js';

/* Встроенная копия данных — чтобы гараж работал даже при открытии без сервера.
   При наличии data/*.json они имеют приоритет. */
const FALLBACK = {
  cars: {
    defaults: { scale: 1, yaw: 0, yOffset: 0, wheelbase: 2.6, track: 1.62, wheelRadius: .34, mass: 1250, power: 6400, grip: 2.6, steer: .52, suspension: .34, stiffness: 38, drive: 'rwd', topSpeed: 58, paint: '#c81e3c', wheelAxis: 'x' },
    cars: [
      { id: 'siluet', name: 'СИЛУЭТ S1', tag: 'Спорткупе', file: 'assets/models/cars/siluet.glb', paintTex: 'assets/textures/cars/siluet_paint.jpg', specs: ['320 л.с.', '1280 кг', 'RWD'], tune: { power: 7200, mass: 1280, topSpeed: 66, grip: 2.9 } },
      { id: 'vector', name: 'ВЕКТОР GT', tag: 'Хот-хэтч', file: 'assets/models/cars/vector.glb', specs: ['240 л.с.', '1180 кг', 'FWD'], tune: { drive: 'fwd', power: 5600, mass: 1180, topSpeed: 54, wheelbase: 2.5 } },
      { id: 'taiga', name: 'ТАЙГА 4×4', tag: 'Внедорожник', file: 'assets/models/cars/taiga.glb', specs: ['210 л.с.', '1980 кг', 'AWD'], tune: { drive: 'awd', power: 6000, mass: 1980, topSpeed: 44, grip: 2.3, wheelRadius: .44, suspension: .5, stiffness: 30, track: 1.78, wheelbase: 2.85 } },
      { id: 'bulvar', name: 'БУЛЬВАР 500', tag: 'Седан', file: 'assets/models/cars/bulvar.glb', specs: ['190 л.с.', '1520 кг', 'RWD'], tune: { power: 5200, mass: 1520, topSpeed: 50, grip: 2.4, wheelbase: 2.8 } },
      { id: 'sprint', name: 'СПРИНТ RS', tag: 'Ралли-хэтч', file: 'assets/models/cars/sprint.glb', specs: ['300 л.с.', '1320 кг', 'AWD'], tune: { drive: 'awd', power: 7000, mass: 1320, topSpeed: 58, grip: 3, suspension: .42, stiffness: 34 } },
      { id: 'tyagach', name: 'ТЯГАЧ М-7', tag: 'Пикап', file: 'assets/models/cars/tyagach.glb', specs: ['260 л.с.', '2350 кг', 'RWD'], tune: { power: 6200, mass: 2350, topSpeed: 42, grip: 2.2, wheelRadius: .42, track: 1.8, wheelbase: 3.3, suspension: .46 } },
      { id: 'neon', name: 'НЕОН RX', tag: 'Дрифт-купе', file: 'assets/models/cars/neon.glb', specs: ['350 л.с.', '1240 кг', 'RWD'], tune: { power: 8200, mass: 1240, topSpeed: 62, grip: 2.15, steer: .62 } },
      { id: 'demo-gt', name: 'DEMO GT', tag: 'Демо-модель · CDN', demo: true, file: 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/ferrari.glb', specs: ['480 л.с.', '1300 кг', 'RWD'], tune: { power: 7800, mass: 1300, topSpeed: 70, grip: 3, wheelbase: 2.7, track: 1.66, wheelRadius: .35, paint: '#d21f3c' } }
    ]
  },
  maps: {
    defaults: { scale: 1, groundY: null, size: 420, collision: true, env: { fog: '#0a1020', density: .0055, sky: '#0b1430', moon: 1.05 } },
    maps: [
      { id: 'port', name: 'ПОРТ-7', tag: 'Склады и краны', file: 'assets/models/maps/port.glb', size: 500, spawn: { pos: [0, 0, 0], yaw: 0 }, routes: [], checkpoints: [] },
      { id: 'serpantin', name: 'СЕРПАНТИН', tag: 'Горная дорога', file: 'assets/models/maps/serpantin.glb', size: 700, spawn: { pos: [0, 0, 0], yaw: 0 }, routes: [], checkpoints: [] },
      { id: 'downtown', name: 'ДАУНТАУН', tag: 'Городская сетка', file: 'assets/models/maps/downtown.glb', size: 520, spawn: { pos: [0, 0, 0], yaw: 0 }, routes: [], checkpoints: [] },
      { id: 'promzona', name: 'ПРОМЗОНА', tag: 'Цеха и трубы', file: 'assets/models/maps/promzona.glb', size: 460, spawn: { pos: [0, 0, 0], yaw: 0 }, routes: [], checkpoints: [] },
      { id: 'tokyo', name: 'МИНИ-ТОКИО', tag: 'Демо-карта · CDN', demo: true, file: 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/LittlestTokyo.glb', scale: 14, size: 460, spawn: { pos: [0, 0, 0], yaw: 0 }, routes: [], checkpoints: [] }
    ]
  }
};

async function grab(url, fallback) {
  try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw 0; return await r.json(); }
  catch (e) { return fallback; }
}

export async function loadConfig() {
  const [cars, maps] = await Promise.all([grab('data/cars.json', FALLBACK.cars), grab('data/maps.json', FALLBACK.maps)]);
  S.carDefaults = cars.defaults || FALLBACK.cars.defaults;
  S.mapDefaults = maps.defaults || FALLBACK.maps.defaults;
  S.cars = cars.cars || [];
  S.maps = maps.maps || [];
  if (!S.carId) S.carId = local('carId', S.cars.find(c => c.demo)?.id || S.cars[0]?.id);
  if (!S.mapId) S.mapId = local('mapId', S.maps.find(m => m.demo)?.id || S.maps[0]?.id);
  S.mode = local('mode', 'free');
  S.settings = Object.assign(S.settings, local('settings', {}));
}

export const carById = id => S.cars.find(c => c.id === id) || null;
export const mapById = id => S.maps.find(m => m.id === id) || null;

export function tuneFor(id) {
  const car = carById(id);
  return Object.assign({}, S.carDefaults, car?.tune || {}, local('tune_' + id, {}));
}
export function setTune(id, key, value) {
  const cur = local('tune_' + id, {}); cur[key] = value; saveLocal('tune_' + id, cur);
}
export function resetTune(id) { saveLocal('tune_' + id, {}); }

export function mapData(id) {
  const m = mapById(id);
  const base = Object.assign({}, S.mapDefaults, m || {});
  base.env = Object.assign({}, S.mapDefaults.env, m?.env || {});
  const ov = local('map_' + id, {});
  const merged = Object.assign(base, ov);
  merged.env = Object.assign(base.env, ov.env || {});
  return merged;
}
export function patchMap(id, patch) {
  const cur = local('map_' + id, {});
  Object.assign(cur, patch);
  saveLocal('map_' + id, cur);
}
export function resetMap(id) { saveLocal('map_' + id, {}); }

export function bestFor(mapId) { return local('best_' + mapId, null); }
export function setBest(mapId, t) { saveLocal('best_' + mapId, t); }

export function exportCars() {
  return JSON.stringify({
    defaults: S.carDefaults,
    cars: S.cars.map(c => Object.assign({}, c, { tune: Object.assign({}, c.tune || {}, local('tune_' + c.id, {})) }))
  }, null, 2);
}
export function exportMaps() {
  return JSON.stringify({
    defaults: S.mapDefaults,
    maps: S.maps.map(m => {
      const d = mapData(m.id);
      return Object.assign({}, m, { scale: d.scale, groundY: d.groundY, size: d.size, spawn: d.spawn, routes: d.routes, checkpoints: d.checkpoints, env: d.env });
    })
  }, null, 2);
}
export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
