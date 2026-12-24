export const S = {
  phase: 'boot',
  cars: [], maps: [], carDefaults: {}, mapDefaults: {},
  carId: null, mapId: null, mode: 'free',
  carCfg: null, mapCfg: null,
  assets: {},                 // key -> {state,url,message,bytes}
  settings: { volume: .8, muted: false, camera: 'chase', quality: 'med', damage: true, density: 6 },
  live: { power: 1, grip: 1, steer: 1 },
  telemetry: { kmh: 0, rpm: 900, gear: 'N', slip: 0, damage: 0, grounded: 0, speed: 0 },
  run: { time: 0, cp: 0, total: 0, active: false, best: null },
  recording: null,
  trafficCount: 0,
  spawn: { pos: [0, 0, 0], yaw: 0 },
  groundY: 0,
  ready: false
};

const listeners = new Map();
export const bus = {
  on(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); },
  emit(evt, data) { const set = listeners.get(evt); if (set) for (const fn of set) { try { fn(data); } catch (e) { console.error(e); } } }
};

export function local(key, def) {
  try { const v = localStorage.getItem('a88_' + key); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
}
export function saveLocal(key, val) {
  try { localStorage.setItem('a88_' + key, JSON.stringify(val)); } catch (e) {}
}
