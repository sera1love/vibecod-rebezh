import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { S } from './state.js';

export const W = {
  renderer: null, scene: null, camera: null, composer: null, bloom: null,
  mapRoot: null, carRoot: null, gates: null, moon: null, sky: null,
  headlights: [], brakeLight: null, camPos: new THREE.Vector3(0, 6, -12), camLook: new THREE.Vector3(),
  orbit: { yaw: 0, pitch: .35, dist: 11, drag: false, px: 0, py: 0 }, chaseDist: 8.2, shake: 0, fov: 62
};
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();

export function initWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  W.renderer = renderer;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0a1020, .0055);
  W.scene = scene;
  W.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, .2, 3000);
  W.camera.position.set(0, 8, -14);

  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
  pm.dispose();

  scene.add(new THREE.HemisphereLight(0x4a6bff, 0x0a0f1a, .45));
  const moon = new THREE.DirectionalLight(0xbcd2ff, 1.05);
  moon.position.set(60, 90, 40); moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  const sc = moon.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 260;
  moon.shadow.bias = -.0006;
  scene.add(moon, moon.target); W.moon = moon;
  const rim = new THREE.DirectionalLight(0xff8a3d, .5); rim.position.set(-50, 25, -60); scene.add(rim);

  // небо
  const skyU = { uTime: { value: 0 }, uTop: { value: new THREE.Color(0x0b1430) }, uHorizon: { value: new THREE.Color(0x2a1a3a) } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: skyU,
    vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 vP;uniform float uTime;uniform vec3 uTop,uHorizon;
      void main(){vec3 d=normalize(vP);float h=clamp(d.y*.5+.5,0.,1.);
      vec3 col=mix(uHorizon,uTop,smoothstep(.42,.78,h));
      col+=vec3(1.,.62,.25)*exp(-abs(d.y)*11.)*.35;
      float band=sin(d.x*3.+uTime*.05+sin(d.z*2.4+uTime*.04)*1.4);
      col+=vec3(.35,.55,1.)*smoothstep(.45,.62,h)*smoothstep(.86,.6,h)*max(0.,band)*.10;
      gl_FragColor=vec4(col,1.);}`
  }));
  sky.frustumCulled = false; scene.add(sky); W.sky = sky; W.skyU = skyU;

  const n = 1100, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = 900 + Math.random() * 350, th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * .95);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * .85 + 40; pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    c.setHSL(Math.random() < .7 ? .6 : .09, .5, .6 + Math.random() * .35); col.set([c.r, c.g, c.b], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: .85, depthWrite: false })));

  // фары
  for (const sx of [-.62, .62]) {
    const sp = new THREE.SpotLight(0xfff0d0, 26, 95, .48, .45, 1.4);
    sp.position.set(sx, .75, 2.1);
    const t = new THREE.Object3D(); t.position.set(sx * .6, .1, 32);
    scene.add(sp, t); sp.target = t; W.headlights.push({ light: sp, target: t, off: sx });
  }
  const brake = new THREE.PointLight(0xff2a1a, 0, 12, 2); scene.add(brake); W.brakeLight = brake;

  W.gates = new THREE.Group(); scene.add(W.gates);

  const rt = renderer.capabilities.isWebGL2 ? new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }) : undefined;
  const composer = rt ? new EffectComposer(renderer, rt) : new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
  composer.addPass(new RenderPass(scene, W.camera));
  W.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .52, .6, .82);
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
    W.orbit.pitch = THREE.MathUtils.clamp(W.orbit.pitch + (e.clientY - W.orbit.py) * .005, -.15, 1.3);
    W.orbit.px = e.clientX; W.orbit.py = e.clientY;
  });
  addEventListener('pointerup', () => W.orbit.drag = false);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('wheel', e => {
    if (S.settings.camera === 'orbit' || S.phase !== 'drive') W.orbit.dist = THREE.MathUtils.clamp(W.orbit.dist + Math.sign(e.deltaY) * 1.2, 3.5, 90);
    else W.chaseDist = THREE.MathUtils.clamp(W.chaseDist + Math.sign(e.deltaY) * .8, 4.5, 20);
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
  W.bloom.strength = q === 'high' ? .6 : .45;
  resize();
}
export function resize() {
  const w = innerWidth, h = innerHeight;
  W.camera.aspect = w / h; W.camera.updateProjectionMatrix();
  W.renderer.setSize(w, h); W.composer.setPixelRatio(W.renderer.getPixelRatio()); W.composer.setSize(w, h);
}

export function setEnvironment(env) {
  const fog = new THREE.Color(env.fog || '#0a1020');
  W.scene.fog.color.copy(fog); W.scene.fog.density = env.density ?? .0055;
  W.skyU.uTop.value.set(env.sky || '#0b1430');
  W.skyU.uHorizon.value.copy(fog).lerp(new THREE.Color(0x3a2450), .55);
  W.moon.intensity = env.moon ?? 1.05;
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
  return { root, box, size, center };
}
export function detachMap() {
  if (W.mapRoot) { W.scene.remove(W.mapRoot); W.mapRoot = null; }
  clearGates();
}

/* Ищем дорогу: луч снизу вверх ловит нижнюю поверхность (пол/асфальт), а не крышу. */
const rayDown = new THREE.Raycaster();
export function findGroundY(root, x, z, fallback = 0) {
  if (!root) return fallback;
  rayDown.set(new THREE.Vector3(x, -400, z), new THREE.Vector3(0, 1, 0));
  rayDown.far = 1200;
  let hits = rayDown.intersectObject(root, true);
  if (hits.length) return hits[0].point.y;
  rayDown.set(new THREE.Vector3(x, 800, z), new THREE.Vector3(0, -1, 0));
  hits = rayDown.intersectObject(root, true);
  return hits.length ? hits[0].point.y : fallback;
}
export function findClearSpawn(root, groundY, pref, size) {
  const cand = [];
  const base = new THREE.Vector3(pref[0], groundY, pref[2] ?? pref[1] ?? 0);
  cand.push(base.clone());
  for (let r = 8; r <= Math.min(90, size * .35); r += 10)
    for (let a = 0; a < 8; a++) cand.push(new THREE.Vector3(base.x + Math.cos(a / 8 * Math.PI * 2) * r, groundY, base.z + Math.sin(a / 8 * Math.PI * 2) * r));
  let best = base, bestScore = -1;
  const rc = new THREE.Raycaster(); rc.far = 26;
  for (const c of cand) {
    let min = 26;
    for (let a = 0; a < 8; a++) {
      const d = new THREE.Vector3(Math.cos(a / 8 * Math.PI * 2), 0, Math.sin(a / 8 * Math.PI * 2));
      rc.set(new THREE.Vector3(c.x, groundY + 1, c.z), d);
      const h = rc.intersectObject(root, true);
      if (h.length) min = Math.min(min, h[0].distance);
    }
    const score = min - c.distanceTo(base) * .05;
    if (score > bestScore) { bestScore = score; best = c; }
    if (min >= 24) break;
  }
  return best;
}

export function setGates(points, activeIndex) {
  clearGates();
  points.forEach((p, i) => {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, .22, 8, 40),
      new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: i === activeIndex ? 0xffb347 : 0x35e0ff, emissiveIntensity: i === activeIndex ? 3.4 : 1.1 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 3.4;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 16, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: i === activeIndex ? 0xffb347 : 0x35e0ff, transparent: true, opacity: i === activeIndex ? .12 : .05, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    beam.position.y = 8;
    g.add(ring, beam); g.position.set(p[0], p[1], p[2]);
    g.userData = { ring, beam, i };
    W.gates.add(g);
  });
}
export function clearGates() { while (W.gates.children.length) { const g = W.gates.children.pop(); g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); } }
export function highlightGate(idx) {
  W.gates.children.forEach((g, i) => {
    const on = i === idx, done = i < idx;
    g.userData.ring.material.emissive.setHex(done ? 0x3ddc84 : on ? 0xffb347 : 0x35e0ff);
    g.userData.ring.material.emissiveIntensity = on ? 3.4 : done ? .6 : 1.1;
    g.userData.beam.material.color.setHex(done ? 0x3ddc84 : on ? 0xffb347 : 0x35e0ff);
    g.userData.beam.material.opacity = on ? .12 : .04;
  });
}

export function updateCamera(dt, carObj, speed, forward) {
  const cam = W.camera;
  if (!carObj) {
    W.skyU.uTime.value += dt;
    const t = performance.now() * .00006;
    cam.position.set(Math.cos(t) * 26, 9 + Math.sin(t * 1.7) * 2, Math.sin(t) * 26);
    cam.lookAt(0, 3, 0);
    return;
  }
  const p = carObj.position;
  let desired, look;
  const mode = S.phase === 'drive' ? S.settings.camera : 'orbit';
  if (mode === 'hood') {
    desired = tmp.copy(p).addScaledVector(forward, .35).add(tmp2.set(0, 1.25, 0));
    look = tmp2.copy(p).addScaledVector(forward, 22).setY(p.y + 1.1);
  } else if (mode === 'chase') {
    const back = tmp.copy(forward).multiplyScalar(-(W.chaseDist + speed * .07));
    desired = tmp2.copy(p).add(back).add(new THREE.Vector3(0, 3.1 + speed * .012, 0));
    look = new THREE.Vector3().copy(p).addScaledVector(forward, 7).setY(p.y + 1.3);
  } else {
    const o = W.orbit;
    desired = tmp.set(p.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, p.y + 1.4 + Math.sin(o.pitch) * o.dist, p.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
    look = tmp2.copy(p).setY(p.y + 1.1);
  }
  const l = mode === 'hood' ? 22 : 7;
  W.camPos.x = THREE.MathUtils.damp(W.camPos.x, desired.x, l, dt);
  W.camPos.y = THREE.MathUtils.damp(W.camPos.y, desired.y, l, dt);
  W.camPos.z = THREE.MathUtils.damp(W.camPos.z, desired.z, l, dt);
  W.camLook.lerp(look, 1 - Math.exp(-9 * dt));
  W.shake *= Math.exp(-5 * dt);
  const s = W.shake * .35 + Math.min(speed / 260, .05);
  cam.position.set(W.camPos.x + (Math.random() - .5) * s, W.camPos.y + (Math.random() - .5) * s, W.camPos.z + (Math.random() - .5) * s);
  cam.lookAt(W.camLook);
  const targetFov = 62 + Math.min(speed * .32, 16);
  W.fov = THREE.MathUtils.damp(W.fov, targetFov, 4, dt);
  cam.fov = W.fov; cam.updateProjectionMatrix();

  // фары и стоп-сигнал следуют за машиной
  tmpQ.copy(carObj.quaternion);
  for (const h of W.headlights) {
    const off = new THREE.Vector3(h.off, .78, 2.0).applyQuaternion(tmpQ).add(p);
    h.light.position.copy(off);
    h.target.position.copy(new THREE.Vector3(h.off * .5, .1, 34).applyQuaternion(tmpQ).add(p));
  }
  W.brakeLight.position.copy(new THREE.Vector3(0, .8, -2.3).applyQuaternion(tmpQ).add(p));
  W.moon.target.position.copy(p);
  W.moon.position.copy(p).add(new THREE.Vector3(60, 90, 40));
  W.skyU.uTime.value += dt;
}
export function addShake(v) { W.shake = Math.min(1.4, W.shake + v); }
export function render() { W.composer.render(); }
