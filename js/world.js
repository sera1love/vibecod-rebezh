import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { S } from './state.js';

export const W = {
  renderer: null, scene: null, camera: null, composer: null, bloom: null,
  mapRoot: null, carRoot: null, gates: null, moon: null, sky: null, skyU: null,
  headlights: [], brakeLight: null, fillLight: null,
  camPos: new THREE.Vector3(0, 6, -12), camLook: new THREE.Vector3(),
  orbit: { yaw: 0, pitch: .35, dist: 12, drag: false, px: 0, py: 0 },
  chaseDist: 9, chaseHeight: 3.4, shake: 0, fov: 62,
  groundY: 0, mapBox: null, occl: 0, frame: 0
};
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
const rcCam = new THREE.Raycaster();
const rcGround = new THREE.Raycaster();
const UP = new THREE.Vector3(0, 1, 0);

export function initWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.18;
  W.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1430);
  scene.fog = new THREE.FogExp2(0x121c38, .0022);
  W.scene = scene;
  W.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, .2, 4000);
  W.camera.position.set(0, 8, -14);

  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
  pm.dispose();

  scene.add(new THREE.HemisphereLight(0x6f8cff, 0x1a2036, .85));
  const moon = new THREE.DirectionalLight(0xcfe0ff, 1.7);
  moon.position.set(60, 90, 40); moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  const sc = moon.shadow.camera; sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 1; sc.far = 300;
  moon.shadow.bias = -.0006; moon.shadow.normalBias = .04;
  scene.add(moon, moon.target); W.moon = moon;
  const rim = new THREE.DirectionalLight(0xff9a4d, .8); rim.position.set(-50, 25, -60); scene.add(rim);
  const back = new THREE.DirectionalLight(0x4da3ff, .5); back.position.set(10, 20, -70); scene.add(back);

  const skyU = {
    uTime: { value: 0 },
    uTop: { value: new THREE.Color(0x0b1430) },
    uHorizon: { value: new THREE.Color(0x3a2450) },
    uMoon: { value: new THREE.Vector3(.45, .62, .64).normalize() }
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 vP;uniform float uTime;uniform vec3 uTop,uHorizon,uMoon;
      void main(){vec3 d=normalize(vP);float h=clamp(d.y*.5+.5,0.,1.);
      vec3 col=mix(uHorizon,uTop,smoothstep(.40,.80,h));
      col+=vec3(1.,.60,.24)*exp(-abs(d.y)*7.)*.55;
      col+=vec3(.30,.55,1.)*exp(-abs(d.y-.10)*9.)*.16;
      float band=sin(d.x*3.+uTime*.05+sin(d.z*2.4+uTime*.04)*1.4);
      col+=vec3(.38,.60,1.)*smoothstep(.44,.60,h)*smoothstep(.88,.58,h)*max(0.,band)*.14;
      float md=dot(d,normalize(uMoon));
      col+=vec3(1.,.97,.90)*smoothstep(.9986,.9994,md)*1.6;
      col+=vec3(.55,.68,1.)*smoothstep(.965,.999,md)*.20;
      gl_FragColor=vec4(col,1.);}`
  }));
  sky.frustumCulled = false; scene.add(sky); W.sky = sky; W.skyU = skyU;

  const n = 1200, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = 1100 + Math.random() * 400, th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * .95);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * .85 + 60;
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    c.setHSL(Math.random() < .7 ? .6 : .09, .5, .65 + Math.random() * .3); col.set([c.r, c.g, c.b], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.4, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: .9, depthWrite: false, fog: false }));
  stars.frustumCulled = false; scene.add(stars);

  // Фары: в three r155+ точечные/прожекторы в канделах — нужны сотни, не десятки.
  for (const sx of [-.62, .62]) {
    const sp = new THREE.SpotLight(0xfff2d8, 900, 170, .52, .5, 1.25);
    sp.position.set(sx, .75, 2.1);
    const t = new THREE.Object3D(); t.position.set(sx * .6, .1, 32);
    scene.add(sp, t); sp.target = t;
    W.headlights.push({ light: sp, target: t, off: sx });
  }
  const brake = new THREE.PointLight(0xff2a1a, 0, 18, 1.6); scene.add(brake); W.brakeLight = brake;
  const fill = new THREE.PointLight(0xa8c8ff, 110, 34, 1.5); scene.add(fill); W.fillLight = fill;

  W.gates = new THREE.Group(); scene.add(W.gates);

  const rt = renderer.capabilities.isWebGL2 ? new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }) : undefined;
  const composer = rt ? new EffectComposer(renderer, rt) : new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
  composer.addPass(new RenderPass(scene, W.camera));
  W.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .5, .62, .84);
  composer.addPass(W.bloom); composer.addPass(new OutputPass());
  W.composer = composer;

  addEventListener('resize', resize);
  canvas.addEventListener('pointerdown', e => {
    if (e.target.closest?.('#viewControls')) return;
    if (S.phase === 'drive' && e.button === 2) { W.orbit.drag = true; W.orbit.px = e.clientX; W.orbit.py = e.clientY; }
    else if (S.phase !== 'drive' && S.phase !== 'boot') { W.orbit.drag = true; W.orbit.px = e.clientX; W.orbit.py = e.clientY; }
  });
  addEventListener('pointermove', e => {
    if (!W.orbit.drag) return;
    W.orbit.yaw -= (e.clientX - W.orbit.px) * .006;
    W.orbit.pitch = THREE.MathUtils.clamp(W.orbit.pitch + (e.clientY - W.orbit.py) * .005, -.1, 1.32);
    W.orbit.px = e.clientX; W.orbit.py = e.clientY;
  });
  addEventListener('pointerup', () => W.orbit.drag = false);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('wheel', e => {
    if (e.target.closest?.('#viewControls')) return;
    if (S.settings.camera === 'orbit' || S.phase !== 'drive') W.orbit.dist = THREE.MathUtils.clamp(W.orbit.dist + Math.sign(e.deltaY) * 1.3, 3.5, 140);
    else { W.chaseDist = THREE.MathUtils.clamp(W.chaseDist + Math.sign(e.deltaY) * .8, 4.5, 26); syncViewInputs(); }
  }, { passive: true });
  setQuality(S.settings.quality);
  return W;
}

export function setQuality(q) {
  S.settings.quality = q;
  const pr = q === 'low' ? 1 : q === 'med' ? Math.min(devicePixelRatio || 1, 1.5) : Math.min(devicePixelRatio || 1, 2);
  W.renderer.setPixelRatio(pr);
  W.renderer.shadowMap.enabled = q !== 'low';
  W.bloom.enabled = q !== 'low';
  W.bloom.strength = q === 'high' ? .58 : .44;
  resize();
}
export function resize() {
  const w = innerWidth, h = innerHeight;
  W.camera.aspect = w / h; W.camera.updateProjectionMatrix();
  W.renderer.setSize(w, h);
  W.composer.setPixelRatio(W.renderer.getPixelRatio());
  W.composer.setSize(w, h);
}

export function setEnvironment(env) {
  const fog = new THREE.Color(env.fog || '#121c38');
  const sky = new THREE.Color(env.sky || '#0b1430');
  const horizon = fog.clone().lerp(new THREE.Color(0x6a4a86), .5).lerp(new THREE.Color(0xff8a3d), .12);
  W.scene.fog.color.copy(fog.clone().lerp(horizon, .35));
  W.scene.fog.density = Math.min(env.density ?? .0022, .0032);
  W.scene.background.copy(sky);
  W.skyU.uTop.value.copy(sky);
  W.skyU.uHorizon.value.copy(horizon);
  W.moon.intensity = Math.max(.9, env.moon ?? 1.7);
}

export function attachMap(sceneRoot, cfg) {
  detachMap();
  const root = new THREE.Group();
  root.add(sceneRoot);
  root.scale.setScalar(cfg.scale || 1);
  W.scene.add(root); W.mapRoot = root;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  W.mapBox = box;
  return { root, box, size, center };
}
export function detachMap() {
  if (W.mapRoot) { W.scene.remove(W.mapRoot); W.mapRoot = null; }
  W.mapBox = null; clearGates();
}

/* ---------- поиск дороги: луч СВЕРХУ + открытая площадка ---------- */
function topAt(root, x, z, fromY) {
  rcGround.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
  rcGround.far = 6000; rcGround.near = 0;
  const hits = rcGround.intersectObject(root, true);
  return hits.length ? hits[0].point.y : null;
}
function clearanceAt(root, x, y, z, far) {
  let min = far;
  for (let a = 0; a < 8; a++) {
    const d = new THREE.Vector3(Math.cos(a / 8 * Math.PI * 2), 0, Math.sin(a / 8 * Math.PI * 2));
    rcGround.set(new THREE.Vector3(x, y + 1.3, z), d);
    rcGround.far = far; rcGround.near = 0;
    const h = rcGround.intersectObject(root, true);
    if (h.length && h[0].distance < min) min = h[0].distance;
  }
  return min;
}
function openDirection(root, x, y, z) {
  let best = 0, bestD = -1;
  for (let a = 0; a < 16; a++) {
    const ang = a / 16 * Math.PI * 2;
    const d = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
    rcGround.set(new THREE.Vector3(x, y + 1.3, z), d);
    rcGround.far = 60; rcGround.near = 0;
    const h = rcGround.intersectObject(root, true);
    const dist = h.length ? h[0].distance : 60;
    if (dist > bestD) { bestD = dist; best = ang; }
  }
  return best;
}
export function findSpawnAndGround(root, cfg) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const fromY = box.max.y + 40;
  const pref = cfg.spawn?.pos || [0, 0, 0];
  const lowLimit = box.min.y + size.y * .42;
  const cands = [];
  cands.push([pref[0], pref[2] ?? 0]);
  const spanX = Math.max(20, size.x * .42), spanZ = Math.max(20, size.z * .42);
  const steps = 9;
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    cands.push([
      box.min.x + size.x * .5 + (i / (steps - 1) - .5) * 2 * spanX,
      box.min.z + size.z * .5 + (j / (steps - 1) - .5) * 2 * spanZ
    ]);
  }
  let best = null, bestScore = -Infinity;
  for (const [x, z] of cands) {
    const y = topAt(root, x, z, fromY);
    if (y == null) continue;
    if (y > lowLimit) continue;
    const cl = clearanceAt(root, x, y, z, 34);
    const distPenalty = Math.hypot(x - pref[0], z - (pref[2] ?? 0)) * .02;
    const heightPenalty = (y - box.min.y) * .06;
    const score = Math.min(cl, 34) - distPenalty - heightPenalty;
    if (score > bestScore) { bestScore = score; best = { x, y, z, cl }; }
  }
  if (!best) {
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const y = topAt(root, cx, cz, fromY);
    best = { x: cx, y: y == null ? box.min.y : y, z: cz, cl: 0 };
  }
  const yaw = openDirection(root, best.x, best.y, best.z);
  return {
    groundY: best.y,
    spawn: { pos: [best.x, best.y + 1.4, best.z], yaw },
    clearance: best.cl,
    box, size
  };
}
export function findGroundY(root, x, z, fallback = 0) {
  if (!root) return fallback;
  const box = new THREE.Box3().setFromObject(root);
  const y = topAt(root, x, z, box.max.y + 40);
  return y == null ? fallback : y;
}
export function findClearSpawn(root, groundY, pref, size) {
  const r = findSpawnAndGround(root, { spawn: { pos: pref }, size });
  return new THREE.Vector3(r.spawn.pos[0], r.groundY, r.spawn.pos[2]);
}
export function surfaceUnder(x, z) {
  if (!W.mapRoot) return null;
  return topAt(W.mapRoot, x, z, W.mapBox ? W.mapBox.max.y + 40 : 500);
}

/* ---------- чекпоинты ---------- */
export function setGates(points, activeIndex) {
  clearGates();
  points.forEach((p, i) => {
    const g = new THREE.Group();
    const on = i === activeIndex;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, .22, 8, 40),
      new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: on ? 0xffb347 : 0x35e0ff, emissiveIntensity: on ? 3.4 : 1.2 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 3.4;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 16, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: on ? 0xffb347 : 0x35e0ff, transparent: true, opacity: on ? .14 : .06, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    beam.position.y = 8;
    g.add(ring, beam); g.position.set(p[0], p[1], p[2]);
    g.userData = { ring, beam, i };
    W.gates.add(g);
  });
}
export function clearGates() {
  while (W.gates.children.length) {
    const g = W.gates.children.pop();
    g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
}
export function highlightGate(idx) {
  W.gates.children.forEach((g, i) => {
    const on = i === idx, done = i < idx;
    g.userData.ring.material.emissive.setHex(done ? 0x3ddc84 : on ? 0xffb347 : 0x35e0ff);
    g.userData.ring.material.emissiveIntensity = on ? 3.4 : done ? .6 : 1.2;
    g.userData.beam.material.color.setHex(done ? 0x3ddc84 : on ? 0xffb347 : 0x35e0ff);
    g.userData.beam.material.opacity = on ? .14 : .05;
  });
}

/* ---------- камера: не даём ей залезть в геометрию ---------- */
const camTarget = new THREE.Vector3(), camWant = new THREE.Vector3(), camDir = new THREE.Vector3();
function resolveOcclusion(target, want) {
  if (!W.mapRoot) { W.occl = 0; return want; }
  camDir.copy(want).sub(target);
  const dist = camDir.length();
  if (dist < .4) return want;
  camDir.normalize();
  if (W.frame % 3 === 0) {
    rcCam.set(target, camDir); rcCam.near = .2; rcCam.far = dist;
    const hits = rcCam.intersectObject(W.mapRoot, true);
    W.occl = hits.length ? Math.max(1.6, hits[0].distance - .7) : 0;
  }
  if (W.occl > 0 && W.occl < dist) return camTarget.copy(target).addScaledVector(camDir, W.occl);
  return want;
}
export function updateCamera(dt, carObj, speed, forward) {
  const cam = W.camera;
  W.frame++;
  W.skyU.uTime.value += dt;
  if (!carObj) {
    const t = performance.now() * .00006;
    cam.position.set(Math.cos(t) * 30, 12 + Math.sin(t * 1.7) * 3, Math.sin(t) * 30);
    cam.lookAt(0, 4, 0);
    W.fillLight.intensity = 0;
    return;
  }
  const p = carObj.position;
  const mode = S.phase === 'drive' ? S.settings.camera : 'orbit';
  let desired, look;
  const anchor = tmp2.copy(p).setY(p.y + 1.15);
  if (mode === 'hood') {
    desired = camWant.copy(p).addScaledVector(forward, .4).add(tmp.set(0, 1.3, 0));
    look = new THREE.Vector3().copy(p).addScaledVector(forward, 24).setY(p.y + 1.2);
  } else if (mode === 'chase') {
    desired = camWant.copy(p).addScaledVector(forward, -(W.chaseDist + speed * .06)).add(tmp.set(0, W.chaseHeight + speed * .012, 0));
    if (desired.y < W.groundY + 1.1) desired.y = W.groundY + 1.1;
    desired = resolveOcclusion(anchor, desired);
    look = new THREE.Vector3().copy(p).addScaledVector(forward, 7).setY(p.y + 1.3);
  } else {
    const o = W.orbit;
    desired = camWant.set(
      p.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist,
      p.y + 1.4 + Math.sin(o.pitch) * o.dist,
      p.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
    if (desired.y < W.groundY + .8) desired.y = W.groundY + .8;
    desired = resolveOcclusion(anchor, desired);
    look = new THREE.Vector3().copy(p).setY(p.y + 1.1);
  }
  const l = mode === 'hood' ? 24 : 8;
  W.camPos.x = THREE.MathUtils.damp(W.camPos.x, desired.x, l, dt);
  W.camPos.y = THREE.MathUtils.damp(W.camPos.y, desired.y, l, dt);
  W.camPos.z = THREE.MathUtils.damp(W.camPos.z, desired.z, l, dt);
  W.camLook.lerp(look, 1 - Math.exp(-9 * dt));
  W.shake *= Math.exp(-5 * dt);
  const s = W.shake * .35 + Math.min(speed / 300, .04);
  cam.position.set(W.camPos.x + (Math.random() - .5) * s, W.camPos.y + (Math.random() - .5) * s, W.camPos.z + (Math.random() - .5) * s);
  cam.lookAt(W.camLook);
  W.fov = THREE.MathUtils.damp(W.fov, 62 + Math.min(speed * .3, 15), 4, dt);
  cam.fov = W.fov; cam.updateProjectionMatrix();

  tmpQ.copy(carObj.quaternion);
  for (const h of W.headlights) {
    h.light.position.copy(new THREE.Vector3(h.off, .8, 2.0).applyQuaternion(tmpQ).add(p));
    h.target.position.copy(new THREE.Vector3(h.off * .5, .2, 36).applyQuaternion(tmpQ).add(p));
  }
  W.brakeLight.position.copy(new THREE.Vector3(0, .8, -2.4).applyQuaternion(tmpQ).add(p));
  W.fillLight.position.copy(p).add(new THREE.Vector3(0, 3.2, 0));
  W.fillLight.intensity = 110;
  W.moon.target.position.copy(p);
  W.moon.position.copy(p).add(new THREE.Vector3(60, 90, 40));
  W.sky.position.copy(cam.position);
}
export function addShake(v) { W.shake = Math.min(1.4, W.shake + v); }
export function render() { W.composer.render(); }
export function setGroundY(y) { W.groundY = y; }
export function setCameraParams(o) { Object.assign(W, o); syncViewInputs(); }

/* ---------- постоянно видимая панель вида ---------- */
let vc = null, vcH = {};
export function mountViewControls(h) {
  vcH = h || {};
  if (vc) return;
  const style = document.createElement('style');
  style.textContent = `
#viewControls{position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:24;display:none;
 gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;padding:9px 13px;border-radius:15px;
 background:linear-gradient(180deg,rgba(16,24,40,.92),rgba(8,12,22,.94));border:1px solid rgba(255,179,71,.32);
 box-shadow:0 14px 40px rgba(0,0,0,.55);backdrop-filter:blur(10px);max-width:min(94vw,760px);pointer-events:auto;
 font-family:'Manrope',system-ui,sans-serif}
