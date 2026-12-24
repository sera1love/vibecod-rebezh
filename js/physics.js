import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { S, bus } from './state.js';

/* Отпечаток версии: если в консоли нет этой строки — на сайте лежит НЕ этот файл. */
export const PHYSICS_BUILD = 'v3-2026-12-24';
if (typeof window !== 'undefined') window.__A88_PHYSICS = PHYSICS_BUILD;
console.info('%c[АСФАЛЬТ-88]%c physics.js ' + PHYSICS_BUILD + ' загружен',
  'color:#ffb347;font-weight:700', 'color:#9dff57;font-weight:700');

export const PH = {
  world: null, vehicle: null, chassis: null, ground: null, mapBody: null,
  sign: { engine: 1, gain: 1, steer: 1 },
  steerCur: 0, triCount: 0, triSkipped: 0, restHeight: .65, contactY: 0,
  calibOk: false,
  diag: { grounded: 0, contact: false, fwdSpeed: 0, latSpeed: 0 }
};

export function initPhysics() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.defaultContactMaterial.friction = .32;
  world.defaultContactMaterial.restitution = .04;
  world.solver.iterations = 14;
  world.allowSleep = false;
  PH.world = world;
  PH.sign = calibrate();
}

function wheelOptions(t) {
  return {
    radius: t.wheelRadius,
    directionLocal: new CANNON.Vec3(0, -1, 0),
    axleLocal: new CANNON.Vec3(-1, 0, 0),
    suspensionStiffness: t.stiffness,
    suspensionRestLength: t.suspension,
    frictionSlip: t.grip,
    dampingRelaxation: 2.5,
    dampingCompression: 4.4,
    maxSuspensionForce: 1e5,
    rollInfluence: .025,
    maxSuspensionTravel: .45,
    customSlidingRotationalSpeed: -32,
    useCustomSlidingRotationalSpeed: true
  };
}
function buildVehicle(world, t, pos, yaw) {
  const chassis = new CANNON.Body({ mass: t.mass });
  const r = Math.max(.3, t.wheelRadius * .95);
  const hx = t.track * .42, hz = t.wheelbase * .42;
  for (const dx of [-hx, hx]) for (const dz of [hz, 0, -hz]) chassis.addShape(new CANNON.Sphere(r), new CANNON.Vec3(dx, .12, dz));
  chassis.position.set(pos[0], pos[1], pos[2]);
  chassis.quaternion.setFromEuler(0, yaw, 0);
  chassis.angularDamping = .42; chassis.linearDamping = .012; chassis.allowSleep = false;
  const vehicle = new CANNON.RaycastVehicle({ chassisBody: chassis, indexRightAxis: 0, indexUpAxis: 1, indexForwardAxis: 2 });
  const pts = [[-t.track / 2, t.wheelbase / 2], [t.track / 2, t.wheelbase / 2], [-t.track / 2, -t.wheelbase / 2], [t.track / 2, -t.wheelbase / 2]];
  for (const [x, z] of pts) {
    const o = wheelOptions(t);
    o.chassisConnectionPointLocal = new CANNON.Vec3(x, -.05, z);
    vehicle.addWheel(o);
  }
  vehicle.addToWorld(world);
  return { vehicle, chassis };
}

