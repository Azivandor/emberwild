import * as THREE from 'three';
import { rnd } from '../core/math';
import { camera } from '../engine/renderer';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const labelsEl = $('labels');

const tmp = new THREE.Vector3();
export function toScreen(v: THREE.Vector3): { x: number; y: number; on: boolean } {
  tmp.copy(v).project(camera);
  return {
    x: (tmp.x * 0.5 + 0.5) * innerWidth,
    y: (-tmp.y * 0.5 + 0.5) * innerHeight,
    on: tmp.z < 1 && Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2,
  };
}

/** Floating combat text at a world position. cls: '', crit, hurt, xp, gold, heal. */
export function floatText(pos: THREE.Vector3, text: string, cls = ''): void {
  const s = toScreen(pos); if (!s.on) return;
  const d = document.createElement('div');
  d.className = 'dmg ' + cls; d.textContent = text;
  d.style.left = s.x + rnd(-14, 14) + 'px'; d.style.top = s.y + rnd(-6, 6) + 'px';
  labelsEl.appendChild(d);
  setTimeout(() => d.remove(), 1000);
}

let toastTimer = 0;
/** Big centred message. title is plain text; subtitle (optional) is shown smaller underneath. */
export function toast(title: string, subtitle = '', dur = 2.6): void {
  const t = $('toast');
  t.textContent = title;
  if (subtitle) { const s = document.createElement('small'); s.textContent = subtitle; t.appendChild(s); }
  t.classList.add('show');
  toastTimer = dur;
}
export function updateToast(dt: number): void {
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.remove('show'); }
}

export function flashHit(): void {
  const v = $('vignette');
  v.classList.add('hit');
  setTimeout(() => v.classList.remove('hit'), 90);
}
