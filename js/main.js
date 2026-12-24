import * as THREE from 'three';
import { S, bus, saveLocal, local } from './state.js';
import { loadConfig, carById, mapById, tuneFor, setTune, mapData, patchMap, bestFor, setBest } from './config.js';
import * as A from './assets.js';
import * as WLD from './world.js';
import * as PH from './physics.js';
import * as TRF from './traffic.js';
import * as AUD from './audio.js';
import { initInput, sample, clearInput, CTRL } from './input.js';
import * as ED from './editor.js';
import * as UI from './ui.js';
import { initRadio, addFilesAsTracks, togglePanel as toggleRadio, openPanel as openRadio } from './radio.js';
import * as TEX from './textures.js';

const W = WLD.W;

/* Слой совместимости: если на сервере остался старый physics.js, дочиняем недостающее,
   чтобы игра не падала, а честно работала в совместимом режиме. */
const LEGACY_PHYSICS = !PH.diag;
PH.diag = PH.diag || { grounded: 0, contact: false, fwdSpeed: 0, latSpeed: 0 };
PH.sign = PH.sign || { engine: 1, gain: 1, steer: 1 };
PH.flipEngineSign = PH.flipEngineSign || function () { PH.sign.engine *= -1; return PH.sign.engine; };
if (PH.calibOk === undefined) PH.calibOk = true;

let carRoot = null, carInner = null, carMeta = null, wheelBase = null, carEntry = null, carLen = 4.4;
let checkpoints = [], mapInfo = null, tune = null;
let last = performance.now(), hintTimer = 0, autoOffsetDone = false, stuckTimer = 0;
let verified = false, tractionT = 0, flips = 0;
const carDiag = { size: new THREE.Vector3(), meshes: 0, ok: false };
const fwd = new THREE.Vector3(), tmp = new THREE.Vector3(), tmpB = new THREE.Box3(), tmpV = new THREE.Vector3(), tmpC = new THREE.Vector3();
const smoke = { geo: null, pos: null, life: null, vel: null, n: 320, head: 0 };
const skid = { mesh: null, i: 0, max: 420 };
const dummy = new THREE.Object3D();

function fatal(e) {
  console.error(e);
  document.getElementById('boot').hidden = true;
  document.getElementById('fatal').hidden = false;
  document.getElementById('fatalMsg').textContent = String(e?.message || e);
}
const bootMsg = t => { const el = document.getElementById('bootMsg'); if (el) el.textContent = t; };

(async function boot() {
  try {
    bootMsg('ядро рендера…');
    WLD.initWorld(document.getElementById('gl'));
    A.initAssets(W.renderer);
    bootMsg('физика подвески…');
    PH.initPhysics();
    bootMsg('конфигурация…');
    await loadConfig();
    bootMsg('проверка файлов моделей…');
    await A.probeAll();
    initEffects();
    UI.initUI(handlers);
    initInput(handlers);
    initRadio();
    TEX.initTextures({ onOpen: () => { if (S.phase === 'drive') handlers.pause(); } });
    initSoundPanel();
    bindExtraKeys();
    WLD.mountViewControls({
      respawn: () => respawn(),
      setSpawn: () => handlers.spawn(),
      lift: () => liftToRoad(),
      center: () => toMapCenter(),
      ground: y => { PH.moveGround(y); S.groundY = y; patchMap(S.mapId, { groundY: y }); updateViewInfo(); },
      scalePreview: s => previewScale(s),
      scale: s => applyScale(s),
      traffic: n => handlers.traffic(n),
      quality: q => handlers.quality(q),
      camera: c => handlers.camera(c),
      mute: () => handlers.mute()
    });
    UI.syncSettingsUI();
    UI.renderGarage();
    UI.phase('garage');
    WLD.setEnvironment(mapData(S.mapId).env);
    document.getElementById('boot').hidden = true;
    if (location.protocol === 'file:') UI.toast('Файл открыт без сервера: модели по путям не грузятся. Перетащи .glb на карточку или запусти через сервер / GitHub Pages.', 'warn');
    requestAnimationFrame(loop);
  } catch (e) { fatal(e); }
})();

