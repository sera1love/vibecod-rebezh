import { S, bus, local, saveLocal } from './state.js';
import * as AUD from './audio.js';
import * as DB from './media-db.js';
import { toast, closeDiag } from './ui.js';
import { download } from './config.js';

const ST = {
  tracks: [], index: -1, playing: false, shuffle: local('radioShuffle', false),
  repeat: local('radioRepeat', 'all'), duck: local('radioDuck', true),
  station: 'АСФАЛЬТ FM 88.8', vol: local('radioVol', .7)
};
let el = null, srcNode = null, analyser = null, freq = null;
let panel = null, scrim = null, hud = null, hudCanvas = null, panelCanvas = null;
let rowsBox = null, titleEl = null, artistEl = null, seek = null, curEl = null, durEl = null, playBtn = null, hudTitle = null;

const fmt = s => (!isFinite(s) || s < 0) ? '0:00' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const isAudio = f => /^audio\//.test(f.type) || /\.(mp3|ogg|wav|m4a|flac|opus|aac)$/i.test(f.name);

export function initRadio() {
  el = new Audio();
  el.preload = 'metadata'; el.crossOrigin = 'anonymous'; el.volume = 1;
  el.addEventListener('ended', () => next(true));
  el.addEventListener('timeupdate', syncSeek);
  el.addEventListener('loadedmetadata', syncSeek);
  el.addEventListener('play', () => { ST.playing = true; paint(); applyDuck(); });
  el.addEventListener('pause', () => { ST.playing = false; paint(); applyDuck(); });
  el.addEventListener('error', () => {
    const t = ST.tracks[ST.index];
    toast(`Трек не играет: ${t ? t.title : '?'} — файла нет или формат не поддержан`, 'err');
    ST.playing = false; paint();
  });

  buildPanel(); buildHud(); bindKeys();
  addEventListener('dragenter', e => {
    if ([...(e.dataTransfer?.types || [])].includes('Files')) {
      const hint = document.getElementById('dropTarget');
      if (hint && !e.target.closest?.('[data-asset],[data-texrow]')) hint.textContent = 'Аудиофайлы уйдут в радио, картинки — в текстуры, .glb — в модель';
    }
  });
  loadTracks();
  requestAnimationFrame(draw);
}

async function loadTracks() {
  let cfg = null;
  try { const r = await fetch('data/sounds.json', { cache: 'no-cache' }); if (r.ok) cfg = await r.json(); } catch (e) {}
  if (cfg?.radio) {
    ST.station = cfg.radio.station || ST.station;
    (cfg.radio.tracks || []).forEach((t, i) => ST.tracks.push({
      id: 'cfg' + i, title: t.title || 'Трек ' + (i + 1), artist: t.artist || '—', url: t.file, local: false
    }));
  }
  const saved = await DB.all('tracks');
  for (const s of saved) {
    ST.tracks.push({ id: s.id, title: s.title, artist: s.artist, url: URL.createObjectURL(new Blob([s.buffer], { type: s.type || 'audio/mpeg' })), local: true });
  }
  ST.index = ST.tracks.length ? Math.min(local('radioIndex', 0), ST.tracks.length - 1) : -1;
  if (ST.index >= 0) el.src = ST.tracks[ST.index].url;
  renderRows(); paint();
}

export async function addFilesAsTracks(files) {
  const list = [...files].filter(isAudio);
  if (!list.length) return { ok: false, msg: 'Это не аудио. Радио принимает mp3, ogg, wav, m4a, flac.' };
  let added = 0;
  for (const f of list) {
    const id = 'u' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const buffer = await f.arrayBuffer();
    const meta = parseName(f.name);
    await DB.put('tracks', { id, title: meta.title, artist: meta.artist, name: f.name, type: f.type, buffer });
    ST.tracks.push({ id, title: meta.title, artist: meta.artist, url: URL.createObjectURL(new Blob([buffer], { type: f.type || 'audio/mpeg' })), local: true });
    added++;
  }
  if (ST.index < 0) { ST.index = 0; el.src = ST.tracks[0].url; }
  renderRows(); paint();
  return { ok: true, msg: `В радио добавлено треков: ${added}. Всего ${ST.tracks.length}.` };
}
function parseName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const parts = base.split(/\s+-\s+/);
  return parts.length >= 2 ? { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() } : { artist: 'Мой трек', title: base };
}
async function removeTrack(i) {
  const t = ST.tracks[i]; if (!t) return;
  if (t.local) { await DB.del('tracks', t.id); URL.revokeObjectURL(t.url); }
  ST.tracks.splice(i, 1);
  if (ST.index === i) { stop(); ST.index = ST.tracks.length ? 0 : -1; if (ST.index >= 0) el.src = ST.tracks[0].url; }
  else if (ST.index > i) ST.index--;
  renderRows(); paint();
}

