import { S, bus, local, saveLocal } from './state.js';
import * as DB from './media-db.js';

export const core = { ac: null, master: null, sfxBus: null, engineBus: null, radioBus: null, ready: false };

const DEFAULT_CFG = {
  fallbackSynth: true,
  engineSample: { rpmMin: 900, rpmMax: 7000, rateMin: .55, rateMax: 2.4 },
  sounds: {
    engine: { file: 'assets/audio/engine.wav', label: 'Двигатель (луп)', loop: true },
    skid: { file: 'assets/audio/skid.wav', label: 'Визг шин (луп)', loop: true },
    horn: { file: 'assets/audio/horn.wav', label: 'Клаксон (H)' },
    impact: { file: 'assets/audio/impact.wav', label: 'Удар' },
    crash: { file: 'assets/audio/crash.wav', label: 'Авария' },
    checkpoint: { file: 'assets/audio/checkpoint.wav', label: 'Чекпоинт' },
    finish: { file: 'assets/audio/finish.wav', label: 'Финиш' },
    click: { file: 'assets/audio/click.wav', label: 'Клик интерфейса' },
    save: { file: 'assets/audio/save.wav', label: 'Сохранение' },
    error: { file: 'assets/audio/error.wav', label: 'Ошибка' }
  }
};

let CFG = DEFAULT_CFG;
const SAMPLES = new Map();
const INFO = new Map();
let noiseBuf = null, eng = null, wind = null, screech = null;
let engSampleNode = null, engSampleGain = null, skidNode = null, skidGain = null;
let duck = 0;

export function unlock() {
  if (core.ac) { if (core.ac.state === 'suspended') core.ac.resume(); return core.ac; }
  try { core.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  const ac = core.ac;
  core.master = ac.createGain(); core.master.gain.value = S.settings.muted ? 0 : S.settings.volume;
  const comp = ac.createDynamicsCompressor();
  core.master.connect(comp); comp.connect(ac.destination);
  core.sfxBus = ac.createGain(); core.sfxBus.gain.value = .55; core.sfxBus.connect(core.master);
  core.engineBus = ac.createGain(); core.engineBus.gain.value = .5; core.engineBus.connect(core.master);
  core.radioBus = ac.createGain(); core.radioBus.gain.value = local('radioVol', .7); core.radioBus.connect(core.master);

  noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  buildSynthEngine(); buildWind(); buildScreech();
  core.ready = true;
  loadSoundConfig();
  bus.emit('audio-ready', core);
  return ac;
}

function buildSynthEngine() {
  const ac = core.ac;
  const o1 = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter(), sh = ac.createWaveShaper();
  o1.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = -12;
  f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 3;
  const curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.4);
  sh.curve = curve; g.gain.value = 0;
  o1.connect(sh); o2.connect(sh); sh.connect(f); f.connect(g); g.connect(core.engineBus);
  o1.start(); o2.start();
  const ex = ac.createBufferSource(); ex.buffer = noiseBuf; ex.loop = true;
  const exf = ac.createBiquadFilter(); exf.type = 'bandpass'; exf.frequency.value = 180; exf.Q.value = 1.2;
  const exg = ac.createGain(); exg.gain.value = 0;
  ex.connect(exf); exf.connect(exg); exg.connect(core.engineBus); ex.start();
  eng = { o1, o2, g, f, exg, exf };
}
function buildWind() {
  const ac = core.ac;
  const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = .6;
  const g = ac.createGain(); g.gain.value = 0;
  s.connect(f); f.connect(g); g.connect(core.master); s.start();
  wind = { g, f };
}
function buildScreech() {
  const ac = core.ac;
  const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 7;
  const g = ac.createGain(); g.gain.value = 0;
  s.connect(f); f.connect(g); g.connect(core.master); s.start();
  screech = { g, f };
}