/* ---------- эффекты ---------- */
function initEffects() {
  const n = smoke.n;
  smoke.pos = new Float32Array(n * 3); smoke.life = new Float32Array(n); smoke.vel = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) smoke.pos[i * 3 + 1] = -9999;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(smoke.pos, 3).setUsage(THREE.DynamicDrawUsage));
  smoke.geo = g;
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: .85, color: 0xbfc8dd, transparent: true, opacity: .3, depthWrite: false }));
  pts.frustumCulled = false; W.scene.add(pts);

  skid.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(.28, .7),
    new THREE.MeshBasicMaterial({ color: 0x0a0a0c, transparent: true, opacity: .55, depthWrite: false }), skid.max);
  skid.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  skid.mesh.frustumCulled = false;
  const m = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < skid.max; i++) skid.mesh.setMatrixAt(i, m);
  W.scene.add(skid.mesh);
}
function emitSmoke(p, amount) {
  for (let k = 0; k < amount; k++) {
    const i = smoke.head; smoke.head = (smoke.head + 1) % smoke.n;
    smoke.pos[i * 3] = p.x + (Math.random() - .5) * .4;
    smoke.pos[i * 3 + 1] = p.y + .1;
    smoke.pos[i * 3 + 2] = p.z + (Math.random() - .5) * .4;
    smoke.vel[i * 3] = (Math.random() - .5) * 1.6;
    smoke.vel[i * 3 + 1] = .8 + Math.random();
    smoke.vel[i * 3 + 2] = (Math.random() - .5) * 1.6;
    smoke.life[i] = 1.1;
  }
}
function updateSmoke(dt) {
  for (let i = 0; i < smoke.n; i++) {
    if (smoke.life[i] <= 0) continue;
    smoke.life[i] -= dt;
    if (smoke.life[i] <= 0) { smoke.pos[i * 3 + 1] = -9999; continue; }
    smoke.pos[i * 3] += smoke.vel[i * 3] * dt;
    smoke.pos[i * 3 + 1] += smoke.vel[i * 3 + 1] * dt;
    smoke.pos[i * 3 + 2] += smoke.vel[i * 3 + 2] * dt;
    smoke.vel[i * 3 + 1] *= .985;
  }
  smoke.geo.attributes.position.needsUpdate = true;
}
function addSkid(p, yaw) {
  dummy.position.set(p.x, p.y + .02, p.z);
  dummy.rotation.set(-Math.PI / 2, 0, -yaw);
  dummy.scale.setScalar(1); dummy.updateMatrix();
  skid.mesh.setMatrixAt(skid.i, dummy.matrix);
  skid.i = (skid.i + 1) % skid.max;
  skid.mesh.instanceMatrix.needsUpdate = true;
}
function clearEffects() {
  for (let i = 0; i < smoke.n; i++) { smoke.life[i] = 0; smoke.pos[i * 3 + 1] = -9999; }
  smoke.geo.attributes.position.needsUpdate = true;
  const m = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < skid.max; i++) skid.mesh.setMatrixAt(i, m);
  skid.mesh.instanceMatrix.needsUpdate = true; skid.i = 0;
}

/* ---------- панель звуков ---------- */
let renderSounds = () => {};
function initSoundPanel() {
  const scrim = document.createElement('div'); scrim.className = 'pscrim'; scrim.id = 'sndScrim';
  const panel = document.createElement('aside'); panel.className = 'side-panel'; panel.id = 'sndPanel';
  panel.innerHTML = `
    <div class="phead"><h3>ЗВУКИ</h3><button class="xbtn" id="sndClose"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 5l14 14M19 5 5 19"/></svg></button></div>
    <p class="note">По умолчанию всё синтезируется в браузере. Положи свой файл — и событие зазвучит им. Перетащи аудио на строку или нажми «ФАЙЛ». Кнопка ► проигрывает звук для проверки.</p>
    <div id="sndList"></div>
    <div class="acc open"><button>ЗВУК ДВИГАТЕЛЯ ИЗ ФАЙЛА <i>+</i></button><div class="body">
      Ровный луп двигателя (<code>.wav</code>/<code>.ogg</code>, 1–3 сек) положи как <code>assets/audio/engine.wav</code>.
      Игра зациклит его и меняет скорость от оборотов. Диапазон — <code>data/sounds.json → engineSample</code>.
    </div></div>
    <p class="note">Клаксон — <b>H</b>. Визг шин заменяется лупом <code>skid</code>.</p>`;
  document.body.append(scrim, panel);
  const style = document.createElement('style');
  style.textContent = 'body.snd-open #sndScrim{opacity:1;pointer-events:auto}body.snd-open #sndPanel{transform:none}';
  document.head.appendChild(style);
  const close = () => document.body.classList.remove('snd-open');
  scrim.addEventListener('click', close);
  panel.querySelector('#sndClose').addEventListener('click', close);
  panel.querySelectorAll('.acc>button').forEach(b => b.addEventListener('click', () => b.parentElement.classList.toggle('open')));
  document.getElementById('btnSounds').addEventListener('click', () => {
    AUD.unlock(); UI.closeDiag();
    document.body.classList.remove('radio-open', 'tex-open');
    document.body.classList.add('snd-open');
    renderSounds();
  });
  renderSounds = () => {
    const box = panel.querySelector('#sndList'); box.innerHTML = '';
    for (const r of AUD.sampleReport()) {
      const row = document.createElement('div');
      row.className = 'sndrow ' + (r.state === 'file' ? 'file' : 'synth');
      row.innerHTML = `<div><div class="sn">${r.label || r.name}</div><div class="sp">${r.url || 'синтез в браузере'}</div>
        <div class="ss">${r.state === 'file' ? '✓ свой файл' + (r.message ? ' · ' + r.message : '') : '⚙ синтез' + (r.message ? ' · ' + r.message : '')}</div></div>
        <button class="prev">►</button><label>ФАЙЛ<input type="file" hidden accept="audio/*"></label>`;
      row.querySelector('.prev').addEventListener('click', () => { AUD.unlock(); if (!AUD.sfx.preview(r.name)) UI.toast('Для этого звука пока нет файла — играет синтез', 'warn'); });
      row.querySelector('input').addEventListener('change', async e => {
        if (!e.target.files[0]) return;
        const res = await AUD.setSoundFile(r.name, e.target.files[0]);
        UI.toast(res.msg, res.ok ? 'ok' : 'err'); renderSounds(); e.target.value = '';
      });
      box.appendChild(row);
    }
  };
  bus.on('sounds-ready', () => { if (document.body.classList.contains('snd-open')) renderSounds(); });
}