function calibrate() {
  const w = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  w.broadphase = new CANNON.NaiveBroadphase();
  w.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(120, 1, 120)), position: new CANNON.Vec3(0, -1, 0) }));
  const t = { mass: 1200, wheelbase: 2.6, track: 1.62, wheelRadius: .34, grip: 2.6, suspension: .34, stiffness: 38 };
  const restY = t.suspension + t.wheelRadius - .03;
  const { vehicle, chassis } = buildVehicle(w, t, [0, restY, 0], 0);
  for (let i = 0; i < 45; i++) w.step(1 / 60);
  const grounded = vehicle.wheelInfos.filter(x => x.isInContact).length;
  const z0 = chassis.velocity.z;
  for (let i = 0; i < 45; i++) { vehicle.applyEngineForce(1200, 2); vehicle.applyEngineForce(1200, 3); w.step(1 / 60); }
  const dz = chassis.velocity.z - z0;
  let engine = 1, gain = 1, ok = false;
  if (grounded > 0 && Math.abs(dz) > 1e-3) {
    engine = dz > 0 ? 1 : -1;
    const expected = (2400 / 1200) * (45 / 60);
    gain = Math.min(4, Math.max(.05, expected / Math.abs(dz)));
    ok = true;
  }
  let steer = 1;
  if (ok) {
    for (let i = 0; i < 45; i++) {
      vehicle.applyEngineForce(1400 * engine, 2); vehicle.applyEngineForce(1400 * engine, 3);
      vehicle.setSteeringValue(.35, 0); vehicle.setSteeringValue(.35, 1);
      w.step(1 / 60);
    }
    steer = chassis.angularVelocity.y >= 0 ? 1 : -1;
  }
  vehicle.removeFromWorld(w);
  PH.calibOk = ok;
  return { engine, gain, steer };
}

export function clearStatic() {
  if (PH.ground) { PH.world.removeBody(PH.ground); PH.ground = null; }
  if (PH.mapBody) { PH.world.removeBody(PH.mapBody); PH.mapBody = null; }
  PH.triCount = 0; PH.triSkipped = 0;
}
export function buildStatic(mapRoot, cfg, groundY) {
  clearStatic();
  const size = Math.max(120, cfg.size || 420);
  PH.ground = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(size / 2, 2, size / 2)), position: new CANNON.Vec3(0, groundY - 2, 0) });
  PH.world.addBody(PH.ground);
  if (cfg.collision === false || !mapRoot) return;
  const CAP = 140000, verts = [], idx = [];
  let tri = 0, skipped = 0;
  const v = new THREE.Vector3();
  mapRoot.updateMatrixWorld(true);
  mapRoot.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const g = o.geometry, pos = g.attributes.position;
    const count = g.index ? g.index.count : pos.count;
    if (tri + count / 3 > CAP) { skipped++; return; }
    const base = verts.length / 3;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); verts.push(v.x, v.y, v.z); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.array[i]);
    else for (let i = 0; i < pos.count; i++) idx.push(base + i);
    tri += count / 3;
  });
  PH.triCount = tri; PH.triSkipped = skipped;
  if (verts.length && tri > 2) {
    try {
      const tm = new CANNON.Trimesh(verts, idx);
      PH.mapBody = new CANNON.Body({ mass: 0 });
      PH.mapBody.addShape(tm);
      PH.world.addBody(PH.mapBody);
    } catch (e) { console.warn('Коллизии карты не построены', e); PH.mapBody = null; }
  }
}
export function moveGround(y) { if (PH.ground) PH.ground.position.y = y - 2; }

export function createVehicle(tune, spawn) {
  destroyVehicle();
  const { vehicle, chassis } = buildVehicle(PH.world, tune, spawn.pos, spawn.yaw);
  PH.vehicle = vehicle; PH.chassis = chassis;
  PH.restHeight = tune.suspension - 9.82 / (4 * tune.stiffness) + tune.wheelRadius + .05;
  PH.steerCur = 0;
  chassis.addEventListener('collide', e => {
    const imp = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (imp > 3.2) bus.emit('impact', imp);
  });
  return { vehicle, chassis };
}
export function destroyVehicle() {
  if (PH.vehicle) { PH.vehicle.removeFromWorld(PH.world); PH.vehicle = null; PH.chassis = null; }
}
export function resetVehicle(spawn) {
  const ch = PH.chassis; if (!ch) return;
  ch.position.set(spawn.pos[0], spawn.pos[1], spawn.pos[2]);
  ch.quaternion.setFromEuler(0, spawn.yaw, 0);
  ch.velocity.setZero(); ch.angularVelocity.setZero(); ch.force.setZero(); ch.torque.setZero();
  PH.steerCur = 0;
  for (let i = 0; i < 4; i++) { PH.vehicle.setBrake(0, i); PH.vehicle.applyEngineForce(0, i); PH.vehicle.setSteeringValue(0, i); }
}
export function flipEngineSign() { PH.sign.engine *= -1; return PH.sign.engine; }