/* ---------- файлы звуков ---------- */
async function loadSoundConfig() {
  try { const r = await fetch('data/sounds.json', { cache: 'no-cache' }); if (r.ok) CFG = Object.assign({}, DEFAULT_CFG, await r.json()); } catch (e) {}
  bus.emit('sounds-config', CFG);
  const saved = await DB.all('sounds');
  const byId = new Map(saved.map(s => [s.id, s]));
  for (const name of Object.keys(CFG.sounds)) {
    const def = CFG.sounds[name];
    const user = byId.get(name);
    if (user?.buffer) { await decodeInto(name, user.buffer, user.name, 'файл из браузера'); continue; }
    if (!def.file) { INFO.set(name, { state: 'synth', url: '', label: def.label }); continue; }
    try {
      const r = await fetch(def.file);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      await decodeInto(name, await r.arrayBuffer(), def.file, 'файл из проекта');
    } catch (e) {
      INFO.set(name, { state: CFG.fallbackSynth ? 'synth' : 'missing', url: def.file, label: def.label, message: 'файл не найден — синтез' });
    }
  }
  bus.emit('sounds-ready', sampleReport());
}
async function decodeInto(name, buffer, url, note) {
  if (!core.ac) return;
  try {
    const audio = await core.ac.decodeAudioData(buffer.slice(0));
    SAMPLES.set(name, audio);
    INFO.set(name, { state: 'file', url, label: CFG.sounds[name]?.label || name, message: note });
    if (name === 'engine') restartEngineSample();
    if (name === 'skid') restartSkidSample();
  } catch (e) {
    INFO.set(name, { state: 'synth', url, label: name, message: 'не удалось декодировать — синтез' });
  }
}
export async function setSoundFile(name, file) {
  unlock();
  const buf = await file.arrayBuffer();
  await decodeInto(name, buf, file.name, 'загружено вручную');
  if (!SAMPLES.has(name)) return { ok: false, msg: 'Браузер не смог декодировать ' + file.name };
  await DB.put('sounds', { id: name, name: file.name, buffer: buf });
  bus.emit('sounds-ready', sampleReport());
  return { ok: true, msg: `Звук «${INFO.get(name).label}» ← ${file.name}` };
}
export async function resetSound(name) {
  await DB.del('sounds');
  await DB.del('sounds', name);
  SAMPLES.delete(name);
  if (name === 'engine') restartEngineSample();
  if (name === 'skid') restartSkidSample();
  const def = CFG.sounds[name];
  if (def?.file) {
    try { const r = await fetch(def.file); if (r.ok) await decodeInto(name, await r.arrayBuffer(), def.file, 'файл из проекта'); }
    catch (e) { INFO.set(name, { state: 'synth', url: def.file, label: def.label }); }
  } else INFO.set(name, { state: 'synth', url: '', label: def?.label || name });
  bus.emit('sounds-ready', sampleReport());
}
export function sampleReport() {
  return Object.keys(CFG.sounds).map(n => Object.assign({ name: n }, INFO.get(n) || { state: 'synth', url: CFG.sounds[n].file, label: CFG.sounds[n].label }));
}
export function config() { return CFG; }

function restartEngineSample() {
  if (engSampleNode) { try { engSampleNode.stop(); } catch (e) {} engSampleNode.disconnect(); engSampleNode = null; }
  const buf = SAMPLES.get('engine');
  if (!buf || !core.ac) return;
  engSampleNode = core.ac.createBufferSource(); engSampleNode.buffer = buf; engSampleNode.loop = true;
  engSampleGain = core.ac.createGain(); engSampleGain.gain.value = 0;
  engSampleNode.connect(engSampleGain); engSampleGain.connect(core.engineBus);
  engSampleNode.start();
}
function restartSkidSample() {
  if (skidNode) { try { skidNode.stop(); } catch (e) {} skidNode.disconnect(); skidNode = null; }
  const buf = SAMPLES.get('skid');
  if (!buf || !core.ac) return;
  skidNode = core.ac.createBufferSource(); skidNode.buffer = buf; skidNode.loop = true;
  skidGain = core.ac.createGain(); skidGain.gain.value = 0;
  skidNode.connect(skidGain); skidGain.connect(core.master);
  skidNode.start();
}

/* ---------- микшер ---------- */
export function setMuted(m) {
  S.settings.muted = m;
  if (core.master) core.master.gain.setTargetAtTime(m ? 0 : S.settings.volume, core.ac.currentTime, .03);
}
export function setVolume(v) {
  S.settings.volume = v;
  if (core.master && !S.settings.muted) core.master.gain.setTargetAtTime(v, core.ac.currentTime, .03);
}
export function setRadioVolume(v) {
  saveLocal('radioVol', v);
  if (core.radioBus) core.radioBus.gain.setTargetAtTime(v, core.ac.currentTime, .05);
}
export function setEngineDuck(v) {
  duck = v;
  if (core.engineBus) core.engineBus.gain.setTargetAtTime(.5 * (1 - v * .6), core.ac.currentTime, .2);
}