function bindExtraKeys() {
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'KeyH' && S.phase === 'drive') { e.preventDefault(); AUD.unlock(); AUD.sfx.horn(); }
    if (e.code === 'KeyF' && (S.phase === 'drive' || S.phase === 'pause')) { e.preventDefault(); liftToRoad(); }
  });
  document.getElementById('btnRadio').addEventListener('click', () => { AUD.unlock(); toggleRadio(); });
  document.getElementById('btnTex').addEventListener('click', () => { AUD.unlock(); TEX.togglePanel(); });
}

/* ---------- обработчики ---------- */
const handlers = {
  unlock: () => AUD.unlock(),
  start: () => startDrive(),
  pause: () => {
    if (S.phase === 'drive') { UI.phase('pause'); clearInput(); AUD.engineUpdate(900, 0, 0, false); AUD.screechUpdate(0, false); }
    else if (S.phase === 'pause') UI.phase('drive');
  },
  respawn: () => respawn(),
  garage: () => toGarage(),
  restartLap: () => { respawn(); startLap(); UI.phase('drive'); },
  mute: () => { AUD.unlock(); AUD.setMuted(!S.settings.muted); saveLocal('settings', S.settings); UI.renderSound(); WLD.syncViewInputs(); },
  volume: v => { AUD.setVolume(v); saveLocal('settings', S.settings); },
  camera: c => { S.settings.camera = c; saveLocal('settings', S.settings); UI.syncSettingsUI(); WLD.syncViewInputs(); },
  quality: q => { WLD.setQuality(q); saveLocal('settings', S.settings); UI.syncSettingsUI(); WLD.syncViewInputs(); },
  damageToggle: () => { S.settings.damage = !S.settings.damage; saveLocal('settings', S.settings); UI.syncSettingsUI(); },
  traffic: n => {
    AUD.unlock();
    if (n === 0) { TRF.clearTraffic(); UI.toast('Трафик убран', 'ok'); UI.setHudInfo(); return; }
    const r = TRF.addTraffic(n);
    UI.toast(r.msg, r.ok ? 'ok' : 'err');
    if (!r.ok) AUD.sfx.error();
    UI.setHudInfo();
  },
  selectCar: id => {
    AUD.unlock(); AUD.sfx.click();
    const st = A.statusOf('car', id);
    if (st.state !== 'ok') {
      const c = carById(id);
      UI.flashCard('car', id); AUD.sfx.error();
      UI.toast(`Нет модели машины «${c.name}». Ожидался файл: ${c.file}. ${st.message}`, 'err');
      UI.renderAssets(); UI.openDiag(); return;
    }
    S.carId = id; saveLocal('carId', id); UI.renderGarage();
  },
  selectMap: id => {
    AUD.unlock(); AUD.sfx.click();
    const st = A.statusOf('map', id);
    if (st.state !== 'ok') {
      const m = mapById(id);
      UI.flashCard('map', id); AUD.sfx.error();
      UI.toast(`Нет модели карты «${m.name}». Ожидался файл: ${m.file}. ${st.message}`, 'err');
      UI.renderAssets(); UI.openDiag(); return;
    }
    S.mapId = id; saveLocal('mapId', id); WLD.setEnvironment(mapData(id).env); UI.renderGarage();
  },
  drop: async (files, kind, id) => {
    const arr = [...files];
    const audio = arr.filter(f => /^audio\//.test(f.type) || /\.(mp3|ogg|wav|m4a|flac|opus|aac)$/i.test(f.name));
    if (audio.length) {
      const r = await addFilesAsTracks(audio);
      UI.toast(r.msg, r.ok ? 'ok' : 'err');
      if (r.ok) { AUD.sfx.save(); openRadio(); }
      return;
    }
    const texTarget = TEX.dropTarget();
    const imgs = arr.filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name));
    if (texTarget && imgs.length) {
      const r = await TEX.applyImageToRow(texTarget, imgs[0]);
      UI.toast(r.msg, r.ok ? 'ok' : 'err'); if (r.ok) AUD.sfx.save();
      return;
    }
    try {
      const r = await A.acceptFiles(arr, kind, id);
      UI.toast(r.msg, r.ok ? 'ok' : 'err');
      if (r.ok) {
        AUD.sfx.save();
        if (kind === 'car') { saveLocal('fit_' + id, false); if (id === S.carId && carRoot) rebuildCarModel(); }
      }
    } catch (e) { console.error(e); UI.toast('Не удалось разобрать файл: ' + (e.message || e), 'err'); }
    UI.renderGarage(); UI.renderAssets();
  },
  tuneChanged: rebuild => {
    if (!carRoot) return;
    tune = tuneFor(S.carId);
    applyCarTransform();
    if (rebuild && PH.chassis) {
      const p = PH.chassis.position, q = PH.chassis.quaternion;
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ');
      PH.createVehicle(tune, { pos: [p.x, p.y, p.z], yaw: e.y });
    }
    A.applyPaint(carInner, carMeta, tune);
    TEX.attachCar(carInner, S.carId);
    verified = false;
    updateViewInfo();
  },
  mapChanged: () => { if (S.phase === 'garage') { WLD.setEnvironment(mapData(S.mapId).env); UI.renderGarage(); } },
  recStop: () => {
    const r = ED.stopRecording(true);
    UI.toast(r.msg, r.ok ? 'ok' : 'err');
    if (r.ok) {
      TRF.buildCurves(S.mapId);
      if (r.kind === 'lap') { checkpoints = mapData(S.mapId).checkpoints; WLD.setGates(checkpoints, 0); }
      UI.renderGarage();
    }
  },
  recCancel: () => { ED.cancelRecording(); UI.toast('Запись отменена'); },
  route: () => {
    if (S.phase !== 'drive' && S.phase !== 'pause') return;
    if (ED.REC.mode === 'route') handlers.recStop();
    else { ED.startRecording('route'); UI.toast('Запись маршрута: едь по дорогам, потом снова L', 'ok'); }
  },
  lap: () => {
    if (S.phase !== 'drive' && S.phase !== 'pause') return;
    if (ED.REC.mode === 'lap') handlers.recStop();
    else { ED.startRecording('lap'); UI.toast('Запись круга: проезжай трассу, потом снова K', 'ok'); }
  },
  ground: () => {
    if (!carRoot) return;
    const r = ED.alignGround();
    WLD.setGroundY(S.groundY);
    UI.toast(r.msg, 'ok'); updateViewInfo();
  },
  spawn: () => { if (carRoot) UI.toast(ED.setSpawnHere(carRoot.position, ED.currentYaw()).msg, 'ok'); }
};

