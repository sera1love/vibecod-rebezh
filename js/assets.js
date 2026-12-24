import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { S } from './state.js';
import { carById, mapById, tuneFor, mapData } from './config.js';

const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
let gltfLoader = null, texLoader = new THREE.TextureLoader();
const cache = new Map();     // key -> {scene, animations, meta}
const blobs = new Map();     // key -> {url, name}
let db = null;

export function initAssets(renderer) {
  gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(draco);
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  try {
    const ktx = new KTX2Loader().setTranscoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/basis/').detectSupport(renderer);
    gltfLoader.setKTX2Loader(ktx);
  } catch (e) { /* KTX2 не обязателен */ }
  texLoader.setCrossOrigin('anonymous');
}

const key = (kind, id) => kind + ':' + id;
export const assetKey = key;

function rec(kind, id, state, url, message = '') {
  S.assets[key(kind, id)] = { state, url, message, kind, id };
}
export const statusOf = (kind, id) => S.assets[key(kind, id)] || { state: 'unknown', url: '', message: 'не проверено' };

/* ---------- IndexedDB: брошенные файлы переживают перезагрузку ---------- */
function idb() {
  return new Promise(res => {
    if (db) return res(db);
    try {
      const rq = indexedDB.open('asphalt88', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('files', { keyPath: 'k' });
      rq.onsuccess = () => { db = rq.result; res(db); };
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
async function idbPut(k, name, buffer) {
  const d = await idb(); if (!d || !buffer) return;
  try { d.transaction('files', 'readwrite').objectStore('files').put({ k, name, buffer }); } catch (e) {}
}
async function idbGet(k) {
  const d = await idb(); if (!d) return null;
  return new Promise(res => { try { const rq = d.transaction('files').objectStore('files').get(k); rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null); } catch (e) { res(null); } });
}
async function idbDel(k) { const d = await idb(); if (!d) return; try { d.transaction('files', 'readwrite').objectStore('files').delete(k); } catch (e) {} }

/* ---------- проверка наличия ---------- */
export async function probeAll() {
  const jobs = [];
  for (const c of S.cars) jobs.push(probe('car', c.id, c.file));
  for (const m of S.maps) jobs.push(probe('map', m.id, m.file));
  await Promise.all(jobs);
  for (const c of S.cars) {
    if (c.paintTex) {
      try { const r = await fetch(c.paintTex, { method: 'HEAD' }); rec('tex', c.id, r.ok ? 'ok' : 'missing', c.paintTex, r.ok ? '' : 'текстура покраски не найдена — используется цвет'); }
      catch (e) { rec('tex', c.id, 'missing', c.paintTex, 'текстура недоступна'); }
    }
  }
}
async function probe(kind, id, url) {
  const saved = await idbGet(key(kind, id));
  if (saved) { rec(kind, id, 'ok', saved.name, 'файл из памяти браузера'); blobs.set(key(kind, id), { url: URL.createObjectURL(new Blob([saved.buffer])), name: saved.name, buffer: saved.buffer }); return; }
  if (!url) { rec(kind, id, 'missing', '(путь не задан)', 'в конфиге нет пути к файлу'); return; }
  try {
    const r = await fetch(url, { method: 'HEAD' });
    if (r.ok) rec(kind, id, 'ok', url, '');
    else rec(kind, id, 'missing', url, `HTTP ${r.status} — файла нет по этому пути`);
  } catch (e) {
    rec(kind, id, 'missing', url, location.protocol === 'file:' ? 'файл открыт без сервера — запусти через сервер или GitHub Pages, либо перетащи .glb' : 'файл недоступен (сеть или CORS)');
  }
}

/* ---------- загрузка ---------- */
async function parseBuffer(buffer, name) {
  const manager = new THREE.LoadingManager();
  const l = new GLTFLoader(manager);
  l.setDRACOLoader(draco); l.setMeshoptDecoder(MeshoptDecoder);
  return new Promise((res, rej) => l.parse(buffer, '', res, rej));
}
async function loadGLTF(kind, id) {
  const k = key(kind, id);
  if (cache.has(k)) return cache.get(k);
  const cfg = kind === 'car' ? carById(id) : mapById(id);
  if (!cfg) throw new Error(`В конфиге нет ${kind === 'car' ? 'машины' : 'карты'} «${id}»`);
  const blob = blobs.get(k);
  let gltf;
  if (blob?.buffer) gltf = await parseBuffer(blob.buffer, blob.name);
  else if (blob?.url) gltf = await gltfLoader.loadAsync(blob.url);
  else {
    const st = statusOf(kind, id);
    if (st.state !== 'ok') throw new Error(`Нет файла ${kind === 'car' ? 'машины' : 'карты'} «${cfg.name}»\nОжидался путь: ${cfg.file}\n${st.message}`);
    gltf = await gltfLoader.loadAsync(cfg.file);
  }
  const scene = gltf.scene || gltf.scenes[0];
  scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  const meta = kind === 'car' ? analyzeCar(scene) : {};
  const entry = { scene, animations: gltf.animations || [], meta, name: blob?.name || cfg.file };
  cache.set(k, entry);
  return entry;
}
export const loadCar = id => loadGLTF('car', id);
export const loadMap = id => loadGLTF('map', id);
export const cachedCar = id => cache.get(key('car', id)) || null;
export const loadedCarIds = () => S.cars.filter(c => cache.has(key('car', c.id))).map(c => c.id);

export function cloneScene(entry) { return SkeletonUtils.clone(entry.scene); }

/* ---------- разбор машины: колёса и направление ---------- */
export function analyzeCar(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const cands = [];
  root.traverse(o => { if (/wheel|tyre|tire|колесо|koleso/i.test(o.name)) cands.push(o); });
  const tops = cands.filter(n => !cands.some(o => o !== n && isAncestor(o, n)));
  const p = new THREE.Vector3();
  const info = tops.map(n => { n.getWorldPosition(p); return { node: n, pos: p.clone(), name: n.name.toLowerCase() }; });
  const wheels = { fl: null, fr: null, rl: null, rr: null };
  let forwardAngle = null;
  const hinted = info.filter(i => /(fl|fr|rl|rr|front|rear|back|left|right|_f|_r)/.test(i.name));
  if (hinted.length >= 4) {
    for (const i of hinted) {
      const front = /f|front/.test(i.name.replace(/wheel|tyre|tire/g, ''));
      const left = /l|left/.test(i.name.replace(/wheel|tyre|tire/g, ''));
      const k = (front ? 'f' : 'r') + (left ? 'l' : 'r');
      if (!wheels[k]) wheels[k] = i.node;
    }
    const f = avgPos([wheels.fl, wheels.fr]), r = avgPos([wheels.rl, wheels.rr]);
    if (f && r) { const d = f.sub(r); if (d.lengthSq() > 1e-6) forwardAngle = Math.atan2(d.x, d.z); }
  } else if (info.length >= 4) {
    const sorted = info.slice().sort((a, b) => (Math.abs(b.pos.x) + Math.abs(b.pos.z)) - (Math.abs(a.pos.x) + Math.abs(a.pos.z))).slice(0, 4);
    const zs = sorted.map(s => s.pos.z), xs = sorted.map(s => s.pos.x);
    const zMid = (Math.max(...zs) + Math.min(...zs)) / 2, xMid = (Math.max(...xs) + Math.min(...xs)) / 2;
    for (const s of sorted) {
      const k = (s.pos.z > zMid ? 'f' : 'r') + (s.pos.x < xMid ? 'l' : 'r');
      if (!wheels[k]) wheels[k] = s.node;
    }
  }
  const hasWheels = !!(wheels.fl && wheels.fr && wheels.rl && wheels.rr);
  if (forwardAngle == null) forwardAngle = size.x > size.z ? Math.PI / 2 : 0;
  const paintMeshes = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    const mn = (o.material?.name || '') + ' ' + o.name;
    if (/body|paint|кузов|carpaint|car_paint|shell/i.test(mn)) paintMeshes.push(o);
  });
  return { size, wheels: hasWheels ? wheels : null, forwardAngle, paintMeshes, wheelNames: tops.map(t => t.name) };
}
function isAncestor(a, b) { let p = b.parent; while (p) { if (p === a) return true; p = p.parent; } return false; }
function avgPos(nodes) {
  const v = new THREE.Vector3(); let n = 0;
  for (const x of nodes) { if (!x) continue; const p = new THREE.Vector3(); x.getWorldPosition(p); v.add(p); n++; }
  return n ? v.multiplyScalar(1 / n) : null;
}

/* ---------- покраска ---------- */
export async function applyPaint(root, meta, tune) {
  const targets = meta?.paintMeshes?.length ? meta.paintMeshes : [];
  if (!targets.length) return { applied: 0 };
  let tex = null;
  if (tune.paintTex) { try { tex = await texLoader.loadAsync(tune.paintTex); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; } catch (e) { tex = null; } }
  for (const m of targets) {
    if (Array.isArray(m.material)) continue;
    const mat = m.material.clone();
    mat.color = new THREE.Color(tune.paint || '#c81e3c');
    if (tex) mat.map = tex;
    mat.metalness = Math.max(mat.metalness ?? .6, .65);
    mat.roughness = Math.min(mat.roughness ?? .35, .3);
    mat.envMapIntensity = 1.2;
    m.material = mat;
  }
  return { applied: targets.length, tex: !!tex };
}
export async function loadTextureFile(file) {
  const url = URL.createObjectURL(file);
  const t = await texLoader.loadAsync(url);
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = false;
  return t;
}

/* ---------- приём файлов ---------- */
export async function acceptFiles(files, kind, id) {
  const list = [...files];
  const glb = list.find(f => /\.glb$/i.test(f.name));
  const gltf = list.find(f => /\.gltf$/i.test(f.name));
  const img = list.find(f => /\.(png|jpe?g|webp)$/i.test(f.name));
  if (!glb && !gltf && img && kind === 'car') {
    const tex = await loadTextureFile(img);
    const entry = cache.get(key('car', id));
    if (entry) { for (const m of entry.meta.paintMeshes || []) { if (!Array.isArray(m.material)) { m.material = m.material.clone(); m.material.map = tex; m.material.needsUpdate = true; } } }
    setTuneTexture(id, img.name);
    return { ok: true, msg: `Покраска «${img.name}» применена (сессия)` };
  }
  const entryFile = glb || gltf;
  if (!entryFile) return { ok: false, msg: 'Нужен .glb или .gltf (или картинка для покраски машины)' };
  const map = {}, urls = [];
  for (const f of list) { if (f === entryFile) continue; const u = URL.createObjectURL(f); urls.push(u); map[f.name.toLowerCase()] = u; }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(u => map[decodeURIComponent(u.split('/').pop().split('?')[0]).toLowerCase()] || u);
  const l = new GLTFLoader(manager); l.setDRACOLoader(draco); l.setMeshoptDecoder(MeshoptDecoder);
  const buffer = await entryFile.arrayBuffer();
  const data = /\.glb$/i.test(entryFile.name) ? buffer : new TextDecoder().decode(buffer);
  const g = await new Promise((res, rej) => l.parse(data, '', res, rej));
  const scene = g.scene || g.scenes[0];
  scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  const k = key(kind, id);
  const meta = kind === 'car' ? analyzeCar(scene) : {};
  cache.set(k, { scene, animations: g.animations || [], meta, name: entryFile.name });
  const single = !!glb && list.length === 1;
  blobs.set(k, { url: URL.createObjectURL(new Blob([buffer])), name: entryFile.name, buffer: single ? buffer : null });
  rec(kind, id, 'ok', entryFile.name, single ? 'загружено вручную, сохранено в браузере' : 'загружено вручную (многофайловая модель — до перезагрузки)');
  if (single) await idbPut(k, entryFile.name, buffer);
  setTimeout(() => urls.forEach(URL.revokeObjectURL), 100);
  return { ok: true, msg: `${kind === 'car' ? 'Машина' : 'Карта'} «${entryFile.name}» загружена` };
}
function setTuneTexture(id, name) { S.assets[key('tex', id)] = { state: 'ok', url: name, message: 'покраска из файла', kind: 'tex', id }; }

export async function forgetAsset(kind, id) {
  const k = key(kind, id);
  cache.delete(k); const b = blobs.get(k); if (b?.url) URL.revokeObjectURL(b.url); blobs.delete(k);
  await idbDel(k);
  const cfg = kind === 'car' ? carById(id) : mapById(id);
  await probe(kind, id, cfg?.file);
}

export function missingReport(carId, mapId) {
  const out = [];
  const c = carById(carId), m = mapById(mapId);
  if (!c) out.push('Машина не выбрана');
  else if (statusOf('car', carId).state !== 'ok') out.push(`Нет модели машины «${c.name}» → ${c.file}`);
  if (!m) out.push('Карта не выбрана');
  else if (statusOf('map', mapId).state !== 'ok') out.push(`Нет модели карты «${m.name}» → ${m.file}`);
  return out;
}
export function readyCount() {
  const cars = S.cars.filter(c => statusOf('car', c.id).state === 'ok').length;
  const maps = S.maps.filter(m => statusOf('map', m.id).state === 'ok').length;
  return { cars, maps, missing: S.cars.length + S.maps.length - cars - maps };
}
export { tuneFor, mapData };