/* ---------- двигатель / шины / ветер ---------- */
export function engineUpdate(rpm, load, speed, active) {
  if (!core.ac || !eng) return;
  const t = core.ac.currentTime;
  if (engSampleNode && engSampleGain) {
    const c = CFG.engineSample || DEFAULT_CFG.engineSample;
    const k = Math.max(0, Math.min(1, (rpm - c.rpmMin) / (c.rpmMax - c.rpmMin)));
    engSampleNode.playbackRate.setTargetAtTime(c.rateMin + k * (c.rateMax - c.rateMin), t, .06);
    engSampleGain.gain.setTargetAtTime(active ? .35 + load * .5 : 0, t, .09);
    eng.g.gain.setTargetAtTime(0, t, .1); eng.exg.gain.setTargetAtTime(0, t, .1);
  } else {
    const base = Math.max(28, (rpm / 60) * 2.1);
    eng.o1.frequency.setTargetAtTime(base, t, .04);
    eng.o2.frequency.setTargetAtTime(base * .5, t, .05);
    eng.f.frequency.setTargetAtTime(500 + rpm * .22 + load * 900, t, .06);
    eng.g.gain.setTargetAtTime(active ? .1 + load * .13 : 0, t, .08);
    eng.exg.gain.setTargetAtTime(active ? .05 + load * .07 : 0, t, .1);
    eng.exf.frequency.setTargetAtTime(120 + rpm * .05, t, .08);
  }
  wind.g.gain.setTargetAtTime(active ? Math.min(.09, speed / 420) : 0, t, .2);
  wind.f.frequency.setTargetAtTime(500 + speed * 12, t, .2);
}
export function screechUpdate(amount, active) {
  if (!core.ac || !screech) return;
  const t = core.ac.currentTime;
  if (skidNode && skidGain) {
    skidGain.gain.setTargetAtTime(active ? Math.min(.5, amount * .6) : 0, t, .06);
    skidNode.playbackRate.setTargetAtTime(.85 + amount * .5, t, .08);
    screech.g.gain.setTargetAtTime(0, t, .06);
  } else {
    screech.g.gain.setTargetAtTime(active ? Math.min(.16, amount * .2) : 0, t, .06);
    screech.f.frequency.setTargetAtTime(1900 + amount * 1400, t, .08);
  }
}

/* ---------- эффекты ---------- */
function playSample(name, gain = 1, rate = 1) {
  const buf = SAMPLES.get(name);
  if (!buf || !core.ac) return false;
  const s = core.ac.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
  const g = core.ac.createGain(); g.gain.value = gain;
  s.connect(g); g.connect(core.sfxBus); s.start();
  s.onended = () => { s.disconnect(); g.disconnect(); };
  return true;
}
function noiseHit(dur, gain, type, f0, f1) {
  if (!core.ac) return;
  const s = core.ac.createBufferSource(); s.buffer = noiseBuf;
  const f = core.ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, core.ac.currentTime);
  if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), core.ac.currentTime + dur);
  const g = core.ac.createGain(); g.gain.setValueAtTime(gain, core.ac.currentTime);
  g.gain.exponentialRampToValueAtTime(.0008, core.ac.currentTime + dur);
  s.connect(f); f.connect(g); g.connect(core.sfxBus); s.start(); s.stop(core.ac.currentTime + dur + .02);
  s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
}
function tone(freq, dur, gain, type = 'sine', to, delay = 0) {
  if (!core.ac) return;
  const t0 = core.ac.currentTime + delay;
  const o = core.ac.createOscillator(), g = core.ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(.0008, t0 + dur);
  o.connect(g); g.connect(core.sfxBus); o.start(t0); o.stop(t0 + dur + .02);
  o.onended = () => { o.disconnect(); g.disconnect(); };
}
export const sfx = {
  click: () => { if (!playSample('click', .5)) tone(880, .04, .05, 'square'); },
  impact: f => { if (!playSample('impact', Math.min(1, f * .06), .9 + Math.random() * .2)) { noiseHit(.28, Math.min(.5, f * .035), 'lowpass', 1800, 120); tone(90, .22, Math.min(.4, f * .03), 'sine', 45); } },
  crash: () => { if (!playSample('crash', .9)) { noiseHit(.9, .5, 'lowpass', 2600, 90); tone(70, .8, .35, 'sawtooth', 35); } },
  checkpoint: () => { if (!playSample('checkpoint', .8)) { tone(660, .12, .16); tone(990, .18, .14, 'sine', null, .09); } },
  finish: () => { if (!playSample('finish', .9)) [523, 659, 784, 1046].forEach((f, i) => tone(f, .4, .16, 'triangle', null, i * .11)); },
  save: () => { if (!playSample('save', .7)) { tone(740, .1, .12); tone(1100, .16, .1, 'sine', null, .08); } },
  error: () => { if (!playSample('error', .7)) tone(200, .18, .18, 'square', 120); },
  horn: () => { if (!playSample('horn', .9)) { tone(420, .38, .16, 'square'); tone(530, .38, .13, 'sawtooth'); } },
  preview: name => playSample(name, .9)
};