body.phase-drive #viewControls,body.phase-pause #viewControls{display:flex}
body.phase-drive #hintBar,body.phase-pause #hintBar{bottom:104px}
#viewControls .vcg{display:flex;align-items:center;gap:7px}
#viewControls label{font-size:8.5px;font-weight:800;letter-spacing:.14em;color:#8fa0bf;white-space:nowrap}
#viewControls label b{font-family:'JetBrains Mono',monospace;color:#35e0ff;font-weight:700}
#viewControls input[type=range]{width:74px;height:18px;-webkit-appearance:none;appearance:none;background:transparent;cursor:pointer}
#viewControls input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(90deg,#35e0ff,#7c5cff,#ffb347)}
#viewControls input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#f6e7d2;border:2px solid #ffb347;margin-top:-4.5px;box-shadow:0 0 8px rgba(255,179,71,.7)}
#viewControls input[type=range]::-moz-range-track{height:4px;border-radius:2px;background:linear-gradient(90deg,#35e0ff,#7c5cff,#ffb347)}
#viewControls input[type=range]::-moz-range-thumb{width:11px;height:11px;border-radius:50%;background:#f6e7d2;border:2px solid #ffb347}
#viewControls select{padding:6px 7px;border-radius:8px;background:rgba(9,14,26,.9);color:#eaf0ff;border:1px solid rgba(124,92,255,.4);font-size:10px;font-family:inherit}
#viewControls button{font-size:9.5px;font-weight:800;letter-spacing:.07em;padding:7px 10px;border-radius:9px;
 border:1px solid rgba(124,92,255,.4);background:rgba(124,92,255,.14);color:#eaf0ff;cursor:pointer;transition:.15s;white-space:nowrap}
