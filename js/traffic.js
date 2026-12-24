import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { S, bus } from './state.js';
import { PH } from './physics.js';
import { W } from './world.js';
import { cachedCar, cloneScene, loadedCarIds } from './assets.js';
import { tuneFor, mapData } from './config.js';

export const TR = { list: [], curves: [] };
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

export function buildCurves(mapId) {
  const d = mapData(mapId);
  TR.curves = (d.routes || []).filter(r => r.points?.length >= 4).map(r => {
    const pts = r.points.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    const c = new THREE.CatmullRomCurve3(pts, r.loop !== false, 'catmullrom', .5);
    return { curve: c, length: Math.max(1, c.getLength()), speed: (r.speed || 45) / 3.6, name: r.name || 'маршрут' };
  });
  return TR.curves.length;
}
export function addTraffic(n = 3) {
  if (!TR.curves.length) return { ok: false, msg: `Для карты «${mapData(S.mapId).name}» нет маршрутов. Проедь по дорогам и нажми L, затем L ещё раз — трафик поедет по нему.` };
  const ids = loadedCarIds();
  if (!ids.length) return { ok: false, msg: 'Нет ни одной загруженной модели машины — трафику нечего показывать.' };
  let added = 0;
  for (let i = 0; i < n && TR.list.length < S.settings.density; i++) if (spawnOne(ids)) added++;
  S.trafficCount = TR.list.length;
  bus.emit('traffic');
  return { ok: added > 0, msg: added ? `Трафик: +${added} (всего ${TR.list.length})` : `Достигнут лимит плотности (${S.settings.density}). Подними плотность в паузе.` };
}
function spawnOne(ids) {
  const route = TR.curves[Math.floor(Math.random() * TR.curves.length)];
  const id = ids[Math.floor(Math.random() * ids.length)];
  const entry = cachedCar(id); if (!entry) return false;
  const tune = tuneFor(id);
  const meta = entry.meta || {};

  const root = new THREE.Group();
  const inner = new THREE.Group();
  const model = cloneScene(entry);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  inner.add(model);
  inner.rotation.y = -(meta.forwardAngle ?? 0) + (tune.yaw || 0);
  inner.scale.setScalar(tune.scale || 1);
  inner.position.y = -(tune.wheelRadius + tune.suspension * .8) + (tune.yOffset || 0);
  root.add(inner);
  W.scene.add(root);

  const wheels = {};
  if (meta.wheels) for (const k in meta.wheels) {
    const src = meta.wheels[k]; if (!src) continue;
    const n = model.getObjectByName(src.name);
    if (n) wheels[k] = { node: n, q: n.quaternion.clone() };
  }

  const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC });
  const r = Math.max(.34, tune.wheelRadius);
  for (const dx of [-tune.track * .4, tune.track * .4])
    for (const dz of [tune.wheelbase * .4, 0, -tune.wheelbase * .4])
      body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(dx, .35, dz));
  PH.world.addBody(body);

  const car = { root, body, route, u: Math.random(), speed: route.speed * (.8 + Math.random() * .35), wheels, spin: 0, radius: tune.wheelRadius };
  place(car, 0);
  TR.list.push(car);
  return true;
}
function place(car, dt) {
  const { curve, length } = car.route;
  const u = ((car.u % 1) + 1) % 1;
  const p = curve.getPointAt(u);
  const t = curve.getTangentAt(u);
  const yaw = Math.atan2(t.x, t.z);
  const prev = tmp.copy(car.root.position);
  car.root.position.set(p.x, p.y, p.z);
  car.root.rotation.y = yaw;
  if (dt > 0) car.body.velocity.set((p.x - prev.x) / dt, (p.y - prev.y) / dt, (p.z - prev.z) / dt);
  car.body.position.set(p.x, p.y + .45, p.z);
  car.body.quaternion.setFromEuler(0, yaw, 0);
}
export function updateTraffic(dt, playerPos) {
  for (const car of TR.list) {
    let target = car.route.speed;
    const ahead = tmp2.set(Math.sin(car.root.rotation.y), 0, Math.cos(car.root.rotation.y));
    const check = (pos, minDist) => {
      const d = tmp.copy(pos).sub(car.root.position);
      const dist = d.length();
      if (dist < minDist && dist > .001 && d.normalize().dot(ahead) > .55) target = Math.min(target, Math.max(0, (dist - 4.5) * 1.6));
    };
    if (playerPos) check(playerPos, 16);
    for (const o of TR.list) if (o !== car) check(o.root.position, 13);
    car.speed += (target - car.speed) * Math.min(1, dt * 2.2);
    car.u = (car.u + (car.speed * dt) / car.route.length) % 1;
    place(car, dt);
    car.spin += car.speed / Math.max(.2, car.radius) * dt;
    for (const k in car.wheels) {
      const w = car.wheels[k];
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -car.spin);
      w.node.quaternion.copy(w.q).multiply(q);
    }
  }
}
export function clearTraffic() {
  for (const c of TR.list) { W.scene.remove(c.root); PH.world.removeBody(c.body); }
  TR.list.length = 0; S.trafficCount = 0; bus.emit('traffic');
}
export function trafficPositions() { return TR.list.map(c => c.root.position); }