/* ---------- авто-подгонка машины ---------- */
function fitCarModel() {
  const car = carById(S.carId);
  const size = carMeta?.size;
  if (!size) { tune = tuneFor(S.carId); return; }
  const length = Math.max(size.x, size.z), width = Math.min(size.x, size.z);
  if (!(length > .001)) { tune = tuneFor(S.carId); return; }
  const explicit = Object.assign({}, car?.tune || {}, local('tune_' + S.carId, {}));
  const TARGET = 4.4, fit = {};
  if (!('scale' in explicit)) fit.scale = (length >= 2.8 && length <= 7.2) ? 1 : +(TARGET / length).toFixed(4);
  const sc = fit.scale ?? explicit.scale ?? 1;
  const L = length * sc, Wd = width * sc;
  if (!('wheelbase' in explicit)) fit.wheelbase = +(L * .58).toFixed(2);
  if (!('track' in explicit)) fit.track = +Math.max(1.0, Wd * .82).toFixed(2);
  if (!('wheelRadius' in explicit)) fit.wheelRadius = +Math.max(.24, L * .076).toFixed(3);
  if (Object.keys(fit).length && !local('fit_' + S.carId, false)) {
    for (const k in fit) setTune(S.carId, k, fit[k]);
    saveLocal('fit_' + S.carId, true);
    UI.toast(`Модель подогнана: длина ${L.toFixed(2)} м, база ${(L * .58).toFixed(2)} м`, 'ok');
  }
  tune = tuneFor(S.carId);
  carLen = L;
}

