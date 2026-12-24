import * as THREE from 'three';
import { S, bus } from './state.js';
import { PH, moveGround } from './physics.js';
import { W } from './world.js';
import { patchMap, mapData } from './config.js';
import { sfx } from './audio.js';

const tmp = new THREE.Vector3();
export const REC = { mode: null, points: [], last: null };

export function startRecording(mode) {
  if (REC.mode) { stopRecording(true); return; }
  REC.mode = mode; REC.points = []; REC.last = null;
  bus.emit('rec', { mode, count: 0 });
}
export function cancelRecording() { REC.mode = null; REC.points = []; bus.emit('rec', null); }
export function tickRecording(pos) {
  if (!REC.mode) return;
  const step = REC.mode === 'route' ? 7 : 45;
  if (!REC.last || tmp.copy(pos).distanceTo(REC.last) > step) {
    REC.last = pos.clone();
    REC.points.push([+pos.x.toFixed(2), +(PH.contactY).toFixed(2), +pos.z.toFixed(2)]);
    bus.emit('rec', { mode: REC.mode, count: REC.points.length });
  }
}
export function stopRecording(save = true) {
  const mode = REC.mode, pts = REC.points.slice();
  REC.mode = null; REC.points = []; REC.last = null;
  bus.emit('rec', null);
  if (!save) return { ok: false, msg: 'Запись отменена' };
  const need = mode === 'route' ? 8 : 3;
  if (pts.length < need) { sfx.error(); return { ok: false, msg: `Слишком мало точек (${pts.length}). Нужно минимум ${need} — проезжай дольше и снова нажми кнопку.` }; }
  const d = mapData(S.mapId);
  if (mode === 'route') {
    const routes = (d.routes || []).slice();
    routes[0] = { name: 'Маршрут 1', points: pts, loop: true, speed: 45 };
    patchMap(S.mapId, { routes });
    sfx.save();
    return { ok: true, msg: `Маршрут сохранён: ${pts.length} точек. Кнопка T или «+3 МАШИНЫ» выпустит трафик.`, kind: 'route' };
  } else {
    patchMap(S.mapId, { checkpoints: pts });
    sfx.save();
    return { ok: true, msg: `Круг записан: ${pts.length} чекпоинтов. Режим «ГОНКА НА ВРЕМЯ» доступен в гараже.`, kind: 'lap' };
  }
}
export function setSpawnHere(pos, yaw) {
  patchMap(S.mapId, { spawn: { pos: [+pos.x.toFixed(2), +PH.contactY.toFixed(2), +pos.z.toFixed(2)], yaw: +yaw.toFixed(3) } });
  S.spawn = { pos: [pos.x, PH.contactY + .9, pos.z], yaw };
  sfx.save();
  return { ok: true, msg: 'Точка спавна карты обновлена' };
}
export function alignGround() {
  const y = PH.contactY;
  patchMap(S.mapId, { groundY: +y.toFixed(2) });
  S.groundY = y; moveGround(y);
  sfx.save();
  return { ok: true, msg: `Уровень пола карты: y = ${y.toFixed(2)}` };
}
export function currentYaw() {
  const q = PH.chassis?.quaternion; if (!q) return 0;
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ');
  return e.y;
}