function connect() {
  const ac = AUD.unlock();
  if (!ac) return false;
  if (!srcNode) {
    try {
      srcNode = ac.createMediaElementSource(el);
      analyser = ac.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = .78;
      freq = new Uint8Array(analyser.frequencyBinCount);
      srcNode.connect(analyser); analyser.connect(AUD.core.radioBus);
    } catch (e) { console.error(e); return false; }
  }
  if (ac.state === 'suspended') ac.resume();
  return true;
}
export async function play() {
  if (!ST.tracks.length) { toast('Радио пусто. Перетащи mp3 на страницу или нажми «ДОБАВИТЬ ТРЕКИ».', 'warn'); openPanel(); return; }
  if (ST.index < 0) ST.index = 0;
  if (!el.src || el.src !== ST.tracks[ST.index].url) el.src = ST.tracks[ST.index].url;
  if (!connect()) { toast('Браузер не дал запустить звук — кликни по странице ещё раз', 'err'); return; }
  try { await el.play(); saveLocal('radioIndex', ST.index); } catch (e) { toast('Не удалось воспроизвести трек: ' + e.message, 'err'); }
  paint();
}
export function pause() { el.pause(); paint(); }
export function stop() { el.pause(); el.currentTime = 0; paint(); }
export function toggle() { ST.playing ? pause() : play(); }
export function next(auto = false) {
  if (!ST.tracks.length) return;
  if (auto && ST.repeat === 'one') { el.currentTime = 0; play(); return; }
  if (ST.shuffle) ST.index = Math.floor(Math.random() * ST.tracks.length);
  else ST.index = (ST.index + 1) % ST.tracks.length;
  if (auto && ST.repeat === 'off' && ST.index === 0) { el.src = ST.tracks[0].url; pause(); return; }
  el.src = ST.tracks[ST.index].url;
  if (ST.playing || !auto) play(); else paint();
}
export function prev() {
  if (!ST.tracks.length) return;
  if (el.currentTime > 3) { el.currentTime = 0; return; }
  ST.index = (ST.index - 1 + ST.tracks.length) % ST.tracks.length;
  el.src = ST.tracks[ST.index].url; play();
}
function applyDuck() { AUD.setEngineDuck(ST.duck && ST.playing ? .55 : 0); }