/* ---------- самопроверка видимости машины ---------- */
function verifyCar() {
  if (!carRoot || verified) return;
  carRoot.updateMatrixWorld(true);
  tmpB.setFromObject(carRoot);
  if (tmpB.isEmpty()) { carDiag.ok = false; updateViewInfo(); return; }
  tmpB.getSize(carDiag.size);
  tmpB.getCenter(tmpC);
  let meshes = 0;
  carRoot.traverse(o => { if (o.isMesh) { o.visible = true; meshes++; } });
  carDiag.meshes = meshes;
  if (carDiag.size.length() < .3 || meshes === 0) {
    carDiag.ok = false;
    UI.toast(`Модель «${carById(S.carId).name}» не содержит видимой геометрии (${meshes} мешей). Проверь файл или выбери другую машину.`, 'err');
    updateViewInfo();
    return;
  }
  tmpV.copy(tmpC).sub(carRoot.position); tmpV.y = 0;
  if (tmpV.length() > 2.0) {
    carInner.position.x -= tmpV.x;
    carInner.position.z -= tmpV.z;
    UI.toast(`Кузов был смещён от центра модели на ${tmpV.length().toFixed(1)} м — выровнял автоматически.`, 'warn');
  }
  carInner.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  carDiag.ok = true; verified = true;
  updateViewInfo();
}

