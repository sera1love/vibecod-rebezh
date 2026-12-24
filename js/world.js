import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { S } from './state.js';

export const W = {
  renderer: null, scene: null, camera: null, composer: null, bloom: null,
  mapRoot: null, gates: null, moon: null, sky: null, skyU: null,
  headlights: [], brakeLight: null, fillLight: null, marker: null,
  camPos: new THREE.Vector3(0, 8, -14), camLook: new THREE.Vector3(),
  orbit: { yaw: 0, pitch: .34, dist: 13, drag: false, px: 0, py: 0 },
  chaseDist: 9, chaseHeight: 3.4, shake: 0, fov: 62,
  groundY: 0, mapBox: null, core: null, mapScale: 1, rawCore: null,
  occl: 0, frame: 0, fogBase: .0026, markerOn: true,
  road: { y: 0, clearance: 0, samples: 0, level: 0 },
  mini: null
};
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
const rcCam = new THREE.Raycaster(), rcG = new THREE.Raycaster();
const V = new THREE.Vector3();

export function initWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.06;
  W.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080d1c);
  scene.fog = new THREE.FogExp2(0x141d38, W.fogBase);
  W.scene = scene;
  W.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, .2, 8000);
  W.camera.position.set(0, 8, -14);

  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
  pm.dispose();

  scene.add(new THREE.HemisphereLight(0x6d86ff, 0x1c2236, .8));
  const moon = new THREE.DirectionalLight(0xd8e6ff, 2.1);
  moon.position.set(60, 90, 40); moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  const sc = moon.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 300;
  moon.shadow.bias = -.0005; moon.shadow.normalBias = .05;
  scene.add(moon, moon.target); W.moon = moon;
  const rim = new THREE.DirectionalLight(0xff9a4d, .8); rim.position.set(-50, 25, -60); scene.add(rim);
  const back = new THREE.DirectionalLight(0x4fa6ff, .55); back.position.set(10, 20, -70); scene.add(back);

  const skyU = {
    uTime: { value: 0 },
    uTop: { value: new THREE.Color(0x070c1c) },
    uHorizon: { value: new THREE.Color(0x33244e) },
    uMoon: { value: new THREE.Vector3(.45, .62, .64).normalize() }
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 vP;uniform float uTime;uniform vec3 uTop,uHorizon,uMoon;
      void main(){vec3 d=normalize(vP);float h=clamp(d.y*.5+.5,0.,1.);
      vec3 col=mix(uHorizon,uTop,smoothstep(.42,.80,h));
      col+=vec3(1.,.56,.20)*exp(-abs(d.y)*11.)*.26;
      col+=vec3(.26,.50,1.)*exp(-abs(d.y-.09)*13.)*.10;
      float band=sin(d.x*3.+uTime*.05+sin(d.z*2.4+uTime*.04)*1.4);
      col+=vec3(.34,.56,1.)*smoothstep(.44,.60,h)*smoothstep(.88,.58,h)*max(0.,band)*.10;
      float md=dot(d,normalize(uMoon));
      col+=vec3(1.,.97,.90)*smoothstep(.9992,.9997,md)*1.4;
      col+=vec3(.5,.64,1.)*smoothstep(.976,.999,md)*.13;
      gl_FragColor=vec4(col,1.);}`
  }));
  sky.frustumCulled = false; scene.add(sky); W.sky = sky; W.skyU = skyU;

  const n = 1200, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = 1900 + Math.random() * 600, th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * .95);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * .85 + 100;
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    c.setHSL(Math.random() < .7 ? .6 : .09, .5, .65 + Math.random() * .3); col.set([c.r, c.g, c.b], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.3, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: .9, depthWrite: false, fog: false }));
  stars.frustumCulled = false; scene.add(stars);

  for (const sx of [-.62, .62]) {
    const sp = new THREE.SpotLight(0xfff2d8, 480, 150, .5, .62, 1.3);
    sp.position.set(sx, .78, 2.1);
    const t = new THREE.Object3D(); t.position.set(sx * .6, -.7, 40);
    scene.add(sp, t); sp.target = t;
    W.headlights.push({ light: sp, target: t, off: sx });
  }
  W.brakeLight = new THREE.PointLight(0xff2a1a, 0, 16, 1.7); scene.add(W.brakeLight);
  W.fillLight = new THREE.PointLight(0xbcd4ff, 38, 28, 1.9); scene.add(W.fillLight);

  buildMarker();
  W.gates = new THREE.Group(); scene.add(W.gates);

  const rt = renderer.capabilities.isWebGL2 ? new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }) : undefined;
  const composer = rt ? new EffectComposer(renderer, rt) : new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
  composer.addPass(new RenderPass(scene, W.camera));
  W.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .38, .58, .9);
  composer.addPass(W.bloom); composer.addPass(new OutputPass());
  W.composer = composer;

  addEventListener('resize', resize);
  canvas.addEventListener('pointerdown', e => {
    if (S.phase === 'drive' && e.button === 2) { W.orbit.drag = true; W.orbit.px = e.clientX; W.orbit.py = e.clientY; }
    else if (S.phase !== 'drive' && S.phase !== 'boot') { W.orbit.drag = true; W.orbit.px = e.clientX; W.orbit.py = e.clientY; }
  });
  addEventListener('pointermove', e => {
    if (!W.orbit.drag) return;
    W.orbit.yaw -= (e.clientX - W.orbit.px) * .006;
    W.orbit.pitch = THREE.MathUtils.clamp(W.orbit.pitch + (e.clientY - W.orbit.py) * .005, -.08, 1.32);
    W.orbit.px = e.clientX; W.orbit.py = e.clientY;
  });
  addEventListener('pointerup', () => W.orbit.drag = false);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('wheel', e => {
    if (e.target.closest?.('#viewControls')) return;
    if (S.settings.camera === 'orbit' || S.phase !== 'drive') W.orbit.dist = THREE.MathUtils.clamp(W.orbit.dist + Math.sign(e.deltaY) * 1.4, 3.5, 400);
    else { W.chaseDist = THREE.MathUtils.clamp(W.chaseDist + Math.sign(e.deltaY) * .8, 4.5, 34); syncViewInputs(); }
  }, { passive: true });
  setQuality(S.settings.quality);
  return W;
}

/* ---------- маркер игрока: всегда видно, где я и куда смотрю ---------- */
function buildMarker() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.5, 3.0, 48),
    new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: .55, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .06;
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(3.4, 3.55, 48),
    new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: .3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  ring2.rotation.x = -Math.PI / 2; ring2.position.y = .05;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.55, 1.5, 22, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: .07, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  beam.position.y = 11;
  const chev = new THREE.Mesh(new THREE.OctahedronGeometry(.5, 0),
    new THREE.MeshStandardMaterial({ color: 0x08202c, emissive: 0x35e0ff, emissiveIntensity: 3.2 }));
  chev.position.y = 4.2;
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(.42, 1.5, 4),
    new THREE.MeshStandardMaterial({ color: 0x2a1608, emissive: 0xffb347, emissiveIntensity: 2.6 }));
  arrow.rotation.x = Math.PI / 2; arrow.position.set(0, .35, 3.6);
  g.add(ring, ring2, beam, chev, arrow);
  g.visible = false;
  W.scene.add(g);
  W.marker = { g, ring, ring2, chev, arrow, beam };
}
export function setMarker(on) { W.markerOn = on; if (W.marker) W.marker.g.visible = !!on; syncViewInputs(); }
function updateMarker(carObj, forward, t) {
  const m = W.marker; if (!m) return;
  if (!carObj || !W.markerOn) { m.g.visible = false; return; }
  m.g.visible = true;
  m.g.position.set(carObj.position.x, W.groundY, carObj.position.z);
  m.g.rotation.y = Math.atan2(forward.x, forward.z);
  m.chev.position.y = 4.2 + Math.sin(t * 2.4) * .22;
  m.chev.rotation.y += .02;
  const p = .5 + .5 * Math.sin(t * 3);
  m.ring.material.opacity = .35 + p * .3;
  m.ring2.scale.setScalar(1 + p * .06);
}

export function setQuality(q) {
  S.settings.quality = q;
  const pr = q === 'low' ? 1 : q === 'med' ? Math.min(devicePixelRatio || 1, 1.5) : Math.min(devicePixelRatio || 1, 2);
  W.renderer.setPixelRatio(pr);
  W.renderer.shadowMap.enabled = q !== 'low';
  W.bloom.enabled = q !== 'low';
  W.bloom.strength = q === 'high' ? .44 : .34;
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
  const fog = new THREE.Color(env.fog || '#141d38');
  const sky = new THREE.Color(env.sky || '#070c1c');
  const horizon = fog.clone().lerp(new THREE.Color(0x4a3a6e), .38).lerp(new THREE.Color(0xff8a3d), .08);
  W.scene.fog.color.copy(fog.clone().lerp(horizon, .25));
  W.fogBase = Math.min(env.density ?? .0026, .004);
  W.scene.fog.density = W.fogBase;
  W.scene.background.copy(sky);
  W.skyU.uTop.value.copy(sky);
  W.skyU.uHorizon.value.copy(horizon);
  W.moon.intensity = Math.max(1.2, env.moon ?? 2.1);
  syncViewInputs();
}
export function setFog(mul) { W.scene.fog.density = W.fogBase * mul; }

/* ---------- ядро геометрии: устойчиво к гигантским плитам-выбросам ---------- */
function quantile(arr, p) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))];
}
function geometryCore(root) {
  root.updateMatrixWorld(true);
  const cs = [], vols = [];
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    if (!o.geometry.boundingBox) return;
    const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
    if (!isFinite(b.min.x) || !isFinite(b.max.x)) return;
    const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
    cs.push(c); vols.push(Math.max(.001, s.x * s.y * s.z));
  });
  const full = new THREE.Box3().setFromObject(root);
  if (cs.length < 6) return { box: full, meshes: cs.length, robust: false };
  const xs = cs.map(c => c.x), ys = cs.map(c => c.y), zs = cs.map(c => c.z);
  const pad = 1.12;
  const x0 = quantile(xs, .06), x1 = quantile(xs, .94);
  const y0 = quantile(ys, .04), y1 = quantile(ys, .96);
  const z0 = quantile(zs, .06), z1 = quantile(zs, .94);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const hx = Math.max(1, (x1 - x0) / 2 * pad), hz = Math.max(1, (z1 - z0) / 2 * pad);
  const box = new THREE.Box3(
    new THREE.Vector3(cx - hx, Math.max(full.min.y, y0 - Math.abs(y1 - y0) * .6), cz - hz),
    new THREE.Vector3(cx + hx, Math.min(full.max.y, y1 + Math.abs(y1 - y0) * .8), cz + hz));
  return { box, meshes: cs.length, robust: true };
}
export function attachMap(sceneRoot, cfg) {
  detachMap();
  const root = new THREE.Group();
  root.add(sceneRoot);
  W.scene.add(root); W.mapRoot = root;
  root.scale.setScalar(1);
  const raw = geometryCore(root);
  W.rawCore = raw;
  const rawW = Math.max(1, raw.box.max.x - raw.box.min.x, raw.box.max.z - raw.box.min.z);
  const TARGET = 520;
  let scale = cfg.scale || 1;
  if (cfg.autoScale !== false) scale = THREE.MathUtils.clamp(TARGET / rawW, .01, 60);
  W.mapScale = scale;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const core = geometryCore(root);
  W.core = core.box;
  W.mapBox = new THREE.Box3().setFromObject(root);
  return { root, box: W.mapBox, core: core.box, size: core.box.getSize(new THREE.Vector3()), scale, rawWidth: rawW, meshes: core.meshes };
}
export function setMapScale(s) {
  if (!W.mapRoot) return null;
  W.mapScale = s;
  W.mapRoot.scale.setScalar(s);
  W.mapRoot.updateMatrixWorld(true);
  const core = geometryCore(W.mapRoot);
  W.core = core.box;
  W.mapBox = new THREE.Box3().setFromObject(W.mapRoot);
  return { core: core.box, box: W.mapBox };
}
export function detachMap() {
  if (W.mapRoot) { W.scene.remove(W.mapRoot); W.mapRoot = null; }
  W.mapBox = null; W.core = null; W.mini = null; clearGates();
  if (W.marker) W.marker.g.visible = false;
}
export function mapStats() {
  const b = W.core;
  return {
    scale: W.mapScale,
    dims: b ? [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z] : [0, 0, 0],
    meshes: W.rawCore?.meshes ?? 0,
    robust: W.rawCore?.robust ?? false
  };
}

/* ---------- лучи ---------- */
function topAt(root, x, z, fromY) {
  rcG.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
  rcG.near = 0; rcG.far = 40000;
  const h = rcG.intersectObject(root, true);
  return h.length ? h[0].point.y : null;
}
function clearanceAt(root, x, y, z, far) {
  let min = far;
  for (let a = 0; a < 8; a++) {
    const d = new THREE.Vector3(Math.cos(a / 8 * Math.PI * 2), 0, Math.sin(a / 8 * Math.PI * 2));
    rcG.set(new THREE.Vector3(x, y + 1.2, z), d); rcG.near = 0; rcG.far = far;
    const h = rcG.intersectObject(root, true);
    if (h.length && h[0].distance < min) min = h[0].distance;
  }
  return min;
}
function openDirection(root, x, y, z) {
  let best = 0, bestD = -1;
  for (let a = 0; a < 16; a++) {
    const ang = a / 16 * Math.PI * 2;
    rcG.set(new THREE.Vector3(x, y + 1.2, z), new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang)));
    rcG.near = 0; rcG.far = 120;
    const h = rcG.intersectObject(root, true);
    const d = h.length ? h[0].distance : 120;
    if (d > bestD) { bestD = d; best = ang; }
  }
  return best;
}
function dominantLevel(ys) {
  if (!ys.length) return null;
  const sorted = ys.slice().sort((a, b) => a - b);
  for (const win of [1.5, 4, 10]) {
    let best = null;
    for (let i = 0; i < sorted.length; i++) {
      let j = i, sum = 0, n = 0;
      while (j < sorted.length && sorted[j] - sorted[i] <= win) { sum += sorted[j]; n++; j++; }
      const center = sum / n;
      if (!best || n > best.n || (n === best.n && center < best.center)) best = { n, center };
    }
    if (best && best.n >= Math.max(3, Math.ceil(sorted.length * .14))) return best.center;
  }
  return sorted[Math.floor(sorted.length / 2)];
}
export function findSpawnAndGround(root, cfg) {
  root.updateMatrixWorld(true);
  const core = W.core || new THREE.Box3().setFromObject(root);
  const full = W.mapBox || core;
  const fromY = full.max.y + 60;
  const cx = (core.min.x + core.max.x) / 2, cz = (core.min.z + core.max.z) / 2;
  const spanX = Math.max(12, (core.max.x - core.min.x) * .46);
  const spanZ = Math.max(12, (core.max.z - core.min.z) * .46);
  const pref = cfg.spawn?.pos || [cx, 0, cz];
  const px = pref[0], pz = pref[2] ?? 0;
  const cands = [[cx, cz], [px, pz]];
  const N = 13;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++)
    cands.push([cx + (i / (N - 1) - .5) * 2 * spanX, cz + (j / (N - 1) - .5) * 2 * spanZ]);

  const hits = [];
  for (const [x, z] of cands) {
    const y = topAt(root, x, z, fromY);
    if (y != null && isFinite(y) && Math.abs(y) < 1e5) hits.push({ x, y, z });
  }
  if (!hits.length) {
    W.road = { y: 0, clearance: 0, samples: 0, level: 0 };
    return { groundY: 0, spawn: { pos: [cx, 1.4, cz], yaw: 0 }, clearance: 0 };
  }
  const level = dominantLevel(hits.map(h => h.y));
  let near = hits.filter(h => Math.abs(h.y - level) <= 3);
  if (near.length < 4) near = hits.filter(h => Math.abs(h.y - level) <= 10);
  if (!near.length) near = hits;
  near.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
  const probe = near.slice(0, 22);
  let best = null, bestScore = -Infinity;
  for (const h of probe) {
    const cl = clearanceAt(root, h.x, h.y, h.z, 46);
    const score = Math.min(cl, 46) - Math.hypot(h.x - cx, h.z - cz) * .05 - Math.abs(h.y - level) * .8;
    if (score > bestScore) { bestScore = score; best = { ...h, cl }; }
  }
  if (!best) best = { ...near[0], cl: 0 };
  const yaw = openDirection(root, best.x, best.y, best.z);
  W.road = { y: best.y, clearance: best.cl, samples: hits.length, level };
  return { groundY: best.y, spawn: { pos: [best.x, best.y + 1.3, best.z], yaw }, clearance: best.cl };
}
export function findGroundY(root, x, z, fallback = 0) {
  if (!root) return fallback;
  const full = W.mapBox || new THREE.Box3().setFromObject(root);
  const y = topAt(root, x, z, full.max.y + 60);
  return y == null ? fallback : y;
}
export function findClearSpawn(root, gy, pref) {
  const r = findSpawnAndGround(root, { spawn: { pos: pref } });
  return new THREE.Vector3(r.spawn.pos[0], r.groundY, r.spawn.pos[2]);
}
export function surfaceUnder(x, z) {
  if (!W.mapRoot) return null;
  return topAt(W.mapRoot, x, z, (W.mapBox ? W.mapBox.max.y : 2000) + 60);
}
export function mapCenterSpawn() {
  if (!W.mapRoot || !W.core) return null;
  const cx = (W.core.min.x + W.core.max.x) / 2, cz = (W.core.min.z + W.core.max.z) / 2;
  const y = surfaceUnder(cx, cz);
  const gy = y == null ? W.road.y : y;
  return { pos: [cx, gy + 1.3, cz], yaw: openDirection(W.mapRoot, cx, gy, cz), groundY: gy };
}
export function roadInfo() { return W.road; }

/* ---------- миникарта: реальный план города, запекается один раз ---------- */
export async function bakeMinimap(root, onProgress) {
  const core = W.core; if (!core) return null;
  const res = 72;
  const full = W.mapBox || core;
  const fromY = full.max.y + 60;
  const h = new Float32Array(res * res).fill(NaN);
  const w = core.max.x - core.min.x, d = core.max.z - core.min.z;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = core.min.x + (i + .5) / res * w;
      const z = core.min.z + (j + .5) / res * d;
      const y = topAt(root, x, z, fromY);
      if (y != null && isFinite(y)) h[j * res + i] = y;
    }
    if (j % 8 === 0) { onProgress?.(j / res); await new Promise(r => setTimeout(r, 0)); }
  }
  const fin = Array.from(h).filter(v => isFinite(v));
  if (!fin.length) return null;
  const lo = quantile(fin, .06), hi = quantile(fin, .97);
  const span = Math.max(1, hi - lo);
  const cv = document.createElement('canvas'); cv.width = cv.height = res;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(res, res);
  const stops = [
    [0.00, 16, 22, 40], [0.10, 22, 32, 60], [0.22, 34, 44, 84],
    [0.40, 62, 52, 120], [0.60, 122, 60, 110], [0.80, 190, 106, 62], [1.00, 255, 179, 71]
  ];
  const ramp = t => {
    for (let k = 1; k < stops.length; k++) {
      if (t <= stops[k][0]) {
        const a = stops[k - 1], b = stops[k];
        const f = (t - a[0]) / Math.max(.0001, b[0] - a[0]);
        return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
      }
    }
    return [255, 179, 71];
  };
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const v = h[j * res + i]; const o = (j * res + i) * 4;
    if (!isFinite(v)) { img.data[o] = 8; img.data[o + 1] = 12; img.data[o + 2] = 24; img.data[o + 3] = 255; continue; }
    const t = Math.max(0, Math.min(1, (v - lo) / span));
    const c = ramp(t);
    const l = h[j * res + Math.max(0, i - 1)], r2 = h[j * res + Math.min(res - 1, i + 1)];
    const shade = isFinite(l) && isFinite(r2) ? Math.max(.62, Math.min(1.35, 1 + (l - r2) / span * 2.2)) : 1;
    img.data[o] = Math.min(255, c[0] * shade);
    img.data[o + 1] = Math.min(255, c[1] * shade);
    img.data[o + 2] = Math.min(255, c[2] * shade);
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  W.mini = { canvas: cv, res, core: core.clone(), lo, hi, heights: h };
  return W.mini;
}
let miniCtx = null;
export function drawMini(player, forward, checkpoints, cpIndex, traffic, routes) {
  const cv = document.getElementById('mini'); if (!cv) return;
  if (!miniCtx) miniCtx = cv.getContext('2d');
  const c = miniCtx, S2 = cv.width;
  c.clearRect(0, 0, S2, S2);
  c.fillStyle = 'rgba(6,10,20,.82)'; c.fillRect(0, 0, S2, S2);
  const core = W.mini?.core || W.core;
  if (!core) return;
  const w = core.max.x - core.min.x, d = core.max.z - core.min.z;
  const span = Math.max(w, d) * 1.04;
  const cx = (core.min.x + core.max.x) / 2, cz = (core.min.z + core.max.z) / 2;
  const pad = 8, avail = S2 - pad * 2;
  const toMap = (x, z) => [pad + (x - cx + span / 2) / span * avail, pad + (z - cz + span / 2) / span * avail];
  if (W.mini) {
    c.imageSmoothingEnabled = true;
    const dx = pad + (core.min.x - cx + span / 2) / span * avail;
    const dz = pad + (core.min.z - cz + span / 2) / span * avail;
    c.globalAlpha = .95;
    c.drawImage(W.mini.canvas, dx, dz, w / span * avail, d / span * avail);
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(124,92,255,.35)'; c.lineWidth = 1; c.strokeRect(dx, dz, w / span * avail, d / span * avail);
  }
  if (routes?.length) {
    c.strokeStyle = 'rgba(255,179,71,.85)'; c.lineWidth = 2; c.beginPath();
    routes.forEach(r => { for (let i = 0; i <= 70; i++) { const p = r.curve.getPointAt(i / 70); const [x, y] = toMap(p.x, p.z); i ? c.lineTo(x, y) : c.moveTo(x, y); } });
    c.stroke();
  }
  if (checkpoints?.length) checkpoints.forEach((p, i) => {
    const [x, y] = toMap(p[0], p[2]);
    c.fillStyle = i < cpIndex ? '#3ddc84' : i === cpIndex ? '#ffb347' : 'rgba(53,224,255,.75)';
    c.beginPath(); c.arc(x, y, i === cpIndex ? 4.5 : 2.6, 0, Math.PI * 2); c.fill();
  });
  c.fillStyle = '#ff3b30';
  for (const p of traffic) { const [x, y] = toMap(p.x, p.z); c.beginPath(); c.arc(x, y, 2.6, 0, Math.PI * 2); c.fill(); }
  const [px, py] = toMap(player.x, player.z);
  const ang = Math.atan2(forward.x, forward.z);
  const pulse = .5 + .5 * Math.sin(performance.now() / 320);
  c.strokeStyle = `rgba(53,224,255,${.25 + pulse * .45})`; c.lineWidth = 2;
  c.beginPath(); c.arc(px, py, 8 + pulse * 4, 0, Math.PI * 2); c.stroke();
  c.save(); c.translate(px, py); c.rotate(-ang);
  c.fillStyle = 'rgba(53,224,255,.22)';
  c.beginPath(); c.moveTo(0, 0); c.lineTo(-11, -22); c.lineTo(11, -22); c.closePath(); c.fill();
  c.fillStyle = '#eaf0ff'; c.strokeStyle = '#35e0ff'; c.lineWidth = 1.4;
  c.beginPath(); c.moveTo(0, -8); c.lineTo(5.5, 6); c.lineTo(0, 3); c.lineTo(-5.5, 6); c.closePath();
  c.fill(); c.stroke();
  c.restore();
  const meters = Math.round(span / 4 / 10) * 10;
  const barPx = meters / span * avail;
  c.strokeStyle = 'rgba(234,240,255,.6)'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(pad + 2, S2 - 9); c.lineTo(pad + 2 + barPx, S2 - 9); c.stroke();
  c.fillStyle = 'rgba(234,240,255,.75)'; c.font = '600 8px "JetBrains Mono", monospace';
  c.fillText(meters + ' м', pad + 4, S2 - 12);
  c.fillStyle = 'rgba(143,160,191,.9)'; c.font = '700 8px "Manrope", sans-serif';
  c.fillText('С', S2 - 14, 14);
}

/* ---------- чекпоинты ---------- */
export function setGates(points, activeIndex) {
  clearGates();
  points.forEach((p, i) => {
    const g = new THREE.Group(), on = i === activeIndex;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, .22, 8, 40),
      new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: on ? 0xffb347 : 0x35e0ff, emissiveIntensity: on ? 3.2 : 1.2 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 3.4;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 16, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: on ? 0xffb347 : 0x35e0ff, transparent: true, opacity: on ? .13 : .055, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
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
    g.userData.ring.material.emissiveIntensity = on ? 3.2 : done ? .6 : 1.2;
    g.userData.beam.material.color.setHex(done ? 0x3ddc84 : on ? 0xffb347 : 0x35e0ff);
    g.userData.beam.material.opacity = on ? .13 : .05;
  });
}

/* ---------- камера ---------- */
const camAnchor = new THREE.Vector3(), camWant = new THREE.Vector3(), camDir = new THREE.Vector3(), camPull = new THREE.Vector3();
function resolveOcclusion(target, want) {
  if (!W.mapRoot) { W.occl = 0; return want; }
  camDir.copy(want).sub(target);
  const dist = camDir.length();
  if (dist < .4) return want;
  camDir.normalize();
  if (W.frame % 3 === 0) {
    rcCam.set(target, camDir); rcCam.near = .25; rcCam.far = dist;
    const h = rcCam.intersectObject(W.mapRoot, true);
    W.occl = h.length ? Math.max(1.8, h[0].distance - .7) : 0;
  }
  if (W.occl > 0 && W.occl < dist) return camPull.copy(target).addScaledVector(camDir, W.occl);
  return want;
}
export function updateCamera(dt, carObj, speed, forward) {
  const cam = W.camera;
  W.frame++; W.skyU.uTime.value += dt;
  const t = performance.now() / 1000;
  if (!carObj) {
    const a = t * .06;
    cam.position.set(Math.cos(a) * 34, 14 + Math.sin(a * 1.7) * 3, Math.sin(a) * 34);
    cam.lookAt(0, 4, 0);
    W.fillLight.intensity = 0; W.sky.position.copy(cam.position);
    updateMarker(null, forward, t);
    return;
  }
  const p = carObj.position;
  const mode = S.phase === 'drive' ? S.settings.camera : 'orbit';
  const anchor = camAnchor.copy(p).setY(p.y + 1.15);
  let desired, look;
  if (mode === 'hood') {
    desired = camWant.copy(p).addScaledVector(forward, .4).add(tmp.set(0, 1.3, 0));
    look = tmp2.copy(p).addScaledVector(forward, 24).setY(p.y + 1.2);
  } else if (mode === 'chase') {
    desired = camWant.copy(p).addScaledVector(forward, -(W.chaseDist + speed * .06)).add(tmp.set(0, W.chaseHeight + speed * .012, 0));
    if (desired.y < W.groundY + 1.1) desired.y = W.groundY + 1.1;
    desired = resolveOcclusion(anchor, desired);
    look = tmp2.copy(p).addScaledVector(forward, 6).setY(p.y + 1.25);
  } else {
    const o = W.orbit;
    desired = camWant.set(p.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist,
      p.y + 1.4 + Math.sin(o.pitch) * o.dist,
      p.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
    if (desired.y < W.groundY + .8) desired.y = W.groundY + .8;
    desired = resolveOcclusion(anchor, desired);
    look = tmp2.copy(p).setY(p.y + 1.1);
  }
  const l = mode === 'hood' ? 24 : 8;
  W.camPos.x = THREE.MathUtils.damp(W.camPos.x, desired.x, l, dt);
  W.camPos.y = THREE.MathUtils.damp(W.camPos.y, desired.y, l, dt);
  W.camPos.z = THREE.MathUtils.damp(W.camPos.z, desired.z, l, dt);
  W.camLook.lerp(look, 1 - Math.exp(-9 * dt));
  W.shake *= Math.exp(-5 * dt);
  const s = W.shake * .35 + Math.min(speed / 340, .03);
  cam.position.set(W.camPos.x + (Math.random() - .5) * s, W.camPos.y + (Math.random() - .5) * s, W.camPos.z + (Math.random() - .5) * s);
  cam.lookAt(W.camLook);
  W.fov = THREE.MathUtils.damp(W.fov, 62 + Math.min(speed * .3, 15), 4, dt);
  cam.fov = W.fov; cam.updateProjectionMatrix();

  tmpQ.copy(carObj.quaternion);
  for (const h of W.headlights) {
    h.light.position.copy(V.set(h.off, .8, 2.0).applyQuaternion(tmpQ).add(p));
    h.target.position.copy(V.set(h.off * .5, -.7, 40).applyQuaternion(tmpQ).add(p));
  }
  W.brakeLight.position.copy(V.set(0, .8, -2.4).applyQuaternion(tmpQ).add(p));
  W.fillLight.position.copy(p).add(V.set(0, 3.4, 0));
  W.fillLight.intensity = 38;
  W.moon.target.position.copy(p);
  W.moon.position.copy(p).add(V.set(60, 90, 40));
  W.sky.position.copy(cam.position);
  updateMarker(carObj, forward, t);
}
export function addShake(v) { W.shake = Math.min(1.4, W.shake + v); }
export function render() { W.composer.render(); }
export function setGroundY(y) { W.groundY = y; syncViewInputs(); }
export function setCameraParams(o) { Object.assign(W, o); syncViewInputs(); }
export function snapCamera(pos, yaw) {
  W.camPos.set(pos[0] - Math.sin(yaw) * W.chaseDist, pos[1] + W.chaseHeight, pos[2] - Math.cos(yaw) * W.chaseDist);
  W.camLook.set(pos[0], pos[1] + 1.2, pos[2]);
  W.occl = 0;
}

/* ---------- правая панель управления ---------- */
let vc = null, vcH = {};
export function mountViewControls(h) {
  vcH = h || {};
  if (vc) return;
  const style = document.createElement('style');
  style.textContent = `
#viewControls{position:fixed;right:12px;top:66px;z-index:24;display:none;flex-direction:column;gap:8px;
 width:216px;max-height:calc(100vh - 300px);overflow-y:auto;padding:11px 12px 13px;border-radius:16px;
 background:linear-gradient(180deg,rgba(16,24,40,.93),rgba(8,12,22,.95));border:1px solid rgba(255,179,71,.3);
 box-shadow:0 16px 44px rgba(0,0,0,.6);backdrop-filter:blur(10px);pointer-events:auto;
 font-family:'Manrope',system-ui,sans-serif;scrollbar-width:thin;scrollbar-color:#ffb347 #0b1220}
#viewControls::-webkit-scrollbar{width:8px}
#viewControls::-webkit-scrollbar-track{background:#0b1220;border-radius:6px}
#viewControls::-webkit-scrollbar-thumb{background:linear-gradient(180deg,#ffb347,#ff3b30);border-radius:6px;border:2px solid #0b1220}
#viewControls::-webkit-scrollbar-thumb:hover{background:linear-gradient(180deg,#35e0ff,#7c5cff)}
body.phase-drive #viewControls{display:flex}
body.phase-drive #hintBar{left:auto;right:246px;transform:none;bottom:18px;max-width:44vw;white-space:normal;text-align:right}
#viewControls .vh{font-family:'Russo One',sans-serif;font-size:10px;letter-spacing:.16em;color:#ffb347;margin-bottom:1px}
#viewControls .grp{display:flex;flex-direction:column;gap:6px;padding-top:7px;border-top:1px solid rgba(124,92,255,.22)}
#viewControls .grp:first-of-type{border-top:none;padding-top:0}
#viewControls .vcg{display:flex;flex-direction:column;gap:3px}
#viewControls label{font-size:8px;font-weight:800;letter-spacing:.13em;color:#8fa0bf;display:flex;justify-content:space-between}
#viewControls label b{font-family:'JetBrains Mono',monospace;color:#35e0ff;font-weight:700}
#viewControls input[type=range]{width:100%;height:16px;-webkit-appearance:none;appearance:none;background:transparent;cursor:pointer}
#viewControls input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(90deg,#35e0ff,#7c5cff,#ffb347)}
#viewControls input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#f6e7d2;border:2px solid #ffb347;margin-top:-4.5px;box-shadow:0 0 8px rgba(255,179,71,.7)}
#viewControls input[type=range]::-moz-range-track{height:4px;border-radius:2px;background:linear-gradient(90deg,#35e0ff,#7c5cff,#ffb347)}
#viewControls input[type=range]::-moz-range-thumb{width:11px;height:11px;border-radius:50%;background:#f6e7d2;border:2px solid #ffb347}
#viewControls select{width:100%;padding:6px 7px;border-radius:8px;background:rgba(9,14,26,.92);color:#eaf0ff;border:1px solid rgba(124,92,255,.4);font-size:10px;font-family:inherit}
#viewControls .btns{display:grid;grid-template-columns:1fr 1fr;gap:5px}
#viewControls button{font-size:9px;font-weight:800;letter-spacing:.05em;padding:7px 6px;border-radius:8px;
 border:1px solid rgba(124,92,255,.4);background:rgba(124,92,255,.14);color:#eaf0ff;cursor:pointer;transition:.15s}
#viewControls button:hover{border-color:#35e0ff;color:#35e0ff;transform:translateY(-1px)}
#viewControls button.wide{grid-column:1/-1}
#viewControls button.hot{border-color:rgba(255,179,71,.6);background:rgba(255,179,71,.16);color:#ffb347}
#viewControls button.hot:hover{border-color:#ffb347;color:#fff;background:rgba(255,179,71,.3)}
#viewControls button.on{border-color:rgba(61,220,132,.55);color:#3ddc84;background:rgba(61,220,132,.12)}
#vcInfo{font-family:'JetBrains Mono',monospace;font-size:8.5px;color:#8fa0bf;line-height:1.6;letter-spacing:.02em}
#vcInfo b{color:#9dff57;font-weight:500}
@media(max-width:1100px){#viewControls{width:190px}body.phase-drive #hintBar{display:none}}
@media(max-width:760px){#viewControls{top:auto;bottom:120px;right:8px;width:168px;max-height:44vh}}`;
  document.head.appendChild(style);

  vc = document.createElement('div');
  vc.id = 'viewControls';
  vc.innerHTML = `
    <div class="vh">ГДЕ Я И КТО Я</div>
    <div id="vcInfo">—</div>
    <div class="grp">
      <div class="vcg"><label>КАМЕРА</label><select id="vcCam"><option value="chase">СЗАДИ</option><option value="hood">КАПОТ</option><option value="orbit">ОБЛЁТ</option></select></div>
      <div class="vcg"><label>ДИСТАНЦИЯ <b id="vcDistV">9.0</b></label><input id="vcDist" type="range" min="4.5" max="34" step="0.5" value="9"></div>
      <div class="vcg"><label>ВЫСОТА <b id="vcHv">3.4</b></label><input id="vcH" type="range" min="1.2" max="18" step="0.2" value="3.4"></div>
      <div class="vcg"><label>МАРКЕР И ТУМАН</label>
        <div class="btns"><button id="vcMarker" class="on">МАРКЕР</button><button id="vcReset">СБРОС ВИДА</button></div></div>
      <div class="vcg"><label>ТУМАН <b id="vcFogV">100%</b></label><input id="vcFog" type="range" min="0" max="200" step="5" value="100"></div>
    </div>
    <div class="grp">
      <div class="vcg"><label>МАСШТАБ КАРТЫ <b id="vcScaleV">1.00</b></label><input id="vcScale" type="range" min="0.05" max="8" step="0.05" value="1"></div>
      <div class="vcg"><label>УРОВЕНЬ ПОЛА <b id="vcGv">0.0</b></label><input id="vcG" type="range" min="-40" max="80" step="0.5" value="0"></div>
      <div class="btns">
        <button id="vcLift" class="hot wide">НА ДОРОГУ · F</button>
        <button id="vcCenter">ЦЕНТР</button>
        <button id="vcSpawn">СПАВН ТУТ</button>
        <button id="vcResp" class="wide">РЕСПАВН · R</button>
      </div>
    </div>
    <div class="grp">
      <div class="vcg"><label>КАЧЕСТВО</label><select id="vcQ"><option value="low">НИЗК</option><option value="med">СРЕД</option><option value="high">ВЫС</option></select></div>
      <div class="btns"><button id="vcTraffic">+ТРАФИК</button><button id="vcSound">ЗВУК</button></div>
    </div>`;
  document.body.appendChild(vc);

  const dist = vc.querySelector('#vcDist'), hgt = vc.querySelector('#vcH'), gnd = vc.querySelector('#vcG');
  const scl = vc.querySelector('#vcScale'), fog = vc.querySelector('#vcFog');
  dist.addEventListener('input', () => { W.chaseDist = +dist.value; vc.querySelector('#vcDistV').textContent = (+dist.value).toFixed(1); });
  hgt.addEventListener('input', () => { W.chaseHeight = +hgt.value; vc.querySelector('#vcHv').textContent = (+hgt.value).toFixed(1); });
  gnd.addEventListener('input', () => { W.groundY = +gnd.value; vc.querySelector('#vcGv').textContent = (+gnd.value).toFixed(1); vcH.ground?.(+gnd.value); });
  scl.addEventListener('input', () => { vc.querySelector('#vcScaleV').textContent = (+scl.value).toFixed(2); vcH.scalePreview?.(+scl.value); });
  scl.addEventListener('change', () => vcH.scale?.(+scl.value));
  fog.addEventListener('input', () => { vc.querySelector('#vcFogV').textContent = fog.value + '%'; setFog(+fog.value / 100); });
  vc.querySelector('#vcCam').addEventListener('change', e => vcH.camera?.(e.target.value));
  vc.querySelector('#vcQ').addEventListener('change', e => vcH.quality?.(e.target.value));
  vc.querySelector('#vcMarker').addEventListener('click', () => { setMarker(!W.markerOn); });
  vc.querySelector('#vcReset').addEventListener('click', () => {
    W.chaseDist = 9; W.chaseHeight = 3.4; W.orbit.dist = 13; W.orbit.pitch = .34;
    fog.value = 100; vc.querySelector('#vcFogV').textContent = '100%'; setFog(1);
    setMarker(true); vcH.camera?.('chase'); syncViewInputs();
  });
  vc.querySelector('#vcLift').addEventListener('click', () => vcH.lift?.());
  vc.querySelector('#vcCenter').addEventListener('click', () => vcH.center?.());
  vc.querySelector('#vcSpawn').addEventListener('click', () => vcH.setSpawn?.());
  vc.querySelector('#vcResp').addEventListener('click', () => vcH.respawn?.());
  vc.querySelector('#vcTraffic').addEventListener('click', () => vcH.traffic?.(3));
  vc.querySelector('#vcSound').addEventListener('click', () => { vcH.mute?.(); syncViewInputs(); });
  vc.addEventListener('pointerdown', e => e.stopPropagation());
  vc.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
  syncViewInputs();
}
export function setViewInfo(html) { if (vc) vc.querySelector('#vcInfo').innerHTML = html; }
export function syncViewInputs() {
  if (!vc) return;
  const g = vc.querySelector('#vcG');
  const lo = Math.floor(W.road.y - 50), hi = Math.ceil(W.road.y + 90);
  g.min = lo; g.max = hi; g.value = Math.max(lo, Math.min(hi, W.groundY));
  vc.querySelector('#vcGv').textContent = W.groundY.toFixed(1);
  vc.querySelector('#vcDist').value = W.chaseDist;
  vc.querySelector('#vcDistV').textContent = W.chaseDist.toFixed(1);
  vc.querySelector('#vcH').value = W.chaseHeight;
  vc.querySelector('#vcHv').textContent = W.chaseHeight.toFixed(1);
  vc.querySelector('#vcScale').value = W.mapScale;
  vc.querySelector('#vcScaleV').textContent = W.mapScale.toFixed(2);
  vc.querySelector('#vcCam').value = S.settings.camera;
  vc.querySelector('#vcQ').value = S.settings.quality;
  vc.querySelector('#vcSound').textContent = S.settings.muted ? 'ЗВУК ВЫКЛ' : 'ЗВУК ВКЛ';
  vc.querySelector('#vcMarker').classList.toggle('on', W.markerOn);
  vc.querySelector('#vcMarker').textContent = W.markerOn ? 'МАРКЕР ВКЛ' : 'МАРКЕР ВЫКЛ';
}