const fwd = new CANNON.Vec3(), side = new CANNON.Vec3();
export function applyControls(ctrl, dt, tune) {
  const v = PH.vehicle, ch = PH.chassis; if (!v || !ch) return;
  const speed = ch.velocity.length();
  ch.vectorToWorldFrame(new CANNON.Vec3(0, 0, 1), fwd);
  ch.vectorToWorldFrame(new CANNON.Vec3(1, 0, 0), side);
  const fwdSpeed = ch.velocity.dot(fwd);
  const latSpeed = Math.abs(ch.velocity.dot(side));

  const maxSteer = tune.steer * S.live.steer * (1 - Math.min(.66, speed / 62));
  const target = ctrl.steer * maxSteer * PH.sign.steer;
  PH.steerCur += (target - PH.steerCur) * Math.min(1, dt * 9);
  v.setSteeringValue(PH.steerCur, 0); v.setSteeringValue(PH.steerCur, 1);

  const power = tune.power * S.live.power;
  const top = tune.topSpeed;
  const curve = 1 - Math.pow(Math.min(1, Math.abs(fwdSpeed) / top), 1.7) * .88;
  let engine = 0, braking = 0;
  if (ctrl.throttle > .01) {
    if (fwdSpeed < -.6) braking = Math.max(braking, ctrl.throttle);
    else engine = ctrl.throttle * power * curve;
  }
  if (ctrl.brake > .01) {
    if (fwdSpeed > .6) braking = Math.max(braking, ctrl.brake);
    else engine = -ctrl.brake * power * .45 * (1 - Math.min(1, Math.abs(fwdSpeed) / 14));
  }
  if (ctrl.throttle < .01 && ctrl.brake < .01 && Math.abs(fwdSpeed) > .3) braking = Math.max(braking, .1);

  const driven = tune.drive === 'awd' ? [0, 1, 2, 3] : tune.drive === 'fwd' ? [0, 1] : [2, 3];
  const per = engine / driven.length * PH.sign.engine * PH.sign.gain;
  for (let i = 0; i < 4; i++) v.applyEngineForce(driven.includes(i) ? per : 0, i);

  if (braking > 0) {
    const bf = -Math.sign(fwdSpeed || 1) * braking * tune.mass * 7.5 * PH.sign.engine * PH.sign.gain / 4;
    for (let i = 0; i < 4; i++) v.applyEngineForce((driven.includes(i) ? per : 0) + bf, i);
  }
  const grip = tune.grip * S.live.grip;
  for (let i = 0; i < 4; i++) v.wheelInfos[i].frictionSlip = grip;
  if (ctrl.handbrake) {
    v.wheelInfos[2].frictionSlip = grip * .34; v.wheelInfos[3].frictionSlip = grip * .34;
    const hb = -Math.sign(fwdSpeed || 1) * tune.mass * 5.5 * PH.sign.engine * PH.sign.gain / 2;
    v.applyEngineForce(hb, 2); v.applyEngineForce(hb, 3);
  }

  const k = power / (top * top);
  ch.applyForce(new CANNON.Vec3(-ch.velocity.x * k * Math.abs(ch.velocity.x), 0, -ch.velocity.z * k * Math.abs(ch.velocity.x === 0 ? 1 : ch.velocity.z)), ch.position);
  ch.applyForce(new CANNON.Vec3(0, -Math.min(speed * speed * 1.6, 4200), 0), ch.position);
  const up = new CANNON.Vec3(0, 1, 0); ch.vectorToWorldFrame(up, up);
  if (up.y < .55 && speed < 6) ch.applyTorque(new CANNON.Vec3(-up.z * tune.mass * 2.2, 0, up.x * tune.mass * 2.2));

  let grounded = 0, contact = 0;
  for (const w of v.wheelInfos) if (w.isInContact) { grounded++; contact += w.raycastResult.hitPointWorld.y; }
  PH.contactY = grounded ? contact / grounded : ch.position.y - PH.restHeight;
  PH.diag.grounded = grounded; PH.diag.contact = grounded > 0;
  PH.diag.fwdSpeed = fwdSpeed; PH.diag.latSpeed = latSpeed;

  S.telemetry.speed = speed;
  S.telemetry.kmh = speed * 3.6;
  S.telemetry.slip = Math.min(1, (latSpeed / 9) + (ctrl.handbrake && speed > 4 ? .45 : 0));
  S.telemetry.grounded = grounded;
  const gearCount = 6, band = top / gearCount;
  const g = Math.min(gearCount - 1, Math.floor(Math.abs(fwdSpeed) / band));
  S.telemetry.gear = fwdSpeed < -.6 ? 'R' : (speed < .4 && ctrl.throttle < .05 ? 'N' : String(g + 1));
  const inBand = (Math.abs(fwdSpeed) - g * band) / band;
  S.telemetry.rpm = 900 + inBand * 5600 + (grounded === 0 ? ctrl.throttle * 2200 : 0);
  S.telemetry.reverse = fwdSpeed < -.6;
}
export function step(dt) { PH.world.step(1 / 60, dt, 4); }
export function wheelTransforms() { return PH.vehicle ? PH.vehicle.wheelInfos : null; }
export function chassisState() {
  const ch = PH.chassis; if (!ch) return null;
  return { position: ch.position, quaternion: ch.quaternion, velocity: ch.velocity };
}
export function forwardVector(out) {
  const ch = PH.chassis; if (!ch) return out.set(0, 0, 1);
  ch.vectorToWorldFrame(new CANNON.Vec3(0, 0, 1), fwd);
  return out.set(fwd.x, fwd.y, fwd.z).normalize();
}import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { S, bus } from './state.js';