/* ---------- интерфейс ---------- */
function buildPanel() {
  scrim = document.createElement('div'); scrim.className = 'pscrim'; scrim.id = 'radioScrim';
  scrim.addEventListener('click', closePanel);
  panel = document.createElement('aside'); panel.className = 'side-panel'; panel.id = 'radioPanel';
  panel.innerHTML = `
    <div class="phead"><h3>РАДИО</h3><button class="xbtn" id="radioClose"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 5l14 14M19 5 5 19"/></svg></button></div>
    <div class="station"><span class="freq" id="stationName"></span><canvas id="radioViz" width="300" height="46"></canvas></div>
    <div class="now"><b id="rTitle">—</b><i id="rArtist">треков нет</i></div>
    <input type="range" id="rSeek" min="0" max="1000" value="0">
    <div class="times"><span id="rCur">0:00</span><span id="rDur">0:00</span></div>
    <div class="transport">
      <button class="tbtn2" id="rPrev" title="Предыдущий (B)"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h3v14H6zM20 5v14l-11-7z"/></svg></button>
      <button class="tbtn2 main" id="rPlay"></button>
      <button class="tbtn2" id="rNext" title="Следующий (N)"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 5h3v14h-3zM4 5l11 7-11 7z"/></svg></button>
      <button class="tbtn2" id="rShuffle" title="Перемешать"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h4l10 12h4M3 18h4l3-4M14 8l3-2h4"/><path d="M18 3l3 3-3 3M18 15l3 3-3 3"/></svg></button>
      <button class="tbtn2" id="rRepeat" title="Повтор"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9a5 5 0 0 1 5-5h11M20 15a5 5 0 0 1-5 5H4"/><path d="M17 1l3 3-3 3M7 17l-3 3 3 3"/></svg><b id="rRepMark"></b></button>
    </div>
    <div class="prow"><label>ГРОМКОСТЬ РАДИО</label><input type="range" id="rVol" min="0" max="100" value="70"></div>
    <button class="toggle on" id="rDuck"><i></i><span>ПРИГЛУШАТЬ ДВИГАТЕЛЬ</span></button>
    <div class="phead2"><h4>ПЛЕЙЛИСТ</h4><label class="mini-btn">ДОБАВИТЬ ТРЕКИ<input id="rAdd" type="file" hidden multiple accept="audio/*"></label></div>
    <div id="rRows"></div>
    <div class="pempty" id="rEmpty" hidden>Плейлист пуст. Перетащи mp3/ogg/wav прямо на страницу или нажми «ДОБАВИТЬ ТРЕКИ». Треки хранятся в браузере и переживают перезагрузку.</div>
    <div class="btn-row"><button class="btn small" id="rExport">ЭКСПОРТ ПЛЕЙЛИСТА</button></div>
    <p class="note">Чтобы музыка играла у всех, кто откроет ссылку: положи файлы в <code>assets/audio/radio/</code> и пропиши их в <code>data/sounds.json → radio.tracks</code>. Клавиши: <b>V</b> — play/pause, <b>N</b> — следующий, <b>B</b> — предыдущий.</p>`;
  document.body.append(scrim, panel);
  panelCanvas = panel.querySelector('#radioViz');
  rowsBox = panel.querySelector('#rRows');
  titleEl = panel.querySelector('#rTitle'); artistEl = panel.querySelector('#rArtist');
  seek = panel.querySelector('#rSeek'); curEl = panel.querySelector('#rCur'); durEl = panel.querySelector('#rDur');
  playBtn = panel.querySelector('#rPlay');
  panel.querySelector('#stationName').textContent = ST.station;
  panel.querySelector('#radioClose').addEventListener('click', closePanel);
  playBtn.addEventListener('click', toggle);
  panel.querySelector('#rPrev').addEventListener('click', prev);
  panel.querySelector('#rNext').addEventListener('click', () => next(false));
  panel.querySelector('#rShuffle').addEventListener('click', e => { ST.shuffle = !ST.shuffle; saveLocal('radioShuffle', ST.shuffle); e.currentTarget.classList.toggle('on', ST.shuffle); });
  panel.querySelector('#rRepeat').addEventListener('click', e => {
    ST.repeat = ST.repeat === 'all' ? 'one' : ST.repeat === 'one' ? 'off' : 'all';
    saveLocal('radioRepeat', ST.repeat); e.currentTarget.classList.toggle('on', ST.repeat !== 'off');
    panel.querySelector('#rRepMark').textContent = ST.repeat === 'one' ? '1' : '';
  });
  panel.querySelector('#rShuffle').classList.toggle('on', ST.shuffle);
  panel.querySelector('#rRepeat').classList.toggle('on', ST.repeat !== 'off');
  panel.querySelector('#rRepMark').textContent = ST.repeat === 'one' ? '1' : '';
  const vol = panel.querySelector('#rVol'); vol.value = ST.vol * 100;
  vol.addEventListener('input', () => { ST.vol = +vol.value / 100; AUD.unlock(); AUD.setRadioVolume(ST.vol); });
  const dk = panel.querySelector('#rDuck'); dk.classList.toggle('on', ST.duck);
  dk.querySelector('span').textContent = ST.duck ? 'ПРИГЛУШАТЬ ДВИГАТЕЛЬ' : 'ДВИГАТЕЛЬ НА ПОЛНОЙ';
  dk.addEventListener('click', () => {
    ST.duck = !ST.duck; saveLocal('radioDuck', ST.duck);
    dk.classList.toggle('on', ST.duck);
    dk.querySelector('span').textContent = ST.duck ? 'ПРИГЛУШАТЬ ДВИГАТЕЛЬ' : 'ДВИГАТЕЛЬ НА ПОЛНОЙ';
    applyDuck();
  });
  panel.querySelector('#rAdd').addEventListener('change', async e => {
    const r = await addFilesAsTracks(e.target.files); toast(r.msg, r.ok ? 'ok' : 'err'); e.target.value = '';
  });
  panel.querySelector('#rExport').addEventListener('click', () => {
    download('radio-playlist.json', JSON.stringify({
      station: ST.station,
      tracks: ST.tracks.map(t => ({ title: t.title, artist: t.artist, file: t.local ? 'assets/audio/radio/' + t.title + '.mp3' : t.url }))
    }, null, 2));
    toast('Плейлист выгружен — вставь его в data/sounds.json → radio', 'ok');
  });
  seek.addEventListener('input', () => { if (isFinite(el.duration)) el.currentTime = (seek.value / 1000) * el.duration; });
}
function buildHud() {
  hud = document.createElement('div'); hud.id = 'radioHud';
  hud.innerHTML = `<canvas id="radioHudViz" width="52" height="26"></canvas>
    <div class="rh-txt"><b id="rhTitle">РАДИО</b><i id="rhSub">нет треков</i></div>
    <button id="rhPlay" title="V"></button>
    <button id="rhNext" title="N"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 5h3v14h-3zM4 5l11 7-11 7z"/></svg></button>`;
  document.body.appendChild(hud);
  hudCanvas = hud.querySelector('#radioHudViz');
  hudTitle = hud.querySelector('#rhTitle');
  hud.querySelector('#rhPlay').addEventListener('click', toggle);
  hud.querySelector('#rhNext').addEventListener('click', () => next(false));
  hud.addEventListener('dblclick', openPanel);
}
function renderRows() {
  if (!rowsBox) return;
  rowsBox.innerHTML = '';
  ST.tracks.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'rrow' + (i === ST.index ? ' on' : '');
    row.innerHTML = `<span class="num">${i + 1}</span>
      <div class="meta"><b>${escapeHtml(t.title)}</b><i>${escapeHtml(t.artist)}${t.local ? ' · мой файл' : ' · из проекта'}</i></div>
      <button class="rp" title="Играть"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l14 8-14 8z"/></svg></button>
      ${t.local ? '<button class="rx" title="Удалить">✕</button>' : ''}`;
    row.querySelector('.rp').addEventListener('click', () => { ST.index = i; el.src = t.url; play(); });
    row.querySelector('.rx')?.addEventListener('click', () => removeTrack(i));
    rowsBox.appendChild(row);
  });
  panel.querySelector('#rEmpty').hidden = ST.tracks.length > 0;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l14 8-14 8z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
