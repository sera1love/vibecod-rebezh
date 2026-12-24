import * as THREE from 'three';
import { S, bus, local, saveLocal } from './state.js';
import * as DB from './media-db.js';
import { toast, closeDiag } from './ui.js';
import { download, carById, mapById } from './config.js';
import { closePanel as closeRadio } from './radio.js';

const loader = new THREE.TextureLoader();
const SLOTS = [
  { key: 'map', label: 'ЦВЕТ', hint: 'Base Color / albedo' },
  { key: 'normalMap', label: 'НОРМАЛЬ', hint: 'Normal map (сине-фиолетовая)' },
  { key: 'orm', label: 'ШЕРОХ/МЕТАЛЛ', hint: 'ORM: G=roughness, B=metalness' },
  { key: 'emissiveMap', label: 'СВЕЧЕНИЕ', hint: 'Emissive — светящиеся части' }
];
const T = { car: null, map: null, rows: [], hover: null, tab: 'car' };
let panel = null, scrim = null, listBox = null, opts = {};

export function initTextures(o) {
  opts = o || {};
  buildPanel();
  addEventListener('dragenter', e => {
    const row = e.target.closest?.('[data-texrow]');
    if (row) {
      T.hover = { uuid: row.dataset.texrow, slot: row.dataset.slot || 'map' };
      const hint = document.getElementById('dropTarget');
      if (hint) hint.textContent = `Текстура ляжет на материал «${row.dataset.matname}» (${row.dataset.slot || 'ЦВЕТ'})`;
    }
  });
  addEventListener('dragleave', e => { if (e.target.closest?.('[data-texrow]')) T.hover = null; });
}
export function dropTarget() { return T.hover; }

/* ---------- материалы ---------- */
function uniqueMaterials(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    if (Array.isArray(o.material)) o.material = o.material.map(m => m.clone());
    else if (o.material && !o.material.userData.__own) { o.material = o.material.clone(); o.material.userData.__own = true; }
  });
}
function collect(root) {
  const map = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (!map.has(m.uuid)) map.set(m.uuid, { uuid: m.uuid, mat: m, name: m.name || o.name || 'material', meshes: 0, maps: {} });
      map.get(m.uuid).meshes++;
    }
  });
  return [...map.values()];
}
export function attachCar(root, carId) {
  if (!root) return;
  uniqueMaterials(root);
  T.car = { root, id: carId, kind: 'car', rows: collect(root) };
  T.tab = 'car';
  restore('car', carId, T.car.rows);
  render();
}
export function attachMap(root, mapId) {
  if (!root) return;
  uniqueMaterials(root);
  T.map = { root, id: mapId, kind: 'map', rows: collect(root) };
  restore('map', mapId, T.map.rows);
  render();
}
export function detachTextures() { T.car = null; T.map = null; render(); }

const dbId = (kind, asset, mat, slot) => `${kind}:${asset}:${mat}:${slot}`;
const setId = (kind, asset, mat) => `${kind}:${asset}:${mat}`;

