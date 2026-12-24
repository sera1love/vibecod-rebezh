import { S, bus, saveLocal } from './state.js';
import { carById, mapById, tuneFor, setTune, resetTune, mapData, patchMap, resetMap, bestFor, exportCars, exportMaps, download } from './config.js';
import { statusOf, readyCount, missingReport, acceptFiles, forgetAsset } from './assets.js';
import { TR } from './traffic.js';

const $ = id => document.getElementById(id);
let H = {};
const els = {};
let miniCtx = null;

export function toast(msg, type = 'info') {
  const t = document.createElement('div');
  t.className = 'toast ' + (type === 'info' ? '' : type);
  t.textContent = msg;
  const box = $('toasts'); box.appendChild(t);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => t.remove(), 4000);
}
export function initUI(handlers) {
  H = handlers;
  ['spdVal', 'spdArc', 'gearVal', 'rpmFill', 'dmgFill', 'dmgVal', 'hudMap', 'hudCar', 'trafficChip', 'lapBox', 'lapTime', 'cpInfo', 'bestTime', 'hintBar', 'diagBadge', 'chipCars', 'chipMaps', 'chipBest'].forEach(k => els[k] = $(k));
  miniCtx = $('mini').getContext('2d');

  $('btnStart').addEventListener('click', () => H.start());
  $('btnPause').addEventListener('click', () => H.pause());
  $('btnRestartTop').addEventListener('click', () => H.respawn());
  $('btnSound').addEventListener('click', () => H.mute());
  $('btnDiag').addEventListener('click', () => { renderAssets(); openDiag(); });
  $('btnCloseDiag').addEventListener('click', closeDiag);
  $('diagScrim').addEventListener('click', closeDiag);
  $('btnResume').addEventListener('click', () => H.pause());
  $('btnRestartP').addEventListener('click', () => H.respawn());
  $('btnGarageP').addEventListener('click', () => H.garage());
  $('btnGarageR').addEventListener('click', () => H.garage());
  $('btnGarageC').addEventListener('click', () => H.garage());
  $('btnAgain').addEventListener('click', () => H.restartLap());
  $('btnRepair').addEventListener('click', () => H.respawn());
  $('trafficAdd').addEventListener('click', () => H.traffic(3));
  $('trafficClear').addEventListener('click', () => H.traffic(0));
  $('btnRecStop').addEventListener('click', () => H.recStop());
  $('btnRecCancel').addEventListener('click', () => H.recCancel());
  $('btnTuneReset').addEventListener('click', () => { resetTune(S.carId); renderTune(); H.tuneChanged(true); toast('Настройки машины сброшены', 'ok'); });
  $('btnMapReset').addEventListener('click', () => { resetMap(S.mapId); renderMapPanel(); H.mapChanged(); toast('Параметры карты сброшены', 'ok'); });
  $('btnExportCars').addEventListener('click', () => { download('cars.json', exportCars()); toast('cars.json выгружен — положи его в data/', 'ok'); });
  $('btnExportMaps').addEventListener('click', () => { download('maps.json', exportMaps()); toast('maps.json выгружен — положи его в data/', 'ok'); });

  $('modeSeg').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    S.mode = b.dataset.mode; saveLocal('mode', S.mode);
    $('modeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    validateStart();
  }));
  $('camSeg').querySelectorAll('button').forEach(b => b.addEventListener('click', () => H.camera(b.dataset.cam)));
  $('qualitySeg').querySelectorAll('button').forEach(b => b.addEventListener('click', () => H.quality(b.dataset.q)));
  $('dmgToggle').addEventListener('click', () => H.damageToggle());
  $('volRange').addEventListener('input', e => H.volume(+e.target.value / 100));
  $('trafficDensity').addEventListener('input', e => { S.settings.density = +e.target.value; $('densVal').textContent = e.target.value; saveLocal('settings', S.settings); });
  const live = (id, key, label, fmt) => $(id).addEventListener('input', e => {
    S.live[key] = +e.target.value / 100; $(label).textContent = e.target.value + '%';
  });
  live('pPower', 'power', 'powVal'); live('pGrip', 'grip', 'gripVal'); live('pSteer', 'steer', 'steerVal');

  document.querySelectorAll('.acc>button').forEach(b => b.addEventListener('click', () => b.parentElement.classList.toggle('open')));
  document.addEventListener('pointerdown', () => H.unlock?.(), { once: true });

  // drag & drop
  let depth = 0, target = null;
  addEventListener('dragenter', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    depth++; $('dropHint').hidden = false;
    const card = e.target.closest?.('[data-asset]');
    target = card ? { kind: card.dataset.kind, id: card.dataset.asset } : null;
    $('dropTarget').textContent = target ? `Цель: ${target.kind === 'car' ? 'машина' : 'карта'} «${(target.kind === 'car' ? carById(target.id) : mapById(target.id))?.name}»` : 'Без цели — файл уйдёт в первую подходящую карточку';
  });
  addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) $('dropHint').hidden = true; });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', async e => {
    e.preventDefault(); depth = 0; $('dropHint').hidden = true;
    const files = e.dataTransfer.files; if (!files?.length) return;
    const card = e.target.closest?.('[data-asset]');
    const t = card ? { kind: card.dataset.kind, id: card.dataset.asset } : target || { kind: 'car', id: S.carId };
    await H.drop(files, t.kind, t.id);
    target = null;
  });

  bus.on('rec', info => {
    const bar = $('recBar');
    if (!info) { bar.hidden = true; return; }
    bar.hidden = false;
    $('recText').textContent = info.mode === 'route' ? 'ЗАПИСЬ МАРШРУТА' : 'ЗАПИСЬ КРУГА';
    $('recCount').textContent = info.count + ' точек';
  });
  bus.on('traffic', () => { els.trafficChip.textContent = 'ТРАФИК ' + S.trafficCount; });
  renderSound();
}