/* Отпечаток версии: если в консоли нет этой строки — на сайте лежит НЕ этот файл. */
export const PHYSICS_BUILD = 'v3-2026-12-24';
if (typeof window !== 'undefined') window.__A88_PHYSICS = PHYSICS_BUILD;
console.info('%c[АСФАЛЬТ-88]%c physics.js ' + PHYSICS_BUILD + ' загружен',
  'color:#ffb347;font-weight:700', 'color:#9dff57;font-weight:700');

export const PH = {
  world: null, vehicle: null, chassis: null, ground: null, mapBody: null,
  sign: { engine: 1, gain: 1, steer: 1 },
  steerCur: 0, triCount: 0, triSkipped: 0, restHeight: .65, contactY: 0,
  calibOk: false,
  diag: { grounded: 0, contact: false, fwdSpeed: 0, latSpeed: 0 }
};

export function initPhysics() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.defaultContactMaterial.friction = .32;
  world.defaultContactMaterial.restitution = .04;
  world.solver.iterations = 14;
  world.allowSleep = false;
  PH.world = world;
  PH.sign = calibrate();
}

function wheelOptions(t) {
  return {
    radius: t.wheelRadius,
    directionLocal: new CANNON.Vec3(0, -1, 0),
    axleLocal: new CANNON.Vec3(-1, 0, 0),
    suspensionStiffness: t.stiffness,
    suspensionRestLength: t.suspension,
    frictionSlip: t.grip,
    dampingRelaxation: 2.5,
    dampingCompression: 4.4,
    maxSuspensionForce: 1e5,
    rollInfluence: .025,
    maxSuspensionTravel: .45,
    customSlidingRotationalSpeed: -32,
    useCustomSlidingRotationalSpeed: true
  };
}
function buildVehicle(world, t, pos, yaw) {
  const chassis = new CANNON.Body({ mass: t.mass });
  const r = Math.max(.3, t.wheelRadius * .95);
  const hx = t.track * .42, hz = t.wheelbase * .42;
  for (const dx of [-hx, hx]) for (const dz of [hz, 0, -hz]) chassis.addShape(new CANNON.Sphere(r), new CANNON.Vec3(dx, .12, dz));
  chassis.position.set(pos[0], pos[1], pos[2]);
  chassis.quaternion.setFromEuler(0, yaw, 0);
  chassis.angularDamping = .42; chassis.linearDamping = .012; chassis.allowSleep = false;
  const vehicle = new CANNON.RaycastVehicle({ chassisBody: chassis, indexRightAxis: 0, indexUpAxis: 1, indexForwardAxis: 2 });
  const pts = [[-t.track / 2, t.wheelbase / 2], [t.track / 2, t.wheelbase / 2], [-t.track / 2, -t.wheelbase / 2], [t.track / 2, -t.wheelbase / 2]];
  for (const [x, z] of pts) {
    const o = wheelOptions(t);
    o.chassisConnectionPointLocal = new CANNON.Vec3(x, -.05, z);
    vehicle.addWheel(o);
  }
  vehicle.addToWorld(world);
  return { vehicle, chassis };
}