/* ---------- заезд ---------- */
async function startDrive() {
  AUD.unlock();
  const miss = A.missingReport(S.carId, S.mapId);
  if (miss.length) { UI.toast(miss.join(' | '), 'err'); UI.renderAssets(); UI.openDiag(); AUD.sfx.error(); return; }
  document.getElementById('boot').hidden = false;
  bootMsg('загрузка моделей…');
  try {
    const mapCfg = mapData(S.mapId);
    const mapEntry = await A.loadMap(S.mapId);
    carEntry = await A.loadCar(S.carId);
    carMeta = carEntry.meta;
    fitCarModel();

    mapInfo = WLD.attachMap(A.cloneScene(mapEntry), mapCfg);
    WLD.setEnvironment(mapCfg.env);

    bootMsg('поиск дороги внутри города…');
    await new Promise(r => setTimeout(r, 0));
    const found = WLD.findSpawnAndGround(mapInfo.root, mapCfg);
    const gy = found.groundY;
    S.groundY = gy; WLD.setGroundY(gy);
    S.spawn = { pos: found.spawn.pos, yaw: found.spawn.yaw };

    bootMsg('строю план города для миникарты…');
    await WLD.bakeMinimap(mapInfo.root, p => bootMsg(`план города… ${Math.round(p * 100)}%`));

    TEX.attachMap(mapInfo.root, S.mapId);
    PH.buildStatic(mapInfo.root, mapCfg, gy);
    PH.createVehicle(tune, S.spawn);
    buildCarModel();
    autoOffsetDone = false; stuckTimer = 0; verified = false; tractionT = 0; flips = 0;

    TRF.clearTraffic(); TRF.buildCurves(S.mapId);
    checkpoints = mapCfg.checkpoints || [];
    WLD.setGates(checkpoints, 0);

    S.telemetry.damage = 0; S.run.time = 0; S.run.cp = 0; S.run.total = checkpoints.length;
    S.run.best = bestFor(S.mapId); S.run.active = false;
    clearEffects();
    hintTimer = 0; document.getElementById('hintBar').style.opacity = 1;
    WLD.snapCamera(S.spawn.pos, S.spawn.yaw);

    UI.setHudInfo(); UI.phase('drive'); UI.syncSettingsUI(); WLD.syncViewInputs(); updateViewInfo();
    if (S.mode === 'time') {
      if (checkpoints.length >= 3) startLap();
      else UI.toast('Для гонки нужен круг: проедь трассу и нажми K дважды. Пока — свободная езда.', 'warn');
    }
    if (PH.triSkipped) UI.toast(`Коллизии карты упрощены: ${PH.triSkipped} мешей вне лимита полигонов.`, 'warn');
    if (LEGACY_PHYSICS) UI.toast('physics.js на сервере устарел — включён совместимый режим. Замени js/physics.js на свежий для точной калибровки тяги.', 'warn');
    else if (!PH.calibOk) UI.toast('Калибровка тяги не удалась — включена авто-коррекция знака при первом газе.', 'warn');
    document.getElementById('boot').hidden = true;
    const st = WLD.mapStats();
    UI.toast(`Город ${st.dims[0].toFixed(0)}×${st.dims[2].toFixed(0)} м, дорога y=${gy.toFixed(1)}, просвет ${found.clearance.toFixed(0)} м`, 'ok');
  } catch (e) {
    console.error(e);
    document.getElementById('boot').hidden = true;
    UI.toast(String(e.message || e), 'err');
    UI.renderAssets(); UI.openDiag(); UI.phase('garage');
  }
}
function previewScale(s) {
  if (!W.mapRoot) return;
  W.mapRoot.scale.setScalar(s);
  W.mapRoot.updateMatrixWorld(true);
}
async function applyScale(s) {
  if (!W.mapRoot || !mapInfo) return;
  const info = WLD.setMapScale(s);
  if (!info) return;
  patchMap(S.mapId, { scale: s, autoScale: false, groundY: null });
  const cfg = mapData(S.mapId);
  const found = WLD.findSpawnAndGround(mapInfo.root, cfg);
  S.groundY = found.groundY; WLD.setGroundY(found.groundY);
  S.spawn = { pos: found.spawn.pos, yaw: found.spawn.yaw };
  PH.buildStatic(mapInfo.root, cfg, found.groundY);
  PH.resetVehicle(S.spawn);
  WLD.snapCamera(S.spawn.pos, S.spawn.yaw);
  TRF.clearTraffic(); TRF.buildCurves(S.mapId);
  UI.setHudInfo();
  await WLD.bakeMinimap(mapInfo.root);
  updateViewInfo();
  UI.toast(`Масштаб карты ×${s.toFixed(2)} · город ${WLD.mapStats().dims[0].toFixed(0)} м · спавн перенесён`, 'ok');
}
function buildCarModel() {
  if (carRoot) { W.scene.remove(carRoot); carRoot = null; }
  carRoot = new THREE.Group();
  carInner = new THREE.Group();
  const model = A.cloneScene(carEntry);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  carInner.add(model);
  carRoot.add(carInner);
  carRoot.visible = true; carInner.visible = true; model.visible = true;
  W.scene.add(carRoot);

  wheelBase = {};
  if (carMeta?.wheels) for (const k in carMeta.wheels) {
    const src = carMeta.wheels[k]; if (!src) continue;
    const n = model.getObjectByName(src.name);
    if (n) wheelBase[k] = { node: n, q: n.quaternion.clone(), p: n.position.clone() };
  }
  applyCarTransform();
  A.applyPaint(carInner, carMeta, tune);
  TEX.attachCar(carInner, S.carId);
  if (!Object.keys(wheelBase).length) UI.toast('Колёса не найдены по именам нодов — машина едет целиком. Ездить это не мешает.', 'warn');
}
function rebuildCarModel() {
  carEntry = A.cachedCar(S.carId);
  if (!carEntry) return;
  carMeta = carEntry.meta;
  fitCarModel();
  buildCarModel();
  verified = false;
  if (PH.chassis) PH.createVehicle(tune, { pos: [carRoot.position.x, carRoot.position.y, carRoot.position.z], yaw: ED.currentYaw() });
  updateViewInfo();
}
function applyCarTransform() {
  if (!carInner) return;
  carInner.rotation.y = -(carMeta?.forwardAngle ?? 0) + (tune.yaw || 0);
  carInner.scale.setScalar(tune.scale || 1);
  carInner.position.y = -PH.restHeight + (tune.yOffset || 0);
}
function updateViewInfo() {
  const r = WLD.roadInfo(), st = WLD.mapStats();
  const grounded = PH.diag?.grounded ?? S.telemetry.grounded ?? 0;
  const sign = PH.sign?.engine ?? 1;
  const sz = carDiag.ok ? `${carDiag.size.x.toFixed(1)}×${carDiag.size.y.toFixed(1)}×${carDiag.size.z.toFixed(1)}` : 'нет геометрии';
  WLD.setViewInfo(
    `КАРТА <b>${st.dims[0].toFixed(0)}×${st.dims[2].toFixed(0)}</b> м · ×${st.scale.toFixed(2)}${LEGACY_PHYSICS ? ' · <b style="color:#ffb347">LEGACY</b>' : ''}<br>` +
    `ДОРОГА y=<b>${S.groundY.toFixed(1)}</b> · просвет <b>${r.clearance.toFixed(0)}</b> м<br>` +
    `КУЗОВ <b>${sz}</b> м · мешей <b>${carDiag.meshes}</b><br>` +
    `КОЛЁСА <b>${grounded}/4</b> · тяга <b>${sign > 0 ? '+' : '−'}</b>${PH.calibOk ? '' : ' (авто)'}`);
}
function liftToRoad() {
  if (!carRoot || !PH.chassis) return;
  const y = WLD.surfaceUnder(carRoot.position.x, carRoot.position.z);
  if (y == null) { UI.toast('Под машиной нет геометрии — жми ЦЕНТР или двигай УРОВЕНЬ ПОЛА', 'warn'); return; }
  S.groundY = y; WLD.setGroundY(y); PH.moveGround(y);
  const pos = [carRoot.position.x, y + 1.3, carRoot.position.z], yaw = ED.currentYaw();
  PH.resetVehicle({ pos, yaw });
  WLD.snapCamera(pos, yaw);
  updateViewInfo();
  UI.toast(`Машина на поверхности: y=${y.toFixed(1)}`, 'ok');
}
function toMapCenter() {
  const c = WLD.mapCenterSpawn();
  if (!c) { UI.toast('Карта не загружена', 'err'); return; }
  S.groundY = c.groundY; WLD.setGroundY(c.groundY); PH.moveGround(c.groundY);
  S.spawn = { pos: c.pos, yaw: c.yaw };
  PH.resetVehicle(S.spawn);
  WLD.snapCamera(c.pos, c.yaw);
  updateViewInfo();
  UI.toast(`Перенос в центр города, y=${c.groundY.toFixed(1)}`, 'ok');
}
function startLap() {
  S.run.active = true; S.run.time = 0; S.run.cp = 0; S.run.total = checkpoints.length;
  WLD.highlightGate(0);
  UI.toast(`Круг пошёл: ${checkpoints.length} чекпоинтов`, 'ok');
}
function respawn() {
  if (!PH.chassis) return;
  PH.resetVehicle(S.spawn);
  WLD.snapCamera(S.spawn.pos, S.spawn.yaw);
  S.telemetry.damage = 0; stuckTimer = 0; tractionT = 0;
  if (S.run.active) { S.run.time += 3; UI.toast('Респавн: +3 секунды штрафа', 'warn'); }
  if (S.phase === 'crash' || S.phase === 'results') UI.phase('drive');
  clearInput();
}
function toGarage() {
  TRF.clearTraffic(); PH.destroyVehicle(); PH.clearStatic();
  WLD.detachMap(); TEX.detachTextures();
  if (carRoot) { W.scene.remove(carRoot); carRoot = null; }
  clearEffects(); ED.cancelRecording();
  S.run.active = false;
  UI.renderGarage(); UI.phase('garage');
}