function paint() {
  const t = ST.tracks[ST.index];
  if (titleEl) titleEl.textContent = t ? t.title : '—';
  if (artistEl) artistEl.textContent = t ? t.artist : 'треков нет';
  if (playBtn) playBtn.innerHTML = ST.playing ? PAUSE_ICON : PLAY_ICON;
  if (hud) {
    hud.classList.toggle('playing', ST.playing);
    hud.querySelector('#rhPlay').innerHTML = ST.playing ? PAUSE_ICON : PLAY_ICON;
    hudTitle.textContent = t ? t.title : 'РАДИО ПУСТО';
    hud.querySelector('#rhSub').textContent = t ? t.artist : 'перетащи mp3';
  }
  renderRows();
}
function syncSeek() {
  if (!seek) return;
  const d = el.duration || 0;
  seek.value = d ? (el.currentTime / d) * 1000 : 0;
  curEl.textContent = fmt(el.currentTime); durEl.textContent = fmt(d);
}
function draw() {
  requestAnimationFrame(draw);
  const bars = 26;
  const paintCanvas = (cv, color) => {
    if (!cv) return;
    const c = cv.getContext('2d'), w = cv.width, h = cv.height;
    c.clearRect(0, 0, w, h);
    if (analyser && ST.playing) analyser.getByteFrequencyData(freq);
    for (let i = 0; i < bars; i++) {
      const v = analyser && ST.playing ? freq[Math.floor(i / bars * freq.length * .7)] / 255 : .06 + Math.sin(Date.now() / 600 + i) * .03;
      const bh = Math.max(2, v * h);
      c.fillStyle = color;
      c.fillRect(i * (w / bars), h - bh, (w / bars) - 2, bh);
    }
  };
  if (document.body.classList.contains('radio-open')) paintCanvas(panelCanvas, '#ffb347');
  if (S.phase === 'drive' || S.phase === 'pause') paintCanvas(hudCanvas, ST.playing ? '#35e0ff' : 'rgba(143,160,191,.5)');
}
export function openPanel() { closeDiag(); document.body.classList.remove('tex-open'); document.body.classList.add('radio-open'); paint(); }
export function closePanel() { document.body.classList.remove('radio-open'); }
export function togglePanel() { document.body.classList.contains('radio-open') ? closePanel() : openPanel(); }
function bindKeys() {
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'KeyN') { e.preventDefault(); next(false); }
    if (e.code === 'KeyB') { e.preventDefault(); prev(); }
    if (e.code === 'KeyV') { e.preventDefault(); toggle(); }
  });
}
export function radioState() { return ST; }
