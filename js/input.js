import { S } from './state.js';

export const CTRL = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const keys = {};
const touch = { left: false, right: false, gas: false, brake: false, hand: false };
let handlers = {};

export function initInput(h) {
  handlers = h;
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && S.phase === 'drive') e.preventDefault();
    const map = { KeyR: 'respawn', KeyC: 'camera', Escape: 'pause', KeyP: 'pause', KeyM: 'mute', KeyT: 'traffic', KeyL: 'route', KeyK: 'lap', KeyG: 'ground', KeyJ: 'spawn' };
    if (map[e.code]) { e.preventDefault(); handlers[map[e.code]]?.(); }
    if (e.code === 'Enter' && S.phase === 'garage') handlers.start?.();
  });
  addEventListener('keyup', e => keys[e.code] = false);
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; for (const k in touch) touch[k] = false; });
  const bind = (id, prop) => {
    const el = document.getElementById(id); if (!el) return;
    const on = e => { e.preventDefault(); touch[prop] = true; };
    const off = e => { e.preventDefault(); touch[prop] = false; };
    el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off);
    el.addEventListener('pointerleave', off); el.addEventListener('pointercancel', off);
  };
  bind('tLeft', 'left'); bind('tRight', 'right'); bind('tGas', 'gas'); bind('tBrake', 'brake'); bind('tHand', 'hand');
}

export function sample(dt) {
  let steerTarget = 0, throttle = 0, brake = 0, hand = false;
  if (keys.KeyA || keys.ArrowLeft || touch.left) steerTarget += 1;
  if (keys.KeyD || keys.ArrowRight || touch.right) steerTarget -= 1;
  if (keys.KeyW || keys.ArrowUp || touch.gas) throttle = 1;
  if (keys.KeyS || keys.ArrowDown || touch.brake) brake = 1;
  if (keys.Space || touch.hand) hand = true;

  const pads = navigator.getGamepads?.() || [];
  for (const p of pads) {
    if (!p) continue;
    const ax = p.axes[0] || 0;
    if (Math.abs(ax) > .12) steerTarget = -ax;
    const rt = p.buttons[7]?.value || 0, lt = p.buttons[6]?.value || 0;
    if (rt > .05) throttle = rt;
    if (lt > .05) brake = lt;
    if (p.buttons[0]?.pressed) hand = true;
    break;
  }
  const rate = steerTarget === 0 ? 7 : 4.2;
  CTRL.steer += (steerTarget - CTRL.steer) * Math.min(1, dt * rate);
  CTRL.throttle = throttle; CTRL.brake = brake; CTRL.handbrake = hand;
  return CTRL;
}
export function clearInput() { for (const k in keys) keys[k] = false; CTRL.throttle = CTRL.brake = CTRL.steer = 0; CTRL.handbrake = false; }