#viewControls button:hover{border-color:#35e0ff;color:#35e0ff;transform:translateY(-1px)}
#viewControls button.hot{border-color:rgba(255,179,71,.6);background:rgba(255,179,71,.16);color:#ffb347}
#viewControls button.hot:hover{border-color:#ffb347;color:#fff;background:rgba(255,179,71,.3)}
#viewControls .sep{width:1px;height:26px;background:rgba(124,92,255,.3)}
@media(max-width:900px){#viewControls{bottom:112px;gap:7px;padding:7px 9px}#viewControls input[type=range]{width:56px}
 body.phase-drive #hintBar,body.phase-pause #hintBar{display:none}}`;
  document.head.appendChild(style);

  vc = document.createElement('div');
  vc.id = 'viewControls';
  vc.innerHTML = `
    <div class="vcg"><label>КАМЕРА</label>
      <select id="vcCam"><option value="chase">СЗАДИ</option><option value="hood">КАПОТ</option><option value="orbit">ОБЛЁТ</option></select></div>
    <div class="vcg"><label>ДИСТ <b id="vcDistV">9</b></label><input id="vcDist" type="range" min="4.5" max="26" step="0.5" value="9"></div>
    <div class="vcg"><label>ВЫСОТА <b id="vcHv">3.4</b></label><input id="vcH" type="range" min="1.2" max="14" step="0.2" value="3.4"></div>
    <div class="sep"></div>
    <div class="vcg"><label>ПОЛ Y <b id="vcGv">0</b></label><input id="vcG" type="range" min="-60" max="120" step="0.5" value="0"></div>
    <button id="vcLift" class="hot">НА ДОРОГУ</button>
    <button id="vcSpawn">СПАВН ЗДЕСЬ</button>
    <button id="vcResp">РЕСПАВН</button>
    <div class="sep"></div>
    <div class="vcg"><label>КАЧЕСТВО</label>
      <select id="vcQ"><option value="low">НИЗК</option><option value="med">СРЕД</option><option value="high">ВЫС</option></select></div>
    <button id="vcTraffic">+ТРАФИК</button>
    <button id="vcSound">ЗВУК</button>`;
  document.body.appendChild(vc);

  const dist = vc.querySelector('#vcDist'), hgt = vc.querySelector('#vcH'), gnd = vc.querySelector('#vcG');
  dist.addEventListener('input', () => { W.chaseDist = +dist.value; vc.querySelector('#vcDistV').textContent = dist.value; });
  hgt.addEventListener('input', () => { W.chaseHeight = +hgt.value; vc.querySelector('#vcHv').textContent = hgt.value; });
  gnd.addEventListener('input', () => { W.groundY = +gnd.value; vc.querySelector('#vcGv').textContent = gnd.value; vcH.ground?.(+gnd.value); });
  vc.querySelector('#vcCam').addEventListener('change', e => vcH.camera?.(e.target.value));
  vc.querySelector('#vcQ').addEventListener('change', e => vcH.quality?.(e.target.value));
  vc.querySelector('#vcLift').addEventListener('click', () => vcH.lift?.());
  vc.querySelector('#vcSpawn').addEventListener('click', () => vcH.setSpawn?.());
  vc.querySelector('#vcResp').addEventListener('click', () => vcH.respawn?.());
  vc.querySelector('#vcTraffic').addEventListener('click', () => vcH.traffic?.(3));
  vc.querySelector('#vcSound').addEventListener('click', () => { vcH.mute?.(); syncViewInputs(); });
  vc.addEventListener('pointerdown', e => e.stopPropagation());
  syncViewInputs();
}
export function syncViewInputs() {
  if (!vc) return;
  vc.querySelector('#vcDist').value = W.chaseDist;
  vc.querySelector('#vcDistV').textContent = W.chaseDist.toFixed(1);
  vc.querySelector('#vcH').value = W.chaseHeight;
  vc.querySelector('#vcHv').textContent = W.chaseHeight.toFixed(1);
  vc.querySelector('#vcG').value = W.groundY;
  vc.querySelector('#vcGv').textContent = W.groundY.toFixed(1);
  vc.querySelector('#vcCam').value = S.settings.camera;
  vc.querySelector('#vcQ').value = S.settings.quality;
  vc.querySelector('#vcSound').textContent = S.settings.muted ? 'ЗВУК ВЫКЛ' : 'ЗВУК ВКЛ';
}