function calibrate() {
  const w = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  w.broadphase = new CANNON.NaiveBroadphase();
  w.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(120, 1, 120)), position: new CANNON.Vec3(0, -1, 0) }));
  const t = { mass: 1200, wheelbase: 2.6, track: 1.62, wheelRadius: .34, grip: 2.6, suspension: .34, stiffness: 38 };
  const restY = t.suspension + t.wheelRadius - .03;
  const { vehicle, chassis } = buildVehicle(w, t, [0, restY, 0], 0);
  for (let i = 0; i < 45; i++) w.step(1 / 60);
  const grounded = vehicle.wheelInfos.filter(x => x.isInContact).length;
  const z0 = chassis.velocity.z;
  for (let i = 0; i < 45; i++) { vehicle.applyEngineForce(1200, 2); vehicle.applyEngineForce(1200, 3); w.step(1 / 60); }
  const dz = chassis.velocity.z - z0;
  let engine = 1, gain = 1, ok = false;
  if (grounded > 0 && Math.abs(dz) > 1e-3) {
    engine = dz > 0 ? 1 : -1;
    const expected = (2400 / 1200) * (45 / 60);
    gain = Math.min(4, Math.max(.05, expected / Math.abs(dz)));
    ok = true;
  }
  let steer = 1;
  if (ok) {
    for (let i = 0; i < 45; i++) {
      vehicle.applyEngineForce(1400 * engine, 2); vehicle.applyEngineForce(1400 * engine, 3);
      vehicle.setSteeringValue(.35, 0); vehicle.setSteeringValue(.35, 1);
      w.step(1 / 60);
    }
    steer = chassis.angularVelocity.y >= 0 ? 1 : -1;
  }
  vehicle.removeFromWorld(w);
  PH.calibOk = ok;
  return { engine, gain, steer };
}

export function clearStatic() {
  if (PH.ground) { PH.world.removeBody(PH.ground); PH.ground = null; }
  if (PH.mapBody) { PH.world.removeBody(PH.mapBody); PH.mapBody = null; }
  PH.triCount = 0; PH.triSkipped = 0;
}
export function buildStatic(mapRoot, cfg, groundY) {
  clearStatic();
  const size = Math.max(120, cfg.size || 420);
  PH.ground = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(size / 2, 2, size / 2)), position: new CANNON.Vec3(0, groundY - 2, 0) });
  PH.world.addBody(PH.ground);
  if (cfg.collision === false || !mapRoot) return;
  const CAP = 140000, verts = [], idx = [];
  let tri = 0, skipped = 0;
  const v = new THREE.Vector3();
  mapRoot.updateMatrixWorld(true);
  mapRoot.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const g = o.geometry, pos = g.attributes.position;
    const count = g.index ? g.index.count : pos.count;
    if (tri + count / 3 > CAP) { skipped++; return; }
    const base = verts.length / 3;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); verts.push(v.x, v.y, v.z); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.array[i]);
    else for (let i = 0; i < pos.count; i++) idx.push(base + i);
    tri += count / 3;
  });
  PH.triCount = tri; PH.triSkipped = skipped;
  if (verts.length && tri > 2) {
    try {
      const tm = new CANNON.Trimesh(verts, idx);
      PH.mapBody = new CANNON.Body({ mass: 0 });
      PH.mapBody.addShape(tm);
      PH.world.addBody(PH.mapBody);
    } catch (e) { console.warn('Коллизии карты не построены', e); PH.mapBody = null; }
  }
}
export function moveGround(y) { if (PH.ground) PH.ground.position.y = y - 2; }