async function restore(kind, asset, rows) {
  const saved = await DB.all('textures');
  for (const rec of saved) {
    if (rec.kind !== kind || rec.asset !== asset) continue;
    const row = rows.find(r => r.name === rec.mat);
    if (!row) continue;
    const tex = await loadTex(rec.buffer, rec.type, rec.slot, rec);
    assign(row, rec.slot, tex, rec);
  }
  render();
}
async function loadTex(buffer, type, slot, settings) {
  const url = URL.createObjectURL(new Blob([buffer], { type: type || 'image/png' }));
  const tex = await loader.loadAsync(url);
  URL.revokeObjectURL(url);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = (slot === 'map' || slot === 'emissiveMap') ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.flipY = !!settings.flip;
  tex.repeat.set(settings.rx ?? 1, settings.ry ?? 1);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
function assign(row, slot, tex, settings) {
  const m = row.mat;
  const st = settings || { rx: 1, ry: 1, flip: false };
  tex.repeat.set(st.rx ?? 1, st.ry ?? 1);
  tex.flipY = !!st.flip;
  if (slot === 'orm') { m.roughnessMap = tex; m.metalnessMap = tex; m.roughness = 1; m.metalness = 1; }
  else if (slot === 'normalMap') { m.normalMap = tex; m.normalScale = new THREE.Vector2(1, 1); }
  else if (slot === 'emissiveMap') { m.emissiveMap = tex; m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = 1; }
  else { m.map = tex; m.color = new THREE.Color(0xffffff); }
  m.needsUpdate = true;
  row.maps[slot] = { tex, settings: st };
}
export async function applyImageToRow(target, file) {
  const ctx = T[T.tab];
  if (!ctx) return { ok: false, msg: 'Сначала выбери и загрузи модель' };
  const row = ctx.rows.find(r => r.uuid === target.uuid);
  if (!row) return { ok: false, msg: 'Материал не найден — обнови список' };
  const slot = target.slot || 'map';
  const buffer = await file.arrayBuffer();
  const settings = Object.assign({ rx: 1, ry: 1, flip: false }, local(setId(ctx.kind, ctx.id, row.name), {}));
  const tex = await loadTex(buffer, file.type, slot, settings);
  assign(row, slot, tex, settings);
  await DB.put('textures', {
    id: dbId(ctx.kind, ctx.id, row.name, slot), kind: ctx.kind, asset: ctx.id,
    mat: row.name, slot, name: file.name, type: file.type, buffer, rx: settings.rx, ry: settings.ry, flip: settings.flip
  });
  render();
  return { ok: true, msg: `${file.name} → «${row.name}» (${SLOTS.find(s => s.key === slot).label})` };
}
async function clearSlot(row, slot) {
  const ctx = T[T.tab]; if (!ctx) return;
  const m = row.mat;
  if (slot === 'orm') { m.roughnessMap = null; m.metalnessMap = null; }
  else if (slot === 'normalMap') m.normalMap = null;
  else if (slot === 'emissiveMap') { m.emissiveMap = null; m.emissive = new THREE.Color(0x000000); }
  else m.map = null;
  m.needsUpdate = true;
  delete row.maps[slot];
  await DB.del('textures', dbId(ctx.kind, ctx.id, row.name, slot));
  render();
}
function updateRepeat(row, rx, ry) {
  const ctx = T[T.tab]; if (!ctx) return;
  for (const slot in row.maps) {
    const e = row.maps[slot];
    e.settings.rx = rx; e.settings.ry = ry;
    e.tex.repeat.set(rx, ry); e.tex.needsUpdate = true;
    DB.get('textures', dbId(ctx.kind, ctx.id, row.name, slot)).then(rec => { if (rec) DB.put('textures', Object.assign(rec, { rx, ry })); });
  }
  const cur = local(setId(ctx.kind, ctx.id, row.name), {}); cur.rx = rx; cur.ry = ry; saveLocal(setId(ctx.kind, ctx.id, row.name), cur);
}
function toggleFlip(row) {
  const ctx = T[T.tab]; if (!ctx) return;
  const cur = local(setId(ctx.kind, ctx.id, row.name), {}); cur.flip = !cur.flip; saveLocal(setId(ctx.kind, ctx.id, row.name), cur);
  for (const slot in row.maps) {
    const e = row.maps[slot]; e.settings.flip = cur.flip; e.tex.flipY = cur.flip; e.tex.needsUpdate = true;
    DB.get('textures', dbId(ctx.kind, ctx.id, row.name, slot)).then(rec => { if (rec) DB.put('textures', Object.assign(rec, { flip: cur.flip })); });
  }
  render();
}

/* ---------- панель ---------- */
function buildPanel() {
  scrim = document.createElement('div'); scrim.className = 'pscrim'; scrim.id = 'texScrim';
  scrim.addEventListener('click', closePanel);
  panel = document.createElement('aside'); panel.className = 'side-panel wide'; panel.id = 'texPanel';
  panel.innerHTML = `
    <div class="phead"><h3>ТЕКСТУРЫ</h3><button class="xbtn" id="texClose"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 5l14 14M19 5 5 19"/></svg></button></div>
    <div class="seg small" id="texTabs"><button data-tab="car" class="on">МАШИНА</button><button data-tab="map">КАРТА</button></div>
    <p class="note" id="texIntro">Выбери материал и перетащи на него картинку, либо нажми на слот. Файлы сохраняются в браузере.</p>
    <div id="texList"></div>
    <div class="pempty" id="texEmpty">Модель не загружена. Выезжай на трассу — материалы появятся здесь автоматически.</div>
    <div class="acc open"><button>КАК ЗАГРУЗИТЬ ТЕКСТУРКУ <i>+</i></button><div class="body">
      <b>1.</b> Выезжай на карту — панель покажет все материалы модели.<br>
      <b>2.</b> Нашёл нужный (например <code>body</code> у машины или <code>road</code> у карты).<br>
      <b>3.</b> Перетащи png/jpg прямо на строку материала или нажми слот <code>ЦВЕТ</code> и выбери файл.<br>
      <b>4.</b> Ползунки <code>ПОВТОР X/Y</code> растягивают тайлинг: 8×8 — асфальт мелкой плиткой, 1×1 — одна картинка на всю деталь.<br>
      <b>5.</b> Если текстура вверх ногами — жми <code>FLIP Y</code>.<br><br>
      Слоты: <b>ЦВЕТ</b> — основная картинка, <b>НОРМАЛЬ</b> — рельеф, <b>ШЕРОХ/МЕТАЛЛ</b> — ORM (зелёный канал = шероховатость, синий = металл), <b>СВЕЧЕНИЕ</b> — что светится в ночи.
    </div></div>
    <div class="acc"><button>ЧТОБЫ ТЕКСТУРЫ БЫЛИ У ВСЕХ <i>+</i></button><div class="body">
      Положи картинки в <code>assets/textures/</code>, нажми «ЭКСПОРТ» и получишь JSON со списком назначений. Для покраски кузова есть быстрый путь: в <code>data/cars.json</code> у машины поле <code>paintTex</code> — путь к картинке, она применится сама при загрузке.
    </div></div>
    <div class="btn-row"><button class="btn small" id="texExport">ЭКСПОРТ НАЗНАЧЕНИЙ</button><button class="btn small ghost" id="texClear">СБРОСИТЬ ВСЁ</button></div>`;
  document.body.append(scrim, panel);
  listBox = panel.querySelector('#texList');
  panel.querySelector('#texClose').addEventListener('click', closePanel);
  panel.querySelectorAll('#texTabs button').forEach(b => b.addEventListener('click', () => {
    T.tab = b.dataset.tab;
    panel.querySelectorAll('#texTabs button').forEach(x => x.classList.toggle('on', x === b));
    render();
  }));
  panel.querySelectorAll('.acc>button').forEach(b => b.addEventListener('click', () => b.parentElement.classList.toggle('open')));
  panel.querySelector('#texExport').addEventListener('click', async () => {
    const recs = await DB.all('textures');
    download('textures.json', JSON.stringify({
      _help: 'Назначения текстур. Положи файлы в assets/textures/ и используй пути из поля file.',
      assignments: recs.map(r => ({ asset: r.asset, kind: r.kind, material: r.mat, slot: r.slot, file: 'assets/textures/' + r.name, repeat: [r.rx, r.ry], flipY: r.flip }))
    }, null, 2));
    toast('textures.json выгружен', 'ok');
  });
  panel.querySelector('#texClear').addEventListener('click', async () => {
    const ctx = T[T.tab]; if (!ctx) return;
    const recs = await DB.all('textures');
    for (const r of recs) if (r.kind === ctx.kind && r.asset === ctx.id) await DB.del('textures', r.id);
    for (const row of ctx.rows) for (const slot of Object.keys(row.maps)) await clearSlot(row, slot);
    toast('Текстуры этой модели сброшены', 'ok');
  });
}
function render() {
  if (!listBox) return;
  const ctx = T[T.tab];
  listBox.innerHTML = '';
  panel.querySelector('#texEmpty').hidden = !!(ctx && ctx.rows.length);
  if (!ctx) return;
  panel.querySelector('#texIntro').innerHTML = `Модель: <b>${(ctx.kind === 'car' ? carById(ctx.id) : mapById(ctx.id))?.name || ctx.id}</b> · материалов: ${ctx.rows.length}`;
  for (const row of ctx.rows) {
    const st = local(setId(ctx.kind, ctx.id, row.name), { rx: 1, ry: 1, flip: false });
    const el = document.createElement('div');
    el.className = 'texrow';
    el.dataset.texrow = row.uuid; el.dataset.matname = row.name; el.dataset.slot = 'map';
    el.innerHTML = `
      <div class="tname"><b>${row.name}</b><i>${row.meshes} меш(ей) · ${row.mat.type.replace('Mesh', '').replace('Material', '')}</i></div>
      <div class="slots">${SLOTS.map(s => `<button class="slot ${row.maps[s.key] ? 'on' : ''}" data-slot="${s.key}" title="${s.hint}">${s.label}${row.maps[s.key] ? ' ✓' : ''}</button>`).join('')}</div>
      <div class="trepeat">
        <label>ПОВТОР X <b>${st.rx}</b></label><input type="range" class="rx" min="0.25" max="24" step="0.25" value="${st.rx}">
        <label>ПОВТОР Y <b>${st.ry}</b></label><input type="range" class="ry" min="0.25" max="24" step="0.25" value="${st.ry}">
        <button class="flip ${st.flip ? 'on' : ''}">FLIP Y</button>
      </div>`;
    el.querySelectorAll('.slot').forEach(btn => {
      btn.dataset.texrow = row.uuid;
      btn.addEventListener('dragenter', () => { T.hover = { uuid: row.uuid, slot: btn.dataset.slot }; el.dataset.slot = btn.dataset.slot; });
      btn.addEventListener('click', () => {
        if (row.maps[btn.dataset.slot]) { clearSlot(row, btn.dataset.slot); toast('Слот очищен'); return; }
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/*';
        inp.addEventListener('change', async () => {
          if (!inp.files[0]) return;
          const r = await applyImageToRow({ uuid: row.uuid, slot: btn.dataset.slot }, inp.files[0]);
          toast(r.msg, r.ok ? 'ok' : 'err');
        });
        inp.click();
      });
    });
    const rx = el.querySelector('.rx'), ry = el.querySelector('.ry');
    const onRep = () => {
      rx.previousElementSibling.querySelector('b').textContent = rx.value;
      ry.previousElementSibling.querySelector('b').textContent = ry.value;
      updateRepeat(row, +rx.value, +ry.value);
    };
    rx.addEventListener('input', onRep); ry.addEventListener('input', onRep);
    el.querySelector('.flip').addEventListener('click', () => toggleFlip(row));
    listBox.appendChild(el);
  }
}
export function openPanel() {
  closeDiag(); closeRadio();
  document.body.classList.add('tex-open');
  render();
  opts.onOpen?.();
}
export function closePanel() { document.body.classList.remove('tex-open'); opts.onClose?.(); }
export function togglePanel() { document.body.classList.contains('tex-open') ? closePanel() : openPanel(); }