export function renderSound() {
  const b = $('btnSound');
  b.innerHTML = (S.settings.muted
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9v6h4l6 5V4L8 9z" fill="currentColor" stroke="none"/><path d="M17 9l5 6M22 9l-5 6"/></svg><span>ЗВУК ВЫКЛ</span>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9v6h4l6 5V4L8 9z" fill="currentColor" stroke="none"/><path d="M16 8a5 5 0 0 1 0 8M18.5 5.5a9 9 0 0 1 0 13"/></svg><span>ЗВУК ВКЛ</span>');
  b.classList.toggle('off', S.settings.muted);
}
export function renderPauseBtn() {
  $('btnPause').innerHTML = (S.phase === 'pause'
    ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l14 8-14 8z"/></svg><span>БОЙ</span>'
    : '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg><span>ПАУЗА</span>');
}
export function phase(p) {
  S.phase = p;
  document.body.className = document.body.className.replace(/phase-\w+/, 'phase-' + p);
  $('garage').hidden = p !== 'garage';
  $('pause').hidden = p !== 'pause';
  $('results').hidden = p !== 'results';
  $('crash').hidden = p !== 'crash';
  renderPauseBtn();
}
export function openDiag() { document.body.classList.add('diag-open'); }
export function closeDiag() { document.body.classList.remove('diag-open'); }

export function renderGarage() {
  const cg = $('carGrid'); cg.innerHTML = '';
  for (const c of S.cars) {
    const st = statusOf('car', c.id);
    const el = document.createElement('button');
    el.className = 'card' + (c.id === S.carId ? ' sel' : '') + (st.state === 'ok' ? '' : ' missing');
    el.dataset.asset = c.id; el.dataset.kind = 'car';
    el.innerHTML = `<span class="badge ${st.state === 'ok' ? (c.demo ? 'demo' : 'ok') : 'no'}">${st.state === 'ok' ? (c.demo ? 'DEMO' : 'ЕСТЬ') : 'НЕТ ФАЙЛА'}</span>
      <div class="nm">${c.name}</div><div class="tg">${c.tag}</div>
      <div class="sp">${(c.specs || []).map(s => `<span>${s}</span>`).join('')}</div>
      <div class="path">${st.state === 'ok' ? st.url : c.file}</div>`;
    el.addEventListener('click', () => H.selectCar(c.id));
    cg.appendChild(el);
  }
  const mg = $('mapGrid'); mg.innerHTML = '';
  for (const m of S.maps) {
    const st = statusOf('map', m.id);
    const d = mapData(m.id);
    const el = document.createElement('button');
    el.className = 'card' + (m.id === S.mapId ? ' sel' : '') + (st.state === 'ok' ? '' : ' missing');
    el.dataset.asset = m.id; el.dataset.kind = 'map';
    el.innerHTML = `<span class="badge ${st.state === 'ok' ? (m.demo ? 'demo' : 'ok') : 'no'}">${st.state === 'ok' ? (m.demo ? 'DEMO' : 'ЕСТЬ') : 'НЕТ ФАЙЛА'}</span>
      <div class="nm">${m.name}</div><div class="tg">${m.tag}</div>
      <div class="sp"><span>МАРШРУТ ${d.routes?.length || 0}</span><span>КП ${d.checkpoints?.length || 0}</span></div>
      <div class="path">${st.state === 'ok' ? st.url : m.file}</div>`;
    el.addEventListener('click', () => H.selectMap(m.id));
    mg.appendChild(el);
  }
  const rc = readyCount();
  els.chipCars.textContent = `МАШИН ${rc.cars}/${S.cars.length}`;
  els.chipMaps.textContent = `КАРТ ${rc.maps}/${S.maps.length}`;
  const best = bestFor(S.mapId);
  els.chipBest.textContent = best ? `ЛУЧШИЙ КРУГ ${fmtTime(best)}` : 'ЛУЧШИЙ КРУГ —';
  els.diagBadge.textContent = rc.missing;
  els.diagBadge.classList.toggle('zero', rc.missing === 0);
  $('modeSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  renderTune(); renderMapPanel(); validateStart();
}
export function validateStart() {
  const miss = missingReport(S.carId, S.mapId);
  const d = mapData(S.mapId);
  const extra = [];
  if (S.mode === 'time' && !(d.checkpoints?.length >= 3)) extra.push('Для гонки на время нужен круг: проедь трассу и нажми K twice (запись круга).');
  const btn = $('btnStart');
  btn.disabled = miss.length > 0;
  $('startReason').innerHTML = [...miss, ...extra].map(s => '⚠ ' + s).join('<br>');
  return miss.length === 0;
}
export function flashCard(kind, id) {
  const el = document.querySelector(`[data-asset="${id}"][data-kind="${kind}"]`);
  if (!el) return;
  el.classList.remove('err'); void el.offsetWidth; el.classList.add('err');
}
function slider(label, value, min, max, step, unit, on) {
  const wrap = document.createElement('div'); wrap.className = 'tune';
  const id = 'sl_' + Math.random().toString(36).slice(2, 8);
  wrap.innerHTML = `<label>${label}<b>${value}${unit || ''}</b></label><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}">`;
  const inp = wrap.querySelector('input'), out = wrap.querySelector('b');
  inp.addEventListener('input', () => { const v = +inp.value; out.textContent = v + (unit || ''); on(v); });
  return wrap;
}
export function renderTune() {
  const car = carById(S.carId); const panel = $('tunePanel');
  if (!car || statusOf('car', car.id).state !== 'ok') { panel.hidden = true; return; }
  panel.hidden = false;
  const t = tuneFor(car.id), body = $('tuneBody'); body.innerHTML = '';
  const set = (k, v, rebuild) => { setTune(car.id, k, v); H.tuneChanged(rebuild); };
  body.append(
    slider('МАСШТАБ', t.scale, .2, 4, .05, '×', v => set('scale', v)),
    slider('БАЗА', t.wheelbase, 1.6, 4.2, .05, ' м', v => set('wheelbase', v, true)),
    slider('КОЛЕЯ', t.track, 1.1, 2.4, .02, ' м', v => set('track', v, true)),
    slider('РАДИУС КОЛЕСА', t.wheelRadius, .22, .6, .01, ' м', v => set('wheelRadius', v, true)),
    slider('МАССА', t.mass, 700, 3000, 10, ' кг', v => set('mass', v, true)),
    slider('ТЯГА', t.power, 2500, 14000, 100, ' Н', v => set('power', v)),
    slider('СЦЕПЛЕНИЕ', t.grip, 1.2, 4.5, .05, '', v => set('grip', v)),
    slider('РУЛЬ', t.steer, .25, .8, .01, ' рад', v => set('steer', v)),
    slider('ПОДВЕСКА', t.suspension, .15, .7, .01, ' м', v => set('suspension', v, true)),
    slider('ЖЁСТКОСТЬ', t.stiffness, 18, 70, 1, '', v => set('stiffness', v, true)),
    slider('СМЕЩЕНИЕ Y', t.yOffset, -1.2, 1.2, .02, ' м', v => set('yOffset', v)),
    slider('МАКС. СКОРОСТЬ', t.topSpeed, 25, 95, 1, ' м/с', v => set('topSpeed', v))
  );
  const yaw = document.createElement('div'); yaw.className = 'tune';
  yaw.innerHTML = `<label>РАЗВОРОТ МОДЕЛИ</label><button class="btn small">ПОВЕРНУТЬ НА 90°</button>`;
  yaw.querySelector('button').addEventListener('click', () => { setTune(car.id, 'yaw', ((tuneFor(car.id).yaw || 0) + Math.PI / 2) % (Math.PI * 2)); H.tuneChanged(false); });
  body.appendChild(yaw);
  const drive = document.createElement('div'); drive.className = 'tune';
  drive.innerHTML = `<label>ПРИВОД</label><select><option value="rwd">ЗАДНИЙ</option><option value="fwd">ПЕРЕДНИЙ</option><option value="awd">ПОЛНЫЙ</option></select>`;
  const sel = drive.querySelector('select'); sel.value = t.drive;
  sel.addEventListener('change', () => set('drive', sel.value));
  body.appendChild(drive);
  const axis = document.createElement('div'); axis.className = 'tune';
  axis.innerHTML = `<label>ОСЬ ВРАЩЕНИЯ КОЛЁС</label><select><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select>`;
  const asel = axis.querySelector('select'); asel.value = t.wheelAxis || 'x';
  asel.addEventListener('change', () => set('wheelAxis', asel.value));
  body.appendChild(axis);
  const paint = document.createElement('div'); paint.className = 'tune';
  paint.innerHTML = `<label>ЦВЕТ КУЗОВА</label><input type="color" value="${t.paint || '#c81e3c'}">`;
  paint.querySelector('input').addEventListener('input', e => set('paint', e.target.value));
  body.appendChild(paint);
  $('tuneNote').innerHTML = (car.note ? car.note + '<br>' : '') + 'Колёса ищутся по именам нодов. Если модель смотрит не туда — жми «ПОВЕРНУТЬ». Всё сохраняется в браузере и выгружается кнопкой cars.json.';
}
export function renderMapPanel() {
  const m = mapById(S.mapId); const panel = $('mapPanel');
  if (!m || statusOf('map', m.id).state !== 'ok') { panel.hidden = true; return; }
  panel.hidden = false;
  const d = mapData(m.id), body = $('mapBody'); body.innerHTML = '';
  body.append(
    slider('МАСШТАБ КАРТЫ', d.scale, .2, 40, .2, '×', v => { patchMap(m.id, { scale: v }); H.mapChanged(); }),
    slider('РАЗМЕР ПОЛА', d.size, 120, 1400, 20, ' м', v => { patchMap(m.id, { size: v }); H.mapChanged(); }),
    slider('УРОВЕНЬ ПОЛА', d.groundY ?? 0, -40, 60, .5, ' м', v => { patchMap(m.id, { groundY: v }); H.mapChanged(); })
  );
  const info = document.createElement('div'); info.className = 'tune';
  info.innerHTML = `<label>МАРШРУТЫ / ЧЕКПОИНТЫ</label><div style="font-family:var(--mono);font-size:11px;color:var(--hud)">маршрутов: ${d.routes?.length || 0} · КП: ${d.checkpoints?.length || 0}</div>`;
  body.appendChild(info);
  $('mapNote').innerHTML = (m.note ? m.note + '<br>' : '') + 'Уровень пола <b>null</b> = автоопределение лучом по модели. В заезде: <b>J</b> — спавн здесь, <b>G</b> — пол под машину, <b>L</b> — маршрут трафика, <b>K</b> — круг.';
}
export function renderAssets() {
  const box = $('assetList'); box.innerHTML = '';
  const rows = [];
  for (const c of S.cars) rows.push({ kind: 'car', id: c.id, name: c.name, st: statusOf('car', c.id), path: c.file });
  for (const m of S.maps) rows.push({ kind: 'map', id: m.id, name: m.name, st: statusOf('map', m.id), path: m.file });
  for (const c of S.cars) if (S.assets['tex:' + c.id]) rows.push({ kind: 'tex', id: c.id, name: 'Покраска ' + c.name, st: statusOf('tex', c.id), path: c.paintTex });
  for (const r of rows) {
    const el = document.createElement('div');
    const cls = r.st.state === 'ok' ? 'ok' : r.kind === 'tex' ? 'warn' : 'no';
    el.className = 'asset ' + cls;
    el.innerHTML = `<div><div class="an">${r.name}</div><div class="ap">${r.st.url || r.path}</div>
      <div class="as">${r.st.state === 'ok' ? '✓ загружено' + (r.st.message ? ' · ' + r.st.message : '') : '✗ ' + (r.st.message || 'файл не найден')}</div></div>
      <label>ФАЙЛ<input type="file" hidden multiple accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp"></label>`;
    el.querySelector('input').addEventListener('change', async e => { await H.drop(e.target.files, r.kind === 'tex' ? 'car' : r.kind, r.id); e.target.value = ''; });
    box.appendChild(el);
  }
}
export function setHudInfo() {
  els.hudMap.textContent = mapById(S.mapId)?.name || '—';
  els.hudCar.textContent = carById(S.carId)?.name || '—';
  els.trafficChip.textContent = 'ТРАФИК ' + S.trafficCount;
}
export function updateHUD() {
  const t = S.telemetry;
  els.spdVal.textContent = Math.round(t.kmh);
  const frac = Math.min(1, t.kmh / 260);
  els.spdArc.setAttribute('stroke-dasharray', `${(254 * frac).toFixed(1)} 339`);
  els.spdArc.style.stroke = t.kmh > 170 ? '#ff3b30' : t.kmh > 100 ? '#ffb347' : '#35e0ff';
  els.gearVal.textContent = t.gear;
  els.rpmFill.style.width = Math.min(100, (t.rpm / 7000) * 100) + '%';
  const health = Math.max(0, 100 - t.damage);
  els.dmgFill.style.width = health + '%';
  els.dmgVal.textContent = Math.round(health) + '%';
  const row = els.dmgFill.closest('.bar-row');
  row.classList.toggle('warn', health < 60 && health >= 30);
  row.classList.toggle('bad', health < 30);
  if (S.run.active) {
    els.lapBox.hidden = false;
    els.lapTime.textContent = fmtTime(S.run.time);
    els.cpInfo.textContent = `КП ${S.run.cp}/${S.run.total}`;
    els.bestTime.textContent = S.run.best ? 'ЛУЧШИЙ ' + fmtTime(S.run.best) : 'ЛУЧШИЙ —';
  } else els.lapBox.hidden = true;
  document.getElementById('speedFx').style.opacity = Math.min(.85, Math.max(0, (t.kmh - 90) / 190));
}
export function fmtTime(s) {
  if (s == null) return '—';
  const m = Math.floor(s / 60), sec = s % 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
}
export function drawMini(player, forward, checkpoints, cpIndex, traffic) {
  const c = miniCtx, W = 176, H = 176;
  c.clearRect(0, 0, W, H);
  const d = mapData(S.mapId);
  const span = Math.max(120, d.size * .5);
  const toMap = (x, z) => [W / 2 + (x - player.x) / span * (W / 2 - 12), H / 2 + (z - player.z) / span * (H / 2 - 12)];
  c.strokeStyle = 'rgba(124,92,255,.25)'; c.lineWidth = 1;
  for (let i = 1; i < 4; i++) { c.beginPath(); c.arc(W / 2, H / 2, i * 20, 0, Math.PI * 2); c.stroke(); }
  if (TR.curves.length) {
    c.strokeStyle = 'rgba(255,179,71,.55)'; c.lineWidth = 2; c.beginPath();
    TR.curves.forEach(r => {
      for (let i = 0; i <= 60; i++) { const p = r.curve.getPointAt(i / 60); const [x, y] = toMap(p.x, p.z); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    });
    c.stroke();
  }
  if (checkpoints?.length) {
    checkpoints.forEach((p, i) => {
      const [x, y] = toMap(p[0], p[2]);
      c.fillStyle = i < cpIndex ? '#3ddc84' : i === cpIndex ? '#ffb347' : 'rgba(53,224,255,.6)';
      c.beginPath(); c.arc(x, y, i === cpIndex ? 5 : 3, 0, Math.PI * 2); c.fill();
    });
  }
  c.fillStyle = '#ff3b30';
  for (const p of traffic) { const [x, y] = toMap(p.x, p.z); c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fill(); }
  const ang = Math.atan2(forward.x, forward.z);
  c.save(); c.translate(W / 2, H / 2); c.rotate(-ang);
  c.fillStyle = '#eaf0ff'; c.beginPath(); c.moveTo(0, -8); c.lineTo(5, 6); c.lineTo(-5, 6); c.closePath(); c.fill();
  c.restore();
}
export function showResults(time, best, cp, record) {
  $('resTime').textContent = fmtTime(time);
  $('resBest').textContent = fmtTime(best);
  $('resCp').textContent = cp;
  $('recBadge').hidden = !record;
}
export function syncSettingsUI() {
  $('volRange').value = S.settings.volume * 100;
  $('trafficDensity').value = S.settings.density; $('densVal').textContent = S.settings.density;
  $('camSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.cam === S.settings.camera));
  $('qualitySeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.q === S.settings.quality));
  const dt = $('dmgToggle'); dt.classList.toggle('on', S.settings.damage); dt.querySelector('span').textContent = S.settings.damage ? 'ВКЛ' : 'ВЫКЛ';
}