export function createVehicle(tune, spawn) {
  destroyVehicle();
  const { vehicle, chassis } = buildVehicle(PH.world, tune, spawn.pos, spawn.yaw);
  PH.vehicle = vehicle; PH.chassis = chassis;
  PH.restHeight = tune.suspension - 9.82 / (4 * tune.stiffness) + tune.wheelRadius + .05;
  PH.steerCur = 0;
  chassis.addEventListener('collide', e => {
    const imp = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (imp > 3.2) bus.emit('impact', imp);
  });
  return { vehicle, chassis };
}
export function destroyVehicle() {
  if (PH.vehicle) { PH.vehicle.removeFromWorld(PH.world); PH.vehicle = null; PH.chassis = null; }
}
export function resetVehicle(spawn) {
  const ch = PH.chassis; if (!ch) return;
  ch.position.set(spawn.pos[0], spawn.pos[1], spawn.pos[2]);
  ch.quaternion.setFromEuler(0, spawn.yaw, 0);
  ch.velocity.setZero(); ch.angularVelocity.setZero(); ch.force.setZero(); ch.torque.setZero();
  PH.steerCur = 0;
  for (let i = 0; i < 4; i++) { PH.vehicle.setBrake(0, i); PH.vehicle.applyEngineForce(0, i); PH.vehicle.setSteeringValue(0, i); }
}
export function flipEngineSign() { PH.sign.engine *= -1; return PH.sign.engine; }