bus.on('impact', force => {
  AUD.sfx.impact(force);
  WLD.addShake(Math.min(.9, force * .045));
  if (S.settings.damage && S.phase === 'drive') {
    S.telemetry.damage = Math.min(100, S.telemetry.damage + Math.max(0, force - 3.2) * 2.4);
    if (S.telemetry.damage >= 100) { AUD.sfx.crash(); UI.phase('crash'); clearInput(); }
  }
});

function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min((t - last) / 1000, .05); last = t;
  if (S.phase === 'drive') {
    const ctrl = sample(dt);
    PH.applyControls(ctrl, dt, tune);
    PH.step(dt);
    TRF.updateTraffic(dt, carRoot?.position);
    syncCar(dt);
    if (carRoot) ED.tickRecording(carRoot.position);
    if (S.run.active) { S.run.time += dt; checkCheckpoints(); }
    hintTimer += dt; if (hintTimer > 9) document.getElementById('hintBar').style.opacity = 0;
    AUD.engineUpdate(S.telemetry.rpm, ctrl.throttle, S.telemetry.speed, true);
    AUD.screechUpdate(S.telemetry.slip, S.telemetry.speed > 3);
  } else {
    AUD.engineUpdate(900, 0, 0, false);
    AUD.screechUpdate(0, false);
  }
  updateSmoke(dt);
  PH.forwardVector(fwd);
  WLD.updateCamera(dt, carRoot, S.telemetry.speed, fwd);
  if (carRoot) {
    UI.updateHUD();
    WLD.drawMini(carRoot.position, fwd, checkpoints, S.run.cp, TRF.trafficPositions(), TRF.curves);
    if (W.frame % 20 === 0) updateViewInfo();
  }
  WLD.render();
}
function syncCar(dt) {
  const st = PH.chassisState(); if (!st || !carRoot) return;
  carRoot.position.set(st.position.x, st.position.y, st.position.z);
  carRoot.quaternion.set(st.quaternion.x, st.quaternion.y, st.quaternion.z, st.quaternion.w);

  if (!verified && (S.telemetry.grounded >= 3 || performance.now() - last > 1500)) verifyCar();

  if (!autoOffsetDone && S.telemetry.grounded >= 3) {
    autoOffsetDone = true;
    const measured = PH.contactY - st.position.y;
    if (Math.abs(measured) > .05 && Math.abs(measured) < 3) { PH.restHeight = -measured; applyCarTransform(); }
  }

  /* Авто-коррекция знака тяги: газ есть, колёса на земле, а машина стоит — инвертируем. */
  if (CTRL.throttle > .5 && S.telemetry.grounded >= 2 && S.telemetry.speed < .6) {
    tractionT += dt;
    if (tractionT > 1.1 && flips < 2) {
      flips++; tractionT = 0;
      const s = PH.flipEngineSign();
      UI.toast(`Газ не тянул — инвертировал знак двигателя (${s > 0 ? '+' : '−'}, попытка ${flips}). Жми W ещё раз.`, 'warn');
    } else if (tractionT > 3 && flips >= 2) {
      tractionT = 0;
      UI.toast('Машина упирается в геометрию: нажми НА ДОРОГУ (F) или ЦЕНТР — спавн мог попасть в стену.', 'err');
    }
  } else tractionT = 0;

  const infos = PH.wheelTransforms();
  if (infos && wheelBase) {
    const axis = tune.wheelAxis || 'x';
    const axisVec = axis === 'z' ? new THREE.Vector3(0, 0, 1) : axis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    ['fl', 'fr', 'rl', 'rr'].forEach((k, i) => {
      const b = wheelBase[k]; if (!b || !infos[i]) return;
      const info = infos[i];
      const qs = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i < 2 ? (info.steering || 0) : 0);
      const qr = new THREE.Quaternion().setFromAxisAngle(axisVec, -(info.rotation || 0));
      b.node.quaternion.copy(b.q).multiply(qs).multiply(qr);
      b.node.position.copy(b.p);
      b.node.position.y += (info.suspensionLength ?? tune.suspension) - tune.suspension;
    });
  }
  const slip = S.telemetry.slip;
  if (slip > .28 && S.telemetry.speed > 4 && infos) {
    for (const i of [2, 3]) {
      const hp = infos[i].raycastResult?.hitPointWorld; if (!hp) continue;
      tmp.set(hp.x, hp.y, hp.z);
      emitSmoke(tmp, slip > .6 ? 2 : 1);
      if (Math.random() < .7) addSkid(tmp, Math.atan2(fwd.x, fwd.z));
    }
  }
  W.brakeLight.intensity = (CTRL.brake > .1 || S.telemetry.reverse) ? 90 : 0;

  if (carRoot.position.y < S.groundY - 25) { respawn(); UI.toast('Провал под карту — возврат на спавн', 'warn'); return; }
  if (S.telemetry.grounded === 0 && S.telemetry.speed < .4) {
    stuckTimer += dt;
    if (stuckTimer > 4) { stuckTimer = 0; liftToRoad(); }
  } else stuckTimer = 0;
}
function checkCheckpoints() {
  if (!S.run.active || !checkpoints.length) return;
  const p = checkpoints[S.run.cp];
  if (Math.hypot(carRoot.position.x - p[0], carRoot.position.z - p[2]) < 6.5) {
    S.run.cp++; AUD.sfx.checkpoint(); WLD.highlightGate(S.run.cp);
    if (S.run.cp >= checkpoints.length) {
      S.run.active = false;
      const best = bestFor(S.mapId);
      const record = best == null || S.run.time < best;
      if (record) setBest(S.mapId, S.run.time);
      AUD.sfx.finish();
      UI.showResults(S.run.time, record ? S.run.time : best, checkpoints.length, record);
      UI.phase('results'); clearInput();
    } else UI.toast(`Чекпоинт ${S.run.cp}/${checkpoints.length}`, 'ok');
  }
}
