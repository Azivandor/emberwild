import { $ } from '../ui/dom';
import { state } from './state';

export function openDialog(speaker: string, lines: string[], onEnd?: () => void): void {
  state.dialog = { speaker, lines, i: 0, onEnd };
  $('dialog').classList.remove('hidden');
  $('dSpeaker').textContent = speaker;
  $('dText').textContent = lines[0];
}

export function advanceDialog(): void {
  const d = state.dialog; if (!d) return;
  d.i++;
  if (d.i >= d.lines.length) {
    $('dialog').classList.add('hidden');
    state.dialog = null;
    d.onEnd?.();
    return;
  }
  $('dText').textContent = d.lines[d.i];
}