const fwd = new CANNON.Vec3(), side = new CANNON.Vec3();
export function applyControls(ctrl, dt, tune) {
  const v = PH.vehicle, ch = PH.chassis; if (!v || !ch) return;
  const speed = ch.velocity.length();
  ch.vectorToWorldFrame(new CANNON.Vec3(0, 0, 1), fwd);
  ch.vectorToWorldFrame(new CANNON.Vec3(1, 0, 0), side);
  const fwdSpeed = ch.velocity.dot(fwd);
  const latSpeed = Math.abs(ch.velocity.dot(side));

  const maxSteer = tune.steer * S.live.steer * (1 - Math.min(.66, speed / 62));
  const target = ctrl.steer * maxSteer * PH.sign.steer;
  PH.steerCur += (target - PH.steerCur) * Math.min(1, dt * 9);
  v.setSteeringValue(PH.steerCur, 0); v.setSteeringValue(PH.steerCur, 1);

  const power = tune.power * S.live.power;
  const top = tune.topSpeed;
  const curve = 1 - Math.pow(Math.min(1, Math.abs(fwdSpeed) / top), 1.7) * .88;
  let engine = 0, braking = 0;
  if (ctrl.throttle > .01) {
    if (fwdSpeed < -.6) braking = Math.max(braking, ctrl.throttle);
    else engine = ctrl.throttle * power * curve;
  }
  if (ctrl.brake > .01) {
    if (fwdSpeed > .6) braking = Math.max(braking, ctrl.brake);
    else engine = -ctrl.brake * power * .45 * (1 - Math.min(1, Math.abs(fwdSpeed) / 14));
  }
  if (ctrl.throttle < .01 && ctrl.brake < .01 && Math.abs(fwdSpeed) > .3) braking = Math.max(braking, .1);

  const driven = tune.drive === 'awd' ? [0, 1, 2, 3] : tune.drive === 'fwd' ? [0, 1] : [2, 3];
  const per = engine / driven.length * PH.sign.engine * PH.sign.gain;
  for (let i = 0; i < 4; i++) v.applyEngineForce(driven.includes(i) ? per : 0, i);

  if (braking > 0) {
    const bf = -Math.sign(fwdSpeed || 1) * braking * tune.mass * 7.5 * PH.sign.engine * PH.sign.gain / 4;
    for (let i = 0; i < 4; i++) v.applyEngineForce((driven.includes(i) ? per : 0) + bf, i);
  }
  const grip = tune.grip * S.live.grip;
  for (let i = 0; i < 4; i++) v.wheelInfos[i].frictionSlip = grip;
  if (ctrl.handbrake) {
    v.wheelInfos[2].frictionSlip = grip * .34; v.wheelInfos[3].frictionSlip = grip * .34;
    const hb = -Math.sign(fwdSpeed || 1) * tune.mass * 5.5 * PH.sign.engine * PH.sign.gain / 2;
    v.applyEngineForce(hb, 2); v.applyEngineForce(hb, 3);
  }

  const k = power / (top * top);
  ch.applyForce(new CANNON.Vec3(-ch.velocity.x * k * Math.abs(ch.velocity.x), 0, -ch.velocity.z * k * Math.abs(ch.velocity.x === 0 ? 1 : ch.velocity.z)), ch.position);
  ch.applyForce(new CANNON.Vec3(0, -Math.min(speed * speed * 1.6, 4200), 0), ch.position);
  const up = new CANNON.Vec3(0, 1, 0); ch.vectorToWorldFrame(up, up);
  if (up.y < .55 && speed < 6) ch.applyTorque(new CANNON.Vec3(-up.z * tune.mass * 2.2, 0, up.x * tune.mass * 2.2));

  let grounded = 0, contact = 0;
  for (const w of v.wheelInfos) if (w.isInContact) { grounded++; contact += w.raycastResult.hitPointWorld.y; }
  PH.contactY = grounded ? contact / grounded : ch.position.y - PH.restHeight;
  PH.diag.grounded = grounded; PH.diag.contact = grounded > 0;
  PH.diag.fwdSpeed = fwdSpeed; PH.diag.latSpeed = latSpeed;

  S.telemetry.speed = speed;
  S.telemetry.kmh = speed * 3.6;
  S.telemetry.slip = Math.min(1, (latSpeed / 9) + (ctrl.handbrake && speed > 4 ? .45 : 0));
  S.telemetry.grounded = grounded;
  const gearCount = 6, band = top / gearCount;
  const g = Math.min(gearCount - 1, Math.floor(Math.abs(fwdSpeed) / band));
  S.telemetry.gear = fwdSpeed < -.6 ? 'R' : (speed < .4 && ctrl.throttle < .05 ? 'N' : String(g + 1));
  const inBand = (Math.abs(fwdSpeed) - g * band) / band;
  S.telemetry.rpm = 900 + inBand * 5600 + (grounded === 0 ? ctrl.throttle * 2200 : 0);
  S.telemetry.reverse = fwdSpeed < -.6;
}
export function step(dt) { PH.world.step(1 / 60, dt, 4); }
export function wheelTransforms() { return PH.vehicle ? PH.vehicle.wheelInfos : null; }
export function chassisState() {
  const ch = PH.chassis; if (!ch) return null;
  return { position: ch.position, quaternion: ch.quaternion, velocity: ch.velocity };
}
export function forwardVector(out) {
  const ch = PH.chassis; if (!ch) return out.set(0, 0, 1);
  ch.vectorToWorldFrame(new CANNON.Vec3(0, 0, 1), fwd);
  return out.set(fwd.x, fwd.y, fwd.z).normalize();
}
